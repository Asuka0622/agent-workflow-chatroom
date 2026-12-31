#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { checkNode, lockedDependenciesStatus, readJson, rootDir, run, runNpm } from './launcher-utils.mjs';

const [mode = 'dir', ...options] = process.argv.slice(2);
const builderVersion = '26.18.0';
const model = path.join(rootDir, 'public/models/prompt-qwen/model.gguf');
const env = { ...process.env };
const reviewOutputs = options.filter(arg => arg.startsWith('--review-output='));
const reviewOutput = reviewOutputs[0]?.slice('--review-output='.length);

try {
  if (!['dev', 'dir', 'portable'].includes(mode) || options.some(arg => arg !== '--with-model' && !arg.startsWith('--review-output='))
      || reviewOutputs.length > 1 || (reviewOutputs.length && (mode !== 'portable' || options.includes('--with-model')
        || !/^\.rinne-package-build-[a-z0-9]{6}$/i.test(reviewOutput)))) {
    throw new Error('用法：node scripts/desktop-pack.mjs dev|dir|portable [--with-model]');
  }
  checkNode();
  if (mode !== 'dev' && (process.platform !== 'win32' || process.arch !== 'x64')) {
    throw new Error('Windows 桌面包必须在 Windows x64、x64 Node.js 环境中构建；源码网页版请运行 npm run start:fast。');
  }
  if (!lockedDependenciesStatus()) throw new Error('锁定依赖未安装或过期，请先运行 npm ci。');

  if (options.includes('--with-model')) {
    await run(process.execPath, ['scripts/setup-prompt-model.mjs'], { env });
  } else if (mode !== 'dev' && fs.existsSync(model)) {
    // Vite copies public assets verbatim, so a previously downloaded model is included.
    // Validate that file before redistributing it, without downloading anything by default.
    await run(process.execPath, ['scripts/setup-prompt-model.mjs', '--verify-only'], { env });
  }
  await run(process.execPath, ['scripts/build.mjs'], { env });

  if (mode === 'dev') {
    const electronCli = path.join(rootDir, 'node_modules/electron/cli.js');
    console.log('[desktop] 启动本地 Electron；若未缓存运行时，本次会下载。');
    await run(process.execPath, [electronCli, '.'], { env });
  } else {
    const bridge = path.join(rootDir, 'bin/DoubaoRelay.exe');
    if (!fs.existsSync(bridge)) throw new Error('Windows 桌面适配器未生成，请检查 .NET Framework 编译器。');
    const pkg = readJson(path.join(rootDir, 'package.json'));
    const output = path.join(rootDir, reviewOutput ?? pkg.build.directories.output);
    if (reviewOutput && (!fs.lstatSync(output, { throwIfNoEntry: false })?.isDirectory() || fs.readdirSync(output).length)) {
      throw new Error('候选包的独立构建目录必须已存在、为空且不是链接。');
    }
    const artifact = mode === 'portable'
      ? path.join(output, pkg.build.portable.artifactName)
      : path.join(output, 'win-unpacked', `${pkg.build.productName}.exe`);
    const before = fs.existsSync(artifact) ? fs.statSync(artifact) : null;
    console.log(`[desktop] ${pkg.version} · electron-builder@${builderVersion} · Windows x64 · ${mode} · 本地模型 ${fs.existsSync(model) ? '包含' : '未包含'}`);
    await runNpm([
      'exec', '--yes', `--package=electron-builder@${builderVersion}`, '--', 'electron-builder',
      '--win', ...(mode === 'portable' ? ['portable'] : ['--dir']), '--x64', '--publish', 'never',
      `-c.buildVersion=${pkg.version}`, // Do not substitute Electron's version or a CI build number.
      ...(reviewOutput ? [`-c.directories.output=${reviewOutput}`] : []),
    ], { env });
    const after = fs.statSync(artifact, { throwIfNoEntry: false });
    if (!after?.isFile() || after.size === 0 || (before && after.mtimeMs === before.mtimeMs && after.size === before.size)) {
      throw new Error('未检测到本次构建生成的桌面产物，未将旧版视为成功。');
    }
    console.log(`[desktop] 产物：${path.relative(rootDir, artifact)}（${(after.size / 1024 ** 2).toFixed(1)} MiB）`);
  }
} catch (error) {
  console.error(`[desktop] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
