import { tmpRoot } from './helpers.js';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bridgeMemberName, claimMemberBridge, resolveMemberBridge } from '../server/bridgePath.js';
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

test('sanitized and case-folded names have one durable owner; a rejected join changes no transport data', () => {
  for (const [id, other] of [['模型甲', '模型乙'], ['desk @one', 'desk_one'], ['Local', 'local']]) {
    const hub = new AgentHub();
    hub.join({ id, name:'original' });
    const folder = hub.getAgentBridgeDir(id);
    const note = path.join(folder, 'done', 'fixture.txt');
    fs.writeFileSync(note, 'keep fixture', 'utf8');
    const denied = (err: unknown) => err instanceof HttpError && err.status === 409 &&
      !err.message.includes(root) && !err.message.includes(id) && !err.message.includes(other);
    assert.throws(() => hub.join({ id:other, name:'other' }), denied);
    assert.equal(hub.getAgent(other), undefined);
    assert.throws(() => hub.getAgentBridgeDir(other), denied);
    assert.equal(hub.join({ id, name:'original' }).isReconnect, true);
    assert.equal(hub.remove(id), true);
    // Removing a registration retains history: a fresh hub cannot recycle the folder for another ID.
    assert.throws(() => new AgentHub().join({ id:other, name:'other' }), denied);
    assert.equal(fs.readFileSync(note, 'utf8'), 'keep fixture');
  }
});
test('old generated README is ownership evidence, but watch.py or a matching folder name alone is not', () => {
  const id = '归档 agent';
  const folder = path.join(root, bridgeMemberName(id));
  fs.mkdirSync(folder, { recursive:true });
  const readme = `Multi-Agent Chatroom File Bridge (${id})\r\nold content\r\n`;
  fs.writeFileSync(path.join(folder, 'README.txt'), readme);
  fs.writeFileSync(path.join(folder, 'watch.py'), 'legacy watcher');
  const hub = new AgentHub();
  hub.join({ id, name:'Legacy' });
  assert.equal(hub.ensureBridgeWatcherScript(id).baseDir, folder);
  assert.equal(fs.readFileSync(path.join(folder, 'watch.py'), 'utf8'), 'legacy watcher');
  assert.equal(fs.readFileSync(path.join(folder, 'README.txt'), 'utf8'), readme);
  const unrelated = path.join(root, 'old-folder');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'watch.py'), 'do not claim');
  assert.throws(() => hub.join({ id:'old-folder', name:'maybe' }), /归属无法确认/);
  assert.deepEqual(fs.readdirSync(unrelated), ['watch.py']);
});
test('older ambiguous saved roster remains visible offline; hydration does not clean shared data', async () => {
  const { saveAgentsList, loadSavedAgents } = await import('../server/store.js');
  const hub = new AgentHub();
  const healthy = hub.join({ id:'still-healthy', name:'ok' }).agent;
  const owner = '登记甲';
  const other = '登记乙';
  // Distinct fixture root to represent a pre-upgrade installation.
  const original = process.env.CHATROOM_BRIDGE_DIR;
  const roster = loadSavedAgents();
  process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'legacy-roster');
  try {
    const folder = path.join(process.env.CHATROOM_BRIDGE_DIR, bridgeMemberName(owner));
    fs.mkdirSync(path.join(folder, 'tasks'), {recursive:true});
    fs.writeFileSync(path.join(folder, 'tasks', 'fixture.json'), '{}');
    fs.writeFileSync(path.join(folder, 'README.txt'), `Multi-Agent Chatroom File Bridge (${owner})\r\n`);
    saveAgentsList([healthy, {...healthy, id:owner}, {...healthy, id:other}]);
    const restored = new AgentHub();
    assert.equal(restored.getAgent(healthy.id)?.online, true);
    assert.equal(restored.getAgent(owner)?.online, false);
    assert.equal(restored.getAgent(other)?.online, false);
    // An old CLI may pull or send a late update without registering again.
    // Neither it nor an explicit online toggle should make this member eligible for auto-selection.
    assert.throws(() => restored.pullPendingTask(owner), /归属无法确认/);
    assert.equal(restored.reportProgress(owner, 'late heartbeat'), false);
    assert.equal(restored.submitReply(owner, {content:'late reply'}), false);
    assert.throws(() => restored.updateAgent(owner, {online:true, displayName:'should not change'}), /归属无法确认/);
    assert.equal(restored.getAgent(owner)?.online, false);
    assert.equal(restored.listAgents().filter(a => a.online).some(a => a.id === owner), false);
    assert.equal(restored.getAgent(owner)?.name, healthy.name);
    await assert.rejects(restored.dispatchTask(owner, {
      kind:'chat', roomId:'offline-fixture', repoPath:tmpRoot, prompt:'test',
    }), /归属无法确认/);
    assert.throws(() => restored.ensureBridgeWatcherScript(owner), /归属无法确认/);
    assert.throws(() => restored.join({ id:other }), /归属无法确认/);
    assert.deepEqual(fs.readdirSync(folder).sort(), ['README.txt','tasks']);
    assert.equal(fs.readFileSync(path.join(folder, 'tasks', 'fixture.json'),'utf8'), '{}');
  } finally {
    process.env.CHATROOM_BRIDGE_DIR = original;
    saveAgentsList(roster);
  }
});

