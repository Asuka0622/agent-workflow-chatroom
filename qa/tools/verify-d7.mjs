// D7 验证：只有「已存在且是目录」的路径才能成为会话工作区（建房 / 改工作区 / 聊天带 repoPath 三条入口）
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const RUNS_DIR = path.join(APP, 'data', 'runs');
const SANDBOX = path.join(QA, 'sandbox');

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const send = async (p, method = 'GET', body) => {
  const r = await fetch(BASE + p, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json };
};

const runsCount = async () => (await send('/api/runs')).json?.runs?.length ?? -1;
const runsDirCount = () => (fs.existsSync(RUNS_DIR) ? fs.readdirSync(RUNS_DIR).length : 0);

fs.mkdirSync(SANDBOX, { recursive: true });
const MISSING = path.join(SANDBOX, 'd7-missing');
const LATER = path.join(SANDBOX, 'd7-later');
const FILE = path.join(SANDBOX, 'd7-file.txt');
fs.rmSync(MISSING, { recursive: true, force: true });
fs.rmSync(LATER, { recursive: true, force: true });
fs.writeFileSync(FILE, 'not a directory\n');

// 清掉上一轮可能残留的 D7 会话，避免它们继续授权目录
for (const r of (await send('/api/runs')).json?.runs || []) {
  if (typeof r.title === 'string' && r.title.startsWith('D7 ')) {
    await fetch(`${BASE}/api/runs/${r.id}`, { method: 'DELETE' });
  }
}

const before = { runs: await runsCount(), dirs: runsDirCount() };

// ---------- A. 建房：不存在的目录 ----------
const a = await send('/api/runs', 'POST', { title: 'D7 不存在目录', repoPath: MISSING, executionMode: 'mock', startWorkflow: false });
rec(
  'POST /api/runs 不存在的目录 → 400',
  a.status === 400 && /不存在/.test(a.text),
  `status=${a.status} body=${a.text.slice(0, 100)}`,
);
rec('被拒绝的建房没有产生会话', (await runsCount()) === before.runs, `before=${before.runs} after=${await runsCount()}`);
rec('被拒绝的建房没有落盘目录', runsDirCount() === before.dirs, `before=${before.dirs} after=${runsDirCount()}`);

// ---------- B. 建房：路径是文件 ----------
const b = await send('/api/runs', 'POST', { title: 'D7 文件路径', repoPath: FILE, executionMode: 'mock', startWorkflow: false });
rec('POST /api/runs 路径是文件 → 400', b.status === 400 && /不是目录/.test(b.text), `status=${b.status} body=${b.text.slice(0, 100)}`);

// ---------- C. 关键：被拒绝的路径事后出现目录，也不能因此被授权 ----------
const c0 = await send('/api/runs', 'POST', { title: 'D7 事后目录', repoPath: LATER, executionMode: 'mock', startWorkflow: false });
rec('目录尚不存在时建房 → 400（未授权）', c0.status === 400 && /不存在/.test(c0.text), `status=${c0.status}`);
fs.mkdirSync(LATER, { recursive: true });
fs.writeFileSync(path.join(LATER, 'secret.txt'), 'D7-SECRET\n');
const laterFiles = await send(`/api/workspace/files?cwd=${encodeURIComponent(LATER)}`);
rec(
  '被拒绝过的目录事后出现，仍不在授权范围（files → 403）',
  laterFiles.status === 403,
  `status=${laterFiles.status} body=${laterFiles.text.slice(0, 90)}`,
);
const laterRead = await send(`/api/workspace/read?cwd=${encodeURIComponent(LATER)}&file=secret.txt`);
rec(
  '被拒绝过的目录事后出现，仍读不到内容（read → 403，无 D7-SECRET）',
  laterRead.status === 403 && !laterRead.text.includes('D7-SECRET'),
  `status=${laterRead.status}`,
);

// ---------- D. 正常建房：存在目录 / 相对路径 / 空值 ----------
const d1 = await send('/api/runs', 'POST', { title: 'D7 正常会话', repoPath: APP, executionMode: 'mock', startWorkflow: false });
const ROOM = d1.json?.run?.id;
rec(
  'POST /api/runs 存在的目录 → 201 且 repoPath 为绝对路径',
  d1.status === 201 && Boolean(ROOM) && d1.json?.run?.repoPath === path.resolve(APP),
  `status=${d1.status} repoPath=${d1.json?.run?.repoPath}`,
);
const d2 = await send('/api/runs', 'POST', { title: 'D7 相对路径', repoPath: '.', executionMode: 'mock', startWorkflow: false });
rec(
  'POST /api/runs 相对路径 "." → 201 且归一化为服务端绝对路径',
  d2.status === 201 && d2.json?.run?.repoPath === path.resolve(APP),
  `status=${d2.status} repoPath=${d2.json?.run?.repoPath}`,
);
const d3 = await send('/api/runs', 'POST', { title: 'D7 空工作区', repoPath: '', executionMode: 'mock', startWorkflow: false });
rec(
  'POST /api/runs 空 repoPath → 201 且回退到应用目录',
  d3.status === 201 && d3.json?.run?.repoPath === path.resolve(APP),
  `status=${d3.status} repoPath=${d3.json?.run?.repoPath}`,
);
const REL = d2.json?.run?.id;
const EMPTY = d3.json?.run?.id;

