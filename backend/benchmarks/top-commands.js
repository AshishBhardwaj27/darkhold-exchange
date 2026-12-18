// Which MongoDB commands took the most time in a traced run?
//   node benchmarks/top-commands.js benchmarks/results/<a traced result file>.json
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('Usage: node benchmarks/top-commands.js <traced result file>');
  process.exit(1);
}
const result = JSON.parse(readFileSync(file, 'utf8'));
const byCommand = result.results?.trace?.byCommand ?? result.results?.mongo?.byCommand;
if (!byCommand) {
  console.error('This file has no MongoDB command data. Use a traced run (BENCH_TRACE=true), such as the a7 auction run.');
  process.exit(1);
}

const rows = Object.entries(byCommand).map(([command, c]) => ({ command, count: c.count, totalMs: c.totalMs }));
const grandTotal = rows.reduce((sum, row) => sum + row.totalMs, 0);
const round = (value, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

console.table(
  rows
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 15)
    .map((row) => ({
      command: row.command,
      count: row.count,
      'avg ms': round(row.totalMs / row.count, 2),
      'total ms': Math.round(row.totalMs),
      'share of DB time %': round((row.totalMs / grandTotal) * 100),
    }))
);
const sales = result.results?.auctionsCompleted;
if (sales) {
  const commands = rows.reduce((sum, row) => sum + row.count, 0);
  console.log(`${sales} sales: ${round(commands / sales)} MongoDB commands and ${round(grandTotal / sales)} ms of command time per sale.`);
}