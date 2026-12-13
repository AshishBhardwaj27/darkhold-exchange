import { describe, it, expect } from 'vitest';
import { formatPaise, formatChangeBps } from './money.js';

describe('formatPaise', () => {
  it('formats rupees with Indian digit grouping, using integer maths', () => {
    expect(formatPaise(240000)).toBe('₹2,400.00');
    expect(formatPaise(5)).toBe('₹0.05');
    expect(formatPaise(0)).toBe('₹0.00');
    expect(formatPaise(10000000)).toBe('₹1,00,000.00');
    expect(formatPaise(-1050)).toBe('-₹10.50');
  });

  it('shows a dash for missing or invalid values', () => {
    for (const bad of [null, undefined, NaN, 1.5, '100']) expect(formatPaise(bad)).toBe('—');
  });
});

describe('formatChangeBps', () => {
  it('shows a signed percentage', () => {
    expect(formatChangeBps(500)).toBe('+5.00%');
    expect(formatChangeBps(-250)).toBe('-2.50%');
    expect(formatChangeBps(0)).toBe('0.00%');
    expect(formatChangeBps(1)).toBe('+0.01%');
    expect(formatChangeBps(null)).toBe('—');
  });
});