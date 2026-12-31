import {tmpRoot,waitForRun} from './helpers.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {saveUploadedFile} from '../server/store.js';
import {engine} from '../server/engine.js';
import {AgentHub,agentHub} from '../server/agentHub.js';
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
  assert.doesNotMatch(code,/SendInput|SetCursorPos|SetFocus|Clipboard|mouse_event|keybd_event|SendKeys/);
  // The only foreground path is a separate, explicit user command.
  assert.equal(code.match(/ViewWindow\(/g)?.length,2);
  assert.ok(code.includes('if(args.Contains("--view")){ ViewWindow(hwnd); return 0; }'));
  const background=code.slice(0,code.indexOf('static void ViewWindow'))+code.slice(code.indexOf('static int Main'));
  assert.doesNotMatch(background,/SetForegroundWindow\(hwnd|\.SwitchDesktop\(/);
  assert.equal(code.match(/\.SwitchDesktop\(/g)?.length,1);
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
  const {storedName,savedPath}=saveUploadedFile(id,'图片.png',Buffer.from('abc'));
  const attachment={id:'att_test',name:'图片.png',savedPath,size:3,mimeType:'image/png',url:'/api/runs/'+id+'/uploads/'+encodeURIComponent(storedName)};
  const request={content:'@'+name,targetProviderIds:[desktop],attachments:[attachment],desktopMode:'work' as const};
  await assert.rejects(engine.sendChatMessage(id,{...request,desktopMode:'chat'}),/工作模式/);
  await assert.rejects(engine.sendChatMessage(id,{...request,attachments:[{...attachment,savedPath:'other.png'}]}),/重新上传/);
  await engine.sendChatMessage(id,request);
  await waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5000);
  const last=seen.at(-1)!;
  // The desktop UI displays literal paths, not JSON-escaped Windows separators.
  assert.ok(last[1].prompt.endsWith('["'+savedPath+'"]'));
  assert.ok(!last[1].prompt.includes(String.fromCharCode(92).repeat(2)));
  assert.match(last[1].prompt,/简要描述/);
  assert.equal(last[1].recentHistory,undefined);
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

test('two desktop models use one window in FIFO order with separate replies',async()=>{
  const seen:string[]=[];
  let active=0;
  const hub=new AgentHub(async(text,mode,signal,log,otherOnly,model)=>{
    assert.equal(++active,1);
    seen.push(mode+' '+model);
    await new Promise(resolve=>setTimeout(resolve,20));
    active--;
    return text+' '+model;
  });
  hub.join({id:desktop,roomId:'desk',model:name,trigger:{type:'manual'}});
  const [a,b]=hub.addProfiles(desktop,'work',['Alpha','Beta'],['Alpha','Beta']);
  const task={kind:'chat' as const,roomId:'desk',repoPath:'',prompt:'hello'};
  const options={desktopMode:'work' as const,desktopModel:'wrong'};
  await assert.rejects(hub.dispatchTask(a.id,task,{desktopMode:'chat'}),/模式/);
  await assert.rejects(hub.dispatchTask(a.id,{...task,roomId:'other'},options));
  const pending=[a,b].map(p=>hub.dispatchTask(p.id,task,options));
  assert.equal(hub.getAgent(a.id)?.busy,true);
  assert.equal(hub.getAgent(b.id)?.busy,false);
  assert.deepEqual(await Promise.all(pending),['hello Alpha','hello Beta']);
  assert.deepEqual(seen,['work Alpha','work Beta']);
  assert.equal(hub.getAgent(b.id)?.busy,false);
  assert.equal(new AgentHub().getAgent(a.id)?.relayProfile?.model,'Alpha');
});
