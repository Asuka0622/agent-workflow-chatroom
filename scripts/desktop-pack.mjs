#!/usr/bin/env node
/**
 * On-demand Electron desktop packager.
 * Keeps `electron-builder` (~200 packages / ~55MB) out of default `npm install`
 * so web/local users deploy fast, while desktop packaging still works in 1 command
 * with automatic Electron mirror selection when GitHub Releases is slow.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] || 'dir'; // 'dir' | 'portable' | 'dev'
const isWin = process.platform === 'win32';
const EB_VERSION = '26.18.0';

async function probeUrl(target, timeoutMs = 1800) {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(target, { method: 'HEAD', signal: ac.signal });
    clearTimeout(timer);
    return res.status < 500 ? Date.now() - t0 : Infinity;
  } catch {
    clearTimeout(timer);
    return Infinity;
  }
}

async function resolveElectronMirrorEnv() {
  const env = { ...process.env };
  if (env.ELECTRON_MIRROR) return env;
  const [ghMs, cnMs] = await Promise.all([
    probeUrl('https://github.com/electron/electron/releases'),
    probeUrl('https://npmmirror.com/mirrors/electron/'),
  ]);
  if (cnMs < ghMs && cnMs < 1800) {
    console.log(`[desktop] 检测到国内镜像更快（npmmirror ${cnMs}ms vs GitHub ${ghMs === Infinity ? '超时' : `${ghMs}ms`}），自动启用 Electron 镜像加速`);
    env.ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
    env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';
  }
  return env;
}

function runCmd(cmdStr, env) {
  return new Promise((resolve, reject) => {
    const child = isWin
      ? spawn('cmd.exe', ['/d', '/s', '/c', cmdStr], { cwd: rootDir, stdio: 'inherit', env })
      : spawn('sh', ['-c', cmdStr], { cwd: rootDir, stdio: 'inherit', env });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed (${code}): ${cmdStr}`));
    });
  });
}

const env = await resolveElectronMirrorEnv();

// The desktop distribution includes the offline model as a Vite public asset.
if (mode !== 'dev') await runCmd('node scripts/setup-prompt-model.mjs', env);
// 1. Always build server + frontend first (parallel)
await runCmd('node scripts/build.mjs', env);

if (mode === 'dev') {
  const electronBin = path.join(rootDir, 'node_modules', 'electron', 'dist', isWin ? 'electron.exe' : 'electron');
  if (!fs.existsSync(electronBin)) {
    console.log('[desktop] 首次运行桌面开发模式，正在下载 Electron 二进制...');
    await runCmd('node node_modules/electron/install.js', env);
  }
  await runCmd('npx electron .', env);
  process.exit(0);
}

const ebArgs = mode === 'portable' ? '--win portable' : '--win --dir';
console.log(`[desktop] 正在使用 electron-builder@${EB_VERSION} 打包（${mode}）...`);
await runCmd(`npx --yes electron-builder@${EB_VERSION} ${ebArgs}`, env);
