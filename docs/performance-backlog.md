# Performance backlog

Findings are in [PERFORMANCE.md](../PERFORMANCE.md). This file records follow-up work and what was decided not to do.

**Shipped so far:** (1) an index so that "which tickets does this owner hold in this market?" examines 5 documents to return 5
(it examined 217), and (2) ordinary indexes for "which tickets does this order or auction hold?", which MongoDB had been
answering with a full scan of 80,000 tickets. The measured effect of (2) is in PERFORMANCE.md under "Optimizations performed".

## Open

| ID | Item | Status and evidence | Priority |
|---|---|---|---|
| P1 | Wallet write conflicts across markets | **Reduced, not removed.** At 20 orders in flight: 42 `WriteConflict` in 600 orders before the fix (7%), 32 in 600 after (5%). Traced auction sales: 0.70 aborted transactions per sale before, 0.15 after (45 conflicts in 300 sales). Options if it ever matters: fewer wallet writes per order, a consistent update order, serialising by wallet owner | Medium |
| P4 | MongoDB CPU use | Before the fix, samples showed 0.85% to 362% of 800% available. **Not re-measured after the fix.** Check with `docker stats` during a run | Low |
| P5 | Index for "my open orders" | One in-memory sort remains in the winning plan, on a handful of documents | Low |
| P6 | Re-measure the partitioned-traders comparison and the market-count scaling | Both were measured before the fix, on one run per variant and two repeats. The flat scaling result likely reflected the scan-bound load of that time, but this is **not verified** | Medium |
| P7 | Test that conflict retries cannot trip the 3-failures-in-60-seconds auto-halt | Not observed: retries only count as a failure if they exhaust. No test yet | Medium (correctness hardening) |
| P8 | Exercise the `MARKET_BUSY` (503) backpressure path under load | Scenario 5 never reached the queue limit (about 500 queued per market against a limit of 5,000) | Medium |
| P10 | The expiry sweeper closes at most 100 auctions per one-second sweep | 300 auctions ending within 0.9 s were all closed by 3.4 s after the first ended (closing delay max 2.53 s). Loop until nothing is due if bursts ever matter | Low |
| P11 | Losing buyers in an auction race | About 3.9 ms each ((215.1 − 59.5) ms over 40 extra buyers). With 50 buyers they are most of the 215 ms round. A plain read before the "close if overdue" transaction would remove most of it | Low |
| P12 | Read-endpoint latency is unexplained | `reads-300` (Windows, before the fix): `book` p50 2.6 s even though it is served from memory, with event-loop delay p99 around 36 ms. The index fix does not touch these endpoints. Not measured on the Mac | Low |
| P13 | Sections of PERFORMANCE.md measured before the fix | HTTP scenarios, reads, WebSockets, database, "Where the time goes", market-count scaling, diagnostics. Refresh commands: [benchmarking.md](benchmarking.md). The Windows results cannot be refreshed without that machine | Medium (documentation honesty) |
| P14 | Not benchmarked | Auction WebSocket fan-out, and orders and auctions running at the same time | Low |

## Done

| ID | Item | Result |
|---|---|---|
| P2 | Which `find` queries were slow | The two lock-holder lookups on `asset_units`: `find asset_units` averaged 43.9 ms against about 2 ms for every other command (50.5% of database time in a traced auction run) |
| P3 | The settlement tail | Gone. The slowest bucket (orders with 2 or more trades) had mean 223.3 ms and p95 420.2 ms before the fix, and mean 24.7 ms and p95 49.7 ms after (20 at once) |
| P9 | Plain indexes for the lock-holder lookups | See PERFORMANCE.md. For example orders at 20 at once: 32.4 to 156.6 orders/s; sequential auction buy p50: 78.9 to 20.0 ms |

## Not built, by decision

| Item | Why |
|---|---|
| Multi-process market ownership, Redis Streams | No measurement shows the single process is the limit. Design and decision rule: [scaling.md](scaling.md) |
| Admin screen for auctions (cancel, invariant check) | The API exists (`POST /admin/auctions/:id/cancel`, `GET /admin/auctions/invariants`); no UI |
| Demo auctions in the seed script, a link from the market page | Cosmetic |
| A per-seller cap on active auctions | A user can lock many of their own tickets in auctions. Not a correctness issue with simulated money, but a limit would be sensible before real use |

Housekeeping: keep PERFORMANCE.md's "Optimizations performed" limited to what was measured, and if `docs/database.md` still lists
the trade or ticket indexes incompletely, bring it in line with the models.