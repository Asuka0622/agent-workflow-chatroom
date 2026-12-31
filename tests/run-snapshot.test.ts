import { delay, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { WorkflowEngine, engine } from '../server/engine.js';
import { startServer } from '../server/index.js';
import { getRunDir, loadRun, loadWorkflow, saveRun } from '../server/store.js';
import type { WorkflowRun } from '../shared/types.js';

function snapshot(id: string): WorkflowRun {
  const now = new Date().toISOString();
  return {
    id, title: id, requirement: 'example', repoPath: tmpRoot, branchName: 'example',
    executionMode: 'mock', autoMergeEnabled: false, autoDeployEnabled: false,
    checkCommand: '', deployCommand: '', status: 'idle', createdAt: now, updatedAt: now,
    nodes: {}, messages: [], events: [],
  };
}

test('failed flush or atomic replacement preserves the old committed file and cleans up only its temp', (t) => {
  const room = snapshot('room_atomic');
  saveRun(room);
  const dir = getRunDir(room.id);
  const previous = fs.readFileSync(path.join(dir, 'run.json'), 'utf8');
  room.title = 'next generation';
  for (const method of ['fsyncSync', 'renameSync'] as const) {
    const mock = t.mock.method(fs, method, () => { throw new Error('simulated IO failure'); });
    try { assert.throws(() => saveRun(room), /simulated IO failure/); }
    finally { mock.mock.restore(); }
    assert.equal(fs.readFileSync(path.join(dir, 'run.json'), 'utf8'), previous);
    assert.deepEqual(fs.readdirSync(dir), ['run.json']);
  }
  saveRun(room);
  assert.equal(loadRun(room.id)?.title, 'next generation');
});

test('process exit just before replacement leaves the acknowledged snapshot readable', () => {
  const room = snapshot('room_crash');
  saveRun(room);
  // Exit after the new bytes have been flushed but before rename makes them visible.
  const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', `
    const store = require('./server/store.ts');
    const fs = require('node:fs');
    const room = store.loadRun('room_crash');
    room.title = 'never committed';
    fs.renameSync = () => process.exit(73);
    store.saveRun(room);
  `], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
  assert.equal(child.status, 73, child.stderr);
  assert.equal(new WorkflowEngine().getRun(room.id)?.title, room.title);
  assert.ok(fs.readdirSync(getRunDir(room.id)).some(f => /^\.run-.*\.tmp$/.test(f)));
});

test('a stale uncommitted temp is never promoted; older records need no migration', () => {
  const room = snapshot('room_legacy');
  const dir = getRunDir(room.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.run-abandoned.tmp'), JSON.stringify({ ...room, title: 'uncommitted' }));
  assert.equal(loadRun(room.id), null);
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ ...room, messages: undefined }));
  assert.deepEqual(new WorkflowEngine().getRun(room.id)?.messages, []);
  assert.equal(loadRun(room.id)?.title, room.title);
});

test('restart leaves completed outputs, partial replies and gates in place without dispatching', () => {
  const room = snapshot('room_gate');
  room.status = 'running';
  room.nodes = {
    source: { nodeId: 'source', status: 'completed', output: 'saved', logs: ['prior log'] },
    gate: { nodeId: 'gate', status: 'waiting_approval', output: '', logs: [] },
    queued: { nodeId: 'queued', status: 'queued', output: '', logs: [] },
  };
  room.messages = [{
    id: 'reply', senderId: 'test', senderName: 'test', accentColor: '', role: 'assistant',
    status: 'streaming', liveText: 'partial answer', content: '', logs: [], createdAt: room.createdAt,
    wakePrompt: 'old', bridgeTaskId: 'old', bridgeDirectPrompt: 'old', waitingMember: 'member',
  }];
  saveRun(room);
  const restored = new WorkflowEngine().getRun(room.id)!;
  assert.equal(restored.status, 'waiting_approval');
  assert.deepEqual(restored.nodes.source, room.nodes.source);
  assert.deepEqual(restored.nodes.gate, room.nodes.gate);
  assert.equal(restored.nodes.queued.status, 'idle');
  assert.equal(restored.messages[0].content, 'partial answer');
  assert.equal(restored.messages[0].status, 'error');
  for (const key of ['wakePrompt', 'bridgeTaskId', 'bridgeDirectPrompt', 'waitingMember'])
    assert.equal(key in restored.messages[0], false);
  assert.match(restored.events.at(-1)!.message, /没有自动重放/);
  assert.deepEqual(new WorkflowEngine().getRun(room.id), JSON.parse(JSON.stringify(restored)), 'idempotent cold read');
});

test('room HTTP API isolates corrupt snapshots, and only manual reruns retry interrupted branches', async (t) => {
  const room = snapshot('room_http');
  room.status = 'running';
  room.workflow = { ...loadWorkflow(), nodes: [reqNode(), delay('a', ['user_requirement'], 1), delay('b', ['user_requirement'], 1)], edges: [] };
  room.nodes = {
    user_requirement: { nodeId: 'user_requirement', status: 'completed', output: 'immutable input', logs: [] },
    a: { nodeId: 'a', status: 'running', output: 'partial a', logs: [] },
    b: { nodeId: 'b', status: 'running', output: 'partial b', logs: [] },
  };
  saveRun(room);
  const broken = 'room_broken';
  const corruptPath = path.join(getRunDir(broken), 'run.json');
  fs.mkdirSync(path.dirname(corruptPath), { recursive: true });
  t.after(() => fs.rmSync(path.dirname(corruptPath), { recursive: true, force: true }));
  const service = await startServer({ port: 0, dataDir: process.env.AGENT_WORKFLOW_DATA_DIR });
  t.after(() => service.close());
  const base = `http://127.0.0.1:${service.port}/api/runs`;
  for (const corrupt of [
    '{"title":',
    JSON.stringify({ ...room, id: 'other_room' }),
    JSON.stringify({ ...room, id: broken, messages: {} }),
    JSON.stringify({ ...room, id: broken, messages: [{ status: 'streaming', liveText: 12 }] }),
    JSON.stringify({ ...room, id: broken, nodes: { a: { ...room.nodes.a, activity: 'invalid' } } }),
  ]) {
    fs.writeFileSync(corruptPath, corrupt);
    assert.equal((await fetch(base + '/' + broken)).status, 409);
    const listing = await fetch(base);
    assert.equal(listing.status, 200);
    const { runs } = await listing.json() as { runs: WorkflowRun[] };
    assert.ok(runs.some(r => r.id === room.id));
    assert.equal(fs.readFileSync(corruptPath, 'utf8'), corrupt);
  }
  const body = await (await fetch(base + '/' + room.id)).json() as { run: WorkflowRun };
  assert.equal(body.run.status, 'failed');
  assert.equal(body.run.nodes.a.output, 'partial a');
  assert.equal(body.run.nodes.b.output, 'partial b');
  assert.match(body.run.nodes.a.error!, /核对工作区/);
  const retry = (nodeId: string) => fetch(base + '/' + room.id + '/rerun', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nodeId }),
  });
  assert.equal((await retry('a')).status, 200);
  const afterA = await waitForRun(() => engine.getRun(room.id), r => r.status === 'failed' && r.nodes.a.status === 'completed');
  assert.equal(afterA.nodes.b.output, 'partial b', 'another interrupted branch was not replayed');
  assert.equal((await retry('b')).status, 200);
  const done = await waitForRun(() => engine.getRun(room.id), r => r.status === 'completed');
  assert.equal(done.nodes.user_requirement.output, 'immutable input');
});

test('retrying an interrupted downstream step preserves evidence until its prerequisite is complete', async () => {
  const room = snapshot('room_blocked_retry');
  room.status = 'failed';
  room.workflow = { ...loadWorkflow(), nodes: [reqNode(), delay('parent', ['user_requirement'], 1), delay('child', ['parent'], 1)], edges: [] };
  room.nodes = {
    user_requirement: { nodeId: 'user_requirement', status: 'completed', output: 'input', logs: [] },
    parent: { nodeId: 'parent', status: 'failed', output: 'partial parent', logs: ['check before retry'] },
    child: { nodeId: 'child', status: 'failed', output: 'prior output', logs: ['prior log'] },
  };
  saveRun(room);
  const restarted = new WorkflowEngine();
  const file = path.join(getRunDir(room.id), 'run.json');
  const before = fs.readFileSync(file, 'utf8');
  await assert.rejects(restarted.rerunFromNode(room.id, 'child'), { status: 409 });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(restarted.getRun(room.id)?.nodes.child, room.nodes.child);
  await restarted.rerunFromNode(room.id, 'parent');
  const done = await waitForRun(() => restarted.getRun(room.id), r => r.status === 'completed');
  assert.equal(done.nodes.child.status, 'completed');
});
