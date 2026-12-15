import { delay, fakeProvider, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { runShellCommand } from '../server/cliRunner.js';
import { engine, WorkflowEngine } from '../server/engine.js';
import { startServer } from '../server/index.js';
import { loadWorkflow, saveProviders, saveWorkflow } from '../server/store.js';
import type { WorkflowNodeConfig, WorkflowRun } from '../shared/types.js';

async function fixture(t: TestContext, nodes: WorkflowNodeConfig[], maxParallelModels = 0) {
  const srv = await startServer({ port: 0 });
  t.after(async () => { srv.server.closeAllConnections(); await srv.close(); });
  saveWorkflow({ ...loadWorkflow(), nodes: [reqNode(), ...nodes], edges: [], maxParallelModels });
  const base = 'http://127.0.0.1:' + srv.port + '/api/runs';
  const created = await fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoPath: tmpRoot, requirement: 'step control fixture', executionMode: 'real' }),
  });
  assert.equal(created.status, 201, await created.clone().text());
  const { run: { id } } = await created.json() as { run: WorkflowRun };
  const get = () => engine.getRun(id)!;
  t.after(() => { if (get().status === 'running') engine.abortRun(id); });
  const act = (target: string, action: string, message?: string, controlId = get().nodes[target]?.controlId, headers = {}) =>
    fetch(base + '/' + id + '/nodes/' + target + '/control', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rinne-Control': 'manual', ...headers },
      body: JSON.stringify({ controlId, action, message }),
    });
  const wait = (pred: (r: WorkflowRun) => boolean) => waitForRun(get, pred);
  return { id, get, act, wait };
}

const input = ['user_requirement'];
const model = (id: string, providerId: string, dependsOn = input) =>
  node(id, 'llm', dependsOn, { providerId, promptTemplate: 'keep this task', retries: 0 });

test('HTTP stop kills just one live shell tree, blocks dependents, and resumes without replaying the other branch', async (t) => {
  writeFileSync(path.join(tmpRoot, 'child.cjs'), [
    "const fs = require('node:fs');",
    "console.log('child running');",
    "setTimeout(() => fs.writeFileSync('unwanted.txt', 'late write'), 1000);",
  ].join('\n'));
  writeFileSync(path.join(tmpRoot, 'parent.cjs'), [
    "const fs = require('node:fs');",
    "if (!fs.existsSync('started.txt')) {",
    "  fs.writeFileSync('started.txt','yes');",
    "  require('node:child_process').spawn(process.execPath, ['child.cjs'], { stdio: 'inherit' });",
    "} else console.log('clean retry');",
  ].join('\n'));
  const { id, get, act, wait } = await fixture(t, [
    node('job', 'shell', input, { shellCommand: 'node parent.cjs' }),
    delay('side', input, 2), node('join', 'shell', ['job', 'side'], { shellCommand: 'echo joined' }),
  ]);
  await wait((r) => r.nodes.job.logs.some((l) => l.includes('child running')));
  const old = get().nodes.job.controlId!;
  assert.equal((await act('job', 'stop', undefined, old, { Origin: 'https://external.invalid' })).status, 403);
  assert.equal((await act('job', 'steer', 'echo wrong')).status, 409);
  assert.equal((await act('job', 'stop', undefined, old)).status, 200);
  await wait((r) => r.nodes.job.stopped === true);
  assert.equal(get().nodes.side.status, 'running');
  assert.equal(get().nodes.join.status, 'idle');
  assert.equal((await act('job', 'resume', undefined, old)).status, 409);
  const failed = await wait((r) => r.status === 'failed');
  assert.equal(failed.nodes.side.status, 'completed');
  const sideEnd = failed.nodes.side.finishedAt;
  assert.equal(existsSync(path.join(tmpRoot, 'unwanted.txt')), false, 'orphan process must not write after stop');
  assert.equal(new WorkflowEngine().getRun(id)?.nodes.job.stopped, true);
  assert.equal((await act('job', 'resume')).status, 200);
  await wait((r) => r.status === 'completed');
  assert.equal(get().nodes.side.finishedAt, sideEnd);
  assert.match(get().nodes.job.output, /clean retry/);
  assert.match(get().nodes.join.output, /joined/);
  assert.equal((await act('job', 'resume')).status, 409);
});

