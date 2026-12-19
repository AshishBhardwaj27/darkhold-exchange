# Performance

> Every number inside the generated sections below was **measured** by the scripts in `backend/benchmarks/`, on the
> machine described under *Environment*. Nothing here is estimated or copied from elsewhere. Refresh these sections with
> `npm run bench:report` (from `backend/`). How to run everything: [docs/benchmarking.md](docs/benchmarking.md).


> **Which numbers are from when.** An index fix (see *Optimizations performed*) changed performance a lot. Measured **before** the
> fix: the HTTP, read-endpoint, WebSocket, database and "Where the time goes" sections, the market-count scaling, and *Findings from
> diagnostics*. Measured **after** the fix: the *Dutch auctions* section and the "after" columns under *Optimizations performed*.
> The matching-engine results do not depend on the fix. The pre-fix runs are kept in `backend/benchmarks/results/` (the pre-fix
> auction runs in `archive-before-lock-index/`), and the Windows results also predate the fix.

## Environment

<!-- BENCH:ENV:START -->
- **Machine:** Apple M1, 8 logical cores, 8 GB RAM
- **OS:** darwin 27.0.0 (arm64)
- **Node.js:** v22.20.0
- **MongoDB:** 7.0.50 (single-node replica set, in Docker)
- **Redis:** not used in Phase 1
- **Code version:** c233701 (with uncommitted changes)
- **Measured:** 2026-12-17T04:25:04.641Z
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
Traced runs: stage timings and MongoDB command counts per order. Tracing adds a little overhead, so read these for proportions, not as throughput figures. Per-trade/per-order sub-stage counts can exceed the order count when orders create multiple trades or a transaction retries.

**pipeline-1vu**: 300 orders, 1 at a time, 16.4 orders/s. Client-side latency p50 27.3 ms, p95 177.4 ms. Server-side handler p50 26.4 ms, p95 176.2 ms. MongoDB commands per order: 22.6; time spent in them per order: 53.8 ms (summed over commands).

| Stage (milliseconds) | Count | Mean | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| 0 replay check | 300 | 0.88 | 0.77 | 1.42 | 2.22 |
| 1 queue wait | 300 | 0 | 0 | 0 | 0.01 |
| 2 in queue: total | 300 | 56.67 | 21.44 | 173.71 | 198.6 |
| 2.1 load market | 300 | 0 | 0 | 0.01 | 0.01 |
| 2.2 transaction A (accept) | 300 | 9.37 | 8.76 | 13.62 | 20.55 |
| 2.3 matching engine | 300 | 0.04 | 0.03 | 0.07 | 0.1 |
| 2.4 transaction B (1 trade) | 86 | 67.35 | 60.31 | 107.48 | 133 |
| 2.4 transaction B (2+ trades) | 58 | 122.57 | 121.93 | 191.59 | 279.93 |
| 2.4 transaction B (no trades) | 156 | 3.84 | 2.96 | 6.38 | 48.55 |
| 2.4a look up makers | 144 | 1.08 | 0.93 | 1.79 | 3.53 |
| 2.4b move tickets (per trade) | 209 | 49.74 | 47.7 | 89.09 | 116.19 |
| 2.4c settle money (per trade) | 209 | 5.89 | 5.59 | 8.91 | 12.3 |
| 2.4d insert trades | 144 | 1.55 | 1.51 | 2.52 | 3.29 |
| 2.4e update orders (per order) | 509 | 1.13 | 0.98 | 1.95 | 3.73 |
| 2.4f release holdings | 8 | 18.86 | 3.57 | 48.14 | 48.14 |
| 2.5 publish events | 300 | 0.15 | 0.1 | 0.35 | 0.42 |
| 2.6 build response | 300 | 2.1 | 1.88 | 3.29 | 6.74 |

