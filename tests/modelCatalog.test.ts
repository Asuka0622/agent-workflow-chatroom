import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PROVIDERS } from '../shared/defaultProviders.js';
import type { ProviderConfig } from '../shared/types.js';
import { buildCliInvocation } from '../server/cliRunner.js';
import { claudeCatalog, parseCliModelTable, readModelCatalog, resolveModelSource } from '../server/modelCatalog.js';
import { addModelMembers, joinedModelIds } from '../server/modelMembers.js';

function profile(fields: Partial<ProviderConfig>): ProviderConfig {
  return {
    ...DEFAULT_PROVIDERS[0], id: 'test-connection', name: 'Test connection', model: '',
    command: '', args: [], apiKey: 'fixture-key', ...fields,
  };
}

test('Antigravity selects models across vendors and pins each slug to its own member', () => {
  const providers = DEFAULT_PROVIDERS.filter((provider) => provider.command === 'agy');
  const source = resolveModelSource(providers, 'antigravity')!;
  const entries = parseCliModelTable([
    'SLUG                               NAME',
    'gemini-4-neon-medium               Gemini 4 Neon (Medium)',
    'claude-opus-5-5-medium              Claude Opus 5.5 (Medium)',
  ].join('\n'), 'antigravity');
  const selected = ['gemini-4-neon-medium', 'claude-opus-5-5-medium'];
  const result = addModelMembers(providers, source, entries, selected);
  assert.equal(result.memberIds.length, 2);
  assert.equal(result.providers.find((provider) => provider.id === source.base.id)?.offline, true);
  assert.deepEqual([...joinedModelIds(result.providers, source)], selected);
  for (const [index, id] of result.memberIds.entries()) {
    const invocation = buildCliInvocation(result.providers.find((provider) => provider.id === id)!, 'test');
    const flag = invocation.args.indexOf('--model');
    assert.notEqual(flag, -1);
    assert.equal(invocation.args[flag + 1], selected[index]);
  }
});

test('Claude keeps CLI aliases and pins published models separately without claiming access', () => {
  const alias = { model:'sonnet', displayName:'Claude Sonnet 5.5', description:'CLI', isDefault:false };
  const entries = claudeCatalog([alias]);
  const ids = ['claude-opus-5-6','claude-sonnet-5-6'];
  assert.deepEqual(entries.map(e=>e.model),[...ids,'sonnet']);
  assert.equal(entries[2].displayName,alias.displayName);
  assert.match(entries[0].description,/未验证/);
  const live = {...alias,model:ids[0],displayName:'Claude Opus 5.6'};
  assert.deepEqual(claudeCatalog([live]).filter(e=>e.model===live.model),[live]);
  const prior = {...DEFAULT_PROVIDERS.find(p=>p.command==='claude')!,model:'claude-opus-5-5'};
  const source=resolveModelSource([prior],'claude')!;
  const result=addModelMembers([prior],source,entries,ids);
  assert.equal(result.providers[0].model,'claude-opus-5-5');
  for(const [index,id] of result.memberIds.entries()){
    const {args}=buildCliInvocation(result.providers.find(p=>p.id===id)!,'test');
    assert.equal(args.filter(arg=>arg==='--model').length,1);
    assert.equal(args[args.indexOf('--model')+1],ids[index]);
  }
});

test('Ollama parses installed tags and replaces the positional model argument', () => {
  const source = resolveModelSource([], 'ollama')!;
  const entries = parseCliModelTable('NAME\tID\tSIZE\nqwen3-coder:30b\t123abc\t19 GB\n', 'ollama');
  assert.deepEqual(entries.map((entry) => entry.model), ['qwen3-coder:30b']);
  const result = addModelMembers([], source, entries, ['qwen3-coder:30b']);
  assert.deepEqual(buildCliInvocation(result.providers[0], 'test').args, ['run', '--verbose', 'qwen3-coder:30b']);
});

test('Cursor and OpenCode list explicit model IDs and pass prompts in argument mode', () => {
  const fixtures = [
    ['cursor', 'Available models\nauto - Auto\nclaude-sonnet-test - Claude Sonnet', 'claude-sonnet-test'],
    ['opencode', 'anthropic/claude-sonnet-test\nopenai/gpt-test', 'anthropic/claude-sonnet-test'],
  ] as const;
  for (const [id, output, model] of fixtures) {
    const entries = parseCliModelTable(output, id);
    assert.equal(entries[0].model, model);
    const result = addModelMembers([], resolveModelSource([], id)!, entries, [model]);
    assert.deepEqual(buildCliInvocation(result.providers[0], 'test').args.slice(-3), ['--model', model, 'test']);
  }
});

