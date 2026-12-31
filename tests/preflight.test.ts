import { fakeProvider, makeRepo, node, reqNode } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ProviderConfig, WorkflowDefinition, WorkflowNodeConfig } from '../shared/types.js';
import { preflightWorkflow } from '../server/preflight.js';
import { saveProviders } from '../server/store.js';

const api: ProviderConfig = {
  ...fakeProvider('nokey', 'ok'),
  connectionType: 'openai_api',
  apiBaseUrl: 'https://example.invalid/v1',
  apiKey: '',
  model: 'x',
};
saveProviders([{...api,id:'local-api',apiBaseUrl:'http://127.0.0.1:9/v1'},fakeProvider('good', 'ok'), fakeProvider('flaky', 'e429'), fakeProvider('gone-cmd', 'ok', '', { command: 'definitely-not-a-command-xyz' }), api]);

const llm = (id: string, providerId: string, extra: Partial<WorkflowNodeConfig> = {}) =>
  node(id, 'llm', ['user_requirement'], { providerId, ...extra });
const wf = (nodes: WorkflowNodeConfig[]): WorkflowDefinition => ({ id: 'w', name: 'w', description: '', nodes: [reqNode(), ...nodes], edges: [] });
const nodeOf = (r: Awaited<ReturnType<typeof preflightWorkflow>>, id: string) => r.nodes.find((n) => n.nodeId === id)!;

describe('workflow preflight', () => {
  test('a local endpoint can be configured without a key',async()=>{
    const r=await preflightWorkflow(wf([llm('local','local-api')]));
    assert.equal(nodeOf(r,'local').level,'ok');
  });
  test('free check: installed, missing member, missing command, missing key', async () => {
    const r = await preflightWorkflow(
      wf([llm('a', 'good'), llm('b', 'deleted-member'), llm('c', 'gone-cmd'), llm('d', 'nokey')]),
      { repoPath: makeRepo('pf-free') },
    );
    assert.equal(nodeOf(r, 'a').level, 'ok');
    assert.equal(nodeOf(r, 'b').level, 'error');
    assert.match(nodeOf(r, 'b').problems[0], /成员不存在.*重新选择成员/);
    assert.match(nodeOf(r, 'c').problems[0], /没有找到命令「definitely-not-a-command-xyz」/);
    assert.match(nodeOf(r, 'd').problems[0], /没填 API Key/);
    assert.equal(nodeOf(r, 'b').suggestFallback, undefined, 'a missing assignment must be fixed first');
    assert.equal(r.level, 'error');
    assert.equal(r.live, false);
    assert.equal(r.members.find((m) => m.memberId === 'good')?.live, undefined, 'no model was called');
  });

  test('checks only assigned members and does not promise a fallback for a missing primary', async () => {
    const r = await preflightWorkflow(wf([
      llm('assigned', 'good'),
      llm('missing', 'deleted-member', { fallbackProviderId: 'good' }),
    ]));
    assert.equal(nodeOf(r, 'assigned').level, 'ok');
    const missing = nodeOf(r, 'missing');
    assert.equal(missing.level, 'error');
    assert.doesNotMatch(missing.problems.join('\n'), /改用|good/);
    assert.deepEqual(missing.memberKeys, ['deleted-member']);
    assert.deepEqual(r.members.map((m) => m.memberId), ['good', 'deleted-member']);
  });

  test('a working fallback turns a broken member into a warning', async () => {
    const r = await preflightWorkflow(wf([llm('a', 'gone-cmd', { fallbackProviderId: 'good' })]));
    const a = nodeOf(r, 'a');
    assert.equal(a.level, 'warn');
    assert.match(a.problems[0], /会改用备用「good」/);
    assert.equal(a.suggestFallback, undefined);
  });

  test('does not promise or test fallbacks for node types that cannot switch to them', async () => {
    const kinds = ['debate', 'review_loop', 'consensus'] as const;
    const r = await preflightWorkflow(wf(kinds.map((kind) =>
      node(kind, kind, ['user_requirement'], {
        providerId: 'nokey',
        fixProviderId: 'good',
        fallbackProviderId: 'flaky',
      }),
    )));
    for (const kind of kinds) {
      const step = nodeOf(r, kind);
      assert.equal(step.level, 'error');
      assert.match(step.problems[0], /没填 API Key/);
      assert.doesNotMatch(step.problems.join('\n'), /改用备用/);
      assert.equal(step.suggestFallback, undefined);
    }
    assert.ok(!r.members.some((member) => member.memberId === 'flaky'));
  });

  test('a model cannot recover by falling back to itself', async () => {
    const r = await preflightWorkflow(wf([llm('a', 'nokey', { model: 'other', fallbackProviderId: 'nokey' })]));
    assert.equal(nodeOf(r, 'a').level, 'error');
    assert.doesNotMatch(nodeOf(r, 'a').problems.join('\n'), /改用备用/);
  });

  test('non-model steps and the graph itself', async () => {
    const shell = node('s', 'shell', ['user_requirement'], { shellCommand: ' ' });
    const http = node('h', 'http', ['user_requirement'], { httpUrl: 'not a url' });
    const cond = node('c', 'condition', ['user_requirement'], { conditionMode: 'regex', conditionPattern: '([' });
    const loopA = node('x', 'delay', ['y']);
    const loopB = node('y', 'delay', ['x']);
    const r = await preflightWorkflow(wf([shell, http, cond, loopA, loopB]), { repoPath: 'Z:\\no\\such\\dir' });
    assert.match(nodeOf(r, 's').problems[0], /没填要执行的命令/);
    assert.match(nodeOf(r, 'h').problems[0], /网址无效/);
    assert.match(nodeOf(r, 'c').problems[0], /正则表达式写错了/);
    const texts = r.workflowProblems.map((p) => p.text).join('\n');
    assert.match(texts, /工作区目录不存在/);
    assert.match(texts, /连成了环/);
  });

  test('missing repoPath is only a warning for pure chat/LLM workflows, not a blocker', async () => {
    const r = await preflightWorkflow(wf([llm('a', 'good')]), { repoPath: 'Z:\\no\\such\\dir' });
    assert.equal(r.level, 'warn');
    assert.equal(r.workflowProblems.length, 1);
    assert.equal(r.workflowProblems[0].code, 'missing_repo');
    assert.equal(r.workflowProblems[0].level, 'warn');
  });

  test('live check calls each member once and catches one that fails', async () => {
    const r = await preflightWorkflow(wf([llm('a', 'good'), llm('b', 'good'), llm('c', 'flaky')]), { live: true, repoPath: makeRepo('pf-live') });
    const good = r.members.filter((m) => m.memberId === 'good');
    assert.equal(good.length, 1, 'same member checked once');
    assert.equal(good[0].live?.ok, true);
    const flaky = r.members.find((m) => m.memberId === 'flaky')!;
    assert.equal(flaky.live?.ok, false);
    assert.match(flaky.live!.message, /429/);
    assert.equal(nodeOf(r, 'c').level, 'error');
    assert.match(nodeOf(r, 'c').problems[0], /真实调用失败/);
    assert.equal(nodeOf(r, 'a').level, 'ok');
  });
});
