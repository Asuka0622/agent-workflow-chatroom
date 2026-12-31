import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage } from '../shared/types';
import { buildChatFeed } from '../src/chatFeed';
import { makeQuote, quoteSource } from '../src/messageQuote';

function message(id: string, role: ChatMessage['role'], extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, role, status: 'done', content: id, senderId: role, senderName: role, logs: [],
    accentColor: '', createdAt: '2026-01-01T00:00:00Z', ...extra,
  };
}

test('feed keeps transcript order and separates only live non-retracted assistants into the pending tray', () => {
  const welcome = message('welcome', 'system', { content: '欢迎来到聊天室' });
  const notice = message('notice', 'system');
  const user = message('question', 'user');
  const early = message('early', 'assistant', { senderId: 'before-user' });
  const first = message('first', 'assistant', { replyTo: user.id, senderId: 'b' });
  const pending = message('pending', 'assistant', { replyTo: user.id, senderId: 'a', status: 'streaming' });
  const retracted = message('retracted', 'assistant', { replyTo: user.id, senderId: 'b', retracted: true });
  const cancelled = message('cancelled', 'assistant', { replyTo: user.id, senderId: 'c', retracted: true, status: 'streaming' });
  const failed = message('failed', 'assistant', { replyTo: 'missing', senderId: 'a', status: 'error' });
  const feed = buildChatFeed([welcome, early, user, first, pending, retracted, cancelled, failed, notice]);
  assert.deepEqual(feed.visible, [early, user, first, retracted, failed, notice]);
  assert.deepEqual(feed.pending, [pending]);
  assert.deepEqual(feed.repliers, ['b', 'a', 'c']); // first occurrence since last user, independent of tray visibility
  assert.equal(feed.messageCount, 7);
  assert.equal(feed.doneAssistantCount, 3);
  assert.equal(feed.lastRealMessage, failed);
  assert.equal(feed.hasStreamingMsg, true);
  assert.equal(feed.isFreshRoom, false);
  assert.equal(feed.getMessage(first.replyTo), user);
  assert.equal(feed.getMessage(failed.replyTo), undefined);
  assert.equal(feed.getMessage(undefined), undefined);
  assert.equal(buildChatFeed([welcome]).isFreshRoom, true);
  assert.equal(buildChatFeed([notice]).isFreshRoom, false);
  assert.deepEqual(buildChatFeed([early]).repliers, []);
  assert.deepEqual(buildChatFeed([user, first, message('next turn', 'user')]).repliers, []);
});

test('new room snapshots resolve current parents and quotes, including stream completion and retraction', () => {
  const parent = message('parent', 'user');
  const live = message('answer', 'assistant', { status: 'streaming', replyTo: parent.id });
  const quoted = makeQuote(live, 'quote');
  const during = buildChatFeed([parent, live]);
  assert.deepEqual(during.pending, [live]);
  assert.equal(quoteSource(quoted, during.getMessage), undefined);
  const complete = { ...live, status: 'done' as const, content: 'final text' };
  const after = buildChatFeed([parent, complete]);
  assert.equal(after.hasStreamingMsg, false);
  assert.deepEqual(after.pending, []);
  assert.deepEqual(after.visible, [parent, complete]);
  assert.equal(quoteSource(quoted, after.getMessage), complete);
  const withdrawn = buildChatFeed([{ ...parent, retracted: true }, { ...complete, retracted: true }]);
  assert.equal(withdrawn.getMessage(live.replyTo)?.retracted, true);
  assert.equal(quoteSource(quoted, withdrawn.getMessage), undefined);
  assert.equal(quoteSource(quoted, buildChatFeed([]).getMessage), undefined);
  assert.equal(during.getMessage(live.id), live); // the earlier snapshot was not mutated
});

test('4,000-row parent-lookup budget: one index scan instead of a history scan per reply', t => {
  const rows: ChatMessage[] = [];
  const replies: ChatMessage[] = [];
  for (let i = 0; i < 2000; i++) {
    const question = message('q' + i, 'user');
    const answer = message('a' + i, 'assistant', { replyTo: question.id });
    rows.push(question, answer);
    replies.push(answer);
  }
  let comparisons = 0;
  const expected = replies.map(reply => rows.find(m => { comparisons++; return m.id === reply.replyTo; }));
  assert.equal(comparisons, 4_000_000);

  let inputReads = 0;
  const counted = new Proxy(rows, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) inputReads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const feed = buildChatFeed(counted);
  assert.equal(inputReads, rows.length);
  for (let i = 0; i < replies.length; i++) {
    assert.equal(feed.getMessage(replies[i].replyTo), expected[i]);
  }
  assert.equal(inputReads, rows.length, 'resolving all parents must not reread the source transcript');
  t.diagnostic(`baseline: ${comparisons} ID comparisons; indexed: ${inputReads} source-row reads + ${replies.length} keyed parent lookups (not render time)`);
});
