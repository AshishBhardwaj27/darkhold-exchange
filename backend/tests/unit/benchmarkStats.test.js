import { describe, it, expect } from 'vitest';
import { percentile, summarize, median, stdev, cvPercent, round } from '../../benchmarks/lib/stats.js';

const oneToHundred = Array.from({ length: 100 }, (_, i) => i + 1);

describe('benchmark statistics', () => {
  it('percentiles use the nearest-rank method', () => {
    const sorted = Float64Array.from(oneToHundred);
    expect(percentile(sorted, 50)).toBe(50);
    expect(percentile(sorted, 95)).toBe(95);
    expect(percentile(sorted, 99)).toBe(99);
    expect(percentile(sorted, 100)).toBe(100);
    expect(percentile(sorted, 0)).toBe(1);
    expect(percentile([], 50)).toBeNull();
  });

  it('summarize does not depend on the input order', () => {
    const shuffled = [...oneToHundred].reverse();
    expect(summarize(shuffled)).toMatchObject({ count: 100, min: 1, max: 100, mean: 50.5, p50: 50, p95: 95, p99: 99 });
    expect(summarize([]).count).toBe(0);
    expect(summarize([]).p99).toBeNull();
  });

  it('median of odd and even sets', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('spread of repeated runs', () => {
    expect(stdev([5])).toBe(0);
    expect(stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(cvPercent([10, 10, 10])).toBe(0);
    expect(cvPercent([90, 100, 110])).toBeCloseTo(10, 5);
  });

  it('rounding passes missing values through', () => {
    expect(round(1.23456, 2)).toBe(1.23);
    expect(round(null)).toBeNull();
    expect(round(undefined)).toBeNull();
    expect(round(NaN)).toBeNull();
  });
});
