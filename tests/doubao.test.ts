import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import { once } from 'node:events';
import { AgentHub } from '../server/agentHub.js';
import { mountDoubao } from '../server/doubao.js';

for(const site of ['doubao','deepseek'] as const) test(site+' pairing, settings, room isolation, FIFO, cancellation and disconnect', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-test-'));
  process.env.AGENT_WORKFLOW_DATA_DIR = dir;
  process.env.CHATROOM_BRIDGE_DIR = path.join(dir, 'bridge');
  const hub = new AgentHub();
  const app = express();
  app.use(express.json());
  const dispose = mountDoubao(app, hub, room => room === 'A', 'dist',site);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port + '/api/'+site+'/';
  let key = '';
  function post(action: string, fields = {}, route = 'extension') {
    return fetch(base + route, {method:'POST', headers:{'Content-Type':'application/json','X-Relay-UI':'1',Authorization:'Bearer '+key},
      body: JSON.stringify({action,...fields})});
  }
  try {
    assert.equal((await post('poll')).status,401);
    const { code } = await (await post('invite',{room:'A'},'control')).json() as {code:string};
    key = code.split('-')[1];
    const pair = await (await post('pair')).json() as {key:string};
    assert.equal((await post('pair')).status,401);
    key = pair.key;
    assert.ok((await post('availability',{phase:'login'})).ok);
    assert.equal(hub.listAgents().length,0);
    {
      assert.equal((await post('wake',{room:'B'},'control')).status,409);
      const waking = post('wake',{room:'A'},'control');
      let focus = '';
      for (let i=0;i<10 && !focus;i++) {
        await new Promise(resolve=>setTimeout(resolve,10));
        focus = ((await (await post('poll')).json()) as {focus:string}).focus;
      }
      assert.ok(focus);
      assert.ok((await post('focused',{id:focus})).ok);
      assert.deepEqual(await (await waking).json(),{focused:true});
    }
    assert.deepEqual(await (await post('poll')).json(),{waiting:true});
    assert.ok((await post('availability',{phase:'ready'})).ok);
    const readStatus = async () => (await (await post('status',{room:'A'},'control')).json()) as {ready:boolean;stale:boolean;closed:boolean};
    const clock = Date.now;
    const start = clock();
    try {
      // A hidden tab remains usable while the worker confirms its presence.
      for(let i=1;i<=15;i++){
        Date.now=()=>start+i*4000;
        await post('poll',{pageAlive:true});
        assert.equal((await readStatus()).ready,true);
      }
      const agent=hub.listAgents()[0].id;
      const waiting=assert.rejects(hub.dispatchTask(agent,{kind:'chat',roomId:'A',prompt:'pending',repoPath:dir}),/连接中断/);
      Date.now=()=>start+69000;
      assert.equal((await readStatus()).stale,true);
      await waiting;
      assert.equal(hub.getAgent(agent)?.busy,false);
      await post('poll');
      assert.equal((await readStatus()).ready,false);
      await post('poll',{pageAlive:true});
      assert.equal((await readStatus()).ready,true);
    } finally { Date.now = clock; }
    await post('availability',{phase:'login'});
    assert.equal((await readStatus()).ready,false);
    await post('availability',{phase:'ready'});
    const id = hub.listAgents()[0].id;
    const task = {kind:'chat' as const,roomId:'A',prompt:'中文\n第二行',recentHistory:'private',repoPath:'secret'};
    await assert.rejects(hub.dispatchTask(id,{...task,roomId:'B'}));
    await assert.rejects(hub.dispatchTask(id,{...task,kind:'workflow'}));
    if(site==='deepseek')hub.updateAgent(id,{thinkingLevel:'on'});
    else {
      assert.ok((await post('models',{models:['快速','深度思考']})).ok);
      assert.equal((await post('model',{room:'A',model:'unknown'},'control')).status,400);
      assert.ok((await post('model',{room:'A',model:'快速'},'control')).ok);
      await post('models',{models:[],current:'深度思考'});
      const observed=await readStatus() as {observed?:string;model?:string;models?:string[]};
      assert.equal(observed.observed,'深度思考');
      assert.equal(observed.model,'快速');
      assert.deepEqual(observed.models,['快速','深度思考']);
    }
    const first = hub.dispatchTask(id,task);
    const ac = new AbortController();
    const second = hub.dispatchTask(id,task,{signal:ac.signal});
    const job = await (await post('poll')).json() as {taskId:string};
    assert.deepEqual(job,{taskId:job.taskId,prompt:task.prompt,...(site==='deepseek'?{thinking:'on'}:{model:'快速'})});
    assert.deepEqual(await (await post('poll')).json(),{taskId:job.taskId});
    assert.ok((await post('check',job)).ok);
    assert.ok((await post('phase',{...job,phase:'verify'})).ok);
    assert.equal((await post('reply',{taskId:'wrong',content:'x'})).status,409);
    assert.equal((await readStatus()).ready,false);
    await post('phase',{...job,phase:'generating'});
    assert.equal((await readStatus()).ready,true);
    const answer = {taskId:job.taskId,content:'一\n二'};
    assert.ok((await post('reply',answer)).ok);
    assert.equal(await first,answer.content);
    assert.equal((await post('reply',answer)).status,409);
    const next = await (await post('poll')).json() as {taskId:string};
    assert.notEqual(next.taskId,job.taskId);
    ac.abort();
    await assert.rejects(second);
    assert.equal((await post('check',next)).status,409);
    const failure=assert.rejects(hub.dispatchTask(id,task),/消息未能发送/);
    const failedJob=await (await post('poll')).json() as {taskId:string};
    assert.equal((await post('sendFailed',{taskId:'old'})).status,409);
    assert.ok((await post('sendFailed',{taskId:failedJob.taskId})).ok);
    await failure;
    assert.equal(hub.getAgent(id)?.busy,false);
    const timeout=assert.rejects(hub.dispatchTask(id,task),/发送结果未知/);
    const pending=await (await post('poll')).json() as {taskId:string};
    for(const phase of ['posting','noReceipt']){
      assert.ok((await post('phase',{...pending,phase})).ok);
      assert.equal((await readStatus()).ready,true);
    }
    assert.equal((await post('phase',{taskId:'old',phase:'receiptTimeout'})).status,409);
    assert.ok((await post('phase',{...pending,phase:'receiptTimeout'})).ok);
    await timeout;
    assert.equal(hub.getAgent(id)?.busy,false);
    assert.equal((await readStatus()).ready,true);
    const active=assert.rejects(hub.dispatchTask(id,task),/网页已关闭/);
    const queued=assert.rejects(hub.dispatchTask(id,task),/网页已关闭/);
    const live=await (await post('poll')).json() as {taskId:string};
    assert.equal((await post('closed',{taskId:'old'})).status,409);
    assert.ok((await post('closed',{taskId:live.taskId})).ok);
    await Promise.all([active,queued]);
    assert.equal((await readStatus()).closed,true);
    assert.equal(hub.getAgent(id)?.busy,false);
    assert.equal((await post('reply',{taskId:live.taskId,content:'late'})).status,409);
    await assert.rejects(hub.dispatchTask(id,task),/网页未连接/);
    await post('availability',{phase:'ready'});
    assert.equal((await readStatus()).ready,true);
    await post('poll',{pageClosed:true});
    assert.equal((await readStatus()).ready,false);
    assert.ok((await post('disconnect')).ok);
    assert.equal(hub.isOnline(id),false);
    assert.equal((await post('poll')).status,401);
  } finally {
    dispose();
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
