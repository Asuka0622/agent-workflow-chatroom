import { fakeProvider, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { WorkflowRun } from '../shared/types.js';
import { trimHistoryForChat } from '../server/agentHub.js';
import { engine, relayHandoffPrompt } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

saveProviders([
  fakeProvider('lead', 'say', '接口我定好了：GET_/api/items。@echo，请按这个接口写前端列表页'),
  fakeProvider('echo', 'echo'),
]);

const replies = (r: WorkflowRun) => r.messages.filter((m) => m.role === 'assistant');

describe('handing over between members', () => {
  test('a relayed member sees the user’s original request and what it is asked to do', async () => {
    const id = engine.createAndStartRun({ title: 't', requirement: '', repoPath: tmpRoot, executionMode: 'real', startWorkflow: false }).id;
    await engine.sendChatMessage(id, {
      content: '@lead 做一个物品清单功能，要能分页',
      targetProviderIds: ['lead'],
      autoRelayMaxRounds: 1,
    });
    const run = await waitForRun(() => engine.getRun(id), (r) => replies(r).filter((m) => m.status === 'done').length >= 2);
    const echo = replies(run).find((m) => m.senderId === 'echo')!;
    assert.match(echo.content, /【这一轮用户的原始要求】\s*@lead 做一个物品清单功能，要能分页/);
    assert.match(echo.content, /lead 刚刚 @你，把下面的事交给你/);
    assert.match(echo.content, /请按这个接口写前端列表页/);
    // members are told how to hand over well
    assert.match(echo.content, /你已经做完了什么、要他具体做什么/);
  });

  test('a very long original request is shortened, not dropped', () => {
    const p = relayHandoffPrompt('需求'.repeat(2000), 'A', '交给你了');
    assert.match(p, /后面省略/);
    assert.ok(p.length < 2600);
  });

  test('chat-window members get whole recent messages, oldest dropped first', () => {
    const msgs = Array.from({ length: 10 }, (_, i) => `【成员${i}】\n${String(i).repeat(900)}`);
    const out = trimHistoryForChat(msgs.join('\n\n---\n\n'), 3000);
    assert.match(out, /^（更早的 7 条消息省略）/);
    assert.ok(out.includes('【成员9】') && out.includes('【成员7】') && !out.includes('【成员6】'));
    // a single message longer than the budget is cut with a note instead of vanishing
    assert.match(trimHistoryForChat(`【大】\n${'x'.repeat(5000)}`, 1000), /这条太长，后面省略/);
    assert.equal(trimHistoryForChat('', 1000), '');
  });
});
