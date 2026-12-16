import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { OrderBook } from '../../src/modules/matching-engine/index.js';
import { BookSide } from '../../src/modules/matching-engine/BookSide.js';
import { BookSideHeap } from './BookSideHeap.js';
import { generateWorkload, hashWorkload, countOperations } from './workload.js';
import { summarize, median, cvPercent, round } from './stats.js';

export const IMPLEMENTATIONS = Object.freeze({ array: BookSide, heap: BookSideHeap });

// Tiny workloads finish in microseconds, which a timer cannot measure well. So each measured batch
// repeats the workload (on a fresh book each time) until it covers about this many operations.
const TARGET_OPS_PER_BATCH = 20_000;

const newBook = (SideClass) => new OrderBook('BENCH', { SideClass });

/** Runs the workload and returns a fingerprint of everything that happened: every trade and the final book. */
function fingerprint(ops, SideClass) {
  const book = newBook(SideClass);
  const hash = createHash('sha256');
  for (const op of ops) {
    if (op.order !== undefined) {
      for (const t of book.submit(op.order).trades) {
        hash.update(`${t.sequence}:${t.price}:${t.quantity}:${t.buyOrderId}:${t.sellOrderId};`);
      }
    } else if (book.orders.has(op.orderId)) {
      book.cancel(op.orderId);
      hash.update(`x${op.orderId};`);
    }
  }
  hash.update(JSON.stringify(book.restingOrders()));
  return { digest: hash.digest('hex').slice(0, 16), problems: book.checkInvariants() };
}

/** An alternative that behaves differently would make the comparison meaningless: refuse to benchmark it. */
export function verifyImplementationsAgree(ops, impls) {
  for (const impl of impls) {
    if (!IMPLEMENTATIONS[impl]) {
      throw new Error(`Unknown book implementation "${impl}". Expected one of: ${Object.keys(IMPLEMENTATIONS).join(', ')}`);
    }
  }
  const results = impls.map((impl) => ({ impl, ...fingerprint(ops, IMPLEMENTATIONS[impl]) }));
  for (const result of results) {
    if (result.problems.length > 0) throw new Error(`${result.impl}: book invariants broken: ${result.problems[0]}`);
  }
  const first = results[0];
  for (const result of results) {
    if (result.digest !== first.digest) {
      throw new Error(`Implementations disagree on the same workload (${first.impl}=${first.digest}, ${result.impl}=${result.digest})`);
    }
  }
  return first.digest;
}

/** The cost of reading the clock itself, so readers can judge how much it affects per-operation timings. */
export function calibrateTimer() {
  const samples = new Float64Array(200_000);
  for (let i = 0; i < samples.length; i += 1) {
    const a = performance.now();
    const b = performance.now();
    samples[i] = (b - a) * 1000;
  }
  return round(median(samples), 3);
}

function measureThroughput(ops, SideClass, repeats) {
  let trades = 0;
  let submitted = 0;
  let cancels = 0;
  let cancelMisses = 0;
  const cpuStart = process.cpuUsage();
  const start = performance.now();
  for (let r = 0; r < repeats; r += 1) {
    const book = newBook(SideClass);
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i];
      if (op.order !== undefined) {
        trades += book.submit(op.order).trades.length;
        submitted += 1;
      } else if (book.orders.has(op.orderId)) {
        book.cancel(op.orderId);
        cancels += 1;
      } else cancelMisses += 1;
    }
  }
  const elapsedMs = performance.now() - start;
  const cpu = process.cpuUsage(cpuStart);
  return { elapsedMs, trades, submitted, cancels, cancelMisses, cpuPercent: ((cpu.user + cpu.system) / 1000 / elapsedMs) * 100 };
}

/** One timer read before and after each operation: the latency distribution (microseconds). */
function measureLatency(ops, SideClass, repeats) {
  const samples = new Float64Array(ops.length * repeats);
  let n = 0;
  for (let r = 0; r < repeats; r += 1) {
    const book = newBook(SideClass);
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i];
      if (op.order !== undefined) {
        const t0 = performance.now();
        book.submit(op.order);
        samples[n] = (performance.now() - t0) * 1000;
        n += 1;
      } else if (book.orders.has(op.orderId)) {
        const t0 = performance.now();
        book.cancel(op.orderId);
        samples[n] = (performance.now() - t0) * 1000;
        n += 1;
      }
    }
  }
  return samples.subarray(0, n);
}

