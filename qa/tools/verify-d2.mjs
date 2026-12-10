// D2 验证：API Key 不得明文回显，掩码回写不得覆盖已存密钥
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4310';
const APP = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\agent-workflow-chatroom';
const QA = 'C:\\Users\\Administrator\\Doubao\\chats\\2026-12-10\\new-chat\\qa';
const PROVIDERS = path.join(APP, 'data', 'providers.json');
const SECRET = 'sk-qa-SECRET-1234567890';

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

const backup = fs.readFileSync(PROVIDERS, 'utf8');
const original = JSON.parse(backup);
const target = original.find((p) => p.id === 'custom') || original[0];
const masked = `sk-****7890`;

try {
  // 写入一个真实密钥
  const seeded = original.map((p) => (p.id === target.id ? { ...p, apiKey: SECRET } : p));
  const put = await call('/api/providers', 'PUT', { providers: seeded });
  rec('PUT 写入密钥 → 200', put.status === 200, `status=${put.status}`);
  rec('PUT 响应不含明文密钥', !put.text.includes(SECRET), put.text.slice(0, 120));
  rec('PUT 响应只含掩码', put.text.includes(masked), `masked=${masked}`);
  rec('磁盘仍保存真实密钥', JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).find((p) => p.id === target.id).apiKey === SECRET, '');

  // GET
  const get = await call('/api/providers');
  rec('GET 响应不含明文密钥', get.status === 200 && !get.text.includes(SECRET), `status=${get.status}`);
  rec('GET 响应含掩码', get.text.includes(masked), '');

  // 掩码回写不得覆盖
  const maskedList = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).map((p) =>
    p.id === target.id ? { ...p, apiKey: masked } : p,
  );
  const putMasked = await call('/api/providers', 'PUT', { providers: maskedList });
  const afterMasked = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).find((p) => p.id === target.id).apiKey;
  rec('掩码整体回写不覆盖已存密钥', putMasked.status === 200 && afterMasked === SECRET, `disk=${afterMasked}`);

  const patchMasked = await call(`/api/providers/${target.id}`, 'PATCH', { apiKey: masked });
  const afterPatch = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).find((p) => p.id === target.id).apiKey;
  rec('PATCH 掩码不覆盖已存密钥', patchMasked.status === 200 && afterPatch === SECRET, `disk=${afterPatch}`);
  rec('PATCH 响应不含明文密钥', !patchMasked.text.includes(SECRET), '');

  // 新值可替换、空串可清除
  const patchNew = await call(`/api/providers/${target.id}`, 'PATCH', { apiKey: 'sk-qa-NEW-9999999999' });
  const afterNew = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).find((p) => p.id === target.id).apiKey;
  rec('新密钥可替换', patchNew.status === 200 && afterNew === 'sk-qa-NEW-9999999999', `disk=${afterNew}`);
  const patchEmpty = await call(`/api/providers/${target.id}`, 'PATCH', { apiKey: '' });
  const afterEmpty = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8')).find((p) => p.id === target.id).apiKey;
  rec('空串可清除密钥', patchEmpty.status === 200 && afterEmpty === '', `disk="${afterEmpty}"`);

  // 模型目录接口
  const models = await call('/api/providers/claude/models');
  rec('模型目录接口不回显密钥', !models.text.includes(SECRET), `status=${models.status}`);

  // 环境检查接口
  const check = await call('/api/providers/check', 'POST', {});
  rec('/api/providers/check 不含密钥', !check.text.includes(SECRET) && !check.text.includes('sk-'), `status=${check.status}`);

  // 只有掩码时测试接口应使用已存密钥，而不是报「未填写 API Key」
  await call(`/api/providers/${target.id}`, 'PATCH', { apiKey: SECRET });
  const test = await call('/api/providers/test', 'POST', { provider: { ...target, apiKey: masked } });
  rec(
    'test 接口用已存密钥（不报「未填写 API Key」）',
    test.status === 200 && !test.text.includes('未填写 API Key'),
    `status=${test.status} body=${test.text.slice(0, 110)}`,
  );
} finally {
  fs.writeFileSync(PROVIDERS, backup, 'utf8');
}

const restored = JSON.parse(fs.readFileSync(PROVIDERS, 'utf8'));
rec('配置已还原', JSON.stringify(restored) === JSON.stringify(original), `members=${restored.length}`);

const pass = results.filter((r) => r.pass).length;
console.log(`\n== ${pass}/${results.length} 通过 ==`);
fs.mkdirSync(path.join(QA, 'results'), { recursive: true });
fs.writeFileSync(
  path.join(QA, 'results', 'fix-d2.json'),
  JSON.stringify({ at: new Date().toISOString(), pass, total: results.length, results }, null, 2),
  'utf8',
);
process.exit(pass === results.length ? 0 : 1);
