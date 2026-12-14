import { formatPaise, formatMultiplier } from './money.js';

export const MAX_ORDER_QUANTITY = 1000;

/** "2,300.5" -> 230050. Text in, integer paise out; no floating point. Returns null if it is not a valid price. */
export function parseRupeesToPaise(input) {
  const text = String(input ?? '').trim().replace(/,/g, '');
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return paise > 0 ? paise : null;
}

export function parseQuantity(input) {
  const text = String(input ?? '').trim();
  if (!/^\d{1,4}$/.test(text)) return null;
  const quantity = Number(text);
  return quantity >= 1 && quantity <= MAX_ORDER_QUANTITY ? quantity : null;
}

/**
 * What an order will hold or earn. A market BUY reserves the collar cap per ticket (like the server does)
 * and is refunded whatever it does not use.
 */
export function estimateOrder({ side, type, pricePaise, quantity, rules }) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) return null;

  if (side === 'BUY') {
    const perTicket = type === 'LIMIT' ? pricePaise : rules.maxResalePricePaise;
    if (!Number.isSafeInteger(perTicket)) return null;
    const isMaximum = type === 'MARKET';
    return { amountPaise: perTicket * quantity, isMaximum, label: isMaximum ? 'Reserved (at most)' : 'Reserved' };
  }
  if (type === 'LIMIT' && Number.isSafeInteger(pricePaise)) {
    return { amountPaise: pricePaise * quantity, isMaximum: false, label: 'You receive (at least)' };
  }
  return null;
}

/** Instant feedback that mirrors the server's rules. The server still has the last word. */
export function validateOrder({ side, type, priceInput, quantityInput, rules, availablePaise, freeUnits }) {
  const errors = {};

  const quantity = parseQuantity(quantityInput);
  if (quantity === null) errors.quantity = `Enter a whole number from 1 to ${MAX_ORDER_QUANTITY}`;

  let pricePaise = null;
  if (type === 'LIMIT') {
    pricePaise = parseRupeesToPaise(priceInput);
    if (pricePaise === null) {
      errors.price = 'Enter a price in rupees, for example 2300 or 2300.50';
    } else if (pricePaise < rules.minPricePaise) {
      errors.price = `The minimum price is ${formatPaise(rules.minPricePaise)}`;
    } else if (pricePaise > rules.maxResalePricePaise) {
      errors.price = `The maximum resale price is ${formatPaise(rules.maxResalePricePaise)} (${formatMultiplier(rules.multiplierBps)} face value)`;
    } else if (pricePaise % rules.tickSizePaise !== 0) {
      errors.price = `Prices move in steps of ${formatPaise(rules.tickSizePaise)}`;
    }
  }

  if (quantity !== null) {
    if (side === 'SELL' && quantity > freeUnits) {
      errors.quantity =
        freeUnits === 0
          ? 'You have no tickets of this item available to sell'
          : `You have ${freeUnits} ticket${freeUnits === 1 ? '' : 's'} available to sell`;
    }
    if (side === 'BUY' && !errors.price) {
      const estimate = estimateOrder({ side, type, pricePaise, quantity, rules });
      if (estimate && estimate.amountPaise > availablePaise) {
        errors.funds = `This order needs ${estimate.isMaximum ? 'up to ' : ''}${formatPaise(estimate.amountPaise)} but you have ${formatPaise(availablePaise)} available`;
      }
    }
  }

  const ok = Object.keys(errors).length === 0;
  return { ok, errors, values: ok ? { pricePaise, quantity } : null };
}

/** Plain-language result of a placed order, for the toast. */
export function describeOrderOutcome(order, trades = []) {
  const tickets = (n) => `${n} ticket${n === 1 ? '' : 's'}`;
  const value = trades.reduce((sum, trade) => sum + trade.pricePaise * trade.quantity, 0);
  const verb = order.side === 'BUY' ? 'bought' : 'sold';

  switch (order.status) {
    case 'FILLED':
      return { tone: 'success', message: `Order filled: ${verb} ${tickets(order.filledQuantity)} for ${formatPaise(value)}` };
    case 'PARTIALLY_FILLED':
      return {
        tone: 'success',
        message: `Partly filled: ${order.filledQuantity} of ${tickets(order.quantity)}. The rest is waiting in the order book.`,
      };
    case 'OPEN':
      return { tone: 'info', message: 'Order placed. It is waiting in the order book.' };
    case 'CANCELLED':
      if (order.cancelReason === 'SELF_TRADE_PREVENTED') {
        return { tone: 'info', message: 'Order cancelled: it would have matched one of your own orders.' };
      }
      if (order.filledQuantity === 0) {
        return { tone: 'info', message: 'No offers were available, so your market order was cancelled.' };
      }
      return {
        tone: 'success',
        message: `Filled ${order.filledQuantity} of ${tickets(order.quantity)}. The rest was cancelled because there were no more offers.`,
      };
    default:
      return { tone: 'info', message: `Order ${order.status.toLowerCase()}.` };
  }
}