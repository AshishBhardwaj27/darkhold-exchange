# Performance

> Every number inside the generated sections below was **measured** by the scripts in `backend/benchmarks/`, on the
> machine described under *Environment*. Nothing here is estimated or copied from elsewhere. Refresh these sections with
> `npm run bench:report` (from `backend/`). How to run everything: [docs/benchmarking.md](docs/benchmarking.md).

## Environment

<!-- BENCH:ENV:START -->
- **Machine:** 13th Gen Intel(R) Core(TM) i7-1355U, 12 logical cores, 15.7 GB RAM
- **OS:** win32 10.0.26300 (x64)
- **Node.js:** v24.19.0
- **MongoDB:** 7.0.50 (single-node replica set, in Docker)
- **Redis:** not used in Phase 1
- **Code version:** 46c9d70 (with uncommitted changes)
- **Measured:** 2026-12-16T09:44:13.823Z
- **API settings during load tests:** NODE_ENV=production, log level error, queue limit 5,000 orders per market, rate limit 100,000,000 requests per minute
<!-- BENCH:ENV:END -->

The load generator, the API, and MongoDB all ran on this one machine and shared its CPU. Results describe this setup only.

## What the metrics mean

| Metric | Meaning |
|---|---|
| **Submitted orders/s** | Orders handed to a component per second (the engine, or the API) |
| **Trades/s, trades executed** | Trades those orders produced. Not the same as orders |
| **HTTP requests/s** | Requests the API answered, whatever the answer was |
| **Accepted / refused by rules / failed** | HTTP 201 / HTTP 422 (a business rule said no: normal) / everything else (a problem) |
| **p50, p95, p99** | The latency that 50%, 95% or 99% of operations stayed under |
| **Dropped iterations** | Requests the load tool could not even start because the system fell behind the target rate |
| **Interrupted iterations** | Requests started before the test window ended that did not finish before k6's `gracefulStop` expired |

## Matching engine

<!-- BENCH:ENGINE:START -->
Matching engine only (no HTTP, no database). 7 measured runs after 3 warm-ups, seed 1. Reading the clock costs about 0.1 µs per call and is included in the latency figures.

| Price index | Operations | Price levels / side | Submitted orders/s (median) | Range (min – max) | Trades/s | p50 µs | p95 µs | p99 µs | Spread (CV %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sorted array | 100 | 50 | 576,133 | 406,855 – 612,426 | 159,651 | 0.9 | 2.9 | 5 | 16.5 |
| heap | 100 | 50 | 691,051 | 420,641 – 762,920 | 191,496 | 1 | 2.8 | 4.3 | 17.5 |
| sorted array | 1,000 | 50 | 291,672 | 92,989 – 405,395 | 94,456 | 3 | 7.6 | 14.8 | 36.4 |
| heap | 1,000 | 50 | 212,546 | 176,894 – 256,614 | 68,832 | 2.2 | 5.4 | 10.7 | 13.1 |
| sorted array | 10,000 | 50 | 205,680 | 153,222 – 271,282 | 69,239 | 2.1 | 4.7 | 8.5 | 18.7 |
| heap | 10,000 | 50 | 153,623 | 43,414 – 458,651 | 51,715 | 1.9 | 4.6 | 8.7 | 71.4 |
| sorted array | 100,000 | 50 | 734,602 | 687,918 – 941,349 | 259,155 | 0.9 | 2.5 | 4.3 | 12.2 |
| heap | 100,000 | 50 | 647,768 | 529,116 – 761,061 | 228,521 | 1.1 | 2.9 | 4.8 | 11 |
| sorted array | 100 | 5,000 | 684,310 | 556,345 – 1,060,269 | 230,852 | 0.8 | 2.7 | 4.6 | 24.2 |
| heap | 100 | 5,000 | 634,014 | 430,577 – 747,845 | 213,884 | 1.1 | 3 | 4.6 | 18 |
| sorted array | 1,000 | 5,000 | 540,931 | 467,075 – 578,108 | 174,535 | 1.1 | 2.4 | 4.4 | 7.7 |
| heap | 1,000 | 5,000 | 640,782 | 475,859 – 766,012 | 206,753 | 1.2 | 3.3 | 6 | 17.9 |
| sorted array | 10,000 | 5,000 | 562,801 | 320,457 – 658,431 | 185,210 | 1.8 | 3.9 | 7.2 | 21 |
| heap | 10,000 | 5,000 | 447,200 | 397,579 – 556,552 | 147,167 | 1.2 | 3 | 5.2 | 11.7 |
| sorted array | 100,000 | 5,000 | 502,596 | 416,630 – 564,604 | 171,197 | 1.6 | 3.3 | 6.8 | 9.9 |
| heap | 100,000 | 5,000 | 520,009 | 444,097 – 551,882 | 177,128 | 1.5 | 3.2 | 5 | 7.3 |

**Sorted array vs heap** (throughput ratio, same workload, identical results verified):

| Operations | Price levels / side | Array ÷ heap | Faster |
| --- | --- | --- | --- |
| 100 | 50 | 0.83× | heap |
| 1,000 | 50 | 1.37× | sorted array |
| 10,000 | 50 | 1.34× | sorted array |
| 100,000 | 50 | 1.13× | sorted array |
| 100 | 5,000 | 1.08× | sorted array |
| 1,000 | 5,000 | 0.84× | heap |
| 10,000 | 5,000 | 1.26× | sorted array |
| 100,000 | 5,000 | 0.97× | heap |

_"Submitted orders/s" counts orders handed to the engine. "Trades/s" counts the trades those orders produced. They are different numbers._
<!-- BENCH:ENGINE:END -->

## End-to-end HTTP

Scenarios: 1) 100 orders, 2) 1,000 orders, 3) 10,000 orders, 4) concurrent order placement, 5) a target of 1,000 orders per second.

