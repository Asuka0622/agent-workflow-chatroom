import {tmpRoot,waitForRun} from './helpers.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {engine} from '../server/engine.js';
import {agentHub} from '../server/agentHub.js';
import {desktopArgs,withDesktopCatalog} from '../server/doubaoDesktop.js';

const desktop='doubao-desktop-local';
const name='豆包 (桌面版)';

test('desktop isolation is on by default and independently selectable for chat and work',()=>{
  assert.deepEqual(desktopArgs('work'),['--other-only']);
  assert.deepEqual(desktopArgs('chat'),['--chat','--other-only']);
  assert.deepEqual(desktopArgs('work',false),[]);
  assert.deepEqual(desktopArgs('work',true,'DeepSeek V4.1 Flash'), ['--other-only','--model=DeepSeek V4.1 Flash']);
  assert.throws(()=>desktopArgs('chat',true,'x\ny'),/无效/);
  assert.deepEqual(desktopArgs('chat',false),['--chat']);
});

test('desktop adapter never routes input through the global keyboard, cursor or clipboard',()=>{
  const code=readFileSync('scripts/DoubaoRelay.cs','utf8');
  assert.doesNotMatch(code,/SendInput|SetCursorPos|SetForegroundWindow|SwitchDesktop|SetFocus|Clipboard|mouse_event|keybd_event|SendKeys/);
  assert.match(code,/Draft\(editor\)!=prompt/);
  assert.match(code,/otherOnly && Desktop\(hwnd\)!="other"/);
});

test('only explicit desktop mentions can start a work task and peer mentions cannot restart it',async t=>{
  const id=engine.createAndStartRun({title:'Desktop',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const peer='other-chat';
  agentHub.join({id:desktop,roomId:id,model:name,trigger:{type:'manual'}});
  agentHub.join({id:peer,roomId:id,model:'Other',trigger:{type:'manual'}});
  const seen:Parameters<typeof agentHub.dispatchTask>[]=[];
  // Stop at the agent boundary. This test must never open or type into a desktop app.
  t.mock.method(agentHub,'dispatchTask',async(...args:Parameters<typeof agentHub.dispatchTask>)=>{
    seen.push(args);
    return args[0]===desktop?'收到':'@'+name+' 再来一次';
  });
  for(const content of ['@全员 试试','hi@'+name,'@豆包 试试']){
    await assert.rejects(engine.sendChatMessage(id,{content,targetProviderIds:[desktop]}),/直接 @/);
  }
  const content='@'+name+' @Other 只读测试';
  await engine.sendChatMessage(id,{content,targetProviderIds:[desktop,peer],conversationMode:'free',autoRelayMaxRounds:3,desktopModel:'DeepSeek V4.1 Flash'});
  await waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5000);
  const calls=seen.filter(([key])=>key===desktop);
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].prompt,content);
  assert.equal(calls[0][1].recentHistory,undefined);
  assert.equal(calls[0][2]?.desktopMode,'work');
  assert.equal(calls[0][2]?.desktopModel,'DeepSeek V4.1 Flash');
  assert.equal(calls[0][2]?.desktopOtherOnly,true);
  await engine.sendChatMessage(id,{content,targetProviderIds:[desktop],desktopMode:'chat',desktopOtherOnly:false});
  await waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5000);
  assert.equal(seen.at(-1)?.[2]?.desktopMode,'chat');
  assert.equal(seen.at(-1)?.[2]?.desktopModel,undefined);
  assert.equal(seen.at(-1)?.[2]?.desktopOtherOnly,false);
  assert.equal(seen.at(-1)?.[1].prompt,'@Other 只读测试');
  await assert.rejects(engine.sendChatMessage(id,{content:'@'+name,targetProviderIds:[desktop]}),/输入要发送/);
  await engine.sendChatMessage(id,{content:'@'+name+' 只回复收到',targetProviderIds:[desktop]});
  await waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5000);
  assert.equal(seen.at(-1)?.[1].prompt,'只回复收到');
});

test('model catalog survives a closed picker and keeps chat and work lists separate',()=>{
  const blank = {desktop:'current',editor:'none'} as const;
  const work = ['自动','Model A','Model A 高速'];
  const chat = ['快速','深度'];
  assert.deepEqual(withDesktopCatalog({...blank,mode:'work',models:work}).catalog?.work?.models,work);
  assert.equal(withDesktopCatalog(blank).catalog?.chat,undefined);
  withDesktopCatalog({...blank,mode:'chat',models:chat});
  withDesktopCatalog({...blank,mode:'work',models:[]});
  const saved=withDesktopCatalog({...blank,error:'unavailable'}).catalog;
  assert.deepEqual(saved?.work?.models,work);
  assert.deepEqual(saved?.chat?.models,chat);
});
