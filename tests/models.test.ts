import { fakeProvider, reqNode, node, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { CodexCliModel, ProviderConfig } from '../shared/types.js';
import path from 'node:path';
import { hasMention, mentionTokens } from '../shared/mentions.js';
import { isCodexSetupProvider, providerModelId } from '../shared/providerModels.js';
import { AgentHub } from '../server/agentHub.js';
import { buildCliInvocation, claudeSubagentActivity } from '../server/cliRunner.js';
import { addCodexModelMembers, joinedCodexModels } from '../server/codexModels.js';
import { engine } from '../server/engine.js';
import {
  loadMemberUsage,
  loadProviders,
  loadWorkflow,
  saveProviders,
  saveWorkflow,
  subscriptionKeyOf,
  syncSubscriptionQuota,
  updateMemberQuota,
} from '../server/store.js';

const cli = (command: string, args: string[], extra: Partial<ProviderConfig> = {}): ProviderConfig => ({
  id: command,
  name: command,
  shortName: command,
  accentColor: '#000',
  subscriptionHint: '',
  command,
  args,
  inputMode: 'stdin',
  installCmd: '',
  loginCmd: '',
  docsHint: '',
  timeoutSec: 300,
  ...extra,
});

describe('joining Codex models', () => {
  const catalog: CodexCliModel[] = [
    { model: 'gpt-first', displayName: 'GPT First', description: '', isDefault: true },
    { model: 'gpt-second', displayName: 'GPT Second', description: '', isDefault: false },
    { model: 'gpt-third', displayName: 'GPT Third', description: '', isDefault: false },
  ];

  test('only selected models join and each invocation pins its own model', () => {
    const legacy = cli('codex', ['exec', '-']);
    const unrelated = cli('claude', ['-p']);
    const { providers, memberIds } = addCodexModelMembers(
      [legacy, unrelated], catalog, ['gpt-second', 'gpt-first', 'gpt-second'], 'codex',
    );
    assert.equal(providers.find((p) => p.id === 'codex')?.offline, true);
    assert.deepEqual(providers.find((p) => p.id === 'claude'), unrelated);
    assert.deepEqual([...joinedCodexModels(providers)], ['gpt-second', 'gpt-first']);
    const members = memberIds.map((id) => providers.find((p) => p.id === id)!);
    assert.deepEqual(members.map((p) => p.shortName), ['GPT Second', 'GPT First']);
    for (const member of members) {
      assert.deepEqual(buildCliInvocation(member, 'test').args.slice(-2), ['-m', member.model]);
      assert.equal(subscriptionKeyOf(member), 'cli:codex');
    }
    const repeated = addCodexModelMembers(providers, catalog, ['gpt-first'], 'codex');
    assert.deepEqual(repeated.providers, providers);
    assert.deepEqual(repeated.memberIds, [members[1].id]);
  });

  test('reuses an offline model and rejects a model missing from the CLI catalog', () => {
    const existing = cli('codex', ['exec', '-'], { id: 'custom-label', model: 'gpt-third', offline: true });
    const { providers, memberIds } = addCodexModelMembers([existing], catalog, ['gpt-third'], 'codex');
    assert.deepEqual(memberIds, ['custom-label']);
    assert.deepEqual(providers, [{ ...existing, offline: false }]);
    assert.throws(() => addCodexModelMembers(providers, catalog, ['missing'], 'codex'), /不在当前 Codex 模型目录/);
  });

  test('a named Codex model in existing command args is already joined', () => {
    const setup = cli('C:\\Program Files\\Codex\\codex.exe', ['exec', '-'], { id: 'codex' });
    const existing = cli('codex', ['exec', '--model=gpt-second', '-'], { id: 'existing' });
    assert.equal(isCodexSetupProvider(setup), true);
    assert.equal(isCodexSetupProvider(existing), false);
    assert.deepEqual([...joinedCodexModels([setup, existing])], ['gpt-second']);
    const result = addCodexModelMembers([setup, existing], catalog, ['gpt-second'], 'codex');
    assert.deepEqual(result.memberIds, ['existing']);
    assert.equal(result.providers.length, 2);
  });
});

describe('model-first member identity', () => {
  test('existing model-pool configs use their model ID and keep an explicit nickname', () => {
    saveProviders([
      cli('claude', ['-p', '--model', 'claude-sonnet-test'], { shortName: 'Claude' }),
      cli('ollama', ['run', 'qwen-test:14b'], { shortName: 'Ollama' }),
      cli('', [], { id: 'api', shortName: '兼容 API', connectionType: 'openai_api', model: 'deepseek/test', relayName: 'Relay' }),
      cli('', [], { id: 'named', shortName: 'Provider', connectionType: 'openai_api', model: 'doubao-test', displayNameOverride: '我的助手' }),
    ]);
    assert.deepEqual(loadProviders().map((p) => p.shortName), [
      'claude-sonnet-test', 'qwen-test:14b', 'deepseek/test (Relay)', '我的助手',
    ]);
  });

  test('external members with distinct model IDs do not reconnect as the same member', () => {
    process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'model-identity-bridge');
    const hub = new AgentHub();
    const first = hub.join({ model: 'qwen-test:14b' }).agent;
    const second = hub.join({ model: 'qwen-test-14b' }).agent;
    assert.notEqual(first.id, second.id);
    assert.equal(hub.join({ model: 'qwen-test:14b' }).agent.id, first.id);
    assert.equal(hub.join({ model: 'qwen-test-14b' }).agent.id, second.id);
    const pinned = hub.join({
      name: 'Claude',
      trigger: { type: 'cli', command: 'claude', args: ['-p', '--model', 'claude-sonnet-test'] },
    }).agent;
    assert.equal(pinned.modelName, 'claude-sonnet-test');
    const renamed = hub.updateAgent(pinned.id, { displayName: '研究助手' });
    assert.equal(renamed?.name, '研究助手');
    assert.equal(renamed?.modelName, 'claude-sonnet-test');
  });

  test('model variants are distinguishable in @mentions', () => {
    assert.equal(hasMention('@gpt-test-mini 看这里', 'gpt-test'), false);
    assert.equal(hasMention('@qwen-test:14b 看这里', 'qwen-test'), false);
    assert.equal(hasMention('@qwen-test:14b 看这里', 'qwen-test:14b'), true);
    assert.deepEqual(mentionTokens('@qwen-test:14b 看这里'), ['qwen-test:14b']);
  });

  test('an explicit model replaces old CLI model flags and supports inferred provider flags', () => {
    const chosen = cli('claude', ['-p', '--model=old-model'], { model: 'claude-test' });
    assert.equal(providerModelId(chosen), 'claude-test');
    const { args } = buildCliInvocation(chosen, 'hi');
    assert.ok(!args.some((arg) => arg.includes('old-model')));
    assert.deepEqual(args.slice(-2), ['--model', 'claude-test']);
  });
});

