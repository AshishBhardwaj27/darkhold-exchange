# Performance

> Every number inside the generated sections below was **measured** by the scripts in `backend/benchmarks/`, on the
> machine described under *Environment*. Nothing here is estimated or copied from elsewhere. Refresh these sections with
> `npm run bench:report` (from `backend/`). How to run everything: [docs/benchmarking.md](docs/benchmarking.md).

## Environment

<!-- BENCH:ENV:START -->
- **Machine:** Apple M1, 8 logical cores, 8 GB RAM
- **OS:** darwin 27.0.0 (arm64)
- **Node.js:** v22.20.0
- **MongoDB:** 7.0.50 (single-node replica set, in Docker)
- **Redis:** not used in Phase 1
- **Code version:** 72dfa63 (with uncommitted changes)
- **Measured:** 2026-12-17T03:48:14.754Z
- **API settings during load tests:** NODE_ENV=production, log level error, queue limit 5,000 orders per market, rate limit 100,000,000 requests per minute
<!-- BENCH:ENV:END -->

Within each run, the load generator, API, and MongoDB shared one machine and its CPU. Results describe these co-located setups only.

The archived results include earlier Windows / Intel i7-1355U runs and newer macOS / Apple M1 runs. The environment block above describes the newest run. HTTP rows are grouped by machine when matching monitor data is available; compare results within the same machine cohort.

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
Matching engine only (no HTTP, no database). 7 measured runs after 3 warm-ups, seed 1. Reading the clock costs about 0.041 µs per call and is included in the latency figures.

| Price index | Operations | Price levels / side | Submitted orders/s (median) | Range (min – max) | Trades/s | p50 µs | p95 µs | p99 µs | Spread (CV %) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| sorted array | 100 | 50 | 1,292,499 | 1,125,071 – 1,454,519 | 358,163 | 0.58 | 1.08 | 1.46 | 8.3 |
| heap | 100 | 50 | 1,328,700 | 1,291,519 – 1,357,605 | 368,194 | 0.58 | 1.08 | 1.42 | 1.8 |
| sorted array | 1,000 | 50 | 1,391,587 | 1,239,664 – 1,451,759 | 450,656 | 0.54 | 1.21 | 1.96 | 5.1 |
| heap | 1,000 | 50 | 1,320,734 | 1,281,565 – 1,462,563 | 427,711 | 0.54 | 1.29 | 2.25 | 4.7 |
| sorted array | 10,000 | 50 | 1,401,386 | 1,352,434 – 1,430,405 | 471,759 | 0.54 | 1.25 | 2.17 | 2.1 |
| heap | 10,000 | 50 | 1,184,428 | 403,870 – 1,337,841 | 398,722 | 0.58 | 1.63 | 3 | 34.9 |
| sorted array | 100,000 | 50 | 1,906,865 | 1,850,033 – 1,919,300 | 672,709 | 0.33 | 0.79 | 1.5 | 1.3 |
| heap | 100,000 | 50 | 1,630,820 | 1,415,450 – 1,853,740 | 575,325 | 0.42 | 1 | 1.96 | 10.1 |
| sorted array | 100 | 5,000 | 1,313,954 | 1,255,962 – 1,359,184 | 443,262 | 0.58 | 1.25 | 2 | 2.7 |
| heap | 100 | 5,000 | 1,314,860 | 1,223,704 – 1,382,062 | 443,567 | 0.58 | 1.25 | 2.08 | 4.3 |
| sorted array | 1,000 | 5,000 | 1,165,354 | 1,098,136 – 1,176,098 | 376,010 | 0.63 | 1.38 | 2.75 | 2.3 |
| heap | 1,000 | 5,000 | 1,238,867 | 1,142,828 – 1,307,750 | 399,729 | 0.58 | 1.33 | 2.5 | 4.3 |
| sorted array | 10,000 | 5,000 | 1,169,614 | 1,071,781 – 1,250,688 | 384,903 | 0.67 | 1.25 | 2.17 | 5.2 |
| heap | 10,000 | 5,000 | 1,201,333 | 1,083,768 – 1,236,437 | 395,341 | 0.63 | 1.33 | 2.42 | 4.3 |
| sorted array | 100,000 | 5,000 | 1,488,936 | 1,156,519 – 1,505,032 | 507,169 | 0.5 | 1.04 | 2.71 | 9.7 |
| heap | 100,000 | 5,000 | 1,371,642 | 960,177 – 1,440,038 | 467,216 | 0.5 | 1.13 | 2.17 | 14.9 |

