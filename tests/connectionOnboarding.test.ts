import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogStatus, connectionIssue, mcpHttpSetup, needsEndpointKeyReview,
  probeState, providerSetupIssue, receivedRealReply, safeConnectionLog,
} from '../src/connectionReadiness.js';
import type { RunEvent } from '../shared/types.js';
import { actualReply, apiProfile, timestamp } from './fixtures/connectionOnboarding.js';

test('configuration, a pending probe, and an OK on the exact draft are distinct', () => {
  assert.equal(providerSetupIssue(apiProfile), undefined);
  assert.equal(probeState(apiProfile), 'untested');
  assert.equal(probeState(apiProfile, { snapshot: apiProfile }), 'testing');
  const result = { snapshot: apiProfile, result: { ok: true, latencyMs: 100 } };
  assert.equal(probeState(apiProfile, result), 'verified');
  assert.equal(probeState({ ...apiProfile, model: 'changed-model' }, result), 'stale');
  assert.equal(probeState(apiProfile, { ...result, result: { ...result.result, ok: false } }), 'failed');
  assert.equal(providerSetupIssue({ ...apiProfile, forceMock: true }), 'mock');
  assert.equal(providerSetupIssue({ ...apiProfile, command: 'codex', connectionType: 'cli', model: '' }), 'codex-model');
});

test('loopback can omit a key, but invalid endpoints and missing Azure fields are actionable', () => {
  assert.equal(providerSetupIssue({ ...apiProfile, apiKey: '' }), 'key');
  assert.equal(providerSetupIssue({ ...apiProfile, apiBaseUrl: 'http://127.0.0.1:5001/v1', apiKey: '' }), undefined);
  assert.equal(providerSetupIssue({ ...apiProfile, apiBaseUrl: 'https://user:credential@example.invalid/v1' }), 'endpoint');
  assert.equal(providerSetupIssue({ ...apiProfile, apiBaseUrl: 'https://<resource>.openai.azure.com' }), 'endpoint');
  assert.equal(providerSetupIssue({ ...apiProfile, connectionType: 'azure_openai', model: '' }), 'deployment');
});

test('a stored masked key requires review when changing endpoint or API type', () => {
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiBaseUrl: 'https://elsewhere.invalid/v1' }, apiProfile), true);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiBaseUrl: 'https://example.invalid/v2' }, apiProfile), true);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, connectionType: 'gemini_api' }, apiProfile), true);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiBaseUrl: 'https://example.invalid/v1/' }, apiProfile), false);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, model: 'other' }, apiProfile), false);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, connectionType: 'cli' }, apiProfile), true);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiKey: undefined, apiBaseUrl: 'https://elsewhere.invalid' }, apiProfile), true);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiKey: '', connectionType: 'cli' }, apiProfile), false);
  assert.equal(needsEndpointKeyReview({ ...apiProfile, apiKey: 'new-key', apiBaseUrl: 'https://elsewhere.invalid/v1' }, apiProfile), false);
});

test('failure classifier separates authentication, permission, model/endpoint, quota and attachment blockers', () => {
  assert.equal(connectionIssue('OpenAI API 失败 (404)：cached model not found'), 'missing-model');
  assert.equal(connectionIssue('API Error: 403 API key present'), 'access');
  assert.equal(connectionIssue('请检查 API 密钥'), 'auth');
  assert.equal(connectionIssue('Gemini API 请求失败 (429)：quota exhausted'), 'quota');
  assert.equal(connectionIssue('桌面附件需要豆包工作模式，请切换后再发'), 'attachment');
  assert.equal(connectionIssue('spawn codex ENOENT'), 'missing-cli');
  assert.equal(connectionIssue('未收到预期的 OK，请检查模型回复'), 'unexpected-reply');
  assert.equal(connectionIssue('request blocked before it reached Anthropic\'s API'), 'network');
  assert.equal(connectionIssue('task id was not found in run 40123'), 'unknown');
});

test('only completed, identifiable non-simulated replies count as historical receipt evidence', () => {
  assert.deepEqual([...receivedRealReply([
    actualReply, actualReply,
    { ...actualReply, senderId: 'mock', memberSource: 'mock' },
    { ...actualReply, senderId: 'legacy-mock', memberSource: undefined, stageTitle: '群聊 · 模拟' },
    { ...actualReply, senderId: 'unknown', memberSource: undefined },
    { ...actualReply, senderId: 'error', status: 'error' },
    { ...actualReply, senderId: 'streaming', status: 'streaming' },
    { ...actualReply, senderId: 'blank', content: ' ' },
    { ...actualReply, senderId: 'proactive', replyTo: undefined },
    { ...actualReply, senderId: 'retracted', retracted: true },
  ])], [actualReply.senderId]);
});

test('shareable evidence serializes allowlisted primitives only, never raw payloads or identifiers', () => {
  const secret = 'arbitrary-credential-value';
  const event: RunEvent = {
    id: secret, memberId: secret, turnId: secret, taskId: secret,
    message: `Auth failed for ${secret} in /home/user/private`,
    type: 'chat_failed', timestamp, durationMs: 42,
  };
  const payload = safeConnectionLog([
    event, { ...event, timestamp: secret, type: secret as RunEvent['type'], durationMs: NaN },
  ]);
  assert.equal(payload.includes(secret), false);
  assert.equal(payload.includes('/home/'), false);
  assert.deepEqual(JSON.parse(payload), {
    events: [{ type: 'chat_failed', timestamp, durationMs: 42 }, { type: 'unknown' }],
  });
});

test('catalog loading, fallback, manual entry, failure and stale list have distinct meanings', () => {
  const result = { catalog: { models: [], allowManual: true }, fetchedAt: Date.parse(timestamp) };
  assert.equal(catalogStatus(true, false, null), 'loading');
  assert.equal(catalogStatus(false, true, null), 'unavailable');
  assert.equal(catalogStatus(false, true, result), 'stale');
  assert.equal(catalogStatus(false, false, result), 'loaded');
  assert.equal(catalogStatus(false, false, {
    ...result, catalog: { ...result.catalog, notice: '暂时无法读取该连接的模型目录。' },
  }), 'fallback');
  assert.equal(catalogStatus(false, false, {
    ...result, catalog: { ...result.catalog, notice: 'Azure OpenAI 使用部署名称。' },
  }), 'manual');
});

test('MCP preview never receives its actual token; explicit clipboard payload preserves working URL encoding', () => {
  const token = 'do-not-show?#&';
  const setup = mcpHttpSetup('http://localhost:4310', token);
  assert.equal(setup.preview.includes(token), false);
  assert.equal(new URL(setup.clipboard).searchParams.get('token'), token);
  assert.deepEqual(mcpHttpSetup('http://localhost:4310', ''), {
    clipboard: 'http://localhost:4310/mcp', preview: 'http://localhost:4310/mcp',
  });
});
