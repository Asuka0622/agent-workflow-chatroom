#!/usr/bin/env node
import path from 'node:path';
import { checkNode, invalidateBuild, lockedDependenciesStatus, recordBuild, rootDir, run, sourceFingerprint } from './launcher-utils.mjs';

try {
  checkNode();
  if (!lockedDependenciesStatus()) throw new Error('锁定依赖未安装或过期，请先运行 npm ci。');
  invalidateBuild();
  const fingerprint = sourceFingerprint();
  await import('./build-doubao.mjs');
  const t0 = Date.now();
  const results = await Promise.allSettled([
    run(process.execPath, [path.join(rootDir, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.server.json']),
    run(process.execPath, [path.join(rootDir, 'node_modules/vite/bin/vite.js'), 'build']),
  ]);
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const label = i === 0 ? 'server tsc' : 'frontend vite';
    if (result.status === 'rejected') throw new Error(`${label}: ${result.reason.message}。缺少依赖时，请先运行 npm ci。`);
    console.log(`[build] ${label} passed`);
  }
  recordBuild(fingerprint);
  console.log(`[build] ready in ${((Date.now() - t0) / 1000).toFixed(2)}s`);
} catch (error) {
  console.error(`[build] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
