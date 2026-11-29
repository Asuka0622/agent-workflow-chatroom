import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { agentHub } from '../server/agentHub.js';
import { MCP_TOOLS } from '../server/mcpServer.js';

const info = (id: string) => agentHub.listAgents().find((a) => a.id === id)!;

describe('standby (keep-alive wait) cost control', () => {
  test('an empty wait is counted, a delivered task is not', async () => {
    const agentId = agentHub.join({ name: 'Idle Counter', model: 'Idle Counter' }).agent.id;
    const r = await agentHub.waitForTask(agentId, 5);
    assert.equal(r.task, null);
    assert.equal(r.timeout, true);
    assert.equal(info(agentId).idleWakeups, 1);
    assert.ok(info(agentId).standbySince);

    // a task arriving during the wait is handed over and refreshes lastTaskAt
    const waiting = agentHub.waitForTask(agentId, 20);
    const reply = agentHub.dispatchTask(agentId, { roomId: 'r', kind: 'chat', repoPath: tmpRoot, prompt: 'hi' });
    const got = await waiting;
    assert.ok(got.task?.taskId);
    assert.ok(info(agentId).lastTaskAt);
    assert.equal(info(agentId).idleWakeups, 1, 'a delivered task is not an empty return');
    agentHub.submitReply(agentId, { taskId: got.task!.taskId, content: 'ok' });
    assert.equal(await reply, 'ok');
  });

  test('after the idle limit, the next wait ends standby with a reason', async () => {
    const agentId = agentHub.join({ name: 'Night Owl', model: 'Night Owl' }).agent.id;
    agentHub.setStandbyIdleLimitMs(1000);
    try {
      await agentHub.waitForTask(agentId, 5); // starts standby, returns empty after 5s (> 1s idle limit)
      const r = await agentHub.waitForTask(agentId, 5);
      assert.equal(r.stopped, true);
      assert.match(r.reason || '', /没有新任务，已自动结束待命/);
      assert.ok(info(agentId).standbyAutoStoppedAt);
      assert.equal(info(agentId).listening, false);
    } finally {
      agentHub.setStandbyIdleLimitMs(4 * 3600 * 1000);
    }
  });

  test('MCP chatroom_wait now defaults to 10 minutes and allows up to an hour', () => {
    const wait = MCP_TOOLS.find((t) => t.name === 'chatroom_wait')!;
    assert.match(JSON.stringify(wait.inputSchema), /default 600, max 3600/);
  });
});
