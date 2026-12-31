import { fakeProvider, tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import {
  ProtectedProviderStorage,
  readPlainProviders,
  writePlainProviders,
  type ProviderEncryption,
} from '../server/providerStorage.js';
import { initializeProtectedProviders, loadProviders, saveProviders } from '../server/store.js';
import { startServer } from '../server/index.js';

const FIRST_KEY = 'sk-fixture-initial-1234';
const SECOND_KEY = 'sk-fixture-changed-5678';
const original = fakeProvider('fixture-provider', 'ok', '', { apiKey: FIRST_KEY });
// Test double, not cryptography: opaque bytes reference plaintext held only in a test map.
function fixtureCipher(): ProviderEncryption {
  const content = new Map<string, string>();
  return {
    async encrypt(plaintext) {
      const bytes = Buffer.from('fixture-envelope-' + content.size);
      content.set(bytes.toString(), plaintext);
      return bytes;
    },
    async decrypt(ciphertext) {
      const plaintext = content.get(ciphertext.toString());
      if (plaintext === undefined) throw new Error('fixture key unavailable');
      return { plaintext };
    },
  };
}

function fixtureFile(name: string, text?: string): string {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'providers.json');
  if (text !== undefined) fs.writeFileSync(file, text);
  return file;
}

test('migration keeps all settings, replaces plaintext, and reloads via the same encryption provider', async () => {
  const file = fixtureFile('migrate', JSON.stringify([original]));
  const cipher = fixtureCipher();
  const moved = await ProtectedProviderStorage.open(file, [], cipher);
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /sk-fixture-initial|fixture-provider/);
  assert.equal(JSON.parse(raw).version, 1);
  assert.deepEqual(moved.read(), [original]);
  const reopened = await ProtectedProviderStorage.open(file, [], cipher);
  assert.deepEqual(reopened.read(), [original]);
  assert.equal(fs.readFileSync(file, 'utf8'), raw, 'no rewrite when the existing envelope is current');
  assert.throws(() => readPlainProviders(file), /Windows 桌面版加密/);
  assert.throws(() => writePlainProviders(file, [original], raw), /Windows 桌面版加密/);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['providers.json']);
});

test('failed migration never replaces old settings or shows native error contents', async () => {
  const legacy = JSON.stringify([original]);
  const file = fixtureFile('failed-migration', legacy);
  const cipher = fixtureCipher();
  await assert.rejects(
    ProtectedProviderStorage.open(file, [], {
      ...cipher,
      async encrypt() { throw new Error(FIRST_KEY); },
    }),
    { message: 'Windows 安全存储加密失败，原模型配置未修改。' },
  );
  await assert.rejects(
    ProtectedProviderStorage.open(file, [], {
      ...cipher,
      async decrypt() { return { plaintext: JSON.stringify([{ ...original, apiKey: 'bad-verified-key' }]) }; },
    }),
    /验证失败/,
  );
  assert.equal(fs.readFileSync(file, 'utf8'), legacy);
});

test('unreadable settings do not reset to defaults or get overwritten', async () => {
  const invalid = '{"bad":"' + FIRST_KEY;
  const file = fixtureFile('invalid', invalid);
  await assert.rejects(
    ProtectedProviderStorage.open(file, [original], fixtureCipher()),
    { message: '模型配置损坏或格式不受支持，原文件未修改。请检查配置或恢复备份。' },
  );
  assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  const locked = fixtureFile('locked', JSON.stringify([original]));
  await ProtectedProviderStorage.open(locked, [], fixtureCipher());
  const encrypted = fs.readFileSync(locked, 'utf8');
  await assert.rejects(ProtectedProviderStorage.open(locked, [original], fixtureCipher()), /Windows 用户账户/);
  assert.equal(fs.readFileSync(locked, 'utf8'), encrypted);
});

test('failed protected updates preserve the committed data; concurrent updates see latest committed settings', async () => {
  const file = fixtureFile('save', JSON.stringify([original]));
  const backing = fixtureCipher();
  let broken = false;
  const store = await ProtectedProviderStorage.open(file, [], {
    ...backing,
    async encrypt(text) {
      if (broken) throw new Error(SECOND_KEY);
      return backing.encrypt(text);
    },
  });

  const initial = fs.readFileSync(file, 'utf8');
  broken = true;
  await assert.rejects(store.update(rows => ({
    providers: [{ ...rows[0], apiKey: SECOND_KEY }], value: undefined,
  })), /加密失败/);
  assert.equal(store.read()[0].apiKey, FIRST_KEY);
  assert.equal(fs.readFileSync(file, 'utf8'), initial);

  broken = false;
  await Promise.all([
    store.update(rows => ({ providers: [{ ...rows[0], apiKey: SECOND_KEY }], value: undefined })),
    store.update(rows => ({ providers: [{ ...rows[0], name: 'Renamed' }], value: undefined })),
  ]);

  const verified = await ProtectedProviderStorage.open(file, [], backing);
  assert.equal(verified.read()[0].apiKey, SECOND_KEY);
  assert.equal(verified.read()[0].name, 'Renamed');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /sk-fixture/);
});