**Sorted array vs heap** (throughput ratio, same workload, identical results verified):

| Operations | Price levels / side | Array ÷ heap | Faster |
| --- | --- | --- | --- |
| 100 | 50 | 0.97× | heap |
| 1,000 | 50 | 1.05× | sorted array |
| 10,000 | 50 | 1.18× | sorted array |
| 100,000 | 50 | 1.17× | sorted array |
| 100 | 5,000 | 1× | heap |
| 1,000 | 5,000 | 0.94× | heap |
| 10,000 | 5,000 | 0.97× | heap |
| 100,000 | 5,000 | 1.09× | sorted array |

_"Submitted orders/s" counts orders handed to the engine. "Trades/s" counts the trades those orders produced. They are different numbers._
<!-- BENCH:ENGINE:END -->

## End-to-end HTTP

Scenarios: 1) 100 orders, 2) 1,000 orders, 3) 10,000 orders, 4) concurrent order placement, 5) a target of 1,000 orders per second.

<!-- BENCH:HTTP:START -->
End to end through HTTP, authentication, validation, MongoDB transactions and the matching engine. Each scenario ran on a fresh database and a fresh API process, after a discarded warm-up; values are medians over the runs shown.

| Scenario | Load | Runs | Orders submitted | HTTP requests/s | Accepted (of completed) | Refused by rules (of completed) | Failed (of completed) | Trades executed | p50 ms | p95 ms | p99 ms | Dropped iterations | Interrupted iterations | API CPU % (mean / max) | API RSS max MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| s1-100-orders (Windows / Intel i7-1355U) | 100 orders, 10 users | 3 | 100 | 14.9 | 100% | 0% | 0% | 73 | 407 | 1,680.6 | 2,091.7 | 0 | 0 | 43 / 119 | 179 |
| s2-1000-orders (Windows / Intel i7-1355U) | 1,000 orders, 20 users | 3 | 1,000 | 20.1 | 100% | 0% | 0% | 702 | 722.1 | 2,441.9 | 3,804.2 | 0 | 0 | 58 / 149 | 253 |
| s3-10000-orders (Windows / Intel i7-1355U) | 10,000 orders, 50 users | 3 | 10,000 | 25.3 | 100% | 0% | 0% | 7,316 | 1,698.8 | 4,631.8 | 6,880.2 | 0 | 0 | 70 / 165 | 324 |
| s4-concurrent-100vus (Windows / Intel i7-1355U) | 100 users | 3 | 747 | 20.7 | 100% | 0% | 0% | 530 | 3,315.8 | 9,897.5 | 10,770.3 | 0 | 0 | 63 / 145 | 281 |
| s5-rate-1000-per-sec (Windows / Intel i7-1355U) | 1,000/s | 3 | 1,249 | 20.8 | 100% | 0% | 0% | 876 | 33,520.2 | 52,389.5 | 53,728.4 | 27,533 | 1,218 | 73 / 178 | 399 |
| s2-1000-orders (macOS / M1) | 1,000 orders, 20 users | 4 | 1,000 | 72.3 | 100% | 0% | 0% | 706 | 182.1 | 741.2 | 1,331.4 | 0 | 0 | 44 / 87 | 192 |
| s1-100-orders (macOS / M1) | 100 orders, 10 users | 3 | 100 | 52.1 | 100% | 0% | 0% | 73 | 97 | 553.1 | 685.6 | 0 | 0 | 25 / 89 | 142 |
| s3-10000-orders (macOS / M1) | 10,000 orders, 50 users | 3 | 10,000 | 91.9 | 100% | 0% | 0% | 7,326 | 419.5 | 1,452.9 | 1,879.8 | 0 | 0 | 53 / 93 | 217 |
| s4-concurrent-100vus (macOS / M1) | 100 users | 3 | 2,316 | 73 | 100% | 0% | 0% | 1,636 | 1,319.7 | 2,837.9 | 3,275.4 | 0 | 0 | 50 / 91 | 186 |
| s5-rate-1000-per-sec (macOS / M1) | 1,000/s | 3 | 4,348 | 80.1 | 100% | 0% | 0% | 3,125 | 21,898.5 | 26,268.2 | 27,126.8 | 25,652 | 0 | 53 / 141 | 315 |
| mkts1-2000-orders (macOS / M1) | 2,000 orders, 40 users | 2 | 2,000 | 25.1 | 100% | 0% | 0% | 1,447 | 1,209.3 | 3,815.8 | 4,913.4 | 0 | 0 | 32 / 63 | 109 |
| mkts2-2000-orders (macOS / M1) | 2,000 orders, 40 users | 2 | 2,000 | 34.9 | 100% | 0% | 0% | 1,451 | 968.6 | 2,747.1 | 3,546.7 | 0 | 0 | 41 / 90 | 154 |
| mkts4-2000-orders (macOS / M1) | 2,000 orders, 40 users | 2 | 2,000 | 26 | 100% | 0% | 0% | 1,420 | 1,140.1 | 4,482.8 | 6,402.6 | 0 | 0 | 45 / 114 | 142 |
| mkts8-2000-orders (macOS / M1) | 2,000 orders, 40 users | 2 | 2,000 | 19.2 | 100% | 0% | 0% | 1,423 | 1,177.8 | 7,400.6 | 11,370.8 | 0 | 0 | 40 / 119 | 122 |
| prof-s2 (macOS / M1) | 1,000 orders, 20 users | 1 | 1,000 | 35.3 | 100% | 0% | 0% | 706 | 344.5 | 1,694.8 | 3,193.9 | 0 | 0 | 47 / 94 | 128 |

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
MongoDB 7.0.50. Data in the database: 1,300 orders, 897 trades, 4,252 ledger entries, 80,000 tickets. 200 timed runs per query after a warm-up.

