import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startServer, type StartedServer } from '../server/index.js';
import { mcpToken } from '../server/mcpAuth.js';

// Real HTTP server on a random port: the bug this guards lived in the Express route, not the MCP handler.
let srv: StartedServer;
let base = '';
before(async () => {
  srv = await startServer({ port: 0, dataDir: process.env.AGENT_WORKFLOW_DATA_DIR });
  base = `http://127.0.0.1:${srv.port}`;
});
after(async () => {
  await srv?.close();
});

let rid = 0;
const authHeaders = (): Record<string, string> => {
  const token = mcpToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
};
async function tool(name: string, args: Record<string, unknown>) {
  const r = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rid, method: 'tools/call', params: { name, arguments: args } }),
  });
  const j = (await r.json()) as { result: { content: Array<{ text: string }> } };
  return JSON.parse(j.result.content.map((c) => c.text).join(''));
}

describe('official agents over the built-in MCP server', () => {
  test('an agent waiting with chatroom_wait gets an @-mention and its reply lands in the room', async () => {
    const joined = await tool('chatroom_join', { model: 'MCP Agent' });
    const agentId: string = joined.agentId || joined.agent?.id;
    assert.ok(agentId);

    const { run } = (await fetch(`${base}/api/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'mcp', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false }),
    }).then((r) => r.json())) as { run: { id: string } };

    // the agent is already long-polling when the message arrives
    const t0 = Date.now();
    const waiting = tool('chatroom_wait', { agentId, timeoutSec: 20 });
    await new Promise((r) => setTimeout(r, 300));
    const sent = await fetch(`${base}/api/runs/${run.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '@MCP Agent 你好', targetProviderIds: [agentId], mode: 'chat', executionMode: 'real', repoPath: tmpRoot, autoRelayMaxRounds: 0 }),
    });
    assert.equal(sent.status, 200);

    const waited = await waiting;
    assert.ok(waited.task?.taskId, `wait returned no task: ${JSON.stringify(waited)}`);
    assert.ok(Date.now() - t0 < 5000, 'woke up as soon as the task arrived');

    const replied = await tool('chatroom_reply', { agentId, taskId: waited.task.taskId, content: '收到，我是 MCP 成员', totalTokens: 42 });
    assert.equal(replied.resolvedTask, true);

    await new Promise((r) => setTimeout(r, 200));
    const runs = (await fetch(`${base}/api/runs`).then((r) => r.json())) as { runs: Array<{ id: string; messages: Array<{ senderId: string; status: string; content: string; usage?: { totalTokens: number } }> }> };
    const msg = runs.runs.find((r) => r.id === run.id)!.messages.filter((m) => m.senderId === agentId).pop();
    assert.equal(msg?.status, 'done');
    assert.equal(msg?.content, '收到，我是 MCP 成员');
    assert.equal(msg?.usage?.totalTokens, 42);
  });

  test('chatroom_wait without work times out after its own timeout, not instantly', async () => {
    const joined = await tool('chatroom_join', { model: 'Idle Agent' });
    const t0 = Date.now();
    const waited = await tool('chatroom_wait', { agentId: joined.agentId || joined.agent?.id, timeoutSec: 5 });
    assert.equal(waited.task, null);
    assert.ok(Date.now() - t0 >= 4500, `returned after ${Date.now() - t0}ms`);
  });
});
