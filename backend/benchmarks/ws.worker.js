// One worker thread holding a share of the WebSocket connections.
import { parentPort, workerData } from 'node:worker_threads';
import { io } from 'socket.io-client';

const { url, tokens, count, offset, instrumentId, t0, connectTimeoutMs, batch } = workerData;
const T0 = BigInt(t0);
const now = () => Number(process.hrtime.bigint() - T0); // nanoseconds since the shared start time

const sockets = [];
const connectMs = [];
const joinMs = [];
const recvPrices = [];
const recvTimes = [];
let failed = 0;
let dropped = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function open(index) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const token = tokens.length > 0 ? tokens[(offset + index) % tokens.length] : undefined;
    const socket = io(url, {
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      timeout: connectTimeoutMs,
    });
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (!ok) {
        failed += 1;
        socket.close();
      }
      resolve(ok);
    };

    socket.on('connect', () => {
      connectMs.push(Number(process.hrtime.bigint() - started) / 1e6);
      const joinStarted = process.hrtime.bigint();
      socket.emit('market:join', { instrumentId }, (reply) => {
        if (reply && reply.ok) {
          joinMs.push(Number(process.hrtime.bigint() - joinStarted) / 1e6);
          sockets.push(socket);
          done(true);
        } else done(false);
      });
    });
    socket.on('connect_error', () => done(false));
    socket.on('disconnect', () => {
      if (settled) dropped += 1;
    });
    socket.on('book:update', (update) => {
      const at = now();
      for (const change of update.changes) {
        recvPrices.push(change.price);
        recvTimes.push(at);
      }
    });
    setTimeout(() => done(false), connectTimeoutMs + 5000);
  });
}

for (let i = 0; i < count; i += batch) {
  const indexes = Array.from({ length: Math.min(batch, count - i) }, (_, k) => i + k);
  await Promise.all(indexes.map(open));
  await sleep(20); // a small pause between batches so the operating system is not hit by thousands of connects at once
}

parentPort.postMessage({ type: 'ready', connected: sockets.length, failed, connectMs, joinMs });

parentPort.on('message', (message) => {
  if (message.type !== 'finish') return;
  const droppedNow = dropped;
  parentPort.postMessage({ type: 'result', recvPrices, recvTimes, dropped: droppedNow });
  for (const socket of sockets) socket.close();
  setTimeout(() => process.exit(0), 200);
});
