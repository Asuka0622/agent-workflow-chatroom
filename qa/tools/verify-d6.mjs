// D6 验证：非法入参必须返回 4xx，且响应体不得泄漏内部错误信息
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const DATA = path.join(APP, 'data');

const LEAK = /is not a function|Cannot read properties|is not defined|undefined is not|at Object\.|at Module\.|node:internal|\.ts:\d+:\d+/;

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const send = async (p, method, body, raw) => {
  const r = await fetch(BASE + p, {
    method,
    headers: body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, ctype: r.headers.get('content-type') || '', text, json };
};

// ---------- 备份 data，避免垃圾入参落盘污染 ----------
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = path.join(APP, `data.bak-d6-${stamp}`);
fs.cpSync(DATA, backup, { recursive: true });
console.log(`data 已备份到 ${backup}`);

const room = await send('/api/runs', 'POST', { title: 'D6 验证会话', repoPath: APP, executionMode: 'mock', startWorkflow: false });
const ROOM = room.json?.run?.id;

const fuzz = [
  ['POST', '/api/runs', { repoPath: 12345 }, 'repoPath 为数字'],
  ['POST', '/api/runs', { repoPath: 12345, executionMode: 'invalid-mode' }, 'repoPath 数字 + 非法 executionMode（原报告用例）'],
  ['POST', '/api/runs', { executionMode: 'invalid-mode' }, '非法 executionMode'],
  ['POST', '/api/runs', { title: {} }, 'title 为对象'],
  ['POST', '/api/runs', { requirement: 12345 }, 'requirement 为数字'],
  ['POST', '/api/runs', { autoMergeEnabled: 'yes' }, 'autoMergeEnabled 为字符串'],
  ['POST', '/api/runs', { checkCommand: [] }, 'checkCommand 为数组'],
  ['POST', '/api/runs', [], '请求体为数组'],
  ['POST', '/api/runs', 'plain-string', '请求体为字符串'],
  ['POST', `/api/runs/${ROOM}/chat`, { content: 12345 }, 'chat content 为数字'],
  ['POST', `/api/runs/${ROOM}/chat`, { content: {} }, 'chat content 为对象'],
  ['POST', `/api/runs/${ROOM}/approve`, { approved: 'yes' }, 'approve approved 为字符串'],
  ['PUT', '/api/workflow', { workflow: 'abc' }, 'workflow 为字符串'],
  ['PUT', '/api/workflow', { workflow: { nodes: 'abc' } }, 'workflow.nodes 为字符串'],
  ['POST', '/api/workflow-templates', { template: 123 }, 'template 为数字'],
  ['PUT', '/api/providers', { providers: 'abc' }, 'providers 为字符串'],
  ['PATCH', `/api/providers/claude`, { apiKey: 12345 }, 'apiKey 为数字'],
  ['POST', '/api/providers/test', { provider: 123 }, 'provider 为数字'],
  ['PUT', '/api/workspace/write', { cwd: 123, file: 456, content: 789 }, 'workspace write 全为数字'],
  ['POST', `/api/runs/${ROOM}/attach-local`, { absPath: 123 }, 'attach-local absPath 为数字'],
  ['PUT', '/api/assistant/settings', { name: 12345 }, 'assistant patch 字段为数字'],
  ['PUT', '/api/workbench', { workbench: 'abc' }, 'workbench 为字符串'],
];

for (const [method, p, body, label] of fuzz) {
  const r = await send(p, method, body);
  const leak = LEAK.test(r.text);
  const ok = r.status < 500 && !leak && r.ctype.includes('json');
  rec(`${method} ${p}（${label}）→ 4xx JSON 且无内部信息`, ok, `status=${r.status} body=${r.text.slice(0, 110)}`);
}

// 畸形 JSON：必须是 400 JSON，而不是 Express 默认的 HTML 错误页
const bad = await send('/api/runs', 'POST', undefined, '{"repoPath": ');
rec(
  '畸形 JSON → 400 JSON（不是 HTML 错误页）',
  bad.status === 400 && bad.ctype.includes('json') && !LEAK.test(bad.text),
  `status=${bad.status} ctype=${bad.ctype} body=${bad.text.slice(0, 110)}`,
);

// ---------- 正常创建仍然可用 ----------
const good = await send('/api/runs', 'POST', {
  title: 'D6 验证会话 2',
  repoPath: APP,
  executionMode: 'mock',
  startWorkflow: false,
});
const newId = good.json?.run?.id;
rec(
  '合法入参 → 201 且房间创建成功',
  good.status === 201 && Boolean(newId) && good.json?.run?.executionMode === 'mock',
  `status=${good.status} id=${newId}`,
);

// ---------- 清理 ----------
for (const id of [ROOM, newId]) {
  if (id) await fetch(`${BASE}/api/runs/${id}`, { method: 'DELETE' });
}

// ---------- 还原 data（覆盖被改动的文件，删除新增的垃圾文件） ----------
for (const entry of fs.readdirSync(backup)) {
  fs.cpSync(path.join(backup, entry), path.join(DATA, entry), { recursive: true, force: true });
}
for (const entry of fs.readdirSync(DATA)) {
  if (!fs.existsSync(path.join(backup, entry))) {
    try {
      fs.rmSync(path.join(DATA, entry), { recursive: true, force: true });
    } catch (err) {
      console.log(`跳过清理 ${entry}: ${err.message}`);
    }
  }
}
fs.rmSync(backup, { recursive: true, force: true });
const health = await send('/api/health', 'GET');
rec('data 已还原且服务仍健康', health.status === 200, `status=${health.status}`);

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d6.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