| MongoDB command / collection | Per order | ms per order | Failed |
| --- | --- | --- | --- |
| find asset_units | 1.16 | 33.4 | 0 |
| commitTransaction | 2 | 4.62 | 0 |
| find trades | 1.69 | 1.92 | 0 |
| update asset_units | 1.17 | 1.9 | 0 |
| update wallets | 1.95 | 1.44 | 0 |
| update orders | 1.7 | 1.28 | 0 |
| find orders | 1.48 | 1.05 | 0 |
| find instruments | 1.35 | 0.98 | 0 |
| find ledger_transactions | 1.25 | 0.92 | 0 |
| find users | 1 | 0.9 | 0 |
| insert ledger_transactions | 1.25 | 0.82 | 0 |
| insert ledger_entries | 1.25 | 0.81 | 0 |
| find idempotency_keys | 1 | 0.67 | 0 |
| aggregate trades | 0.35 | 0.65 | 0 |
| insert orders | 1 | 0.61 | 0 |
| insert idempotency_keys | 1 | 0.55 | 0 |
| find categories | 1 | 0.49 | 0 |
| insert trades | 0.48 | 0.4 | 0 |
| find wallets | 0.54 | 0.38 | 0 |

**pipeline-20vu**: 600 orders, 20 at a time, 32.4 orders/s. Client-side latency p50 461.5 ms, p95 1,588.5 ms. Server-side handler p50 455.7 ms, p95 1,586 ms. MongoDB commands per order: 22.7; time spent in them per order: 103.1 ms (summed over commands). Failed MongoDB commands: WriteConflict ×42, NoSuchTransaction ×42.

| Stage (milliseconds) | Count | Mean | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| 0 replay check | 600 | 2.01 | 1.48 | 5.04 | 10.15 |
| 1 queue wait | 600 | 496.43 | 357.03 | 1,460.19 | 2,297.48 |
| 2 in queue: total | 600 | 103.39 | 49.93 | 333.97 | 553.12 |
| 2.1 load market | 600 | 0.23 | 0.24 | 0.5 | 0.91 |
| 2.2 transaction A (accept) | 600 | 19.7 | 15.98 | 43.39 | 68.03 |
| 2.3 matching engine | 600 | 0.05 | 0.04 | 0.09 | 0.19 |
| 2.4 transaction B (1 trade) | 164 | 125.89 | 98.32 | 285.52 | 582.74 |
| 2.4 transaction B (2+ trades) | 113 | 223.33 | 184.26 | 420.22 | 1,025.26 |
| 2.4 transaction B (no trades) | 323 | 5.97 | 4.57 | 12.4 | 31.98 |
| 2.4a look up makers | 314 | 2.03 | 1.49 | 5.15 | 7.74 |
| 2.4b move tickets (per trade) | 458 | 81.19 | 68.19 | 186.53 | 330.79 |
| 2.4c settle money (per trade) | 458 | 9.07 | 7.13 | 20.75 | 41.08 |
| 2.4d insert trades | 277 | 2.27 | 1.85 | 4.99 | 10.72 |
| 2.4e update orders (per order) | 1,013 | 1.91 | 1.48 | 4.36 | 7.86 |
| 2.4f release holdings | 16 | 29.16 | 16.3 | 77.02 | 77.02 |
| 2.5 publish events | 600 | 0.14 | 0.11 | 0.33 | 0.53 |
| 2.6 build response | 600 | 3.55 | 2.87 | 7.68 | 13.72 |

| MongoDB command / collection | Per order | ms per order | Failed |
| --- | --- | --- | --- |
| find asset_units | 1.24 | 60.32 | 0 |
| commitTransaction | 2 | 7.71 | 0 |
| update asset_units | 1.25 | 3.49 | 0 |
| find trades | 1.54 | 3.37 | 0 |
| update wallets | 2.04 | 3.27 | 42 |
| find instruments | 1.28 | 3.03 | 0 |
| update orders | 1.69 | 2.74 | 0 |
| find orders | 1.52 | 2.23 | 0 |
| find users | 1 | 2.1 | 0 |
| find ledger_transactions | 1.31 | 2.01 | 0 |
| insert ledger_transactions | 1.24 | 1.9 | 0 |
| insert ledger_entries | 1.24 | 1.79 | 0 |
| find categories | 1.01 | 1.77 | 0 |
| find idempotency_keys | 1 | 1.74 | 0 |
| insert orders | 1 | 1.35 | 0 |
| insert idempotency_keys | 1 | 1.32 | 0 |
| aggregate trades | 0.27 | 1.09 | 0 |
| find wallets | 0.53 | 0.83 | 0 |
| insert trades | 0.46 | 0.71 | 0 |
| abortTransaction | 0.07 | 0.33 | 42 |

