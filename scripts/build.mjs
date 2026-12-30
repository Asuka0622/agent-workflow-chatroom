#!/usr/bin/env node
/**
 * Parallel build: runs server/CLI TypeScript compile (`tsc -p tsconfig.server.json`)
 * and frontend Vite bundle (`vite build`) concurrently to cut build time nearly in half.
 */
import './build-doubao.mjs';
import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmBin = isWin ? 'cmd.exe' : 'npx';

function runStep(label, args) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const spawnArgs = isWin ? ['/d', '/s', '/c', `npx ${args.join(' ')}`] : args;
    const child = spawn(npmBin, spawnArgs, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (code) => {
      const sec = ((Date.now() - t0) / 1000).toFixed(2);
      if (code === 0) {
        console.log(`[build] ${label} done in ${sec}s`);
        resolve();
      } else {
        reject(new Error(`${label} exited with code ${code}`));
      }
    });
  });
}

const tAll = Date.now();
try {
  await Promise.all([
    runStep('server tsc', ['tsc', '-p', 'tsconfig.server.json']),
    runStep('frontend vite', ['vite', 'build']),
  ]);
  console.log(`[build] all ready in ${((Date.now() - tAll) / 1000).toFixed(2)}s`);
} catch (err) {
  console.error(`[build] failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
