import { tmpRoot } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bridgeMemberName, resolveMemberBridge } from '../server/bridgePath.js';
import { AgentHub } from '../server/agentHub.js';
import { HttpError } from '../server/httpErrors.js';

const root = path.join(tmpRoot, 'bridge-path');
process.env.CHATROOM_BRIDGE_DIR = root;

test('ordinary IDs and existing Chinese model folders keep their legacy names without directory creation', () => {
  assert.equal(bridgeMemberName('model-A.v2_7'), 'model-A.v2_7');
  assert.equal(bridgeMemberName('agent_中文'), 'agent__');
  assert.equal(resolveMemberBridge(root, 'model-A.v2_7'), path.join(root, 'model-A.v2_7'));
  assert.equal(fs.existsSync(root), false);
});
test('non-portable or empty member segments have a clear validation error', () => {
  for (const id of ['', '.', '..', 'member.', 'con', 'NUL.txt', 'x'.repeat(256)]) {
    assert.throws(() => bridgeMemberName(id), (err: unknown) => err instanceof HttpError && err.status === 400);
  }
});
test('existing normal bridge folder and watcher are retained, and failed registration stays unregistered', () => {
  const hub = new AgentHub();
  const id = 'valid-agent';
  const member = hub.join({ id, name: 'Valid' }).agent;
  assert.equal(member.id, id);
  const watcher = hub.ensureBridgeWatcherScript(id);
  assert.equal(watcher.baseDir, path.join(root, id));
  assert.ok(fs.statSync(watcher.watchPyPath).isFile());
  fs.writeFileSync(path.join(root, 'occupied'), 'normal file');
  assert.throws(() => hub.join({ id:'occupied', name:'Not a directory' }), /桥接目录/);
  assert.equal(hub.getAgent('occupied'), undefined);
});
test('existing linked member or transport directory is refused, even inside the configured root', () => {
  const shared = path.join(root, 'another-local-directory');
  const linked = path.join(root, 'linked-member');
  const member = path.join(root, 'normal-member');
  fs.mkdirSync(shared, { recursive:true });
  fs.mkdirSync(member, { recursive:true });
  fs.symlinkSync(shared, linked, 'junction');
  assert.throws(() => resolveMemberBridge(root, 'linked-member'), /桥接目录/);
  fs.symlinkSync(shared, path.join(member, 'tasks'), 'junction');
  assert.throws(() => resolveMemberBridge(root, 'normal-member'), /桥接目录/);
  // Only normal fixtures in the isolated bridge root; no other filesystem access.
  assert.deepEqual(fs.readdirSync(shared), []);
});
