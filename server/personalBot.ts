import {createHash} from 'node:crypto';

export function botUrl(raw:unknown){
  if(typeof raw!=='string'||!/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/[a-zA-Z0-9_./-]*$/.test(raw))
    throw Error('请填写本机 HTTP 接口地址，包含端口和路径，不含密钥');
  const u=new URL(raw);
  if(!u.port||u.port==='4310')throw Error('请填写助理的服务端口');
  return u.href;
}

export function personalBot(roomId:string,name:string,url?:unknown){
  const model=name.trim();
  if(!/^[\p{L}\p{N}][\p{L}\p{N} _+.·-]{0,39}$/u.test(model)||/^(全员|所有人|all|everyone)$/i.test(model))throw Error('请输入有效的助理名称');
  const trigger=url===undefined?{type:'manual' as const}:{type:'webhook' as const,url:botUrl(url)};
  const id=(trigger.type==='manual'?'botcopy-':'botapi-')+createHash('sha256').update(JSON.stringify([roomId,model.toLowerCase()])).digest('hex').slice(0,20);
  return {roomId,model,id,trigger};
}
export async function askBot(url:string,prompt:string,signal?:AbortSignal){
  const result=await fetch(botUrl(url),{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt}),
    signal:signal?AbortSignal.any([signal,AbortSignal.timeout(90000)]):AbortSignal.timeout(90000)});
  if(!result.ok)throw Error('助理返回 HTTP '+result.status+'，未重发');
  const data=await result.json() as Record<string,unknown>;
  const reply=data?.reply??data?.content??data?.output;
  if(typeof reply!=='string'||!reply.trim())throw Error('助理未返回回复正文，未重发');
  return reply.trim();
}
