import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { dataDirPath } from './store.js';
import fs from 'node:fs';
import type { DesktopStatus } from '../shared/types.js';

export function relayPath() {
  if (process.platform !== 'win32') throw new Error('豆包桌面自动接入仅支持 Windows');
  const resources = (process as NodeJS.Process & {resourcesPath?:string}).resourcesPath;
  const root = resources && __dirname.includes('app.asar') ? resources :
    path.resolve(__dirname, path.basename(path.dirname(__dirname)) === 'dist-server' ? '../..' : '..');
  const executable = path.join(root, 'bin', 'DoubaoRelay.exe');
  if (!fs.existsSync(executable)) throw new Error('未找到豆包桌面适配器，请在 Windows 上重新构建聊天室');
  return executable;
}

type Catalog = NonNullable<DesktopStatus['catalog']>;
const catalogFile = () => path.join(dataDirPath(),'doubao-desktop-models.json');
function readCatalog(): Catalog {
  try {
    const data = JSON.parse(fs.readFileSync(catalogFile(),'utf8'));
    const result: Catalog = {};
    for (const key of ['work','chat'] as const) {
      const row = data?.[key];
      if (Array.isArray(row?.models) && row.models.every((name:unknown)=>typeof name==='string') && Number.isFinite(row.at))
        result[key] = row;
    }
    return result;
  } catch { return {}; }
}

export function withDesktopCatalog(status: DesktopStatus): DesktopStatus {
  const catalog = readCatalog();
  const {mode,models} = status;
  if (mode && models && models.length>=2 && models.length<=64 && models.every(name=>name.length<=80 && !!name.trim())) {
    const last = catalog[mode];
    if (!last || JSON.stringify(last.models)!==JSON.stringify(models) || Date.now()-last.at>60000) {
      catalog[mode]={models,at:Date.now()};
      try {
        fs.mkdirSync(dataDirPath(),{recursive:true});
        fs.writeFileSync(catalogFile(), JSON.stringify(catalog));
      } catch { /* The live choices still work with a read-only data directory. */ }
    }
  }
  return {...status,catalog};
}

let refreshing=false;
let sending=false;
let probe: Promise<DesktopStatus> | undefined;
export function desktopStatus(refresh=false, otherOnly=true, fresh=false): Promise<DesktopStatus> {
  if(refresh && (refreshing || sending))return Promise.resolve(withDesktopCatalog({desktop:'unknown',editor:'none',error:'桌面成员正在忙，请稍后同步'}));
  if (!fresh && !refresh && probe) return probe;
  const args=['--probe','--number'];
  if(refresh) {
    refreshing=true;
    args.push('--models');
    if(otherOnly)args.push('--other-only');
  }
  const task = new Promise<DesktopStatus>((resolve,reject)=>{
    execFile(relayPath(), args, { windowsHide: true, timeout: 5500, encoding:'utf8' },(err,out,detail)=>{
      if (err) return reject(new Error(detail.trim() || '无法读取豆包桌面状态'));
      const [head,mode,currentModel,...models]=out.trimEnd().split(/\r?\n/);
      const [desktop,second,third]=head.split(' ');
      const editor=third || second;
      const desktopNumber=third && /^[1-9]\d*$/.test(second)?Number(second):undefined;
      if (!/^(current|other|unknown)$/.test(desktop) || !/^(work|chat|none|draft|minimized|foreground|closed)$/.test(editor))
        return reject(new Error('无法识别豆包桌面状态'));
      resolve({desktop,desktopNumber,editor,mode:mode==='work'||mode==='chat'?mode:undefined,currentModel,models} as DesktopStatus);
    });
  }).catch((error:Error):DesktopStatus=>({desktop:'unknown',editor:'none',error:error.message})).then(withDesktopCatalog);
  probe=task;
  // Deduplicate overlapping checks; never cache permission to send.
  void task.finally(()=>{
    if(refresh)refreshing=false;
    setTimeout(()=>{if(probe===task)probe=undefined;},1000).unref();
  });
  return task;
}

