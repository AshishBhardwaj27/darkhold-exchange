import { remainingQuantity } from './Order.js';

/**
 * All resting orders at ONE price, in arrival order (FIFO).
 * Implemented as a doubly linked list so any order can be removed in O(1).
 * Invariant: totalQuantity === sum of remainingQuantity of every order in the list.
 */
export class PriceLevel {
  constructor(price) {
    this.price = price;
    this.head = null; // oldest order = first to be matched
    this.tail = null; // newest order
    this.totalQuantity = 0;
    this.orderCount = 0;
  }

  isEmpty() {
    return this.head === null;
  }

  append(order) {
    order.prev = this.tail;
    order.next = null;
    if (this.tail !== null) this.tail.next = order;
    else this.head = order;
    this.tail = order;
    this.totalQuantity += remainingQuantity(order);
    this.orderCount += 1;
  }

  remove(order) {
    if (order.prev !== null) order.prev.next = order.next;
    else this.head = order.next;
    if (order.next !== null) order.next.prev = order.prev;
    else this.tail = order.prev;
    order.prev = null;
    order.next = null;
    this.totalQuantity -= remainingQuantity(order);
    this.orderCount -= 1;
  }

  /**
   * Records a fill against a resting order. A partially filled order keeps its
   * place in the queue; a completed order is removed.
   */
  applyFill(order, quantity) {
    order.filledQuantity += quantity;
    this.totalQuantity -= quantity;
    if (remainingQuantity(order) === 0) this.remove(order); // subtracts 0 here
  }
}