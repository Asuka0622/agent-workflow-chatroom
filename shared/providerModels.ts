import type { ModelPickerSource, ProviderConfig } from './types.js';

export const CLI_MODEL_SOURCES = [
  { id: 'codex', label: 'Codex', command: 'codex' },
  { id: 'workbuddy', label: 'CodeBuddy CLI', command: 'workbuddy-bundled' },
  { id: 'claude', label: 'Claude Code', command: 'claude' },
  { id: 'antigravity', label: 'Antigravity', command: 'agy' },
  { id: 'gemini-cli', label: 'Gemini CLI', command: 'gemini' },
  { id: 'ollama', label: 'Ollama', command: 'ollama' },
  { id: 'cursor', label: 'Cursor CLI', command: 'cursor-agent' },
  { id: 'copilot', label: 'GitHub Copilot CLI', command: 'copilot' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode' },
  { id: 'qwen-code', label: 'Qwen Code', command: 'qwen' },
] as const;

export type CliModelSourceId = (typeof CLI_MODEL_SOURCES)[number]['id'];

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,127}(?:\[1m\])?$/i.test(value);
}

export function matchesCliModelSource(source: (typeof CLI_MODEL_SOURCES)[number], command: string): boolean {
  const name = cliCommandName(command);
  return name === source.command || (source.id === 'cursor' && name === 'agent');
}

export function configuredModelPickerSources(providers: ProviderConfig[]): ModelPickerSource[] {
  return providers
    .filter((provider) => !provider.catalogSourceId || !providers.some((base) => base.id === provider.catalogSourceId))
    .flatMap((provider) => {
      const label = provider.relayName || provider.name || provider.shortName;
      if (provider.connectionType && provider.connectionType !== 'cli') return [{ id: `api:${provider.id}`, label }];
      if (provider.command && provider.modelFlag && !CLI_MODEL_SOURCES.some((source) => matchesCliModelSource(source, provider.command))) {
        return [{ id: `cli:${provider.id}`, label }];
      }
      return [];
    });
}

/** Compare the configured destination, not just the host: paths can select different proxy tenants. */
export function sameCredentialRoute(a: Pick<ProviderConfig, 'connectionType' | 'apiBaseUrl'>, b: Pick<ProviderConfig, 'connectionType' | 'apiBaseUrl'>): boolean {
  const endpoint = (url?: string) => (url || '').trim().replace(/\/+$/, '');
  return (a.connectionType || 'cli') === (b.connectionType || 'cli') && endpoint(a.apiBaseUrl) === endpoint(b.apiBaseUrl);
}

export function isLoopbackApi(baseUrl?: string): boolean {
  try {
    const url = new URL(baseUrl || '');
    return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

export function cliCommandName(command: string): string {
  return command.trim().replace(/^"|"$/g, '').split(/[\\/]/).pop()!
    .toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

export function cliModelFlag(command: string): string | undefined {
  switch (cliCommandName(command)) {
    case 'codex': return '-m';
    case 'claude':
    case 'agy':
    case 'gemini': return '--model';
    default: return undefined;
  }
}

export function cliModelFlags(command: string, flag?: string): string[] {
  const defaultFlag = cliModelFlag(command);
  return [...new Set([flag, defaultFlag, ...(defaultFlag ? ['-m', '--model'] : [])])]
    .filter((candidate): candidate is string => Boolean(candidate));
}

export function modelFromCliArgs(command: string, args: string[], flag?: string): string | undefined {
  if (cliCommandName(command) === 'ollama' && args[0] === 'run') return args[1]?.trim() || undefined;
  const flags = cliModelFlags(command, flag || '--model');
  for (let index = args.length - 1; index >= 0; index--) {
    const [option, inline] = args[index].split('=', 2);
    if (!flags.includes(option)) continue;
    const value = (inline ?? args[index + 1])?.trim();
    if (value && !value.startsWith('-')) return value;
  }
  return undefined;
}

export function providerModelId(provider: ProviderConfig): string | undefined {
  return provider.model?.trim() ||
    ((!provider.connectionType || provider.connectionType === 'cli')
      ? modelFromCliArgs(provider.command, provider.args || [], provider.modelFlag)
      : undefined);
}

export function isCodexCliProvider(provider: ProviderConfig): boolean {
  return (!provider.connectionType || provider.connectionType === 'cli') &&
    (provider.id === 'codex' || cliCommandName(provider.command) === 'codex');
}

export function isCodexSetupProvider(provider: ProviderConfig): boolean {
  return isCodexCliProvider(provider) && !providerModelId(provider);
}

export function isCodexSetupName(name?: string): boolean {
  return /^(?:OpenAI\s+)?Codex(?:\s+CLI)?$/i.test(name?.trim() || '');
}

export function providerMemberName(provider: ProviderConfig): string {
  const nickname = provider.displayNameOverride?.trim();
  if (nickname) return nickname;
  const model = providerModelId(provider);
  if (!model) return provider.shortName;
  const label = provider.catalogLabel ||
    (isCodexCliProvider(provider) && provider.id.startsWith('codex-model-') ? provider.shortName : model);
  const relay = provider.relayName?.trim();
  return relay && !label.endsWith(`(${relay})`) && !label.endsWith(`（${relay}）`)
    ? `${label} (${relay})`
    : label;
}

/** Only infer a CLI argument from a concrete ID or an official CLI model alias. */
export function declaredCliModel(command: string, modelName: string): string | undefined {
  const name = modelName.trim();
  if (!/^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(name)) return undefined;
  switch (cliCommandName(command)) {
    case 'claude': return /^(?:claude-.+|opus|sonnet|haiku)$/i.test(name) ? name.toLowerCase() : undefined;
    case 'agy':
    case 'gemini': return /^gemini-.+/i.test(name) ? name.toLowerCase() : undefined;
    case 'codex': return /^(?:gpt-.+|o\d+(?:-.+)?)$/i.test(name) ? name.toLowerCase() : undefined;
    default: return undefined;
  }
}
