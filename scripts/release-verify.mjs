#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkNode, rootDir, runNpm } from './launcher-utils.mjs';

const manifestName = 'package-review.json';
const reviewBuildPrefix = '.rinne-package-build-';
const modelPath = 'public/models/prompt-qwen/model.gguf';
const relayPath = 'bin/DoubaoRelay.exe';
const sourceOutputs = ['node_modules/', 'dist/', 'dist-server/', 'release/', relayPath];
const fullSha = /^[a-f0-9]{40}$/i;
const sha256 = /^[a-f0-9]{64}$/;

function git(root, args) {
  return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 15_000 });
}

function readSource(root, expectedCommit) {
  if (!fullSha.test(expectedCommit ?? '')) throw new Error('请提供已复核的 40 位 Git 提交号。');
  const commit = git(root, ['rev-parse', 'HEAD']).toString().trim();
  if (commit !== expectedCommit.toLowerCase()) throw new Error(`当前 HEAD ${commit} 与指定提交不一致。`);
  const tree = git(root, ['rev-parse', 'HEAD^{tree}']).toString().trim();
  const pkg = JSON.parse(git(root, ['show', 'HEAD:package.json']).toString());
  const lock = git(root, ['show', 'HEAD:package-lock.json']);
  const electron = JSON.parse(lock.toString()).packages?.['node_modules/electron']?.version;
  const artifact = pkg.build?.portable?.artifactName;
  const product = pkg.build?.productName;
  if (!pkg.version || !electron || typeof artifact !== 'string' || !/^[\w.-]+\.exe$/i.test(artifact)
      || typeof product !== 'string' || !/^[\w.-]+$/.test(product)) {
    throw new Error('提交中缺少可验证的桌面包配置或 Electron 锁定版本。');
  }
  return {
    source: { commit, tree, lockSha256: createHash('sha256').update(lock).digest('hex') },
    version: pkg.version,
    electron,
    artifact,
    product,
  };
}

function assertClean(root, allowedOutputs) {
  // Refuse assume-unchanged/skip-worktree entries rather than trusting a partial Git status.
  const index = git(root, ['ls-files', '-v', '-z']).toString().split('\0');
  const abnormal = index.find(entry => entry && !entry.startsWith('H '));
  if (abnormal) throw new Error(`Git 索引包含未正常检出的文件：${JSON.stringify(abnormal.slice(2))}`);
  const status = git(root, ['status', '--porcelain=v1', '--no-renames', '-z', '--untracked-files=all', '--ignored=matching'])
    .toString().split('\0');
  const unexpected = status.find(entry => entry && (!entry.startsWith('!! ') || !allowedOutputs.includes(entry.slice(3))));
  if (unexpected) throw new Error(`工作区不是干净的打包检出：${JSON.stringify(unexpected.slice(3))}。请使用新的检出目录，不要清理正在使用的目录。`);
}

function assertAbsent(root, entries) {
  for (const relative of entries) {
    if (fs.lstatSync(path.join(root, relative), { throwIfNoEntry: false })) {
      throw new Error(`不能使用已有的打包输入或产物：${relative}。请使用新的检出目录。`);
    }
  }
}

export function preflight(root, expectedCommit) {
  const source = readSource(root, expectedCommit);
  assertClean(root, []);
  assertAbsent(root, [...sourceOutputs.map(entry => entry.replace(/\/$/, '')), 'data', '.local-tools', modelPath]);
  return source;
}

function regularFile(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size === 0) throw new Error(`产物不是非空常规文件：${path.basename(file)}`);
  return stat;
}

function regularDir(dir) {
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`产物目录不存在或不是常规目录：${path.basename(dir)}`);
  }
}

