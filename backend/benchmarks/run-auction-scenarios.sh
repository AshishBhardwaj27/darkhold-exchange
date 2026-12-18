#!/usr/bin/env bash
# The auction scenarios, each repeated REPEATS times (default 3) on a fresh database and server.
#   REPEATS=1 benchmarks/run-auction-scenarios.sh      (a quicker pass, about 10 minutes)
set -euo pipefail
cd "$(dirname "$0")/.."
REPEATS="${REPEATS:-3}"

run() {
  local label="$1"; shift
  for i in $(seq 1 "$REPEATS"); do
    echo; echo "######## $label (run $i of $REPEATS) ########"
    RUNNER="node benchmarks/auctions.bench.js $*" benchmarks/scenario.sh "$label-r$i"
  done
}

run a1-race-10-buyers      --mode=race       --rounds=30 --buyers=10
run a2-race-50-buyers      --mode=race       --rounds=30 --buyers=50
run a3-sales-1-at-a-time   --mode=throughput --auctions=200 --concurrency=1
run a4-sales-10-at-a-time  --mode=throughput --auctions=300 --concurrency=10
run a5-sales-40-at-a-time  --mode=throughput --auctions=300 --concurrency=40
run a6-expiry-300          --mode=expiry     --auctions=300 --concurrency=20

# One traced run: adds MongoDB commands per sale and write-conflict counts (tracing adds a little overhead).
echo; echo "######## a7 traced (one run) ########"
BENCH_TRACE=true RUNNER="node benchmarks/auctions.bench.js --mode=throughput --auctions=300 --concurrency=10" \
  benchmarks/scenario.sh a7-sales-10-at-a-time-traced-r1

echo; echo "All auction scenarios finished. Now run:  npm run bench:auctions-report"