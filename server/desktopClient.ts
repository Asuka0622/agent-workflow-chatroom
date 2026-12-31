import {spawn} from 'node:child_process';
import {relayPath} from './doubaoDesktop.js';
import {createHash} from 'node:crypto';

export const supportedClients=['ChatGPT','Claude','Kimi','WorkBuddy'];
export function clientId(name:string,room:string,auto:boolean){
  return (auto?'deskauto-':'deskcopy-')+createHash('sha256').update(JSON.stringify([room,name])).digest('hex').slice(0,20);
}
const busy=new Set<string>();
const verified=new Map<string,{name:string;binding:string;previous:string}>();
function adapter(name:string,input?:string,signal?:AbortSignal){
  if(!supportedClients.includes(name))throw Error('此客户端可用手动转发');
  signal?.throwIfAborted();
  return new Promise<string>((resolve,reject)=>{
    const child=spawn(relayPath(),[input?'--client-send':'--client-check',name],{
      windowsHide:true,timeout:input?115000:8000,signal,stdio:['pipe','pipe','pipe']});
    let out='',err='';
    child.on('error',reject);
    child.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk);
    child.stderr.setEncoding('utf8').on('data',chunk=>err+=chunk);
    child.stdin.on('error',reject);
    child.stdin.end(input);
    child.on('close',code=>code===0?resolve(out.trim()):reject(Error(err.trim()||(input?'未确认提交结果，请查看客户端，未重发':'无法读取窗口'))));
  });
}
export async function checkClient(name:string,room:string,test=false,expected?:string){
  if(busy.has(name))throw Error('客户端正在处理任务');
  busy.add(name);
  try{
    const binding=await adapter(name);
    if(!binding.includes('|'))throw Error('窗口信息不完整');
    const id=clientId(name,room,true);
    const bindingId=createHash('sha256').update(JSON.stringify([room,name,binding])).digest('hex');
    if(expected!==undefined&&expected!==bindingId)throw Error('窗口或模型已变化，请重新检测');
    if(test){
      verified.delete(id);
      const [previous,...answer]=(await adapter(name,binding+'\n\n请只回复 OK')).split(/\r?\n/);
      if(!previous || answer.join('\n').trim()!=='OK')throw Error('未收到准确的 OK 回执，请检查客户端，未重发');
      for(const [other,client] of verified){
        if(client.name===name)verified.delete(other);
      }
      verified.set(id,{name,binding,previous});
    }
    return {bindingId,model:binding.split('|')[1],verified:verified.get(id)?.binding===binding};
  }finally{busy.delete(name);}
}
export function clientVerified(name:string,room:string){
  return verified.has(clientId(name,room,true));
}
export async function sendClient(id:string,room:string,prompt:string,signal?:AbortSignal){
  const entry=verified.get(id);
  if(!entry || clientId(entry.name,room,true)!==id)throw Error('请在添加成员 → 桌面客户端中重新检测并验证收发');
  const {name,binding,previous}=entry;
  if(busy.has(name))throw Error('客户端正在处理，请稍后再试');
  busy.add(name);
  try{
    const [next,...answer]=(await adapter(name,binding+'\n'+previous+'\n'+prompt.replace(/\r\n/g,'\n'),signal)).split(/\r?\n/);
    if(!next||!answer.length)throw Error('未确认本条回复，未重发');
    entry.previous=next;
    return answer.join('\n');
  } finally{busy.delete(name)}
}
