import express from 'express';
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import type {ChatMessage} from '../shared/types.js';
import {MANAGED_GATEWAY_PORT} from '../shared/cloudTransport.js';

export type Member={id:string;name:string;manual:boolean;canEdit?:boolean};
type JobStatus='pending'|'running'|'review'|'done'|'failed'|'denied'|'unknown';
type Job={id:string;key:string;member:Member;text:string;status:JobStatus;turn?:string;
  replyId?:string;awaitingUntil?:number;result?:string;error?:string};
type CloseReason='disconnect'|'expired'|'scope';
type GatewayOptions={
  /** Revalidate local authorization without trusting any request data. */
  authorized?:()=>boolean;
  /** Managed sessions use a reserved fixed port and a separate reachability credential. */
  managed?:boolean;
  onClose?:(reason:CloseReason)=>void;
  sessionMs?:number;
  acknowledgementMs?:number;
  requestsPerMinute?:number;
};

/** Use only for dispatch refusals that occurred before handing work to the engine. */
export class DispatchRefused extends Error {}

export type Dispatcher={
  send:(m:Member,text:string,valid:()=>boolean,edit:boolean)=>Promise<string>;
  messages:()=>ChatMessage[];
};

const RESULT_LIMIT=32_000;
const UNCERTAIN='未确认本机任务状态。它可能已经执行，请先在原会话核对，不要重发。';

function preview(content:string){
  // Avoid exposing a malformed UTF-16 surrogate if the result exceeds the limit.
  const head=content.slice(0,RESULT_LIMIT);
  return head.length<content.length&&/[\uD800-\uDBFF]$/.test(head)?head.slice(0,-1):head;
}

