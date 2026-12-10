import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const engineDir = fileURLToPath(new URL('../../../src/modules/matching-engine/', import.meta.url));
const sources = readdirSync(engineDir)
  .filter((name) => name.endsWith('.js'))
  .map((name) => ({ name, code: readFileSync(path.join(engineDir, name), 'utf8') }));

describe('matching engine isolation', () => {
  it('imports only other files inside the engine (no express, mongoose, fs, ...)', () => {
    const patterns = [
      /from\s+['"]([^'"]+)['"]/g,
      /import\(\s*['"]([^'"]+)['"]/g,
      /^\s*import\s+['"]([^'"]+)['"]/gm,
    ];
    const offenders = [];
    for (const { name, code } of sources) {
      for (const pattern of patterns) {
        for (const match of code.matchAll(pattern)) {
          if (!match[1].startsWith('./')) offenders.push(`${name} imports "${match[1]}"`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('is deterministic: never reads the clock or random numbers', () => {
    const offenders = [];
    for (const { name, code } of sources) {
      if (/Math\.random|Date\.now|new Date|performance\.now/.test(code)) offenders.push(name);
    }
    expect(offenders).toEqual([]);
  });
});