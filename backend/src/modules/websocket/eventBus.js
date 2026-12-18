import { EventEmitter } from 'node:events';
import { logger } from '../../config/logger.js';

// A tiny in-process message bus. The orders module announces what happened; the websocket module
// listens. Neither imports the other. (Phase 2 can swap this for Redis without touching orders.)
export const EVENTS = Object.freeze({
  MARKET_COMMIT: 'market:commit',
  MARKET_STATUS: 'market:status',
  USER_SESSIONS_REVOKED: 'user:sessions-revoked',
  AUCTION_CREATED: 'auction:created',
  AUCTION_CLOSED: 'auction:closed',
});

export const eventBus = new EventEmitter();
eventBus.setMaxListeners(50);

/** A broken listener must never break the order, wallet or admin action that announced something. */
export function emitSafely(event, payload) {
  try {
    eventBus.emit(event, payload);
  } catch (err) {
    logger.error({ err, event }, 'An event listener failed');
  }
}