import {tmpRoot,waitForRun,fakeProvider} from './helpers.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {engine} from '../server/engine.js';
import {saveProviders,saveUploadedFile} from '../server/store.js';
import {agentHub} from '../server/agentHub.js';
import {archiveText,binaryParts} from '../server/portableFiles.js';
import {searchWorkspace} from '../server/workspaceSearch.js';
import {proposals} from '../shared/editProposals.js';
import {applySuggestedEdits} from '../server/applySuggestedEdit.js';

const base=path.join(__dirname,'fixtures/shipping-v1');
const task=fs.readFileSync(path.join(base,'task.txt'),'utf8').trim();
const edits=[
  {file:'src/fee.json',before:'{"thresholdFen":10000,"feeFen":600}',after:'{"thresholdFen":9900,"feeFen":800}'},
  {file:'src/banner.json',before:'满100元免运费，未满收6元',after:'满99元免运费，未满收8元'}
];
const answer=['蓝色菱形 A=800 B=0 C=0',...edits.flatMap(e=>['```workspace-edit',JSON.stringify(e),'```'])].join('\n');
const capture=path.join(tmpRoot,'stdin.txt'),reply=path.join(tmpRoot,'reply.txt');
fs.writeFileSync(reply,answer);
saveProviders([
  fakeProvider('shipping-cli','ok','',{args:[path.join(__dirname,'fixtures/shipping-cli.mjs'),capture,reply]}),
  fakeProvider('shipping-api','ok','',{connectionType:'openai_api',model:'fixture',apiBaseUrl:'http://127.0.0.1:1/v1',apiKey:'fixture'})
]);

async function shippingFiles(room:string,root:string){
    const found=await searchWorkspace(root,'100',new Set(),()=>false);
    assert.deepEqual(found.files.map(f=>f.relPath).sort(),['src/banner.json','src/fee.json']);
    const attachments=[];
    const originals=new Map<string,Buffer>();
    for(const name of ['badge.png','rules.docx','orders.csv','tree.txt',...edits.map(e=>e.file)]){
      const local=name.startsWith('src/');
      const data=name==='tree.txt'?Buffer.from(found.files.map(f=>f.relPath).sort().join('\n')):fs.readFileSync(path.join(local?root:base,name));
      const {savedPath,storedName}=saveUploadedFile(room,path.basename(name),data);
      originals.set(savedPath,data);
      const textContent=name.endsWith('.png')?undefined:name.endsWith('.docx')?await archiveText(name,data):data.toString();
      attachments.push({id:'att_'+attachments.length,name:path.basename(name),size:data.length,savedPath,
        mimeType:name.endsWith('.png')?'image/png':name.endsWith('.docx')?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'text/plain',
        workspaceFile:local?name:undefined,textContent,url:'/api/runs/'+room+'/uploads/'+encodeURIComponent(storedName)});
    }
    return {attachments,originals};
}

