// Rewrites the Dutch auctions section of PERFORMANCE.md from the saved result files.   npm run bench:auctions-report
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadResults } from './lib/results.js';
import { renderAuctions, replaceBetween } from './lib/auctionReport.js';

const target = fileURLToPath(new URL('../../PERFORMANCE.md', import.meta.url)); // the repo root
const results = loadResults().filter((result) => result.kind === 'auctions');

writeFileSync(target, replaceBetween(readFileSync(target, 'utf8'), 'AUCTIONS', renderAuctions(results)));
console.log(`Updated the Dutch auctions section of PERFORMANCE.md from ${results.length} result files.`);