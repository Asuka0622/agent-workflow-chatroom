import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = fileURLToPath(new URL('../', import.meta.url));
export const isWin = process.platform === 'win32';
const minNode = [22, 12];
const markerName = 'dist-server/.rinne-build.json';
const markerFormat = 2;
const entryFiles = ['dist/index.html', 'dist-server/server/index.js', 'dist-server/electron/main.js', 'dist-server/cli/chatroom.js'];
const buildDirs = ['src', 'server', 'shared', 'electron', 'cli', 'public', 'build', 'scripts'];
const buildFiles = ['package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.server.json', 'vite.config.ts', 'index.html'];

export function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < minNode[0] || (major === minNode[0] && minor < minNode[1])) {
    throw new Error(`需要 Node.js >= ${minNode.join('.')}.0（当前 ${process.version}），推荐使用 Node.js 24 LTS：https://nodejs.org/`);
  }
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function workingTreeInfo() {
  const { version } = readJson(path.join(rootDir, 'package.json'));
  const git = spawnSync('git', ['rev-parse', '--short=12', 'HEAD'], {
    cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000, windowsHide: true,
  });
  const revision = git.status === 0 ? git.stdout.trim() : '';
  return { version, revision };
}

export function lockedDependenciesStatus(dir = rootDir) {
  const lockPath = path.join(dir, 'package-lock.json');
  if (!fs.existsSync(lockPath)) throw new Error('缺少 package-lock.json；请恢复仓库中的锁文件后再安装。');
  const lock = readJson(lockPath).packages;
  if (!lock?.['']) throw new Error('锁文件格式无效；请恢复仓库中的 package-lock.json。');
  const pkg = readJson(path.join(dir, 'package.json'));
  for (const field of ['dependencies', 'devDependencies']) {
    const desired = pkg[field] || {};
    const locked = lock[''][field] || {};
    if (Object.keys(desired).length !== Object.keys(locked).length || Object.keys(desired).some(k => desired[k] !== locked[k])) {
      throw new Error('package.json 与 package-lock.json 不一致；请同步提交后再安装。');
    }
  }
  let installed;
  try {
    installed = readJson(path.join(dir, 'node_modules/.package-lock.json')).packages;
  } catch {
    return false;
  }
  if (!installed) return false;
  for (const [key, entry] of Object.entries(lock)) {
    if (!key) continue;
    const actual = installed[key];
    // Native optional packages can be absent on other platforms. Validate every one that is installed.
    if (!actual && (entry.optional || entry.devOptional)) continue;
    if (!actual || actual.version !== entry.version || actual.integrity !== entry.integrity) return false;
    if (!fs.existsSync(path.join(dir, key, 'package.json'))) return false;
  }
  return true;
}

function fingerprintFile(hash, dir, relative) {
  const file = path.join(dir, relative);
  hash.update(relative).update('\0');
  if (relative === 'public/models/prompt-qwen/model.gguf') {
    // The download is verified against a pinned digest by model:setup. Avoid reading 429 MB on each launch.
    const stat = fs.statSync(file);
    hash.update(`${stat.size}:${stat.mtimeMs}`).update('\0');
  } else {
    const content = fs.readFileSync(file);
    hash.update(String(content.length)).update('\0').update(content);
  }
}

