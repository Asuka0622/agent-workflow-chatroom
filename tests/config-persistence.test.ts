import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AgentHub } from '../server/agentHub.js';
import { startServer } from '../server/index.js';
import { WorkbenchScheduler } from '../server/workbench.js';
import { DEFAULT_WORKBENCH } from '../shared/defaultWorkbench.js';
import { DEFAULT_WORKFLOW } from '../shared/defaultWorkflow.js';
import {
  loadWorkflow, loadWorkflowTemplates, loadSavedAgents, loadWorkbench, loadMemberUsage,
  saveWorkflow, saveWorkflowTemplates, saveAgentsList, saveWorkbench, saveMemberUsage,
  recordMemberUsage, updateMemberQuota, resetMemberUsage, resetWorkflow,
} from '../server/store.js';

beforeEach(() => {
  process.env.AGENT_WORKFLOW_DATA_DIR = fs.mkdtempSync(path.join(tmpRoot, 'cfg-'));
});
const file = (name: string) => path.join(process.env.AGENT_WORKFLOW_DATA_DIR!, name + '.json');
const usage = { inputTokens: 1, outputTokens: 2, totalTokens: 3, estimated: false };

test('missing config is initialized; valid empty lists and missing legacy workbench sections are supported', () => {
  assert.equal(loadWorkflow().id, DEFAULT_WORKFLOW.id);
  assert.ok(loadWorkflowTemplates().length > 0);
  assert.deepEqual(loadSavedAgents(), []);
  assert.deepEqual(Object.keys(loadMemberUsage()), []);
  fs.writeFileSync(file('workbench'), JSON.stringify({ plugins: [], preserved: 7 }));
  const wb = loadWorkbench();
  assert.deepEqual(wb.plugins, []);
  assert.deepEqual(wb.skills, DEFAULT_WORKBENCH.skills);
  assert.equal((wb as unknown as { preserved: number }).preserved, 7);
});

for (const [name, read, save, invalid] of [
  ['workflow', loadWorkflow, () => saveWorkflow(DEFAULT_WORKFLOW), '{"nodes":[]}'],
  ['workflow-templates', loadWorkflowTemplates, () => saveWorkflowTemplates([]), '[{"id":"x","workflow":null}]'],
  ['workbench', loadWorkbench, () => saveWorkbench(DEFAULT_WORKBENCH), '{"skills":"not a list"}'],
  ['agents', loadSavedAgents, () => saveAgentsList([]), '[null]'],
  ['usage', loadMemberUsage, () => saveMemberUsage({}), '{"x":{"calls":"bad"}}'],
] as const) {
  test(name + ': invalid syntax or shape blocks reads and writes without replacing the original', () => {
    for (const raw of ['{"privateKey":"keep-me-private",', invalid]) {
      fs.writeFileSync(file(name), raw);
      for (const operation of [read, save]) assert.throws(operation, (e: Error & { status?: number }) =>
        e.status === 409 && e.message.includes(name + '.json') && !e.message.includes('keep-me-private'));
      assert.equal(fs.readFileSync(file(name), 'utf8'), raw);
    }
  });
}

test('quota mutations never rebuild over damaged accounting; an explicit valid restore resumes operation', () => {
  updateMemberQuota('member', { creditRemaining: 8, creditPerCall: 1 });
  recordMemberUsage('member', usage);
  const backup = fs.readFileSync(file('usage'), 'utf8');
  fs.writeFileSync(file('usage'), '{');
  for (const mutate of [() => recordMemberUsage('member', usage), () => resetMemberUsage('member'),
    () => updateMemberQuota('member', { creditRemaining: 999 })]) assert.throws(mutate, /usage.json/);
  assert.equal(fs.readFileSync(file('usage'), 'utf8'), '{');
  fs.writeFileSync(file('usage'), backup);
  assert.equal(recordMemberUsage('member', usage).quota?.creditRemaining, 6);
  assert.equal(loadMemberUsage().member.calls, 2);
});

test('malformed existing quota values are not silently treated as an unlimited budget', () => {
  updateMemberQuota('member', { creditRemaining: 0 });
  const path = file('usage');
  const raw = fs.readFileSync(path, 'utf8').replace('"creditRemaining": 0', '"creditRemaining": "?"');
  fs.writeFileSync(path, raw);
  assert.throws(() => recordMemberUsage('member', usage), /usage.json/);
  assert.equal(fs.readFileSync(path, 'utf8'), raw);
});

test('failed flush or replace keeps the acknowledged document and removes transient files', (t) => {
  saveWorkflow({ ...DEFAULT_WORKFLOW, name: 'original' });
  const old = fs.readFileSync(file('workflow'), 'utf8');
  for (const method of ['fsyncSync', 'renameSync'] as const) {
    const fail = t.mock.method(fs, method, () => { throw new Error('injected failure'); });
    try { assert.throws(() => saveWorkflow({ ...DEFAULT_WORKFLOW, name: 'new' }), /injected failure/); }
    finally { fail.mock.restore(); }
    assert.equal(fs.readFileSync(file('workflow'), 'utf8'), old);
    assert.deepEqual(fs.readdirSync(process.env.AGENT_WORKFLOW_DATA_DIR!).sort(), ['runs', 'workflow.json']);
  }
});

function inChild(source: string) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', source], {
    cwd: path.resolve(__dirname, '..'), timeout: 12_000, encoding: 'utf8',
  });
}

