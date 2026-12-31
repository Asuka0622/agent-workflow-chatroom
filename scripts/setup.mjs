#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkNode, currentBuild, isWin, lockedDependenciesStatus, readPort, rootDir, runNpm,
  serviceStatus, sourceFingerprint, workingTreeInfo,
} from './launcher-utils.mjs';

const args = new Set(process.argv.slice(2));
const flags = new Set(['--install', '--build', '--no-start', '--no-browser', '--cn', '--mirror', '--status', '--version', '--help', '-h']);

function openBrowser(url) {
  const [program, argv] = isWin ? ['cmd.exe', ['/d', '/s', '/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const browser = spawn(program, argv, { stdio: 'ignore', detached: true, windowsHide: true });
  browser.once('error', () => console.warn(`[setup] 无法打开浏览器，请手动访问 ${url}`));
  browser.unref();
}

async function main() {
  const unknown = [...args].find(arg => !flags.has(arg));
  if (unknown) throw new Error(`未知参数：${unknown}。用 --help 查看支持的参数。`);
  if (args.has('--help') || args.has('-h')) {
    console.log('npm run start:fast -- [--status | --version | --no-start | --no-browser | --install | --build | --cn]\n'
      + '--status 只检查环境；--install 按锁文件重装；--build 重新构建；--cn 显式使用 npm 镜像。');
    return;
  }
  const { version, revision } = workingTreeInfo();
  const identity = `RINNE RELAY ${version}${revision ? ` (Git ${revision})` : ''}`;
  if (args.has('--version')) { console.log(identity); return; }
  checkNode();
  const noStart = args.has('--no-start');
  const noBrowser = args.has('--no-browser');
  const port = readPort(process.env.PORT);
  const url = `http://127.0.0.1:${port}`;
  const dataDir = path.resolve(rootDir, process.env.AGENT_WORKFLOW_DATA_DIR || 'data');
  const installed = lockedDependenciesStatus();
  const fresh = currentBuild(sourceFingerprint());
  const needsInstall = args.has('--install') || !installed;
  const needsBuild = args.has('--build') || !fresh || needsInstall;
  console.log(`[setup] ${identity} · Node.js ${process.version} · ${process.platform}/${process.arch}`);
  if (args.has('--status')) {
    console.log(`[setup] 锁定依赖：${installed ? '已安装' : '缺失或过期'}；构建：${fresh ? '与当前来源一致' : '缺失或过期'}；监听：${url}`);
    return;
  }

  const listener = await serviceStatus(port, rootDir, dataDir);
  if (!noStart && listener === 'other') {
    throw new Error(`${url} 已被其他服务或另一个工作区占用。停止该服务或设置不同的 PORT。`);
  }
  if (listener === 'matching') {
    if (needsBuild) throw new Error(`${url} 正在运行当前工作区。请先停止它，再重装依赖或构建。`);
    if (!noStart) {
      console.log(`[setup] 当前工作区已启动：${url}`);
      if (!noBrowser) openBrowser(url);
      return;
    }
  }
  if (needsInstall) {
    const modules = path.join(rootDir, 'node_modules');
    if (fs.existsSync(modules) && fs.lstatSync(modules).isSymbolicLink()) {
      throw new Error('node_modules 指向共享目录，未覆盖它。请先更新依赖或在独立检出中安装。');
    }
    const env = { ...process.env };
    if ((args.has('--cn') || args.has('--mirror')) && !env.npm_config_registry && !env.NPM_CONFIG_REGISTRY) {
      env.npm_config_registry = 'https://registry.npmmirror.com';
    }
    console.log('[setup] 正在按 package-lock.json 安装依赖（npm ci）…');
    await runNpm(['ci', '--include=dev', '--no-audit', '--no-fund', '--prefer-offline'], { env });
  }
  if (needsBuild) {
    console.log('[setup] 正在构建前后端…');
    await runNpm(['run', 'build']);
  }
  if (noStart) {
    console.log('[setup] 已准备就绪，运行 npm run start:fast 或 npm start 即可启动。');
    return;
  }

  console.log(`[setup] 正在启动：${url}`);
  const server = spawn(process.execPath, [path.join(rootDir, 'dist-server/server/index.js')], {
    cwd: rootDir, stdio: 'inherit', env: { ...process.env, AGENT_WORKFLOW_DATA_DIR: dataDir },
  });
  const forwardSignal = (signal) => {
    if (server.exitCode === null && server.signalCode === null) server.kill(signal);
  };
  const signals = ['SIGINT', 'SIGTERM'];
  for (const signal of signals) process.once(signal, forwardSignal);
  const finished = new Promise(resolve => {
    server.once('error', error => resolve({ error }));
    server.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const startup = (async () => {
    const until = Date.now() + 20_000;
    while (Date.now() < until) {
      const state = await serviceStatus(port, rootDir, dataDir, 500);
      if (state === 'matching') return { ready: true };
      if (server.exitCode !== null || server.signalCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return { ready: false };
  })();
  try {
    const outcome = await Promise.race([startup, finished]);
    if (!outcome.ready) {
      if (outcome.error) throw outcome.error;
      if (outcome.signal) { process.exitCode = outcome.signal === 'SIGINT' ? 130 : 143; return; }
      if (server.exitCode === null && server.signalCode === null) server.kill();
      throw new Error(`无法在 ${url}/api/health 确认当前工作区已启动。请检查上方日志、端口与数据目录。`);
    }
    console.log(`[setup] 当前工作区已通过启动检查：${url}`);
    if (!noBrowser) openBrowser(url);
    const exit = await finished;
    if (exit.error) throw exit.error;
    process.exitCode = exit.code ?? (exit.signal === 'SIGINT' ? 130 : 143);
  } finally {
    for (const signal of signals) process.removeListener(signal, forwardSignal);
  }
}

try {
  await main();
} catch (error) {
  console.error(`[setup] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
