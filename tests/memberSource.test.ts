import {test} from 'node:test';
import assert from 'node:assert/strict';
import {agentSource,memberLabel,messageSource,providerSource} from '../shared/memberSource.js';

test('source comes from transport, including pinned clients, not model family',()=>{
  assert.equal(providerSource({}),'cli');
  for(const connectionType of ['openai_api','azure_openai','anthropic_api','gemini_api'] as const)
    assert.equal(providerSource({connectionType}),'api');
  assert.equal(agentSource({id:'other',trigger:{type:'cli',command:'claude'}}),'cli');
  assert.equal(agentSource({id:'doubao-desktop-local__pin_0'}),'desktop');
  assert.equal(agentSource({id:'deskcopy-0123456789abcdeffedc'}),'desktop');
  assert.equal(agentSource({id:'deepseek-web-room__pin_0'}),'web');
  assert.equal(agentSource({id:'agent_deepseek',trigger:{type:'manual'}}),'manual');
});
test('source suffix is idempotent and preserves mode and custom relay',()=>{
  for(const base of ['豆包 (网页版)','豆包（网页版）','豆包'])assert.equal(memberLabel(base,'web'),'豆包（网页版）');
  assert.equal(memberLabel('Sonnet (WorkBuddy)','cli'),'Sonnet (WorkBuddy)（CLI）');
  assert.equal(memberLabel('model (桌面工作)','desktop'),'model (桌面工作)（桌面版）');
  assert.equal(memberLabel('Opus (CLI)','api'),'Opus（API）');
  assert.equal(memberLabel('OpenAI','api',true),'OpenAI (API)');
  assert.equal(memberLabel('全员'),'全员');
});
test('historical reply keeps the original transport after a provider switches',()=>{
  assert.equal(messageSource({senderId:'a',memberSource:'cli'},'api'),'cli');
  assert.equal(messageSource({senderId:'a',stageTitle:'群聊 · API'},'cli'),'api');
});
