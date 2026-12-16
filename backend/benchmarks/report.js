// Rewrites the generated sections of PERFORMANCE.md from the saved result files.   npm run bench:report
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadResults } from './lib/results.js';
import { buildSections, replaceBetweenMarkers } from './lib/markdown.js';

const target = fileURLToPath(new URL('../../PERFORMANCE.md', import.meta.url)); // the repo root
const results = loadResults();
const sections = buildSections(results);

let text = readFileSync(target, 'utf8');
for (const [name, content] of Object.entries(sections)) text = replaceBetweenMarkers(text, name, content);
writeFileSync(target, text, 'utf8');

const kinds = [...new Set(results.map((r) => r.kind))];
console.log(`Updated PERFORMANCE.md from ${results.length} result files (${kinds.join(', ') || 'none yet'}).`);
