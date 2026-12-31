import {fakeProvider,tmpRoot,waitForRun} from './helpers.js';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {test,type TestContext} from 'node:test';
import type {ChatMessage} from '../shared/types.js';
import {DispatchRefused,openGateway,type Dispatcher} from '../server/cloudGateway.js';
import {mountCloud,roomDispatch} from '../server/cloudAssistant.js';
import {engine} from '../server/engine.js';
import {saveProviders} from '../server/store.js';

const selected={id:'member',name:'Member',manual:false,canEdit:true};
const task=(key:string,text='Check the sample')=>({key,memberId:selected.id,text});

function conversation(){
  const messages:ChatMessage[]=[];
  let count=0;
  const message=(p:Partial<ChatMessage>&Pick<ChatMessage,'id'|'role'|'senderId'|'content'>):ChatMessage=>({
    senderName:'fixture',accentColor:'#000',logs:[],status:'done',createdAt:new Date().toISOString(),...p,
  });
  const dispatch:Dispatcher={
    messages:()=>messages,
    send:async(m,text,valid)=>{
      assert.equal(valid(),true);
      const turn='turn-'+(++count);
      messages.push(message({id:turn,role:'user',senderId:'human',content:text}));
      messages.push(message({id:'reply-'+count,role:'assistant',senderId:m.id,replyTo:turn,content:'reply '+count}));
      return turn;
    },
  };
  return {messages,dispatch,count:()=>count};
}

function remote(g:{port:number;token:string}){
  return (url:string,body?:unknown,headers:Record<string,string>={})=>fetch('http://127.0.0.1:'+g.port+url,{
    method:body===undefined?'GET':'POST',
    headers:{Authorization:'Bearer '+g.token,'Content-Type':'application/json',...headers},
    body:body===undefined?undefined:JSON.stringify(body),
  });
}

test('cloud gateway deduplicates concurrent task retries and rejects conflicting use of a key',async t=>{
  const fixture=conversation();
  const g=await openGateway([selected],true,fixture.dispatch);
  t.after(()=>g.close());
  const send=remote(g);
  const responses=await Promise.all(Array.from({length:8},()=>send('/tasks',task('one'))));
  assert.equal(responses.filter(res=>res.status===202).length,1);
  const jobs=await Promise.all(responses.map(res=>res.json()));
  assert.equal(new Set(jobs.map(j=>j.id)).size,1);
  assert.equal(fixture.count(),1);
  assert.equal((await send('/tasks',task('one','different'))).status,409);
  assert.deepEqual(await (await send('/tasks/'+jobs[0].id)).json(),{id:jobs[0].id,status:'done',result:'reply 1'});
});

test('local consent cannot share a changed preview, and retracting a shared reply blocks further reads',async t=>{
  const fixture=conversation();
  const g=await openGateway([selected],false,fixture.dispatch);
  t.after(()=>g.close());
  const send=remote(g);
  const {id}=await (await send('/tasks',task('one'))).json();
  assert.equal(fixture.count(),0);
  await g.decide(id,'approve');
  const rendered=g.snapshot().jobs.find(j=>j.id===id);
  assert.equal(rendered?.result,'reply 1');
  assert.deepEqual(await (await send('/tasks/'+id)).json(),{id,status:'review'});
  // This reply no longer matches the user's preview.
  fixture.messages[1].content='material not in the preview';
  await assert.rejects(g.decide(id,'share'),/任务状态已变化/);
  assert.deepEqual(await (await send('/tasks/'+id)).json(),{id,status:'failed'});
  assert.equal(g.snapshot().jobs.find(j=>j.id===id)?.result,undefined);

  const second=await (await send('/tasks',task('two'))).json();
  await g.decide(second.id,'approve');
  await g.decide(second.id,'share');
  assert.equal((await (await send('/tasks/'+second.id)).json()).result,'reply 2');
  fixture.messages[2].retracted=true;
  assert.deepEqual(await (await send('/tasks/'+second.id)).json(),{id:second.id,status:'failed'});
});

