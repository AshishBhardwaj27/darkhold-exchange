import { PriceLevel } from '../../src/modules/matching-engine/PriceLevel.js';

/**
 * An ALTERNATIVE price index, for benchmarking only: a binary heap of prices with lazy deletion,
 * instead of the production sorted array. It has the same interface as BookSide, so it can be
 * plugged into an OrderBook (new OrderBook(id, { SideClass: BookSideHeap })).
 *
 * Both sides are max-heaps on key = price * sign (bids: highest price first; asks: lowest price first).
 * When a level empties we only delete it from the map; its price stays in the heap until it reaches the top.
 */
export class BookSideHeap {
  constructor(isBid) {
    this.sign = isBid ? 1 : -1;
    this.levels = new Map(); // price -> PriceLevel
    this.heap = [];
    this.inHeap = new Set(); // prices currently stored in the heap (so a price is never stored twice)
  }

  #siftUp(index) {
    const { heap, sign } = this;
    const price = heap[index];
    const key = price * sign;
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent] * sign >= key) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = price;
  }

  #siftDown(index) {
    const { heap, sign } = this;
    const size = heap.length;
    const price = heap[index];
    const key = price * sign;
    let i = index;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= size) break;
      if (child + 1 < size && heap[child + 1] * sign > heap[child] * sign) child += 1;
      if (heap[child] * sign <= key) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = price;
  }

  #pop() {
    const { heap } = this;
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      this.#siftDown(0);
    }
    this.inHeap.delete(top);
    return top;
  }

  bestPrice() {
    while (this.heap.length > 0 && !this.levels.has(this.heap[0])) this.#pop(); // drop stale prices
    return this.heap.length === 0 ? null : this.heap[0];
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
      if (!this.inHeap.has(order.price)) {
        this.heap.push(order.price);
        this.inHeap.add(order.price);
        this.#siftUp(this.heap.length - 1);
      }
    }
    level.append(order);
  }

  removeOrder(order) {
    this.levels.get(order.price).remove(order);
    this.removeLevelIfEmpty(order.price);
  }

  removeLevelIfEmpty(price) {
    const level = this.levels.get(price);
    if (level === undefined || !level.isEmpty()) return false;
    this.levels.delete(price); // the heap entry is cleaned up lazily
    return true;
  }

  // Worst to best, like BookSide.prices (used by checkInvariants).
  get prices() {
    return [...this.levels.keys()].sort((a, b) => this.sign * a - this.sign * b);
  }

  #levelsBestFirst() {
    return [...this.levels.values()].sort((a, b) => this.sign * (b.price - a.price));
  }

  depth(limit) {
    return this.#levelsBestFirst()
      .slice(0, limit)
      .map((level) => ({ price: level.price, quantity: level.totalQuantity, orderCount: level.orderCount }));
  }

  *iterateOrders() {
    for (const level of this.#levelsBestFirst()) {
      for (let order = level.head; order !== null; order = order.next) yield order;
    }
  }
}
