import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AUTO_FULL_LIMIT, extractHandoff, handoffView } from '../server/handoff.js';
import {
  claudeRateLimitToQuota,
  parseClaudeStream,
  parseGeminiJson,
  parseOllamaVerbose,
} from '../server/cliRunner.js';
import { classifyModelFailure } from '../server/engine.js';

describe('handoff', () => {
  const long = '正文'.repeat(4000);
  const withSummary = `${long}\n\n## 交接摘要\n- 结论：采用方案 A\n- 待办：补测试\n\n【代码改动 · 分支 rinne/r/n】2 个文件 +10 −1\n- a.ts`;

  test('extracts the handoff section and stops before the code-change block', () => {
    assert.equal(extractHandoff(withSummary), '- 结论：采用方案 A\n- 待办：补测试');
    assert.equal(extractHandoff('没有摘要的输出'), null);
  });

  test('auto passes short outputs through unchanged', () => {
    const short = '短输出';
    assert.equal(handoffView(short, 'auto'), short);
    assert.equal(handoffView('x'.repeat(AUTO_FULL_LIMIT), 'auto').length, AUTO_FULL_LIMIT);
  });

  test('auto turns a long output into its summary and keeps the code changes', () => {
    const v = handoffView(withSummary, 'auto');
    assert.ok(v.length < 200, `too long: ${v.length}`);
    assert.match(v, /采用方案 A/);
    assert.match(v, /【代码改动/);
    assert.doesNotMatch(v, /正文正文正文/);
  });

  test('without a summary, a long output keeps its head and tail', () => {
    const out = `${'开头'.repeat(2000)}${'中段'.repeat(3000)}${'结尾'.repeat(1000)}`;
    const v = handoffView(out, 'auto');
    assert.ok(v.length < out.length / 2);
    assert.ok(v.startsWith('开头'));
    assert.ok(v.trimEnd().endsWith('结尾'));
    assert.match(v, /中间省略/);
  });

  test('full / summary / none', () => {
    assert.equal(handoffView(withSummary, 'full'), withSummary.trim());
    assert.equal(handoffView(withSummary, 'none'), '');
    assert.match(handoffView(withSummary, 'summary'), /采用方案 A/);
  });
});

describe('classifyModelFailure', () => {
  const cases: Array<[string, ReturnType<typeof classifyModelFailure>]> = [
    ['CLI「claude」退出码 1。\nAPI Error: 429 rate limit exceeded', 'quota'],
    ['You have reached your usage limit', 'quota'],
    ['insufficient_quota', 'quota'],
    ['CLI 执行超时（已连续 300s 没有任何输出，判定为卡住）', 'transient'],
    ['connection reset by peer', 'transient'],
    ['模型返回 500 Internal Server Error', 'transient'],
    ['无法启动 CLI「codex」：spawn codex ENOENT', 'fatal'],
    ['This client is no longer supported for Gemini Code Assist', 'fatal'],
    ['Invalid API key provided', 'fatal'],
  ];
  for (const [msg, kind] of cases) {
    test(`${kind}: ${msg.replace(/\n/g, ' ').slice(0, 40)}`, () => {
      assert.equal(classifyModelFailure(new Error(msg)), kind);
    });
  }
});

describe('CLI usage parsers', () => {
  test('Gemini json: sums token stats across models and keeps the reply', () => {
    const out =
      'Loaded cached credentials.\n' +
      JSON.stringify({
        response: '你好',
        stats: { models: { a: { tokens: { prompt: 100, candidates: 10, thoughts: 5, total: 115, cached: 40 } }, b: { tokens: { prompt: 1, candidates: 1, total: 2 } } } },
      });
    const r = parseGeminiJson(out);
    assert.equal(r?.response, '你好');
    assert.deepEqual(
      { in: r?.usage?.inputTokens, out: r?.usage?.outputTokens, total: r?.usage?.totalTokens, cache: r?.usage?.cacheReadTokens, est: r?.usage?.estimated },
      { in: 101, out: 16, total: 117, cache: 40, est: false },
    );
    assert.equal(parseGeminiJson('not json'), null);
  });

  test('Ollama --verbose stats', () => {
    const u = parseOllamaVerbose('total duration: 3s\nprompt eval count:    26 token(s)\neval count:           298 token(s)\n');
    assert.deepEqual([u?.inputTokens, u?.outputTokens, u?.totalTokens], [26, 298, 324]);
    assert.equal(parseOllamaVerbose('nothing here'), null);
  });

  test('Claude stream-json: result plus the official subscription windows', () => {
    const lines = [
      { type: 'system', subtype: 'init' },
      { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.87, resetsAt: 1795881600 }, seven_day: { utilization: 0.58 } } } },
      { type: 'result', result: '收到', total_cost_usd: 0.13, usage: { input_tokens: 2, output_tokens: 18, cache_read_input_tokens: 27669 } },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n');
    const { result, rateLimit } = parseClaudeStream(lines);
    assert.equal(result?.result, '收到');
    const q = claudeRateLimitToQuota(rateLimit!);
    assert.equal(q?.usedPercent, 87);
    assert.equal(q?.secondaryUsedPercent, 58);
    assert.equal(q?.balanceSource, 'api');
    // plain --output-format json still works
    assert.equal(parseClaudeStream('{"type":"result","result":"ok"}').result?.result, 'ok');
  });
});
