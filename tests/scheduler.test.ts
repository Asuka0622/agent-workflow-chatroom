import { delay, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { RunEvent, WorkflowNodeConfig, WorkflowRun } from '../shared/types.js';
import { engine, WorkflowEngine } from '../server/engine.js';
import { loadWorkflow, saveWorkflow } from '../server/store.js';

/** Save `nodes` as the workflow and start a run. Mock mode speeds delays up 5x (1s → 200ms). */
function start(nodes: WorkflowNodeConfig[], executionMode: 'mock' | 'real' = 'mock', maxParallelModels?: number) {
  saveWorkflow({ ...loadWorkflow(), nodes, edges: [], maxParallelModels });
  const run = engine.createAndStartRun({ title: 't', requirement: 'test', repoPath: tmpRoot, executionMode, startWorkflow: true });
  const get = () => engine.getRun(run.id);
  return { id: run.id, get };
}

const finished = (r: { status: string }) => r.status === 'completed' || r.status === 'failed';

function eventIndex(run: WorkflowRun, nodeId: string, type: RunEvent['type']): number {
  const index = run.events.findIndex(event => event.nodeId === nodeId && event.type === type);
  assert.ok(index !== -1, `${nodeId}: missing ${type}`);
  return index;
}

/** Observe every emitted transition, including short-lived running/queued states. */
function observeModels(t: { after(fn: () => void): void }, runId: string, ids: string[]) {
  let maxRunning = 0;
  let sawQueued = false;
  const topic = `run:${runId}`;
  const onUpdate = (run: WorkflowRun) => {
    const states = ids.map(id => run.nodes[id]?.status);
    maxRunning = Math.max(maxRunning, states.filter(status => status === 'running').length);
    sawQueued ||= states.includes('queued');
  };
  // start() schedules the first transition in a microtask. Subscribe before awaiting it.
  engine.on(topic, onUpdate);
  t.after(() => { engine.off(topic, onUpdate); });
  return () => ({ maxRunning, sawQueued });
}

describe('workflow run snapshots', () => {
  test('approval, rerun and export use the saved graph after opening another template', async () => {
    const { id, get } = start([
      reqNode(),
      node('gate', 'human_gate', ['user_requirement']),
      delay('original_step', ['gate'], 1),
    ]);
    await waitForRun(get, (r) => r.status === 'waiting_approval');
    saveWorkflow({ ...loadWorkflow(), id: 'other-template', nodes: [reqNode(), delay('other_step', ['user_requirement'], 1)] });

    const restarted = new WorkflowEngine();
    restarted.submitApproval(id, { decision: 'approved', nodeId: 'gate' });
    const getReloaded = () => restarted.getRun(id);
    const completed = await waitForRun(getReloaded, finished);
    assert.equal(completed.status, 'completed');
    assert.equal(completed.nodes.original_step.status, 'completed');
    assert.equal(completed.nodes.other_step, undefined);
    assert.match(restarted.exportMarkdown(id), /### original_step/);
    assert.doesNotMatch(restarted.exportMarkdown(id), /### other_step/);

    await restarted.rerunFromNode(id, 'original_step');
    const rerun = await waitForRun(getReloaded, finished);
    assert.equal(rerun.status, 'completed');
    assert.match(rerun.nodes.original_step.logs.join('\n'), /已重置节点/);
  });

  test('chat launch runs the first executable node even without an input node', async () => {
    const workflow = { ...loadWorkflow(), nodes: [delay('first_step', [], 1), delay('second_step', ['first_step'], 1)], edges: [] };
    const room = engine.createAndStartRun({ repoPath: tmpRoot, executionMode: 'mock', startWorkflow: false });
    await engine.sendChatMessage(room.id, { mode: 'workflow', content: 'test', workflow });
    const run = await waitForRun(() => engine.getRun(room.id), finished);
    assert.equal(run.status, 'completed');
    assert.match(run.nodes.first_step.output, /延时/);
    assert.equal(run.nodes.second_step.status, 'completed');
    assert.equal(run.requirement, 'test');
    assert.notEqual(loadWorkflow().nodes[0].id, 'first_step', 'the run does not replace the current template');
  });

  test('direct launch seeds the input node by kind instead of a hard-coded ID', async () => {
    const { get } = start([
      { ...reqNode(), id: 'imported_input' },
      delay('after_input', ['imported_input'], 1),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.equal(run.nodes.imported_input.output, 'test');
    assert.equal(run.nodes.user_requirement, undefined);
  });

  test('a saved graph with cyclic dependencies reaches a failed state with an explanation', async () => {
    const { get } = start([reqNode(), delay('cycle_a', ['cycle_b'], 1), delay('cycle_b', ['cycle_a'], 1)]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'failed');
    assert.match(run.events.at(-1)?.message || '', /依赖关系.*cycle_a.*cycle_b/);
  });

  test('restarting a running room replaces the graph after its old steps have stopped', async () => {
    const { id, get } = start([reqNode(), delay('old_step', ['user_requirement'], 10)]);
    await waitForRun(get, (r) => r.nodes.old_step.status === 'running');
    const workflow = { ...loadWorkflow(), nodes: [reqNode(), delay('new_step', ['user_requirement'], 1)] };
    await engine.sendChatMessage(id, { mode: 'workflow', content: 'new request', workflow });
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.equal(run.nodes.old_step, undefined);
    assert.equal(run.nodes.new_step.status, 'completed');
  });
});

describe('event-driven scheduler', () => {
  test('a fast branch moves on without waiting for a slow sibling; joins wait for both', async () => {
    const { get } = start([
      reqNode(),
      delay('slow', ['user_requirement'], 4), // 800ms in mock mode
      delay('fast', ['user_requirement'], 1), // 200ms
      delay('fast2', ['fast'], 1),
      delay('join', ['slow', 'fast2'], 1),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.ok(eventIndex(run, 'fast2', 'node_started') < eventIndex(run, 'slow', 'node_completed'), 'fast2 started before slow finished');
    assert.ok(eventIndex(run, 'join', 'node_started') > eventIndex(run, 'slow', 'node_completed'), 'join waited for slow');
    assert.ok(eventIndex(run, 'join', 'node_started') > eventIndex(run, 'fast2', 'node_completed'), 'join waited for fast2');
  });

  test('an approval gate holds back only its own branch', async () => {
    const { id, get } = start([
      reqNode(),
      delay('slow', ['user_requirement'], 4),
      delay('after_slow', ['slow'], 1),
      delay('fast', ['user_requirement'], 1),
      node('gate', 'human_gate', ['fast']),
      delay('after_gate', ['gate'], 1),
      delay('join', ['after_slow', 'after_gate'], 1),
    ]);
    // gate waits while the slow branch keeps going, all the way to after_slow
    let run = await waitForRun(get, (r) => r.nodes.after_slow.status === 'completed');
    assert.equal(run.nodes.gate.status, 'waiting_approval');
    assert.ok(eventIndex(run, 'gate', 'node_waiting') < eventIndex(run, 'slow', 'node_completed'), 'gate was waiting while slow ran');
    run = await waitForRun(get, (r) => r.status === 'waiting_approval');
    assert.equal(run.nodes.join.status, 'idle');

    engine.submitApproval(id, { decision: 'approved' });
    run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.equal(run.nodes.gate.decision, 'approved');
  });

  test('approving while another branch still runs starts the gate’s downstream right away', async () => {
    const { id, get } = start([
      reqNode(),
      delay('slow', ['user_requirement'], 5), // 1000ms
      node('gate', 'human_gate', ['user_requirement']),
      delay('after_gate', ['gate'], 1),
      delay('join', ['slow', 'after_gate'], 1),
    ]);
    await waitForRun(get, (r) => r.nodes.gate.status === 'waiting_approval');
    assert.equal(get()!.nodes.slow.status, 'running');
    engine.submitApproval(id, { decision: 'approved' });
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.ok(eventIndex(run, 'after_gate', 'node_started') < eventIndex(run, 'slow', 'node_completed'), 'after_gate did not wait for slow');
  });

  test('a failed node stops new starts; running nodes finish; the run fails', async () => {
    const { get } = start(
      [
        reqNode(),
        delay('slow', ['user_requirement'], 2),
        node('bad', 'shell', ['user_requirement'], { providerId: 'shell', shellCommand: 'exit 3' }),
        delay('after_slow', ['slow'], 1),
      ],
      'real',
    );
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'failed');
    assert.equal(run.nodes.bad.status, 'failed');
    assert.equal(run.nodes.slow.status, 'completed', 'the running sibling was allowed to finish');
    assert.equal(run.nodes.after_slow.status, 'idle', 'nothing new started after the failure');
  });

  test('rejecting a gate redoes only its ancestors, not a parallel branch', async () => {
    const { id, get } = start([
      reqNode(),
      delay('draft', ['user_requirement'], 1),
      node('gate', 'human_gate', ['draft']),
      delay('side', ['user_requirement'], 1),
      delay('side2', ['side'], 1),
    ]);
    let run = await waitForRun(get, (r) => r.status === 'waiting_approval');
    const sideDoneAt = run.nodes.side2.finishedAt;
    const draftDoneAt = run.nodes.draft.finishedAt;

    engine.submitApproval(id, { decision: 'rejected', feedback: '再改一版' });
    run = await waitForRun(get, (r) => r.status === 'waiting_approval' && r.nodes.draft.finishedAt !== draftDoneAt);
    assert.notEqual(run.nodes.draft.finishedAt, draftDoneAt, 'draft was redone');
    assert.equal(run.nodes.side2.finishedAt, sideDoneAt, 'the side branch was left alone');
    assert.equal(run.nodes.draft.humanFeedback, '再改一版');

    engine.submitApproval(id, { decision: 'approved' });
    run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
  });

  test('disabled nodes are skipped and their downstream still runs', async () => {
    const { get } = start([
      reqNode(),
      { ...delay('off', ['user_requirement'], 1), enabled: false },
      delay('after_off', ['off'], 1),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    assert.equal(run.nodes.off.status, 'skipped');
    assert.equal(run.nodes.after_off.status, 'completed');
  });
});

describe('parallel-model cap and targeted approvals', () => {
  test('no more model nodes run at once than the cap; the rest wait as queued', async t => {
    const models = ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) =>
      node(id, 'llm', ['user_requirement'], { providerId: 'claude', promptTemplate: '{{requirement}}' }),
    );
    const { id, get } = start([reqNode(), ...models, delay('join', models.map((m) => m.id), 1)], 'mock', 2);
    const observed = observeModels(t, id, models.map(model => model.id));
    const run = await waitForRun(get, finished, 30_000);
    const { maxRunning, sawQueued } = observed();
    assert.equal(run.status, 'completed');
    assert.equal(maxRunning, 2, `at most 2 at once (saw ${maxRunning})`);
    assert.ok(sawQueued, 'extra nodes showed as queued');
    assert.ok(run.nodes.m5.logs.some((l) => l.includes('排队中')));
  });

  test('non-model nodes are not held back by the cap', async () => {
    const { get } = start(
      [
        reqNode(),
        node('m1', 'llm', ['user_requirement'], { providerId: 'claude' }),
        delay('d1', ['user_requirement'], 1),
        delay('d2', ['user_requirement'], 1),
      ],
      'mock',
      1,
    );
    const run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
    // Fast mock nodes can finish between samples. Assert the actual dispatch order instead.
    const modelStart = run.events.findIndex(e => e.type === 'node_started' && e.nodeId === 'm1');
    const modelDone = run.events.findIndex(e => e.type === 'node_completed' && e.nodeId === 'm1');
    assert.ok(modelStart >= 0 && modelStart < modelDone);
    for (const id of ['d1', 'd2']) {
      const started = run.events.findIndex(e => e.type === 'node_started' && e.nodeId === id);
      const ended = run.events.findIndex(e => e.type === 'node_completed' && e.nodeId === id);
      assert.ok(started >= 0 && started < ended && modelStart < ended && started < modelDone, `${id} started before the model slot was freed`);
    }
  });

  test('with two gates waiting, approving one by id moves only its branch', async () => {
    const { id, get } = start([
      reqNode(),
      delay('a', ['user_requirement'], 1),
      delay('b', ['user_requirement'], 1),
      node('g1', 'human_gate', ['a']),
      node('g2', 'human_gate', ['b']),
      delay('after_g1', ['g1'], 1),
      delay('after_g2', ['g2'], 1),
    ]);
    await waitForRun(get, (r) => r.status === 'waiting_approval');
    engine.submitApproval(id, { decision: 'approved', nodeId: 'g2' });
    let run = await waitForRun(get, (r) => r.nodes.after_g2.status === 'completed');
    assert.equal(run.nodes.g1.status, 'waiting_approval', 'g1 is still waiting');
    assert.equal(run.nodes.after_g1.status, 'idle');
    assert.throws(() => engine.submitApproval(id, { decision: 'approved', nodeId: 'g2' }), /不在等待中/);

    engine.submitApproval(id, { decision: 'approved', nodeId: 'g1' });
    run = await waitForRun(get, finished);
    assert.equal(run.status, 'completed');
  });
});

describe('no parallel-model cap by default', () => {
  test('without a setting, all ready model nodes start together', async t => {
    const models = ['n1', 'n2', 'n3', 'n4', 'n5'].map((id) =>
      node(id, 'llm', ['user_requirement'], { providerId: 'claude', promptTemplate: '{{requirement}}' }),
    );
    const { id, get } = start([reqNode(), ...models]);
    const observed = observeModels(t, id, models.map(model => model.id));
    const run = await waitForRun(get, finished, 30_000);
    const { maxRunning, sawQueued } = observed();
    assert.equal(run.status, 'completed');
    assert.equal(maxRunning, 5, `all five ran at once (saw ${maxRunning})`);
    assert.ok(!sawQueued, 'nothing waited in a queue');
  });
});
