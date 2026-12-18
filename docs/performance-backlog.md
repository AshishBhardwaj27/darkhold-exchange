# Performance backlog

Findings from the diagnostic round are in [PERFORMANCE.md](../PERFORMANCE.md). This file records follow-up work. Nothing here is
done unless marked. The only optimisation shipped so far is the `AssetUnit` index (ticket-lock query: 217 documents examined
for 5 returned, down to 5 examined).

| ID | Item | Evidence so far | Priority |
|---|---|---|---|
| P1 | Reduce cross-market wallet write conflicts. Options: fewer wallet writes per order, a consistent update order, or serialising by wallet owner | 42 `WriteConflict` on `update wallets` in 600 orders at 20 concurrent. 0 conflicts and 32.4 → 49.6 orders/s when traders were partitioned by market (one run per variant) | High |
| P2 | Identify which `find` queries are slow | Finds were 75% of MongoDB time at 1 VU, averaging 4.3 ms against 0.63 ms in the floor test. The per-collection table was collected but not yet analysed | High |
| P3 | Cut transaction B's tail | p50 7.3 ms but mean 48.6 and p99 285 ms. The sub-stage table and the trade-count buckets were collected but not yet analysed. Suspected: several sequential statements per trade | High |
| P4 | Understand MongoDB's CPU use | 167 to 362% of 800% available during runs. Unexamined ideas: transaction read and write concern settings, the ticker aggregation, WiredTiger cache size against the 3.8 GiB container | Medium |
| P5 | Index for "my open orders" (an in-memory sort on a handful of documents) | One in-memory sort remains in the winning plan | Low |
| P6 | Repeat the partition comparison 3× per variant before quoting a ratio | Single run per variant | Medium |
| P7 | Test that conflict retries cannot trip the 3-failures-in-60-seconds auto-halt | Not observed. Retries only count as a failure if they exhaust | Medium (correctness hardening) |
| P8 | Exercise the `MARKET_BUSY` (503) backpressure path under load | Scenario 5 never reached the queue limit (about 500 queued per market against a limit of 5,000) | Medium |
| P9 | Plain indexes for the "tickets held by this order / auction" lookups | **Done.** See PERFORMANCE.md, "Optimizations performed" | Done |
| P1 | Wallet write conflicts across markets | Reduced, not removed: aborts per sale 0.70 to 0.15; 32 of 600 orders retried (5%) at 20 concurrent | Medium |
| P2, P3 | Slow finds and the settlement tail | Explained by P9. The slowest settlement bucket now has p95 49.7 ms | Done |
| P4 | MongoDB CPU use | Not re-measured after the fix. Check with `docker stats` during a run | Low |
| P10 | The expiry sweeper | Now limited by its batch of 100 per second (300 closed in about 2.5 s). Loop until nothing is due if bursts ever matter | Low |
| P11 | Losing buyers in an auction race | About 3.9 ms each. With 50 buyers they are most of the 215 ms round. A plain read before the "close if overdue" transaction would remove most of it | Low |

Housekeeping: fix the trade-index row in `docs/database.md` (the model also indexes `(instrumentId, _id)`, `(buyerId, _id)`,
`(sellerId, _id)`, `buyOrderId` and `sellOrderId`), and keep `PERFORMANCE.md`'s "Optimizations performed" limited to what was
measured.