**pipeline-20vu-partitioned**: 600 orders, 20 at a time, 49.6 orders/s. Client-side latency p50 254.7 ms, p95 1,203.9 ms. Server-side handler p50 253.4 ms, p95 1,202 ms. MongoDB commands per order: 21.4; time spent in them per order: 68.7 ms (summed over commands).

| Stage (milliseconds) | Count | Mean | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| 0 replay check | 600 | 1.7 | 1.34 | 4.2 | 6.64 |
| 1 queue wait | 600 | 318.15 | 164.53 | 1,123.6 | 1,353.41 |
| 2 in queue: total | 600 | 69.07 | 35.14 | 218.72 | 329.14 |
| 2.1 load market | 600 | 0.21 | 0.24 | 0.4 | 0.54 |
| 2.2 transaction A (accept) | 600 | 16.48 | 14.45 | 29.16 | 44.18 |
| 2.3 matching engine | 600 | 0.04 | 0.03 | 0.07 | 0.09 |
| 2.4 transaction B (1 trade) | 165 | 79.86 | 71.87 | 178.93 | 307.43 |
| 2.4 transaction B (2+ trades) | 98 | 145.32 | 122.74 | 321.57 | 391.66 |
| 2.4 transaction B (no trades) | 337 | 6.27 | 4.5 | 12.14 | 62.2 |
| 2.4a look up makers | 263 | 1.5 | 1.28 | 2.73 | 5.29 |
| 2.4b move tickets (per trade) | 378 | 55.93 | 47.04 | 129.81 | 155.65 |
| 2.4c settle money (per trade) | 378 | 6.87 | 6.29 | 11.11 | 17.93 |
| 2.4d insert trades | 263 | 1.74 | 1.54 | 3.08 | 4.74 |
| 2.4e update orders (per order) | 978 | 1.51 | 1.32 | 2.83 | 5.52 |
| 2.4f release holdings | 23 | 36.32 | 46.17 | 89.73 | 115.22 |
| 2.5 publish events | 600 | 0.12 | 0.09 | 0.25 | 0.38 |
| 2.6 build response | 600 | 2.98 | 2.57 | 5.39 | 9.95 |

| MongoDB command / collection | Per order | ms per order | Failed |
| --- | --- | --- | --- |
| find asset_units | 1.11 | 34.5 | 0 |
| commitTransaction | 2 | 8.01 | 0 |
| update asset_units | 1.13 | 3.06 | 0 |
| find trades | 1.41 | 2.43 | 0 |
| find instruments | 1.2 | 2.17 | 0 |
| update wallets | 1.8 | 2.15 | 0 |
| update orders | 1.63 | 2.07 | 0 |
| find users | 1 | 1.8 | 0 |
| find orders | 1.44 | 1.66 | 0 |
| find categories | 1 | 1.51 | 0 |
| find idempotency_keys | 1 | 1.39 | 0 |
| find ledger_transactions | 1.17 | 1.38 | 0 |
| insert ledger_entries | 1.17 | 1.25 | 0 |
| insert ledger_transactions | 1.17 | 1.25 | 0 |
| insert orders | 1 | 1.14 | 0 |
| insert idempotency_keys | 1 | 1.08 | 0 |
| find wallets | 0.52 | 0.73 | 0 |
| aggregate trades | 0.2 | 0.66 | 0 |
| insert trades | 0.44 | 0.5 | 0 |
<!-- BENCH:PIPELINE:END -->

## Findings from diagnostics

> These diagnostics ran **before** the index fix. They are kept because they show how the problem was found. What they led to,
> and the measured effect, is under *Optimizations performed*.

### Order settlement and wallet contention (Apple M1, Docker Desktop, before the fix)