test('a lost dispatch acknowledgement freezes new keys without ever replaying an accepted job',async t=>{
  let sends=0,finish!:(turn:string)=>void,isDispatchValid!:()=>boolean;
  const delayed:Dispatcher={
    messages:()=>[],
    send:async(_member,_text,valid)=>{
      sends++;
      isDispatchValid=valid;
      return new Promise(resolve=>{finish=resolve});
    },
  };
  const g=await openGateway([selected],true,delayed,{acknowledgementMs:20});
  t.after(()=>g.close());
  const send=remote(g);
  const {id}=await (await send('/tasks',task('one'))).json();
  await delay(30);
  assert.equal(isDispatchValid(),false,'a late connector must not start work after the acknowledgement deadline');
  assert.deepEqual(await (await send('/tasks/'+id)).json(),{id,status:'unknown'});
  finish('late-receipt');
  assert.deepEqual(await (await send('/tasks',task('one'))).json(),{id,status:'unknown'});
  assert.equal((await send('/tasks',task('new-key'))).status,409);
  assert.equal(sends,1);
});

test('a confirmed refusal before dispatch differs from an error with uncertain side effects',async t=>{
  let calls=0;
  const g=await openGateway([selected],true,{
    messages:()=>[],
    send:async()=>{
      if(++calls===1)throw new DispatchRefused('会话忙碌，未派单');
      throw Error('internal provider detail');
    },
  });
  t.after(()=>g.close());
  const send=remote(g);
  const first=await (await send('/tasks',task('one'))).json();
  assert.deepEqual(await (await send('/tasks/'+first.id)).json(),{id:first.id,status:'failed'});
  assert.match(g.snapshot().jobs[0].error||'',/未派单/);
  const second=await (await send('/tasks',task('two'))).json();
  assert.deepEqual(await (await send('/tasks/'+second.id)).json(),{id:second.id,status:'unknown'});
  assert.doesNotMatch(g.snapshot().jobs[1].error||'',/internal provider detail/);
  assert.equal((await send('/tasks',task('three'))).status,409);
  assert.equal(calls,2);
});

test('expiry closes the standalone listener and invalidates approvals without polling',async t=>{
  let reason='';
  let ended!:()=>void;
  const closed=new Promise<void>(resolve=>{ended=resolve});
  const g=await openGateway([selected],false,conversation().dispatch,{sessionMs:50,onClose:r=>{reason=r;ended()}});
  t.after(()=>g.close());
  // Keep a real timer active while waiting for the unref'ed session timer.
  await Promise.race([closed,delay(1500).then(()=>assert.fail('gateway did not expire'))]);
  assert.equal(reason,'expired');
  assert.equal(g.active(),false);
  await assert.rejects(g.decide('unused','approve'),/连接已过期/);
  await assert.rejects(remote(g)('/members'));
});

test('cloud gateway authenticates before billing its request budget and returns Retry-After',async t=>{
  const g=await openGateway([selected],false,conversation().dispatch,{requestsPerMinute:2});
  t.after(()=>g.close());
  const send=remote(g);
  assert.equal((await send('/members',undefined,{Authorization:'Bearer wrong'})).status,403);
  assert.equal((await send('/members',undefined,{Origin:'http://localhost:4310'})).status,403);
  assert.equal((await send('/members')).status,200);
  assert.equal((await send('/members')).status,200);
  const limited=await send('/members');
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get('retry-after'))>0);
});

type TunnelDeps=NonNullable<Parameters<typeof mountCloud>[1]>;
async function localPanel(t:TestContext,deps:TunnelDeps){
  const app=express();
  app.use(express.json());
  mountCloud(app,deps);
  const server=createServer(app);
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{app.locals.closeCloud();server.close();server.closeAllConnections()});
  const addr=server.address();
  assert.ok(addr&&typeof addr!=='string');
  const call=(action:string,body:object)=>fetch('http://127.0.0.1:'+addr.port+'/api/cloud/'+action,{
    method:'POST',headers:{'Content-Type':'application/json','X-Relay-UI':'1',Origin:'http://localhost:4310'},body:JSON.stringify(body),
  });
  return {call,close:()=>app.locals.closeCloud()};
}

function pilotRoom(){
  saveProviders([fakeProvider(selected.id,'ok','')]);
  return engine.createAndStartRun({title:'Isolated cloud pilot',repoPath:tmpRoot,requirement:'',executionMode:'real',startWorkflow:false});
}

test('shutting down during tunnel preparation aborts it before the listener can be exposed',async t=>{
  const room=pilotRoom();
  let reached!:(signal:AbortSignal)=>void;
  const started=new Promise<AbortSignal>(resolve=>{reached=resolve});
  let connections=0;
  const panel=await localPanel(t,{
    binary:async(_,signal)=>{
      assert.ok(signal);
      reached(signal);
      await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
      return 'test-connector';
    },
    connect:()=>{connections++;throw Error('unexpected connection')},
  });
  const start=panel.call('start',{room:room.id,ids:[selected.id],name:'Pilot',auto:false});
  const signal=await started;
  assert.equal(signal.aborted,false);
  panel.close();
  assert.equal(signal.aborted,true);
  assert.equal((await start).status,400);
  assert.equal(connections,0);
  assert.deepEqual(await (await panel.call('status',{room:room.id})).json(),{other:false});
});

