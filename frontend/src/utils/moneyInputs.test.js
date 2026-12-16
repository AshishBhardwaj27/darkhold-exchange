import { describe, it, expect } from 'vitest';
import { validateWalletAmount } from './walletMath.js';
import { parseMultiplierToBps, bpsToMultiplierInput, validateInstrumentForm } from './adminMath.js';

describe('validateWalletAmount', () => {
  it('accepts amounts in range and returns exact paise', () => {
    expect(validateWalletAmount({ input: '5000', kind: 'deposit', availablePaise: 0 })).toEqual({ paise: 500_000 });
    expect(validateWalletAmount({ input: '19.99', kind: 'deposit', availablePaise: 0 })).toEqual({ paise: 1_999 });
  });

  it('rejects nonsense, too small and too large amounts', () => {
    expect(validateWalletAmount({ input: 'abc', kind: 'deposit', availablePaise: 0 }).error).toContain('Enter an amount');
    expect(validateWalletAmount({ input: '0.50', kind: 'deposit', availablePaise: 0 }).error).toContain('minimum is ₹1.00');
    expect(validateWalletAmount({ input: '1000001', kind: 'deposit', availablePaise: 0 }).error).toContain('maximum per transaction is ₹10,00,000.00');
  });

  it('a withdrawal cannot exceed the available balance', () => {
    expect(validateWalletAmount({ input: '600', kind: 'withdraw', availablePaise: 50_000 }).error).toBe('You only have ₹500.00 available to withdraw');
    expect(validateWalletAmount({ input: '500', kind: 'withdraw', availablePaise: 50_000 })).toEqual({ paise: 50_000 });
    expect(validateWalletAmount({ input: '600', kind: 'deposit', availablePaise: 50_000 })).toEqual({ paise: 60_000 }); // deposits are not limited by the balance
  });
});

describe('multiplier parsing', () => {
  it('turns a multiplier into basis points', () => {
    expect(parseMultiplierToBps('1.2')).toBe(12_000);
    expect(parseMultiplierToBps('1.25')).toBe(12_500);
    expect(parseMultiplierToBps('1')).toBe(10_000);
    expect(parseMultiplierToBps('5')).toBe(50_000);
    expect(parseMultiplierToBps('1.2x')).toBe(12_000);
    expect(parseMultiplierToBps('1.0525')).toBe(10_525);
  });

  it('rejects values outside 1.00-5.00 or not numbers', () => {
    for (const bad of ['0.9', '5.0001', '6', '', 'abc', '1.', '-1', '1.23456']) expect(parseMultiplierToBps(bad), bad).toBeNull();
  });

  it('formats basis points for an input box', () => {
    expect(bpsToMultiplierInput(12_000)).toBe('1.20');
    expect(bpsToMultiplierInput(15_000)).toBe('1.50');
  });
});

describe('validateInstrumentForm', () => {
  const create = { code: 'arena-27', name: 'Arena Cup', description: ' Block B ', categoryId: 'c1', face: '2000', tick: '1', override: '' };

  it('builds the exact payload for a new market', () => {
    expect(validateInstrumentForm(create, { editing: false })).toEqual({
      ok: true,
      errors: {},
      payload: { code: 'ARENA-27', name: 'Arena Cup', description: 'Block B', categoryId: 'c1', faceValuePaise: 200_000, tickSizePaise: 100 },
    });
  });

  it('includes the market\'s own multiplier only when given', () => {
    const result = validateInstrumentForm({ ...create, override: '2' }, { editing: false });
    expect(result.payload.maxResaleBpsOverride).toBe(20_000);
  });

  it('reports every problem', () => {
    const result = validateInstrumentForm({ code: 'a b', name: 'x', description: '', categoryId: '', face: '0', tick: 'z', override: '9' }, { editing: false });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.errors).sort()).toEqual(['categoryId', 'code', 'face', 'name', 'override', 'tick']);
  });

  it('the face value must be a multiple of the price step', () => {
    const result = validateInstrumentForm({ ...create, face: '2000.50', tick: '1' }, { editing: false });
    expect(result.errors.face).toBe('The face value must be a multiple of the price step');
  });

  it('editing sends only name, description and the multiplier (null clears it)', () => {
    const result = validateInstrumentForm({ ...create, override: '' }, { editing: true });
    expect(result.payload).toEqual({ name: 'Arena Cup', description: 'Block B', maxResaleBpsOverride: null });
  });
});