test('detects a replaced configuration before overwriting and keeps the new external file intact', async () => {
  const file = fixtureFile('external-change', JSON.stringify([original]));
  const store = await ProtectedProviderStorage.open(file, [], fixtureCipher());
  const replacement = '{"some":"external edit"}';
  fs.writeFileSync(file, replacement);
  await assert.rejects(store.update(rows => ({ providers: rows, value: undefined })), /其他程序修改/);
  assert.equal(fs.readFileSync(file, 'utf8'), replacement);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['providers.json']);
});

test('plain and protected writers cannot both commit the same legacy generation', async (t) => {
  const legacy = JSON.stringify([original]);
  const file = fixtureFile('overlapping-writers', legacy);
  const rename = fs.renameSync;
  let competingWriterRan = false;
  // At the final publish boundary the first writer has already checked disk.
  // A second writer with the same observed bytes must not acknowledge a save.
  t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === file && !competingWriterRan) {
      competingWriterRan = true;
      assert.throws(() => writePlainProviders(file, [{ ...original, name: 'new' }], legacy), /写锁/);
    }
    rename(from, to);
  });
  const cipher = fixtureCipher();
  const store = await ProtectedProviderStorage.open(file, [], cipher);
  assert.equal(competingWriterRan, true);
  assert.deepEqual(store.read(), [original]);
  assert.throws(() => writePlainProviders(file, [original], legacy), /其他程序修改/);
  assert.deepEqual((await ProtectedProviderStorage.open(file, [], cipher)).read(), [original]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['providers.json']);
});

test('the next local writer recovers a crashed writer without promoting uncommitted plaintext', async () => {
  const legacy = JSON.stringify([original]);
  const file = fixtureFile('crashed-writer', legacy);
  const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', `
    const { readPlainProviders, writePlainProviders } = require('./server/providerStorage.ts');
    const fs = require('node:fs');
    const file = process.argv[1], { providers, raw } = readPlainProviders(file);
    providers[0].name = 'never committed';
    fs.renameSync = () => process.exit(73);
    writePlainProviders(file, providers, raw);
  `, file], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(child.status, 73, child.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), legacy);
  assert.ok(fs.readdirSync(path.dirname(file)).some(name => name.startsWith('.providers-writer-')));
  const recovered = await ProtectedProviderStorage.open(file, [], fixtureCipher());
  assert.deepEqual(recovered.read(), [original]);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['providers.json']);
});

test('standalone file contains plaintext by design but writes with owner-only POSIX permissions', () => {
  const file = fixtureFile('plain');
  writePlainProviders(file, [original], null);
  const { raw, providers } = readPlainProviders(file);
  assert.deepEqual(providers, [original]);
  assert.ok(raw?.includes(FIRST_KEY));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('local provider API protects writes and masks every response after a legacy migration', async () => {
  const data = process.env.AGENT_WORKFLOW_DATA_DIR!;
  fs.mkdirSync(data, { recursive: true });
  const file = path.join(data, 'providers.json');
  fs.writeFileSync(file, JSON.stringify([original]));
  const cipher = fixtureCipher();
  await initializeProtectedProviders(data, cipher);
  assert.throws(() => saveProviders([original]), /等待配置更新完成/);
  const server = await startServer({ port: 0, dataDir: data });
  const url = `http://127.0.0.1:${server.port}/api/providers`;
  try {
    const get = await fetch(url);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get('cache-control'), 'no-store');
    const first = await get.json() as { providers: Array<{ apiKey: string }> };
    assert.equal(first.providers[0].apiKey, 'sk-****1234');
    const put = await fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(first),
    });
    assert.equal(put.status, 200);
    assert.equal(loadProviders()[0].apiKey, FIRST_KEY, 'round-tripping the UI mask retains the key');
    // A separate editor may have a stale endpoint. Reject the whole save or probe
    // before transport or mutation, including for PATCH with no explicit key field.
    const destinationChange = { connectionType: 'openai_api', apiBaseUrl: 'http://127.0.0.1:1/route-fixture' };
    const altered = { ...first.providers[0], ...destinationChange };
    const bytes = fs.readFileSync(file);
    for (const [suffix, method, body] of [
      ['', 'PUT', { providers: [altered] }],
      ['/' + original.id, 'PATCH', destinationChange],
      ['/test', 'POST', { provider: altered }],
    ] as const) {
      const refused = await fetch(url + suffix, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(refused.status, 409);
      assert.doesNotMatch(await refused.text(), /sk-fixture|route-fixture/);
      assert.deepEqual(fs.readFileSync(file), bytes);
    }
    const patch = async (apiKey: string) => fetch(url + '/' + original.id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    const changed = await patch(SECOND_KEY);
    assert.equal(changed.status, 200);
    assert.match(await changed.text(), /sk-\*\*\*\*5678/);
    const reopened = await ProtectedProviderStorage.open(file, [], cipher);
    assert.equal(reopened.read()[0].apiKey, SECOND_KEY);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /sk-fixture/);
    const cleared = await patch('');
    assert.equal(cleared.status, 200);
    assert.equal(loadProviders()[0].apiKey, '');
  } finally {
    await server.close();
  }
});
