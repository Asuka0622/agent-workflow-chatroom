import { createServer } from 'node:http';
import { saveProviders } from '../server/store.js';
import { fakeProvider, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { agentHub } from '../server/agentHub.js';
import { engine } from '../server/engine.js';
import { wantsWebDialogue } from '../server/webDialogue.js';

process.env.CHATROOM_BRIDGE_DIR = tmpRoot + '/bridge';
test('web pair receives actual preceding replies and respects relay cap and private turns',async()=>{
  const id=engine.createAndStartRun({title:'web',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const a='deepseek-web-test', b='doubao-web-test';
  for(const [key,name] of [[a,'DeepSeek'],[b,'豆包']]) agentHub.join({id:key,roomId:id,model:name,relay:'网页版',trigger:{type:'manual'}});
  const send=async(content:string,ids=[a,b],cap=1)=>engine.sendChatMessage(id,{content,targetProviderIds:ids,autoRelayMaxRounds:cap});
  const take=async(key:string,reply:string)=>{
    await waitForRun(()=>engine.getRun(id),()=>!!agentHub.getAgent(key)?.activeTaskId,5000);
    const task=agentHub.pullPendingTask(key)!;
    assert.ok(task);
    const pending=engine.getRun(id)?.messages.find(m=>m.bridgeTaskId===task.taskId);
    assert.ok(pending);
    assert.equal(pending.wakePrompt,undefined);
    assert.equal(pending.bridgeDirectPrompt,undefined);
    assert.doesNotMatch(pending.logs.join(' '),/待唤醒|文件桥接/);
    assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content:reply}));
    return task.prompt;
  };
  const idle=()=>waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5000);
  await send('只有A知道的内容',[a]);
  await take(a,'私人回答');
  await idle();
  await send('@豆包 (网页版) @DeepSeek (网页版) 你两说说话');
  const first=await take(a,'放假去哪？口令 R45');
  assert.match(first,/私人回答/);
  const second=await take(b,'去登山。口令 B99');
  assert.match(second,/放假去哪？口令 R45/);
  assert.doesNotMatch(second,/只有A|私人回答/);
  const third=await take(a,'@豆包 (网页版) 我也去');
  assert.match(third,/去登山。口令 B99/);
  await idle();
  await send('上轮说的什么？',[b]);
  assert.match(await take(b,'登山'),/口令 R45/);
  await idle();
  await send('你俩聊聊',[a,b],0);
  await take(a,'同步码 Z22');
  assert.match(await take(b,'@DeepSeek (网页版) 收到'),/同步码 Z22/);
  await idle();
  assert.equal(wantsWebDialogue('你两玩个成语接龙'),true);
  assert.equal(wantsWebDialogue('你俩分别回答，不要互聊'),false);
});

test('explicit two-member dialogue passes the last reply between web, desktop bridge, CLI and API',async t=>{
  let requestText='';
  const api=createServer(async (req,res)=>{
    requestText='';
    for await(const chunk of req)requestText+=chunk;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:'API_MARKER'}}]}));
  });
  await new Promise<void>(resolve=>api.listen(0,'127.0.0.1',resolve));
  t.after(()=>{api.close()});
  const address=api.address();
  assert.ok(address && typeof address==='object');
  saveProviders([fakeProvider('localcli','say','CLI_MARKER'),fakeProvider('localapi','echo','',{
    connectionType:'openai_api',apiBaseUrl:'http://127.0.0.1:'+address.port+'/v1',model:'test',apiKey:'local'
  })]);
  const id=engine.createAndStartRun({title:'mixed',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const web='doubao-web-mixed', desk='desktop-mixed';
  for(const key of [web,desk]) agentHub.join({id:key,roomId:id,model:key,trigger:{type:'manual'}});
  const send=(a:string,b:string)=>engine.sendChatMessage(id,{content:'你俩聊聊',targetProviderIds:[a,b],autoRelayMaxRounds:0});
  const take=async(key:string,content:string)=>{
    await waitForRun(()=>engine.getRun(id),()=>!!agentHub.getAgent(key)?.activeTaskId,5500);
    const task=agentHub.pullPendingTask(key)!;
    assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content}));
    return task.prompt;
  };
  const idle=()=>waitForRun(()=>engine.getRun(id),r=>r.status==='idle',5500);
  await send(web,desk);
  await take(web,'WEB_MARKER');
  assert.match(await take(desk,'received'),/WEB_MARKER/);
  await idle();
  await send(desk,web);
  await take(desk,'DESK_MARKER');
  assert.match(await take(web,'received'),/DESK_MARKER/);
  await idle();
  await send('localcli',web);
  assert.match(await take(web,'received'),/CLI_MARKER/);
  await idle();
  await send(web,'localapi');
  await take(web,'WEB_TO_API');
  await idle();
  assert.match(requestText,/WEB_TO_API/);
  assert.equal(engine.getRun(id)?.messages.at(-1)?.content,'API_MARKER');
  await send('localapi',desk);
  assert.match(await take(desk,'received'),/API_MARKER/);
  await idle();
});