- At concurrency 1, 300/300 orders returned HTTP 201. The matching engine averaged **0.035 ms**. `transaction B` averaged **3.84 ms** for no-trade orders (156 samples), **67.35 ms** for one-trade orders (86), and **122.57 ms** for orders with 2+ trades (58). The `move tickets` sub-stage averaged **49.74 ms per trade**; `find asset_units` command time summed to **33.4 ms per order**.
- At concurrency 20 with traders shared across markets, 600/600 orders returned HTTP 201 at **32.4 orders/s**. The trace recorded **42 failed `update wallets` commands with `WriteConflict`**, followed by **42 `abortTransaction` failures named `NoSuchTransaction`** (the driver's cleanup of the same 42 aborted transactions). Mean queue wait was **496.43 ms**; `transaction B` averaged **125.89 ms** for one-trade orders and **223.33 ms** for 2+ trades; `find asset_units` summed to **60.32 ms per order**.
- In the partitioned 20-VU run (each trader assigned to one market), all 600 orders returned HTTP 201, throughput was **49.6 orders/s**, p95 latency was **1,203.87 ms**, and no MongoDB command failures were recorded. This is evidence that cross-market wallet contention causes write conflicts, from one run per variant and before the fix; it has not been repeated.
- The engine stayed near **0.04–0.05 ms**. `move tickets` was the largest single cost, and it was traced to full scans of the ticket collection (see *Optimizations performed*). Wallet write conflicts were the second lead and remain at a lower rate after the fix.

### Docker resource observations (before the fix)

Docker Desktop reported **8 CPUs** and **3.826 GiB** available to containers. During the three traced scenarios, 37 two-to-three-second samples of `darkhold-mongo` ranged from **0.85% to 361.96% CPU** and **1.52 to 1.68 GiB memory** (limit **3.826 GiB**). MongoDB did not approach the configured CPU or memory ceiling in these samples; `docker stats` does not include the host-run Node API or k6 load generator. MongoDB CPU has not been re-measured since the fix.

### CPU profile (before the fix)

The CPU profile covers process startup, warm-up and the measured orders. MongoDB driver, Node.js internals, V8/native code, Mongoose and BSON made up most busy samples. The **6% bcryptjs** share includes setup/warm-up and should not be attributed to steady-state order placement. The matching-engine module accounted for about **0.2%**. Use the profile for broad proportions, not as a clean per-request CPU breakdown.

### Database query plans and order-book rebuild (before the fix)

The ten measured query plans had no collection scans. `my open orders` was the only query with a blocking in-memory `SORT`; it examined **2** documents and returned **2**. Sell-ticket selection now examines **5** documents to return **5**, compared with the prior **217 examined for 5 returned**. Rebuilding a book took a median **16 ms** for 1,000 active orders, **100.4 ms** for 10,000, and **573.1 ms** for 50,000.

**What this benchmark missed:** it did not include the "tickets held by this order or auction" lookups, which were scanning all 80,000 tickets. `backend/benchmarks/explain-locks.js` now checks them.

### Market-count scaling (before the fix)

Each run submitted 2,000 orders with 40 VUs; both repeats at each market count accepted all orders with no failed, limited, dropped, or interrupted iterations. Median achieved request rates were **25.1/s** (1 market), **34.9/s** (2), **26.0/s** (4), and **19.2/s** (8). Median p95 latency was **3.82 s**, **2.75 s**, **4.48 s**, and **7.40 s**, respectively. The repeats varied, so treat these as directional results from a shared laptop. This flat result likely reflected the scan-bound load of that time; it has **not been re-run** after the fix.

### Read and WebSocket results (Windows cohort, before the fix)

The separate `s5` 1,000/s arrival-rate test achieved about **20.8 requests/s** on the Windows cohort and recorded substantial dropped iterations. The `reads-300` test achieved **140.69 requests/s** with p95 **12.05 s**. The index fix does not touch the read endpoints, and the slow responses of an in-memory endpoint such as `book` are **not explained** (see the backlog). The Windows `ws-1000` test delivered all **200,000** book updates with p99 delivery latency **146.4 ms**. Compare these only within their machine cohort.

## Optimizations performed (before and after)

### 1. Plain indexes for the "tickets held by this order / auction" lookups

**How it was found:** a traced auction run showed `find asset_units` averaging 43.9 ms against about 2 ms for every other
command (50.5% of database time, 174.1 ms of command time per sale). `explain` showed both lock-holder lookups scanning all
80,000 tickets: MongoDB could not use the partial indexes for equality lookups by id. The order flow had the same lookup on
`lockedByOrderId`.

**Change:** two ordinary indexes (`{ lockedByOrderId, status }` and `{ lockedByAuctionId, status }`) replaced the partial ones.
After the change `explain` shows an index scan examining 0 documents.

**Dutch auctions** (Apple M1, median of 3 runs unless noted; "before" runs are archived in
`backend/benchmarks/results/archive-before-lock-index/`):

| Measure | Before | After |
|---|---|---|
| Sequential sales per second | 10.7 | 24.9 |
| Buy p50, sequential | 78.9 ms | 20.0 ms |
| Buy p95, sequential | 91.4 ms | 43.6 ms |
| Sales per second, 10 at once | 52.2 | 131.8 |
| Sales per second, 40 at once | 43.3 | 107 |
| Buy p95, 10 at once | 276.2 ms | 79.1 ms |
| MongoDB commands / command time per sale (one traced run) | 36.2 / 174.1 ms | 32.1 / 65.9 ms |
| Aborted transactions per sale (one traced run) | 0.70 | 0.15 |
| Expiry of 300 auctions ending together: closing delay p50 / p95 / max | 4.8 / 10.2 / 10.9 s | 1.3 / 2.3 / 2.5 s |

**Orders** (20 at once over 4 markets, 600 orders, one traced run each; "before" is the `pipeline-20vu` run in *Where the time
goes*):

| Measure | Before | After |
|---|---|---|
| Orders per second | 32.4 | 156.6 |
| Client latency p50 / p95 | 461.5 / 1,588.5 ms | 104.8 / 285.3 ms |
| MongoDB commands per order | 22.7 | 22.0 |
| MongoDB time per order (summed over commands) | 103.1 ms | 23.3 ms |
| `find asset_units` time per order | 60.3 ms | 1.05 ms |
| `move tickets (per trade)` mean | 81.2 ms | 2.1 ms |
| `transaction B (2+ trades)` mean / p95 | 223.3 / 420.2 ms | 24.7 / 49.7 ms |
| Orders retried after a wallet write conflict | 42 of 600 | 32 of 600 |

After the fix an order spends 22.9 ms on average inside its market's queue (about 44 orders/s per market in sequence, derived),
which is consistent with 156.6 orders/s across four markets.

**Not claimed:** one machine, the load generator sharing the CPU, three runs per auction scenario and a single traced run for
orders. The Windows results predate the fix.

**Lesson:** the database benchmark did not include these lookups, so it missed the problem. `explain-locks.js` now checks them.

### 2. Index for "tickets this owner holds in this market"

The sell-ticket lookup examined 217 documents to return 5 (a blocking sort). With the trailing `_id` key it examines 5 to return 5.

### 3. Sorted array vs heap price index (measured, Apple M1)

The production price index is the sorted-array `BookSide`. A heap alternative (`BookSideHeap`, in `backend/benchmarks/lib/`) was
built and benchmarked only; identical trades and final books were verified before timing.

- Across the 8 `(operations, price levels)` configurations (7 measured runs after 3 warm-ups each), the array ÷ heap throughput ratio
  ranged from **0.94× to 1.18×**: the array was faster in 4 configurations (by 5% to 18%), the heap in 3 (by 3% to 6%), and one tied.
- On the largest workloads (100,000 operations) the sorted array was faster in both: **1.17×** with 50 levels per side and
  **1.09×** with 5,000.
- Run-to-run spread is large in places (CV up to **34.9%** for the heap at 10,000 operations and 50 levels), so most differences
  are small compared with the noise. There is no clear winner; the sorted array stays because it is the production code and was
  equal or faster on the largest workloads.

### Further candidates

See [docs/performance-backlog.md](docs/performance-backlog.md).
## Dutch auctions

<!-- BENCH:AUCTIONS:START -->
End to end through HTTP, authentication, MongoDB transactions and the ledger. Each scenario ran on a fresh database and a fresh API process; values are medians over the runs shown. The load generator, the API and MongoDB shared one machine.

**Race: many buyers, one auction.** Every buyer sends their purchase at the same moment.

| Scenario | Machine | Buyers per round | Runs | Rounds with exactly one winner | Unexpected responses | Round time p50 / p95 (ms) | Losing buyer p50 / p95 (ms) | Exchange invariants |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a1-race-10-buyers | Apple M1, darwin | 10 | 3 | 90 of 90 | 0 | 59.5 / 74.5 | 42 / 64.4 | healthy |
| a2-race-50-buyers | Apple M1, darwin | 50 | 3 | 90 of 90 | 0 | 215.1 / 378 | 132.8 / 304.6 | healthy |

**Sales: start an auction, then a different trader buys it.** A "sale" is both requests.

| Scenario | Machine | Sales in progress at once | Runs | Sales completed | Sales/s (median) | Create p50 / p95 / p99 (ms) | Buy p50 / p95 / p99 (ms) | Failed requests | MongoDB commands per sale (traced only) | Write conflicts (traced only) | Exchange invariants |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a3-sales-1-at-a-time | Apple M1, darwin | 1 | 3 | 200 | 24.9 | 11.9 / 24.3 / 32.3 | 20 / 43.6 / 62 | 0 | — | — | healthy |
| a4-sales-10-at-a-time | Apple M1, darwin | 10 | 3 | 300 | 131.8 | 24.7 / 41 / 58.4 | 45.1 / 79.1 / 97.4 | 0 | — | — | healthy |
| a5-sales-40-at-a-time | Apple M1, darwin | 40 | 3 | 300 | 107 | 84 / 147.8 / 176.8 | 186.9 / 603.6 / 1,066.2 | 0 | — | — | healthy |
| a7-sales-10-at-a-time-traced | Apple M1, darwin | 10 | 1 | 300 | 133.3 | 25 / 33.6 / 39.3 | 44.4 / 76 / 96.8 | 0 | 32.1 | 45 | healthy |

**Expiry: many auctions end at about the same moment.** The API server's own sweeper (it runs every second and closes up to 100 per sweep) does the closing.

| Scenario | Machine | Auctions | Runs | Closed by the server | Spread of end times (s) | First end until last closed (s) | Closing delay p50 / p95 / max (s) | Exchange invariants |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| a6-expiry-300 | Apple M1, darwin | 300 | 3 | 900 of 900 | 0.9 | 3.4 | 1.32 / 2.28 / 2.53 | healthy |

_Rounds with exactly one winner is the correctness result: every other number is performance. Failed requests are anything other than a success or the expected "already sold" answer. "Traced" runs record MongoDB command counts and add a little overhead, so use them for proportions, not speed._
<!-- BENCH:AUCTIONS:END -->


## Known limitations

- **Different machine cohorts:** The saved archive includes Windows / Intel i7-1355U / Node.js 24 baseline data and macOS / Apple M1 / Node.js 22 diagnostics. The environment block shows the newest run; rows include a machine suffix where monitor data identifies the cohort. The Windows results predate the index fix and cannot be refreshed without that machine.
- **Sections measured before the fix:** HTTP, read endpoints, WebSockets, database, "Where the time goes", market-count scaling and the diagnostics. The Dutch auctions section and the "after" columns under *Optimizations performed* were measured after it.
- **Shared-machine contention:** The load generator, API, and Docker MongoDB shared the host during each run, competing for CPU, memory, and disk I/O. Results characterize those co-located setups and cannot establish performance on separate hosts.
- **Uncommitted working tree at measurement time:** The result files record the git version at the time, often with uncommitted changes; the version is stored in each result file.
- **Synthetic seeded workloads:** Orders use deterministic pseudo-random distributions and pre-generated JWT tokens. Market-count tests used 100 traders, 200 units per trader per market, and uniform market selection; they do not represent production bursts or hot-market skew.
- **Limited repetitions:** Auction scenarios have three runs each (the traced one is a single run). The traced order runs, the partitioned comparison and the CPU profile are single runs; market-count scenarios have two repeats per market count. Treat small differences as directional.
- **Interrupted iterations in the Windows `s5` cohort:** k6 did not emit an explicit `interrupted_iterations` metric in `rawMetrics`, so interrupted iterations after `gracefulStop` are derived from scheduled minus completed and dropped iterations.
- **Benchmark-specific server settings:** `benchmarks/bench.env` raised `RATE_LIMIT_MAX` and `AUTH_RATE_LIMIT_MAX` to `100,000,000`, set `LOG_LEVEL=error`, and enabled `BENCH_METRICS=true` so rate limiters and info logging would not obscure transaction/engine behavior.
- **Not benchmarked:** auction WebSocket fan-out, and orders and auctions running at the same time.