// This fixed script accepts no path or arguments from the request.
const launchScript = String.raw`
$ErrorActionPreference='Stop'
$exe=(Get-Item -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Doubao.exe').GetValue('')
if ($exe -notmatch '^[A-Za-z]:\\.+\\Doubao\.exe$') { exit 1 }
Import-Module ($PSHOME + '\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1')
$sig=Get-AuthenticodeSignature -LiteralPath $exe
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'SERIALNUMBER=91110102MACQD9K640(,|$)') { exit 1 }
if (!(Get-Process -Name Doubao -ErrorAction SilentlyContinue)) { Start-Process -FilePath $exe }
`;

export async function recoverDesktop(action:'restore'|'launch'|'move'|'view'):Promise<DesktopStatus>{
  if(refreshing || sending)throw new Error('桌面成员正在忙，请稍后再试');
  refreshing=true;
  try {
    const move=async()=>{
      await new Promise<void>((resolve,reject)=>execFile(relayPath(),['--move-other'],
        {windowsHide:true,timeout:8000,encoding:'utf8'},(err,_,detail)=>err?reject(new Error(detail.trim()||'移动失败，请用 Win + Tab 移动豆包')):resolve()));
    };
    if(action==='view'){
      await new Promise<void>((resolve,reject)=>execFile(relayPath(),['--view'],
        {windowsHide:true,timeout:7000,encoding:'utf8'},(err,_,detail)=>err?reject(new Error(detail.trim()||'请用 Win + Tab 查看豆包')):resolve()));
      return await desktopStatus(false,true,true);
    }
    if(action==='move')await move();
    else if(action==='launch'){
      const shell=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
      await new Promise<void>((resolve,reject)=>execFile(shell,['-NoProfile','-NonInteractive','-Command',launchScript],
        {windowsHide:true,timeout:12000},err=>err?reject(new Error('无法验证或启动豆包，请手动启动客户端')):resolve()));
    } else {
      await new Promise<void>((resolve,reject)=>execFile(relayPath(),['--restore'],
        {windowsHide:true,timeout:5000},(err,_,detail)=>err?reject(new Error(detail.trim()||'还原窗口失败')):resolve()));
    }
    for(let i=0;i<10;i++){
      probe=undefined;
      const state=await desktopStatus();
      if(!state.error && state.editor!=='closed' && (action!=='restore'||state.editor!=='minimized')){
        if(action!=='move')return state;

        const verified=state;
        if(verified.desktop!=='other')throw new Error('未确认跨桌面移动，请用 Win + Tab 检查');
        return verified;
      }
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    throw new Error('尚未确认豆包窗口状态，请稍后重新检查');
  } finally { refreshing=false; probe=undefined; }
}

export function desktopArgs(mode:'work'|'chat', otherOnly=true, model='') {
  if(typeof model!=='string'||model.length>80||/[\x00-\x1f]/.test(model))throw new Error('无效的桌面模型名');
  return [...(mode === 'chat' ? ['--chat'] : []), ...(otherOnly ? ['--other-only'] : []), ...(model.trim()?['--model='+model.trim()]:[])];
}

export async function runDoubaoDesktop(text:string, mode:'work'|'chat', signal?:AbortSignal,
  onLog?:(s:string)=>void, otherOnly=true, model=''):Promise<string>{
  signal?.throwIfAborted();
  const prompt=text.trim().replace(/[\r\n\t]+/g,' ');
  if(!prompt || prompt.length>6000)throw new Error('桌面版仅支持 1–6000 字纯文字');
  if(refreshing || sending)throw new Error('桌面成员正在忙，暂未发送');
  sending=true;
  return new Promise<string>((resolve,reject)=>{
    const child=spawn(relayPath(),desktopArgs(mode,otherOnly,model),{windowsHide:true,stdio:'pipe',signal,timeout:155000});
    let output='',detail='';
    child.stdout.setEncoding('utf8').on('data',s=>output+=s);
    child.stderr.setEncoding('utf8').on('data',s=>{detail+=s;onLog?.(s)});
    child.on('error',reject);
    child.stdin.on('error',()=>{});
    child.on('close',(code,killed)=>{
      if(code===0 && output.trim()) resolve(output.trim());
      else reject(new Error(killed ? '桌面任务中断，未自动重发' : detail.trim().split(/\r?\n/).at(-1) || '豆包桌面版未回传回复'));
    });
    child.stdin.end(prompt,'utf8');
  }).finally(()=>{sending=false;});
}
