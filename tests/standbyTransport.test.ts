import { tmpRoot } from './helpers.js';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { waitForStandbyTask } from '../cli/standby.js';
import { agentHub } from '../server/agentHub.js';
import { startServer, type StartedServer } from '../server/index.js';
import { mcpToken } from '../server/mcpAuth.js';
import type { StandbyResponse } from '../shared/standby.js';

process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'standby-transport-bridge');
let service: StartedServer;
let base: string;

before(async () => {
  service = await startServer({ port: 0 });
  base = `http://127.0.0.1:${service.port}`;
});
after(async () => {
  service.server.closeAllConnections();
  await service.close();
});

test('a browser MCP client gets an open event stream, a heartbeat, and then the task', { timeout: 24_000 }, async () => {
  const { agent } = agentHub.join({ id: 'mcp-heartbeat', name: 'MCP wait fixture' });
  const stop = new AbortController();
  const headerDeadline = setTimeout(() => stop.abort(), 3000);
  try {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(mcpToken() ? { Authorization: `Bearer ${mcpToken()}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 11, method: 'tools/call',
        params: { name: 'chatroom_wait', arguments: { agentId: agent.id, timeoutSec: 20 } },
      }),
      signal: stop.signal,
    });
    clearTimeout(headerDeadline);
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let wire = '';
    while (!wire.includes(': ping')) {
      const packet = await reader.read();
      assert.equal(packet.done, false, 'the wait remains open until a heartbeat arrives');
      wire += decoder.decode(packet.value, { stream: true });
    }
    assert.match(wire, /: standby/);
    const pending = agentHub.dispatchTask(agent.id, { roomId: 'transport-test', kind: 'chat', repoPath: tmpRoot, prompt: 'test task' });
    pending.catch(() => undefined);
    for (;;) {
      const packet = await reader.read();
      if (packet.done) break;
      wire += decoder.decode(packet.value, { stream: true });
    }
    const replyLine = wire.split('\n').find((line) => line.startsWith('data: '))!;
    const rpc = JSON.parse(replyLine.slice(6));
    const task = JSON.parse(rpc.result.content[0].text).task;
    assert.equal(rpc.id, 11);
    assert.equal(task.prompt, 'test task');
    agentHub.submitReply(agent.id, { taskId: task.taskId, content: 'received' });
    assert.equal(await pending, 'received');
  } finally {
    clearTimeout(headerDeadline);
    stop.abort();
    agentHub.leave(agent.id);
  }
});

test('continuous CLI standby survives an empty wait and honours stop across a reconnect', { timeout: 12_000 }, async () => {
  const { agent } = agentHub.join({ id: 'renew-heartbeat', name: 'Continuous fixture' });
  const startedAt = Date.now();
  let settled = false;
  const reports: string[] = [];
  const listening = waitForStandbyTask({ baseUrl: base, agentId: agent.id, continuous: true, timeoutSec: 5, heartbeatSec: 2 },
    (line) => reports.push(line)).finally(() => { settled = true; });
  listening.catch(() => undefined);
  try {
    await pause(5900);
    assert.equal(settled, false, 'empty waits do not return to the model');
    assert.equal(agentHub.isListening(agent.id), true);
    assert.equal(agentHub.getAgent(agent.id)?.idleWakeups ?? 0, 0);
    assert.ok(reports.some((line) => line.includes('保活心跳')));
    await fetch(`${base}/api/agents/${agent.id}/stop-standby`, { method: 'POST' });
    assert.equal((await listening).action, 'stop');
    assert.equal(agentHub.getAgent(agent.id)?.lastStandbyEnd?.reason, 'stopped');

    const late = (await fetch(`${base}/api/agent/${agent.id}/wait?waitStartedAt=${startedAt}`).then((r) => r.json())) as StandbyResponse;
    assert.equal(late.action, 'stop', 'the pre-stop command may not reopen its wait');
    assert.equal(agentHub.isListening(agent.id), false);
  } finally {
    agentHub.leave(agent.id);
  }
});

test('a silent heartbeat stream is replaced even if the socket stays open', { timeout: 13_000 }, async () => {
  let opens = 0;
  const upstream = createServer((_req, res) => {
    opens++;
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.write('{"type":"ready"}\n');
    if (opens === 1) return;
    res.end('{"type":"done","task":null,"timeout":false,"stopped":true,"reason":"fixture stopped"}\n');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');
  const reports: string[] = [];
  try {
    const result = await waitForStandbyTask({
      baseUrl: `http://127.0.0.1:${address.port}`, agentId: 'test-member', continuous: true, timeoutSec: 5, heartbeatSec: 2,
    }, (line) => reports.push(line));
    assert.equal(opens, 2);
    assert.equal(result.action, 'stop');
    assert.equal(result.reason, 'fixture stopped');
    assert.ok(reports.some((line) => line.includes('正在重连')));
    assert.ok(reports.some((line) => line.includes('已重新连接')));
  } finally {
    upstream.closeAllConnections();
    upstream.close();
  }
});

