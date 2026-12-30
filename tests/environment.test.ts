import { fakeProvider, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { checkAllEnvironment, discoverLocalClis, resolveCommandPath } from '../server/cliRunner.js';

test('a denied version probe preserves installed commands and the rest of the batch', async (t) => {
  const probe = t.mock.method(childProcess, 'spawn', () => {
    throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
  });
  const health = await checkAllEnvironment([
    fakeProvider('local', 'echo', '', { command: process.execPath }),
    fakeProvider('missing', 'echo', '', { command: path.join(tmpRoot, 'missing') }),
  ]);
  assert.ok(probe.mock.callCount() > 0);
  assert.equal(health[0].installed, true);
  assert.equal(health[0].resolvedPath, process.execPath);
  assert.equal(health[0].version, undefined);
  assert.equal(health[1].installed, false);
  assert.deepEqual(health.slice(2).map((h) => h.id), ['git', 'gh']);
});

test('Windows resolves PATH shims and discovers Gemini independently of agy without executing it', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const original = { ...process.env };
  t.after(() => { process.env = original; });
  const bin = path.join(tmpRoot, 'test bin');
  fs.mkdirSync(bin);
  process.env.PATH = `"${bin}"`;
  process.env.PATHEXT = '.EXE;.CMD';
  process.env.APPDATA = process.env.LOCALAPPDATA = process.env.USERPROFILE = tmpRoot;
  fs.writeFileSync(path.join(bin, 'gemini.cmd'), '');
  fs.writeFileSync(path.join(bin, 'gemini'), '');
  const probe = t.mock.method(childProcess, 'spawn', () => { throw new Error('unexpected probe'); });
  assert.equal(await resolveCommandPath('agy'), undefined);
  assert.equal(await resolveCommandPath(bin), undefined);
  const found = await discoverLocalClis();
  assert.equal(found['gemini-cli']?.toLowerCase(), path.join(bin, 'gemini.cmd').toLowerCase());
  assert.equal(found.antigravity, undefined);
  assert.equal(probe.mock.callCount(), 0);
});
