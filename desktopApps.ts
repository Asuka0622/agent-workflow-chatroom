import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run = promisify(execFile);
// Read installation evidence only. Do not open clients, follow network paths or return unrelated software.
const scan = String.raw`
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$ErrorActionPreference='Stop'
$known='^(豆包工作|豆包|DoubaoWork|Doubao|ChatGPT|Codex|Claude|Claude Code|WorkBuddy|DeepSeek Harness|DeepSeek|Gemini|GitHub Copilot|Microsoft Copilot|Copilot|Dot|Gerkbot|Muse|小豆|Kimi|千问|通义千问|Qianwen|Qwen|元宝|腾讯元宝|Yuanbao|Antigravity|TRAE CN|TRAE|Cursor|CodeBuddy|Windsurf|Kiro|OpenCode|OpenClaw|Cherry Studio|LM Studio|Ollama|Jan|Chatbox|AnythingLLM|Perplexity|Grok|Poe|Msty|Zed|文心一言|文心|智谱清言|讯飞星火|纳米AI|扣子|Coze|MiniMax|WPS AI|Monica|ChatWise|Qoder|Augment|Comate|Lingma|通义灵码|Obsidian Copilot|Lobehub|LobeChat|GPT4All|Mistral|Le Chat|CodeBuddy CN|ChatGLM)(?:$|[ ]+(?:v?[0-9]|\(|Desktop|AI$|App$))'
function Report($title,$source,$target) {
  if($title -notmatch $known){return}
  $name=$Matches[1]
  if($source -ne 'store'){
    if($target -notmatch '^[A-Za-z]:\\.*\.exe$' -or $target -match '(?i)\\(unins[^\\]*|update|msedge_proxy|chrome_proxy|electron|cmd|powershell|explorer)\.exe$'){return}
    if(![IO.File]::Exists($target)){return}
  }
  Write-Output ($name+'|'+$source)
}
$reg=@('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')
foreach($app in (Get-ItemProperty $reg -ErrorAction SilentlyContinue)){
  if($app.DisplayName -notmatch $known){continue}
  $icon=([string]$app.DisplayIcon -replace ',\s*-?\d+$','').Trim([char]34)
  Report $app.DisplayName 'registry' $icon
  if($app.InstallLocation){Report $app.DisplayName 'registry' (([string]$app.InstallLocation).Trim([char]34)+'\'+$app.DisplayName+'.exe')}
}
$w=New-Object -ComObject WScript.Shell
foreach($dir in @([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'),[Environment]::GetFolderPath('DesktopDirectory'),[Environment]::GetFolderPath('CommonDesktopDirectory'))){
  if($dir -notmatch '^[A-Za-z]:\\'){continue}
  foreach($lnk in (Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -File -Recurse -Depth 3 -ErrorAction SilentlyContinue)){
    if($lnk.BaseName -notmatch $known){continue}
    try {Report $lnk.BaseName 'shortcut' ($w.CreateShortcut($lnk.FullName).TargetPath)} catch {}
  }
}
$shell=New-Object -ComObject Shell.Application
foreach($app in $shell.Namespace('shell:AppsFolder').Items()){
  if($app.Path -match '^[^!]+![^!]+$'){Report $app.Name 'store' $null}
}
foreach($item in @('Doubao','WorkBuddy','Claude','Gemini','Cursor','Antigravity','Ollama','ChatGPT','Kimi','Muse','Dot','Gerkbot','小豆','Grok','Qianwen','Qwen','Cherry Studio','LM Studio','OpenCode','Windsurf','Qoder','DeepSeek Harness','TRAE CN')){
  foreach($root in @(($env:LOCALAPPDATA+'\Programs'), $env:ProgramFiles, $env:LOCALAPPDATA)){
    Report $item 'file' ($root+'\'+$item+'\'+$item+'.exe')
  }
  $key=Get-Item -LiteralPath ('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\'+$item+'.exe') -ErrorAction SilentlyContinue
  if($key){Report $item 'file' ($key.GetValue(''))}
}
Write-Output 'scan-complete'
`;

export function parseDesktopApps(raw:string){
  const aliases:Record<string,string>={chatgpt:'ChatGPT',codex:'Codex',claude:'Claude',deepseek:'DeepSeek',gemini:'Gemini',codebuddy:'CodeBuddy',kimi:'Kimi',dot:'Dot',muse:'Muse',gerkbot:'Gerkbot',grok:'Grok',doubao:'豆包',doubaowork:'豆包工作',qianwen:'千问','通义千问':'千问',yuanbao:'腾讯元宝','元宝':'腾讯元宝','trae cn':'TRAE CN',trae:'TRAE'};
  const apps=new Map<string,{name:string;source:string}>();
  for(const row of raw.split(/\r?\n/)){
    const [label,source]=row.trim().split('|');
    if(!label || !['store','shortcut','registry','file'].includes(source))continue;
    const name=/^workbuddy(?: v?\d+(?:\.\d+)*)?$/i.test(label)?'WorkBuddy':aliases[label.toLowerCase()] || label;
    const key=name.toLowerCase();
    if(!apps.has(key)||source==='store')apps.set(key,{name,source});
  }
  return [...apps.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
}

export async function discoverDesktopApps(){
  if(process.platform!=='win32')return {state:'unsupported',apps:[]};
  try {
    const shell=path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await run(shell,['-NoProfile','-NonInteractive','-Command',scan],{windowsHide:true,timeout:10000});
    if(stdout.includes('scan-complete'))return {state:'ok',apps:parseDesktopApps(stdout)};
  } catch { /* Don't confuse failed inventory with an empty machine. */ }
  return {state:'failed',apps:[]};
}


// Search by the user's literal query only. Results are labels, never runnable paths.
export async function findLocalApps(query:string){
  const term=query.trim();
  if(process.platform!=='win32'||term.length<2||term.length>40)return [];
  const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
  const script=String.raw`
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
function Match-Label([string]$label){
  if($label -and $label.Length -le 40 -and $label.IndexOf($env:RINNE_APP_QUERY,[StringComparison]::OrdinalIgnoreCase) -ge 0){Write-Output $label}
}
foreach($dir in @('Programs','CommonPrograms','DesktopDirectory','CommonDesktopDirectory')){
  $folder=[Environment]::GetFolderPath($dir)
  if($folder -match '^[A-Za-z]:\\'){
    foreach($file in (Get-ChildItem -LiteralPath $folder -File -Depth 3 -Recurse -ErrorAction SilentlyContinue)){
      if($file.Extension -in '.lnk','.exe','.url','.appref-ms'){Match-Label $file.BaseName}
    }
  }
}
try {
  $shell=New-Object -ComObject Shell.Application
  foreach($app in $shell.Namespace('shell:AppsFolder').Items()){
    if($app.Path -match '^[^!]+![^!]+$'){Match-Label $app.Name}
  }
} catch {}
foreach($entry in (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue)){Match-Label $entry.DisplayName}
`;
  const {stdout}=await run(shell,['-NonInteractive','-NoProfile','-Command',script],{env:{...process.env,RINNE_APP_QUERY:term},timeout:7000,windowsHide:true});
  return [...new Set(stdout.split(/\r?\n/).map(n=>n.trim()).filter(n=>n.toLowerCase().includes(term.toLowerCase())&&/^[\p{L}\p{N}][\p{L}\p{N} _+.·-]{0,39}$/u.test(n)))].slice(0,10);
}