test('free speakers overlap, coalesce invites, and share completed replies; ordered speakers wait',async()=>{
  const id=engine.createAndStartRun({title:'modes',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const a='deepseek-web-blue',b='doubao-web-green',c='desk-red',outside='desk-gold';
  for(const [key,name] of [[a,'Blue'],[b,'Green'],[c,'Red'],[outside,'Gold']])
    agentHub.join({id:key,roomId:id,model:name,trigger:{type:'manual'}});
  const get=()=>engine.getRun(id);
  const ready=(key:string)=>!!agentHub.getAgent(key)?.activeTaskId;
  const take=async(key:string,reply:string)=>{
    await waitForRun(get,()=>ready(key),5000);
    const task=agentHub.pullPendingTask(key)!;
    assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content:reply}));
    return task.prompt;
  };
  await engine.sendChatMessage(id,{content:'你俩聊聊',targetProviderIds:[a,b,c],conversationMode:'free',autoRelayMaxRounds:2});
  await waitForRun(get,()=>[a,b,c].every(ready),5000);
  assert.match(await take(b,'GREEN_SENT @Blue @Gold'),/自由聊天/);
  await take(c,'RED_SENT @Blue');
  await take(a,'BLUE_SENT');
  const follow=await take(a,'@Red 再说说');
  for(const text of ['GREEN_SENT','RED_SENT','BLUE_SENT'])assert.ok(follow.includes(text));
  assert.match(await take(c,'@Green 结束'),/再说说/);
  const done=await waitForRun(get,r=>r.status==='idle',5000);
  assert.equal(done.messages.filter(m=>m.role==='assistant').length,5);
  assert.equal(ready(outside),false);
  await engine.sendChatMessage(id,{content:'看看花园',targetProviderIds:[b,c,a],conversationMode:'ordered',autoRelayMaxRounds:0});
  await waitForRun(get,()=>ready(b),5000);
  assert.ok(!ready(c)&&!ready(a));
  assert.match(await take(b,'FIRST_FLOWER'),/轮流发言/);
  assert.match(await take(c,'SECOND_FLOWER'),/FIRST_FLOWER/);
  assert.match(await take(a,'@Green'),/SECOND_FLOWER/);
  await waitForRun(get,r=>r.status==='idle',5000);
});

test('public chat refreshes on pickup, no extra calls by default; catch-up is opt-in and bounded',async()=>{
  const id=engine.createAndStartRun({title:'public',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const a='deepseek-web-sky', b='desk-sun';
  for(const key of [a,b]) agentHub.join({id:key,roomId:id,model:key,trigger:{type:'manual'}});
  const get=()=>engine.getRun(id);
  const wait=(key:string)=>waitForRun(get,()=>!!agentHub.getAgent(key)?.activeTaskId,5000);
  const pull=(key:string)=>agentHub.pullPendingTask(key)!;
  const reply=(key:string,task:ReturnType<typeof pull>,content:string)=>{
    assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content}));
  };
  const send=(publicFollowUp=false)=>engine.sendChatMessage(id,{content:'开聊',conversationMode:'free',targetProviderIds:[a,b],autoRelayMaxRounds:4,publicFollowUp});
  await engine.sendChatMessage(id,{content:'PRIVATE_TEXT',targetProviderIds:[b]});
  await wait(b);
  reply(b,pull(b),'PRIVATE_REPLY');
  await waitForRun(get,r=>r.status==='idle',5000);
  await send();
  await Promise.all([wait(a),wait(b)]);
  reply(b,pull(b),'FIRST_PUBLIC');
  await waitForRun(get,r=>r.messages.some(m=>m.content==='FIRST_PUBLIC'&&m.status==='done'),5000);
  const web=pull(a);
  assert.match(web.prompt,/FIRST_PUBLIC/);
  assert.doesNotMatch(web.prompt,/PRIVATE/);
  reply(a,web,'SECOND_PUBLIC');
  await waitForRun(get,r=>r.status==='idle',5000);
  await send(true);
  await Promise.all([wait(a),wait(b)]);
  const early=pull(a),late=pull(b);
  assert.match(late.prompt,/SECOND_PUBLIC/);
  reply(a,early,'QUICK');
  reply(b,late,'SLOW');
  await Promise.all([wait(a),wait(b)]);
  const nextA=pull(a),nextB=pull(b);
  assert.match(nextA.prompt,/SLOW/);
  assert.match(nextB.prompt,/QUICK/);
  reply(a,nextA,'DONE_A');
  reply(b,nextB,'DONE_B');
  const done=await waitForRun(get,r=>r.status==='idle',5000);
  assert.equal(done.messages.filter(m=>m.role==='assistant').length,7);
});

