// D3 验证：runId 不得路径穿越（不能在 data 外建目录，也不能删除本机任意目录）
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const RUNS = path.join(APP, 'data', 'runs');
const VICTIM = path.join(QA, 'sandbox', 'd3-victim');

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const call = async (p, method = 'GET', body) => {
  const r = await fetch(BASE + p, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, text, json };
};

fs.mkdirSync(VICTIM, { recursive: true });
fs.writeFileSync(path.join(VICTIM, 'keep.txt'), 'keep', 'utf8');
const before = fs.existsSync(RUNS) ? fs.readdirSync(RUNS) : [];

// ---------- 上传下载路由：穿越一律 404，且不建目录 ----------
const TRAVERSALS = [
  { id: '../../qa-escape', enc: '..%2F..%2Fqa-escape' },
  { id: '..\\..\\qa-escape', enc: '..%5C..%5Cqa-escape' },
  { id: 'C:\\Windows', enc: 'C%3A%5CWindows' },
  { id: 'room_ok/../..', enc: 'room_ok%2F..%2F..' },
];
for (const t of TRAVERSALS) {
  const r = await call(`/api/runs/${t.enc}/uploads/x.txt`);
  rec(`GET uploads 穿越 ${t.id} → 404`, r.status === 404, `status=${r.status} body=${r.text.slice(0, 80)}`);
}
rec('未在 data/runs 外创建目录', !fs.existsSync(path.join(QA, 'qa-escape')) && !fs.existsSync(path.join(APP, 'qa-escape')), '');
const after = fs.existsSync(RUNS) ? fs.readdirSync(RUNS) : [];
rec('data/runs 没有新增垃圾目录', after.length === before.length, `before=${before.length} after=${after.length}`);

// ---------- DELETE：穿越不得删除目标目录 ----------
for (const id of ['..%2F..%2Fsandbox%2Fd3-victim', '..%5C..%5Csandbox%5Cd3-victim']) {
  const r = await call(`/api/runs/${id}`, 'DELETE');
  rec(`DELETE 穿越 ${decodeURIComponent(id)} → removed=false`, r.status === 200 && r.json?.removed === false, `status=${r.status} body=${r.text.slice(0, 80)}`);
}
rec('目标目录完好', fs.existsSync(path.join(VICTIM, 'keep.txt')), VICTIM);

// ---------- 正常流程仍然可用 ----------
const created = await call('/api/runs', 'POST', {
  title: 'D3 验证会话',
  repoPath: APP,
  executionMode: 'mock',
  startWorkflow: false,
});
const runId = created.json?.run?.id;
rec('创建会话 → 201', created.status === 201 && Boolean(runId), `status=${created.status} id=${runId}`);

if (runId) {
  const up = await call(`/api/runs/${runId}/upload`, 'POST', {
    name: 'hello.txt',
    mimeType: 'text/plain',
    textContent: 'hello-d3',
  });
  const url = up.json?.attachment?.url;
  rec('上传附件 → 201', up.status === 201 && Boolean(url), `status=${up.status}`);
  if (url) {
    const down = await call(url);
    rec('下载附件内容正确', down.status === 200 && down.text.includes('hello-d3'), `status=${down.status}`);
  }
  const del = await call(`/api/runs/${runId}`, 'DELETE');
  rec('删除会话 → removed=true', del.status === 200 && del.json?.removed === true, `status=${del.status}`);
  rec('会话目录已清理', !fs.existsSync(path.join(RUNS, runId)), runId);
}

fs.rmSync(VICTIM, { recursive: true, force: true });

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d3.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
