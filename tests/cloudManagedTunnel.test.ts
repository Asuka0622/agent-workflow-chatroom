import {fakeProvider,tmpRoot} from './helpers.js';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer,type Server} from 'node:http';
import {once} from 'node:events';
import {test,type TestContext} from 'node:test';
import {mountCloud} from '../server/cloudAssistant.js';
import {managedOrigin} from '../server/cloudTunnel.js';
import {createApp,startServer} from '../server/index.js';
import {engine} from '../server/engine.js';
import {saveProviders} from '../server/store.js';
import {MANAGED_GATEWAY_PORT} from '../shared/cloudTransport.js';

type Deps=NonNullable<Parameters<typeof mountCloud>[1]>;
async function listen(server:Server,port=0){
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const addr=server.address();
  assert.ok(addr&&typeof addr!=='string');
  return addr.port;
}
const noTunnel:Deps={
  binary:async()=>assert.fail('managed mode must never prepare a connector'),
  connect:()=>assert.fail('managed mode must never spawn a connector'),
};

async function fixture(t:TestContext,deps:Deps=noTunnel){
  // Fail before any network I/O if code under test ever tries to probe the configured URL.
  const original=globalThis.fetch;
  t.mock.method(globalThis,'fetch',(input:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    const u=new URL(input instanceof Request?input.url:String(input));
    assert.equal(u.hostname,'127.0.0.1','only loopback test requests are permitted');
    return original(input,init);
  });
  saveProviders([fakeProvider('fixture','ok','')]);
  const room=engine.createAndStartRun({title:'Managed local-only test',repoPath:tmpRoot,requirement:'',executionMode:'mock',startWorkflow:false}).id;
  const app=express();
  app.use(express.json());
  app.get('/api/main-only',(_req,res)=>res.json({fixture:true}));
  mountCloud(app,deps);
  const server=createServer(app);
  const port=await listen(server);
  t.after(()=>{app.locals.closeCloud();server.close();server.closeAllConnections()});
  const call=(action:string,body:Record<string,unknown>={},extraHeaders:Record<string,string>={})=>fetch('http://127.0.0.1:'+port+'/api/cloud/'+action,{
    method:'POST',headers:{Origin:'http://localhost:4310','Content-Type':'application/json','X-Relay-UI':'1',...extraHeaders},
    body:JSON.stringify({room,...body}),
  });
  const start=(body:Record<string,unknown>={})=>call('start',{ids:['fixture'],name:'External',auto:false,...body});
  const managed=(body:Record<string,unknown>={})=>start({transport:'managed',publicOrigin:'https://relay.example.org',ownsOrigin:true,...body});
  return {room,call,start,managed,port};
}

const local=(port:number,path:string,token:string,body?:unknown)=>fetch('http://127.0.0.1:'+port+path,{
  method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
  body:body===undefined?undefined:JSON.stringify(body),
});

test('managed URL is a canonical HTTPS DNS origin, never a URL to fetch or a connector credential',()=>{
  for(const url of ['https://relay.example.org','HTTPS://RELAY.EXAMPLE.ORG/'])assert.equal(managedOrigin(url),'https://relay.example.org');
  for(const bad of [null,'','https://localhost','https://client.localhost','https://a.local','https://127.1','https://0x7f000001',
    'https://[::1]','http://a.example.org','https://a:b@relay.example.org','https://@relay.example.org',
    'https://relay.example.org?', 'https://relay.example.org#','https://relay.example.org:443','https://relay.example.org/path',
    'https://relay.example.org/..','https://relay.example.org//','https://relay.example.org\\trick',
    'https://%72elay.example.org','https://bad..org','https://-bad.org','https://bad-.org','https://a'.repeat(100),
    'https://relay.example.org\n','https://id.cfargotunnel.com'])assert.throws(()=>managedOrigin(bad));
});