test('Anthropic catalogs paginate with display names and use the saved API key', async (t) => {
  const provider = profile({ connectionType: 'anthropic_api' });
  const pages: Array<string | null> = [];
  t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
    assert.equal(input.origin + input.pathname, 'https://api.anthropic.com/v1/models');
    assert.equal(new Headers(init.headers).get('x-api-key'), 'fixture-key');
    const after = input.searchParams.get('after_id');
    pages.push(after);
    return Response.json(after ? {
      data: [{ id: 'claude-haiku-test', display_name: 'Claude Haiku' }], has_more: false,
    } : {
      data: [{ id: 'claude-sonnet-test', display_name: 'Claude Sonnet' }], has_more: true, last_id: 'claude-sonnet-test',
    });
  });
  const source = resolveModelSource([provider], 'api:test-connection')!;
  const catalog = await readModelCatalog(source);
  assert.deepEqual(pages, [null, 'claude-sonnet-test']);
  assert.deepEqual(catalog.entries.map((entry) => [entry.model, entry.displayName]), [
    ['claude-sonnet-test', 'Claude Sonnet'], ['claude-haiku-test', 'Claude Haiku'],
  ]);
});

test('Gemini catalogs paginate and omit models without generateContent', async (t) => {
  const provider = profile({ connectionType: 'gemini_api' });
  const pages: Array<string | null> = [];
  t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
    assert.equal(input.origin + input.pathname, 'https://generativelanguage.googleapis.com/v1beta/models');
    assert.equal(new Headers(init.headers).get('x-goog-api-key'), 'fixture-key');
    const page = input.searchParams.get('pageToken');
    pages.push(page);
    return Response.json(page ? {
      models: [{ name: 'models/gemini-pro-test', supportedGenerationMethods: ['generateContent'] }],
    } : {
      models: [
        { name: 'models/gemini-embedding-test', supportedGenerationMethods: ['embedContent'] },
        { name: 'models/gemini-flash-test', supportedGenerationMethods: ['generateContent'] },
      ], nextPageToken: 'next-page',
    });
  });
  const catalog = await readModelCatalog(resolveModelSource([provider], 'api:test-connection')!);
  assert.deepEqual(pages, [null, 'next-page']);
  assert.deepEqual(catalog.entries.map((entry) => entry.model), ['gemini-flash-test', 'gemini-pro-test']);
});

test('local compatible API lists text models without a key and deduplicates by connection', async (t) => {
  const provider = profile({ connectionType: 'openai_api', apiKey: '', apiBaseUrl: 'http://127.0.0.1:1234/v1/chat/completions' });
  t.mock.method(globalThis, 'fetch', async (input: URL, init: RequestInit) => {
    assert.equal(input.href, 'http://127.0.0.1:1234/v1/models');
    assert.equal(new Headers(init.headers).has('authorization'), false);
    return Response.json({ data: [
      { id: 'vendor/test-model', name: 'Test model' },
      { id: 'vendor/image-only', architecture: { output_modalities: ['image'] } },
      { id: 'text-embedding-test' },
    ] });
  });
  const other = { ...provider, id: 'other-connection', model: 'vendor/test-model' };
  const providers = [provider, other];
  const source = resolveModelSource(providers, 'api:test-connection')!;
  const catalog = await readModelCatalog(source);
  assert.deepEqual(catalog.entries.map((entry) => entry.model), ['vendor/test-model']);
  const joined = addModelMembers(providers, source, catalog.entries, ['vendor/test-model'], catalog.allowManual);
  assert.notEqual(joined.memberIds[0], other.id);
  assert.equal(joined.providers.at(-1)?.apiBaseUrl, provider.apiBaseUrl);
  assert.deepEqual(addModelMembers(joined.providers, source, catalog.entries, ['vendor/test-model']), joined);
});

test('Azure supports adding deployment IDs and keeps model selection scoped to a saved connection', async () => {
  const provider = profile({ connectionType: 'azure_openai', apiBaseUrl: 'https://example.openai.azure.com' });
  const providers = [provider];
  const source = resolveModelSource(providers, 'api:test-connection')!;
  const catalog = await readModelCatalog(source);
  assert.equal(catalog.allowManual, true);
  assert.match(catalog.notice!, /Deployment Name/);
  const result = addModelMembers(providers, source, catalog.entries, ['assistant-deployment'], catalog.allowManual);
  assert.equal(result.providers.at(-1)?.connectionType, 'azure_openai');
  assert.equal(result.providers.at(-1)?.model, 'assistant-deployment');
});

