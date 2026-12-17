// Summarises a Node CPU profile: where did the API's CPU time go, by package and by function?
//   npm run bench:profile                      (uses the biggest profile in benchmarks/results/profiles)
//   npm run bench:profile -- path/to/x.cpuprofile
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Which part of the system a stack frame belongs to. */
export function groupOf({ url = '', functionName = '' }) {
  if (!url) {
    if (functionName === '(idle)') return 'idle';
    if (functionName === '(garbage collector)') return 'garbage collection';
    return 'native code / V8 internals';
  }
  if (url.startsWith('node:')) return 'Node.js internals';
  const marker = url.lastIndexOf('node_modules/');
  if (marker !== -1) {
    const parts = url.slice(marker + 'node_modules/'.length).split('/');
    return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  }
  const module = /\/src\/modules\/([^/]+)\//.exec(url);
  if (module) return `our code: ${module[1]}`;
  if (url.includes('/src/')) return 'our code: other';
  return 'other';
}

/** Self time per group and per function. `idle` is reported separately; percentages are of busy time. */
export function summarizeProfile(profile, { top = 20 } = {}) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const selfMicros = new Map();
  const { samples, timeDeltas } = profile;
  for (let i = 0; i < samples.length; i += 1) {
    const duration = i + 1 < samples.length ? timeDeltas[i + 1] : 0; // a sample lasts until the next one
    selfMicros.set(samples[i], (selfMicros.get(samples[i]) ?? 0) + duration);
  }

  const groups = new Map();
  const functions = new Map();
  let total = 0;
  let idle = 0;
  for (const [id, micros] of selfMicros) {
    const { callFrame } = nodes.get(id);
    const group = groupOf(callFrame);
    total += micros;
    if (group === 'idle') {
      idle += micros;
      continue;
    }
    groups.set(group, (groups.get(group) ?? 0) + micros);
    const where = callFrame.url ? `${callFrame.url.split(/node_modules\/|\/src\//).pop()}:${callFrame.lineNumber + 1}` : '';
    const key = `${callFrame.functionName || '(anonymous)'} ${where}`.trim();
    functions.set(key, (functions.get(key) ?? 0) + micros);
  }

  const busy = total - idle;
  const row = ([name, micros]) => ({ name, ms: Math.round(micros / 100) / 10, percentOfBusy: busy > 0 ? Math.round((micros / busy) * 1000) / 10 : 0 });
  const sorted = (map) => [...map].sort((a, b) => b[1] - a[1]).map(row);
  return { totalMs: total / 1000, idleMs: idle / 1000, busyMs: busy / 1000, groups: sorted(groups), functions: sorted(functions).slice(0, top) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = fileURLToPath(new URL('./results/profiles/', import.meta.url));
  let file = process.argv[2];
  if (!file) {
    const found = readdirSync(directory).filter((name) => name.endsWith('.cpuprofile')).map((name) => ({ name, size: statSync(directory + name).size })).sort((a, b) => b.size - a.size);
    if (found.length === 0) {
      console.error('No .cpuprofile found. See the run instructions: NODE_FLAGS="--cpu-prof ..." benchmarks/scenario.sh ...');
      process.exit(1);
    }
    file = directory + found[0].name;
  }
  console.log(`Profile: ${file}`);
  const summary = summarizeProfile(JSON.parse(readFileSync(file, 'utf8')));
  console.log(`Profiled ${Math.round(summary.totalMs)} ms: busy ${Math.round(summary.busyMs)} ms, idle ${Math.round(summary.idleMs)} ms. Percentages below are shares of BUSY time.\n`);
  console.table(summary.groups);
  console.table(summary.functions);
}
