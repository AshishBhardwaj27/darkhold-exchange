import { PriceLevel } from './PriceLevel.js';

/**
 * One side of the book (all bids OR all asks).
 *
 * `prices` is sorted from WORST to BEST, so the best price is the LAST element:
 *   bids: ascending  (best = highest)
 *   asks: descending (best = lowest)
 * Multiplying by `sign` (+1 bids, -1 asks) turns both into "ascending",
 * so one binary search works for both sides.
 */
export class BookSide {
  constructor(isBid) {
    this.sign = isBid ? 1 : -1;
    this.levels = new Map(); // price -> PriceLevel
    this.prices = [];
  }

  // First index whose key (price * sign) is >= the key of `price`.
  #lowerBound(price) {
    const target = price * this.sign;
    let lo = 0;
    let hi = this.prices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.prices[mid] * this.sign < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  bestPrice() {
    return this.prices.length === 0 ? null : this.prices[this.prices.length - 1];
  }

  bestLevel() {
    const price = this.bestPrice();
    return price === null ? null : this.levels.get(price);
  }

  addOrder(order) {
    let level = this.levels.get(order.price);
    if (level === undefined) {
      level = new PriceLevel(order.price);
      this.levels.set(order.price, level);
      this.prices.splice(this.#lowerBound(order.price), 0, order.price);
    }
    level.append(order);
  }

  removeOrder(order) {
    const level = this.levels.get(order.price);
    level.remove(order);
    this.removeLevelIfEmpty(order.price);
  }

  removeLevelIfEmpty(price) {
    const level = this.levels.get(price);
    if (level === undefined || !level.isEmpty()) return false;
    this.levels.delete(price);
    this.prices.splice(this.#lowerBound(price), 1); // prices are unique
    return true;
  }

  /** Aggregated levels, best first: [{ price, quantity, orderCount }] */
  depth(limit) {
    const out = [];
    for (let i = this.prices.length - 1; i >= 0 && out.length < limit; i--) {
      const level = this.levels.get(this.prices[i]);
      out.push({
        price: level.price,
        quantity: level.totalQuantity,
        orderCount: level.orderCount,
      });
    }
    return out;
  }

  /** Every order, best price first, oldest first within a price. */
  *iterateOrders() {
    for (let i = this.prices.length - 1; i >= 0; i--) {
      for (let o = this.levels.get(this.prices[i]).head; o !== null; o = o.next) {
        yield o;
      }
    }
  }
}