| Query | Uses an index | Collection scan | In-memory sort | Docs examined | Returned | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| my open orders | yes | no | **yes** | 2 | 2 | 1.9 | 9.12 | 32.45 |
| my order history | yes | no | no | 18 | 18 | 1.56 | 3.45 | 5.64 |
| active orders of a market (book rebuild) | yes | no | no | 52 | 52 | 1.81 | 3.88 | 5.12 |
| latest order sequence of a market | yes | no | no | 1 | 1 | 0.82 | 1.47 | 2.02 |
| recent trades of a market | yes | no | no | 31 | 31 | 0.93 | 1.52 | 2.09 |
| my trades (buyer or seller) | yes | no | no | 21 | 21 | 0.84 | 1.02 | 1.18 |
| wallet history | yes | no | no | 21 | 21 | 0.76 | 1.25 | 1.74 |
| tickets to lock for a sell order | yes | no | no | 5 | 5 | 0.63 | 0.71 | 0.81 |
| wallet balance | yes | no | no | 1 | 1 | 0.54 | 0.63 | 0.71 |
| 24h ticker statistics (aggregation) | yes | no | no | 227 | 227 | 1.11 | 1.53 | 1.94 |

**Rebuilding one market's order book from the database** (what restart recovery does):

| Active orders in the market | Rebuild ms (median of 5) | Range (ms) |
| --- | --- | --- |
| 1,000 | 16 | 13.8 – 21.5 |
| 10,000 | 100.4 | 97.1 – 108.6 |
| 50,000 | 573.1 | 529.8 – 624.7 |
<!-- BENCH:DB:END -->

## Where the time goes (one order)

<!-- BENCH:PIPELINE:START -->
Traced runs: stage timings and MongoDB command counts per order. Tracing adds a little overhead, so read these for proportions, not as throughput figures.

**pipeline-1vu**: 300 orders, 1 at a time, 15 orders/s. Client-side latency p50 29.3 ms, p95 180.2 ms. Server-side handler p50 28.1 ms, p95 179.1 ms. MongoDB commands per order: 22.6; time spent in them per order: 60 ms (summed over commands).

