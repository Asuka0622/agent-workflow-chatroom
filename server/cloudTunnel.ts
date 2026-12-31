import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {isIP} from 'node:net';

const release='2026.12.2';
const digest='6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264';
const valid=(data:Buffer)=>createHash('sha256').update(data).digest('hex')===digest;

export async function tunnelBinary(dir:string,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('暂支持 Windows x64');
  const file=path.resolve(dir,'cloudflared-'+release+'.exe');
  const cached=valid(await fs.readFile(file).catch(()=>Buffer.alloc(0)));
  signal?.throwIfAborted();
  if(cached)return file;
  const timeout=AbortSignal.timeout(120000);
  const response=await fetch('https://github.com/cloudflare/cloudflared/releases/download/'+release+'/cloudflared-windows-amd64.exe',{
    signal:signal?AbortSignal.any([signal,timeout]):timeout,
  });
  if(!response.ok)throw Error('下载连接工具失败');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(!valid(bytes))throw Error('连接工具校验失败');
  await fs.mkdir(dir,{recursive:true});
  const temp=file+'.'+randomUUID();
  signal?.throwIfAborted();
  try{
    await fs.writeFile(temp,bytes,{flag:'wx'});
    signal?.throwIfAborted();
    await fs.rename(temp,file);
  }finally{await fs.rm(temp,{force:true}).catch(()=>{})}
  return file;
}

export function quickTunnel(file:string,port:number,onExit:()=>void){
  const proc=spawn(file,['tunnel','--no-autoupdate','--protocol','http2','--url','http://127.0.0.1:'+port],
    {windowsHide:true,stdio:['ignore','ignore','pipe']});
  const stop=()=>{if(proc.exitCode===null)proc.kill()};
  process.once('exit',stop);
  const url=new Promise<string>((resolve,reject)=>{
    const timer=setTimeout(()=>{stop();reject(Error('建立临时地址超时'))},45000);
    const finish=()=>{clearTimeout(timer);process.off('exit',stop);onExit();reject(Error('临时连接已关闭，请检查网络'))};
    proc.once('close',finish);
    proc.once('error',()=>reject(Error('无法启动连接工具')));
    let log='';
    proc.stderr.on('data',chunk=>{
      log=(log+chunk.toString()).slice(-8192);
      if(log.includes('status 429')){reject(Error('临时地址服务限流，请稍后再试（429）'));stop();return}
      const address=log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
      if(address&&log.includes('Registered tunnel connection')){clearTimeout(timer);resolve(address)}
    });
  });
  return {url,stop};
}


/** Invitation metadata only: never resolve, fetch or follow this URL in the local process. */
export function managedOrigin(value:unknown):string{
  const invalid=()=>new Error('请输入你控制的完整 HTTPS 公网域名，不含路径、端口、凭证、查询或片段');
  // Check the raw spelling first: URL alone normalizes backslashes, empty delimiters,
  // encoded hosts, and dot segments. Accept an optional single trailing slash.
  if(typeof value!=='string'||value.length>262||!/^https:\/\/[a-z0-9.-]+\/?$/i.test(value)||/\s/.test(value))throw invalid();
  let url:URL;
  try{url=new URL(value)}catch{throw invalid()}
  const host=url.hostname;
  const labels=host.split('.');
  if(host.length>253||isIP(host)||labels.length<2||labels.some(label=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ||!/[a-z]/.test(labels.at(-1)!)||/(^|\.)(?:localhost|local|internal|lan|home|arpa|onion|invalid|test|example)$/.test(host)
    ||host.endsWith('.cfargotunnel.com'))throw invalid();
  return url.origin;
}
