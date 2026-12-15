import { parseRupeesToPaise } from './orderMath.js';
import { formatMultiplier } from './money.js';

/** "1.25" -> 12500 (basis points). Accepts 1.00 to 5.00. Returns null for anything else. */
export function parseMultiplierToBps(input) {
  const text = String(input ?? '').trim().replace(/x$/i, '');
  const match = /^(\d)(?:\.(\d{1,4}))?$/.exec(text);
  if (!match) return null;
  const bps = Number(match[1]) * 10_000 + Number((match[2] ?? '').padEnd(4, '0'));
  return bps >= 10_000 && bps <= 50_000 ? bps : null;
}

/** 12000 -> "1.20" (for filling an input box). */
export const bpsToMultiplierInput = (bps) => formatMultiplier(bps).replace(/x$/, '');

export const MULTIPLIER_HELP = 'Enter a multiplier from 1.00 to 5.00, for example 1.25';

/** Validates the create / edit market form. Returns { ok, errors, payload } for POST/PATCH /admin/instruments. */
export function validateInstrumentForm(form, { editing }) {
  const errors = {};
  const name = form.name.trim();
  const description = form.description.trim();

  if (name.length < 3 || name.length > 100) errors.name = 'The name must be 3-100 characters';
  if (description.length > 2000) errors.description = 'The description is too long (2000 characters at most)';

  let overrideBps = null;
  if (form.override.trim()) {
    overrideBps = parseMultiplierToBps(form.override);
    if (overrideBps === null) errors.override = `${MULTIPLIER_HELP}, or leave it blank to use the category's`;
  }

  if (editing) {
    return { ok: Object.keys(errors).length === 0, errors, payload: { name, description, maxResaleBpsOverride: overrideBps } };
  }

  const code = form.code.trim().toUpperCase();
  if (code.length < 3 || code.length > 24 || !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code)) {
    errors.code = '3-24 characters: letters, numbers and single hyphens';
  }
  if (!form.categoryId) errors.categoryId = 'Choose a category';

  const face = parseRupeesToPaise(form.face);
  if (face === null || face < 100 || face > 100_000_000) errors.face = 'Enter a face value from ₹1 to ₹10,00,000';
  const tick = parseRupeesToPaise(form.tick);
  if (tick === null || tick > 100_000) errors.tick = 'Enter a price step such as 1 (₹1) or 0.50';
  if (!errors.face && !errors.tick && face % tick !== 0) errors.face = 'The face value must be a multiple of the price step';

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    payload: {
      code,
      name,
      ...(description && { description }),
      categoryId: form.categoryId,
      faceValuePaise: face,
      tickSizePaise: tick,
      ...(overrideBps !== null && { maxResaleBpsOverride: overrideBps }),
    },
  };
}