export async function openGateway(members:Member[],auto:boolean,dispatch:Dispatcher,options:GatewayOptions={}){
  // Take an authorization snapshot instead of keeping the caller's mutable objects.
  const allowed=members.map(({id,name,manual,canEdit})=>({id,name,manual,canEdit}));
  const memberById=new Map(allowed.map(member=>[member.id,member]));
  const token=randomBytes(32).toString('base64url');
  const bearer=Buffer.from('Bearer '+token);
  const session=randomUUID();
  // The probe grants no task or member-list access. Local confirmation compares
  // what the intended external client actually received, without probing any URL.
  const checkToken=options.managed?randomBytes(24).toString('base64url'):undefined;
  const checkBearer=checkToken?Buffer.from('Bearer '+checkToken):undefined;
  const receipt=checkToken?randomBytes(6).toString('hex').toUpperCase():undefined;
  let checkSeen=false,routeConfirmed=false;
  const jobs=new Map<string,Job>();
  const byKey=new Map<string,Job>();
  const lifetime=options.sessionMs??30*60_000;
  const acknowledgementMs=options.acknowledgementMs??30_000;
  const requestsPerMinute=options.requestsPerMinute??120;
  const expires=Date.now()+lifetime;
  let closed=false,lastSeen=0,windowStart=0,requestCount=0;
  let expiryTimer:NodeJS.Timeout|undefined;

  function active(){
    if(closed)return false;
    if(Date.now()>=expires){close('expired');return false}
    if(options.authorized){
      try{if(options.authorized())return true}catch{/* Fail closed if scope cannot be checked. */}
      close('scope');
      return false;
    }
    return true;
  }

  function settle(j:Job,status:'failed'|'denied'|'unknown',error?:string){
    j.status=status;
    j.error=error;
    delete j.result;
  }

  function refresh(){
    const relevant=[...jobs.values()].filter(j=>['running','review','done'].includes(j.status));
    if(!relevant.length)return;
    const now=Date.now();
    const messages=relevant.some(j=>j.turn)?dispatch.messages():[];
    for(const j of relevant){
      if(!j.turn){
        if(j.awaitingUntil!==undefined&&now>=j.awaitingUntil)settle(j,'unknown',UNCERTAIN);
        continue;
      }
      const turn=messages.find(m=>m.id===j.turn&&m.role==='user');
      const reply=messages.find(m=>m.role==='assistant'&&m.replyTo===j.turn&&m.senderId===j.member.id);
      if(turn?.retracted||reply?.retracted||reply?.status==='error'){
        settle(j,'failed','回复已停止、失败或被撤回。请在原会话核对。');
        continue;
      }
      if(j.status==='review'||j.status==='done'){
        // A review is consent to the exact immutable preview, not to future edits
        // of the message. Revocation also blocks subsequent reads of a shared result.
        if(!turn||!reply||reply.id!==j.replyId||reply.status!=='done'||typeof reply.content!=='string'||preview(reply.content)!==j.result)
          settle(j,'failed','原会话中的回复已变化或不可用。未继续回传。');
        continue;
      }
      if(!turn||!reply){
        if(j.replyId||(j.awaitingUntil!==undefined&&now>=j.awaitingUntil))
          settle(j,'unknown',UNCERTAIN);
        continue;
      }
      if(j.replyId&&j.replyId!==reply.id){
        settle(j,'unknown',UNCERTAIN);
        continue;
      }
      j.replyId=reply.id;
      if(reply.status==='done'){
        if(typeof reply.content!=='string'){settle(j,'unknown',UNCERTAIN);continue}
        j.result=preview(reply.content);
        j.status=auto&&!j.member.manual?'done':'review';
      }
    }
  }

  async function execute(j:Job,edit=false){
    j.status='running'; // Reserve synchronously, before any I/O.
    const acknowledgementBy=Date.now()+acknowledgementMs;
    j.awaitingUntil=acknowledgementBy;
    try{
      const stillWaiting=()=>active()&&j.status==='running'&&Date.now()<acknowledgementBy;
      const turn=await dispatch.send({...j.member},j.text,stillWaiting,edit);
      if(!active()||j.status!=='running')return;
      if(!turn||Date.now()>=acknowledgementBy){settle(j,'unknown',UNCERTAIN);return}
      j.turn=turn;
      j.awaitingUntil=Date.now()+acknowledgementMs;
    }catch(e){
      if(!active()||j.status!=='running')return;
      if(e instanceof DispatchRefused&&Date.now()<acknowledgementBy)
        settle(j,'failed',e.message);
      else settle(j,'unknown',UNCERTAIN);
    }
  }

  const app=express();
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    const candidate=Buffer.from(req.get('Authorization')||'');
    if(req.get('Origin')===undefined && req.method==='GET' && req.originalUrl==='/members' &&
       checkBearer && !routeConfirmed && candidate.length===checkBearer.length && timingSafeEqual(candidate,checkBearer) && active()){
      checkSeen=true;
      res.json({receipt});return;
    }
    if(req.get('Origin')!==undefined||(options.managed&&!routeConfirmed)||
       candidate.length!==bearer.length||!timingSafeEqual(candidate,bearer)||!active()){
      res.sendStatus(403);return;
    }
    const now=Date.now();
    if(now-windowStart>=60_000){windowStart=now;requestCount=0}
    if(++requestCount>requestsPerMinute){
      res.set('Retry-After',String(Math.max(1,Math.ceil((60_000-(now-windowStart))/1000))));
      res.sendStatus(429);return;
    }
    lastSeen=now;
    next();
  });

  app.get('/members',(_,res)=>{res.json({members:allowed,expires,auto})});
  app.post('/tasks',(req,res,next)=>{
    if(!req.is('application/json')){res.sendStatus(415);return}
    next();
  },express.json({limit:'16kb',inflate:false}),(req,res)=>{
    // Body parsing is asynchronous; check again in case authorization expired
    // or the session was revoked while the request was being received.
    if(!active()){res.sendStatus(403);return}
    const {key,memberId,text}=req.body||{};
    const member=typeof memberId==='string'?memberById.get(memberId):undefined;
    if(!member||typeof key!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(key)||typeof text!=='string'||!text.trim()||text.length>3000||
       /[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/.test(text)){
      res.sendStatus(400);return;
    }
    refresh();
    const existing=byKey.get(key);
    if(existing){
      if(existing.member.id!==memberId||existing.text!==text){res.sendStatus(409);return}
      res.json({id:existing.id,status:existing.status});return;
    }
    // Do not let a different key bypass uncertainty about a previous send.
    if([...jobs.values()].some(j=>j.status==='unknown')){res.sendStatus(409);return}
    if(jobs.size>=10||[...jobs.values()].some(j=>j.status==='pending'||j.status==='running')){res.sendStatus(429);return}
    const j:Job={id:randomUUID(),key,member,text,status:'pending'};
    jobs.set(j.id,j);
    byKey.set(key,j);
    if(auto&&!member.manual)void execute(j);
    res.status(202).json({id:j.id,status:j.status});
  });

  app.get('/tasks/:id',(req,res)=>{
    const j=jobs.get(req.params.id);
    if(!j){res.sendStatus(404);return}
    refresh();
    res.json({id:j.id,status:j.status,...(j.status==='done'?{result:j.result}:{})});
  });
  app.use((err:{status?:number},_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
    const status=err?.status;
    res.sendStatus(status===413||status===415?status:400);
  });

  const server=createServer({requestTimeout:15_000,headersTimeout:10_000,connectionsCheckingInterval:1000},app);
  server.maxConnections=24;
  // Bound idle, incomplete body connections even on Node versions where the
  // request timeout is checked on a longer interval.
  server.setTimeout(15_000,socket=>socket.destroy());

  function close(reason:CloseReason='disconnect'){
    if(closed)return;
    closed=true;
    if(expiryTimer)clearTimeout(expiryTimer);
    server.close();
    server.closeAllConnections();
    jobs.clear();
    byKey.clear();
    options.onClose?.(reason);
  }

  await new Promise<void>((ok,fail)=>{
    server.once('error',fail);
    server.listen(options.managed?MANAGED_GATEWAY_PORT:0,'127.0.0.1',()=>{server.off('error',fail);ok()});
  });
  server.on('error',()=>close());
  const address=server.address();
  if(!address||typeof address==='string'){close();throw Error('连接失败')}
  expiryTimer=setTimeout(()=>close('expired'),Math.max(0,expires-Date.now()));
  expiryTimer.unref();

  return {port:address.port,token,close,session,active,
    routeCheck(){
      if(!active()||!checkToken||routeConfirmed)throw Error('此连接无需检查或已失效');
      return checkToken;
    },
    confirmRoute(value:unknown){
      if(!active()||!checkSeen||!receipt||typeof value!=='string'||value.toUpperCase()!==receipt)
        throw Error('未收到匹配的外部回执。请让可信助理重新执行连通性检查。');
      routeConfirmed=true;
    },
    canInvite:()=>active()&&(!options.managed||routeConfirmed),
    routeConfirmed:()=>routeConfirmed,
    snapshot(){
      if(active())refresh();
      return {session,members:allowed.map(m=>({...m})),auto,expires,lastSeen,
        jobs:[...jobs.values()].map(({id,member,text,status,result,error})=>({id,member:{...member},text,status,result,error}))};
    },
    async decide(id:string,action:string){
      if(!active())throw Error('连接已过期或授权已变化');
      refresh();
      const j=jobs.get(id);
      if(!j)throw Error('找不到任务');
      if(action==='approve'&&j.status==='pending')await execute(j);
      else if(action==='edit'&&j.status==='pending'&&j.member.canEdit)await execute(j,true);
      else if(action==='share'&&j.status==='review')j.status='done';
      else if(action==='deny'&&(j.status==='pending'||j.status==='review'))settle(j,'denied');
      else throw Error('任务状态已变化');
    }};
}