test('HTTP note changes one model at a call boundary, not the sibling, and downstream runs once', async (t) => {
  const cli = path.join(tmpRoot, 'steer.cjs');
  writeFileSync(cli, [
    "const fs = require('node:fs');",
    "const p = fs.readFileSync(0,'utf8');",
    "fs.appendFileSync('seen.jsonl', JSON.stringify(p)+'\\n');",
    "if (!p.includes('用户运行时方向')) {",
    "  console.log('first working');",
    "  const t=setInterval(()=>{if(fs.existsSync('release')){ clearInterval(t);console.log('first result'); }}, 20);",
    "} else console.log(p);",
  ].join('\n'));
  saveProviders([fakeProvider('task', 'unused', '', { args: [cli] }), fakeProvider('other', 'echo')]);
  const { get, act, wait } = await fixture(t, [
    model('live', 'task'), model('side', 'other'), model('then', 'other', ['live']),
  ]);
  await wait((r) => r.nodes.live.logs.includes('first working'));
  const old = get().nodes.live.controlId;
  assert.equal((await act('live', 'steer', ' ')).status, 400);
  assert.equal((await act('live', 'steer', 'x'.repeat(2001))).status, 400);
  assert.equal((await act('live', 'steer', 'old direction')).status, 200);
  assert.equal((await act('live', 'steer', 'stale direction', old)).status, 409);
  assert.equal((await act('live', 'steer', 'final direction')).status, 200);
  assert.equal(get().nodes.then.status, 'idle');
  writeFileSync(path.join(tmpRoot, 'release'), '');
  const done = await wait((r) => r.status === 'completed');
  const calls = readFileSync(path.join(tmpRoot, 'seen.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0], /direction/);
  assert.match(calls[1], /first result/);
  assert.match(calls[1], /final direction/);
  assert.doesNotMatch(calls[1], /old direction/);
  assert.doesNotMatch(done.nodes.side.output, /direction/);
  assert.equal(done.nodes.live.steeringNote, undefined);
  assert.equal(done.nodes.live.steeringApplied, 'final direction');
  assert.equal(done.events.filter((e) => e.type === 'node_started' && e.nodeId === 'then').length, 1);
  assert.equal(done.events.filter((e) => e.type === 'node_started' && e.nodeId === 'side').length, 1);
  assert.equal((await act('live', 'steer', 'late')).status, 409);
});

test('queued stop and retry respect concurrency; pending direction is sent at first dispatch only', async (t) => {
  saveProviders([fakeProvider('busy', 'slow', '2'), fakeProvider('echo', 'echo')]);
  const { get, act, wait } = await fixture(t, [model('running', 'busy'), model('queued', 'echo')], 1);
  await wait((r) => r.nodes.queued.status === 'queued');
  const first = get().nodes.running.controlId;
  assert.equal((await act('queued', 'stop')).status, 200);
  assert.equal(get().nodes.queued.stopped, true);
  assert.equal((await act('queued', 'steer', 'queue note')).status, 200);
  assert.equal((await act('queued', 'resume')).status, 200);
  await wait((r) => r.nodes.queued.status === 'queued');
  assert.equal(get().nodes.running.controlId, first);
  const done = await wait((r) => r.status === 'completed');
  assert.equal(done.nodes.queued.steeringApplied, 'queue note');
  assert.match(done.nodes.queued.output, /queue note/);
  assert.equal(done.nodes.queued.logs.filter((l) => l.includes('[上下文]')).length, 1);
  assert.equal(done.events.filter((e) => e.type === 'node_started' && e.nodeId === 'running').length, 1);
});

test('POSIX stop still reaches a background job after its shell exits', { skip: process.platform === 'win32' }, async () => {
  writeFileSync(path.join(tmpRoot, 'background.cjs'), [
    "console.log('background started');",
    "setTimeout(() => require('node:fs').writeFileSync('orphan.txt', 'late write'), 700);",
  ].join('\n'));
  const controller = new AbortController();
  const execution = runShellCommand('node background.cjs & exit 0', tmpRoot, {
    signal: controller.signal,
    onLog: (chunk) => { if (chunk.includes('background started')) controller.abort(); },
  });
  await assert.rejects(execution, /终止/);
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert.equal(existsSync(path.join(tmpRoot, 'orphan.txt')), false);
});