/** How much memory the final book keeps, per resting order (needs node --expose-gc). */
function measureRetainedMemory(ops, SideClass, gc) {
  if (!gc) return null;
  gc();
  const before = process.memoryUsage().heapUsed;
  const book = newBook(SideClass);
  for (const op of ops) {
    if (op.order !== undefined) book.submit(op.order);
    else if (book.orders.has(op.orderId)) book.cancel(op.orderId);
  }
  gc();
  const after = process.memoryUsage().heapUsed;
  const restingOrders = book.orders.size; // read after gc so the book is still alive during it
  return {
    restingOrders,
    retainedBytes: after - before,
    bytesPerRestingOrder: restingOrders > 0 ? Math.round((after - before) / restingOrders) : null,
  };
}

const spread = (values) => ({
  median: round(median(values), 1),
  min: round(Math.min(...values), 1),
  max: round(Math.max(...values), 1),
  cvPercent: round(cvPercent(values), 1),
});

export function runEngineBenchmark({
  sizes,
  priceLevels,
  impls = ['array', 'heap'],
  runs = 7,
  warmups = 3,
  seed = 1,
  workloadOptions = {},
  log = () => {},
}) {
  const gc = globalThis.gc ?? null;
  const timerOverheadUs = calibrateTimer();
  const results = [];

  for (const levels of priceLevels) {
    for (const size of sizes) {
      const { ops, config } = generateWorkload({ seed, operations: size, priceLevels: levels, ...workloadOptions });
      const workloadHash = hashWorkload(ops);
      const mix = countOperations(ops);
      const resultDigest = verifyImplementationsAgree(ops, impls);
      const repeats = Math.max(1, Math.floor(TARGET_OPS_PER_BATCH / size));

      for (const impl of impls) {
        const SideClass = IMPLEMENTATIONS[impl];
        log(`${impl}: ${size} operations, ${levels} price levels per side...`);

        for (let w = 0; w < warmups; w += 1) {
          measureThroughput(ops, SideClass, repeats);
          measureLatency(ops, SideClass, repeats);
        }

        const perRun = [];
        const latencyBatches = [];
        for (let r = 0; r < runs; r += 1) {
          gc?.();
          const t = measureThroughput(ops, SideClass, repeats);
          gc?.();
          latencyBatches.push(measureLatency(ops, SideClass, repeats));
          const seconds = t.elapsedMs / 1000;
          perRun.push({
            submittedOrdersPerSec: t.submitted / seconds,
            cancelsPerSec: t.cancels / seconds,
            tradesPerSec: t.trades / seconds,
            operationsPerSec: (t.submitted + t.cancels) / seconds,
            cpuPercent: t.cpuPercent,
            tradesPerWorkload: t.trades / repeats,
            cancelMissesPerWorkload: t.cancelMisses / repeats,
          });
        }

        const merged = new Float64Array(latencyBatches.reduce((sum, batch) => sum + batch.length, 0));
        let offset = 0;
        for (const batch of latencyBatches) {
          merged.set(batch, offset);
          offset += batch.length;
        }

        const pick = (key) => perRun.map((run) => run[key]);
        results.push({
          impl,
          size,
          priceLevels: levels,
          workloadHash,
          resultDigest, // identical for every implementation, or the benchmark would have refused to run
          runs,
          warmups,
          repeatsPerRun: repeats,
          workload: { ...mix, tradesPerWorkload: round(perRun[0].tradesPerWorkload, 0), cancelMissesPerWorkload: round(perRun[0].cancelMissesPerWorkload, 0) },
          throughput: {
            submittedOrdersPerSec: spread(pick('submittedOrdersPerSec')),
            operationsPerSec: spread(pick('operationsPerSec')),
            tradesPerSec: spread(pick('tradesPerSec')),
            cancelsPerSec: spread(pick('cancelsPerSec')),
          },
          latencyUs: Object.fromEntries(Object.entries(summarize(merged)).map(([k, v]) => [k, round(v, 3)])),
          cpuPercentMedian: round(median(pick('cpuPercent')), 0),
          memory: measureRetainedMemory(ops, SideClass, gc),
        });
        void config;
      }
    }
  }
  return { timerOverheadUs, results };
}
