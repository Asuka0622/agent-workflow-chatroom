import './helpers.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import { DEFAULT_WORKBENCH } from '../shared/defaultWorkbench.js';
import type { WorkbenchConfig, WorkbenchPlugin, WorkbenchSkill, WorkbenchSnapshot } from '../shared/types.js';
import { createApp } from '../server/index.js';
import { saveWorkbench } from '../server/store.js';
import { WorkbenchScheduler } from '../server/workbench.js';

let server: Server;
let url: string;

before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/workbench`;
});

after(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => saveWorkbench(structuredClone(DEFAULT_WORKBENCH)));

async function readWorkbench(): Promise<WorkbenchSnapshot> {
  const response = await fetch(url);
  assert.equal(response.status, 200);
  return await response.json() as WorkbenchSnapshot;
}

function writeWorkbench(workbench: WorkbenchConfig, revision?: string) {
  return fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workbench, revision }),
  });
}

function skill(id: string): WorkbenchSkill {
  return { id, name: id, description: '', prompt: 'test', enabled: true, autoInject: false, updatedAt: '' };
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

test('two clients cannot overwrite workbench changes with an old or missing revision', async () => {
  const clientA = await readWorkbench();
  const clientB = await readWorkbench();
  assert.equal(clientA.revision, clientB.revision);

  const newSkill = skill('skill_a');
  const newPlugin: WorkbenchPlugin = { id: 'plugin_b', name: 'B', kind: 'mcp_http', description: '', enabled: true, updatedAt: '' };
  const editA = { ...clientA.workbench, skills: [newSkill, ...clientA.workbench.skills] };
  const editB = { ...clientB.workbench, plugins: [newPlugin, ...clientB.workbench.plugins] };
  const first = await writeWorkbench(editA, clientA.revision);
  assert.equal(first.status, 200);

  const rejected = await writeWorkbench(editB, clientB.revision);
  assert.equal(rejected.status, 409);
  const latest = await rejected.json() as WorkbenchSnapshot;
  assert.notEqual(latest.revision, clientB.revision);
  assert.equal(latest.workbench.skills[0]?.id, newSkill.id);
  assert.equal((await writeWorkbench(editB)).status, 428);

  const retry = await writeWorkbench({ ...latest.workbench, plugins: [newPlugin, ...latest.workbench.plugins] }, latest.revision);
  assert.equal(retry.status, 200);
  const current = await readWorkbench();
  assert.equal(current.workbench.skills[0]?.id, newSkill.id);
  assert.equal(current.workbench.plugins[0]?.id, newPlugin.id);
});

test('a slow plugin test preserves saved changes and does not restore a removed plugin', { timeout: 10_000 }, async (t) => {
  const received = gate();
  const finish = gate();
  const webhook = createServer((request, response) => {
    request.resume();
    received.release();
    void finish.wait.then(() => response.end('ok'));
  }).listen(0, '127.0.0.1');
  await once(webhook, 'listening');
  t.after(() => new Promise<void>((resolve) => webhook.close(() => resolve())));

  const initial = await readWorkbench();
  const plugin: WorkbenchPlugin = {
    id: 'slow_webhook', name: 'Test webhook', kind: 'webhook', description: '', enabled: true, updatedAt: '',
    url: `http://127.0.0.1:${(webhook.address() as AddressInfo).port}/webhook`,
  };
  assert.equal((await writeWorkbench({ ...initial.workbench, plugins: [...initial.workbench.plugins, plugin] }, initial.revision)).status, 200);
  const testing = fetch(`${url}/plugins/${plugin.id}/test`, { method: 'POST' });
  try {
    await received.wait;
    const latest = await readWorkbench();
    const next = {
      ...latest.workbench,
      plugins: latest.workbench.plugins.filter((item) => item.id !== plugin.id),
      skills: [skill('saved_during_test'), ...latest.workbench.skills],
    };
    assert.equal((await writeWorkbench(next, latest.revision)).status, 200);
  } finally {
    finish.release();
  }

  const response = await testing;
  assert.equal(response.status, 200);
  assert.equal((await response.json() as { result: { ok: boolean } }).result.ok, true);
  const current = await readWorkbench();
  assert.equal(current.workbench.skills[0]?.id, 'saved_during_test');
  assert.ok(!current.workbench.plugins.some((item) => item.id === plugin.id));
});

test('scheduled completion preserves new extensions and the latest enabled setting', { timeout: 10_000 }, async (t) => {
  const started = gate();
  const finish = gate();
  const scheduler = new WorkbenchScheduler();
  scheduler.start(async () => {
    started.release();
    await finish.wait;
  });
  t.after(() => scheduler.stop());

  const initial = await readWorkbench();
  const schedule = { ...initial.workbench.schedules[0], enabled: true };
  assert.ok(schedule.id);
  assert.equal((await writeWorkbench({ ...initial.workbench, schedules: [schedule] }, initial.revision)).status, 200);
  const running = scheduler.runNow(schedule.id, 'qa-room');
  try {
    await started.wait;
    const latest = await readWorkbench();
    const next = {
      ...latest.workbench,
      skills: [skill('saved_during_schedule'), ...latest.workbench.skills],
      schedules: [{ ...latest.workbench.schedules[0], enabled: false }],
    };
    assert.equal((await writeWorkbench(next, latest.revision)).status, 200);
  } finally {
    finish.release();
  }

  assert.equal((await running).ok, true);
  const current = await readWorkbench();
  assert.equal(current.workbench.skills[0]?.id, 'saved_during_schedule');
  assert.equal(current.workbench.schedules[0]?.enabled, false);
  assert.equal(current.workbench.schedules[0]?.lastStatus, 'ok');
});
