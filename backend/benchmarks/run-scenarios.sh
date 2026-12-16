#!/usr/bin/env bash
# Scenarios 1-5 from the project brief, each repeated REPEATS times (default 3) on a fresh database and server.
set -euo pipefail
cd "$(dirname "$0")/.."
REPEATS="${REPEATS:-3}"

run() {
  local label="$1"
  for i in $(seq 1 "$REPEATS"); do
    echo; echo "######## $label (run $i of $REPEATS) ########"
    benchmarks/scenario.sh "$label-r$i"
  done
}

( export MODE=iterations ORDERS=100   VUS=10;                   run s1-100-orders )
( export MODE=iterations ORDERS=1000  VUS=20;                   run s2-1000-orders )
( export MODE=iterations ORDERS=10000 VUS=50;                   run s3-10000-orders )
( export MODE=vus        VUS=100      DURATION=30s;             run s4-concurrent-100vus )
( export MODE=rate       RATE=1000    DURATION=30s;             run s5-rate-1000-per-sec )

echo; echo "All scenarios finished. Now run:  npm run bench:report"
