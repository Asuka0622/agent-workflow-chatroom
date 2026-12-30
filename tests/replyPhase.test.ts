import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChatMessage } from '../shared/types';
import { completedReplies, replyPhase } from '../src/replyPhase';

const msg = { id:'a', role:'assistant', status:'streaming' } as ChatMessage;

test('reply status tracks output and active tools, ignoring whitespace', () => {
  assert.equal(replyPhase({...msg,liveText:'  '}),'waiting');
  assert.equal(replyPhase({...msg,liveText:'hello'}),'writing');
  assert.equal(replyPhase({...msg,liveText:'hello',steps:[{id:'1',kind:'read',title:'read',status:'running',at:''}]}),'working');
  assert.equal(replyPhase({...msg,status:'error'}),'error');
});

test('completion occurs once and only for previously streaming replies', () => {
  const done = {...msg,status:'done' as const};
  assert.deepEqual(completedReplies([msg],[done]),[done]);
  assert.deepEqual(completedReplies([done],[done]),[]);
  assert.deepEqual(completedReplies([msg],[{...done,retracted:true},{...done,id:'b'}]),[]);
  assert.deepEqual(completedReplies([msg],[{...done,status:'error'}]),[]);
});
