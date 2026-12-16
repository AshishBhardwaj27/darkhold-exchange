/** Nearest-rank percentile of an ascending-sorted array. p is 0-100. */
export function percentile(sortedAscending, p) {
  const n = sortedAscending.length;
  if (n === 0) return null;
  const rank = Math.ceil((p / 100) * n);
  return sortedAscending[Math.min(n, Math.max(1, rank)) - 1];
}

/** count, min, max, mean and percentiles of a list of numbers. */
export function summarize(samples) {
  const sorted = Float64Array.from(samples).sort(); // typed-array sort is numeric
  const n = sorted.length;
  if (n === 0) return { count: 0, min: null, max: null, mean: null, p50: null, p90: null, p95: null, p99: null, p999: null };
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += sorted[i];
  return {
    count: n,
    min: sorted[0],
    max: sorted[n - 1],
    mean: sum / n,
    p50: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    p999: percentile(sorted, 99.9),
  };
}

export function median(values) {
  const sorted = Float64Array.from(values).sort();
  const n = sorted.length;
  if (n === 0) return null;
  const middle = n >> 1;
  return n % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function stdev(values) {
  const n = values.length;
  if (n < 2) return 0;
  const mean = values.reduce((sum, v) => sum + v, 0) / n;
  return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1));
}

/** Spread of repeated runs as a percentage of their mean. Small = stable measurements. */
export function cvPercent(values) {
  const mean = values.reduce((sum, v) => sum + v, 0) / (values.length || 1);
  return mean === 0 ? 0 : (stdev(values) / mean) * 100;
}

export function round(value, digits = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