function assertPe(file, allowedMachines) {
  const { size } = regularFile(file);
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(64);
  const coff = Buffer.alloc(24);
  try {
    const read = fs.readSync(fd, header, 0, header.length, 0);
    const offset = header.readUInt32LE(0x3c);
    if (read !== header.length || header.toString('ascii', 0, 2) !== 'MZ' || offset < header.length
        || offset + coff.length > size || fs.readSync(fd, coff, 0, coff.length, offset) !== coff.length
        || coff.readUInt32LE(0) !== 0x00004550 || !allowedMachines.includes(coff.readUInt16LE(4))) {
      throw new Error(`Windows PE 签名或目标架构不符：${path.basename(file)}`);
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function artifactDigest(file) {
  const { size } = regularFile(file);
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(file)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  if (bytes !== size) throw new Error('读取时产物大小发生变化。');
  return { bytes, sha256: hash.digest('hex') };
}

export async function recordCandidate(dir, source, nodeVersion = process.versions.node) {
  regularDir(dir);
  const unpacked = path.join(dir, 'win-unpacked');
  const resources = path.join(unpacked, 'resources');
  const bin = path.join(resources, 'bin');
  for (const folder of [unpacked, resources, bin]) regularDir(folder);
  // The portable target may use an x86 NSIS launcher around the x64 application.
  const portable = path.join(dir, source.artifact);
  assertPe(portable, [0x014c, 0x8664]);
  assertPe(path.join(unpacked, `${source.product}.exe`), [0x8664]);
  assertPe(path.join(bin, 'DoubaoRelay.exe'), [0x8664]);
  regularFile(path.join(resources, 'app.asar'));

  const manifest = {
    format: 1,
    source: source.source,
    version: source.version,
    target: 'windows-x64-portable',
    toolchain: { node: nodeVersion, electron: source.electron },
    options: { optionalPromptModel: 'not-bundled', codeSigning: 'not-requested' },
    artifact: { name: source.artifact, ...(await artifactDigest(portable)) },
  };
  fs.writeFileSync(path.join(dir, manifestName), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  return manifest;
}

function hasExactKeys(value, keys) {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

async function readCandidate(dir, source) {
  regularDir(dir);
  const manifestPath = path.join(dir, manifestName);
  if (regularFile(manifestPath).size > 16_384) throw new Error('打包清单过大。');
  const info = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!hasExactKeys(info, ['format', 'source', 'version', 'target', 'toolchain', 'options', 'artifact'])
      || !hasExactKeys(info.source, ['commit', 'tree', 'lockSha256'])
      || !hasExactKeys(info.toolchain, ['node', 'electron'])
      || !hasExactKeys(info.options, ['optionalPromptModel', 'codeSigning'])
      || !hasExactKeys(info.artifact, ['name', 'bytes', 'sha256'])
      || info.format !== 1 || info.target !== 'windows-x64-portable' || info.version !== source.version
      || info.source?.commit !== source.source.commit || info.source?.tree !== source.source.tree
      || info.source?.lockSha256 !== source.source.lockSha256 || info.toolchain?.electron !== source.electron
      || !/^\d+\.\d+\.\d+$/.test(info.toolchain?.node ?? '')
      || info.options?.optionalPromptModel !== 'not-bundled' || info.options?.codeSigning !== 'not-requested'
      || info.artifact?.name !== source.artifact || !sha256.test(info.artifact?.sha256 ?? '')
      || !Number.isSafeInteger(info.artifact.bytes) || info.artifact.bytes <= 0) {
    throw new Error('打包清单与指定源码或产物格式不符。');
  }
  // Never derive a path from the recipient's manifest.
  const portable = path.join(dir, source.artifact);
  assertPe(portable, [0x014c, 0x8664]);
  const actual = await artifactDigest(portable);
  if (actual.bytes !== info.artifact.bytes || actual.sha256 !== info.artifact.sha256) {
    throw new Error('便携包大小或 SHA-256 与清单不符。');
  }
  return info;
}

export async function verifyCandidate(dir, source) {
  regularDir(dir);
  const allowed = new Set([source.artifact, manifestName]);
  const entries = fs.readdirSync(dir);
  if (entries.length !== allowed.size || entries.some(name => !allowed.has(name))) {
    throw new Error('候选交付目录只能包含指定 EXE 与 package-review.json。请勿分发整个开发打包目录。');
  }
  return readCandidate(dir, source);
}

export async function exportCandidate(privateDir, destination, source) {
  // Build output can contain builder-debug.yml with local paths, win-unpacked and temporary files.
  // Don't sweep or mutate either directory. Copy only the two verified regular files into a new one.
  await readCandidate(privateDir, source);
  fs.mkdirSync(destination); // Existing (even empty) destination is never replaced.
  for (const name of [source.artifact, manifestName]) {
    fs.copyFileSync(path.join(privateDir, name), path.join(destination, name), fs.constants.COPYFILE_EXCL);
  }
  return verifyCandidate(destination, source);
}

export function assertBinaryMetadata(files, version) {
  const normalized = /^\d+\.\d+\.\d+$/.test(version) ? `${version}.0` : version;
  if (!Array.isArray(files) || files.length !== 2
      || files.some(file => !file || (file.fileVersion !== version && file.fileVersion !== normalized))) {
    throw new Error('便携外壳或解包后的主程序版本与项目版本不一致，不能交付候选包。');
  }
  if (files.some(file => file.signature !== 'NotSigned')) {
    throw new Error('便携外壳或主程序不符合未签名候选包的要求。');
  }
}

function powerShellFailure(reason, description, status) {
  // Status is the only variable detail reported. Never echo an exception, command, output or path.
  const exit = Number.isInteger(status) && status >= -0x80000000 && status <= 0xffffffff ? `; exit=${status}` : '';
  return new Error(`无法用系统 Windows PowerShell 读取 EXE 版本与签名状态（${reason}${exit}：${description}），不能交付候选包。`);
}

function windowsPowerShellHome(parentEnv) {
  // Windows treats environment keys case-insensitively. Do not select one of conflicting aliases.
  const roots = Object.entries(parentEnv).filter(([key]) => /^SystemRoot$/i.test(key)).map(([, value]) => {
    if (typeof value !== 'string' || !/^[a-z]:[\\/][^\\/]/i.test(value)
        || /[<>:"|?*;\x00-\x1f]/.test(value.slice(2))
        || value.slice(3).split(/[\\/]/).some(segment => segment === '.' || segment === '..')) return null;
    return path.win32.normalize(value).replace(/\\+$/, '');
  });
  if (!roots[0] || roots.some(root => root?.toLowerCase() !== roots[0].toLowerCase())) {
    throw powerShellFailure('PS_SYSTEM_ROOT', 'SystemRoot 缺失或无效');
  }
  return { systemRoot: roots[0], home: path.win32.join(roots[0], 'System32', 'WindowsPowerShell', 'v1.0') };
}

function classifyPowerShellError(error) {
  const status = error?.status;
  const code = error?.code;
  if (code === 'ENOENT') return powerShellFailure('PS_MISSING', '找不到系统 PowerShell', status);
  if (code === 'EACCES' || code === 'EPERM') return powerShellFailure('PS_ACCESS', '系统 PowerShell 不可执行', status);
  if (code === 'ETIMEDOUT') return powerShellFailure('PS_TIMEOUT', '读取超时', status);
  if (code === 'ENOBUFS' || code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return powerShellFailure('PS_OUTPUT_LIMIT', '输出超过允许大小', status);
  }
  // Only recognize a known failure class in a bounded stderr window; never return stderr.
  const raw = error?.stderr;
  const stderr = typeof raw === 'string' ? raw.slice(0, 16_384)
    : Buffer.isBuffer(raw) ? raw.subarray(0, 16_384).toString('utf8') : '';
  if (/System\.Security\.AccessControl\.ObjectSecurity/i.test(stderr)
      && /TypeData|duplicate|already|重复|已存在|已定义/i.test(stderr)) {
    return powerShellFailure('PS_SECURITY_TYPEDATA', 'Security 模块类型数据冲突', status);
  }
  if (error?.signal) return powerShellFailure('PS_TERMINATED', '读取进程异常结束', status);
  return powerShellFailure('PS_EXEC', '读取进程失败', status);
}

export function readWindowsBinaryMetadata(dir, source, { parentEnv = process.env, run = execFileSync } = {}) {
  const { systemRoot, home } = windowsPowerShellHome(parentEnv);
  const powerShell = path.win32.join(home, 'powershell.exe');
  const env = { ...parentEnv };
  for (const key of Object.keys(env)) {
    if (/^(?:SystemRoot|PSModulePath|RINNE_QA_(?:PORTABLE|INNER)_EXE)$/i.test(key)) delete env[key];
  }
  env.SystemRoot = systemRoot;
  env.PSModulePath = path.win32.join(home, 'Modules');
  env.RINNE_QA_PORTABLE_EXE = path.win32.join(dir, source.artifact);
  env.RINNE_QA_INNER_EXE = path.win32.join(dir, 'win-unpacked', `${source.product}.exe`);

  // No inherited PS7 / custom module search paths. PS5.1 startup itself can prepend user/system
  // modules, so narrow the search path again in the child before resolving any module cmdlets.
  // Use -LiteralPath and environment variables, not PowerShell source containing local paths.
  const script = String.raw`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
    $PSModuleAutoLoadingPreference = 'ModuleQualified'
    Microsoft.PowerShell.Core\Import-Module -Name ([IO.Path]::Combine($env:PSModulePath, 'Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Security.psd1'))
    $files = foreach ($file in @($env:RINNE_QA_PORTABLE_EXE, $env:RINNE_QA_INNER_EXE)) {
      [pscustomobject]@{
        fileVersion = (Microsoft.PowerShell.Management\Get-Item -LiteralPath $file).VersionInfo.FileVersion
        signature = (Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $file).Status.ToString()
      }
    }
    Microsoft.PowerShell.Utility\ConvertTo-Json -InputObject @($files) -Compress
  `;
  let stdout;
  try {
    stdout = run(powerShell, ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', env, windowsHide: true, timeout: 30_000, maxBuffer: 16_384,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw classifyPowerShellError(error);
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw powerShellFailure('PS_JSON', '无法解析读取结果');
  }
}

export function verifyWindowsBinaryMetadata(dir, source, options) {
  assertBinaryMetadata(readWindowsBinaryMetadata(dir, source, options), source.version);
}

async function buildCandidate(root, expectedCommit) {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('打包验证必须在 Windows x64、x64 Node.js 运行；本机可用 preflight 或 verify，只读验证不会构建。');
  }
  checkNode();
  const source = preflight(root, expectedCommit);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(?:(?:WIN_)?CSC_(?:LINK|KEY_PASSWORD|NAME|FINGERPRINT|IDENTITY_AUTO_DISCOVERY)|ELECTRON_BUILDER_DISABLE_BUILD_CACHE)$/i.test(key)) {
      delete env[key];
    }
  }
  env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  env.ELECTRON_BUILDER_DISABLE_BUILD_CACHE = 'true';
  const options = { cwd: root, env };
  await runNpm(['ci'], options);
  await runNpm(['run', 'typecheck'], options);
  await runNpm(['test'], options);
  assertClean(root, ['node_modules/']);
  assertAbsent(root, ['dist', 'dist-server', 'release', relayPath, modelPath]);
  const privateDir = fs.mkdtempSync(path.join(root, reviewBuildPrefix));
  try {
    await runNpm(['run', 'desktop:build', '--', `--review-output=${path.basename(privateDir)}`], options);
    await runNpm(['run', 'test:production'], options);
    assertClean(root, [...sourceOutputs, `${path.basename(privateDir)}/`]);
    assertAbsent(root, ['release', modelPath, 'dist/models/prompt-qwen/model.gguf']);
    readSource(root, expectedCommit); // Reject a revision change during the build.
    await recordCandidate(privateDir, source);
    verifyWindowsBinaryMetadata(privateDir, source);
    return await exportCandidate(privateDir, path.join(root, 'release'), source);
  } finally {
    // Only remove the fresh private staging directory allocated by this invocation.
    fs.rmSync(privateDir, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 });
  }
}

function printCandidate(info) {
  console.log(`[package-verify] ${info.source.commit} · ${info.artifact.name} · ${info.artifact.bytes} 字节`);
  console.log(`[package-verify] SHA-256: ${info.artifact.sha256}；仅验证产物，尚未运行 Windows 桌面验收。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [mode, commit, dir, ...extra] = process.argv.slice(2);
  try {
    if (mode === 'preflight' && commit && !dir) {
      const source = preflight(rootDir, commit);
      console.log(`[package-verify] 干净源码 ${source.source.commit}；未执行打包。`);
    } else if (mode === 'build' && commit && !dir) {
      printCandidate(await buildCandidate(rootDir, commit));
    } else if (mode === 'verify' && commit && dir && extra.length === 0) {
      printCandidate(await verifyCandidate(path.resolve(dir), readSource(rootDir, commit)));
    } else {
      throw new Error('用法：node scripts/release-verify.mjs preflight|build <40位提交号>，或 verify <40位提交号> <产物目录>');
    }
  } catch (error) {
    console.error(`[package-verify] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
