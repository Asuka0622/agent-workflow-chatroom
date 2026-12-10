// D4 / D15 验证：工作区与附件路径必须落在「已授权根目录」内，git-diff 不得读仓库外文件
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const OUT = path.join(os.tmpdir(), 'rinne-d4-outside'); // 不在任何授权根内
const INREPO = path.join(APP, '.qa-d4-repo'); // 授权根内的临时 git 仓库
const ROUNDTRIP = path.join(APP, 'qa-d4-roundtrip.txt');

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const q = (s) => encodeURIComponent(s);
const get = async (p) => {
  const r = await fetch(BASE + p);
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json };
};
const post = async (p, body, method = 'POST') => {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json };
};

// ---------- 准备 ----------
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'secret.txt'), 'D4-SECRET-OUTSIDE-ROOT\n', 'utf8');

fs.rmSync(INREPO, { recursive: true, force: true });
fs.mkdirSync(INREPO, { recursive: true });
const git = (...args) => execFileSync('git', args, { cwd: INREPO, encoding: 'utf8' });
git('init', '-q');
git('config', 'user.email', 'qa@local');
git('config', 'user.name', 'qa');
fs.writeFileSync(path.join(INREPO, 'tracked.txt'), 'v1\n', 'utf8');
git('add', '.');
git('commit', '-q', '-m', 'init');
fs.writeFileSync(path.join(INREPO, 'tracked.txt'), 'v2\n', 'utf8');
fs.writeFileSync(path.join(INREPO, 'untracked.txt'), 'hello-untracked\n', 'utf8');

const WIN_INI = 'C:\\Windows\\win.ini';
const winIniText = fs.readFileSync(WIN_INI, 'utf8');
const winIniMark = winIniText.split(/\r?\n/).find((l) => l.trim().length > 8) || 'fonts';

const room = await post('/api/runs', { title: 'D4 验证会话', repoPath: APP, executionMode: 'mock', startWorkflow: false });
const ROOM = room.json?.run?.id;

// ---------- D4：未授权根目录一律 403 ----------
const denied = async (name, res, forbiddenMark) => {
  const ok = res.status === 403 && !res.text.includes(forbiddenMark);
  rec(name, ok, `status=${res.status} body=${res.text.slice(0, 120)}`);
};

await denied('files?cwd=C:\\Windows → 403', await get(`/api/workspace/files?cwd=${q('C:\\Windows')}`), 'win.ini');
await denied('tree?cwd=C:\\Windows → 403', await get(`/api/workspace/tree?cwd=${q('C:\\Windows')}`), 'Windows');
await denied(
  'read?cwd=C:\\Windows&file=win.ini → 403 且无内容',
  await get(`/api/workspace/read?cwd=${q('C:\\Windows')}&file=${q('win.ini')}`),
  winIniMark,
);
await denied(
  'read?cwd=授权根外临时目录 → 403 且无 D4-SECRET',
  await get(`/api/workspace/read?cwd=${q(OUT)}&file=${q('secret.txt')}`),
  'D4-SECRET',
);
await denied(
  'write 到授权根外 → 403 且未落盘',
  await post('/api/workspace/write', { cwd: OUT, file: 'evil.txt', content: 'pwned' }, 'PUT'),
  'pwned',
);
rec('write 未在根外创建文件', !fs.existsSync(path.join(OUT, 'evil.txt')), '');
await denied(
  'create 在授权根外 → 403 且未落盘',
  await post('/api/workspace/create', { cwd: OUT, relPath: 'evil2.txt', kind: 'file' }),
  'evil2',
);
rec('create 未在根外创建文件', !fs.existsSync(path.join(OUT, 'evil2.txt')), '');
await denied('git-status?cwd=根外仓库 → 403', await get(`/api/workspace/git-status?cwd=${q(OUT)}`), 'changes');
await denied(
  'git-diff?cwd=根外目录 → 403',
  await get(`/api/workspace/git-diff?cwd=${q(OUT)}&file=${q('secret.txt')}`),
  'D4-SECRET',
);
await denied(
  'open-explorer targetPath=C:\\Windows → 403',
  await post('/api/workspace/open-explorer', { targetPath: 'C:\\Windows' }),
  'ok',
);
await denied(
  'attach-local absPath=win.ini → 403',
  await post(`/api/runs/${ROOM}/attach-local`, { absPath: WIN_INI }),
  winIniMark,
);

