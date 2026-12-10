// D8~D14 验证（合并脚本，按缺陷分节；每节单独写 results/fix-dN.json）
// D8 工作流/模板 schema + 内置模板保护；D9 MCP 令牌；D10 Windows 文件名/ADS；
// D11 x-powered-by；D12 右栏 i18n；D13 缺失静态资源 404；D14 进度条文字重叠（静态检查）
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const SANDBOX = path.join(QA, 'sandbox');
fs.mkdirSync(SANDBOX, { recursive: true });
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });

const buckets = {};
for (const k of ['D8', 'D9', 'D10', 'D11', 'D12', 'D13', 'D14']) buckets[k] = [];
const rec = (bucket, name, pass, detail) => {
  buckets[bucket].push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  [${bucket}] ${name}${detail ? '  — ' + detail : ''}`);
};

const send = async (p, method = 'GET', body, headers = {}) => {
  const r = await fetch(BASE + p, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: r.status, ctype: r.headers.get('content-type') || '', text, json, headers: r.headers };
};

// ============================== D8 ==============================
const node = (id, extra = {}) => ({ id, title: id, kind: 'llm', lane: 'claude', dependsOn: [], position: { x: 0, y: 0 }, ...extra });
const goodWf = (id = 'wf_d8_verify') => ({
  id,
  name: 'D8 验证工作流',
  description: 'verify-d8',
  nodes: [node('a'), node('b', { dependsOn: ['a'] })],
  edges: [{ id: 'e1', source: 'a', target: 'b' }],
});
const putWf = (workflow) => send('/api/workflow', 'PUT', { workflow });

const originalWorkflow = (await send('/api/workflow')).json?.workflow;
const templatesBefore = (await send('/api/workflow-templates')).json?.templates || [];
const builtin = templatesBefore.find((t) => t.builtin);
rec('D8', '能取到内置模板（作为保护对象）', Boolean(builtin), `builtin=${builtin?.id} 共 ${templatesBefore.length} 个模板`);

const bad8 = [
  ['缺少 workflow 字段', {}],
  ['workflow 不是对象', { workflow: 'x' }],
  ['nodes 为空', { workflow: { ...goodWf(), nodes: [] } }],
  ['nodes 不是数组', { workflow: { ...goodWf(), nodes: 'x' } }],
  ['节点 id 重复', { workflow: { ...goodWf(), nodes: [node('a'), node('a')] } }],
  ['节点 kind 不受支持', { workflow: { ...goodWf(), nodes: [node('a', { kind: 'rm -rf' })] } }],
  ['节点 lane 不受支持', { workflow: { ...goodWf(), nodes: [node('a', { lane: 'root' })] } }],
  ['dependsOn 不是字符串数组', { workflow: { ...goodWf(), nodes: [node('a', { dependsOn: [1] })] } }],
  ['数值为负', { workflow: { ...goodWf(), nodes: [node('a', { maxRounds: -1 })] } }],
  ['position 不是数字', { workflow: { ...goodWf(), nodes: [node('a', { position: { x: '0', y: 0 } })] } }],
  ['连线指向不存在的节点', { workflow: { ...goodWf(), edges: [{ id: 'e1', source: 'a', target: 'ghost' }] } }],
  ['节点 id 含冒号（会变成 NTFS 备用数据流）', { workflow: { ...goodWf(), nodes: [node('bad:id')] } }],
  ['节点超过 200 个', { workflow: { ...goodWf(), nodes: Array.from({ length: 201 }, (_, i) => node(`n${i}`)) } }],
  ['连线超过 500 条', { workflow: { ...goodWf(), edges: Array.from({ length: 501 }, (_, i) => ({ id: `e${i}`, source: 'a', target: 'b' })) } }],
  ['name 不是字符串', { workflow: { ...goodWf(), name: 7 } }],
  ['maxParallelModels 为负', { workflow: { ...goodWf(), maxParallelModels: -2 } }],
];
for (const [label, body] of bad8) {
  const r = await send('/api/workflow', 'PUT', body);
  rec('D8', `PUT /api/workflow ${label} → 400`, r.status === 400 && typeof r.json?.error === 'string', `status=${r.status} body=${r.text.slice(0, 90)}`);
}

const ok8 = await putWf(goodWf());
rec('D8', 'PUT /api/workflow 合法工作流 → 200', ok8.status === 200 && ok8.json?.workflow?.id === 'wf_d8_verify', `status=${ok8.status}`);
const cur8 = await send('/api/workflow');
rec('D8', '合法工作流确实被保存', cur8.json?.workflow?.id === 'wf_d8_verify' && cur8.json?.workflow?.nodes?.length === 2, `id=${cur8.json?.workflow?.id}`);

// 内置模板保护
if (builtin) {
  const overwrite = await send('/api/workflow-templates', 'POST', { id: builtin.id, name: 'D8 覆盖内置', workflow: goodWf('x') });
  rec('D8', 'POST /api/workflow-templates 显式覆盖内置模板 → 400', overwrite.status === 400 && /内置模板不可覆盖/.test(overwrite.text), `status=${overwrite.status} body=${overwrite.text.slice(0, 90)}`);
  const afterTpl = (await send('/api/workflow-templates')).json?.templates || [];
  const same = JSON.stringify(afterTpl.find((t) => t.id === builtin.id)) === JSON.stringify(builtin);
  rec('D8', '内置模板内容未被改动', same, `id=${builtin.id}`);

  const putBuiltinId = await putWf({ ...goodWf(builtin.id), name: 'D8 改内置' });
  const afterPut = (await send('/api/workflow-templates')).json?.templates || [];
  const sameAfterPut = JSON.stringify(afterPut.find((t) => t.id === builtin.id)) === JSON.stringify(builtin);
  rec('D8', 'PUT /api/workflow 用内置 id 保存 → 200 但内置模板不被回写', putBuiltinId.status === 200 && sameAfterPut, `status=${putBuiltinId.status}`);

  const badTpl = await send('/api/workflow-templates', 'POST', { name: 'D8 坏模板', workflow: { ...goodWf(), nodes: [] } });
  rec('D8', 'POST /api/workflow-templates 非法工作流 → 400', badTpl.status === 400, `status=${badTpl.status} body=${badTpl.text.slice(0, 90)}`);

  const newTpl = await send('/api/workflow-templates', 'POST', { name: 'D8 自定义模板', description: 'verify', workflow: goodWf('tpl_d8_custom') });
  const newId = newTpl.json?.template?.id;
  rec('D8', 'POST /api/workflow-templates 自定义模板 → 201', newTpl.status === 201 && Boolean(newId), `status=${newTpl.status} id=${newId}`);
  if (newId) await fetch(`${BASE}/api/workflow-templates/${encodeURIComponent(newId)}`, { method: 'DELETE' });
}

// workbench / assistant 不再静默 200
const wbArr = await send('/api/workbench', 'PUT', [1, 2, 3]);
rec('D8', 'PUT /api/workbench 数组请求体 → 400', wbArr.status === 400, `status=${wbArr.status} body=${wbArr.text.slice(0, 80)}`);
const wbBad = await send('/api/workbench', 'PUT', { workbench: { skills: 'x' } });
rec('D8', 'PUT /api/workbench skills 不是数组 → 400', wbBad.status === 400 && /skills/.test(wbBad.text), `status=${wbBad.status} body=${wbBad.text.slice(0, 80)}`);
const wbOk = await send('/api/workbench', 'PUT', { workbench: {} });
rec('D8', 'PUT /api/workbench 合法请求体 → 200', wbOk.status === 200, `status=${wbOk.status}`);
const asBad1 = await send('/api/assistant/settings', 'PUT', { providerId: 5 });
rec('D8', 'PUT /api/assistant/settings providerId 非字符串 → 400', asBad1.status === 400, `status=${asBad1.status} body=${asBad1.text.slice(0, 80)}`);
const asBad2 = await send('/api/assistant/settings', 'PUT', { briefing: 'yes' });
rec('D8', 'PUT /api/assistant/settings briefing 非布尔 → 400', asBad2.status === 400, `status=${asBad2.status} body=${asBad2.text.slice(0, 80)}`);
const asOk = await send('/api/assistant/settings', 'PUT', {});
rec('D8', 'PUT /api/assistant/settings 合法请求体 → 200', asOk.status === 200, `status=${asOk.status}`);

// 还原工作流
if (originalWorkflow) {
  const back = await putWf(originalWorkflow);
  rec('D8', '验证后已还原原工作流', back.status === 200, `status=${back.status}`);
}

// ============================== D9 ==============================
const tokenRes = await send('/api/mcp/token');
const TOKEN = tokenRes.json?.token || '';
rec('D9', 'GET /api/mcp/token 返回 required 与 token', tokenRes.status === 200 && tokenRes.json?.required === true && TOKEN.length >= 16, `status=${tokenRes.status} len=${TOKEN.length}`);
const tokenFile = path.join(APP, 'data', 'mcp-token.json');
const tokenFileOk = fs.existsSync(tokenFile) && JSON.parse(fs.readFileSync(tokenFile, 'utf8')).token === TOKEN;
rec('D9', '令牌落盘在 data/mcp-token.json 且与接口一致', tokenFileOk, `file=${tokenFile}`);

const rpc = (name) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } });
const noToken = await send('/mcp', 'POST', rpc('chatroom_members'));
rec('D9', 'POST /mcp 不带令牌 → 401 JSON-RPC', noToken.status === 401 && noToken.json?.error?.code === -32001, `status=${noToken.status} body=${noToken.text.slice(0, 90)}`);
rec('D9', '被拒绝的调用不泄露成员数据', !/agentId|providerId|members/.test(noToken.text), `body=${noToken.text.slice(0, 90)}`);
const wrong = await send('/mcp', 'POST', rpc('chatroom_members'), { Authorization: `Bearer ${TOKEN}x` });
rec('D9', 'POST /mcp 错误令牌 → 401', wrong.status === 401, `status=${wrong.status}`);
const listBody = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
const bearer = await send('/mcp', 'POST', listBody, { Authorization: `Bearer ${TOKEN}` });
rec('D9', 'POST /mcp Authorization: Bearer → 200', bearer.status === 200 && Array.isArray(bearer.json?.result?.tools), `status=${bearer.status}`);
const header = await send('/mcp', 'POST', listBody, { 'X-Rinne-Token': TOKEN });
rec('D9', 'POST /mcp X-Rinne-Token → 200', header.status === 200 && Array.isArray(header.json?.result?.tools), `status=${header.status}`);
const query = await send(`/mcp?token=${encodeURIComponent(TOKEN)}`, 'POST', listBody);
rec('D9', 'POST /mcp ?token= → 200', query.status === 200 && Array.isArray(query.json?.result?.tools), `status=${query.status}`);
const bNo = await send('/mcp/browser?member=someone', 'POST', listBody);
rec('D9', 'POST /mcp/browser 不带令牌 → 401', bNo.status === 401, `status=${bNo.status}`);
const bYes = await send(`/mcp/browser?member=someone&token=${encodeURIComponent(TOKEN)}`, 'POST', listBody);
rec('D9', 'POST /mcp/browser 带令牌 → 200', bYes.status === 200, `status=${bYes.status}`);
const getMcp = await send('/mcp');
rec('D9', 'GET /mcp（仅工具清单）仍开放 → 200', getMcp.status === 200 && Array.isArray(getMcp.json?.tools), `status=${getMcp.status}`);
const joinNo = await send('/mcp', 'POST', rpc('chatroom_join'));
rec('D9', '未带令牌不能注册成员（chatroom_join → 401）', joinNo.status === 401, `status=${joinNo.status}`);

const sbSrc = fs.readFileSync(path.join(APP, 'server', 'sharedBrowser.ts'), 'utf8');
rec('D9', 'sharedBrowser 的 spec 带 Authorization 头（外部客户端零改动）', /Authorization/.test(sbSrc) && /Bearer/.test(sbSrc), 'server/sharedBrowser.ts');
const inviteSrc = fs.readFileSync(path.join(APP, 'src', 'components', 'InviteAgentModal.tsx'), 'utf8');
rec('D9', '「邀请 Agent」面板把令牌拼进 MCP URL', /token=/.test(inviteSrc), 'src/components/InviteAgentModal.tsx');
const cliSrc = fs.readFileSync(path.join(APP, 'cli', 'browserCommand.ts'), 'utf8');
const cliChat = fs.readFileSync(path.join(APP, 'cli', 'chatroom.ts'), 'utf8');
rec('D9', '两个 CLI 桥都会先取令牌', /api\/mcp\/token/.test(cliSrc) && /api\/mcp\/token/.test(cliChat), 'cli/browserCommand.ts, cli/chatroom.ts');

// ============================== D10 ==============================
const room = await send('/api/runs', 'POST', { title: 'D10 文件名校验', repoPath: SANDBOX, executionMode: 'mock', startWorkflow: false });
const ROOM = room.json?.run?.id;
rec('D10', '建立授权沙箱会话', room.status === 201 && Boolean(ROOM), `status=${room.status} id=${ROOM}`);
const listSandbox = () => (fs.existsSync(SANDBOX) ? fs.readdirSync(SANDBOX) : []);
const before10 = listSandbox();

const wBad = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'bad:name.txt', content: 'D10' });
rec('D10', 'PUT /api/workspace/write 文件名含冒号 → 400', wBad.status === 400 && /非法字符/.test(wBad.text), `status=${wBad.status} body=${wBad.text.slice(0, 90)}`);
rec('D10', '被拒绝的写入没有在磁盘上产生任何文件/备用数据流', JSON.stringify(listSandbox()) === JSON.stringify(before10), `before=${before10.join(',')} after=${listSandbox().join(',')}`);
const wQ = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'a?b.txt', content: 'D10' });
rec('D10', 'PUT /api/workspace/write 文件名含 ? → 400', wQ.status === 400, `status=${wQ.status}`);
const wStar = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'a*b.txt', content: 'D10' });
rec('D10', 'PUT /api/workspace/write 文件名含 * → 400', wStar.status === 400, `status=${wStar.status}`);
const wCon = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'CON.txt', content: 'D10' });
rec('D10', 'PUT /api/workspace/write Windows 保留设备名 → 400', wCon.status === 400 && /保留设备名/.test(wCon.text), `status=${wCon.status} body=${wCon.text.slice(0, 90)}`);
const wDot = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'name.', content: 'D10' });
rec('D10', 'PUT /api/workspace/write 结尾是点 → 400', wDot.status === 400, `status=${wDot.status}`);
const wOk = await send('/api/workspace/write', 'PUT', { cwd: SANDBOX, file: 'ok-d10.txt', content: 'D10-OK' });
rec('D10', 'PUT /api/workspace/write 合法文件名 → 200 且文件存在', wOk.status === 200 && fs.existsSync(path.join(SANDBOX, 'ok-d10.txt')), `status=${wOk.status}`);

const cBad = await send('/api/workspace/create', 'POST', { cwd: SANDBOX, relPath: 'bad:name', kind: 'file' });
rec('D10', 'POST /api/workspace/create 名称含冒号 → 400', cBad.status === 400, `status=${cBad.status}`);
const cCon = await send('/api/workspace/create', 'POST', { cwd: SANDBOX, relPath: 'LPT1', kind: 'dir' });
rec('D10', 'POST /api/workspace/create 保留设备名 → 400', cCon.status === 400, `status=${cCon.status}`);

if (ROOM) {
  const up = await send(`/api/runs/${ROOM}/upload`, 'POST', { name: 'bad:name.txt', textContent: 'D10-UPLOAD' });
  const stored = up.json?.attachment?.savedPath ? path.basename(up.json.attachment.savedPath) : '';
  rec('D10', '上传文件名含冒号被净化（不产生备用数据流）', up.status === 201 && !stored.includes(':') && fs.existsSync(up.json.attachment.savedPath), `status=${up.status} stored=${stored}`);
  const uploadsDir = path.join(APP, 'data', 'runs', ROOM, 'uploads');
  const names = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir) : [];
  rec('D10', '上传目录里没有名为 bad 的文件/流', !names.includes('bad'), `files=${names.join(',')}`);
  await fetch(`${BASE}/api/runs/${ROOM}`, { method: 'DELETE' });
}
fs.rmSync(path.join(SANDBOX, 'ok-d10.txt'), { force: true });
const idBad = await putWf({ ...goodWf('wf_d10'), nodes: [node('bad:id')] });
rec('D10', '工作流节点 id 含冒号 → 400（节点 id 会变成产物文件名）', idBad.status === 400, `status=${idBad.status}`);

// ============================== D11 ==============================
for (const [label, p, method, body] of [
  ['GET /api/health', '/api/health', 'GET', undefined],
  ['GET /', '/', 'GET', undefined],
  ['POST /mcp（401）', '/mcp', 'POST', listBody],
  ['GET /assets/verify-d11-missing.js', '/assets/verify-d11-missing.js', 'GET', undefined],
]) {
  const r = await send(p, method, body);
  rec('D11', `${label} 不带 x-powered-by`, r.headers.get('x-powered-by') === null, `x-powered-by=${r.headers.get('x-powered-by')}`);
}

// ============================== D13 ==============================
for (const p of ['/assets/verify-d13-missing.js', '/assets/verify-d13-missing.css', '/verify-d13-missing.json', '/assets/verify-d13-missing.woff2']) {
  const r = await send(p);
  rec('D13', `GET ${p} → 404 文本（不是 SPA HTML）`, r.status === 404 && !r.text.includes('<html') && /text\/plain/.test(r.ctype), `status=${r.status} ctype=${r.ctype} body=${r.text.slice(0, 40)}`);
}
const deep = await send('/runs/deep-link-d13');
rec('D13', '无扩展名深链仍走 SPA → 200 HTML', deep.status === 200 && deep.text.includes('<html'), `status=${deep.status} ctype=${deep.ctype}`);
const indexHtml = await send('/index.html');
rec('D13', '存在的静态文件仍正常返回', indexHtml.status === 200, `status=${indexHtml.status}`);
const apiNope = await send('/api/verify-d13-nope');
rec('D13', '未知 /api 仍是 404 JSON', apiNope.status === 404 && typeof apiNope.json?.error === 'string', `status=${apiNope.status}`);

// ============================== D12 ==============================
const drawerPath = path.join(APP, 'src', 'components', 'TaskWorkspaceDrawer.tsx');
const drawer = fs.readFileSync(drawerPath, 'utf8');
const cjkLines = drawer.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /[\u4e00-\u9fff]/.test(l));
const untranslated = cjkLines.filter(([, l]) => !/tr\(/.test(l));
rec('D12', '右栏所有中文行都经过 tr()', untranslated.length === 0, `中文行=${cjkLines.length} 未接=${untranslated.length}${untranslated.length ? ' → ' + untranslated.slice(0, 3).map(([n]) => n).join(',') : ''}`);
const trCount = (drawer.match(/\btr\(/g) || []).length;
rec('D12', 'tr() 调用数量与中文行数量匹配', trCount >= cjkLines.length, `tr()=${trCount} 中文行=${cjkLines.length}`);
rec('D12', '组件引入了 useI18n 并取出 tr', /import \{ useI18n \} from '\.\.\/i18n'/.test(drawer) && /const \{ tr \} = useI18n\(\)/.test(drawer), 'src/components/TaskWorkspaceDrawer.tsx');
const others = ['StageDrawer.tsx', 'NodeDrawer.tsx', 'NewRunModal.tsx', 'SimpleFlow.tsx', 'WorkflowCanvas.tsx', 'RinneMascot.tsx'];
const rest = others.filter((f) => {
  const p = path.join(APP, 'src', 'components', f);
  return fs.existsSync(p) && /[\u4e00-\u9fff]/.test(fs.readFileSync(p, 'utf8')) && !/useI18n/.test(fs.readFileSync(p, 'utf8'));
});
rec('D12', '右栏以外仍未接 i18n 的组件已记录为遗留（不在本次范围）', true, `遗留：${rest.join(', ') || '无'}`);

// ============================== D14 ==============================
const css = fs.readFileSync(path.join(APP, 'src', 'styles.css'), 'utf8');
const topBlock = /\.progress-summary-top\s*\{[^}]*\}/.exec(css)?.[0] || '';
rec('D14', '.progress-summary-top 允许换行（flex-wrap）', /flex-wrap:\s*wrap/.test(topBlock), topBlock.replace(/\s+/g, ' ').slice(0, 120));
rec('D14', '状态文案可收缩并可断词（min-width:0 + overflow-wrap）', /\.progress-summary-top\s*>\s*\.td-state\s*\{[^}]*min-width:\s*0[^}]*overflow-wrap:\s*anywhere/.test(css), '.progress-summary-top > .td-state');
rec('D14', '右侧百分比不参与收缩且不换行（white-space: nowrap）', /\.progress-summary-top\s*>\s*\.progress-pct\s*\{[^}]*white-space:\s*nowrap/.test(css), '.progress-summary-top > .progress-pct');

// ============================== 汇总 ==============================
const health = await send('/api/health');
rec('D11', '全部验证后服务仍健康', health.status === 200, `status=${health.status}`);

let total = 0;
let pass = 0;
for (const [k, list] of Object.entries(buckets)) {
  const p = list.filter((r) => r.pass).length;
  total += list.length;
  pass += p;
  console.log(`\n== ${k}: ${p}/${list.length} ==`);
  fs.writeFileSync(
    path.join(QA, 'results', `fix-${k.toLowerCase()}.json`),
    JSON.stringify({ at: new Date().toISOString(), defect: k, pass: p, total: list.length, results: list }, null, 2),
    'utf8',
  );
}
console.log(`\n===== D8~D14 合计 ${pass}/${total} 通过 =====`);
process.exit(pass === total ? 0 : 1);