for(const id of ['shipping-cli','shipping-api','doubao-web-shipping','deepseek-web-shipping','doubao-desktop-local']){
  test('Shipping V1 / '+id+' / offline transport and guarded write',async t=>{
    const root=path.join(tmpRoot,id);
    fs.cpSync(path.join(base,'workspace'),root,{recursive:true});
    fs.writeFileSync(path.join(root,'unshared.txt'),'unshared');
    const run=engine.createAndStartRun({title:'Shipping V1',repoPath:root,requirement:'',executionMode:'real',startWorkflow:false});
    const web=id.includes('-web-'),desktop=id==='doubao-desktop-local';
    const member=desktop?'豆包 (桌面版)':web?'网页测试':id;
    if(web||desktop)agentHub.join({id,model:member,roomId:run.id,trigger:{type:'manual'}});
    const {attachments,originals}=await shippingFiles(run.id,root);
    const image=fs.readFileSync(path.join(base,'badge.png')).toString('base64');
    let prompt='',requests=0;
    t.mock.method(globalThis,'fetch',async(url:string,options:RequestInit)=>{
      assert.equal(id,'shipping-api');
      assert.ok(String(url).startsWith('http://127.0.0.1:1/'));
      requests++;
      const body=JSON.parse(String(options.body));
      assert.ok(JSON.stringify(body).includes(image));
      prompt=body.messages.at(-1).content.find((c:{type:string})=>c.type==='text').text;
      return Response.json({choices:[{message:{content:answer}}]});
    });
    t.mock.method(agentHub,'dispatchTask',async(...args:Parameters<typeof agentHub.dispatchTask>)=>{
      requests++;
      assert.equal(args[0],id);
      prompt=args[1].prompt;
      if(web)assert.equal(binaryParts(run.id,args[1].webFiles||[])[0].data,image);
      if(desktop)assert.equal(args[2]?.desktopMode,'work');
      return answer;
    });
    await engine.sendChatMessage(run.id,{content:'@'+member+' '+task,targetProviderIds:[id],desktopMode:'work',attachments});
    const finished=await waitForRun(()=>engine.getRun(run.id),r=>r.status==='idle',10000);
    const replies=finished.messages.filter(m=>m.role==='assistant');
    assert.equal(replies.length,1);
    const msg=replies[0];
    assert.equal(msg.status,'done',msg.content.slice(0,180));
    if(id==='shipping-cli')prompt=fs.readFileSync(capture,'utf8');
    assert.equal(requests,id==='shipping-cli'?0:1);
    assert.ok(prompt.includes(task));
    if(web||id==='shipping-api'){assert.ok(!prompt.includes(tmpRoot));assert.ok(!prompt.includes('unshared.txt'))}
    else for(const [file,data] of originals){
      assert.ok(prompt.includes(file));
      assert.deepEqual(fs.readFileSync(file),data);
    }
    if(!desktop)for(const piece of ['满99元','B,9900','src/fee.json','src/banner.json',...edits.map(e=>e.before)])
      assert.ok(prompt.includes(piece),piece);
    assert.deepEqual(proposals(msg.content),edits);
    const changes=proposals(msg.content).map(e=>({file:e.file,preview:JSON.stringify([e])}));
    const fee=path.join(root,'src/fee.json'),banner=path.join(root,'src/banner.json');
    const old=fs.readFileSync(banner,'utf8');
    assert.equal(fs.readFileSync(fee,'utf8').trim(),edits[0].before);
    fs.writeFileSync(banner,old.replace('100','101'));
    assert.throws(()=>applySuggestedEdits(finished,msg.id,changes),/变化/);
    assert.equal(fs.readFileSync(fee,'utf8').trim(),edits[0].before);
    assert.equal(fs.readFileSync(banner,'utf8'),old.replace('100','101'));
    fs.writeFileSync(banner,old);
    applySuggestedEdits(finished,msg.id,changes);
    const policy=JSON.parse(fs.readFileSync(fee,'utf8'));
    const amounts=fs.readFileSync(path.join(base,'orders.csv'),'utf8').trim().split('\n').slice(1).map(line=>Number(line.split(',')[1]));
    assert.deepEqual(amounts.map(n=>n>=policy.thresholdFen?0:policy.feeFen),[800,0,0]);
    assert.equal(JSON.parse(fs.readFileSync(banner,'utf8')).text,edits[1].after);
    assert.throws(()=>applySuggestedEdits(finished,msg.id,changes),/变化/);
  });
}

