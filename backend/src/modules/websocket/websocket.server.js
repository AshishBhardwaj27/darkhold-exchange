import { Server } from 'socket.io';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { objectIdSchema } from '../../utils/zodHelpers.js';
import { Instrument } from '../assets/instrument.model.js';
import { verifyAccessToken } from '../auth/token.js';
import { findAuthUserById } from '../users/users.service.js';
import { USER_STATUS } from '../users/user.constants.js';
import { getBookSnapshot, getTicker } from '../market-data/marketData.service.js';
import { registerBroadcasts } from './websocket.broadcast.js';
import { marketRoom, userRoom } from './rooms.js';
import { marketRoom, userRoom, AUCTIONS_ROOM } from './rooms.js';
export const MAX_MARKETS_PER_SOCKET = 10;
const EVENT_LIMIT = 30; // client events allowed ...
const EVENT_WINDOW_MS = 10_000; // ... per window
const BOOK_DEPTH = 20;

const marketPayloadSchema = z.object({ instrumentId: objectIdSchema }).strict();

const failure = (code, message) => ({ ok: false, error: { code, message } });
const toFailure = (err) =>
  err instanceof AppError ? failure(err.code, err.message) : failure('INTERNAL_ERROR', 'Something went wrong');
const reply = (ack, body) => {
  if (typeof ack === 'function') ack(body);
};

/** Anonymous connections are fine (public market data). A token that is present must be valid. */
async function authenticateSocket(socket, next) {
  const token = socket.handshake.auth?.token;
  if (token === undefined || token === null || token === '') return next();

  try {
    if (typeof token !== 'string') throw AppError.unauthorized('Invalid token', 'INVALID_TOKEN');
    const payload = verifyAccessToken(token);
    const user = await findAuthUserById(payload.sub);
    if (!user || user.tokenVersion !== payload.tv) {
      throw AppError.unauthorized('Session is no longer valid', 'SESSION_REVOKED');
    }
    if (user.status !== USER_STATUS.ACTIVE) throw AppError.forbidden('This account is suspended', 'ACCOUNT_SUSPENDED');
    socket.data.userId = String(user._id);
    return next();
  } catch (err) {
    const refusal = new Error(err.message ?? 'Authentication failed');
    refusal.data = { code: err.code ?? 'AUTH_FAILED' };
    return next(refusal);
  }
}

function createEventLimiter() {
  let windowStart = Date.now();
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart > EVENT_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= EVENT_LIMIT;
  };
}

function onConnection(socket) {
  const { userId } = socket.data;
  if (userId) socket.join(userRoom(userId));

  const joined = new Set();
  const allow = createEventLimiter();

  let marketQueue = Promise.resolve();

  const enqueue = (task) => {
    const next = marketQueue.then(task);
    marketQueue = next.catch((err) => {
      logger.warn({ err }, 'Market subscription operation failed');
    });
    return next;
  };

  socket.on('market:join', (payload, ack) => {
    if (!allow()) return reply(ack, failure('RATE_LIMITED', 'Too many requests, slow down'));

    const parsed = marketPayloadSchema.safeParse(payload);
    if (!parsed.success) return reply(ack, failure('VALIDATION_ERROR', 'Send { instrumentId } as a 24-character id'));
    const { instrumentId } = parsed.data;

    enqueue(async () => {
      if (!socket.connected) return;

      if (!joined.has(instrumentId) && joined.size >= MAX_MARKETS_PER_SOCKET) {
        return reply(ack, failure('TOO_MANY_MARKETS', `You can watch at most ${MAX_MARKETS_PER_SOCKET} markets at once`));
      }

      const alreadyJoined = joined.has(instrumentId);

      try {
        if (!(await Instrument.exists({ _id: instrumentId }))) {
          return reply(ack, failure('INSTRUMENT_NOT_FOUND', 'Instrument not found'));
        }

        if (!socket.connected) return;

        await socket.join(marketRoom(instrumentId));
        joined.add(instrumentId);

        const [book, ticker] = await Promise.all([
          getBookSnapshot(instrumentId, BOOK_DEPTH),
          getTicker(instrumentId),
        ]);

        return reply(ack, { ok: true, book, ticker });
      } catch (err) {
        if (!alreadyJoined) {
          await socket.leave(marketRoom(instrumentId));
          joined.delete(instrumentId);
        }

        logger.warn({ err }, 'market:join failed');
        return reply(ack, toFailure(err));
      }
    });
  });

  socket.on('market:leave', (payload, ack) => {
    if (!allow()) return reply(ack, failure('RATE_LIMITED', 'Too many requests, slow down'));

    const parsed = marketPayloadSchema.safeParse(payload);
    if (!parsed.success) return reply(ack, failure('VALIDATION_ERROR', 'Send { instrumentId } as a 24-character id'));

    enqueue(async () => {
      if (!socket.connected) return;

      try {
        await socket.leave(marketRoom(parsed.data.instrumentId));
        joined.delete(parsed.data.instrumentId);
        return reply(ack, { ok: true });
      } catch (err) {
        logger.warn({ err }, 'market:leave failed');
        return reply(ack, toFailure(err));
      }
    });
  });
  // Watching auctions: join the room, THEN fetch GET /auctions (events are state changes, applied by auction id).
  socket.on('auctions:join', async (_payload, ack) => {
    if (!allow()) return reply(ack, failure('RATE_LIMITED', 'Too many requests, slow down'));
    await socket.join(AUCTIONS_ROOM);
    return reply(ack, { ok: true, serverTime: new Date().toISOString() });
  });

  socket.on('auctions:leave', async (_payload, ack) => {
    if (!allow()) return reply(ack, failure('RATE_LIMITED', 'Too many requests, slow down'));
    await socket.leave(AUCTIONS_ROOM);
    return reply(ack, { ok: true });
  });
}
/** Attaches Socket.IO to the HTTP server. Returns { io, close }. */
export function attachWebsocket(httpServer) {
  const origins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean);
  const io = new Server(httpServer, { cors: { origin: origins }, serveClient: false });

  io.use(authenticateSocket);
  io.on('connection', onConnection);
  const stopBroadcasting = registerBroadcasts(io);

  return {
    io,
    /** Stops listening for events, disconnects every client and closes the HTTP server. */
    async close() {
      stopBroadcasting();
      await new Promise((resolve) => io.close(() => resolve()));
    },
  };
}