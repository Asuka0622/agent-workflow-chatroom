import {discoverDesktopApps,findLocalApps} from './desktopApps.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
assert.equal(process.env.GITHUB_ACTIONS,'true');
const scan=async stage=>{
 const {state,apps}=await discoverDesktopApps();
 console.log(stage,state,JSON.stringify(apps));
 assert.equal(state,'ok');
 return apps.map(a=>a.name).sort();
};
const baseline=await scan('baseline');
const names=['豆包','WorkBuddy','CodeBuddy','Kimi','千问','Muse','Dot','小豆','Gerkbot','Grok','ChatGPT','Claude','Codex','DeepSeek','Gemini'];
const labels=['Doubao','WorkBuddy 2.0','CodeBuddy','KIMI','Qianwen','Muse','Dot','小豆','Gerkbot','Grok','ChatGPT','Claude','Codex','DeepSeek','Gemini','Dotnet','KimiBackup','ClaudeExtra','Dot','Missing'];
const dir=execFileSync('powershell.exe',['-NoProfile','-Command',"[Environment]::GetFolderPath('Programs')"],{encoding:'utf8'}).trim();
const folder=fs.mkdtempSync(path.join(dir,'inventory-test-'));
try{
 const ps=`$ErrorActionPreference="Stop"
 $w=New-Object -ComObject WScript.Shell
 $i=0
 foreach($label in ($env:LABELS|ConvertFrom-Json)){
 $d=New-Item -Type Directory -Path (Join-Path $env:FIXTURE "$i")
 $link=$w.CreateShortcut((Join-Path $d.FullName 'fixture.lnk'))
 $link.TargetPath=Join-Path $env:SystemRoot 'System32\\notepad.exe'
 $link.Save()
 $i++
 }`;
 execFileSync('powershell.exe',['-NoProfile','-Command',ps],{env:{...process.env,LABELS:JSON.stringify(labels),FIXTURE:folder}});
 labels.forEach((name,i)=>fs.renameSync(path.join(folder,String(i),'fixture.lnk'),path.join(folder,String(i),name+'.lnk')));
 const after=await scan('synthetic shortcut fixtures');
 assert.deepEqual(after,[...new Set([...baseline,...names])].sort());
 for(const n of ['Muse','小豆','Dot','Gerkbot','Grok','KIMI','Qianwen']){
  const hits=await findLocalApps(n);
  console.log('lookup',n,hits.includes(n));
  assert(hits.includes(n));
 }
}finally{fs.rmSync(folder,{recursive:true,force:true})}
assert.deepEqual(await scan('restored'),baseline);
console.log('PASS',names.length);