| Stage (milliseconds) | Count | Mean | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| 0 replay check | 300 | 1.01 | 0.88 | 1.71 | 2.93 |
| 1 queue wait | 300 | 0 | 0 | 0.01 | 0.01 |
| 2 in queue: total | 300 | 61.79 | 23.71 | 175.05 | 297.21 |
| 2.1 load market | 300 | 0 | 0 | 0.01 | 0.01 |
| 2.2 transaction A (accept) | 300 | 10.41 | 9.79 | 15.87 | 22.17 |
| 2.3 matching engine | 300 | 0.04 | 0.04 | 0.07 | 0.11 |
| 2.4 transaction B (settle) | 300 | 48.58 | 7.26 | 159.01 | 285.03 |
| 2.5 publish events | 300 | 0.15 | 0.13 | 0.33 | 0.44 |
| 2.6 build response | 300 | 2.58 | 2.2 | 4.63 | 9.36 |

| MongoDB command | Per order | ms per order |
| --- | --- | --- |
| find | 10.5 | 44.85 |
| insert | 4.98 | 3.79 |
| update | 4.81 | 5.51 |
| commitTransaction | 2 | 5.05 |
| aggregate | 0.36 | 0.85 |

**pipeline-20vu**: 600 orders, 20 at a time, 27.3 orders/s. Client-side latency p50 589.5 ms, p95 1,815 ms. Server-side handler p50 588.1 ms, p95 1,812.7 ms. MongoDB commands per order: 23.3; time spent in them per order: 131.9 ms (summed over commands).

| Stage (milliseconds) | Count | Mean | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| 0 replay check | 600 | 2.71 | 1.69 | 7.93 | 14.74 |
| 1 queue wait | 600 | 580.77 | 467.9 | 1,604.54 | 2,503.3 |
| 2 in queue: total | 600 | 130.51 | 52.3 | 443.42 | 803.45 |
| 2.1 load market | 600 | 0.28 | 0.25 | 0.57 | 0.98 |
| 2.2 transaction A (accept) | 600 | 26.01 | 17.98 | 60.67 | 186.43 |
| 2.3 matching engine | 600 | 0.05 | 0.04 | 0.1 | 0.21 |
| 2.4 transaction B (settle) | 600 | 99.07 | 11.87 | 394.87 | 769.33 |
| 2.5 publish events | 600 | 0.16 | 0.13 | 0.36 | 0.76 |
| 2.6 build response | 600 | 4.9 | 3.14 | 11.27 | 24.21 |

| MongoDB command | Per order | ms per order |
| --- | --- | --- |
| find | 10.72 | 97.09 |
| update | 5.12 | 13.26 |
| insert | 5 | 8.89 |
| commitTransaction | 2 | 10.42 |
| aggregate | 0.3 | 1.69 |
| abortTransaction | 0.12 | 0.5 |
<!-- BENCH:PIPELINE:END -->

## Findings from diagnostics

### Order placement: database work and queueing dominate the matching engine

- In the traced 1-at-a-time run, the matching engine averaged **0.05 ms** per order, while transaction A averaged **12.18 ms** and transaction B averaged **52.79 ms**. MongoDB commands totaled **65.8 ms per order** when their individual durations are summed.
- At concurrency 20, mean queue wait rose to **580.77 ms** (p95 **1,604.54 ms**). Transaction B averaged **99.07 ms**, and MongoDB command time summed to **131.9 ms per order**. The 600 requests all returned HTTP 201, while the trace recorded 69 failed MongoDB update commands and 69 transaction aborts; the workload completed, but the source of these transient command failures merits follow-up. The engine still averaged **0.06 ms**.
- This identifies MongoDB work and per-market queueing as the main measured contributors in these traced runs. Mongo command durations are summed across commands and are not a separate wall-clock total; the traced runs also have only one sample at each concurrency and add measurement overhead.

### CPU profile

The 1,000-order, 20-VU profile recorded about **22.3 seconds of busy sampled CPU time**. Largest groups were `mongodb` (**21.5%**), Node.js internals (**20.5%**), V8/native code (**16.1%**), Mongoose (**15.8%**), BSON (**6.7%**) and `bcryptjs` (**6.0%**). The matching-engine module accounted for about **0.2%**. This profile is evidence about this local run, not a production CPU allocation forecast.

