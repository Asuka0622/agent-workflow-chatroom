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

test('Windows excludes IDE launchers and broken npm entries, then finds a real installation', {skip:process.platform!=='win32'},async t=>{
  const original={...process.env};
  t.after(()=>{process.env=original});
  const root=fs.mkdtempSync(path.join(tmpRoot,'detect-'));
  const shim=path.join(root,'copilot-shim'),npm=path.join(root,'npm'),bin=path.join(root,'bin');
  for(const dir of [shim,npm,bin])fs.mkdirSync(dir);
  process.env.USERPROFILE=process.env.LOCALAPPDATA=process.env.APPDATA=root;
  process.env.PATH=[shim,npm,bin].join(';');
  process.env.PATHEXT='.EXE;.CMD';
  fs.writeFileSync(path.join(shim,'copilot.exe'),'launcher');
  fs.writeFileSync(path.join(npm,'qwen.cmd'),'"%dp0%\\node_modules\\missing\\main.js" %*');
  fs.writeFileSync(path.join(npm,'qwen'),'#!/bin/sh');
  assert.equal(await resolveCommandPath('copilot'),undefined);
  assert.equal(await resolveCommandPath('qwen'),undefined);
  fs.writeFileSync(path.join(bin,'copilot.cmd'),'@echo 1');
  assert.equal((await resolveCommandPath('copilot'))?.toLowerCase(),path.join(bin,'copilot.cmd').toLowerCase());
});

test('keyless local OpenAI compatible endpoints need a model, remote endpoints still need a key',async()=>{
  const providers=['http://localhost:11434/v1','https://example.org/v1'].map((apiBaseUrl,i)=>
    fakeProvider('endpoint-'+i,'echo','',{connectionType:'openai_api',model:'local',apiBaseUrl,apiKey:''}));
  const [local,remote]=await checkAllEnvironment(providers);
  assert.equal(local.installed,true);
  assert.equal(remote.installed,false);
});


test('desktop apps are distinct from CLIs and duplicate installation evidence is merged',async()=>{
  const {parseDesktopApps}=await import('../server/desktopApps.js');
  const apps=parseDesktopApps('Doubao|file\r\n豆包|shortcut\nClaude|store\nClaude|registry\nscan-complete');
  assert.equal(apps.length,2);
  assert.ok(apps.some(a=>a.name==='豆包'));
  assert.equal(apps.find(a=>a.name==='Claude')?.source,'store');
});
