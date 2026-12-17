#!/usr/bin/env bash
# One hermetic benchmark scenario: fresh database -> fresh API process -> warm-up -> measured run -> results saved.
#   MODE=iterations ORDERS=1000 VUS=20 benchmarks/scenario.sh s2-1000-orders
#   RUNNER="node benchmarks/ws.bench.js --connections=1000" benchmarks/scenario.sh ws-1000
set -euo pipefail
cd "$(dirname "$0")/.."

LABEL="${1:?usage: benchmarks/scenario.sh <label>}"
set -a
# shellcheck disable=SC1091
source benchmarks/bench.env
set +a

PORT="${PORT:-4000}"
export PORT LABEL
export BASE_URL="http://localhost:${PORT}/api/v1"
export WS_URL="http://localhost:${PORT}"
TS="$(date +%Y%m%d-%H%M%S)"
RESULTS="benchmarks/results"
mkdir -p "$RESULTS"
SERVER_PID=""
MONITOR_PID=""

if node -e "const net=require('node:net');const s=net.connect(${PORT},'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0);});s.on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),300);" 2>/dev/null; then
  echo "Port ${PORT} is already in use. Stop the existing server before running benchmarks." >&2
  exit 1
fi

cleanup() {
  [ -n "$MONITOR_PID" ] && kill -INT "$MONITOR_PID" 2>/dev/null && wait "$MONITOR_PID" 2>/dev/null || true
  [ -n "$SERVER_PID" ] && kill -INT "$SERVER_PID" 2>/dev/null && wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT

echo "==> fresh benchmark database"
node benchmarks/setup.js --traders="${TRADERS:-100}" --instruments="${INSTRUMENTS:-4}" --units="${UNITS:-200}" --seed="${SEED:-1}"

echo "==> starting the API"
node ${NODE_FLAGS:-} src/server.js > "$RESULTS/$TS-server-$LABEL.log" 2>&1 &
SERVER_PID=$!
READY=""
for _ in $(seq 1 80); do
  if curl -fsS "http://localhost:${PORT}/ready" > /dev/null 2>&1; then READY=1; break; fi
  sleep 0.5
done
[ -n "$READY" ] || { echo "The API did not become ready. See $RESULTS/$TS-server-$LABEL.log"; exit 1; }

if [ -z "${RUNNER:-}" ]; then
  echo "==> warm-up: ${WARMUP_ORDERS:-300} orders (not recorded)"
  MODE=iterations ORDERS="${WARMUP_ORDERS:-300}" VUS=10 RUN_ID="$TS-$LABEL-warmup" OUT_FILE="$RESULTS/.warmup.json" \
    k6 run --quiet benchmarks/k6/orders.js > /dev/null
  rm -f "$RESULTS/.warmup.json"
  RUNNER="k6 run benchmarks/k6/orders.js"
fi

node benchmarks/monitor.js --label "$LABEL" --out "$RESULTS/$TS-monitor-$LABEL.json" --url "http://localhost:${PORT}/internal/metrics" &
MONITOR_PID=$!
sleep 1

echo "==> measured run"
export OUT_FILE="$RESULTS/$TS-http-$LABEL.json" RUN_ID="$TS-$LABEL"
eval "$RUNNER"
echo "==> done: $LABEL"
