// How fast is MongoDB itself on this machine, with none of our code involved? Separates "our code is slow" from
// "this machine's Docker/disk is slow", and shows what batching statements would save.
//   set -a; source benchmarks/bench.env; set +a; npm run bench:floor
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../src/config/db.js';
import { runInTransaction } from '../src/utils/transaction.js';
import { captureEnvironment } from './lib/environment.js';
import { saveResult } from './lib/results.js';
import { summarize, round } from './lib/stats.js';

const { values: args } = parseArgs({ options: { iterations: { type: 'string', default: '200' }, label: { type: 'string', default: 'mongo-floor' } } });
const iterations = Number(args.iterations);

async function timeIt(run) {
  for (let i = 0; i < 20; i += 1) await run(); // warm-up
  const samples = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    await run();
    samples.push(performance.now() - start);
  }
  const s = summarize(samples);
  return { p50: round(s.p50, 2), p95: round(s.p95, 2), p99: round(s.p99, 2) };
}

try {
  await connectDb();
  if (!mongoose.connection.name.includes('bench')) throw new Error(`Refusing to run on "${mongoose.connection.name}": the database name must contain "bench".`);
  const col = mongoose.connection.db.collection('floor_scratch');
  await col.deleteMany({});
  const { insertedId: probeId } = await col.insertOne({ probe: true });

  const tests = [
    { key: 'ping', name: 'ping (one round trip, no data)', run: () => mongoose.connection.db.command({ ping: 1 }) },
    { key: 'find', name: 'find one document by _id', run: () => col.findOne({ _id: probeId }) },
    { key: 'insert', name: 'insert one document (no transaction)', run: () => col.insertOne({ n: 1 }) },
    { key: 'tx1', name: 'transaction: 1 insert, commit', run: () => runInTransaction(async (session) => { await col.insertOne({ n: 1 }, { session }); }) },
    {
      key: 'tx10',
      name: 'transaction: 10 inserts one after another, commit',
      run: () => runInTransaction(async (session) => { for (let i = 0; i < 10; i += 1) await col.insertOne({ n: i }, { session }); }),
    },
    {
      key: 'txMany',
      name: 'transaction: ONE insertMany of 10, commit',
      run: () => runInTransaction(async (session) => { await col.insertMany(Array.from({ length: 10 }, (_, n) => ({ n })), { session }); }),
    },
  ];

  const results = [];
  for (const test of tests) results.push({ key: test.key, name: test.name, ...(await timeIt(test.run)) });
  console.table(results.map(({ name, p50, p95, p99 }) => ({ test: name, 'p50 ms': p50, 'p95 ms': p95, 'p99 ms': p99 })));

  const p50 = (key) => results.find((r) => r.key === key).p50;
  const perStatementMs = round((p50('tx10') - p50('tx1')) / 9, 2);
  const fixedTransactionMs = round(p50('tx1') - perStatementMs, 2);
  console.log(`\nDerived from the medians: one extra statement inside a transaction costs about ${perStatementMs} ms;`);
  console.log(`starting and committing a transaction costs about ${fixedTransactionMs} ms;`);
  console.log(`batching 10 inserts into one statement saves about ${round(p50('tx10') - p50('txMany'), 2)} ms per transaction.`);

  const saved = saveResult('mongo-floor', { environment: captureEnvironment(), config: { iterations, database: mongoose.connection.name }, results, derived: { perStatementMs, fixedTransactionMs } }, args.label);
  console.log(`Saved ${saved.file}`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    await mongoose.connection.db?.collection('floor_scratch').drop();
  } catch {
    /* nothing to clean up */
  }
  await disconnectDb();
}