describe('per-node model and effort reach the CLI', () => {
  test('Claude: --model and --effort, plus stream-json for live quota', () => {
    const { args } = buildCliInvocation(
      cli('claude', ['-p', '--output-format', 'text'], { modelFlag: '--model', model: 'opus', thinkingLevel: 'high' }),
      'p',
    );
    assert.deepEqual(args.slice(args.indexOf('--model'), args.indexOf('--model') + 2), ['--model', 'opus']);
    assert.deepEqual(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2), ['--effort', 'high']);
    assert.ok(args.includes('stream-json') && args.includes('--verbose'));
  });

  test('Codex: -m, reasoning effort mapped (max → xhigh), workspace-write only with edits', () => {
    const codex = cli('codex', ['exec', '-'], { modelFlag: '-m', model: 'gpt-x', thinkingLevel: 'max' });
    const plain = buildCliInvocation(codex, 'p').args;
    assert.ok(plain.join(' ').includes('-m gpt-x'));
    assert.ok(plain.includes('model_reasoning_effort=xhigh'));
    assert.ok(!plain.includes('--sandbox'));
    const edits = buildCliInvocation(codex, 'p', { allowEdits: true }).args;
    assert.deepEqual(edits.slice(0, 3), ['exec', '--sandbox', 'workspace-write']);
  });

  test('Ollama: the model is the positional argument after run', () => {
    const { args } = buildCliInvocation(cli('ollama', ['run', 'qwen2.5-coder:14b'], { model: 'llama3.3' }), 'p');
    assert.ok(args.includes('llama3.3'));
    assert.ok(!args.includes('qwen2.5-coder:14b'));
    assert.ok(args.includes('--verbose'));
  });
});

