#!/usr/bin/env node
/**
 * Fast 1-click local setup & launcher:
 * 1. Checks Node.js >= 20
 * 2. Auto-races npmjs.org vs npmmirror.com (1.5s probe) to pick the fastest registry automatically
 * 3. Installs dependencies with --no-audit --no-fund --prefer-offline (only if node_modules missing or --install passed)
 * 4. Runs parallel build (only if dist/ or dist-server/ missing or --build passed)
 * 5. Starts local server and opens browser once localhost is actually accepting connections (unless --no-start)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const forceInstall = args.has('--install');
const forceBuild = args.has('--build');
const noStart = args.has('--no-start');
const noBrowser = args.has('--no-browser');
const isWin = process.platform === 'win32';
const port = Number(process.env.PORT || 4310);
const url = `http://127.0.0.1:${port}`;

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 20) {
  console.error(`[setup] 需要 Node.js >= 20（当前 v${process.versions.node}），请先升级 Node.js：https://nodejs.org/`);
  process.exit(1);
}

async function probeUrl(target, timeoutMs = 1600) {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(target, { method: 'HEAD', signal: ac.signal });
    clearTimeout(timer);
    if (res.ok || res.status < 500) return Date.now() - t0;
    return Infinity;
  } catch {
    clearTimeout(timer);
    return Infinity;
  }
}

async function pickFastestRegistry() {
  if (process.env.npm_config_registry) return process.env.npm_config_registry;
  if (args.has('--cn') || args.has('--mirror')) return 'https://registry.npmmirror.com';
  const [officialMs, mirrorMs] = await Promise.all([
    probeUrl('https://registry.npmjs.org/-/ping'),
    probeUrl('https://registry.npmmirror.com/-/ping'),
  ]);
  if (mirrorMs < officialMs && mirrorMs < 1500) {
    console.log(`[setup] 检测到镜像源更快（npmmirror ${mirrorMs}ms vs npmjs ${officialMs === Infinity ? '超时' : `${officialMs}ms`}），自动使用国内加速源`);
    return 'https://registry.npmmirror.com';
  }
  console.log(`[setup] 使用官方源 registry.npmjs.org（${officialMs === Infinity ? '默认' : `${officialMs}ms`}）`);
  return 'https://registry.npmjs.org';
}

function runNpm(npmArgs, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const cmd = isWin ? 'cmd.exe' : 'npm';
    const finalArgs = isWin ? ['/d', '/s', '/c', `npm ${npmArgs.join(' ')}`] : npmArgs;
    const child = spawn(cmd, finalArgs, {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv },
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`npm ${npmArgs[0]} exited with code ${code}`));
    });
  });
}

function isServerListening() {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/workflow`, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser(targetUrl) {
  if (isWin) {
    spawn('cmd.exe', ['/d', '/s', '/c', 'start', '', targetUrl], { stdio: 'ignore', detached: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [targetUrl], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [targetUrl], { stdio: 'ignore', detached: true }).unref();
  }
}

const tTotal = Date.now();

// 1. Install dependencies only when missing or forced
const hasNodeModules = fs.existsSync(path.join(rootDir, 'node_modules', 'express'))
  && fs.existsSync(path.join(rootDir, 'node_modules', 'vite'));

if (forceInstall || !hasNodeModules) {
  const registry = await pickFastestRegistry();
  const hasLock = fs.existsSync(path.join(rootDir, 'package-lock.json'));
  const installCmd = hasLock && !forceInstall ? 'ci' : 'install';
  console.log(`[setup] 正在安装依赖（npm ${installCmd} --no-audit --no-fund）...`);
  const tInst = Date.now();
  await runNpm([installCmd, '--no-audit', '--no-fund', '--prefer-offline', `--registry=${registry}`]);
  console.log(`[setup] 依赖安装完成（${((Date.now() - tInst) / 1000).toFixed(1)}s）`);
}

// 2. Build only when artifacts are missing or forced
const hasDist = fs.existsSync(path.join(rootDir, 'dist', 'index.html'))
  && fs.existsSync(path.join(rootDir, 'dist-server', 'server', 'index.js'));

if (forceBuild || !hasDist) {
  console.log('[setup] 正在并行构建前后端...');
  await runNpm(['run', 'build']);
}

if (noStart) {
  console.log(`[setup] 本地部署准备完成（总耗时 ${((Date.now() - tTotal) / 1000).toFixed(1)}s），运行 npm start 即可启动。`);
  process.exit(0);
}

// 3. If already running, just open browser
if (await isServerListening()) {
  console.log(`[setup] 检测到本地服务已在运行：${url}`);
  if (!noBrowser) openBrowser(url);
  process.exit(0);
}

// 4. Start server and wait until ready before opening browser
console.log(`[setup] 正在启动本地服务（${url}）...`);
const server = spawn(process.execPath, [path.join(rootDir, 'dist-server', 'server', 'index.js')], {
  cwd: rootDir,
  stdio: 'inherit',
  env: process.env,
});

server.on('exit', (code) => process.exit(code ?? 0));

if (!noBrowser) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await isServerListening()) {
      openBrowser(url);
      break;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}
