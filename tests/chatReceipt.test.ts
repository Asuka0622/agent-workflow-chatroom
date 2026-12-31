import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage, WorkflowRun } from '../shared/types';
import { reconcileChatReceipt } from '../src/chatReceipt';
const t0 = '2026-12-31T01:00:00.000Z', t1 = '2026-12-31T01:00:00.001Z';
const row = (id: string, status: ChatMessage['status']): ChatMessage => ({
  id, role: 'assistant', senderId: 'agent', senderName: 'Agent', accentColor: '', logs: [],
  status, content: status === 'error' ? 'Provider unavailable' : '', createdAt: t0,
});
const make = (updatedAt: string, messages: ChatMessage[], id = 'room-a'): WorkflowRun => ({
  id, title: id, requirement: '', repoPath: '', branchName: '', executionMode: 'mock',
  autoMergeEnabled: false, autoDeployEnabled: false, checkCommand: '', deployCommand: '',
  status: 'idle', createdAt: t0, updatedAt, nodes: {}, events: [], messages,
});
test('late POST cannot roll back an already-rendered final error, including a same-ms streaming receipt', () => {
  const terminal = make(t1, [row('reply', 'error')]);
  assert.equal(reconcileChatReceipt(terminal, make(t0, [row('reply', 'streaming')]), true), terminal);
  assert.equal(reconcileChatReceipt(terminal, make(t1, [row('reply', 'streaming')]), true), terminal);
  const edited = make(t1, [row('reply', 'streaming'), row('extra', 'streaming')]);
  assert.equal(reconcileChatReceipt(terminal, edited, true), terminal);
});
test('an older stream heartbeat must not hide a genuinely new accepted turn, including an equal clock tick', () => {
  const old = make(t0, [row('old', 'done')]);
  const first = make(t1, [row('old', 'done'), row('next', 'streaming')]);
  const sameMs = make(t0, first.messages);
  assert.equal(reconcileChatReceipt(old, first, true), first);
  assert.equal(reconcileChatReceipt(old, sameMs, true), sameMs);
});
test('a receipt for another room cannot replace the view; on tied ticks preserve stream output and retraction', () => {
  const observed = make(t0, [{ ...row('reply', 'streaming'), liveText: 'partial answer', retracted: true }]);
  const other = make(t1, [row('other', 'done')], 'room-b');
  assert.equal(reconcileChatReceipt(observed, other, true), observed);
  const stale = make(t0, [row('reply', 'streaming'), row('other', 'streaming')]);
  assert.equal(reconcileChatReceipt(observed, stale, true), observed);
});
