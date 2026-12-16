import os from 'node:os';
import { execSync } from 'node:child_process';

function git() {
  try {
    const quiet = { stdio: ['ignore', 'pipe', 'ignore'] };
    const commit = execSync('git rev-parse --short HEAD', quiet).toString().trim();
    const dirty = execSync('git status --porcelain', quiet).toString().trim().length > 0;
    return { commit, uncommittedChanges: dirty };
  } catch {
    return null;
  }
}

/** Facts about the machine and software, recorded with every result. */
export function captureEnvironment() {
  const cpus = os.cpus();
  return {
    capturedAt: new Date().toISOString(),
    hardware: {
      cpuModel: cpus[0]?.model ?? 'unknown',
      logicalCores: cpus.length,
      totalMemoryGB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
      platform: os.platform(),
      osRelease: os.release(),
      arch: os.arch(),
    },
    software: { node: process.version, v8: process.versions.v8 },
    git: git(),
  };
}
