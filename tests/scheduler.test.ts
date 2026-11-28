import { delay, node, reqNode, statusClock, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { WorkflowNodeConfig } from '../shared/types.js';
import { engine } from '../server/engine.js';
import { loadWorkflow, saveWorkflow } from '../server/store.js';

/** Save `nodes` as the workflow and start a run. Mock mode speeds delays up 5x (1s → 200ms). */
function start(nodes: WorkflowNodeConfig[], executionMode: 'mock' | 'real' = 'mock') {
  saveWorkflow({ ...loadWorkflow(), nodes, edges: [] });
  const run = engine.createAndStartRun({ title: 't', requirement: 'test', repoPath: tmpRoot, executionMode, startWorkflow: true });
  const get = () => engine.getRun(run.id);
  return { id: run.id, get, clock: statusClock(get) };
}

const finished = (r: { status: string }) => r.status === 'completed' || r.status === 'failed';

describe('event-driven scheduler', () => {
  test('a fast branch moves on without waiting for a slow sibling; joins wait for both', async () => {
    const { get, clock } = start([
      reqNode(),
      delay('slow', ['user_requirement'], 4), // 800ms in mock mode
      delay('fast', ['user_requirement'], 1), // 200ms
      delay('fast2', ['fast'], 1),
      delay('join', ['slow', 'fast2'], 1),
    ]);
    const run = await waitForRun(get, finished);
    clock.stop();
    assert.equal(run.status, 'completed');
    assert.ok(clock.at('fast2', 'running')! < clock.at('slow', 'completed')!, 'fast2 started before slow finished');
    assert.ok(clock.at('join', 'running')! >= clock.at('slow', 'completed')!, 'join waited for slow');
    assert.ok(clock.at('join', 'running')! >= clock.at('fast2', 'completed')!, 'join waited for fast2');
  });

  test('an approval gate holds back only its own branch', async () => {
    const { id, get, clock } = start([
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
    assert.ok(clock.at('gate', 'waiting_approval')! < clock.at('slow', 'completed')!, 'gate was waiting while slow ran');
    run = await waitForRun(get, (r) => r.status === 'waiting_approval');
    assert.equal(run.nodes.join.status, 'idle');

    engine.submitApproval(id, { decision: 'approved' });
    run = await waitForRun(get, finished);
    clock.stop();
    assert.equal(run.status, 'completed');
    assert.equal(run.nodes.gate.decision, 'approved');
  });

  test('approving while another branch still runs starts the gate’s downstream right away', async () => {
    const { id, get, clock } = start([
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
    clock.stop();
    assert.equal(run.status, 'completed');
    assert.ok(clock.at('after_gate', 'running')! < clock.at('slow', 'completed')!, 'after_gate did not wait for slow');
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
