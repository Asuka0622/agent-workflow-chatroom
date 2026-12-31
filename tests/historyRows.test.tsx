import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HistoryRows, HistoryWindow } from '../src/components/HistoryWindow';
import type { ChatItem } from '../src/historyPage';

test('the production history components render only the latest 80 of 4,000 fixture groups', t => {
  const items: ChatItem[] = Array.from({ length: 4000 }, (_, i) => ({ kind: 'msg', msg: {
    id: 'id-' + i, role: 'user', status: 'done', content: 'test ' + i, logs: [],
    createdAt: '', accentColor: '', senderName: 'User', senderId: 'user',
  } }));
  const rendered: string[] = [];
  const html = renderToStaticMarkup(<HistoryWindow items={items} feed={{ current: null }}>
    <HistoryRows render={item => {
      assert.equal(item.kind, 'msg');
      rendered.push(item.msg.id);
      return <div data-chat-id={item.msg.id} key={item.msg.id}>{item.msg.content}</div>;
    }} />
  </HistoryWindow>);
  assert.equal(rendered.length, 80);
  assert.equal(rendered[0], 'id-3920');
  assert.equal(rendered.at(-1), 'id-3999');
  assert.equal((html.match(/data-chat-id=/g) ?? []).length, 80);
  assert.match(html, /3921–4000/);
  t.diagnostic('4,000 single-message groups → 80 initial row renderer calls and 80 row elements; not a timing/FPS metric');
});