test('a closed browser connection clears standby and records that the connection was lost', { timeout: 7000 }, async () => {
  const { agent } = agentHub.join({ id: 'lost-heartbeat', name: 'Disconnected fixture' });
  const controller = new AbortController();
  try {
    const response = await fetch(`${base}/api/agent/${agent.id}/wait?stream=1`, { signal: controller.signal });
    const reader = response.body!.getReader();
    const initial = await reader.read();
    assert.ok(initial.value);
    assert.equal(agentHub.isListening(agent.id), true);
    controller.abort();
    for (let i = 0; i < 20 && agentHub.isListening(agent.id); i++) await pause(25);
    assert.equal(agentHub.isListening(agent.id), false);
    assert.equal(agentHub.getAgent(agent.id)?.lastStandbyEnd?.reason, 'disconnected');
    agentHub.updateAgent(agent.id, { online: false });
    assert.equal((await agentHub.waitForTask(agent.id, 5)).stopped, true);
    assert.equal(agentHub.getAgent(agent.id)?.online, false, 'retrying cannot enable a disabled member');
  } finally {
    controller.abort();
    agentHub.leave(agent.id);
  }
});

test('heartbeat refreshes lastListenAt and reply returns resume_wait guidance for standby agents', { timeout: 10_000 }, async () => {
  const { agent } = agentHub.join({ id: 'resume-hint-fixture', name: 'Resume hint fixture' });
  const listening = waitForStandbyTask({
    baseUrl: base,
    agentId: agent.id,
    continuous: true,
    timeoutSec: 10,
    heartbeatSec: 2,
  });
  listening.catch(() => undefined);
  try {
    for (let i = 0; i < 40 && !agentHub.isListening(agent.id); i++) await pause(25);
    assert.equal(agentHub.isListening(agent.id), true);
    const initialListenAt = agentHub.getAgent(agent.id)?.lastListenAt;
    await pause(2300);
    const refreshedListenAt = agentHub.getAgent(agent.id)?.lastListenAt;
    assert.ok(initialListenAt && refreshedListenAt && refreshedListenAt > initialListenAt, 'heartbeat refreshes lastListenAt');

    const pending = agentHub.dispatchTask(agent.id, {
      roomId: 'resume-room',
      kind: 'chat',
      repoPath: tmpRoot,
      prompt: 'ping',
    });
    pending.catch(() => undefined);
    const claimed = await listening;
    assert.equal(claimed.action, 'handle_task');
    assert.ok(claimed.task?.taskId);

    const replyRes = (await fetch(`${base}/api/agent/${agent.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: claimed.task!.taskId, content: 'pong' }),
    }).then((r) => r.json())) as { ok: boolean; resolvedTask: boolean; keepStandby?: boolean; nextAction?: string; nextCommand?: string };
    assert.equal(replyRes.ok, true);
    assert.equal(replyRes.resolvedTask, true);
    assert.equal(replyRes.keepStandby, true);
    assert.equal(replyRes.nextAction, 'resume_wait');
    assert.ok(replyRes.nextCommand?.includes('chatroom wait'));
    assert.equal(await pending, 'pong');
  } finally {
    agentHub.stopStandby(agent.id);
    agentHub.leave(agent.id);
  }
});
