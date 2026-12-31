import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChatMessage } from '../shared/types';
import { adjacentStart, anchorAt, HISTORY_PAGE_SIZE, historyRange, indexGroups, type ChatItem } from '../src/historyPage';

const msg = (id: string): ChatMessage => ({
  id, role: 'user', status: 'done', content: 'fixture ' + id, senderId: 'user', senderName: 'User', logs: [],
  accentColor: '', createdAt: '2026-01-01T00:00:00Z',
});
const items = Array.from({ length: 4000 }, (_, i): ChatItem => ({ kind: 'msg', msg: msg(String(i)) }));

test('every group is reachable and consecutive pages overlap without growing the render budget', () => {
  const index = indexGroups(items);
  const seen = new Set<number>();
  const latest = historyRange(items.length, index, null);
  assert.equal(latest.start, items.length - HISTORY_PAGE_SIZE);
  let page = latest;
  while (true) {
    assert.equal(page.end - page.start, HISTORY_PAGE_SIZE);
    for (let i = page.start; i < page.end; i++) seen.add(i);
    if (!page.start) break;
    const earlier = historyRange(items.length, index, anchorAt(items, adjacentStart(page.start, -1)));
    assert.ok(earlier.start < page.start && earlier.end > page.start);
    page = earlier;
  }
  assert.equal(seen.size, 4000);
  while (page.end < items.length) {
    const later = historyRange(items.length, index, anchorAt(items, adjacentStart(page.start, 1)));
    assert.ok(later.start < page.end && later.end > page.end);
    page = later;
  }
  assert.deepEqual(page, latest);
});

test('missing anchors clamp safely; pinned pages follow row identity through new messages and regrouping', () => {
  const pinned = anchorAt(items, 100);
  assert.ok(pinned);
  const more: ChatItem[] = [{ kind: 'msg', msg: msg('before') }, ...items, { kind: 'msg', msg: msg('after') }];
  assert.equal(historyRange(more.length, indexGroups(more), pinned).start, 101);
  assert.deepEqual(historyRange(0, new Map(), pinned), { start: 0, end: 0 });
  assert.deepEqual(historyRange(3, new Map(), pinned), { start: 0, end: 3 });
  assert.equal(historyRange(more.length, new Map(), pinned).start, pinned.fallback);

  const group: ChatItem = { kind: 'group', replyTo: 'user', msgs: [msg('100'), msg('second-reply')] };
  const regrouped = [...items.slice(0, 100), group, ...items.slice(101)];
  const index = indexGroups(regrouped);
  assert.equal(index.get('second-reply'), 100);
  assert.equal(index.get('100'), 100);
  assert.deepEqual(anchorAt(regrouped, 100), pinned);
});