test('a legacy custom CLI can join and reuse an explicit model with its configured flag', () => {
  const provider = profile({ connectionType: undefined, command: 'custom-agent', modelFlag: '--model-id' });
  const source = resolveModelSource([provider], 'cli:test-connection')!;
  const result = addModelMembers([provider], source, [], ['model-a'], true);
  assert.deepEqual(buildCliInvocation(result.providers.at(-1)!, 'test').args.slice(-2), ['--model-id', 'model-a']);
  assert.deepEqual(addModelMembers(result.providers, source, [], ['model-a'], true), result);
});

import {workBuddyArgs,workBuddyModels} from '../server/workBuddy.js';
test('WorkBuddy uses detected CLI model ids, keeps tools disabled and never invents a model',()=>{
  assert.deepEqual(workBuddyModels('  --model <model> Current supported: (auto, glm-5.1, glm-5.1, unsafe;cmd)'),['auto','glm-5.1']);
  assert.deepEqual(workBuddyModels('no model switch'),[]);
  const source=resolveModelSource([],'workbuddy')!;
  const entries=['auto','glm-5.1'].map(model=>({model,displayName:model,isDefault:false,description:''}));
  const added=addModelMembers([],source,entries,['glm-5.1','auto']);
  assert.equal(added.memberIds.length,2);
  assert.ok(added.providers.every(p=>p.command==='workbuddy-bundled'&&p.inputMode==='stdin'));
  const args=workBuddyArgs('fixture','glm-5.1');
  assert.equal(args[args.indexOf('--tools')+1],'');
  assert.equal(args.at(-1),'glm-5.1');
  assert.throws(()=>workBuddyArgs('fixture','x;y'));
});

import {modelLimits,validateCodeBuddy,workBuddyEnv} from '../server/workBuddy.js';

test('CodeBuddy uses account-specific effort and context settings only on the selected member',()=>{
  const models=modelLimits([
    {modelId:'flash',_meta:{maxInputTokens:1000000,effortOptions:[{value:'low'},{value:'high'},{value:'max'}]}},
    {modelId:'hy',_meta:{maxInputTokens:960000,effortOptions:[{value:'high'}]}}
  ]);
  assert.deepEqual(models.flash.efforts,['low','high','max']);
  assert.deepEqual(workBuddyArgs('cli','flash',{thinkingLevel:'low',codeBuddyContext:131072},models.flash).slice(-6),
    ['--model','flash','--effort','low','--context-window','131072']);
  assert.throws(()=>validateCodeBuddy({thinkingLevel:'medium'},models.flash));
  assert.throws(()=>validateCodeBuddy({thinkingLevel:'low'},models.hy));
  assert.throws(()=>validateCodeBuddy({codeBuddyContext:960001},models.hy));
  assert.throws(()=>validateCodeBuddy({codeBuddyContext:1.5},models.hy));
  assert.equal(workBuddyArgs('cli','hy',{codeBuddyContext:'max'},models.hy).at(-1),'max');
  assert.equal(workBuddyArgs('cli','hy',{thinkingLevel:'default',codeBuddyContext:'auto'}).at(-1),'hy');
  assert.equal(workBuddyEnv().CODEBUDDY_FORCE_HEADLESS_BUNDLE,undefined);
});

test('CodeBuddy never borrows the paid variant tiers or fills missing tiers',()=>{
  const result=modelLimits([
    {modelId:'flash',_meta:{maxInputTokens:1000000}},
    {modelId:'flash-paid',_meta:{maxInputTokens:1000000,defaultContextWindow:300000,contextWindowOptions:[{value:'300000'},{value:'600000'},{value:'1000000'}]}},
    {modelId:'hy',_meta:{maxInputTokens:960000,defaultContextWindow:300000,contextWindowOptions:[{value:'300000'},{value:'600000'},{value:'960000'},{value:'1000000'}]}}
  ]);
  assert.deepEqual(result.flash.contextOptions,[]);
  assert.deepEqual(result['flash-paid'].contextOptions,[300000,600000,1000000]);
  assert.deepEqual(result.hy.contextOptions,[300000,600000,960000]);
  assert.equal(result.hy.defaultContext,300000);
  assert.throws(()=>validateCodeBuddy({codeBuddyContext:31999},result.flash));
});
