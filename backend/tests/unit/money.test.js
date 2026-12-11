import { describe, it, expect } from 'vitest';
import {
  assertPositivePaise,
  mulPaise,
  multiplyBps,
  formatPaise,
  isSafePaise,
} from '../../src/utils/money.js';

describe('money utilities', () => {
  it('multiplies by a basis-point multiplier with exact integer maths', () => {
    expect(multiplyBps(200000, 12000)).toBe(240000); // ₹2,000 x 1.2 = ₹2,400
    expect(multiplyBps(200000, 10000)).toBe(200000); // 1.0x
    expect(multiplyBps(999, 12000)).toBe(1198); // floor(1198.8)
    expect(multiplyBps(0, 12000)).toBe(0);
  });

  it('refuses a result too large to represent exactly', () => {
    expect(() => multiplyBps(Number.MAX_SAFE_INTEGER, 12000)).toThrow(RangeError);
  });

  it('rejects invalid inputs to multiplyBps', () => {
    expect(() => multiplyBps(-1, 10000)).toThrow(TypeError);
    expect(() => multiplyBps(10.5, 10000)).toThrow(TypeError);
    expect(() => multiplyBps(100, 1.5)).toThrow(TypeError);
  });

  it('mulPaise multiplies safely and refuses overflow', () => {
    expect(mulPaise(240000, 3)).toBe(720000);
    expect(() => mulPaise(2 ** 40, 2 ** 20)).toThrow(RangeError);
  });

  it('assertPositivePaise accepts only positive integers', () => {
    expect(assertPositivePaise(5)).toBe(5);
    for (const bad of [0, -1, 1.5, '5', null, NaN, Infinity]) {
      expect(() => assertPositivePaise(bad)).toThrow(TypeError);
    }
  });

  it('isSafePaise', () => {
    expect(isSafePaise(0)).toBe(true);
    expect(isSafePaise(-1)).toBe(false);
    expect(isSafePaise(0.5)).toBe(false);
  });

  it('formats paise for display', () => {
    expect(formatPaise(240000)).toBe('₹2,400.00');
    expect(formatPaise(5)).toBe('₹0.05');
    expect(formatPaise(10000000)).toBe('₹1,00,000.00'); // Indian digit grouping
    expect(formatPaise(-1050)).toBe('-₹10.50');
  });
});