test('managed session is listener-ready, not an authenticated invitation until the external receipt is checked',async t=>{
  const p=await fixture(t);
  const start=await p.managed();
  assert.equal(start.status,200,await start.clone().text());
  const s=await start.json(),session={session:s.session};
  const port=s.gatewayPort;
  assert.equal(port,MANAGED_GATEWAY_PORT);
  assert.notEqual(port,p.port);
  assert.equal(s.transport,'managed');
  assert.equal(s.routeConfirmed,false);
  assert.equal(s.starting,false);
  assert.equal(s.publicOrigin,'https://relay.example.org');
  assert.ok(!('token' in s)&&!('receipt' in s)&&!('check' in s));
  assert.equal((await p.call('invite',session)).status,400);
  assert.equal((await p.call('confirm',{...session,receipt:'000000000000'})).status,400);
  const {check}=await (await p.call('probe',session)).json();
  const task={key:'a',text:'Local fixture only',memberId:'fixture'};
  assert.equal((await local(port,'/tasks',check,task)).status,403);
  assert.equal((await local(port,'/members?x=1',check)).status,403);
  const receipt=await (await local(port,'/members',check)).json();
  assert.deepEqual(Object.keys(receipt),['receipt']);
  assert.match(receipt.receipt,/^[A-F0-9]{12}$/);
  assert.equal((await p.call('invite',session)).status,400,'seeing check traffic is not local confirmation');
  assert.equal((await p.call('confirm',{...session,...receipt},{Origin:'https://relay.example.org'})).status,403);
  assert.equal((await p.call('confirm',{...session,...receipt})).status,200);
  assert.equal((await local(port,'/members',check)).status,403,'probe credential is no longer valid');
  const invite=await (await p.call('invite',session)).json();
  assert.notEqual(invite.token,check);
  assert.equal(invite.url,s.publicOrigin);
  const members=await (await local(port,'/members',invite.token)).json();
  assert.deepEqual(members.members.map((m:{id:string})=>m.id),['fixture']);
  const remoteTask=await (await local(port,'/tasks',invite.token,task)).json();
  assert.equal(remoteTask.status,'pending');
  assert.deepEqual(await (await local(port,'/tasks/'+remoteTask.id,invite.token)).json(),{id:remoteTask.id,status:'pending'});
  assert.equal((await local(port,'/api/main-only',invite.token)).status,404);
  assert.equal((await local(port,'/api/cloud/approve',invite.token,session)).status,404);
  assert.equal((await local(port,'/mcp',invite.token)).status,404);
  assert.equal((await local(p.port,'/members',invite.token)).status,404);
  assert.equal((await p.call('deny',{...session,id:remoteTask.id})).status,200);
  assert.equal((await (await local(port,'/tasks/'+remoteTask.id,invite.token)).json()).status,'denied');
  assert.equal((await p.call('stop',session)).status,200);
  await assert.rejects(local(port,'/members',invite.token));

  const next=await (await p.managed()).json();
  assert.equal(next.gatewayPort,port);
  assert.notEqual(next.session,s.session);
  assert.equal(next.routeConfirmed,false);
  assert.equal((await p.call('confirm',{session:next.session,...receipt})).status,400);
  assert.equal((await local(port,'/members',check)).status,403);
  assert.equal((await local(port,'/members',invite.token)).status,403);
  assert.equal((await p.call('invite',session)).status,400);
});

test('managed setup fails closed on missing consent, unsupported mode, bad origin, or occupied port; app rejects that port',async t=>{
  const p=await fixture(t);
  assert.equal((await p.managed({ownsOrigin:false})).status,400);
  assert.equal((await p.managed({transport:'custom'})).status,400);
  assert.equal((await p.managed({publicOrigin:'http://127.0.0.1:4310'})).status,400);
  await assert.rejects(startServer({port:MANAGED_GATEWAY_PORT}),/独立网关/);
  const busy=createServer(createApp());
  await listen(busy,MANAGED_GATEWAY_PORT);
  t.after(()=>{busy.close();busy.closeAllConnections()});
  assert.equal((await local(MANAGED_GATEWAY_PORT,'/api/runs','fixture-only')).status,404,'even a separately mounted app must not serve on the reserved port');
  const fail=await p.managed();
  assert.equal(fail.status,400);
  assert.match((await fail.json()).error,/已被占用/);
  assert.deepEqual(await (await p.call('status')).json(),{other:false});
});

test('managed expiry revokes probe and task handoff without checking the external origin',async t=>{
  const p=await fixture(t);
  const s=await (await p.managed()).json();
  const {check}=await (await p.call('probe',{session:s.session})).json();
  t.mock.method(Date,'now',()=>s.expires+1);
  assert.deepEqual(await (await p.call('status')).json(),{other:false});
  assert.equal((await p.call('invite',{session:s.session})).status,400);
  await assert.rejects(local(s.gatewayPort,'/members',check));
});

test('default Quick Tunnel stays ephemeral, uses only the gateway, and can cancel only its own preparation',async t=>{
  let port=0,stopped=0,startReady!:()=>void,retryReady!:()=>void,finish!:(url:string)=>void;
  const ready=new Promise<void>(resolve=>{startReady=resolve});
  const retried=new Promise<void>(resolve=>{retryReady=resolve});
  const p=await fixture(t,{
    binary:async()=> 'fixture-only',
    connect:(_file,targetPort)=>{
      port=targetPort;
      if(stopped)retryReady();else startReady();
      return {url:new Promise<string>(resolve=>{finish=resolve}),stop:()=>{stopped++;finish('https://aborted.example.org')}};
    },
  });
  const attempt='fixture-start-attempt-001';
  const starting=p.start({attempt});
  await ready;
  assert.notEqual(port,p.port); assert.notEqual(port,MANAGED_GATEWAY_PORT);
  assert.equal((await p.call('cancel',{attempt:'unrelated-start-attempt'})).status,400);
  assert.equal((await p.call('cancel',{attempt})).status,200);
  assert.equal((await starting).status,400);
  assert.equal(stopped,1);
  const retry=p.start();
  await retried;
  finish('https://quick-fixture.example.org');
  const s=await (await retry).json();
  assert.equal(s.transport,'quick');assert.equal(s.starting,false);
  const {token}=await (await p.call('invite',{session:s.session})).json();
  assert.equal((await local(port,'/api/main-only',token)).status,404);
  assert.equal((await local(port,'/members',token)).status,200);
  t.mock.method(Date,'now',()=>s.expires+1);
  assert.deepEqual(await (await p.call('status')).json(),{other:false});
  assert.equal(stopped,2);
});

