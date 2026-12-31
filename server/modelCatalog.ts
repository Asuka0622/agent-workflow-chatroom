import {workBuddyModels,workBuddyEnv,codeBuddyCatalog} from './workBuddy.js';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify, stripVTControlCharacters } from 'node:util';
import { CLI_MODEL_SOURCES, isLoopbackApi, isModelId, providerModelId } from '../shared/providerModels.js';
import type { ModelCatalogEntry, ProviderConfig } from '../shared/types.js';
import { buildAugmentedEnv, resolveCommandPath } from './cliRunner.js';
import { listCodexCliModels } from './codexModels.js';
import { configuredModelSource, cliModelSource, type ModelMemberSource } from './modelMembers.js';

const execFileAsync = promisify(execFile);
const catalogTimeout = 15_000;

export interface CatalogSelection {
  entries: ModelCatalogEntry[];
  allowManual: boolean;
  notice?: string;
  command?: string;
}

export function resolveModelSource(providers: ProviderConfig[], id: string): ModelMemberSource | undefined {
  if (id.startsWith('api:')) return configuredModelSource(providers, id.slice(4), 'api');
  if (id.startsWith('cli:')) return configuredModelSource(providers, id.slice(4), 'cli');
  const cliSource = CLI_MODEL_SOURCES.find((source) => source.id === id);
  return cliSource ? cliModelSource(providers, cliSource.id) : undefined;
}

function catalogEntry(model: string, name?: unknown, description?: unknown): ModelCatalogEntry {
  return {
    model,
    displayName: typeof name === 'string' && name.trim() ? name.trim() : model,
    description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
    isDefault: false,
  };
}

// Windows npm installs can resolve to a .cmd launcher. Only fixed catalog arguments go through the shell.
function catalogCommand(executable: string, args: string[]) {
  const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
  return {
    executable: shim ? `"${executable}" ${args.map((arg) => arg || '""').join(' ')}` : executable,
    args: shim ? [] : args,
    options: { shell: shim, windowsHide: true, env: buildAugmentedEnv() },
  };
}

async function readCommand(executable: string, args: string[]): Promise<string> {
  const command = catalogCommand(executable, args);
  const { stdout } = await execFileAsync(command.executable, command.args, {
    ...command.options, encoding: 'utf8', timeout: catalogTimeout, maxBuffer: 2 * 1024 * 1024,
  });
  return stdout;
}

export function parseCliModelTable(output: string, kind: 'antigravity' | 'ollama' | 'cursor' | 'opencode'): ModelCatalogEntry[] {
  const entries = new Map<string, ModelCatalogEntry>();
  for (const line of stripVTControlCharacters(output).split(/\r?\n/)) {
    const [model, label] = line.trim().split(kind === 'cursor' ? /\s+-\s+|\t+| {2,}/ : /\t+| {2,}/, 2);
    if (!isModelId(model) || /^(?:name|model|id|slug|auto)$/i.test(model)) continue;
    if (kind === 'opencode' ? !model.includes('/') : !label) continue;
    entries.set(model, catalogEntry(model, kind === 'ollama' ? model : label));
  }
  return [...entries.values()];
}

// Exact IDs from https://platform.claude.com/docs/en/models/overview.
// A published ID is not proof of account access. Never relabel a CLI alias.
const publishedClaudeModels = [
  ['claude-opus-5-6', 'Claude Opus 5.6'],
  ['claude-sonnet-5-6', 'Claude Sonnet 5.6'],
] as const;

export function claudeCatalog(entries: ModelCatalogEntry[]): ModelCatalogEntry[] {
  const listed = new Map(entries.map(entry => [entry.model, entry]));
  const additional = publishedClaudeModels
    .filter(([id]) => !listed.has(id))
    .map(([id, label]) => catalogEntry(id, label, '官方型号 · 当前 CLI 未列出，账号权限未验证'));
  return [...additional, ...listed.values()];
}

interface ClaudeInitResult {
  type?: string;
  response?: {
    request_id?: string;
    subtype?: string;
    response?: { models?: Array<{ value?: unknown; displayName?: unknown; description?: unknown }> };
  };
}

