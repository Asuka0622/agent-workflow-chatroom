import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChatMessage, WorkflowRun } from '../shared/types.js';
import { compactCount, memberShare } from '../shared/memberShare.js';

let n = 0;
const msg = (o: Partial<ChatMessage>): ChatMessage =>
  ({ id: `m${++n}`, role: 'assistant', senderId: 'claude', senderName: 'Claude', accentColor: '#d97706', content: 'x', logs: [], status: 'done', createdAt: '2026-12-01T00:00:00Z', ...o }) as ChatMessage;
const wt = (insertions: number, deletions: number, files: string[], status = 'collab') =>
  ({ status, insertions, deletions, files, filesChanged: files.length }) as unknown as ChatMessage['worktree'];

const run = {
  messages: [
    msg({ role: 'system', senderId: 'system', senderName: '群助手' }),
    msg({ role: 'user', senderId: 'human', senderName: '我' }),
    msg({ worktree: wt(30, 10, ['a.ts', 'b.ts']), usage: { inputTokens: 900, outputTokens: 100, totalTokens: 1000, costUsd: 0.02, estimated: false } as never }),
    msg({ senderId: 'codex', senderName: 'Codex', accentColor: '#1d9e75', worktree: wt(15, 5, ['b.ts', 'c.ts']), usage: { totalTokens: 3000 } as never }),
    msg({ senderId: 'codex', senderName: 'Codex', status: 'error', content: '回复失败' }),
    msg({ senderId: 'gemini', senderName: 'Gemini', worktree: wt(99, 0, ['d.ts'], 'reverted') }),
    msg({ retracted: true, worktree: wt(500, 0, ['z.ts']) }),
    msg({ role: 'user', senderId: 'human', senderName: '我', retracted: true }),
  ],
} as unknown as WorkflowRun;

describe('who did what in a room', () => {
  test('replies: finished replies per member plus your own messages, retracted ones left out', () => {
    const v = memberShare(run, 'talk');
    assert.deepEqual(v.rows.map((r) => [r.name, r.value]), [['你', 1], ['Claude', 1], ['Codex', 1], ['Gemini', 1]]);
    assert.equal(v.total, 4);
    assert.equal(v.rows.reduce((s, r) => s + r.pct, 0), 100);
  });

  test('changes: lines on the collaboration branch only (not reverted, not retracted)', () => {
    const v = memberShare(run, 'code');
    assert.deepEqual(v.rows.map((r) => [r.name, r.value, r.pct]), [['Claude', 40, 67], ['Codex', 20, 33]]);
    assert.equal(v.added, 45);
    assert.equal(v.removed, 15);
    assert.equal(v.files, 3, 'a file two members touched counts once');
  });

  test('usage: tokens per member and the dollars reported', () => {
    const v = memberShare(run, 'cost');
    assert.deepEqual(v.rows.map((r) => [r.name, r.value, r.pct]), [['Codex', 3000, 75], ['Claude', 1000, 25]]);
    assert.equal(v.costUsd, 0.02);
  });

  test('an empty or missing room is simply empty', () => {
    assert.deepEqual(memberShare(null, 'talk').rows, []);
    assert.equal(memberShare({ messages: [] } as unknown as WorkflowRun, 'code').total, 0);
  });

  test('big numbers read short', () => {
    assert.deepEqual([compactCount(950), compactCount(1234), compactCount(45678), compactCount(1234567)], ['950', '1.2K', '46K', '1.23M']);
  });
});
