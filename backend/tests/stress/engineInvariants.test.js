import { describe, it, expect } from 'vitest';
import { ORDER_STATUS, ORDER_TYPE, SIDE } from '../../src/modules/matching-engine/index.js';
import { newBook, runRandomWorkload } from '../helpers/engineFactory.js';

describe('engine invariants under a random workload', () => {
  it.each([1, 42, 2024])(
    'keeps every invariant with seed %i',
    (seed) => {
      const book = newBook();
      const { submitted, latest, trades } = runRandomWorkload(book, {
        seed,
        operations: 20000,
        checkEvery: 250, // throws immediately if the book is ever inconsistent
      });

      const violations = [];
      expect(book.checkInvariants()).toEqual([]);

      // Fills implied by the trade list
      const filledByTrades = new Map();
      const addFill = (id, qty) => filledByTrades.set(id, (filledByTrades.get(id) ?? 0) + qty);
      trades.forEach((t, index) => {
        addFill(t.buyOrderId, t.quantity);
        addFill(t.sellOrderId, t.quantity);
        if (t.sequence !== index + 1) violations.push(`trade sequence gap at ${index}`);
        if (t.buyerId === t.sellerId) violations.push(`self trade ${t.sequence}`);

        const buyInput = submitted.get(t.buyOrderId);
        const sellInput = submitted.get(t.sellOrderId);
        if (buyInput.type === ORDER_TYPE.LIMIT && t.price > buyInput.price) {
          violations.push(`trade ${t.sequence} above buyer's limit`);
        }
        if (sellInput.type === ORDER_TYPE.LIMIT && t.price < sellInput.price) {
          violations.push(`trade ${t.sequence} below seller's limit`);
        }
      });

      let activeBidRemaining = 0;
      let activeAskRemaining = 0;

      for (const id of submitted.keys()) {
        const order = latest.get(id);
        if (order === undefined) {
          violations.push(`order ${id} never reported`);
          continue;
        }
        if (order.filledQuantity !== (filledByTrades.get(id) ?? 0)) {
          violations.push(`order ${id}: filledQuantity disagrees with trades`);
        }
        if (order.filledQuantity < 0 || order.remainingQuantity < 0) {
          violations.push(`order ${id}: negative quantity`);
        }
        if (order.filledQuantity > order.quantity) violations.push(`order ${id}: overfilled`);

        const isActive =
          order.status === ORDER_STATUS.OPEN || order.status === ORDER_STATUS.PARTIALLY_FILLED;
        if ((book.getOrder(id) !== null) !== isActive) {
          violations.push(`order ${id}: status ${order.status} disagrees with book membership`);
        }
        if (order.status === ORDER_STATUS.FILLED && order.remainingQuantity !== 0) {
          violations.push(`order ${id}: FILLED but quantity remains`);
        }
        if (isActive) {
          if (order.side === SIDE.BUY) activeBidRemaining += order.remainingQuantity;
          else activeAskRemaining += order.remainingQuantity;
        }
      }

      // Order book quantities must equal the remaining quantity of active orders.
      const snap = book.snapshot(Number.MAX_SAFE_INTEGER);
      const bookBid = snap.bids.reduce((sum, level) => sum + level.quantity, 0);
      const bookAsk = snap.asks.reduce((sum, level) => sum + level.quantity, 0);
      if (bookBid !== activeBidRemaining) violations.push('bid depth != active bid quantity');
      if (bookAsk !== activeAskRemaining) violations.push('ask depth != active ask quantity');

      expect(violations).toEqual([]);
      expect(trades.length).toBeGreaterThan(0); // make sure the workload actually traded
    },
    60_000
  );
});