test('a process that exits before rename cannot replace the last workflow; next save reclaims its private temp', () => {
  saveWorkflow({ ...DEFAULT_WORKFLOW, name: 'prior' });
  const child = inChild(`
    const fs=require('node:fs'), store=require('./server/store.ts');
    fs.renameSync = () => process.exit(73);
    store.saveWorkflow({...store.loadWorkflow(), name:'unacknowledged'});
  `);
  assert.equal(child.status, 73, child.stderr);
  assert.equal(loadWorkflow().name, 'prior');
  assert.ok(fs.readdirSync(path.dirname(file('workflow'))).some(x => x.endsWith('.tmp')));
  saveWorkflow({ ...loadWorkflow(), name: 'recovered' });
  assert.equal(loadWorkflow().name, 'recovered');
  assert.deepEqual(fs.readdirSync(path.dirname(file('workflow'))).sort(), ['runs', 'workflow.json']);
});

test('overlapping processes cannot both acknowledge edits from the same ledger state', (t) => {
  recordMemberUsage('member', usage);
  const replace = fs.renameSync;
  const probe = t.mock.method(fs, 'renameSync', (source: fs.PathLike, target: fs.PathLike) => {
    const contender = inChild(`
      const store=require('./server/store.ts');
      try { store.recordMemberUsage('member', ${JSON.stringify(usage)}); process.exitCode=2; }
      catch (e) { if (e.status!==409) throw e; }
    `);
    assert.equal(contender.status, 0, contender.stderr);
    replace(source, target);
  });
  try { recordMemberUsage('member', usage); } finally { probe.mock.restore(); }
  const retry = inChild(`require('./server/store.ts').recordMemberUsage('member', ${JSON.stringify(usage)});`);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(loadMemberUsage().member.calls, 3);
  assert.equal(loadMemberUsage().member.totalTokens, 9);
});

test('a failed first hydration does not permanently replace registered agents with an empty cache', () => {
  const hub = new AgentHub();
  fs.writeFileSync(file('agents'), 'broken');
  assert.throws(() => hub.listAgents(), /agents.json/);
  assert.throws(() => hub.listAgents(), /agents.json/);
  fs.writeFileSync(file('agents'), JSON.stringify([{ id:'saved', name:'Saved', online:false }]));
  assert.ok(hub.listAgents().some(a => a.id === 'saved'));
});

test('an active agent wait or dispatch rejects on persistence failure instead of crashing its abort handler', async () => {
  for (const mode of ['wait', 'dispatch'] as const) {
    const hub = new AgentHub();
    fs.writeFileSync(file('agents'), '[]');
    const { agent } = hub.join({ name: 'offline-fixture' });
    const cancel = new AbortController();
    const pending = mode === 'wait' ? hub.waitForTask(agent.id, 30, cancel.signal)
      : hub.dispatchTask(agent.id, { roomId: 'r', kind: 'chat', repoPath: tmpRoot, prompt: 'fixture' }, { signal: cancel.signal });
    fs.writeFileSync(file('agents'), 'invalid');
    cancel.abort();
    await assert.rejects(pending, /agents.json/);
    assert.equal(fs.readFileSync(file('agents'), 'utf8'), 'invalid');
  }
});

test('timer pauses on an invalid workbench, deduplicates warnings, and recovers on the next interval', async (t) => {
  const scheduler = new WorkbenchScheduler();
  t.mock.timers.enable({ apis:['setInterval'] });
  const warn = t.mock.method(console, 'warn', () => {});
  const settle = async () => { await new Promise<void>(r => setImmediate(r)); };
  try {
    fs.writeFileSync(file('workbench'), 'invalid');
    scheduler.start(async () => { throw new Error('unexpected task'); });
    t.mock.timers.tick(30_000); await settle();
    t.mock.timers.tick(30_000); await settle();
    assert.equal(warn.mock.callCount(), 1);
    assert.equal(fs.readFileSync(file('workbench'), 'utf8'), 'invalid');
    fs.writeFileSync(file('workbench'), '{"schedules":[]}');
    t.mock.timers.tick(30_000); await settle();
    fs.writeFileSync(file('workbench'), 'invalid again');
    t.mock.timers.tick(30_000); await settle();
    assert.equal(warn.mock.callCount(), 2);
  } finally { scheduler.stop(); }
});

test('actual HTTP requests report recoverable config errors without touching the damaged bytes', async (t) => {
  const server = await startServer({ port: 0, dataDir: process.env.AGENT_WORKFLOW_DATA_DIR });
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.port;
  const secret = '{"privatePrompt":"not public",';
  for (const [name, route] of [['workflow','/api/workflow'], ['workbench','/api/workbench'],
    ['workflow-templates','/api/workflow-templates'], ['usage','/api/usage']] as const) {
    fs.writeFileSync(file(name), secret);
    const response = await fetch(url + route);
    assert.equal(response.status, 409, route);
    const body = await response.text();
    assert.ok(body.includes(name + '.json'));
    assert.ok(!body.includes('not public'));
    assert.equal(fs.readFileSync(file(name), 'utf8'), secret);
  }
  assert.throws(resetWorkflow, /workflow.json/);
  fs.writeFileSync(file('workflow'), JSON.stringify(DEFAULT_WORKFLOW));
  assert.equal((await fetch(url + '/api/workflow')).status, 200);
});
