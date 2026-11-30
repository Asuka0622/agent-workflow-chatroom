import type { ProviderConfig } from './types.js';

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
      ? modelFromCliArgs(provider.command, provider.args, provider.modelFlag)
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
  return /^(?:(?:OpenAI\s+)?Codex(?:\s+CLI)?|ChatGPT|OpenAI)$/i.test(name?.trim() || '');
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
