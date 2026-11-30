import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { DEFAULT_PROVIDERS } from '../shared/defaultProviders.js';
import { isCodexCliProvider, isCodexSetupProvider, providerModelId } from '../shared/providerModels.js';
import type { CodexCliModel, ProviderConfig } from '../shared/types.js';
import { buildAugmentedEnv, resolveCommandPath } from './cliRunner.js';

const CODEX_PROVIDER = DEFAULT_PROVIDERS.find((provider) => provider.id === 'codex')!;
const modelIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const pendingCatalogs = new Map<string, Promise<CodexCliModel[]>>();

export function codexCliCommand(providers: ProviderConfig[]): string {
  const codex = providers.filter(isCodexCliProvider);
  return (codex.find((provider) => provider.id === CODEX_PROVIDER.id) ?? codex[0] ?? CODEX_PROVIDER).command;
}

export function isCodexModelId(value: unknown): value is string {
  return typeof value === 'string' && modelIdPattern.test(value);
}

export function listCodexCliModels(command: string): Promise<CodexCliModel[]> {
  const pending = pendingCatalogs.get(command);
  if (pending) return pending;
  const lookup = readCodexCliModels(command).finally(() => pendingCatalogs.delete(command));
  pendingCatalogs.set(command, lookup);
  return lookup;
}

async function readCodexCliModels(command: string): Promise<CodexCliModel[]> {
  const executable = await resolveCommandPath(command);
  if (!executable) throw new Error('未找到 Codex CLI。请先在模型池安装 Codex，再运行 codex login。');

  // Windows npm installations use a command shim. The only shell arguments are fixed here.
  const windowsShim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
  const child = spawn(
    windowsShim ? `"${executable}" app-server --listen stdio://` : executable,
    windowsShim ? [] : ['app-server', '--listen', 'stdio://'],
    { shell: windowsShim, windowsHide: true, env: buildAugmentedEnv(), stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const lines = reader[Symbol.asyncIterator]();
  let requestId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    const fail = () => reject(new Error('Codex CLI 无法读取模型目录。请确认已登录，并更新到支持 app-server 的版本。'));
    child.once('error', fail);
    child.stdin.on('error', fail);
    timer = setTimeout(() => reject(new Error('读取 Codex 模型目录超时，请检查 CLI 登录和网络后重试。')), 20_000);
  });

  const send = (message: object) => child.stdin.write(JSON.stringify(message) + '\n');
  const call = async <T>(method: string, params: object): Promise<T> => {
    const id = ++requestId;
    send({ method, params, id });
    for (;;) {
      const line = await lines.next();
      if (line.done) throw new Error('Codex CLI 提前退出。请检查 codex login status 或更新 CLI 后重试。');
      let message: { id?: number; result?: T; error?: unknown };
      try {
        message = JSON.parse(line.value);
      } catch {
        continue;
      }
      if (message?.id !== id) continue;
      if (message.error || message.result === undefined) {
        throw new Error(`Codex CLI 的 ${method} 请求失败。请检查 CLI 登录状态或更新 CLI 后重试。`);
      }
      return message.result;
    }
  };

  const readCatalog = async () => {
    await call('initialize', {
      clientInfo: { name: 'agent_workflow_chatroom', title: 'Agent Workflow Chatroom', version: '1.0.0' },
    });
    send({ method: 'initialized' });
    const account = await call<{ account: unknown; requiresOpenaiAuth: boolean }>('account/read', { refreshToken: false });
    if (account.requiresOpenaiAuth && !account.account) {
      throw new Error('Codex CLI 尚未登录。请运行 codex login，完成后重新读取模型。');
    }

    const models = new Map<string, CodexCliModel>();
    const seenCursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await call<{ data: Array<Partial<CodexCliModel> & { hidden?: boolean }>; nextCursor?: string }>(
        'model/list', { cursor, includeHidden: false, limit: 100 },
      );
      if (!Array.isArray(page.data)) throw new Error('Codex CLI 返回了无法识别的模型目录。');
      for (const model of page.data) {
        if (!model || model.hidden || !isCodexModelId(model.model) || models.has(model.model)) continue;
        models.set(model.model, {
          model: model.model,
          displayName: typeof model.displayName === 'string' ? model.displayName.trim() || model.model : model.model,
          description: typeof model.description === 'string' ? model.description : '',
          isDefault: model.isDefault === true,
        });
      }
      cursor = page.nextCursor || undefined;
      if (cursor && seenCursors.has(cursor)) throw new Error('Codex CLI 返回了重复的模型目录分页游标。');
      if (cursor) seenCursors.add(cursor);
    } while (cursor);
    return [...models.values()];
  };

  try {
    return await Promise.race([readCatalog(), stopped]);
  } finally {
    clearTimeout(timer);
    reader.close();
    child.stdin.end();
    child.kill();
  }
}

export function joinedCodexModels(providers: ProviderConfig[]): Set<string> {
  return new Set(
    providers.filter((provider) => isCodexCliProvider(provider) && !provider.offline)
      .flatMap((provider) => providerModelId(provider) || []),
  );
}

export function addCodexModelMembers(
  providers: ProviderConfig[],
  models: CodexCliModel[],
  selected: string[],
  command: string,
): { providers: ProviderConfig[]; memberIds: string[] } {
  const byModel = new Map(models.map((model) => [model.model, model]));
  const choices = [...new Set(selected)];
  if (choices.length === 0 || choices.some((id) => !byModel.has(id))) {
    throw new Error('所选模型不在当前 Codex 模型目录中，请刷新列表后重试。');
  }

  const next = providers.map((provider) =>
    isCodexSetupProvider(provider)
      ? { ...provider, offline: true }
      : provider,
  );
  const usedIds = new Set(next.map((provider) => provider.id));
  const memberIds: string[] = [];
  for (const modelId of choices) {
    const existing = next.findIndex((provider) => isCodexCliProvider(provider) && providerModelId(provider) === modelId);
    if (existing !== -1) {
      if (next[existing].offline) next[existing] = { ...next[existing], offline: false };
      memberIds.push(next[existing].id);
      continue;
    }

    const model = byModel.get(modelId)!;
    const label = models.some((entry) => entry.model !== modelId && entry.displayName === model.displayName)
      ? modelId : model.displayName;
    const stem = `codex-model-${modelId.replace(/[^a-zA-Z0-9._-]/g, '-')}`;
    let id = stem;
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${stem}-${suffix}`;
    usedIds.add(id);
    next.push({
      ...CODEX_PROVIDER,
      id,
      name: label,
      shortName: label,
      catalogLabel: label,
      connectionType: 'cli',
      command,
      args: [...CODEX_PROVIDER.args],
      model: modelId,
    });
    memberIds.push(id);
  }
  return { providers: next, memberIds };
}
