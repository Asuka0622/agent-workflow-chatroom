import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// No SDK or global compiler installation is needed on Windows 10/11 x64.
if (process.platform === 'win32') {
  const root = fileURLToPath(new URL('../',import.meta.url));
  const fw = path.join(process.env.SystemRoot || 'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319');
  const source = path.join(root,'scripts','DoubaoRelay.cs');
  const client = path.join(root,'scripts','DesktopClient.cs');
  const output = path.join(root,'bin','DoubaoRelay.exe');
  const refs = ['UIAutomationClient','UIAutomationTypes','WindowsBase']
    .map(name=>'/r:'+path.join(fw,'WPF',name+'.dll'));
  if(!fs.existsSync(output) || fs.statSync(output).mtimeMs<Math.max(fs.statSync(source).mtimeMs,fs.statSync(client).mtimeMs)) {
    const result=spawnSync(path.join(fw,'csc.exe'),['/nologo','/platform:x64','/codepage:65001',...refs,'/out:'+output,source,client],
      {cwd:root,stdio:'inherit',windowsHide:true});
    if(result.error) throw result.error;
    if(result.status!==0) throw new Error('豆包桌面适配器编译失败');
  }
}