test('a direct question continues a free pair without @, within budget',async()=>{
  const id=engine.createAndStartRun({title:'question',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const a='deepseek-web-ocean', b='doubao-web-sand';
  for(const [key,model] of [[a,'Ocean'],[b,'Sand']]) agentHub.join({id:key,roomId:id,model,trigger:{type:'manual'}});
  const get=()=>engine.getRun(id);
  const take=async(key:string,content:string)=>{
    await waitForRun(get,()=>!!agentHub.getAgent(key)?.activeTaskId,5000);
    const task=agentHub.pullPendingTask(key)!;
    assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content}));
    return task.prompt;
  };
  const send=(autoRelayMaxRounds:number)=>engine.sendChatMessage(id,{content:'你两说说话',conversationMode:'free',targetProviderIds:[a,b],autoRelayMaxRounds});
  await send(2);
  await take(b,'Ocean，你平时喜欢聊点什么话题？');
  await take(a,'@Sand 你先接吧。');
  await take(b,'我喜欢听别人讲故事。你有没有遇到过这种情况？');
  assert.match(await take(a,'有。你呢？'),/你有没有遇到过这种情况/);
  const done=await waitForRun(get,r=>r.status==='idle',5000);
  assert.equal(done.messages.at(-1)?.relayEnd,'limit');
  await send(0);
  await take(a,'你呢？');
  await take(b,'你觉得呢？');
  assert.equal((await waitForRun(get,r=>r.status==='idle',5000)).messages.at(-1)?.relayEnd,'off');
  await send(3);
  await take(a,'好。');
  await take(b,'用户，你觉得呢？');
  assert.equal((await waitForRun(get,r=>r.status==='idle',5000)).messages.at(-1)?.relayEnd,'quiet');
});

test('a follow-up statement does not bury an earlier unseen question or trigger duplicate calls',async()=>{
  const id=engine.createAndStartRun({title:'overlap',requirement:'',repoPath:tmpRoot,executionMode:'real',startWorkflow:false}).id;
  const a='deepseek-web-water',b='doubao-web-fire';
  for(const [key,model] of [[a,'Water'],[b,'Fire']]) agentHub.join({id:key,roomId:id,model,trigger:{type:'manual'}});
  const get=()=>engine.getRun(id);
  const pull=async(key:string)=>{
    await waitForRun(get,()=>!!agentHub.getAgent(key)?.activeTaskId,5000);
    return agentHub.pullPendingTask(key)!;
  };
  await engine.sendChatMessage(id,{content:'你两继续聊',conversationMode:'free',targetProviderIds:[a,b],autoRelayMaxRounds:4});
  const [first,second]=await Promise.all([pull(a),pull(b)]);
  const reply=(key:string,task:typeof first,content:string)=>assert.ok(agentHub.submitReply(key,{taskId:task.taskId,content}));
  reply(a,first,'@Fire 你见过吗？');
  await waitForRun(get,r=>r.messages.some(m=>m.content.includes('你见过吗')&&m.status==='done'),5000);
  reply(b,second,'背景'.repeat(900)+'你会先追问，还是直接把可能性摆出来？');
  const extra=await pull(b);
  assert.match(extra.prompt,/你见过吗/);
  reply(b,extra,'你这个区分挺关键的。');
  const answer=await pull(a);
  assert.match(answer.prompt,/你会先追问/);
  assert.match(answer.prompt,/你这个区分/);
  reply(a,answer,'我会先追问。');
  const done=await waitForRun(get,r=>r.status==='idle',5000);
  assert.equal(done.messages.filter(m=>m.role==='assistant').length,4);
  assert.equal(done.messages.at(-1)?.relayEnd,'quiet');
});
