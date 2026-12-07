import { node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { WorkflowDefinition, WorkflowRun } from '../shared/types.js';
import { readAgentProgressReport } from '../shared/workflowActivity.js';
import { agentHub } from '../server/agentHub.js';
import { WorkflowEngine } from '../server/engine.js';

process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'progress-bridge');

test('quantified progress requires a task ID and valid paired counts', () => {
  assert.equal(readAgentProgressReport({ message: 'Working' }).message, 'Working');
  assert.deepEqual(readAgentProgressReport({ taskId: 'task', completed: 0, total: 5 }).count, {
    completed: 0, total: 5,
  });
  assert.throws(() => readAgentProgressReport({ completed: 1, total: 5 }));
  assert.throws(() => readAgentProgressReport({ taskId: 'task', completed: 1 }));
  assert.throws(() => readAgentProgressReport({ taskId: 'task', completed: 6, total: 5 }));
  assert.throws(() => readAgentProgressReport({ taskId: 'task', completed: 0.5, total: 5 }));
});

test('member milestones update a running node and cannot spill into the next task', async () => {
  const member = agentHub.join({ id: 'progress-member', name: 'Progress member' }).agent;
  const executor = new WorkflowEngine();
  const room = executor.createAndStartRun({ repoPath: tmpRoot, startWorkflow: false, executionMode: 'real' });
  const workflow: WorkflowDefinition = {
    id: 'progress-flow',
    name: 'Progress flow',
    description: '',
    nodes: [
      reqNode(),
      node('work', 'llm', ['user_requirement'], { providerId: member.id }),
      node('next', 'llm', ['work'], { providerId: member.id }),
    ],
    edges: [
      { id: 'input-work', source: 'user_requirement', target: 'work' },
      { id: 'work-next', source: 'work', target: 'next' },
    ],
  };
  const getRun = () => executor.getRun(room.id);
  let seenLiveCount = false;
  let bridgeUpdates = 0;
  executor.on(`run:${room.id}`, (run: WorkflowRun) => {
    const state = run.nodes.work;
    if (state?.status === 'running' && state.activity?.count?.completed === 2) seenLiveCount = true;
    if (state?.logs?.at(-1)?.includes('Bridge checkpoint') && state.activity?.count?.completed === 3) bridgeUpdates += 1;
  });

  try {
    await executor.sendChatMessage(room.id, { mode: 'workflow', content: 'Inspect five files', workflow });
    await waitForRun(getRun, (run) => run.nodes.work?.activity?.waitingForMember === true);
    const { task } = await agentHub.waitForTask(member.id, 8);
    assert.ok(task?.progressFilePath);
    assert.equal(task.stageId, 'work');
    assert.equal(getRun()?.nodes.work.activity?.waitingForMember, false);

    const report = readAgentProgressReport({ taskId: task.taskId, message: 'Checked two files', completed: 2, total: 5 });
    assert.ok(agentHub.reportProgress(member.id, report));
    assert.equal(seenLiveCount, true);
    assert.equal(getRun()?.nodes.work.status, 'running');
    assert.deepEqual(getRun()?.nodes.work.activity?.count, { completed: 2, total: 5 });
    assert.match(getRun()?.nodes.work.logs.at(-1) ?? '', /Checked two files/);

    assert.ok(agentHub.reportProgress(member.id, 'Preparing notes'));
    assert.match(getRun()?.nodes.work.logs.at(-1) ?? '', /Preparing notes/);
    assert.deepEqual(getRun()?.nodes.work.activity?.count, { completed: 2, total: 5 });

    fs.writeFileSync(task.progressFilePath, JSON.stringify({ message: 'Bridge checkpoint', completed: 3, total: 5 }), 'utf8');
    const bridge = await waitForRun(getRun, (run) => run.nodes.work.activity?.count?.completed === 3);
    assert.equal(bridgeUpdates, 1);
    assert.equal(bridge.nodes.work.status, 'running');
    assert.match(bridge.nodes.work.logs.at(-1) ?? '', /Bridge checkpoint/);

    assert.ok(agentHub.submitReply(member.id, { taskId: task.taskId, content: 'Work done' }));
    assert.equal(fs.existsSync(task.progressFilePath), false);
    const next = await waitForRun(getRun, (run) => run.nodes.next?.activity?.waitingForMember === true);
    assert.equal(next.nodes.work.status, 'completed');
    assert.equal(agentHub.reportProgress(member.id, report), false);
    assert.equal(next.nodes.next.activity?.count, undefined);
    assert.equal(next.nodes.next.activity?.waitingForMember, true);

    const waiting = await agentHub.waitForTask(member.id, 8);
    assert.equal(waiting.task?.stageId, 'next');
    assert.ok(agentHub.submitReply(member.id, { taskId: waiting.task?.taskId, content: 'Next done' }));
    await waitForRun(getRun, (run) => run.status === 'completed');
  } finally {
    executor.abortRun(room.id);
    agentHub.leave(member.id);
  }
});