### Database query plans and order-book rebuild

The ten measured query plans had **no collection scans**. `my open orders` was the only query with a blocking in-memory `SORT`; it examined **2** documents and returned **2**. Sell-ticket selection used the index without an in-memory sort and examined exactly **5** documents to return **5**, after adding the `_id` index suffix. Rebuilding a book took a median **16 ms** for 1,000 active orders, **100.4 ms** for 10,000, and **573.1 ms** for 50,000.

### Market-count scaling

Each run submitted 2,000 orders with 40 VUs; both repeats at each market count accepted all orders with no failed, limited, dropped, or interrupted iterations. Median achieved request rates were **25.1/s** (1 market), **34.9/s** (2), **26.0/s** (4), and **19.2/s** (8). Median p95 latency was **3.82 s**, **2.75 s**, **4.48 s**, and **7.40 s**, respectively. The repeats varied, so these runs show a performance decline at 8 markets on this shared laptop, not a reliable capacity curve.

### Existing saturation and read/WebSocket results

The separate `s5` 1,000/s arrival-rate test achieved about **20.8 requests/s** and recorded substantial dropped iterations. The `reads-300` test achieved **140.69 requests/s** with p95 **12.05 s**. The `ws-1000` test delivered all **200,000** book updates with p99 delivery latency **146.4 ms**. These are single-machine benchmark results with the load generator, API, and MongoDB sharing resources.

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

Measured statements derived from the saved benchmark results above:

- Built a deterministic price-time-priority matching engine in Node.js. On the Apple M1 benchmark run, the sorted-array implementation reached **1.91 million** submitted orders/sec with **p99 1.5 µs** on a 100,000-operation, 50-price-level workload; this is isolated engine throughput, not HTTP capacity.
- Traced order placement on the Apple M1: the engine averaged about **0.05 ms** per order, while MongoDB command durations summed to **60 ms** at concurrency 1. At concurrency 20, mean queue wait was **580.8 ms**, transaction B averaged **99.1 ms**, and the 600 submitted requests all returned HTTP 201.
- Compared market counts on the Apple M1 with 40 VUs and 2,000 orders per run: the two-run median was **34.9 HTTP requests/sec** at 2 markets and **19.2 requests/sec** at 8 markets, with all orders accepted. Results are local to this workload and laptop.
- Earlier Windows / Intel i7-1355U WebSocket results delivered **200,000 of 200,000** book updates to 1,000 clients with **p99 146.4 ms** delivery latency. This is a separate machine cohort from the newer macOS measurements.

## Known limitations

- **Different machine cohorts:** The saved archive includes Windows / Intel i7-1355U / Node.js 24 baseline data and macOS / Apple M1 / Node.js 22 diagnostics. The environment block shows the newest run; rows include a machine suffix where monitor data identifies the cohort.
- **Shared-machine contention:** The load generator, API, and Docker MongoDB shared the host during each run, competing for CPU, memory, and disk I/O. Results characterize those co-located setups and cannot establish performance on separate hosts.
- **Uncommitted working tree at measurement time:** The latest results record commit `72dfa63` with uncommitted changes; diagnostics were run before these edits were committed.
- **Synthetic seeded workloads:** Orders use deterministic pseudo-random distributions and pre-generated JWT tokens. Market-count tests used 100 traders, 200 units per trader per market, and uniform market selection; they do not represent production bursts or hot-market skew.
- **Limited repetitions:** The market-count scenarios have two repeats per market count. The traced pipeline runs and CPU profile are single runs; database timings and the older reads/WebSocket scenarios also have limited repeats. Treat small differences as directional.
- **Interrupted iterations in the Windows `s5` cohort:** k6 did not emit an explicit `interrupted_iterations` metric in `rawMetrics`, so interrupted iterations after `gracefulStop` are derived from scheduled minus completed and dropped iterations.
- **Benchmark-specific server settings:** `benchmarks/bench.env` raised `RATE_LIMIT_MAX` and `AUTH_RATE_LIMIT_MAX` to `100,000,000`, set `LOG_LEVEL=error`, and enabled `BENCH_METRICS=true` so rate limiters and info logging would not obscure transaction/engine behavior.
