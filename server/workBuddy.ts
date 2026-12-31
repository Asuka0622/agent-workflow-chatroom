import os from 'node:os';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import path from 'node:path';
import type {CodeBuddyLimits,ProviderConfig,ThinkingLevel} from '../shared/types.js';
import fs from 'node:fs';
import {isModelId} from '../shared/providerModels.js';

export async function workBuddyEntry(){
  const project=path.resolve(__dirname,path.basename(path.dirname(__dirname))==='dist-server'?'../..':'..');
  const root=path.join(project,'.local-tools/codebuddy/node_modules/@tencent-ai/codebuddy-code');
  const entry=path.join(root,'bin/codebuddy');
  try{
    const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
    if(pkg.name==='@tencent-ai/codebuddy-code'&&fs.statSync(entry).isFile()&&
      fs.statSync(path.join(root,'dist/codebuddy.js')).size>0)return entry;
  }catch{ /* No interactive installation. Never fall back to the headless desktop bundle. */ }
  return undefined;
}
export function workBuddyEnv(){
  const env:NodeJS.ProcessEnv={...process.env};
  for(const name of Object.keys(env)){
    if(/^CODEBUDDY_FORCE_(HEADLESS|LITE_WB)_BUNDLE$/i.test(name))delete env[name];
  }
  if(process.versions.electron)env.ELECTRON_RUN_AS_NODE='1';
  return env;
}
export function workBuddyModels(help:string){
  const list=help.match(/^\s*--model\s+<model>[^\r\n]*?supported:\s*\(([^)]+)\)/mi)?.[1]||'';
  return [...new Set(list.split(',').map(s=>s.trim()).filter(isModelId))];
}
const efforts:ThinkingLevel[]=['minimal','low','medium','high','xhigh','max'];
export function modelLimits(models:unknown):Record<string,CodeBuddyLimits>{
  const result:Record<string,CodeBuddyLimits>=Object.create(null);
  if(Array.isArray(models))for(const item of models){
    if(!isModelId(item?.modelId))continue;
    const meta=item._meta;
    const allowed:ThinkingLevel[]=[];
    if(meta?.supportsReasoning!==false&&Array.isArray(meta?.effortOptions)){
      for(const option of meta.effortOptions){
        if(efforts.includes(option?.value)&&!allowed.includes(option.value))allowed.push(option.value);
      }
    }
    const ceiling=Number.isSafeInteger(meta?.maxInputTokens)&&meta.maxInputTokens>0?meta.maxInputTokens:undefined;
    const contextOptions:number[]=[];
    if(Array.isArray(meta?.contextWindowOptions))for(const option of meta.contextWindowOptions){
      const n=Number(option?.value);
      if(Number.isSafeInteger(n)&&n>=32000&&(!ceiling||n<=ceiling)&&!contextOptions.includes(n))contextOptions.push(n);
    }
    const maxInputTokens=contextOptions.length?Math.max(...contextOptions):ceiling;
    const preferred=Number(meta?.defaultContextWindow);
    const defaultContext=contextOptions.includes(preferred)?preferred:undefined;
    result[item.modelId]={efforts:allowed,maxInputTokens,contextOptions,defaultContext};
  }
  return result;
}
type Settings=Pick<ProviderConfig,'thinkingLevel'|'codeBuddyContext'>;
export function validateCodeBuddy(settings:Settings,limits?:CodeBuddyLimits){
  const {thinkingLevel:level='default',codeBuddyContext:size='auto'}=settings;
  if(level!=='default'&&(!efforts.includes(level)||!limits?.efforts.includes(level)))throw Error('此模型当前不支持该思考强度，请刷新选项');
  if(size!=='auto'&&size!=='max'&&(!Number.isSafeInteger(size)||size<32000||!limits?.maxInputTokens||size>limits.maxInputTokens))
    throw Error('上下文容量超出模型可用范围');
  if(size==='max'&&!limits?.maxInputTokens)throw Error('尚未确认模型上下文上限');
}
export function workBuddyArgs(entry:string,model:string,settings:Settings={},limits?:CodeBuddyLimits){
  validateCodeBuddy(settings,limits);
  const {thinkingLevel:level='default',codeBuddyContext:size='auto'}=settings;
  if(!isModelId(model))throw Error('请选择 WorkBuddy 模型');
  return [entry,'--print','--tools','','--strict-mcp-config','--no-session-persistence','--setting-sources','user','--model',model,...level==='default'?[]:['--effort',level],...size==='auto'?[]:['--context-window',String(size)]];
}

// Query only ACP session metadata. Never issue a prompt or approve a tool request.
export async function codeBuddyCatalog(entry:string){
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'rinne-catalog-'));
  return new Promise<{ids:string[];login:boolean;limits:Record<string,CodeBuddyLimits>}>(resolve=>{
    const proc=spawn(process.execPath,[entry,'--acp','--tools','','--strict-mcp-config','--no-session-persistence','--setting-sources','user'],
      {cwd,env:workBuddyEnv(),windowsHide:true,stdio:['pipe','pipe','ignore']});
    let done=false,initialized=false;
    const timer=setTimeout(()=>finish(),9000);
    function finish(ids:string[]=[],login=false,limits:Record<string,CodeBuddyLimits>={}){
      if(done)return;
      done=true;
      clearTimeout(timer);
      proc.stdin.end();
      proc.kill();
      resolve({ids,login,limits});
    }
    proc.on('error',()=>finish());
    proc.once('close',()=>{
      finish();
      try{fs.rmdirSync(cwd)}catch{/* Only remove empty probe directories. */}
    });
    proc.stdin.on('error',()=>finish());
    function send(id:number,method:string,params:object){
      proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
    }
    createInterface({input:proc.stdout}).on('line',line=>{
      if(done)return;
      try{
        const msg=JSON.parse(line);
        if(msg.error)return finish([],/authenticat|login|登录/i.test(msg.error.message||''));
        if(msg.id===1&&msg.result&&!initialized){
          initialized=true;
          send(2,'session/new',{cwd,mcpServers:[]});
        }else if(msg.id===2&&initialized){
          const models=msg.result?.models?.availableModels;
          const ids:string[]=Array.isArray(models)?models.map(m=>m?.modelId).filter(isModelId):[];
          finish([...new Set(ids)],false,modelLimits(models));
        }
      }catch{/* Ignore non-protocol startup diagnostics. */}
    });
    send(1,'initialize',{protocolVersion:1,clientCapabilities:{}});
  });
}

let pending:Promise<Record<string,CodeBuddyLimits>>|undefined;
let cached:{until:number;limits:Record<string,CodeBuddyLimits>}|undefined;
export async function codeBuddyLimits(refresh=false){
  if(!refresh&&cached&&cached.until>Date.now())return cached.limits;
  if(!pending)pending=(async()=>{
    const entry=await workBuddyEntry();
    if(!entry)throw Error('未找到 CodeBuddy CLI');
    const result=await codeBuddyCatalog(entry);
    if(!result.ids.length)throw Error(result.login?'请先登录 CodeBuddy':'未能读取模型参数');
    cached={limits:result.limits,until:Date.now()+60000};
    return result.limits;
  })().finally(()=>{pending=undefined});
  return pending;
}
