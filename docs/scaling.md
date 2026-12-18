# Scaling the exchange

## Where it stands (measured)

One API process, a single-node MongoDB replica set in Docker, the load generator on the same Apple M1 laptop. Full method and
numbers: [PERFORMANCE.md](../PERFORMANCE.md).

| What | Result |
|---|---|
| Orders, 20 at a time over 4 markets (`pipeline-20vu`, traced) | 156.6 orders/s, p50 105 ms, p95 285 ms |
| Time one order spends in its market's queue | 22.9 ms on average (about 44 orders/s per market, in sequence) |
| Auction sales, 10 at a time | 131.8 sales/s (median of 3 runs) |
| Orders that needed a wallet-conflict retry | 32 of 600 (about 5%) |

These followed one fix: two lookups ("which tickets does this order or auction hold?") were scanning all 80,000 tickets because
MongoDB could not use a partial index for them. Before the fix the same orders test reached 32.4 orders/s. The lesson of this
section is to measure before scaling: the ceiling that looked like an architecture limit was a missing index.

## What limits it now

| Limit | Why | Measured? |
|---|---|---|
| One order at a time per market | Price-time priority needs it. The per-market queue is deliberate | Yes: about 23 ms per order in the queue |
| One process owns every order book | The books live in memory, and the event bus is in-process | Not as a limit. CPU headroom of the Node process after the fix is **not measured** |
| Wallet write conflicts across markets | Two markets can touch the same trader's wallet at once. MongoDB aborts one and the code retries it | Yes: about 5% of orders retried |
| One MongoDB node | No failover | Not a throughput limit here |

## Why multi-process was not built

Build it only if one of these is true, and none has been measured:

1. A single market needs more than about 40 orders/s sustained.
2. The Node process is CPU-bound at the load you need.
3. You need availability beyond one process.

Below that, extra processes add failure modes (two owners of one market, lost events, stuck routing) without a benefit.

## The design, if it were needed

**1. Every market has exactly one owner at a time.** Start static (market `m` belongs to process `hash(m) mod N`). Add failover
later with a lease document in MongoDB: `{ instrumentId, ownerId, expiresAt, epoch }`, renewed every few seconds. A new owner
increments `epoch`, rebuilds the book from the database (the restart-recovery code already does this), and only then serves.

**2. Fencing, so a stale owner can never commit.** Every order transaction reads the lease and requires `epoch` to equal the one the
process holds, in the same transaction. If a paused process wakes up after losing the lease, its transactions fail instead of
matching against a book someone else now owns. Today's correctness already rests on conditional updates in the database;
fencing adds "never two matchers for one market".

**3. Routing.** An order must reach the owner of its market. The simplest option is a gateway that routes by instrument id.
The alternative is any process accepting the request and forwarding it to the owner, which needs process-to-process calls.

**4. Events.** The in-process event bus becomes a shared bus (Redis pub/sub, or the Socket.IO Redis adapter) so that a client
connected to any process hears every market. The per-market `seq` and `epoch` protocol in [realtime.md](realtime.md) stays valid
because only the owner increments `seq`.

**5. What Redis Streams would add.** A durable intake queue per market: any process appends the order, the owner consumes in
order. It replaces the in-memory queue's backpressure with stream length and survives a crash between "accepted" and "matched".
Delivery is at-least-once, so it relies on the idempotency keys the API already has. It does **not** remove the single writer per
market, the database transactions or the wallet conflicts. Redis does not make a system lock-free or race-free.

**6. Auctions already scale out.** Expiry is an atomic claim (`ACTIVE` and overdue to `EXPIRED`), so several sweepers are safe.
A purchase is a conditional claim on the auction document, so correctness never depended on the per-auction queue. The queue only
reduces conflicts.

**7. Wallet conflicts do not go away with more processes.** Mitigations: fewer wallet writes per order, a consistent update
order (already sorted by user), and short transactions (the index fix shortened them). Serialising by wallet owner is possible
but complex.

## Order of work, each step measured

1. Measure first: re-run `benchmarks/run-market-scaling.sh` and record CPU for the Node process and MongoDB during a run.
2. Two processes with static ownership and a shared event bus. Benchmark.
3. Leases and fencing, with a test that kills the owner mid-order and checks every invariant afterwards.
4. Streams for intake, only if durability between "accepted" and "matched" is needed.