export function sourceFingerprint(dir = rootDir) {
  const hash = createHash('sha256');
  hash.update(`${process.platform}:${process.arch}:${process.versions.node}\0`);
  function visit(relative) {
    const entries = fs.readdirSync(path.join(dir, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (entry.name.endsWith('.tmp') || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) fingerprintFile(hash, dir, child);
      else if (entry.isSymbolicLink()) {
        // Vite/tsc can read a linked input too; do not silently treat it as a reproducible cache hit.
        throw new Error(`构建输入不支持符号链接：${child}`);
      }
    }
  }
  for (const relative of buildFiles) fingerprintFile(hash, dir, relative);
  for (const relative of buildDirs) visit(relative);
  return hash.digest('hex');
}

function frontendAssets(dir) {
  const root = path.join(dir, 'dist', 'assets');
  const files = [];
  function visit(relative) {
    const entries = fs.readdirSync(path.join(root, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) files.push([child, fs.statSync(path.join(root, child)).size]);
      else throw new Error(`构建资源不是常规文件：${child}`);
    }
  }
  visit('');
  if (!files.some(([name, size]) => name.endsWith('.js') && size > 0)) throw new Error('构建文件缺失：dist/assets/*.js');
  return files;
}

export function currentBuild(fingerprint, dir = rootDir) {
  if (!entryFiles.every(file => fs.existsSync(path.join(dir, file)))) return false;
  if (isWin && !fs.existsSync(path.join(dir, 'bin/DoubaoRelay.exe'))) return false;
  try {
    const marker = readJson(path.join(dir, markerName));
    // The HTML can still exist after a partial copy or cleanup removes a hashed entry or lazy chunk.
    return marker.format === markerFormat && marker.fingerprint === fingerprint
      && JSON.stringify(marker.assets) === JSON.stringify(frontendAssets(dir));
  } catch {
    return false;
  }
}

export function invalidateBuild(dir = rootDir) {
  fs.rmSync(path.join(dir, markerName), { force: true });
}

export function recordBuild(fingerprint, dir = rootDir) {
  const missing = entryFiles.find(file => !fs.existsSync(path.join(dir, file)));
  if (missing) throw new Error(`构建文件缺失：${missing}`);
  if (sourceFingerprint(dir) !== fingerprint) throw new Error('构建期间源码或资源发生变化，请重新构建。');
  const assets = frontendAssets(dir);
  const target = path.join(dir, markerName);
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify({ format: markerFormat, fingerprint, assets })}\n`);
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function run(program, args, { env = process.env, cwd = rootDir } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(program)} ${args[0] ?? ''} 执行失败（${signal ?? `退出码 ${code}`}）`));
    });
  });
}

export function runNpm(args, options = {}) {
  // npm provides its own CLI path; using Node directly avoids Windows command quoting issues.
  const cli = process.env.npm_execpath;
  if (cli && path.basename(cli) === 'npm-cli.js' && fs.existsSync(cli)) {
    return run(process.execPath, [cli, ...args], options);
  }
  if (!isWin) return run('npm', args, options);
  if (!args.every(arg => /^[\w@/.:=-]+$/.test(arg))) throw new Error('不支持的 npm 参数');
  return run('cmd.exe', ['/d', '/s', '/c', `npm.cmd ${args.join(' ')}`], options);
}

export function readPort(value) {
  if (value === undefined || value === '') return 4310;
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT 必须是 1–65535 的整数；例如 PORT=4311。');
  }
  return port;
}

function canonicalDirectory(file) {
  try {
    const resolved = fs.realpathSync(path.resolve(file));
    return isWin ? resolved.toLowerCase() : resolved;
  } catch {
    const resolved = path.resolve(file);
    return isWin ? resolved.toLowerCase() : resolved;
  }
}

function portOpen(port, timeout) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const finish = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(timeout, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export async function serviceStatus(port, expectedRoot, expectedDataDir, timeout = 1000) {
  if (!await portOpen(port, timeout)) return 'free';
  return new Promise(resolve => {
    const url = `http://127.0.0.1:${port}/api/health`;
    let request;
    const timer = setTimeout(() => { request?.destroy(); resolve('other'); }, timeout);
    function finish(status) { clearTimeout(timer); resolve(status); }
    request = http.get(url, (res) => {
      if (res.statusCode !== 200 || !/^application\/json\b/i.test(res.headers['content-type'] ?? '')) {
        res.destroy(); finish('other'); return;
      }
      let bytes = 0;
      const chunks = [];
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 8192) { res.destroy(); finish('other'); }
        else chunks.push(chunk);
      });
      res.once('error', () => finish('other'));
      res.once('aborted', () => finish('other'));
      res.once('end', () => {
        try {
          const health = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const valid = health.ok === true && health.host === '127.0.0.1' && health.port === port
            && typeof health.cwd === 'string' && path.isAbsolute(health.cwd) && typeof health.dataDir === 'string'
            && canonicalDirectory(health.cwd) === canonicalDirectory(expectedRoot)
            && canonicalDirectory(path.resolve(health.cwd, health.dataDir)) === canonicalDirectory(expectedDataDir);
          finish(valid ? 'matching' : 'other');
        } catch { finish('other'); }
      });
    });
    request.once('error', () => finish('other'));
  });
}