<!-- BENCH:HTTP:START -->
End to end through HTTP, authentication, validation, MongoDB transactions and the matching engine. Each scenario ran on a fresh database and a fresh API process, after a discarded warm-up; values are medians over the runs shown.

| Scenario | Load | Runs | Orders submitted | HTTP requests/s | Accepted (of completed) | Refused by rules (of completed) | Failed (of completed) | Trades executed | p50 ms | p95 ms | p99 ms | Dropped iterations | Interrupted iterations | API CPU % (mean / max) | API RSS max MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| s1-100-orders | 100 orders, 10 users | 3 | 100 | 14.9 | 100% | 0% | 0% | 73 | 407 | 1,680.6 | 2,091.7 | 0 | 0 | 43 / 119 | 179 |
| s2-1000-orders | 1,000 orders, 20 users | 3 | 1,000 | 20.1 | 100% | 0% | 0% | 702 | 722.1 | 2,441.9 | 3,804.2 | 0 | 0 | 58 / 149 | 253 |
| s3-10000-orders | 10,000 orders, 50 users | 3 | 10,000 | 25.3 | 100% | 0% | 0% | 7,316 | 1,698.8 | 4,631.8 | 6,880.2 | 0 | 0 | 70 / 165 | 324 |
| s4-concurrent-100vus | 100 users | 3 | 747 | 20.7 | 100% | 0% | 0% | 530 | 3,315.8 | 9,897.5 | 10,770.3 | 0 | 0 | 63 / 145 | 281 |
| s5-rate-1000-per-sec | 1,000/s | 3 | 1,249 | 20.8 | 100% | 0% | 0% | 876 | 33,520.2 | 52,389.5 | 53,728.4 | 27,533 | 1,218 | 73 / 178 | 399 |

_Accepted (of completed) = HTTP 201 divided by recorded completed submissions (`ordersSubmitted`), excluding dropped or interrupted iterations. Refused by rules = HTTP 422 (for example not enough funds or tickets in a random workload): the exchange working correctly. Failed = 5xx, 429, 503 or timeouts. "Dropped iterations" are requests k6 could not start because the target rate was not being met. When k6 did not emit an `interrupted_iterations` metric, interrupted arrival-rate iterations after `gracefulStop` are derived as `scheduled (rate × duration) − completed − dropped`._
<!-- BENCH:HTTP:END -->

