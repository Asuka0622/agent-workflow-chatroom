import type {Express} from 'express';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {agentHub} from './agentHub.js';
import {engine} from './engine.js';
import {loadProviders,dataDirPath} from './store.js';
import {directDesktopOnly,isDesktopMember} from '../shared/relayMember.js';
import {desktopStatus} from './doubaoDesktop.js';
import {desktopBlock} from '../shared/desktopBlock.js';
import {DispatchRefused,openGateway,type Dispatcher,type Member} from './cloudGateway.js';
import {managedOrigin,quickTunnel,tunnelBinary} from './cloudTunnel.js';
import {MANAGED_GATEWAY_PORT,type CloudTransport} from '../shared/cloudTransport.js';

// Keep only an in-memory fingerprint, never the account credential in a route map or response.
function routeFingerprint(parts:unknown[]):string{
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function member(room:string,id:string):{member:Member;route:string}{
  const agent=agentHub.getAgent(id);
  if(agent?.online&&(!agent.roomId||agent.roomId===room)){
    return {member:{id,name:agent.name,manual:directDesktopOnly(id)},route:routeFingerprint([
      'agent',agent.joinedAt,agent.roomId,agent.modelName,agent.relayParent,agent.relayProfile,agent.trigger,agent.thinkingLevel,agent.role,
    ])};
  }
  const provider=loadProviders().find(p=>p.id===id&&!p.offline);
  if(!agent&&provider){
    return {member:{id,name:provider.shortName,manual:false,canEdit:!provider.connectionType||provider.connectionType==='cli'},
      route:routeFingerprint(['provider',provider.connectionType,provider.model,provider.apiBaseUrl,
        provider.command,provider.args,provider.inputMode,provider.modelFlag,provider.forceMock,
        provider.allowSubagents,provider.allowComputerUse,provider.apiKey,provider.thinkingLevel,
        provider.codeBuddyContext,provider.systemPrompt,provider.timeoutSec])};
  }
  throw new DispatchRefused('成员不在当前会话或已离线，未派单');
}

export function roomDispatch(room:string,name:string,approvedRoutes?:ReadonlyMap<string,string>):Dispatcher{
  return {
    messages:()=>engine.getRun(room)?.messages||[],
    async send(target,text,valid,edit){
      if(!valid())throw new DispatchRefused('连接已结束，未派单');
      if(isDesktopMember(target.id)){
        const reason=desktopBlock(await desktopStatus(false,true,true),true);
        if(reason)throw new DispatchRefused(reason);
      }
      const run=engine.getRun(room);
      if(!run||run.status==='running'||run.status==='waiting_approval'||run.messages.some(m=>m.status==='streaming')||agentHub.getAgent(target.id)?.busy)
        throw new DispatchRefused('会话或成员忙碌，未派单');
      const current=member(room,target.id);
      if((edit&&!current.member.canEdit)||!valid()||current.member.name!==target.name||current.member.manual!==target.manual||
        (approvedRoutes&&approvedRoutes.get(target.id)!==current.route))
        throw new DispatchRefused('授权范围或成员接入配置已变化，未派单');
      // Follow the engine's trimming rule and never match an older identical message.
      const content=('@'+target.name+' 【云端助理 · '+name+'】\n'+text).trim();
      const previousIds=new Set(run.messages.map(m=>m.id));
      const turn=await engine.sendChatMessage(room,{mode:'chat',content,targetProviderIds:[target.id],autoRelayMaxRounds:0,desktopOtherOnly:true,editMode:edit});
      const matches=turn.messages.filter(m=>m.role==='user'&&m.content===content&&!previousIds.has(m.id));
      if(matches.length!==1)throw Error('无法核对唯一任务回执');
      return matches[0].id;
    }
  };
}

type TunnelDependencies={binary:typeof tunnelBinary;connect:typeof quickTunnel};
type Connection={
  room:string;
  name:string;
  provision:AbortController;
  transport:CloudTransport;
  attempt:string;
  gateway?:Awaited<ReturnType<typeof openGateway>>;
  tunnel?:ReturnType<typeof quickTunnel>;
  url?:string;
};

export function mountCloud(app:Express,tunnels:TunnelDependencies={binary:tunnelBinary,connect:quickTunnel}){
  let current:Connection|undefined;
  function close(connection=current){
    if(!connection||current!==connection)return;
    current=undefined;
    connection.provision.abort();
    connection.gateway?.close();
    connection.tunnel?.stop();
  }

  app.locals.closeCloud=()=>close();
  app.post('/api/cloud/:action',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!req.is('application/json')||req.get('X-Relay-UI')!=='1'||!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('Origin')||'')){
      res.sendStatus(403);return;
    }
    const {room,ids,name,auto,session,id}=req.body||{};
    const action=req.params.action;
    try{
      if(typeof room!=='string')throw Error('请先选择会话');
      if(action==='start'){
        if(current)throw Error('已有连接，请先关闭');
        const {transport='quick',publicOrigin,ownsOrigin,attempt=randomUUID()}=req.body;
        if(transport!=='managed'&&transport!=='quick')throw Error('不支持的连接方式');
        if(typeof attempt!=='string'||!/^[a-zA-Z0-9_-]{16,64}$/.test(attempt))throw Error('无效的连接请求');
        if(transport==='managed'&&ownsOrigin!==true)throw Error('请先核对并确认你控制该 HTTPS 入口');
        // Validate before acquiring a listener or preparing any executable.
        const origin=transport==='managed'?managedOrigin(publicOrigin):undefined;
        const run=engine.getRun(room);
        if(!run)throw Error('请先选择会话');
        if(typeof name!=='string'||!/^[\p{L}\p{N} _.-]{1,32}$/u.test(name)||!name.trim()||
          !Array.isArray(ids)||!ids.length||ids.length>20||ids.some(v=>typeof v!=='string')||
          new Set(ids).size!==ids.length||typeof auto!=='boolean')throw Error('请填写助理名称并选择不重复的成员');
        const selected=ids.map(key=>member(room,key));
        const members=selected.map(m=>m.member);
        const routes=new Map(selected.map(m=>[m.member.id,m.route]));
        // An invitation to one room does not follow it to a different workspace or mode.
        const workspace=run.repoPath,branch=run.branchName,mode=run.executionMode;
        const connection:Connection={room,name,transport,attempt,provision:new AbortController()};
        current=connection;
        const authorized=()=>{
          if(current!==connection)return false;
          const roomState=engine.getRun(room);
          return !!roomState&&roomState.repoPath===workspace&&roomState.branchName===branch&&roomState.executionMode===mode;
        };
        try{
          const file=transport==='quick'?await tunnels.binary(path.join(dataDirPath(),'tools'),connection.provision.signal):undefined;
          if(!authorized())throw Error('连接已关闭或会话范围已变化');
          const gateway=await openGateway(members,auto,roomDispatch(room,name,routes),
            {authorized,onClose:()=>close(connection),managed:transport==='managed'});
          if(!authorized()){gateway.close();throw Error('连接已关闭或会话范围已变化')}
          connection.gateway=gateway;
          if(transport==='managed'){
            // The connector and endpoint belong to the operator. No outbound
            // request, subprocess, installation, credentials or service changes.
            connection.url=origin;
          }else{
            const tunnel=tunnels.connect(file!,gateway.port,()=>close(connection));
            if(!gateway.active()){tunnel.stop();throw Error('连接已关闭或会话范围已变化')}
            connection.tunnel=tunnel;
            const url=await tunnel.url;
            if(!gateway.active())throw Error('连接已关闭或会话范围已变化');
            connection.url=url;
          }
        }catch(e){
          close(connection);
          if(transport==='managed'&&(e as NodeJS.ErrnoException)?.code==='EADDRINUSE')
            throw Error('专用网关端口 '+MANAGED_GATEWAY_PORT+' 已被占用；未连接，不会改用其他端口。请先检查并停用外部路由。');
          throw e;
        }
      }else if(action==='cancel'){
        if(!current||current.room!==room||req.body.attempt!==current.attempt)throw Error('本次连接已结束或不匹配');
        close(current);
      }else if(action!=='status'){
        const connection=current;
        const gateway=connection?.gateway;
        if(!connection||connection.room!==room||!gateway||session!==gateway.session||!gateway.active())
          throw Error('连接已失效');
        if(action==='stop')close(connection);
        else if(action==='probe'){
          if(!connection.url)throw Error('正在准备独立网关');
          res.json({url:connection.url,check:gateway.routeCheck()});return;
        }else if(action==='confirm'){
          gateway.confirmRoute(req.body.receipt);
        }else if(action==='invite'){
          if(!connection.url)throw Error('正在连接');
          if(!gateway.canInvite())throw Error('先通过外部连通性检查，再复制任务邀请');
          res.json({url:connection.url,token:gateway.token});return;
        }else{
          if(typeof id!=='string')throw Error('找不到任务');
          await gateway.decide(id,action);
        }
      }
      const connection=current;
      if(!connection||connection.room!==room){res.json({other:!!connection});return}
      const snapshot=connection.gateway?.snapshot();
      if(current!==connection){res.json({other:!!current});return}
      res.json({...snapshot,name:connection.name,starting:!connection.url,transport:connection.transport,
        ...(connection.transport==='managed'?{gatewayPort:MANAGED_GATEWAY_PORT,publicOrigin:connection.url,
          routeConfirmed:connection.gateway?.routeConfirmed()??false}:{})});
    }catch(e){res.status(400).json({error:e instanceof Error?e.message:'连接失败'})}
  });
}