test('restoring the original ownership record permits an explicit rejoin after quarantine', () => {
  const id = 'repair-legacy-fixture';
  const original = new AgentHub();
  original.join({id, name:'Fixture'});
  const slot = path.join(root, '.rinne bridge owners', id);
  const stamp = fs.readFileSync(slot);
  fs.writeFileSync(slot, ''); // e.g. interrupted copy from backup
  try {
    const hub = new AgentHub();
    assert.equal(hub.getAgent(id)?.online, false);
    assert.throws(() => hub.pullPendingTask(id), /归属无法确认/);
    fs.writeFileSync(slot, stamp);
    assert.equal(hub.join({id, name:'Fixture'}).isReconnect, true);
    assert.equal(hub.pullPendingTask(id), null);
    assert.equal(hub.getAgent(id)?.online, true);
  } finally { fs.writeFileSync(slot, stamp); }
});

test('automatic model names that sanitize alike connect to separate folders and reconnect with stable IDs', () => {
  const hub = new AgentHub();
  const first = hub.join({ name:'自动模型甲' });
  const second = hub.join({ name:'自动模型乙' });
  assert.notEqual(first.agent.id, second.agent.id);
  const one = hub.getAgentBridgeDir(first.agent.id);
  const two = hub.getAgentBridgeDir(second.agent.id);
  assert.notEqual(one.toLowerCase(), two.toLowerCase());
  assert.equal(hub.join({ name:'自动模型乙' }).agent.id, second.agent.id);
  assert.equal(new AgentHub().join({ name:'自动模型乙' }).isReconnect, true);
});

test('an unreadable ownership record never becomes free; an unregistered watcher cannot reserve a folder', () => {
  const hub = new AgentHub();
  const id = 'owner-check';
  hub.join({ id, name:'ok' });
  const slot = path.join(root, '.rinne bridge owners',id);
  const original = fs.readFileSync(slot);
  try {
    fs.writeFileSync(slot, '');
    assert.throws(() => hub.join({ id }), /归属无法确认/);
    assert.throws(() => hub.ensureBridgeWatcherScript(id), /归属无法确认/);
    assert.equal(fs.readFileSync(slot,'utf8'), '');
  } finally { fs.writeFileSync(slot,original); }
  assert.throws(() => hub.ensureBridgeWatcherScript('not-registered'), (e:unknown) => e instanceof HttpError && e.status===404);
  assert.equal(fs.existsSync(path.join(root,'not-registered')), false);
});

test('two processes attempting the same free ownership slot cannot both acquire it', t => {
  const slug = 'race-fixture';
  const slot = path.join(root, '.rinne bridge owners', slug);
  const write = fs.writeFileSync;
  let ran = false;
  const probe = t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof fs.writeFileSync>) => {
    if (args[0] === slot && !ran) {
      ran = true;
      // Cooperating local fixture claims exactly at the registration race, without timers.
      execFileSync(process.execPath, ['--import', 'tsx', '-e',
        'require("./server/bridgePath.ts").claimMemberBridge(process.argv[1], process.argv[2])',
        root, slug.toUpperCase()], {timeout:15000});
    }
    return write(...args);
  });
  try { assert.throws(() => claimMemberBridge(root, slug), /归属无法确认/); }
  finally { probe.mock.restore(); }
  assert.equal(ran, true);
  assert.equal(resolveMemberBridge(root, slug.toUpperCase()), path.join(root, slug.toUpperCase()));
  assert.throws(() => resolveMemberBridge(root, slug), /归属无法确认/);
});