## Read endpoints

<!-- BENCH:READS:START -->
Public and authenticated read-endpoint mix under `constant-arrival-rate` load (35% book, 25% ticker, 15% summary, 10% instruments, 10% open orders, 5% wallet).

| Run | Target rate | Requests completed | Achieved req/s | Failed rate | p50 ms | p95 ms | p99 ms | API CPU % (mean / max) | API RSS max MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| reads-300 | not recorded in JSON (run label: reads-300) | 5,627 | 140.69 | 0% | 3,952.33 | 12,047.95 | 13,961.54 | 67 / 178.4 | 377.6 |

| Endpoint | Avg ms | p50 ms | p95 ms | p99 ms | Max ms |
| --- | --- | --- | --- | --- | --- |
| book | 2,612.11 | 2,586.67 | 4,206.1 | 4,291.93 | 4,386.29 |
| ticker | 5,434.26 | 5,822.99 | 8,313.88 | 8,423.34 | 8,515.86 |
| summary | 2,660.39 | 2,662.76 | 4,247.65 | 4,337.64 | 4,451.69 |
| instruments | 9,266.52 | 10,452.39 | 14,353.32 | 15,021.71 | 15,313.49 |
| my_open_orders | 8,212.15 | 9,251.02 | 12,270.43 | 12,403.34 | 12,507.89 |
| wallet | 5,397.23 | 5,781.55 | 8,291.09 | 8,420.82 | 8,498.35 |
<!-- BENCH:READS:END -->

## WebSocket (scenario 6)

<!-- BENCH:WS:START -->
1,000 connections requested over 4 worker threads (authenticated), 200 orders accepted (target publishing rate: 20 orders/s, achieved: 8.1 orders/s).

| Connected | Failed | Dropped | Connect p50 / p95 / p99 (ms) | Market join p50 / p95 / p99 (ms) | Delivery p50 / p95 / p99 (ms) | Messages delivered | Lost | Server memory per connection (KB) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1,000 | 0% | 0 | 648.4 / 855.5 / 914.5 | 959.4 / 1,284.9 / 1,382 | 81.1 / 126.4 / 146.4 | 200,000 of 200,000 | 0% | 182.7 |

_Delivery latency runs from sending the order request until a subscriber receives the resulting book update, so it includes HTTP handling, the database transaction, matching and the socket send. The load generator runs on the same machine as the server._
<!-- BENCH:WS:END -->

## Database

<!-- BENCH:DB:START -->
MongoDB 7.0.50. Data in the database: 1,602 orders, 1,104 trades, 5,156 ledger entries, 80,000 tickets. 200 timed runs per query after a warm-up.

| Query | Uses an index | Collection scan | In-memory sort | Docs examined | Returned | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| my open orders | yes | no | **yes** | 3 | 3 | 3.25 | 4.39 | 5.94 |
| my order history | yes | no | **yes** | 19 | 19 | 3.54 | 4.36 | 6.27 |
| active orders of a market (book rebuild) | yes | no | no | 55 | 55 | 5.44 | 9.17 | 17.05 |
| latest order sequence of a market | yes | no | **yes** | 1 | 1 | 2.21 | 2.84 | 3.97 |
| recent trades of a market | yes | no | **yes** | 31 | 31 | 3.72 | 9.17 | 16.87 |
| my trades (buyer or seller) | yes | no | no | 21 | 21 | 3.25 | 8.54 | 14.71 |
| wallet history | yes | no | no | 21 | 21 | 3.17 | 5.96 | 10.85 |
| tickets to lock for a sell order | yes | no | **yes** | 217 | 5 | 3.19 | 5.08 | 6.17 |
| wallet balance | yes | no | no | 1 | 1 | 2.69 | 3.64 | 5.42 |
| 24h ticker statistics (aggregation) | yes | no | no | 259 | 259 | 4 | 5.14 | 5.68 |

**Rebuilding one market's order book from the database** (what restart recovery does):