// ---------- E. PATCH 改工作区 ----------
const e1 = await send(`/api/runs/${ROOM}`, 'PATCH', { repoPath: MISSING });
rec('PATCH 不存在的目录 → 400', e1.status === 400 && /不存在/.test(e1.text), `status=${e1.status} body=${e1.text.slice(0, 100)}`);
const e2 = await send(`/api/runs/${ROOM}`, 'PATCH', { repoPath: FILE });
rec('PATCH 路径是文件 → 400', e2.status === 400 && /不是目录/.test(e2.text), `status=${e2.status}`);
const e3 = await send(`/api/runs/${ROOM}`, 'PATCH', { title: 'D7 不应生效', repoPath: MISSING });
const afterBad = await send(`/api/runs/${ROOM}`);
rec(
  'PATCH 同时带标题与非法目录 → 400 且标题未被改动（无半生效更新）',
  e3.status === 400 && afterBad.json?.run?.title === 'D7 正常会话',
  `status=${e3.status} title=${afterBad.json?.run?.title}`,
);
const e4 = await send(`/api/runs/${ROOM}`, 'PATCH', { repoPath: SANDBOX });
rec(
  'PATCH 存在的目录 → 200 且工作区已更新',
  e4.status === 200 && e4.json?.run?.repoPath === path.resolve(SANDBOX),
  `status=${e4.status} repoPath=${e4.json?.run?.repoPath}`,
);

// ---------- F. 聊天里带 repoPath ----------
const f1 = await send(`/api/runs/${ROOM}/chat`, 'POST', {
  content: 'D7 聊天切换到不存在的目录',
  mode: 'chat',
  executionMode: 'mock',
  repoPath: MISSING,
  autoRelayMaxRounds: 0,
});
rec('POST chat 带不存在的目录 → 400', f1.status === 400 && /不存在/.test(f1.text), `status=${f1.status} body=${f1.text.slice(0, 100)}`);
const f2 = await send(`/api/runs/${ROOM}/chat`, 'POST', {
  content: 'D7 聊天切换到文件',
  mode: 'chat',
  executionMode: 'mock',
  repoPath: FILE,
  autoRelayMaxRounds: 0,
});
rec('POST chat 带文件路径 → 400', f2.status === 400 && /不是目录/.test(f2.text), `status=${f2.status}`);
const f3 = await send(`/api/runs/${ROOM}/chat`, 'POST', {
  content: 'D7 聊天切换到已存在目录',
  mode: 'chat',
  executionMode: 'mock',
  repoPath: APP,
  autoRelayMaxRounds: 0,
});
const afterChat = await send(`/api/runs/${ROOM}`);
rec(
  'POST chat 带已存在目录 → 200 且工作区已更新',
  f3.status === 200 && afterChat.json?.run?.repoPath === path.resolve(APP),
  `status=${f3.status} repoPath=${afterChat.json?.run?.repoPath}`,
);
const f4 = await send(`/api/runs/${ROOM}/chat`, 'POST', { content: 'D7 非字符串目录', mode: 'chat', repoPath: 12345, autoRelayMaxRounds: 0 });
rec('POST chat 带非字符串 repoPath → 400', f4.status === 400, `status=${f4.status} body=${f4.text.slice(0, 100)}`);

// ---------- G. 预检接口行为不变（不建房、不授权） ----------
const g = await send('/api/workflow/preflight', 'POST', { repoPath: MISSING });
rec(
  'POST /api/workflow/preflight 不存在的目录仍返回报告（不 400、不授权）',
  g.status === 200 && Boolean(g.json),
  `status=${g.status}`,
);
const gFiles = await send(`/api/workspace/files?cwd=${encodeURIComponent(MISSING)}`);
rec('预检过的目录依然不在授权范围（files → 403）', gFiles.status === 403, `status=${gFiles.status}`);

// ---------- 清理 ----------
for (const id of [ROOM, REL, EMPTY]) {
  if (id) await fetch(`${BASE}/api/runs/${id}`, { method: 'DELETE' });
}
fs.rmSync(LATER, { recursive: true, force: true });
fs.rmSync(FILE, { force: true });
fs.rmSync(MISSING, { recursive: true, force: true });

const health = await send('/api/health');
rec('清理后服务仍健康', health.status === 200, `status=${health.status}`);

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d7.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
