import { SIDE, ORDER_TYPE, ORDER_STATUS, CANCEL_REASON } from './constants.js';
import { EngineError, ENGINE_ERROR } from './errors.js';
import { BookSide } from './BookSide.js';
import { createOrder, remainingQuantity, toPlainOrder } from './Order.js';

/**
 * The order book and matching logic for ONE instrument.
 * Synchronous, in-memory, deterministic, no I/O.
 */
export class OrderBook {
  constructor(instrumentId, { lastTradeSequence = 0, SideClass = BookSide } = {}) {
    if (typeof instrumentId !== 'string' || instrumentId.length === 0) {
      throw new EngineError(ENGINE_ERROR.INVALID_ORDER, 'instrumentId must be a non-empty string');
    }
    this.instrumentId = instrumentId;
    this.bids = new SideClass(true);
    this.asks = new SideClass(false);
    this.orders = new Map(); // orderId -> active resting order
    this.lastTradeSequence = lastTradeSequence;
  }

  /**
   * Submit a new order. Matches immediately against the opposite side, then
   * rests the remainder (limit orders only).
   *
   * Returns plain data:
   *   order        - final state of the submitted order
   *   trades       - trades in execution order
   *   orderUpdates - every order whose state changed (resting orders hit, then the submitted one)
   *   bookChanges  - new aggregate for each price level touched (quantity 0 = level gone)
   */
  submit(input) {
    const order = createOrder(input);
    this.#assertInstrument(order);
    this.#assertNotActive(order.id);

    const isBuy = order.side === SIDE.BUY;
    const makerSide = isBuy ? SIDE.SELL : SIDE.BUY;
    const opposite = isBuy ? this.asks : this.bids;
    const own = isBuy ? this.bids : this.asks;

    const trades = [];
    const orderUpdates = [];
    const touched = new Map(); // "SIDE@price" -> { side, price }
    let cancelReason = null;

    matching: while (remainingQuantity(order) > 0) {
      const level = opposite.bestLevel();
      if (level === null) break;
      if (order.type === ORDER_TYPE.LIMIT && !this.#crosses(order, level.price)) break;

      while (level.head !== null && remainingQuantity(order) > 0) {
        const maker = level.head; // oldest order at the best price: FIFO

        if (maker.userId === order.userId) {
          cancelReason = CANCEL_REASON.SELF_TRADE_PREVENTED;
          break matching;
        }

        const quantity = Math.min(remainingQuantity(order), remainingQuantity(maker));
        level.applyFill(maker, quantity);
        order.filledQuantity += quantity;

        if (remainingQuantity(maker) === 0) {
          maker.status = ORDER_STATUS.FILLED;
          this.orders.delete(maker.id);
        } else {
          maker.status = ORDER_STATUS.PARTIALLY_FILLED;
        }
        orderUpdates.push(toPlainOrder(maker));

        this.lastTradeSequence += 1;
        trades.push({
          instrumentId: this.instrumentId,
          sequence: this.lastTradeSequence,
          price: level.price, // trade happens at the RESTING order's price
          quantity,
          buyOrderId: isBuy ? order.id : maker.id,
          sellOrderId: isBuy ? maker.id : order.id,
          buyerId: isBuy ? order.userId : maker.userId,
          sellerId: isBuy ? maker.userId : order.userId,
          takerOrderId: order.id,
          makerOrderId: maker.id,
          takerSide: order.side,
        });
        touched.set(`${makerSide}@${level.price}`, { side: makerSide, price: level.price });
      }

      opposite.removeLevelIfEmpty(level.price);
    }

    // Decide the final state of the submitted order.
    if (remainingQuantity(order) === 0) {
      order.status = ORDER_STATUS.FILLED;
    } else if (cancelReason === null && order.type === ORDER_TYPE.LIMIT) {
      order.status = order.filledQuantity > 0 ? ORDER_STATUS.PARTIALLY_FILLED : ORDER_STATUS.OPEN;
      own.addOrder(order);
      this.orders.set(order.id, order);
      touched.set(`${order.side}@${order.price}`, { side: order.side, price: order.price });
    } else {
      order.status = ORDER_STATUS.CANCELLED;
      order.cancelReason = cancelReason ?? CANCEL_REASON.UNFILLED_MARKET_REMAINDER;
    }

    const plainOrder = toPlainOrder(order);
    orderUpdates.push(plainOrder);
    const bookChanges = [...touched.values()].map(({ side, price }) =>
      this.#levelChange(side, price)
    );

    return { order: plainOrder, trades, orderUpdates, bookChanges };
  }

  /** Cancel an active resting order. Throws ORDER_NOT_FOUND if it is not active. */
  cancel(orderId, reason = CANCEL_REASON.USER_REQUESTED) {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      throw new EngineError(
        ENGINE_ERROR.ORDER_NOT_FOUND,
        `Order ${orderId} is not active in this book`,
        { orderId }
      );
    }

    const book = order.side === SIDE.BUY ? this.bids : this.asks;
    book.removeOrder(order);
    this.orders.delete(orderId);
    order.status = ORDER_STATUS.CANCELLED;
    order.cancelReason = reason;

    const plainOrder = toPlainOrder(order);
    return {
      order: plainOrder,
      trades: [],
      orderUpdates: [plainOrder],
      bookChanges: [this.#levelChange(order.side, order.price)],
    };
  }

  /**
   * Recovery: put a persisted resting limit order straight into the book
   * WITHOUT matching. Call in ascending `sequence` order to restore FIFO.
   */
  loadResting(input) {
    const order = createOrder(input, { allowPartiallyFilled: true });
    this.#assertInstrument(order);
    this.#assertNotActive(order.id);
    if (order.type !== ORDER_TYPE.LIMIT) {
      throw new EngineError(ENGINE_ERROR.INVALID_ORDER, 'Only limit orders can rest in the book', {
        orderId: order.id,
      });
    }
    const book = order.side === SIDE.BUY ? this.bids : this.asks;
    book.addOrder(order);
    this.orders.set(order.id, order);
  }

  getOrder(orderId) {
    const order = this.orders.get(orderId);
    return order === undefined ? null : toPlainOrder(order);
  }

  /** All resting orders: bids then asks, best price first, FIFO within a price. */
  restingOrders() {
    return [...this.bids.iterateOrders(), ...this.asks.iterateOrders()].map(toPlainOrder);
  }

  /** Aggregated Level 2 view. */
  snapshot(depth = 10) {
    const bestBid = this.bids.bestPrice();
    const bestAsk = this.asks.bestPrice();
    return {
      instrumentId: this.instrumentId,
      bids: this.bids.depth(depth),
      asks: this.asks.depth(depth),
      bestBid,
      bestAsk,
      spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
      lastTradeSequence: this.lastTradeSequence,
    };
  }

  /** Returns a list of human-readable problems. Empty list = book is consistent. */
  checkInvariants() {
    const problems = [];
    let ordersInLevels = 0;

    for (const [sideName, side] of [
      [SIDE.BUY, this.bids],
      [SIDE.SELL, this.asks],
    ]) {
      if (side.levels.size !== side.prices.length) {
        problems.push(`${sideName}: level map and sorted price list differ in size`);
      }
      for (let i = 1; i < side.prices.length; i++) {
        if (!(side.prices[i - 1] * side.sign < side.prices[i] * side.sign)) {
          problems.push(`${sideName}: price list not strictly sorted at index ${i}`);
        }
      }

      for (const price of side.prices) {
        const level = side.levels.get(price);
        if (level === undefined) {
          problems.push(`${sideName}@${price}: price listed but level missing`);
          continue;
        }
        if (level.isEmpty()) problems.push(`${sideName}@${price}: empty level left in book`);

        let sum = 0;
        let count = 0;
        let previous = null;
        for (let o = level.head; o !== null; o = o.next) {
          count += 1;
          ordersInLevels += 1;
          const remaining = remainingQuantity(o);
          sum += remaining;
          if (o.prev !== previous) problems.push(`order ${o.id}: broken prev pointer`);
          previous = o;
          if (remaining <= 0) problems.push(`order ${o.id}: completed order is still active`);
          if (o.filledQuantity < 0 || o.filledQuantity > o.quantity) {
            problems.push(`order ${o.id}: filledQuantity out of range`);
          }
          if (o.status !== ORDER_STATUS.OPEN && o.status !== ORDER_STATUS.PARTIALLY_FILLED) {
            problems.push(`order ${o.id}: active order has status ${o.status}`);
          }
          if (o.price !== price) problems.push(`order ${o.id}: stored in wrong price level`);
          if (o.side !== sideName) problems.push(`order ${o.id}: stored on wrong side`);
          if (this.orders.get(o.id) !== o) problems.push(`order ${o.id}: missing from lookup map`);
        }
        if (level.tail !== previous) problems.push(`${sideName}@${price}: wrong tail pointer`);
        if (sum !== level.totalQuantity) {
          problems.push(
            `${sideName}@${price}: level quantity ${level.totalQuantity} != sum of orders ${sum}`
          );
        }
        if (count !== level.orderCount) {
          problems.push(`${sideName}@${price}: orderCount ${level.orderCount} != actual ${count}`);
        }
      }
    }

    if (ordersInLevels !== this.orders.size) {
      problems.push(`lookup map has ${this.orders.size} orders but levels hold ${ordersInLevels}`);
    }

    const bestBid = this.bids.bestPrice();
    const bestAsk = this.asks.bestPrice();
    if (bestBid !== null && bestAsk !== null && bestBid >= bestAsk) {
      problems.push(`book is crossed: best bid ${bestBid} >= best ask ${bestAsk}`);
    }
    return problems;
  }

  // ---- private helpers ----

  #crosses(order, restingPrice) {
    return order.side === SIDE.BUY ? restingPrice <= order.price : restingPrice >= order.price;
  }

  #levelChange(side, price) {
    const book = side === SIDE.BUY ? this.bids : this.asks;
    const level = book.levels.get(price);
    return {
      side,
      price,
      quantity: level ? level.totalQuantity : 0,
      orderCount: level ? level.orderCount : 0,
    };
  }

  #assertInstrument(order) {
    if (order.instrumentId !== this.instrumentId) {
      throw new EngineError(
        ENGINE_ERROR.WRONG_INSTRUMENT,
        `Order is for ${order.instrumentId} but this book is ${this.instrumentId}`,
        { orderId: order.id }
      );
    }
  }

  #assertNotActive(orderId) {
    if (this.orders.has(orderId)) {
      throw new EngineError(ENGINE_ERROR.DUPLICATE_ORDER, `Order ${orderId} is already active`, {
        orderId,
      });
    }
  }
}