| Active orders in the market | Rebuild ms (median of 5) | Range (ms) |
| --- | --- | --- |
| 1,000 | 56.8 | 42.8 – 79.3 |
| 10,000 | 418.2 | 277.5 – 636.2 |
| 50,000 | 712.8 | 567.9 – 902.2 |
<!-- BENCH:DB:END -->

## Bottlenecks discovered

### 1. Engine vs. end-to-end HTTP throughput (~10,000×–35,000× gap)
- In isolation, the production sorted-array `OrderBook` sustained **205,680–734,602** submitted orders/s (peaking at **734,602** orders/s and **p99 4.3 µs** on 100,000 operations with 50 price levels/side).
- End-to-end `POST /api/v1/orders` throughput across scenarios `s1`–`s5` ranged from **14.9** to **25.3** HTTP requests/s (median), with median p50 latency climbing from **407.0 ms** (`s1`) to **33,520.2 ms** (`s5`). While this ~10,000×–35,000× gap suggests the in-memory matching algorithm itself is unlikely to be the primary bottleneck in the HTTP write path, stage-level server profiling was not performed to measure the exact per-request time breakdown.

### 2. HTTP throughput plateau (~20–25 req/s) and queueing tail latency
- Scaling virtual users from `20` (`s2`: **20.1 req/s**) to `50` (`s3`: **25.3 req/s**) to `100` (`s4`: **20.7 req/s**) and up to `2,000` (`s5`: **20.8 req/s**) did not increase throughput beyond **~20–25 req/s**.
- Instead, extra concurrency accumulated in request queues, driving tail latency sharply higher:
  - `s1` (10 VUs): p50 **407.0 ms**, p95 **1,680.6 ms**, p99 **2,091.7 ms**
  - `s2` (20 VUs): p50 **722.1 ms**, p95 **2,441.9 ms**, p99 **3,804.2 ms**
  - `s3` (50 VUs): p50 **1,698.8 ms**, p95 **4,631.8 ms**, p99 **6,880.2 ms**
  - `s4` (100 VUs): p50 **3,315.8 ms**, p95 **9,897.5 ms**, p99 **10,770.3 ms**
  - `s5` (1,000/s target): p50 **33,520.2 ms**, p95 **52,389.5 ms**, p99 **53,728.4 ms** (max **54,911.1 ms** in r1)

### 3. S5 target rate failure (1,000/s target vs. 20.8/s achieved)
- Under `s5-rate-1000-per-sec` (`30,000` scheduled iterations over 30 s, `maxVUs: 2000`), only **1,249** iterations completed (median of `1,218`, `1,287`, `1,249`), while **27,533** iterations (median of `27,546`, `27,501`, `27,533`) were **dropped** because all 2,000 VUs saturated. Because `k6` did not emit an explicit `interrupted_iterations` metric, interrupted iterations after `gracefulStop` expired are derived as `30,000 − completed − dropped`: **1,236** (Run 1), **1,212** (Run 2), and **1,218** (Run 3), with a median of **1,218** (range **1,212–1,236**).
- Although **100.0%** of the `1,249` completed submissions returned HTTP `201` (`0%` `422` / `5xx`), the system met only **~2.1%** of the target arrival rate.

### 4. Server CPU, event loop, and memory telemetry (from monitor JSONs)
- **CPU & event-loop utilization (ELU):** Median mean API CPU was **43.0%** (`s1`, peak **118.6%**), **58.1%** (`s2`, peak **149.5%**), **70.4%** (`s3`, peak **164.8%**), **63.5%** (`s4`, peak **145.2%**), and **72.8%** (`s5`, peak **178.0%**); median mean ELU was **39.0%** (`s1`), **55.2%** (`s2`), **70.7%** (`s3`), **58.5%** (`s4`), and **70.1%** (`s5`), reaching **100%** peak ELU in `s3`–`s5`, `reads-300`, and `ws-1000`.
- **Event-loop delay & memory:** Mean p99 event-loop delay stayed at **16.0–23.2 ms** across `s1`–`s5` (with occasional spikes up to **543.16 ms** in `s3-r3`, **154.27 ms** in `s4-r3`, and **114.56 ms** in `s5-r3`). API RSS peaked at **179.2 MB** (`s1`), **253.4 MB** (`s2`), **324.1 MB** (`s3`), **281.3 MB** (`s4`), and **399.1 MB** (`s5`), with `heapUsed` peaking at **208.7 MB** (`s5-r2`).
- On average, the API process retained ~**29–45%** idle event-loop utilization (`55.2%–70.7%` mean ELU in `s2`–`s5`) while HTTP write throughput plateaued near **20–25 req/s**. However, ELU did hit **100%** peaks in `s3`–`s5` (alongside p99 delay spikes up to **543.16 ms** in `s3-r3`), and because stage-level profiling has not been performed, average idle ELU alone cannot prove how much time was spent waiting on external I/O versus lock/queue waits or synchronous JS spikes.