test('Shipping V1 / five recipients, guarded competing edits and ordered cross-source review',async t=>{
    const root=path.join(tmpRoot,'group');
    fs.cpSync(path.join(base,'workspace'),root,{recursive:true});
    const run=engine.createAndStartRun({title:'Shipping V1 group',repoPath:root,requirement:'',executionMode:'real',startWorkflow:false});
    const desk='doubao-desktop-local',web='doubao-web-group',deep='deepseek-web-group',observer='doubao-web-observer';
    const cli='shipping-cli',api='shipping-api';
    for(const [id,model] of [[desk,'豆包 (桌面版)'],[web,'Leader'],[deep,'Reviewer'],[observer,'Observer']])
      agentHub.join({id,model,roomId:run.id,trigger:{type:'manual'}});
    const {attachments}=await shippingFiles(run.id,root);
    const image=fs.readFileSync(path.join(base,'badge.png')).toString('base64');
    const calls:string[]=[];
    let review=false;
    const turns=new Map<string,string>();
    t.mock.method(globalThis,'fetch',async(url:string,opts:RequestInit)=>{
      assert.ok(String(url).startsWith('http://127.0.0.1:1/'));
      const body=String(opts.body);
      calls.push(api);
      turns.set(api,body);
      assert.equal(body.includes(image),!review);
      return Response.json({choices:[{message:{content:review?'API_REVIEW_B0':answer}}]});
    });
    t.mock.method(agentHub,'dispatchTask',async(...args:Parameters<typeof agentHub.dispatchTask>)=>{
      const [id,job]=args;
      calls.push(id);
      turns.set(id,job.prompt);
      if(review)return id===web?'WEB_RULE_9900':'REVIEW_COMPLETE';
      if(id===desk)assert.ok(job.prompt.includes(attachments[0].savedPath));
      else assert.equal(binaryParts(run.id,job.webFiles||[])[0].data,image);
      return answer+'\n@Observer';
    });
    const send=async(ids:string[],content:string)=>{
      await engine.sendChatMessage(run.id,{content,targetProviderIds:ids,conversationMode:'ordered',
        desktopMode:'work',autoRelayMaxRounds:review?0:2,attachments:review?[]:attachments});
      const result=await waitForRun(()=>engine.getRun(run.id),r=>r.status==='idle',15000);
      const last=result.messages.filter(m=>m.role==='user').at(-1)!;
      const responses=result.messages.filter(m=>m.role==='assistant'&&m.replyTo===last.id);
      assert.deepEqual(responses.map(m=>m.senderId).sort(),[...ids].sort());
      for(const m of responses)assert.equal(m.status,'done',m.content.slice(0,140));
      return responses;
    };
    const replies=await send([desk,web,deep,cli,api],'@豆包 (桌面版) '+task);
    assert.deepEqual([...calls].sort(),[desk,web,deep,api].sort());
    for(const prompt of [...turns.values(),fs.readFileSync(capture,'utf8')])assert.ok(prompt.includes(task));
    const changes=edits.map(e=>({file:e.file,preview:JSON.stringify([e])}));
    const current=engine.getRun(run.id)!;
    applySuggestedEdits(current,replies.find(m=>m.senderId===web)!.id,changes);
    assert.throws(()=>applySuggestedEdits(current,replies.find(m=>m.senderId===api)!.id,changes),/变化/);
    review=true;calls.length=0;turns.clear();
    fs.writeFileSync(reply,'CLI_CHECK_A800');
    await send([web,cli,api,deep],'轮流核对本次运费，按顺序补充。');
    assert.deepEqual(calls,[web,api,deep]);
    assert.match(fs.readFileSync(capture,'utf8'),/WEB_RULE_9900/);
    assert.match(turns.get(api)!,/CLI_CHECK_A800/);
    assert.match(turns.get(deep)!,/API_REVIEW_B0/);
    assert.ok(!turns.has(observer)&&!turns.has(desk));
});

import {personalBot,botUrl} from '../server/personalBot.js';
import {createServer} from 'node:http';
import {agentSource} from '../shared/memberSource.js';
test('Shipping V1 / direct personal assistant receives only selected excerpts; no broadcast, paths, or redirect',async t=>{
  const root=path.join(tmpRoot,'personal');
  fs.cpSync(path.join(base,'workspace'),root,{recursive:true});
  const run=engine.createAndStartRun({title:'Shipping V1 bot',repoPath:root,requirement:'',executionMode:'real',startWorkflow:false});
  const received:string[]=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const c of req)body+=c;
    received.push(body);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({reply:answer}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close()});
  const addr=server.address();
  assert.ok(addr&&typeof addr!=='string');
  const {agent}=agentHub.join(personalBot(run.id,'DemoBot','http://127.0.0.1:'+addr.port+'/chat'));
  assert.equal(agentSource(agent),'api');
  assert.equal(agentSource(personalBot(run.id,'SmallBot')),'manual');
  assert.throws(()=>botUrl('https://example.com/chat'));
  assert.throws(()=>botUrl('http://127.0.0.1:4310/api'));
  assert.throws(()=>botUrl('http://127.0.0.1:9000/chat?token=x'));
  const {attachments}=await shippingFiles(run.id,root);
  const targetProviderIds=[agent.id];
  const content='@'+agent.name+' '+task;
  await assert.rejects(engine.sendChatMessage(run.id,{targetProviderIds,content,attachments}),/单独/);
  await assert.rejects(engine.sendChatMessage(run.id,{targetProviderIds,content:'@全员 test'}),/单独/);
  await engine.sendChatMessage(run.id,{targetProviderIds,content,attachments:attachments.slice(1)});
  const finished=await waitForRun(()=>engine.getRun(run.id),r=>r.status==='idle',5000);
  assert.equal(received.length,1);
  const sent=JSON.parse(received[0]);
  assert.deepEqual(Object.keys(sent),['prompt']);
  assert.ok(sent.prompt.includes('满99元')&&!sent.prompt.includes(tmpRoot));
  assert.equal(finished.messages.at(-1)?.content,answer);
});