describe('Claude subagents follow the member switch', () => {
  test('off by default: the Agent tool is disallowed, before the options so a prompt argument is not swallowed', () => {
    const { args } = buildCliInvocation(cli('claude', ['-p', '--output-format', 'text'], { inputMode: 'arg' }), 'hello');
    assert.deepEqual(args.slice(0, 3), ['--disallowedTools', 'Agent', '-p']);
    assert.equal(args[args.length - 1], 'hello');
    assert.ok(!args.includes('--forward-subagent-text'));
  });

  test('an existing --disallowedTools list gets Agent added once', () => {
    const { args } = buildCliInvocation(cli('claude', ['-p', '--disallowedTools', 'Bash']), 'p');
    assert.deepEqual(args.slice(1, 4), ['--disallowedTools', 'Agent', 'Bash']);
    assert.equal(args.filter((a) => a === '--disallowedTools').length, 1);
  });

  test('on: nothing disallowed, subagent text forwarded for the live log', () => {
    const { args } = buildCliInvocation(cli('claude', ['-p', '--output-format', 'text'], { allowSubagents: true }), 'p');
    assert.ok(!args.includes('--disallowedTools'));
    assert.ok(args.includes('--forward-subagent-text'));
  });

  test('other CLIs are untouched', () => {
    const { args } = buildCliInvocation(cli('codex', ['exec', '-']), 'p');
    assert.ok(!args.includes('--disallowedTools') && !args.includes('--forward-subagent-text'));
  });

  test('stream-json lines become start / activity / done log lines', () => {
    const agents = new Map<string, string>();
    const line = (o: unknown) => JSON.stringify(o);
    const start = claudeSubagentActivity(
      line({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: '查登录代码', subagent_type: 'Explore' } }] },
      }),
      agents,
    );
    assert.deepEqual(start, ['[子代理] 启动（Explore）：查登录代码']);
    const work = claudeSubagentActivity(
      line({
        type: 'assistant',
        parent_tool_use_id: 't1',
        message: { content: [{ type: 'tool_use', id: 'x', name: 'Grep' }, { type: 'text', text: '找到  两处\n调用' }] },
      }),
      agents,
    );
    assert.deepEqual(work, ['[子代理·查登录代码] 调用 Grep', '[子代理·查登录代码] 找到 两处 调用']);
    const done = claudeSubagentActivity(
      line({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } }),
      agents,
    );
    assert.deepEqual(done, ['[子代理] 完成：查登录代码']);
    assert.equal(agents.size, 0);
    assert.deepEqual(claudeSubagentActivity('{"type":"result"}', agents), []);
    assert.deepEqual(claudeSubagentActivity('not json', agents), []);
  });
});