### 5. Database query plans: five in-memory sorts & `AssetUnit` scan amplification
- Across the 10 measured queries in `darkhold_bench` (`1,602` orders, `1,104` trades, `5,156` ledger entries, `80,000` tickets), there were **0 collection scans** (`COLLSCAN`), **but 5 queries triggered an in-memory `SORT` stage**:
  1. `my open orders` (p99 **5.94 ms**): `SORT, FETCH, IXSCAN, LIMIT`
  2. `my order history` (p99 **6.27 ms**): `LIMIT, FETCH, IXSCAN, SORT`
  3. `latest order sequence of a market` (p99 **3.97 ms**): `LIMIT, PROJECTION_SIMPLE, FETCH, IXSCAN, SORT`
  4. `recent trades of a market` (p99 **16.87 ms**): `LIMIT, FETCH, IXSCAN, SORT`
  5. `tickets to lock for a sell order` (p99 **6.17 ms**): `SORT, FETCH, IXSCAN, LIMIT`
- In particular, **ticket locking for sell orders** (`AssetUnit.find({ ownerId, instrumentId, status: 'OWNED' }).sort({ _id: 1 }).limit(5)`) examined **217 documents** to return **5** because the `{ ownerId: 1, instrumentId: 1, status: 1 }` index does not trail with `_id`, forcing MongoDB to read and sort every owned unit for that user/instrument pair.

### 6. Read-endpoint saturation (`reads-300`)
- At a configured `constant-arrival-rate` of 300 req/s (`reads-300`), the API achieved **140.69 req/s** (`5,627` requests completed, `0.00%` failed rate) with overall p50 **3,952.33 ms**, p95 **12,047.95 ms**, and p99 **13,961.54 ms** (API CPU **67.0%** mean / **178.4%** peak, ELU **64.7%** mean / **100%** peak, delay p99 mean **35.9 ms** / peak **146.5 ms**, RSS max **377.6 MB**).
- **`instruments` (`GET /api/v1/instruments?limit=12`) recorded the highest latency** of all six endpoints (avg **9,266.52 ms**, p50 **10,452.39 ms**, p95 **14,353.32 ms**, p99 **15,021.71 ms**, max **15,313.49 ms**), followed by `my_open_orders` (p99 **12,403.34 ms**), `ticker` (p99 **8,423.34 ms**), `wallet` (p99 **8,420.82 ms**), `summary` (p99 **4,337.64 ms**), and `book` (p99 **4,291.93 ms**).

### 7. WebSocket fan-out (`ws-1000`)
- All **1,000** authenticated Socket.IO connections succeeded (`0.00%` failed, `0` dropped during test; connect p99 **914.5 ms**, `market:join` p99 **1,382.0 ms**), delivering **200,000 of 200,000** `book:update` messages (**0.000% loss**) at **p50 81.1 ms / p95 126.4 ms / p99 146.4 ms** delivery latency and **182.7 KB** server RSS per connection (peak CPU **202.2%**, ELU mean **70.2%**, RSS max **303.0 MB**).
- While the target publishing rate was **20 orders/s**, the benchmark client achieved **8.1 orders/s** (`orderHttpMs` mean **122.83 ms**, p99 **186.27 ms**), because `ws.bench.js` awaits each `POST /api/v1/orders` response sequentially before pacing the next order.

