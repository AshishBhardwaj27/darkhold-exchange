import { OrderBook } from './OrderBook.js';
import { EngineError, ENGINE_ERROR } from './errors.js';

/** Holds one OrderBook per instrument and routes calls to the right one. */
export class MatchingEngine {
  constructor() {
    this.books = new Map(); // instrumentId -> OrderBook
  }

  registerInstrument(instrumentId, options) {
    if (this.books.has(instrumentId)) {
      throw new EngineError(
        ENGINE_ERROR.DUPLICATE_INSTRUMENT,
        `Instrument ${instrumentId} is already registered`
      );
    }
    const book = new OrderBook(instrumentId, options);
    this.books.set(instrumentId, book);
    return book;
  }

  hasInstrument(instrumentId) {
    return this.books.has(instrumentId);
  }

  getBook(instrumentId) {
    const book = this.books.get(instrumentId);
    if (book === undefined) {
      throw new EngineError(
        ENGINE_ERROR.UNKNOWN_INSTRUMENT,
        `Instrument ${instrumentId} is not registered`,
        { instrumentId }
      );
    }
    return book;
  }

  submit(order) {
    return this.getBook(order?.instrumentId).submit(order);
  }

  cancel(instrumentId, orderId, reason) {
    return this.getBook(instrumentId).cancel(orderId, reason);
  }

  loadResting(order) {
    return this.getBook(order?.instrumentId).loadResting(order);
  }

  snapshot(instrumentId, depth) {
    return this.getBook(instrumentId).snapshot(depth);
  }
}