describe('one subscription, many members', () => {
  test('members driving the same official CLI share a subscription key', () => {
    assert.equal(subscriptionKeyOf(cli('claude', [])), 'cli:claude');
    assert.equal(subscriptionKeyOf(cli(String.raw`C:\npm\claude.cmd`, [])), 'cli:claude');
    assert.notEqual(subscriptionKeyOf(cli('codex', [])), 'cli:claude');
    assert.equal(subscriptionKeyOf(cli('node', [], { id: 'x' })), 'member:x');
    assert.equal(subscriptionKeyOf(cli('claude', [], { id: 'api', connectionType: 'anthropic_api' as ProviderConfig['connectionType'] })), 'member:api');
  });

  test('an official quota reading is copied to every member of that subscription', () => {
    saveProviders([cli('claude', [], { id: 'claude_opus' }), cli('claude.exe', [], { id: 'claude_fast' }), cli('codex', [], { id: 'codex' })]);
    const ids = syncSubscriptionQuota('claude_opus', { mode: 'subscription', usedPercent: 42, balanceSource: 'api' });
    assert.deepEqual(ids.sort(), ['claude_fast', 'claude_opus']);
    const usage = loadMemberUsage();
    assert.equal(usage.claude_fast?.quota?.usedPercent, 42);
    assert.equal(usage.codex?.quota?.usedPercent, undefined);
  });
});

describe('engine: models within one member', () => {
  function start(nodes: ReturnType<typeof node>[]) {
    saveWorkflow({ ...loadWorkflow(), nodes, edges: [] });
    const run = engine.createAndStartRun({ title: 't', requirement: 'test', repoPath: tmpRoot, executionMode: 'real', startWorkflow: true });
    return () => engine.getRun(run.id);
  }
  const finished = (r: { status: string }) => r.status === 'completed' || r.status === 'failed';

  test('the node’s model is passed to the CLI and usage is filed under that model', async () => {
    saveProviders([fakeProvider('echo', 'args', '', { modelFlag: '--model' })]);
    const get = start([reqNode(), node('n', 'llm', ['user_requirement'], { providerId: 'echo', model: 'opus' })]);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'completed');
    assert.match(run.nodes.n.output, /ARGS .*--model opus/);
    assert.equal(run.nodes.n.modelUsed, 'opus');
    assert.equal(run.nodes.n.providerUsed, 'echo · opus');
    assert.equal(loadMemberUsage().echo?.byModel?.opus?.calls, 1);
  });

  test('a rate-limited model drops to the same subscription’s cheaper model first', async () => {
    saveProviders([fakeProvider('gate', 'model-gate', 'sonnet', { modelFlag: '--model' }), fakeProvider('ok', 'ok', 'other')]);
    const get = start([
      reqNode(),
      node('n', 'llm', ['user_requirement'], { providerId: 'gate', model: 'opus', downgradeModel: 'sonnet', fallbackProviderId: 'ok' }),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'completed');
    assert.match(run.nodes.n.output, /OK on sonnet/);
    assert.equal(run.nodes.n.modelUsed, 'sonnet');
    assert.ok(run.nodes.n.logs.some((l) => l.includes('降级到同订阅的 sonnet')));
  });

  test('a used-up subscription skips all its models and goes to another member', async () => {
    saveProviders([fakeProvider('tired', 'model-gate', 'sonnet', { modelFlag: '--model' }), fakeProvider('ok', 'ok', 'other')]);
    updateMemberQuota('tired', { mode: 'subscription', usedPercent: 99, balanceSource: 'api', balanceCheckedAt: new Date().toISOString() });
    const get = start([
      reqNode(),
      node('n', 'llm', ['user_requirement'], { providerId: 'tired', model: 'opus', downgradeModel: 'sonnet', fallbackProviderId: 'ok' }),
    ]);
    const run = await waitForRun(get, finished);
    assert.equal(run.nodes.n.status, 'completed');
    assert.match(run.nodes.n.output, /OK from other/);
    assert.ok(!run.nodes.n.logs.some((l) => l.includes('降级到同订阅')), 'did not waste a call on the same subscription');
    assert.ok(run.nodes.n.logs.some((l) => /已用 99%，直接改用 ok/.test(l)));
  });
});