### 8. Hypotheses for the ~20–25 req/s HTTP write ceiling (unverified; no stage-level profiling performed)
- **Hypothesis A — Two sequential MongoDB replica-set transactions per order:** `placeOrder` runs two separate ACID transactions (`acceptOrder` and `settleResult`) across `Order`, `Wallet`, `LedgerTransaction`, `LedgerEntry`, `AssetUnit`, `Trade`, and `IdempotencyRecord`, plus journal operations inside single-node Docker MongoDB 7.0.50. Database transaction round-trips and write-conflict/lock waits could explain why throughput stalls near ~20–25 req/s while average ELU stays below 100%, though this has not been confirmed by MongoDB or application profiling.
- **Hypothesis B — Per-market `orderQueue` serialization across 4 instruments:** Requests for the same `instrumentId` execute sequentially through `orderQueue`; if each queued task awaits two DB transactions across only 4 benchmark markets, queue serialization could cap concurrent write progress and turn higher VU counts into queue wait time. This remains an unverified hypothesis because per-stage queue wait time was not instrumented.
- **Hypothesis C — Shared single-host CPU/Docker contention:** Running `k6`, Node.js, and Docker MongoDB on one 12-logical-processor laptop may amplify tail latency under saturation in both `s5` and `reads-300` (where `instruments` multi-collection lookups showed the highest p99 latency). Stage-level server tracing and MongoDB profiling are needed to separate and quantify each factor.

## Optimizations performed (before and after)

**Production decision:** No production code optimizations were implemented in Milestone 11; the existing sorted-array `BookSide` remains the production price index. `BookSideHeap` (`backend/benchmarks/lib/BookSideHeap.js`) was built and benchmarked strictly as an alternative candidate.

### Sorted array vs. heap price-index comparison (measured)
- Across the 8 `(size, priceLevels)` configurations (7 measured runs after 3 warm-ups each), the **sorted array won 5 of 8 configurations** (`1,000`, `10,000`, `100,000` ops at `50` levels/side: **1.37×**, **1.34×**, **1.13×**; `100` and `10,000` ops at `5,000` levels/side: **1.08×**, **1.26×**).
- On the largest **100,000-operation** workloads:
  - **Narrow book (`50` levels/side):** sorted array achieved **734,602** orders/s (p99 **4.3 µs**, CV **12.2%**) vs. heap **647,768** orders/s (p99 **4.8 µs**, CV **11.0%**), a **1.13×** win for the sorted array.
  - **Wide book (`5,000` levels/side):** heap achieved **520,009** orders/s (p99 **5.0 µs**, CV **7.3%**) vs. sorted array **502,596** orders/s (p99 **6.8 µs**, CV **9.9%**), a marginal **3.5%** (`0.97×` array ÷ heap) win for the heap.
- **Run-to-run variability:** Small/medium batches exhibited higher dispersion (up to **36.4% CV** for `array` at `1,000` ops / 50 levels and **71.4% CV** for `heap` at `10,000` ops / 50 levels), whereas `100,000`-op runs stabilized at **7.3%–12.2% CV**. Keeping `BookSide` avoids lazy-deletion heap bloat on typical books while delivering higher median throughput on narrow and medium books.

### Candidate Phase 2 optimizations (not yet implemented)
| Candidate change | Target metric | Expected mechanism | Status |
|---|---|---|---|
| Append `_id: 1` to `{ ownerId: 1, instrumentId: 1, status: 1 }` on `AssetUnit` and align query sort indexes for the 5 `SORT` queries | DB query `docsExamined`, in-memory `SORT` removal | Eliminates 217-doc scan + in-memory sorts on order/trade/ticket paths | Proposed (Phase 2) |
| Combine or streamline two-phase order settlement transactions | HTTP write req/s & p95/p99 | Reduces MongoDB replica-set transaction round-trips per order | Proposed (Phase 2) |
| Cache/denormalize `GET /instruments` catalog enrichment | `reads` p99 (`instruments` currently **15,021.7 ms**) | Avoids repeated multi-collection joins under read saturation | Proposed (Phase 2) |
| Multi-process market sharding + Redis pub/sub fan-out | Aggregate HTTP & WS scale across cores/processes | Scales beyond single Node process and per-process `orderQueue` | Proposed (Phase 2) |

