import { tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { agentHub } from '../server/agentHub.js';
import { WorkflowEngine } from '../server/engine.js';

process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'bridge');

test('two chat turns for three members keep their prompts and replies tied to the correct task', async () => {
  const engine = new WorkflowEngine();
  const ids = ['turn-one-member', 'turn-two-member', 'turn-three-member'];
  for (const id of ids) agentHub.join({ id, name: id });
  const room = engine.createAndStartRun({ repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
  const send = (content: string) => engine.sendChatMessage(room.id, { mode: 'chat', content, targetProviderIds: ids });
  const first = 'Prompt for the first turn';
  const second = 'Independent prompt for the second turn';
  try {
    const firstWaits = ids.map((id) => agentHub.waitForTask(id, 5));
    await Promise.all([send(first), send(second)]);
    const firstTasks = await Promise.all(firstWaits);
    await waitForRun(() => engine.getRun(room.id), (run) =>
      run.messages.filter((msg) => msg.role === 'assistant' && msg.status === 'streaming').length === 6,
    );
    for (const [index, result] of firstTasks.entries()) {
      assert.ok(result.task);
      assert.ok(result.task.prompt.includes(first));
      assert.ok(!result.task.recentHistory?.includes(second), 'a later message must stay out of the first turn');
      assert.equal(agentHub.pullPendingTask(ids[index]), null, 'already claimed, with another task still queued');
    }

    const nextWaits = ids.map((id) => agentHub.waitForTask(id, 5));
    // One member can finish both turns while the others are still on their first task.
    for (const [index, id] of ids.entries()) {
      assert.ok(agentHub.submitReply(id, { taskId: firstTasks[index].task!.taskId, content: `First ${id}` }));
      const { task } = await nextWaits[index];
      assert.ok(task);
      assert.ok(task.prompt.includes(second));
      assert.notEqual(task.taskId, firstTasks[index].task!.taskId);
      assert.ok(agentHub.submitReply(id, { taskId: task.taskId, content: `Second ${id}` }));
    }

    const complete = await waitForRun(() => engine.getRun(room.id), (run) => run.status === 'idle');
    assert.equal(complete.messages.filter((msg) => msg.role === 'assistant' && msg.status === 'done').length, 6);
    const persisted = new WorkflowEngine().getRun(room.id)!;
    const turns = persisted.events.filter((event) => event.type === 'chat_sent');
    assert.equal(turns.length, 2);
    for (const turn of turns) {
      assert.ok(turn.turnId);
      for (const id of ids) {
        const events = persisted.events.filter((event) => event.turnId === turn.turnId && event.memberId === id);
        assert.deepEqual(events.map((event) => event.type), [
          'chat_started', 'chat_dispatched', 'chat_claimed', 'chat_completed',
        ]);
        assert.ok(events[1].taskId);
        assert.equal(events[2].taskId, events[1].taskId);
        assert.equal(events[3].taskId, events[1].taskId);
      }
    }
    assert.ok(!JSON.stringify(persisted.events).includes(first), 'diagnostic events omit prompts');
  } finally {
    engine.abortRun(room.id);
    for (const id of ids) {
      agentHub.stopStandby(id);
      agentHub.leave(id);
    }
  }
});

test('overlapping standby requests each receive a different task when it becomes available', async () => {
  const id = agentHub.join({ id: 'overlapping-waits' }).agent.id;
  const dispatch = (prompt: string) => agentHub.dispatchTask(id, { roomId: 'room', kind: 'chat', repoPath: tmpRoot, prompt });
  try {
    const waitA = agentHub.waitForTask(id, 5);
    const waitB = agentHub.waitForTask(id, 5);
    const replyA = dispatch('A');
    const replyB = dispatch('B');
    const replies = Promise.allSettled([replyA, replyB]);
    const a = (await waitA).task;
    assert.equal(a?.prompt, 'A');
    assert.ok(agentHub.submitReply(id, { taskId: a.taskId, content: 'Reply A' }));
    const b = (await waitB).task;
    assert.equal(b?.prompt, 'B');
    assert.ok(agentHub.submitReply(id, { taskId: b.taskId, content: 'Reply B' }));
    assert.deepEqual(await replies, [
      { status: 'fulfilled', value: 'Reply A' },
      { status: 'fulfilled', value: 'Reply B' },
    ]);
  } finally {
    agentHub.stopStandby(id);
    agentHub.leave(id);
  }
});

test('a failed dispatch and a canceled reply leave separate diagnostic events', async () => {
  const engine = new WorkflowEngine();
  const ids = ['failed-task-log', 'canceled-task-log'];
  for (const id of ids) agentHub.join({ id, name: id });
  const room = engine.createAndStartRun({ repoPath: tmpRoot, executionMode: 'real', startWorkflow: false });
  try {
    const waits = ids.map((id) => agentHub.waitForTask(id, 5));
    await engine.sendChatMessage(room.id, { mode: 'chat', content: 'Fixture request', targetProviderIds: ids });
    await Promise.all(waits);

    assert.ok(agentHub.leave(ids[0]));
    const cancel = room.messages.find((message) => message.senderId === ids[1] && message.status === 'streaming');
    assert.ok(cancel);
    engine.cancelMessage(room.id, cancel.id);

    const run = await waitForRun(() => engine.getRun(room.id), (snapshot) =>
      snapshot.events.some((event) => event.type === 'chat_failed') &&
      snapshot.events.some((event) => event.type === 'chat_canceled'),
    );
    const failed = run.events.find((event) => event.type === 'chat_failed');
    const canceled = run.events.find((event) => event.type === 'chat_canceled');
    assert.equal(failed?.memberId, ids[0]);
    assert.equal(canceled?.messageId, cancel.id);
    assert.ok(failed?.taskId && canceled?.taskId);
    assert.notEqual(failed.taskId, canceled.taskId);
  } finally {
    engine.abortRun(room.id);
    for (const id of ids) {
      agentHub.stopStandby(id);
      agentHub.leave(id);
    }
  }
});
