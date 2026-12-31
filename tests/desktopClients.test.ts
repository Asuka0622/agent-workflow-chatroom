import {tmpRoot,waitForRun} from './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {engine} from '../server/engine.js';
import {agentHub} from '../server/agentHub.js';
import {clientId,sendClient} from '../server/desktopClient.js';
import {chatTargets} from '../src/chatTargets.js';

test('desktop copy round trip is literal, excludes history and accepts a pasted result',async()=>{
  const room=engine.createAndStartRun({title:'Desktop copy',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const id=clientId('Claude',room,false);
  const {agent}=agentHub.join({id,model:'Claude',relay:'手动转发',roomId:room,trigger:{type:'manual'}});
  assert.deepEqual(chatTargets([],[],[id]),[]);
  await assert.rejects(engine.sendChatMessage(room,{targetProviderIds:[id],content:'@全员 test'}),/单独/);
  await engine.sendChatMessage(room,{targetProviderIds:[id],content:'@'+agent.name+' 测试文字',conversationMode:'free'});
  await waitForRun(()=>engine.getRun(room),r=>!!r.messages.at(-1)?.bridgeTaskId,3000);
  const pending=engine.getRun(room)!.messages.at(-1)!;
  assert.equal(pending.bridgeDirectPrompt,'测试文字');
  agentHub.submitReply(id,{taskId:pending.bridgeTaskId!,content:'已收到'});
  await waitForRun(()=>engine.getRun(room),r=>r.status==='idle',3000);
  assert.equal(engine.getRun(room)!.messages.at(-1)!.content,'已收到');
});
test('app binding is per room and unverified clients cannot send',async()=>{
  const id=clientId('ChatGPT','a',true);
  assert.notEqual(id,clientId('ChatGPT','b',true));
  assert.notEqual(id,clientId('ChatGPT','a',false));
  await assert.rejects(sendClient(id,'a','test'),/重新检测/);
});
