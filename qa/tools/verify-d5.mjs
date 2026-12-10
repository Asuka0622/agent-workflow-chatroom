// D5 验证：未知 /api、/mcp 路径必须返回 404 JSON，不得再被 SPA 兜底成 200 HTML
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';

const results = [];
const rec = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const hit = async (p, method = 'GET', body) => {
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
  return { status: r.status, ctype: r.headers.get('content-type') || '', text, json };
};

// D9 之后 POST /mcp 需要令牌：先取一次，脚本里的正向 MCP 调用都带上
const MCP_TOKEN = (await (await fetch(`${BASE}/api/mcp/token`)).json()).token || '';
const mcpPost = (p, body) =>
  fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(MCP_TOKEN ? { Authorization: `Bearer ${MCP_TOKEN}` } : {}) },
    body: JSON.stringify(body),
  });

const isJson404 = (r) => r.status === 404 && r.json && typeof r.json.error === 'string' && !r.text.includes('<html');

// ---------- A. 未知 API 路径 → 404 JSON ----------
const unknowns = [
  ['GET', '/api/does-not-exist'],
  ['GET', '/api/runs/room_x/nope'],
  ['GET', '/api'],
  ['GET', '/api/'],
  ['POST', '/api/unknown'],
  ['PUT', '/api/unknown'],
  ['DELETE', '/api/unknown'],
  ['PATCH', '/api/workspace/unknown'],
  ['GET', '/api/workspace'],
  ['GET', '/api/providers/does-not-exist/whatever'],
  ['GET', '/mcp/unknown'],
  ['POST', '/mcp/unknown'],
  ['GET', '/mcp/browser/extra'],
];
for (const [m, p] of unknowns) {
  const r = await hit(p, m, m === 'POST' || m === 'PUT' || m === 'PATCH' ? {} : undefined);
  rec(`未知 ${m} ${p} → 404 JSON`, isJson404(r), `status=${r.status} ctype=${r.ctype} body=${r.text.slice(0, 90)}`);
}

// 已有路径但方法不对：不再返回 200 HTML
const wrongMethod = await hit('/api/runs/room_x/approve', 'GET');
rec('方法不匹配 → 404 JSON（不再是 200 HTML）', isJson404(wrongMethod), `status=${wrongMethod.status} body=${wrongMethod.text.slice(0, 90)}`);

// ---------- B. 正常接口不受影响 ----------
const ok200 = [
  '/api/health',
  '/api/runs',
  '/api/providers',
  '/api/workflow',
  '/api/workflow-templates',
  '/api/agents',
  '/api/usage',
  '/api/workbench',
  '/api/assistant',
  '/api/workbench/mcp/discover',
  '/mcp',
];
for (const p of ok200) {
  const r = await hit(p);
  rec(`正常 ${p} → 200`, r.status === 200 && !r.text.includes('<html'), `status=${r.status} ctype=${r.ctype}`);
}
const mcpRes = await mcpPost('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
const mcpText = await mcpRes.text();
let mcpJson = null;
try {
  mcpJson = JSON.parse(mcpText);
} catch {}
const mcp = { status: mcpRes.status, text: mcpText, json: mcpJson };
rec(
  'POST /mcp tools/list（带令牌）→ 200 JSON-RPC',
  mcp.status === 200 && !!mcp.json && (Array.isArray(mcp.json.result?.tools) || !!mcp.json.error),
  `status=${mcp.status} body=${mcp.text.slice(0, 90)}`,
);
const mcpNoToken = await fetch(`${BASE}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});
rec('POST /mcp 不带令牌 → 401（D9 已修）', mcpNoToken.status === 401, `status=${mcpNoToken.status}`);

// ---------- C. 前端页面与静态资源仍正常 ----------
const home = await hit('/');
rec('GET / → 200 HTML', home.status === 200 && home.text.includes('<html'), `status=${home.status} ctype=${home.ctype}`);
const deep = await hit('/some/deep/route');
rec('GET /some/deep/route → 200 HTML（SPA 路由）', deep.status === 200 && deep.text.includes('<html'), `status=${deep.status}`);
const asset = home.text.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
if (asset) {
  const a = await hit(asset);
  rec(`GET ${asset} → 200 JS`, a.status === 200 && !a.text.includes('<html'), `status=${a.status} ctype=${a.ctype}`);
} else {
  rec('首页脚本资源可解析', false, '未在首页找到 /assets/*.js');
}
const missingAsset = await hit('/assets/definitely-missing.js');
rec(
  '缺失静态资源返回 404 文本（D13 已修，不再兜底成 HTML）',
  missingAsset.status === 404 && !missingAsset.text.includes('<html'),
  `status=${missingAsset.status} ctype=${missingAsset.ctype}`,
);

// ---------- D. 前端调用的 /api 路径在服务端都有对应路由 ----------
const norm = (p) =>
  p
    .split('?')[0]
    .replace(/\$\{[^}]*$/, '')
    .replace(/\$\{[^}]*\}/g, ':p')
    .replace(/:[A-Za-z0-9_]+/g, ':p')
    .replace(/\/+$/, '');
const serverSrc = fs.readFileSync(path.join(APP, 'server', 'index.ts'), 'utf8');
const serverRoutes = new Set();
for (const m of serverSrc.matchAll(/app\.(?:get|post|put|patch|delete|use)\(\s*'([^']+)'/g)) {
  if (m[1].startsWith('/api') || m[1].startsWith('/mcp')) serverRoutes.add(norm(m[1]));
}
const apiSrc = fs.readFileSync(path.join(APP, 'src', 'api.ts'), 'utf8');
const frontPaths = new Set();
for (const m of apiSrc.matchAll(/['"`](\/api\/[^'"`?]+)/g)) frontPaths.add(norm(m[1]));
for (const m of apiSrc.matchAll(/['"`](\/mcp[^'"`?]*)/g)) frontPaths.add(norm(m[1]));

const missing = [...frontPaths].filter((fp) => {
  const fSeg = fp.split('/').filter(Boolean);
  return ![...serverRoutes].some((sp) => {
    const sSeg = sp.split('/').filter(Boolean);
    if (sSeg.length !== fSeg.length) return false;
    return sSeg.every((s, i) => s === fSeg[i] || s === ':p' || s === '*');
  });
});
rec(
  `前端 ${frontPaths.size} 个 API 路径在服务端均有路由`,
  missing.length === 0,
  missing.length ? `缺失: ${missing.join(', ')}` : `server 路由 ${serverRoutes.size} 个`,
);

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d5.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
