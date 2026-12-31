import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../shared/types';
import { buildChatFeed } from '../src/chatFeed';
import { makeQuote, quoteSource, replaceQuote, quoteDraft } from '../src/messageQuote';

const inRoom = (...messages: ChatMessage[]) => buildChatFeed(messages).getMessage;
const source = {id:'one', content:'@Alice 原文', status:'done'} as ChatMessage;

test('changing the quote preserves other attachments and only resolves in the source conversation', () => {
  const first = makeQuote(source, '引用');
  const second = makeQuote({...source,id:'two'}, '引用');
  const file = {...first, id:'file'};
  assert.deepEqual(replaceQuote([file,first],second), [second,file]);
  assert.equal(quoteSource(first,inRoom(source)),source);
  assert.equal(quoteSource(first,inRoom({...source,retracted:true})),undefined);
  assert.equal(quoteSource(second,inRoom(source)),undefined);
  assert.equal(first.textContent,source.content);
});

test('quote preview matches the attachment limit without splitting emoji', () => {
  const file = makeQuote({...source,content:'x'.repeat(11998)+'🐋abc'}, '引用');
  assert.equal(file.textContent,'x'.repeat(11998)+'…');
  assert.equal(file.size,12001);
});

test('an excerpt keeps only the selected text and points to its original message', () => {
  const part = makeQuote(source,'选段',' 原文 ');
  assert.equal(part.textContent,'原文');
  assert.equal(quoteSource(part,inRoom(source)),source);
  assert.equal(quoteSource(part,inRoom({...source,retracted:true})),undefined);
  const full = makeQuote(source,'引用');
  assert.deepEqual(replaceQuote([part],full),[full]);
  assert.deepEqual(replaceQuote([full],part),[part]);
});

test('switching selection actions replaces only an untouched instruction', () => {
  const explain = quoteDraft('草稿', undefined, '解释');
  assert.equal(explain.after, '草稿\n解释');
  const polish = quoteDraft(explain.after, explain, '润色');
  assert.equal(polish.after, '草稿\n润色');
  assert.equal(quoteDraft(polish.after, polish).after, '草稿');
  assert.equal(quoteDraft('用户改写', polish).after, '用户改写');
  assert.equal(quoteDraft('', undefined, '润色').after, '润色');
});
