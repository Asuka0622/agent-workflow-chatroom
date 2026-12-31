import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';

const launcher: Promise<{
  lockedDependenciesStatus(dir: string): boolean;
  sourceFingerprint(dir: string): string;
  currentBuild(fingerprint: string, dir: string): boolean;
  recordBuild(fingerprint: string, dir: string): void;
  invalidateBuild(dir: string): void;
  readPort(value?: string): number;
  serviceStatus(port: number, root: string, data: string): Promise<'free' | 'matching' | 'other'>;
}> = import(pathToFileURL(path.resolve(__dirname, '../scripts/launcher-utils.mjs')).href);

function fixture(t: { after(fn: () => void): void }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rinne-launcher-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (relative: string, contents: string) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  return { root, write };
}

test('the launcher recognizes only the expected live checkout and data directory', async t => {
  const { root } = fixture(t);
  const { serviceStatus } = await launcher;
  const otherDir = path.join(root, 'unexpected');
  const dataDir = path.join(root, 'data');
  let mode: 'html' | 'different' | 'matching' = 'html';
  const server = http.createServer((req, res) => {
    assert.equal(req.url, '/api/health');
    if (mode === 'html') {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Another service</h1>');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      ok: true, host: '127.0.0.1', port: (server.address() as AddressInfo).port, cwd: root,
      dataDir: mode === 'matching' ? 'data' : otherDir,
    }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address() as AddressInfo;
    assert.equal(await serviceStatus(port, root, dataDir), 'other');
    mode = 'different';
    assert.equal(await serviceStatus(port, root, dataDir), 'other');
    mode = 'matching';
    assert.equal(await serviceStatus(port, root, dataDir), 'matching');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('dependency check detects a changed locked transitive package without rewriting the lock', async t => {
  const { root, write } = fixture(t);
  const { lockedDependenciesStatus } = await launcher;
  write('package.json', '{"dependencies":{"first":"^1.0.0"}}');
  write('node_modules/first/package.json', '{"version":"1.0.0"}');
  write('node_modules/transitive/package.json', '{"version":"1.0.0"}');
  const packages = {
    '': { dependencies: { first: '^1.0.0' } },
    'node_modules/first': { version: '1.0.0' },
    'node_modules/transitive': { version: '1.0.0' },
    'node_modules/optional': { version: '1.0.0', optional: true },
  };
  write('package-lock.json', JSON.stringify({ packages }));
  write('node_modules/.package-lock.json', JSON.stringify({ packages }));
  delete (packages as Record<string, unknown>)['node_modules/optional'];
  write('node_modules/.package-lock.json', JSON.stringify({ packages }));
  assert.equal(lockedDependenciesStatus(root), true);
  packages['node_modules/transitive'].version = '1.0.1';
  const updatedLock = JSON.stringify({ packages });
  write('package-lock.json', updatedLock);
  assert.equal(lockedDependenciesStatus(root), false);
  assert.equal(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'), updatedLock);
});

test('the build marker rejects stale, incomplete or changed input', async t => {
  const { root, write } = fixture(t);
  const { sourceFingerprint, currentBuild, recordBuild, invalidateBuild } = await launcher;
  for (const dir of ['src', 'server', 'shared', 'electron', 'cli', 'public', 'build', 'scripts']) fs.mkdirSync(path.join(root, dir));
  for (const file of ['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.server.json', 'vite.config.ts', 'index.html']) write(file, 'input');
  write('src/App.tsx', 'abc');
  const first = sourceFingerprint(root);
  assert.equal(currentBuild(first, root), false);
  assert.throws(() => recordBuild(first, root), /构建文件缺失/);
  for (const file of ['dist/index.html', 'dist-server/server/index.js', 'dist-server/electron/main.js', 'dist-server/cli/chatroom.js', 'bin/DoubaoRelay.exe']) write(file, 'output');
  const entry = 'dist/assets/index-hash.js';
  const panel = 'dist/assets/nested/deferred-panel-hash.js';
  write(entry, 'import("./nested/deferred-panel-hash.js");');
  write(panel, 'export default 1;');
  recordBuild(first, root);
  assert.equal(currentBuild(first, root), true);
  fs.rmSync(path.join(root, panel));
  assert.equal(currentBuild(first, root), false, 'all lazy chunks must still exist');
  write(panel, '');
  assert.equal(currentBuild(first, root), false, 'a truncated chunk is not a cache hit');
  write(panel, 'export default 1;');
  assert.equal(currentBuild(first, root), true);
  fs.rmSync(path.join(root, entry));
  assert.equal(currentBuild(first, root), false, 'HTML alone does not prove its entry exists');
  write(entry, 'import("./nested/deferred-panel-hash.js");');
  write('src/App.tsx', 'xyz');
  assert.equal(currentBuild(sourceFingerprint(root), root), false);
  assert.throws(() => recordBuild(first, root), /构建期间/);
  invalidateBuild(root);
  assert.equal(currentBuild(first, root), false);
});

test('the launcher rejects invalid or ephemeral ports before opening the browser', async () => {
  const { readPort } = await launcher;
  assert.equal(readPort(), 4310);
  assert.equal(readPort('4311'), 4311);
  for (const value of ['0', '65536', '443.5', '-1', '0x100', 'not-a-port']) assert.throws(() => readPort(value), /PORT/);
});
