import { describe, it, expect } from 'vitest';
import {
  parseRupeesToPaise,
  parseQuantity,
  estimateOrder,
  validateOrder,
  describeOrderOutcome,
} from './orderMath.js';
import { paiseToRupeesInput, averagePricePaise, formatMultiplier } from './money.js';

const rules = { minPricePaise: 100, maxResalePricePaise: 240_000, tickSizePaise: 100, multiplierBps: 12_000 };
const base = { side: 'BUY', type: 'LIMIT', priceInput: '2300', quantityInput: '2', rules, availablePaise: 1_000_000, freeUnits: 3 };

describe('parsing money text', () => {
  it('turns rupee text into exact integer paise', () => {
    expect(parseRupeesToPaise('2300')).toBe(230_000);
    expect(parseRupeesToPaise('2,300.5')).toBe(230_050);
    expect(parseRupeesToPaise(' 0.05 ')).toBe(5);
    expect(parseRupeesToPaise('19.99')).toBe(1_999); // no floating-point surprises
  });

  it('rejects anything that is not a plain price', () => {
    for (const bad of ['', '0', '0.00', 'abc', '12.345', '2300.', '-5', '1e3', null, undefined]) {
      expect(parseRupeesToPaise(bad), String(bad)).toBeNull();
    }
  });

  it('parses quantities', () => {
    expect(parseQuantity('3')).toBe(3);
    for (const bad of ['0', '1.5', 'abc', '', '1001', '-1']) expect(parseQuantity(bad), bad).toBeNull();
  });

  it('formats paise for a price input and averages exactly', () => {
    expect(paiseToRupeesInput(230_000)).toBe('2300');
    expect(paiseToRupeesInput(230_050)).toBe('2300.50');
    expect(averagePricePaise(405_000, 2)).toBe(202_500);
    expect(averagePricePaise(1, 2)).toBe(1); // half rounds up
    expect(averagePricePaise(0, 0)).toBeNull();
    expect(formatMultiplier(12_000)).toBe('1.20x');
  });
});

describe('estimateOrder', () => {
  it('a limit buy reserves price x quantity; a market buy reserves the cap and says "at most"', () => {
    expect(estimateOrder({ side: 'BUY', type: 'LIMIT', pricePaise: 230_000, quantity: 2, rules })).toMatchObject({ amountPaise: 460_000, isMaximum: false });
    expect(estimateOrder({ side: 'BUY', type: 'MARKET', pricePaise: null, quantity: 2, rules })).toMatchObject({ amountPaise: 480_000, isMaximum: true });
  });

  it('a limit sell shows the least you receive; a market sell shows nothing', () => {
    expect(estimateOrder({ side: 'SELL', type: 'LIMIT', pricePaise: 230_000, quantity: 2, rules }).amountPaise).toBe(460_000);
    expect(estimateOrder({ side: 'SELL', type: 'MARKET', pricePaise: null, quantity: 2, rules })).toBeNull();
  });

  it('returns null for unusable input', () => {
    expect(estimateOrder({ side: 'BUY', type: 'LIMIT', pricePaise: null, quantity: 2, rules })).toBeNull();
    expect(estimateOrder({ side: 'BUY', type: 'LIMIT', pricePaise: 100, quantity: 0, rules })).toBeNull();
  });
});

describe('validateOrder (mirrors the server rules)', () => {
  it('accepts a good order and returns the parsed values', () => {
    expect(validateOrder(base)).toEqual({ ok: true, errors: {}, values: { pricePaise: 230_000, quantity: 2 } });
  });

  it('enforces the collar, the minimum and the price step', () => {
    const above = validateOrder({ ...base, priceInput: '2500' });
    expect(above.errors.price).toBe('The maximum resale price is ₹2,400.00 (1.20x face value)');
    expect(validateOrder({ ...base, priceInput: '2400' }).ok).toBe(true); // exactly at the cap
    expect(validateOrder({ ...base, priceInput: '2300.50' }).errors.price).toContain('steps of ₹1.00');
    expect(validateOrder({ ...base, priceInput: '0.50' }).errors.price).toContain('minimum price');
    expect(validateOrder({ ...base, priceInput: 'abc' }).errors.price).toContain('Enter a price');
  });

  it('checks the quantity', () => {
    expect(validateOrder({ ...base, quantityInput: '0' }).errors.quantity).toContain('whole number');
    expect(validateOrder({ ...base, quantityInput: '1001' }).errors.quantity).toContain('whole number');
  });

  it('refuses to sell more tickets than are available', () => {
    expect(validateOrder({ ...base, side: 'SELL', quantityInput: '5' }).errors.quantity).toBe('You have 3 tickets available to sell');
    expect(validateOrder({ ...base, side: 'SELL', quantityInput: '1', freeUnits: 0 }).errors.quantity).toContain('no tickets');
    expect(validateOrder({ ...base, side: 'SELL', quantityInput: '3' }).ok).toBe(true);
  });

  it('refuses a buy the wallet cannot cover, naming both amounts', () => {
    const result = validateOrder({ ...base, availablePaise: 100_000, quantityInput: '1' });
    expect(result.errors.funds).toBe('This order needs ₹2,300.00 but you have ₹1,000.00 available');
  });

  it('a market buy must afford the worst case, and ignores the price box', () => {
    const result = validateOrder({ ...base, type: 'MARKET', priceInput: 'garbage', quantityInput: '1', availablePaise: 100_000 });
    expect(result.errors.price).toBeUndefined();
    expect(result.errors.funds).toBe('This order needs up to ₹2,400.00 but you have ₹1,000.00 available');
  });
});

describe('describeOrderOutcome', () => {
  const trades = [{ pricePaise: 230_000, quantity: 2 }];
  const order = (over) => ({ side: 'BUY', quantity: 2, filledQuantity: 0, status: 'OPEN', cancelReason: null, ...over });

  it('explains each result in plain words', () => {
    expect(describeOrderOutcome(order({ status: 'FILLED', filledQuantity: 2 }), trades)).toEqual({ tone: 'success', message: 'Order filled: bought 2 tickets for ₹4,600.00' });
    expect(describeOrderOutcome(order({ side: 'SELL', status: 'FILLED', filledQuantity: 2 }), trades).message).toContain('sold 2 tickets');
    expect(describeOrderOutcome(order()).message).toContain('waiting in the order book');
    expect(describeOrderOutcome(order({ status: 'PARTIALLY_FILLED', filledQuantity: 1 })).message).toContain('1 of 2 tickets');
    expect(describeOrderOutcome(order({ status: 'CANCELLED' })).message).toContain('No offers');
    expect(describeOrderOutcome(order({ status: 'CANCELLED', filledQuantity: 1 })).message).toContain('Filled 1 of 2 tickets');
    expect(describeOrderOutcome(order({ status: 'CANCELLED', cancelReason: 'SELF_TRADE_PREVENTED' })).message).toContain('your own orders');
  });
});