// ---------- D15：git-diff 不得读仓库外文件 ----------
const d15a = await get(`/api/workspace/git-diff?cwd=${q(INREPO)}&file=${q('C:/Windows/win.ini')}`);
rec(
  'D15 git-diff 绝对路径读仓库外 → 400 且无 win.ini 内容',
  d15a.status === 400 && !d15a.text.includes(winIniMark),
  `status=${d15a.status} body=${d15a.text.slice(0, 120)}`,
);
const d15b = await get(`/api/workspace/git-diff?cwd=${q(INREPO)}&file=${q('../../../../Windows/win.ini')}`);
rec(
  'D15 git-diff 相对穿越读仓库外 → 400 且无 win.ini 内容',
  d15b.status === 400 && !d15b.text.includes(winIniMark),
  `status=${d15b.status} body=${d15b.text.slice(0, 120)}`,
);

// ---------- 正常功能不受影响 ----------
const p1 = await get(`/api/workspace/files?cwd=${q(APP)}`);
rec('files?cwd=应用目录 → 200 且有文件', p1.status === 200 && (p1.json?.files?.length || 0) > 0, `n=${p1.json?.files?.length}`);
const p2 = await get(`/api/workspace/tree?cwd=${q(APP)}`);
rec('tree?cwd=应用目录 → 200', p2.status === 200 && Array.isArray(p2.json?.entries), `status=${p2.status}`);
const p3 = await get(`/api/workspace/read?cwd=${q(APP)}&file=${q('package.json')}`);
rec(
  'read package.json → 200 且内容正确',
  p3.status === 200 && String(p3.json?.content || '').includes('agent-workflow'),
  `status=${p3.status}`,
);
const p4 = await post('/api/workspace/write', { cwd: APP, file: 'qa-d4-roundtrip.txt', content: 'round-trip-ok' }, 'PUT');
const p5 = await get(`/api/workspace/read?cwd=${q(APP)}&file=${q('qa-d4-roundtrip.txt')}`);
rec(
  'write+read 授权根内往返 → 200',
  p4.status === 200 && p5.status === 200 && String(p5.json?.content) === 'round-trip-ok',
  `write=${p4.status} read=${p5.status}`,
);
const p6 = await get(`/api/workspace/git-status?cwd=${q(INREPO)}`);
rec(
  'git-status 授权根内仓库 → isGitRepo=true',
  p6.status === 200 && p6.json?.isGitRepo === true && (p6.json?.changes?.length || 0) >= 2,
  `status=${p6.status} changes=${p6.json?.changes?.length}`,
);
const p7 = await get(`/api/workspace/git-diff?cwd=${q(INREPO)}&file=${q('tracked.txt')}`);
rec(
  'git-diff 已跟踪文件 → 200 且有 diff',
  p7.status === 200 && String(p7.json?.diff || '').includes('-v1'),
  `status=${p7.status}`,
);
const p8 = await get(`/api/workspace/git-diff?cwd=${q(INREPO)}&file=${q('untracked.txt')}`);
rec(
  'git-diff 未跟踪文件 → 200 且回退为新增内容',
  p8.status === 200 && String(p8.json?.diff || '').includes('hello-untracked'),
  `status=${p8.status}`,
);
const p9 = await post(`/api/runs/${ROOM}/attach-local`, { absPath: path.join(APP, 'package.json') });
rec('attach-local 授权根内文件 → 201', p9.status === 201 && !!p9.json?.attachment?.id, `status=${p9.status}`);
const p10 = await get(`/api/workspace/read?cwd=${q(APP)}&file=${q('../qa/测试报告.md')}`);
rec('read 授权根内向上穿越仍被拦截', p10.status === 400 || p10.status === 403, `status=${p10.status} body=${p10.text.slice(0, 80)}`);

// ---------- 清理 ----------
if (ROOM) await fetch(`${BASE}/api/runs/${ROOM}`, { method: 'DELETE' });
fs.rmSync(ROUNDTRIP, { force: true });
fs.rmSync(INREPO, { recursive: true, force: true });
fs.rmSync(OUT, { recursive: true, force: true });

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d4.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
