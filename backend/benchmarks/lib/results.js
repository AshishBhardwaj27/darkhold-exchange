import { mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RESULTS_DIR = fileURLToPath(new URL('../results/', import.meta.url));

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-'); // 20261215-101530

/** Writes results/<timestamp>-<kind>[-label].json and returns its path. */
export function saveResult(kind, payload, label = '') {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const name = `${stamp()}-${kind}${label ? `-${label}` : ''}`;
  const file = path.join(RESULTS_DIR, `${name}.json`);
  writeFileSync(file, `${JSON.stringify({ kind, label, ...payload }, null, 2)}\n`);
  return { name, file };
}

/** Every saved result, oldest first (file names start with a timestamp). */
export function loadResults() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  return readdirSync(RESULTS_DIR)
    .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
    .sort()
    .map((name) => ({ file: name, ...JSON.parse(readFileSync(path.join(RESULTS_DIR, name), 'utf8')) }));
}

/** Rows (objects) to CSV text. Columns are the union of all keys. */
export function toCsv(rows) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const escape = (value) => {
    const text = value === null || value === undefined ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns.join(','), ...rows.map((row) => columns.map((column) => escape(row[column])).join(','))].join('\n');
}
