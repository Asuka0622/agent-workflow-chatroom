import type {Express} from 'express';
import path from 'node:path';
import {agentHub} from './agentHub.js';
import {engine} from './engine.js';
import {loadProviders,dataDirPath} from './store.js';
import {directDesktopOnly,isDesktopMember} from '../shared/relayMember.js';
import {desktopStatus} from './doubaoDesktop.js';
import {desktopBlock} from '../shared/desktopBlock.js';
import {openGateway,type Dispatcher,type Member} from './cloudGateway.js';
import {quickTunnel,tunnelBinary} from './cloudTunnel.js';

function member(room:string,id:string):Member{
  const agent=agentHub.getAgent(id);
  if(agent?.online&&(!agent.roomId||agent.roomId===room))return {id,name:agent.name,manual:directDesktopOnly(id)};
  const provider=loadProviders().find(p=>p.id===id&&!p.offline);
  if(!agent&&provider)return {id,name:provider.shortName,manual:false,canEdit:!provider.connectionType||provider.connectionType==="cli"};
  throw Error('成员不在当前会话或已离线');
}

export function roomDispatch(room:string,name:string):Dispatcher{
  return {
    messages:()=>engine.getRun(room)?.messages||[],
    async send(target,text,valid,edit){
      if(isDesktopMember(target.id)){
        const reason=desktopBlock(await desktopStatus(false,true,true),true);
        if(reason)throw Error(reason);
      }
      const run=engine.getRun(room);
      if(!run||run.status==='running'||run.status==='waiting_approval'||run.messages.some(m=>m.status==='streaming')||agentHub.getAgent(target.id)?.busy)
        throw Error('会话或成员忙碌，未派单');
      const current=member(room,target.id);
      if((edit&&!current.canEdit)||!valid()||current.name!==target.name||current.manual!==target.manual)throw Error('授权已变化');
      const content='@'+target.name+' 【云端助理 · '+name+'】\n'+text;
      const turn=await engine.sendChatMessage(room,{mode:'chat',content,targetProviderIds:[target.id],autoRelayMaxRounds:0,desktopOtherOnly:true,editMode:edit});
      const msg=turn.messages.slice().reverse().find(m=>m.role==='user'&&m.content===content);
      if(!msg)throw Error('未确认任务，未重发');
      return msg.id;
    }
  };
}

export function mountCloud(app:Express){
  let current:{room:string;name:string;gateway:Awaited<ReturnType<typeof openGateway>>;tunnel:ReturnType<typeof quickTunnel>;url:string;timer:NodeJS.Timeout}|undefined;
  let starting=false;
  function close(){
    if(!current)return;
    const old=current;current=undefined;
    clearTimeout(old.timer);old.gateway.close();old.tunnel.stop();
  }
  app.locals.closeCloud=close;
  app.post('/api/cloud/:action',async(req,res)=>{
    res.set('Cache-Control','no-store');
    if(!req.is('application/json')||req.get('X-Relay-UI')!=='1'||!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('Origin')||'')){
      res.sendStatus(403);return;
    }
    const {room,ids,name,auto,session,id}=req.body||{};
    const action=req.params.action;
    try{
      if(typeof room!=='string'||!engine.getRun(room))throw Error('请先选择会话');
      if(action==='start'){
        if(current||starting)throw Error('已有连接，请先关闭');
        if(typeof name!=='string'||!/^[\p{L}\p{N} _.-]{1,32}$/u.test(name)||!name.trim()||
          !Array.isArray(ids)||!ids.length||ids.length>20||ids.some(v=>typeof v!=='string')||typeof auto!=='boolean')throw Error('请填写助理名称并选择成员');
        const members=ids.map(key=>member(room,key));
        starting=true;
        try{
          const file=await tunnelBinary(path.join(dataDirPath(),'tools'));
          const gateway=await openGateway(members,auto,roomDispatch(room,name));
          try{
            const tunnel=quickTunnel(file,gateway.port,()=>{if(current?.gateway===gateway)close()});
            current={room,name,gateway,tunnel,url:'',timer:setTimeout(close,30*60_000)};
            const url=await tunnel.url;
            if(current?.gateway!==gateway)throw Error('连接已关闭');
            current.url=url;
          }catch(e){gateway.close();if(current?.gateway===gateway)close();throw e}
        }finally{starting=false}
      }else if(action!=='status'){
        if(!current||current.room!==room||session!==current.gateway.session)throw Error('连接已失效');
        if(action==='stop')close();
        else if(action==='invite'){
          if(!current.url)throw Error('正在连接');
          res.json({url:current.url,token:current.gateway.token});return;
        }else await current.gateway.decide(id,action);
      }
      if(!current||current.room!==room){res.json({other:!!current,starting});return}
      res.json({...current.gateway.snapshot(),name:current.name,starting});
    }catch(e){res.status(400).json({error:e instanceof Error?e.message:'连接失败'})}
  });
}