import {openGateway} from '../server/cloudGateway.js';
import {roomDispatch} from '../server/cloudAssistant.js';

for(const auto of [false,true])test('Shipping V1 / cloud delegation / '+(auto?'automatic':'review'),async t=>{
  fs.writeFileSync(reply,answer);
  const root=path.join(tmpRoot,'cloud-'+auto);
  fs.cpSync(path.join(base,'workspace'),root,{recursive:true});
  const run=engine.createAndStartRun({title:'Shipping V1 cloud',repoPath:root,requirement:'',executionMode:'real',startWorkflow:false});
  const member={id:'shipping-cli',name:'shipping-cli',manual:false};
  const gateway=await openGateway([member],auto,roomDispatch(run.id,'Demo'));
  t.after(()=>gateway.close());
  const send=(route:string,body?:object,key=gateway.token)=>fetch('http://127.0.0.1:'+gateway.port+route,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send('/members',undefined,'wrong')).status,403);
  assert.equal((await send('/api/runs')).status,404);
  assert.equal((await send('/mcp')).status,404);
  const request={key:'ship-v1',memberId:member.id,text:task};
  assert.equal((await send('/tasks',{...request,memberId:'shipping-api'})).status,400);
  const {id}=await (await send('/tasks',request)).json();
  assert.ok(id);
  assert.equal((await (await send('/tasks',request)).json()).id,id);
  assert.equal((await send('/tasks',{...request,text:'other'})).status,409);
  if(!auto){
    assert.equal(gateway.snapshot().jobs[0].status,'pending');
    assert.equal(run.messages.filter(m=>m.role==='assistant').length,0);
    await gateway.decide(id,'approve');
    await assert.rejects(gateway.decide(id,'approve'));
  }
  const finished=await waitForRun(()=>engine.getRun(run.id),r=>r.status==='idle',10000);
  assert.equal(finished.messages.filter(m=>m.role==='assistant').length,1,JSON.stringify(gateway.snapshot()));
  assert.ok(fs.readFileSync(capture,'utf8').includes(task));
  const read=async()=> (await send('/tasks/'+id)).json();
  if(!auto){
    assert.deepEqual(await read(),{id,status:'review'});
    await gateway.decide(id,'share');
  }
  assert.deepEqual(await read(),{id,status:'done',result:answer});
  gateway.close();
  await assert.rejects(read());
});
test('Shipping V1 / desktop always requires approval and refusal sends nothing',async t=>{
  const g=await openGateway([{id:'desktop',name:'desktop',manual:true}],true,{messages:()=>[],send:async()=>{assert.fail('unexpected dispatch')}});
  t.after(()=>g.close());
  const r=await fetch('http://127.0.0.1:'+g.port+'/tasks',{method:'POST',headers:{Authorization:'Bearer '+g.token,'Content-Type':'application/json'},body:JSON.stringify({key:'one',memberId:'desktop',text:task})});
  const {id,status}=await r.json();
  assert.equal(status,'pending');
  await g.decide(id,'deny');
  assert.equal(g.snapshot().jobs[0].status,'denied');
});
