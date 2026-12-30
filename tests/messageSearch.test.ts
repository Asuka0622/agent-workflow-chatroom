import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../shared/types';
import { matchingMessages, nextMatch } from '../src/messageSearch';

test('conversation search counts visible messages once, treating punctuation literally', () => {
  const messages = [
    {role:'user',content:'a+b a+b'},
    {role:'assistant',content:'A**+B**'},
    {role:'user',content:'aaab'},
    {role:'system',content:'欢迎来到 A+B'},
    {role:'assistant',content:'a+b',status:'streaming'},
    {role:'user',content:'a+b',retracted:true}
  ] as ChatMessage[];
  assert.deepEqual(matchingMessages(messages, '  A+B '), messages.slice(0,2));
  assert.deepEqual(matchingMessages(messages, '  '), []);
});

test('search wraps in either direction', () => {
  assert.equal(nextMatch(0,3,-1),2);
  assert.equal(nextMatch(2,3,1),0);
  assert.equal(nextMatch(0,0,1),-1);
});

test('bookmark filter supports empty queries and excludes unavailable messages', () => {
  const messages = [
    {id:'a',role:'user',content:'draft'},
    {id:'b',role:'assistant',content:'result'},
    {id:'c',role:'assistant',content:'result',retracted:true},
    {id:'d',role:'assistant',content:'result',status:'streaming'}
  ] as ChatMessage[];
  const saved = new Set(['a','c','d','missing']);
  assert.deepEqual(matchingMessages(messages, '', saved), [messages[0]]);
  assert.deepEqual(matchingMessages(messages, 'result', saved), []);
  assert.deepEqual(matchingMessages(messages, 'DRAFT', saved), [messages[0]]);
  assert.deepEqual(matchingMessages(messages, '', new Set()), []);
});