## Resume summary

Measured statements derived strictly from the saved benchmark results above:

- Built a deterministic price-time-priority matching engine in Node.js sustaining a median **734,602** submitted orders/sec (**259,155** trades/sec) with **p99 4.3 µs** per order in isolated single-process benchmarks (100,000-operation seeded workload, 50 price levels/side; not end-to-end HTTP capacity).
- Load-tested the order API end to end (Express, Zod validation, MongoDB replica-set transactions, double-entry ledger settlement): **25.3** HTTP requests/sec median throughput at **p95 4,631.8 ms / p99 6,880.2 ms** with **0.00%** failed requests across 10,000 orders (50 VUs, scenario 3), and **20.8** HTTP requests/sec (**p95 52,389.5 ms / p99 53,728.4 ms**, **0.00%** failed among 1,249 completed requests, **27,533** dropped and **1,218** derived interrupted iterations [range 1,212–1,236]) under a 1,000 orders/sec target arrival rate (scenario 5) on an Intel Core i7-1355U (12 logical processors, 15.7 GB RAM, Windows, Docker MongoDB 7.0.50).
- Delivered live order-book updates over authenticated Socket.IO to **1,000** concurrent WebSocket clients (**0.00%** connection failures, **0** dropped connections) with **200,000 of 200,000** updates delivered (**0.000%** observed message loss) and **p99 146.42 ms** delivery latency (200 sequential limit orders placed at **8.1** orders/sec achieved vs. 20/sec target).
- Benchmarked MongoDB query plans and crash-recovery order-book reconstruction, rebuilding a **50,000**-active-order book from the database in a median **712.8 ms** (range **567.9–902.2 ms**).

## Known limitations

- **Single-machine contention:** The load generator (`k6` / Node.js workers), Node.js API server, and Docker MongoDB replica set all ran on the same 12-logical-processor laptop (`15.7 GB` RAM), competing for CPU, memory, and disk I/O. Results characterize this co-located setup only and cannot verify what separate hosts would achieve.
- **Uncommitted working tree at measurement time:** All 36 result files record git commit `46c9d70 (with uncommitted changes)` because Milestone 11 benchmark scripts and tests were unmerged in the working tree during execution.
- **Synthetic seeded workloads:** Order placement, read mixes, and WebSocket tests use deterministic pseudo-random distributions (`seed 1`), pre-generated JWT tokens (skipping `POST /auth/login` bcrypt hashing), and uniform trader/instrument selection across 4 markets, which do not model real production bursts or skewed hot markets.
- **Limited repetitions and run-to-run variability:** HTTP scenarios ran **3** repetitions each, while `reads-300`, `ws-1000`, and `db` ran **1** pass each; smaller engine runs showed up to **36.4%–71.4% CV**, and `s3-r3` experienced an event-loop delay spike (**543.16 ms**) relative to `r1`/`r2`.
- **Interrupted iterations in `s5`:** `k6` v2.4.0 did not emit an explicit `interrupted_iterations` metric in `rawMetrics`, so interrupted iterations after `gracefulStop` are derived from `scheduled (30,000) − completed − dropped`: **1,236** (Run 1), **1,212** (Run 2), and **1,218** (Run 3), median **1,218** (range **1,212–1,236**).
- **Benchmark-specific server settings:** `benchmarks/bench.env` raised `RATE_LIMIT_MAX` and `AUTH_RATE_LIMIT_MAX` to `100,000,000`, set `LOG_LEVEL=error`, and enabled `BENCH_METRICS=true` so rate limiters and info logging would not obscure transaction/engine behavior.
- **Single Node.js process:** One Node.js process with per-market `orderQueue` serialization; horizontal scaling and Redis Streams fan-out are Phase 2 topics.