import worker from '../docs/examples/cloud-vpc-worker.js';
test('optional Worker routes only protocol endpoints to one fixed VPC binding, suppressing redirects and private headers',async()=>{
  const requests:{target:string;init:RequestInit}[]=[];
  let upstream=Response.json({receipt:'fixture'});
  const env={RINNE_GATEWAY:{async fetch(target:string,init:RequestInit){
    requests.push({target,init});return upstream.clone();
  }}};
  const token='Bearer '+'d'.repeat(43);
  const call=(p:string,method='GET',headers:Record<string,string>={})=>worker.fetch(new Request('https://fixture.example.org'+p,{
    method,headers:{Authorization:token,Cookie:'private=value',...headers},...(method==='POST'?{body:'{}'}:{}),
  }),env);
  for(const p of ['/api/cloud/approve','/mcp','/members?to=http://test','/tasks/../api','//www.example.org','/tasks/nope','/'])assert.equal((await call(p)).status,404);
  assert.equal((await call('/members','GET',{Origin:'http://localhost:4310'})).status,403);
  assert.equal((await call('/members','GET',{Authorization:'Bearer short'})).status,403);
  assert.equal((await call('/tasks','POST')).status,415);
  assert.equal(requests.length,0);
  const list=await call('/members');assert.equal(list.status,200);assert.equal(list.headers.get('Cache-Control'),'no-store');
  assert.equal(requests[0].target,'http://127.0.0.1:'+MANAGED_GATEWAY_PORT+'/members');
  const sentHeaders=new Headers(requests[0].init.headers);
  assert.deepEqual([...sentHeaders.keys()],['authorization','cache-control']);
  assert.equal(sentHeaders.get('authorization'),token);
  assert.equal(requests[0].init.redirect,'manual');
  assert.equal((await call('/tasks','POST',{'Content-Type':'application/json'})).status,200);
  assert.equal(await new Response(requests[1].init.body).text(),'{}');
  upstream=new Response('private upstream error',{status:429,headers:{'Retry-After':'10','Set-Cookie':'private'}});
  const limited=await call('/tasks/12345678-abcd-abcd-abcd-123456789abc');
  assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'10');
  assert.equal(limited.headers.has('Set-Cookie'),false);assert.equal(await limited.text(),'');
  upstream=Response.redirect('https://redirect.example.org');
  const redirect=await call('/members');assert.equal(redirect.status,502);assert.equal(redirect.headers.has('Location'),false);
  upstream=new Response('<html>unexpected UI</html>',{headers:{'Content-Type':'text/html'}});
  assert.equal((await call('/members')).status,502);
});

test('optional Worker enforces actual body bytes before binding use and restricts the receipt capability',async()=>{
  const calls:RequestInit[]=[];
  const env={RINNE_GATEWAY:{async fetch(_url:string,init:RequestInit){calls.push(init);return Response.json({})}}};
  const auth=(size:number)=>'Bearer '+'a'.repeat(size);
  async function post(chunks:number[],size=43,declared?:number){
    let cancelled=false;
    const data=new ReadableStream<Uint8Array>({
      pull(controller){const n=chunks.shift();if(n===undefined)controller.close();else controller.enqueue(new Uint8Array(n))},
      cancel(){cancelled=true;},
    },{highWaterMark:0});
    const init={method:'POST',duplex:'half',body:data,headers:{Authorization:auth(size),'Content-Type':'application/json',
      ...(declared===undefined?{}:{'Content-Length':String(declared)})}};
    const res=await worker.fetch(new Request('https://fixture.invalid/tasks',init),env);
    return {status:res.status,cancelled};
  }
  assert.equal((await post([2],32)).status,403);
  assert.equal((await worker.fetch(new Request('https://fixture.invalid/tasks/12345678-abcd-abcd-abcd-123456789abc',
    {headers:{Authorization:auth(32)}}),env)).status,403);
  assert.deepEqual(await post([8192,8192,1]),{status:413,cancelled:true});
  assert.deepEqual(await post([16385],43,1),{status:413,cancelled:true});
  assert.deepEqual(await post([16385],43,16385),{status:413,cancelled:true});
  assert.equal(calls.length,0);
  assert.equal((await post([8192,8192])).status,200);
  assert.equal((await new Response(calls[0].body).arrayBuffer()).byteLength,16384);
  assert.equal((await worker.fetch(new Request('https://fixture.invalid/members',
    {headers:{Authorization:auth(32)}}),env)).status,200);
});
