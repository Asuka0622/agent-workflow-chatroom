import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataDirPath } from './store.js';

export async function openDoubaoEdge(source: string, code: string, site: 'deepseek' | 'doubao') {
  const edge = ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA']
    .map(k => process.env[k]).filter((s): s is string => !!s)
    .map(s => path.join(s,'Microsoft','Edge','Application','msedge.exe')).find(file => fs.existsSync(file));
  if (!edge || !source) throw new Error('找不到 Edge 或豆包扩展');
  const extension = path.join(dataDirPath(),site + '-web','relay-web-v2');
  fs.mkdirSync(extension, { recursive: true, mode: 0o700 });
  for (const name of ['manifest.json','verification.js','content.js','popup.js','popup.html']) {
    fs.copyFileSync(path.join(source,name),path.join(extension,name));
  }
  const worker = fs.readFileSync(path.join(source,'worker.js'),'utf8');
  fs.writeFileSync(path.join(extension,'worker.js'), 'const autoConnect = true;\n' + worker);
  if (code) fs.writeFileSync(path.join(extension,'connect.json'),JSON.stringify({code}),{mode:0o600});
  const child = spawn(edge, [
    '--user-data-dir=' + webProfile(site), '--no-first-run', '--no-default-browser-check',
    '--disable-extensions-except=' + extension, '--load-extension=' + extension,
    (site === 'deepseek' ? 'https://chat.deepseek.com/' : 'https://www.doubao.com/chat/') + '#rinne-relay',
  ], { detached: true, stdio: 'ignore' });
  await new Promise<void>((resolve, reject) => {
    child.once('error',reject);
    child.once('spawn',()=>{child.unref(); resolve();});
  });
}



import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// During sign-in the extension may not yet be paired. Only activate our own Edge profile.
export async function focusWebWindow(site: 'doubao' | 'deepseek'): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const script = [
    'Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public class RelayFocus { [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h,int n); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); }\'',
    '$arg = "--user-data-dir=" + $env:RELAY_EDGE_PROFILE',
    'foreach($proc in (Get-CimInstance Win32_Process -Filter "Name=\'msedge.exe\'")) {',
    'if(!$proc.CommandLine -or $proc.CommandLine.Contains("--type=") -or !$proc.CommandLine.Replace(([char]34).ToString(),"").Contains($arg+" ")){continue}',
    '$p=Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue',
    'if (!$p.MainWindowHandle -or $p.MainWindowTitle -notmatch $env:RELAY_WEB_TITLE){continue}',
    '$h=$p.MainWindowHandle',
    'if([RelayFocus]::IsIconic($h)){[void][RelayFocus]::ShowWindowAsync($h,9)}',
    '[void][RelayFocus]::SetForegroundWindow($h)',
    'Write-Output "found";break',
    '}'
  ].join('\n');
  try {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout} = await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
      windowsHide:true,timeout:4000,env:{...process.env,RELAY_WEB_TITLE:site==='doubao'?'豆包|Doubao':'DeepSeek',RELAY_EDGE_PROFILE:webProfile(site)}
    });
    return stdout.trim()==='found';
  } catch { return false; }
}


function webProfile(site: 'doubao' | 'deepseek') {
  const root = path.join(dataDirPath(), site + '-web');
  const updated = path.join(root, 'profile-v2');
  return site === 'doubao' && fs.existsSync(updated) ? updated : path.join(root, 'profile');
}