async function readClaudeCodeModels(executable: string): Promise<ModelCatalogEntry[]> {
  const status = JSON.parse(await readCommand(executable, ['auth', 'status', '--json'])) as { loggedIn?: boolean };
  if (status.loggedIn !== true) throw new Error('请先运行 claude auth login 登录 Claude Code。');

  // Same initialization used by Claude Code's Agent SDK. No user prompt or model turn is sent.
  const command = catalogCommand(executable, [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--tools', '',
  ]);
  const child = spawn(command.executable, command.args, { ...command.options, stdio: ['pipe', 'pipe', 'ignore'] });
  const reader = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const requestId = 'chatroom-model-catalog';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const output = await new Promise<ClaudeInitResult['response']>((resolve, reject) => {
      const fail = () => reject(new Error('Claude Code 未返回模型目录，请更新 CLI 或核对登录状态。'));
      child.once('error', fail);
      child.stdin.on('error', fail);
      child.once('close', fail);
      timer = setTimeout(fail, catalogTimeout);
      reader.on('line', (line) => {
        let event: ClaudeInitResult;
        try { event = JSON.parse(line) as ClaudeInitResult; } catch { return; }
        if (event?.type === 'control_response' && event.response?.request_id === requestId) resolve(event.response);
      });
      child.stdin.write(JSON.stringify({
        type: 'control_request', request_id: requestId, request: { subtype: 'initialize', hooks: {} },
      }) + '\n');
    });
    if (output?.subtype !== 'success' || !Array.isArray(output.response?.models)) {
      throw new Error('Claude Code 当前版本未提供可读模型目录。');
    }
    return output.response.models.flatMap((row) => {
      if (!isModelId(row?.value) || row.value === 'default') return [];
      const name = typeof row.displayName === 'string' ? row.displayName.trim() : '';
      return catalogEntry(row.value, name && !/^Claude\b/i.test(name) ? `Claude ${name}` : name, row.description);
    });
  } finally {
    clearTimeout(timer);
    reader.close();
    child.stdin.end();
    child.kill();
  }
}

function modelListUrl(base: string, fallback: string, version?: string): URL {
  const url = new URL(base.trim() || fallback);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请填写有效的 API Base URL。');
  }
  url.hash = '';
  url.search = '';
  let subpath = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages|models)$/, '');
  if (version && !/\/v\d+(?:beta\d*)?$/.test(subpath)) subpath += `/${version}`;
  url.pathname = `${subpath}/models`;
  return url;
}

export function canUseApiCatalog(provider: ProviderConfig): boolean {
  return Boolean(provider.apiKey?.trim()) ||
    (provider.connectionType === 'openai_api' && isLoopbackApi(provider.apiBaseUrl));
}

type ApiModelRow = {
  id?: unknown; name?: unknown; display_name?: unknown; displayName?: unknown; description?: unknown;
  supportedGenerationMethods?: unknown;
  output_modalities?: unknown;
  architecture?: { output_modalities?: unknown };
  capabilities?: { completion_chat?: unknown };
};
type ApiModelPage = {
  data?: ApiModelRow[]; models?: ApiModelRow[]; has_more?: boolean; last_id?: unknown; nextPageToken?: unknown;
};

