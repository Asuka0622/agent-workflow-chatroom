import express from 'express';
import {randomBytes,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import type {ChatMessage} from '../shared/types.js';

export type Member={id:string;name:string;manual:boolean;canEdit?:boolean};
type Job={id:string;key:string;member:Member;text:string;status:'pending'|'running'|'review'|'done'|'failed'|'denied';turn?:string;result?:string;error?:string};
export type Dispatcher={
  send:(m:Member,text:string,valid:()=>boolean,edit:boolean)=>Promise<string>;
  messages:()=>ChatMessage[];
};

export async function openGateway(members:Member[],auto:boolean,dispatch:Dispatcher){
  const token=randomBytes(32).toString('base64url');
  const session=randomUUID();
  const jobs:Job[]=[];
  const expires=Date.now()+30*60_000;
  let closed=false,lastSeen=0;
  const active=()=>!closed&&Date.now()<expires;
  const refresh=()=>{
    for(const j of jobs){
      if(!j.turn||!['running','review'].includes(j.status))continue;
      const m=dispatch.messages().find(m=>m.role==='assistant'&&m.replyTo===j.turn&&m.senderId===j.member.id);
      if(m?.retracted||m?.status==='error'){j.status='failed';delete j.result}
      else if(m?.status==='done'){
        j.result=m.content.slice(0,32000);
        j.status=auto&&!j.member.manual?'done':'review';
      }
    }
  };
  async function execute(j:Job,edit=false){
    j.status='running';
    try{j.turn=await dispatch.send(j.member,j.text,active,edit)}
    catch(e){j.status='failed';j.error=e instanceof Error?e.message:'派单失败'}
  }
  const app=express();
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(!active()||req.get('Authorization')!=='Bearer '+token||req.get('Origin')){res.sendStatus(403);return}
    lastSeen=Date.now();refresh();next();
  });
  app.use(express.json({limit:'16kb'}));
  app.get('/members',(_,res)=>{res.json({members,expires,auto})});
  app.post('/tasks',(req,res)=>{
    const {key,memberId,text}=req.body||{};
    const member=members.find(m=>m.id===memberId);
    if(!member||typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(key)||typeof text!=='string'||!text.trim()||text.length>3000||
       /[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/.test(text)){
      res.sendStatus(400);return;
    }
    const existing=jobs.find(j=>j.key===key);
    if(existing){
      if(existing.member.id!==memberId||existing.text!==text){res.sendStatus(409);return}
      res.json({id:existing.id,status:existing.status});return;
    }
    if(!active()||jobs.length>=10||jobs.some(j=>j.status==='pending'||j.status==='running')){res.sendStatus(429);return}
    const j:Job={id:randomUUID(),key,member,text,status:'pending'};
    jobs.push(j);
    if(auto&&!member.manual)void execute(j);
    res.status(202).json({id:j.id,status:j.status});
  });
  app.get('/tasks/:id',(req,res)=>{
    const j=jobs.find(j=>j.id===req.params.id);
    if(!j){res.sendStatus(404);return}
    res.json({id:j.id,status:j.status,...(j.status==='done'?{result:j.result}:{})});
  });
  app.use((_err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{res.sendStatus(400)});
  const server=createServer(app);
  server.maxConnections=24;
  server.requestTimeout=15000;
  await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});
  const address=server.address();
  if(!address||typeof address==='string')throw Error('连接失败');
  function close(){if(closed)return;closed=true;server.close();server.closeAllConnections()}
  return {port:address.port,token,close,session,active,
    snapshot(){refresh();return {session,members,auto,expires,lastSeen,jobs}},
    async decide(id:string,action:string){
      refresh();
      const j=jobs.find(j=>j.id===id);
      if(!active()||!j)throw Error('任务已过期');
      if(action==='approve'&&j.status==='pending')await execute(j);
      else if(action==='edit'&&j.status==='pending'&&j.member.canEdit)await execute(j,true);
      else if(action==='share'&&j.status==='review')j.status='done';
      else if(action==='deny'&&(j.status==='pending'||j.status==='review'))j.status='denied';
      else throw Error('任务状态已变化');
    }};
}
