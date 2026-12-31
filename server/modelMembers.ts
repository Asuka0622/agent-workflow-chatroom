import { DEFAULT_PROVIDERS } from '../shared/defaultProviders.js';
import { CLI_MODEL_SOURCES, isCodexCliProvider, matchesCliModelSource, providerModelId, type CliModelSourceId } from '../shared/providerModels.js';
import type { ModelCatalogEntry, ProviderConfig } from '../shared/types.js';

export interface ModelMemberSource {
  id: string;
  label: string;
  kind: 'cli' | 'api';
  base: ProviderConfig;
  matches: (provider: ProviderConfig) => boolean;
}

const additionalCliSettings: Partial<Record<CliModelSourceId,
  Pick<ProviderConfig, 'args' | 'inputMode' | 'installCmd' | 'loginCmd' | 'docsHint'>>> = {
  workbuddy: {
    args: ['--print'], inputMode:'stdin',installCmd:'',loginCmd:'npm.cmd run workbuddy:login',
    docsHint:'CodeBuddy CLI 独立登录，仅收发文本。'
  },
  'gemini-cli': {
    args: ['-p', '-'], inputMode: 'stdin', installCmd: 'npm install -g @google/gemini-cli',
    loginCmd: 'gemini', docsHint: '用 Gemini CLI 的 /model 查看可用模型。',
  },
  cursor: {
    args: ['--print', '--output-format', 'text'], inputMode: 'arg',
    installCmd: process.platform === 'win32' ? "irm 'https://cursor.com/install?win32=true' | iex" : 'curl https://cursor.com/install -fsS | bash',
    loginCmd: 'agent login', docsHint: '用 agent models 查看 Cursor 账号可用模型。',
  },
  copilot: {
    args: ['--silent'], inputMode: 'stdin', installCmd: 'npm install -g @github/copilot',
    loginCmd: 'copilot login', docsHint: '用 Copilot CLI 的 /model 查看账号可用的模型 ID。',
  },
  opencode: {
    args: ['run'], inputMode: 'arg', installCmd: 'npm install -g @opencode/cli',
    loginCmd: 'opencode auth login', docsHint: '用 opencode models 查看已连接服务的模型。',
  },
  'qwen-code': {
    args: ['--output-format', 'text'], inputMode: 'stdin', installCmd: 'npm install -g @qwen-code/qwen-code',
    loginCmd: 'qwen', docsHint: '用 Qwen Code 的 /model 查看可用模型及模型 ID。',
  },
};

export function cliModelSource(providers: ProviderConfig[], id: CliModelSourceId): ModelMemberSource {
  const source = CLI_MODEL_SOURCES.find((item) => item.id === id)!;
  const defaultProvider = DEFAULT_PROVIDERS.find((provider) => provider.command === source.command);
  const seed: ProviderConfig = defaultProvider || {
    ...additionalCliSettings[id]!,
    id,
    name: source.label,
    shortName: source.label,
    command: source.command,
    modelFlag: '--model',
    accentColor: '#475569',
    subscriptionHint: source.label,
    timeoutSec: 300,
  };
  const matches = (provider: ProviderConfig) => id === 'codex'
    ? isCodexCliProvider(provider)
    : (!provider.connectionType || provider.connectionType === 'cli') && matchesCliModelSource(source, provider.command);
  const existing = providers.find((provider) => matches(provider) && provider.id === seed.id) ||
    providers.find((provider) => matches(provider));
  return { id, label: source.label, kind: 'cli', base: { ...seed, command: existing?.command || seed.command }, matches };
}

export function configuredModelSource(providers: ProviderConfig[], id: string, kind: 'api' | 'cli'): ModelMemberSource | undefined {
  const base = providers.find((provider) => provider.id === id);
  if (!base) return;
  const api = base.connectionType && base.connectionType !== 'cli';
  if (kind === 'api' ? !api : api || !base.command || !base.modelFlag) return;
  const rootId = base.catalogSourceId || base.id;
  return {
    id: `${kind}:${rootId}`,
    label: base.relayName || base.name || base.shortName,
    kind,
    base,
    matches: (provider) =>
      (provider.connectionType || 'cli') === (base.connectionType || 'cli') &&
      (provider.id === rootId || provider.catalogSourceId === rootId) &&
      (kind === 'api' ? provider.apiBaseUrl === base.apiBaseUrl && provider.apiKey === base.apiKey
        : provider.command === base.command),
  };
}

export function joinedModelIds(providers: ProviderConfig[], source: ModelMemberSource): Set<string> {
  return new Set(providers.filter((provider) => !provider.offline && source.matches(provider))
    .flatMap((provider) => providerModelId(provider) || []));
}

export function addModelMembers(
  providers: ProviderConfig[],
  source: ModelMemberSource,
  entries: ModelCatalogEntry[],
  selected: string[],
  allowManual = false,
): { providers: ProviderConfig[]; memberIds: string[] } {
  const choices = [...new Set(selected)];
  const byModel = new Map(entries.map((entry) => [entry.model, entry]));
  if (!choices.length || (!allowManual && choices.some((id) => !byModel.has(id)))) {
    throw new Error(`所选模型不在当前 ${source.label} 模型目录中，请刷新列表后重试。`);
  }
  const next = providers.map((provider) => source.kind === 'cli' && source.matches(provider) && !providerModelId(provider)
    ? { ...provider, offline: true }
    : provider);
  const usedIds = new Set(next.map((provider) => provider.id));
  const memberIds: string[] = [];
  for (const model of choices) {
    const existing = next.findIndex((provider) => source.matches(provider) && providerModelId(provider) === model);
    if (existing !== -1) {
      if (next[existing].offline) next[existing] = { ...next[existing], offline: false };
      memberIds.push(next[existing].id);
      continue;
    }
    const label = byModel.get(model)?.displayName || model;
    const name = entries.some((entry) => entry.model !== model && entry.displayName === label) ? model : label;
    const stem = `${source.id.replace(/[^a-zA-Z0-9._-]/g, '-')}-model-${model.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
    let id = stem;
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${stem}-${suffix}`;
    usedIds.add(id);
    next.push({
      ...source.base,
      id,
      model,
      name,
      shortName: name,
      catalogLabel: name,
      catalogSourceId: source.id.includes(':') ? source.id.slice(4) : undefined,
      displayNameOverride: undefined,
      relayName: source.kind === 'api' || source.id === 'antigravity'
        ? source.base.relayName || source.label : source.base.relayName,
      offline: false,
      connectionType: source.kind === 'cli' ? 'cli' : source.base.connectionType,
      args: [...(source.base.args || [])],
    });
    memberIds.push(id);
  }
  return { providers: next, memberIds };
}