export async function readApiModels(provider: ProviderConfig): Promise<ModelCatalogEntry[]> {
  const base = provider.apiBaseUrl || '';
  const key = provider.apiKey?.trim() || '';
  if (!canUseApiCatalog(provider)) throw new Error('请先在模型池保存此连接的 API Key。');
  const anthropic = provider.connectionType === 'anthropic_api';
  const gemini = provider.connectionType === 'gemini_api';
  const url = anthropic
    ? modelListUrl(base, 'https://api.anthropic.com', 'v1')
    : gemini
      ? modelListUrl(base, 'https://generativelanguage.googleapis.com', 'v1beta')
      : modelListUrl(base, 'https://api.openai.com/v1');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (anthropic) {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
    url.searchParams.set('limit', '100');
  } else if (gemini) {
    headers['x-goog-api-key'] = key;
    url.searchParams.set('pageSize', '100');
  } else if (key) {
    headers.Authorization = `Bearer ${key}`;
  }

  const models = new Map<string, ModelCatalogEntry>();
  const seenCursors = new Set<string>();
  const signal = AbortSignal.timeout(catalogTimeout);
  for (;;) {
    const response = await fetch(url, { headers, signal, redirect: 'error' });
    if (!response.ok) throw new Error(`模型目录请求返回 HTTP ${response.status}。`);
    const result = await response.json() as ApiModelPage;
    const rows = gemini ? result?.models : result?.data;
    if (!Array.isArray(rows)) throw new Error('此接口没有返回可读取的模型目录。');
    for (const row of rows) {
      if (gemini && Array.isArray(row?.supportedGenerationMethods) &&
          !row.supportedGenerationMethods.includes('generateContent')) continue;
      const model = gemini && typeof row?.name === 'string' ? row.name.replace(/^models\//, '') : row?.id;
      if (!isModelId(model)) continue;
      const modalities = row.output_modalities || row.architecture?.output_modalities;
      if ((Array.isArray(modalities) && !modalities.includes('text')) || row.capabilities?.completion_chat === false ||
          /^(?:text-embedding-|whisper-|tts-|gpt-image-|dall-e-|sora-|omni-moderation)/i.test(model)) continue;
      models.set(model, catalogEntry(model, row.display_name || row.displayName || (!gemini && row.name), row.description));
    }
    const parameter = gemini ? 'pageToken' : 'after_id';
    const cursor = gemini ? result.nextPageToken : anthropic && result.has_more ? result.last_id : undefined;
    if (typeof cursor !== 'string' || !cursor) break;
    if (seenCursors.has(cursor)) throw new Error('模型目录返回重复分页游标。');
    seenCursors.add(cursor);
    url.searchParams.set(parameter, cursor);
  }
  return [...models.values()];
}

export async function readModelCatalog(source: ModelMemberSource): Promise<CatalogSelection> {
  const configuredModel = providerModelId(source.base);
  const configured = configuredModel ? [catalogEntry(configuredModel, source.base.catalogLabel)] : [];
  if (source.kind === 'api') {
    if (!canUseApiCatalog(source.base)) throw new Error('请先在模型池保存此连接的 API Key。');
    if (source.base.connectionType === 'azure_openai') {
      return { entries: configured, allowManual: true, notice: 'Azure OpenAI 使用部署名称。请填入 Azure 中配置的 Deployment Name。' };
    }
    try {
      return { entries: await readApiModels(source.base), allowManual: true };
    } catch (err) {
      return {
        entries: configured, allowManual: true,
        notice: `暂时无法读取该连接的模型目录。可检查连接，或填入服务商给出的模型 ID。${
          err instanceof Error && /^模型目录请求返回 HTTP \d{3}。$/.test(err.message) ? err.message : ''
        }`,
      };
    }
  }
  if (source.id === 'codex') {
    return { entries: await listCodexCliModels(source.base.command), allowManual: false };
  }
  let executable = await resolveCommandPath(source.base.command);
  let command: string | undefined;
  if (!executable && source.id === 'cursor' && source.base.command === 'cursor-agent') {
    executable = await resolveCommandPath('agent');
    if (executable) command = 'agent';
  }
  if (!executable) throw new Error(`未找到 ${source.label}。安装并登录后再刷新。${
    source.base.installCmd && !source.base.installCmd.startsWith('#') ? ` 安装命令 ${source.base.installCmd}` : ''
  }`);
  if(source.id==='workbuddy'){
    const account=await codeBuddyCatalog(executable);
    const entriesFor=(ids:string[])=>ids.map(id=>catalogEntry(id,'CodeBuddy · '+id));
    if(account.ids.length)return {entries:entriesFor(account.ids),allowManual:false,notice:'来自 CodeBuddy 当前登录会话，和 WorkBuddy 桌面版可能不同。'};
    const {stdout}=await execFileAsync(process.execPath,[executable,'--help'],{encoding:'utf8',timeout:catalogTimeout,windowsHide:true,cwd:os.tmpdir(),env:workBuddyEnv()});
    const ids=workBuddyModels(stdout);
    const entries=entriesFor(ids).map(e=>({...e,description:/^(default|fast|balanced|primary|deep)-model$/.test(e.model)?'自动选择策略':''}));
    return {entries,allowManual:true,notice:(account.login?'请先登录，再刷新模型。':'暂时无法读取账号目录。')+'以下为 CodeBuddy CLI 内置候选项，未验证权限。'};
  }
  if (['gemini-cli', 'copilot', 'qwen-code'].includes(source.id)) {
    return { entries: configured, allowManual: true, notice: `${source.base.docsHint}确认后在下方填写模型 ID。` };
  }
  if (source.id.startsWith('cli:')) {
    return { entries: configured, allowManual: true, notice: '填写此 CLI 支持的模型 ID。调用时会使用此连接配置中的模型参数。' };
  }
  try {
    const kind = source.id === 'ollama' || source.id === 'opencode' || source.id === 'cursor' ? source.id : 'antigravity';
    const entries = source.id === 'claude' ? await readClaudeCodeModels(executable)
      : parseCliModelTable(await readCommand(executable, [kind === 'ollama' ? 'list' : 'models']), kind);
    if (source.id === 'claude') {
      return { entries: claudeCatalog(entries), allowManual: true, command };
    }
    if (entries.length) return { entries, allowManual: false, command };
    return {
      entries: [], allowManual: source.id !== 'ollama', command,
      notice: source.id === 'ollama' ? 'Ollama 还没有已安装的模型。安装模型后点击刷新。' : 'CLI 未返回可选模型，请检查登录状态。',
    };
  } catch {
    return {
      entries: source.id === 'claude' ? claudeCatalog(configured) : configured, allowManual: true, command,
      notice: `无法读取 ${source.label} 的目录，请检查 CLI 登录或服务状态。也可填写已经确认可用的模型 ID。`,
    };
  }
}
