#!/usr/bin/env bash
# Same load, 1 / 2 / 4 / 8 markets. If throughput grows with the number of markets, the limit is inside each
# market's serial chain. If it stays flat, a shared resource (the Node thread or MongoDB) is the limit.
set -euo pipefail
cd "$(dirname "$0")/.."
REPEATS="${REPEATS:-2}"

for markets in 1 2 4 8; do
  for i in $(seq 1 "$REPEATS"); do
    echo; echo "######## ${markets} market(s), run $i of $REPEATS ########"
    ( export MODE=iterations ORDERS=2000 VUS=40 INSTRUMENTS="$markets"; benchmarks/scenario.sh "mkts${markets}-2000-orders-r$i" )
  done
done
echo; echo "Done. Now run:  npm run bench:report"