test('changed member routing cannot inherit consent and changed room scope revokes the invitation',async t=>{
  const room=pilotRoom();
  const priorMessages=room.messages.length;
  let port=0,stops=0;
  const panel=await localPanel(t,{
    binary:async()=> 'test-connector',
    connect:(_,targetPort)=>{
      port=targetPort;
      return {url:Promise.resolve('https://pilot.example.invalid'),stop:()=>{stops++}};
    },
  });
  const start=await panel.call('start',{room:room.id,ids:[selected.id],name:'Pilot',auto:false});
  assert.equal(start.status,200,await start.clone().text());
  const {session}=await start.json();
  const request={room:room.id,session};
  const {token}=await (await panel.call('invite',request)).json();
  const send=remote({port,token});
  const {id}=await (await send('/tasks',task('one'))).json();
  saveProviders([fakeProvider(selected.id,'ok','',{model:'different'})]);
  const approved=await panel.call('approve',{...request,id});
  assert.equal(approved.status,200);
  assert.deepEqual(await (await send('/tasks/'+id)).json(),{id,status:'failed'});
  assert.equal(room.messages.length,priorMessages,'changed provider was not dispatched');

  room.repoPath=tmpRoot+'/changed';
  assert.deepEqual(await (await panel.call('status',{room:room.id})).json(),{other:false});
  assert.equal(stops,1);
  await assert.rejects(send('/members'));
  assert.equal((await panel.call('invite',request)).status,400);
});

test('an invitation cannot carry its authorization to a different account or reasoning budget',async t=>{
  const room=pilotRoom();
  const base=fakeProvider(selected.id,'ok','',{
    connectionType:'openai_api',model:'fixture-model',apiBaseUrl:'https://model.example.invalid',
    apiKey:'fixture-account-a',thinkingLevel:'low',
  });
  saveProviders([base]);
  // Never call any model: only observe whether the integration tries handing off.
  const handoff=t.mock.method(engine,'sendChatMessage',async()=>room);
  let port=0;
  const panel=await localPanel(t,{
    binary:async()=>'test-connector',
    connect:(_,p)=>{port=p;return {url:Promise.resolve('https://pilot.example.invalid'),stop:()=>{}}},
  });
  const start=await panel.call('start',{room:room.id,ids:[selected.id],name:'Pilot',auto:false});
  assert.equal(start.status,200);
  const {session}=await start.json();
  const request={room:room.id,session};
  const {token}=await (await panel.call('invite',request)).json();
  const send=remote({port,token});
  for(const [key,change] of [['account',{apiKey:'fixture-account-b'}],['budget',{thinkingLevel:'max'}]] as const){
    saveProviders([base]);
    const posted=await send('/tasks',task(key));
    assert.equal(posted.status,202);
    const {id}=await posted.json();
    saveProviders([{...base,...change}]);
    assert.equal((await panel.call('approve',{...request,id})).status,200);
    assert.deepEqual(await (await send('/tasks/'+id)).json(),{id,status:'failed'});
    assert.equal(handoff.mock.callCount(),0,'consent change must be caught before engine dispatch');
  }
  assert.doesNotMatch(await (await send('/members')).text(),/fixture-account/);
});

test('room dispatch matches the new turn even when equivalent text was sent before',async t=>{
  const room=pilotRoom();
  const g=await openGateway([{...selected,name:selected.id}],true,roomDispatch(room.id,'Pilot'));
  t.after(()=>g.close());
  const send=remote(g);
  const text='Run the isolated sample \n\t';
  for(const key of ['first','second']){
    const posted=await send('/tasks',task(key,text));
    assert.equal(posted.status,202);
    const {id}=await posted.json();
    await waitForRun(()=>engine.getRun(room.id),run=>run.status==='idle');
    const finished=await (await send('/tasks/'+id)).json();
    assert.equal(finished.status,'done');
  }
  const turns=room.messages.filter(m=>m.role==='user');
  assert.equal(turns.length,2);
  assert.equal(turns[0].content,turns[1].content);
  assert.notEqual(turns[0].id,turns[1].id);
});
