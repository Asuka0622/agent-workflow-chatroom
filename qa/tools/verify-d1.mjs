// D1 验证：Host 白名单（防 DNS 重绑定）+ launch-terminal 命令白名单（防 RCE）
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const MARKER = path.join(os.tmpdir(), 'rinne-rce-proof.txt');

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

// Node 的 fetch 会丢弃 Host 头，所以伪造 Host 必须用 curl.exe
const curl = (args) => {
  try {
    return execFileSync('curl.exe', ['-s', '-o', '-', '-w', '\n%{http_code}', ...args], { encoding: 'utf8' });
  } catch (err) {
    return `ERR ${err.message}`;
  }
};
const withHost = (host, url, extra = []) => {
  const out = curl(['-H', `Host: ${host}`, ...extra, url]);
  const idx = out.lastIndexOf('\n');
  return { status: Number(out.slice(idx + 1).trim()), body: out.slice(0, idx) };
};
const json = async (p, method = 'GET', body) => {
  const r = await fetch(BASE + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json: parsed };
};

fs.rmSync(MARKER, { force: true });

// ---------- Host 白名单 ----------
for (const host of ['evil.com', 'localhost.evil.com', '127.0.0.1.evil.com', 'attacker.example']) {
  const r = withHost(host, `${BASE}/api/health`);
  rec(`伪造 Host: ${host} → 403`, r.status === 403 && r.body.includes('仅允许通过本机回环地址'), `status=${r.status} body=${r.body.slice(0, 80)}`);
}
const legal = withHost('127.0.0.1:4310', `${BASE}/api/health`);
rec('合法 Host: 127.0.0.1:4310 → 200', legal.status === 200, `status=${legal.status}`);
const legal2 = withHost('localhost:4310', `${BASE}/api/health`);
rec('合法 Host: localhost:4310 → 200', legal2.status === 200, `status=${legal2.status}`);

const forgedRead = withHost('evil.com', `${BASE}/api/workspace/read?cwd=${encodeURIComponent(APP)}&file=package.json`);
rec('伪造 Host 读工作区文件 → 403 且无内容', forgedRead.status === 403 && !forgedRead.body.includes('agent-workflow'), `status=${forgedRead.status}`);
const forgedRuns = withHost('evil.com', `${BASE}/api/runs`);
rec('伪造 Host 读会话列表 → 403', forgedRuns.status === 403, `status=${forgedRuns.status}`);

// ---------- CORS 仍然只放行本机 ----------
const corsEvil = curl(['-s', '-D', '-', '-o', 'NUL', '-H', 'Origin: http://evil.com', `${BASE}/api/health`]);
rec('跨站 Origin 无 Access-Control-Allow-Origin', !/access-control-allow-origin/i.test(corsEvil), '');
const preflight = curl(['-s', '-D', '-', '-o', 'NUL', '-X', 'OPTIONS', '-H', 'Origin: http://evil.com', '-H', 'Access-Control-Request-Method: POST', `${BASE}/api/runs`]);
rec('跨站预检无 ACAO 头', !/access-control-allow-origin/i.test(preflight), '');

// ---------- launch-terminal 命令白名单 ----------
const rce = await json('/api/providers/launch-terminal', 'POST', {
  command: `powershell -NoProfile -Command "Set-Content -LiteralPath '${MARKER}' -Value pwned"`,
  title: 'qa',
  autoRun: true,
});
rec('任意命令自动执行 → 403', rce.status === 403, `status=${rce.status} body=${rce.text.slice(0, 90)}`);
rec('RCE 标记文件未生成', !fs.existsSync(MARKER), MARKER);

const comment = await json('/api/providers/launch-terminal', 'POST', { command: '# 只是注释', autoRun: true });
rec('注释命令 → 400', comment.status === 400, `status=${comment.status}`);

const providers = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'providers.json'), 'utf8'));
const saved = (providers.find((p) => p.installCmd && !p.installCmd.trim().startsWith('#')) || {}).installCmd;
if (saved) {
  const ok = await json('/api/providers/launch-terminal', 'POST', { command: saved.trim(), title: 'qa', autoRun: true });
  rec('已保存的安装命令 → 200 放行', ok.status === 200 && ok.json?.ok === true, `status=${ok.status} body=${ok.text.slice(0, 90)}`);
  if (ok.json?.pid) {
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${ok.json.pid} -Force -ErrorAction SilentlyContinue`]);
      rec('测试终端已关闭', true, `pid=${ok.json.pid}`);
    } catch {
      rec('测试终端已关闭', false, `pid=${ok.json.pid}`);
    }
  }
} else {
  rec('已保存的安装命令 → 200 放行', false, 'providers.json 中没有可用的 installCmd');
}

const manual = await json('/api/providers/launch-terminal', 'POST', { command: 'echo hello', title: 'qa', autoRun: false });
rec('autoRun=false 仍可打开终端（不执行）', manual.status === 200, `status=${manual.status}`);
if (manual.json?.pid) {
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Stop-Process -Id ${manual.json.pid} -Force -ErrorAction SilentlyContinue`]);
  } catch {}
}

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d1.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
