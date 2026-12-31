import { defaultWorkspaceDir } from './defaultWorkspace.js';
import {workBuddyEntry,workBuddyArgs,workBuddyEnv,codeBuddyLimits} from './workBuddy.js';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ClaudeLiveParser, CodexLiveParser, LineSplitter, type LiveUpdate } from './liveEvents.js';
import type { AgentTrigger, MemberQuotaConfig, ProviderConfig, ProviderHealth, TokenUsage } from '../shared/types.js';
import { CLI_MODEL_SOURCES, isLoopbackApi, cliModelFlag, cliModelFlags, declaredCliModel } from '../shared/providerModels.js';
import { dataDirPath, loadWorkbench, syncSubscriptionQuota } from './store.js';
import { codexMcpOverrides, enabledMcpSpecs, writeClaudeMcpConfig, type McpServerSpec } from './mcpAttach.js';
import { codexComputerUseOff } from './codexComputerUse.js';
import { sharedBrowserSpec } from './sharedBrowser.js';
import { desktopPilotSpec } from './desktopPilot.js';

const execFileAsync = promisify(execFile);
const IS_WIN = process.platform === 'win32';

function getExtraCliBinDirs(): string[] {
  const home = os.homedir();
  if (IS_WIN) {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [
      path.join(localAppData, 'agy', 'bin'),
      path.join(home, '.local', 'bin'),
      path.join(appData, 'npm'),
      path.join(localAppData, 'pnpm'),
      path.join(home, 'scoop', 'shims'),
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
      path.join(localAppData, 'Programs', 'Ollama'),
      path.join(home, '.opencode', 'bin'),
      path.join(home, '.bun', 'bin'),
    ].filter((d) => fs.existsSync(d));
  }
  return [
    path.join(home, '.local', 'bin'),
    '/usr/local/bin',
    '/opt/homebrew/bin',
  ].filter((d) => fs.existsSync(d));
}

export function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const sep = IS_WIN ? ';' : ':';
  const curPath = process.env.PATH || process.env.Path || '';
  const curParts = new Set(curPath.split(sep).map((s) => s.toLowerCase()));
  const extras = getExtraCliBinDirs().filter((d) => !curParts.has(d.toLowerCase()));
  const nextPath = extras.length > 0 ? `${extras.join(sep)}${sep}${curPath}` : curPath;
  return {
    ...process.env,
    PATH: nextPath,
    ...(IS_WIN ? { Path: nextPath } : {}),
    PYTHONUTF8: '1',
    FORCE_COLOR: '0',
  };
}

export interface RunCliOptions {
  probe?: boolean;
  cwd: string;
  signal?: AbortSignal;
  onLog?: (chunk: string) => void;
  /** Let the CLI edit files without asking. Only passed when cwd is an isolated worktree. */
  allowEdits?: boolean;
  /** Attach the MCP servers enabled on the plugin page (Claude / Codex). Default true. */
  mcp?: boolean;
  /** Live progress (Claude / Codex): reply text as it is written, and each tool step */
  onLive?: (update: LiveUpdate) => void;
}

/** MCP servers handed to one CLI run: the specs, and for Claude the config file already written. */
export interface CliMcp {
  specs: McpServerSpec[];
  claudeConfigPath?: string;
}

/** Quote an argument for the Windows shell when it holds spaces (spawn with shell:true joins args). */
function shellArg(arg: string, platform: NodeJS.Platform): string {
  return platform === 'win32' && /\s/.test(arg) && !arg.startsWith('"') ? `"${arg}"` : arg;
}

export interface RunCliResult {
  output: string;
  exitCode: number;
  commandPreview: string;
  usage?: TokenUsage;
}

function isCliFile(file:string):boolean {
  const info=fs.statSync(file,{throwIfNoEntry:false});
  if(!info?.isFile())return false;
  if(!IS_WIN) {
    try { fs.accessSync(file,fs.constants.X_OK); return true; } catch { return false; }
  }
  // The VS Code launcher may offer to install Copilot. It isn't the CLI.
  if (/[/\\]copilot-shim[/\\]copilot\.(exe|cmd|bat)$/i.test(file))return false;
  if (/\.cmd$/i.test(file) && info.size<16384) {
    const target=fs.readFileSync(file,'utf8').match(/"%dp0%[\\/](node_modules[\\/][^"\r\n%]+)"/i)?.[1];
    if(target && !fs.statSync(path.resolve(path.dirname(file),target),{throwIfNoEntry:false})?.isFile())return false;
  }
  return true;
}

export function desktopCliHints():Record<string,string> {
  if(!IS_WIN)return {};
  const local=process.env.LOCALAPPDATA || path.join(os.homedir(),'AppData','Local');
  const hints:Record<string,string>={};
  if(fs.existsSync(path.join(local,'Programs','antigravity','Antigravity.exe'))) hints.antigravity='desktop';
  if((process.env.PATH||'').split(';').some(dir=>{
    const bin=dir.trim().replace(/^"|"$/g,'');
    return path.isAbsolute(bin) && path.basename(bin).toLowerCase()==='copilot-shim' && fs.existsSync(path.join(bin,'copilot.exe'));
  })) hints.copilot='launcher';
  return hints;
}

export async function resolveCommandPath(cmd: string): Promise<string | undefined> {
  const clean = (cmd || '').trim().replace(/^"([^"]+)"$/, '$1');
  if (!clean) return undefined;
  if(clean==='workbuddy-bundled')return workBuddyEntry();
  if (path.isAbsolute(clean)) return isCliFile(clean) ? clean : undefined;
  if (IS_WIN && path.basename(clean) === clean) {
    const suffixes=path.extname(clean)?['']:(process.env.PATHEXT||'.COM;.EXE;.BAT;.CMD').split(';').filter(e=>/^\.(exe|bat|cmd|com)$/i.test(e));
    let denied:unknown;
    for(const entry of (buildAugmentedEnv().PATH||'').split(';')){
      const dir=entry.trim().replace(/^"|"$/g,'');
      if(!path.isAbsolute(dir))continue;
      for(const suffix of suffixes){
        const file=path.join(dir,clean+suffix);
        try { if(isCliFile(file))return file; } catch(e){ denied=e; }
      }
    }
    if(denied)throw denied;
    return undefined;
  }
  try {
    const locator = IS_WIN ? 'where' : 'which';
    const { stdout } = await execFileAsync(locator, [clean], {
      timeout: 5000,
      windowsHide: true,
      env: buildAugmentedEnv(),
    });
    const first = stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first;
  } catch {
    return undefined;
  }
}

/** Only look up known picker commands. Discovery must not execute unconfigured tools. */
export async function discoverLocalClis(): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  await Promise.all(CLI_MODEL_SOURCES.map(async (source) => {
    const resolved = await resolveCommandPath(source.command).catch(() => undefined)
      ?? (source.id === 'cursor' ? await resolveCommandPath('agent').catch(() => undefined) : undefined);
    if (resolved) found[source.id] = resolved;
  }));
  return found;
}

export interface AutoCliDetectionResult {
  found: boolean;
  trigger?: AgentTrigger;
  resolvedPath?: string;
  message: string;
  suggestion?: {
    command: string;
    args: string[];
    installCmd: string;
    loginCmd: string;
    note?: string;
  };
}

export async function autoDetectCliTriggerForModel(
  modelName: string,
): Promise<AutoCliDetectionResult> {
  const key = modelName.trim().toLowerCase();
  const modelArgs = (command: string, base: string[]) => {
    const model = declaredCliModel(command, modelName);
    return model ? [...base, cliModelFlag(command)!, model] : base;
  };
  const needModel = (command: string): AutoCliDetectionResult => ({
    found: false,
    message: `请提供 ${command} 可用的具体模型 ID，已保留外部待命接入。`,
  });

  // 1. Claude family -> official Claude Code CLI
  if (key.includes('claude') || key.includes('opus') || key.includes('sonnet') || key.includes('haiku')) {
    if (!declaredCliModel('claude', modelName) && !/^(?:claude(?: code| cli)?|anthropic)$/.test(key)) {
      return needModel('Claude');
    }
    const args = modelArgs('claude', ['-p', '--output-format', 'text']);
    const resolved = await resolveCommandPath('claude');
    if (resolved) {
      return {
        found: true,
        trigger: { type: 'cli', command: 'claude', args, inputMode: 'stdin' },
        resolvedPath: resolved,
        message: `已自动检测到本机 Claude CLI（${resolved}），已设为自动拉起`,
      };
    }
    return {
      found: false,
      message: '未检测到本机 claude CLI，暂用按需唤醒',
      suggestion: {
        command: 'claude',
        args,
        installCmd: 'npm install -g @anthropic-ai/claude-code',
        loginCmd: 'claude auth login',
      },
    };
  }

  // 2. Gemini / Antigravity family -> official Antigravity CLI (agy) first, fallback to legacy gemini CLI
  if (key.includes('gemini') || key.includes('antigravity') || key.includes('agy')) {
    if (!declaredCliModel('agy', modelName) && !/^(?:gemini(?: cli)?|antigravity(?: cli)?|agy)$/.test(key)) {
      return needModel('Gemini');
    }
    const agyArgs = modelArgs('agy', ['-p', '--output-format', 'text']);
    const agyResolved = await resolveCommandPath('agy');
    if (agyResolved) {
      return {
        found: true,
        trigger: { type: 'cli', command: 'agy', args: agyArgs, inputMode: 'stdin' },
        resolvedPath: agyResolved,
        message: `已自动检测到本机 Antigravity CLI（${agyResolved}），已设为自动拉起`,
      };
    }
    const legacyResolved = await resolveCommandPath('gemini');
    if (legacyResolved) {
      return {
        found: true,
        trigger: { type: 'cli', command: 'gemini', args: modelArgs('gemini', ['-p', '-']), inputMode: 'stdin' },
        resolvedPath: legacyResolved,
        message: `已检测到旧版 gemini CLI（${legacyResolved}）；若个人账号登录受限建议改装 Antigravity CLI (agy)`,
      };
    }
    return {
      found: false,
      message: '未检测到本机 agy (Antigravity CLI)，暂用按需唤醒',
      suggestion: {
        command: 'agy',
        args: agyArgs,
        installCmd: IS_WIN
          ? 'irm https://antigravity.google/cli/install.ps1 | iex'
          : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
        loginCmd: 'agy',
      },
    };
  }

  // 3. Codex / OpenAI GPT / o-series -> official Codex CLI
  if (key.includes('codex') || key.includes('gpt') || key.includes('openai') || /^o\d+(?:-|$)/.test(key)) {
    if (!declaredCliModel('codex', modelName)) return needModel('Codex');
    const args = modelArgs('codex', ['exec', '-']);
    const resolved = await resolveCommandPath('codex');
    if (resolved) {
      return {
        found: true,
        trigger: { type: 'cli', command: 'codex', args, inputMode: 'stdin' },
        resolvedPath: resolved,
        message: `已自动检测到本机 Codex CLI（${resolved}），已设为自动拉起`,
      };
    }
    return {
      found: false,
      message: '未检测到本机 codex CLI，暂用按需唤醒',
      suggestion: {
        command: 'codex',
        args,
        installCmd: 'npm install -g @openai/codex',
        loginCmd: 'codex login',
      },
    };
  }

  // 4. DeepSeek / Qwen / Llama / Ollama -> check local Ollama first
  if (
    key.includes('deepseek') ||
    key.includes('qwen') ||
    key.includes('llama') ||
    key.includes('ollama') ||
    key.includes('mistral')
  ) {
    const resolved = await resolveCommandPath('ollama');
    if (resolved) {
      try {
        const { stdout } = await execFileAsync(resolved, ['list'], {
          timeout: 5000,
          windowsHide: true,
        });
        const models = stdout
          .split(/\r?\n/)
          .slice(1)
          .map((line) => line.trim().split(/\s+/)[0])
          .filter(Boolean);
        const matched = models.find((model) => model.toLowerCase() === key) ||
          (!key.includes(':') ? models.find((model) => model.toLowerCase() === `${key}:latest`) : undefined);
        if (matched) {
          return {
            found: true,
            trigger: { type: 'cli', command: 'ollama', args: ['run', matched], inputMode: 'stdin' },
            resolvedPath: resolved,
            message: `已自动检测到本机 Ollama 模型「${matched}」，已设为自动拉起`,
          };
        }
      } catch {
        // ignore ollama list error
      }
    }
    return {
      found: false,
      message: '未检测到本机可用 CLI（可在「模型池」配置 DeepSeek API 直连，或安装 Ollama）',
      suggestion: {
        command: 'ollama',
        args: ['run', key.includes('deepseek') ? 'deepseek-r1' : 'qwen2.5-coder:14b'],
        installCmd: 'winget install Ollama.Ollama',
        loginCmd: key.includes('deepseek') ? 'ollama pull deepseek-r1' : 'ollama pull qwen2.5-coder:14b',
        note: 'DeepSeek 也支持在左下角「模型池 → + DeepSeek API」直接填 Key 秒连',
      },
    };
  }

  return {
    found: false,
    message: '未匹配到已知官方 CLI，可在「配置启动」中手动填入本机命令行或 Webhook',
  };
}

async function probeVersion(cmd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const shim = IS_WIN && /\.(cmd|bat)$/i.test(cmd);
    const args = IS_WIN && path.basename(cmd).toLowerCase() === 'powershell.exe'
      ? ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()']
      : ['--version'];
    const child = spawn(shim ? `"${cmd}" --version` : cmd, shim ? [] : args, {
      shell: shim,
      windowsHide: true,
      env: buildAugmentedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => {
      child.kill();
      resolve(undefined);
    }, 5000);
    child.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve(undefined);
      const line = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      resolve(line ? line.slice(0, 120) : undefined);
    });
  });
}

export async function checkSingleCommand(
  id: string,
  command: string,
): Promise<ProviderHealth> {
  const checkedAt = new Date().toISOString();
  let resolvedPath: string | undefined;
  try {
    resolvedPath = await resolveCommandPath(command);
  } catch {
    return { id, command, installed: false, checkedAt, lookupFailed: true };
  }
  if (!resolvedPath) {
    return {
      id,
      command,
      installed: false,
      checkedAt,
    };
  }
  // spawn can throw synchronously (e.g. EPERM). A version is optional, and
  // a single denied probe must not invalidate the rest of the environment.
  const version = command==='workbuddy-bundled'?undefined:await probeVersion(resolvedPath).catch(() => undefined);
  return {
    id,
    command,
    installed: true,
    resolvedPath,
    version,
    checkedAt,
  };
}

export async function checkAllEnvironment(
  providers: ProviderConfig[],
): Promise<ProviderHealth[]> {
  const cliChecks = new Map<string, Promise<ProviderHealth>>();
  const checks = providers.map(async (p): Promise<ProviderHealth> => {
    if (p.connectionType && p.connectionType !== 'cli') {
      const configured = Boolean((p.apiKey?.trim() || (p.connectionType==='openai_api' && isLoopbackApi(p.apiBaseUrl))) && p.model?.trim());
      return {
        id: p.id,
        command: p.connectionType,
        installed: configured,
        version: configured ? `API · ${p.model}` : '待填 API Key / 模型名',
        checkedAt: new Date().toISOString(),
      };
    }
    let check = cliChecks.get(p.command);
    if (!check) {
      check = checkSingleCommand(p.id, p.command);
      cliChecks.set(p.command, check);
    }
    return { ...(await check), id: p.id };
  });
  checks.push(checkSingleCommand('git', 'git'));
  checks.push(checkSingleCommand('gh', 'gh'));
  return Promise.all(checks);
}

/** Parse `gemini -p ... --output-format json`: { response, stats: { models: { <name>: { tokens: {...} } } } } */
export function parseGeminiJson(stdout: string): { response?: string; usage?: TokenUsage } | null {
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(stdout.slice(start, end + 1)) as {
      response?: string;
      stats?: {
        models?: Record<
          string,
          { tokens?: { prompt?: number; candidates?: number; total?: number; cached?: number; thoughts?: number } }
        >;
      };
    };
    const models = Object.values(data.stats?.models || {});
    let usage: TokenUsage | undefined;
    if (models.length > 0) {
      let input = 0;
      let output = 0;
      let cached = 0;
      let total = 0;
      for (const m of models) {
        const t = m.tokens || {};
        input += Math.max(0, Math.round(t.prompt || 0));
        output += Math.max(0, Math.round((t.candidates || 0) + (t.thoughts || 0)));
        cached += Math.max(0, Math.round(t.cached || 0));
        total += Math.max(0, Math.round(t.total || 0));
      }
      usage = {
        inputTokens: input,
        outputTokens: output,
        totalTokens: total || input + output,
        cacheReadTokens: cached || undefined,
        estimated: false,
        source: 'cli',
      };
    }
    return {
      response: typeof data.response === 'string' && data.response.trim() ? data.response.trim() : undefined,
      usage,
    };
  } catch {
    return null;
  }
}

interface ClaudeResultEvent {
  result?: string;
  total_cost_usd?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}

interface ClaudeRateLimitInfo {
  unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string }>;
  rateLimitType?: string;
  resetsAt?: number;
}

/** Parse Claude CLI output: a single json result, or stream-json lines (result + rate_limit_event). */
export function parseClaudeStream(stdout: string): { result?: ClaudeResultEvent; rateLimit?: ClaudeRateLimitInfo } {
  const text = stdout.trim();
  if (text.startsWith('{') && !text.includes('\n')) {
    try {
      return { result: JSON.parse(text) as ClaudeResultEvent };
    } catch {
      return {};
    }
  }
  let result: ClaudeResultEvent | undefined;
  let rateLimit: ClaudeRateLimitInfo | undefined;
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try {
      const ev = JSON.parse(l) as { type?: string; rate_limit_info?: ClaudeRateLimitInfo } & ClaudeResultEvent;
      if (ev.type === 'result') result = ev;
      else if (ev.type === 'rate_limit_event' && ev.rate_limit_info) rateLimit = ev.rate_limit_info;
    } catch {
      // skip partial lines
    }
  }
  return { result, rateLimit };
}

interface StreamBlock {
  type?: string;
  id?: string;
  name?: string;
  text?: string;
  tool_use_id?: string;
  input?: { description?: string; subagent_type?: string; prompt?: string };
}

const SUBAGENT_TOOLS = new Set(['Agent', 'Task']);

/**
 * Turn one Claude stream-json line into run-log lines about subagents: when one starts (the main agent's
 * Agent tool call), what it does (messages carrying parent_tool_use_id) and when it returns. `agents`
 * maps the Agent tool call id to a short label and lives for one CLI run. Everything else yields nothing.
 */
export function claudeSubagentActivity(line: string, agents: Map<string, string>): string[] {
  const l = line.trim();
  if (!l.startsWith('{')) return [];
  let ev: { type?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } };
  try {
    ev = JSON.parse(l);
  } catch {
    return [];
  }
  if (ev.type !== 'assistant' && ev.type !== 'user') return [];
  const content = Array.isArray(ev.message?.content) ? (ev.message!.content as StreamBlock[]) : [];
  const out: string[] = [];
  const clip = (s: string, n = 120) => {
    const one = s.replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n)}…` : one;
  };
  const parent = ev.parent_tool_use_id || null;
  if (parent) {
    const label = agents.get(parent) || '子代理';
    for (const b of content) {
      if (ev.type === 'assistant' && b.type === 'tool_use' && b.name) out.push(`[子代理·${label}] 调用 ${b.name}`);
      else if (ev.type === 'assistant' && b.type === 'text' && b.text?.trim()) out.push(`[子代理·${label}] ${clip(b.text)}`);
    }
    return out;
  }
  for (const b of content) {
    if (ev.type === 'assistant' && b.type === 'tool_use' && b.id && b.name && SUBAGENT_TOOLS.has(b.name)) {
      const kind = b.input?.subagent_type || 'general-purpose';
      const label = clip(b.input?.description || kind, 40);
      agents.set(b.id, label);
      out.push(`[子代理] 启动（${kind}）：${label}`);
    } else if (ev.type === 'user' && b.type === 'tool_result' && b.tool_use_id && agents.has(b.tool_use_id)) {
      out.push(`[子代理] 完成：${agents.get(b.tool_use_id)}`);
      agents.delete(b.tool_use_id);
    }
  }
  return out;
}

function formatResetAt(epochSec?: number): string | undefined {
  if (!epochSec || !Number.isFinite(epochSec)) return undefined;
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} 重置`;
}

/** Map Claude's official subscription windows to the member quota (5h = main bar, 7d = secondary). */
export function claudeRateLimitToQuota(info: ClaudeRateLimitInfo): Partial<MemberQuotaConfig> | null {
  const w = info.unifiedWindows || {};
  const five = w.five_hour;
  const week = w.seven_day;
  const pct = (u?: number) => (typeof u === 'number' && Number.isFinite(u) ? Math.round(u * 1000) / 10 : undefined);
  const mainPct = pct(five?.utilization);
  if (mainPct === undefined) return null;
  return {
    mode: 'subscription',
    usedPercent: mainPct,
    resetAtLabel: formatResetAt(five?.resetsAt),
    secondaryLabel: week ? '7 天' : undefined,
    secondaryUsedPercent: pct(week?.utilization),
    balanceSource: 'api',
    balanceCheckedAt: new Date().toISOString(),
  };
}

/** Parse the stats block `ollama run --verbose` writes to stderr. */
export function parseOllamaVerbose(stderr: string): TokenUsage | null {
  const prompt = stderr.match(/prompt eval count:\s*(\d+)/i);
  const evalCount = stderr.match(/(?:^|\n)\s*eval count:\s*(\d+)/i);
  if (!prompt && !evalCount) return null;
  const input = prompt ? Number(prompt[1]) : 0;
  const output = evalCount ? Number(evalCount[1]) : 0;
  return { inputTokens: input, outputTokens: output, totalTokens: input + output, estimated: false, source: 'cli' };
}

export interface CliInvocation {
  args: string[];
  jsonKind: 'claude' | 'gemini' | null;
  expectClaudeJson: boolean;
  /** `codex exec --json`: events instead of plain text (live steps, exact tokens) */
  codexJson: boolean;
  isOllamaCli: boolean;
  commandPreview: string;
  /** environment for the child process on top of the usual one (MCP secrets) */
  extraEnv: Record<string, string>;
  /** MCP servers this run could not take, with why */
  mcpSkipped: string[];
}

/**
 * Everything about how a CLI member is invoked, without running it: output format upgrades, edit
 * permissions, model and effort flags. Pure, so the per-node model / effort mapping can be unit-tested.
 */
export function buildCliInvocation(
  provider: ProviderConfig,
  prompt: string,
  options: Pick<RunCliOptions, 'allowEdits'> & {
    mcp?: CliMcp;
    platform?: NodeJS.Platform;
    /** Codex: `-c` overrides that switch computer / browser control off for this call */
    codexComputerUseOff?: string[];
  } = {},
): CliInvocation {
  const args = [...provider.args];
  const platform = options.platform || process.platform;
  const extraEnv: Record<string, string> = {};
  const mcpSkipped: string[] = [];
  const cmdLower = provider.command.toLowerCase();
  const isClaudeCli = cmdLower === 'claude' || cmdLower.endsWith('\\claude') || cmdLower.endsWith('/claude') || cmdLower.endsWith('claude.cmd') || cmdLower.endsWith('claude.exe');
  const isCmd = (name: string) =>
    cmdLower === name ||
    cmdLower.endsWith(`\\${name}`) ||
    cmdLower.endsWith(`/${name}`) ||
    cmdLower.endsWith(`${name}.cmd`) ||
    cmdLower.endsWith(`${name}.exe`);
  const isGeminiCli = isCmd('gemini');
  const isOllamaCli = isCmd('ollama') && args[0] === 'run';
  // Upgrade `-p --output-format text` to `--output-format json` at runtime so the CLI reports its own exact
  // token counts (Claude CLI also reports cost). Legacy `gemini` CLI supports the same flag (-o json).
  const upgradeToJson = (): boolean => {
    if (!(args.includes('-p') || args.includes('--print') || args.includes('--prompt'))) return false;
    const fmtIdx = args.findIndex((a) => a === '--output-format' || a === '-o');
    if (fmtIdx >= 0 && (args[fmtIdx + 1] === 'text' || args[fmtIdx + 1] === 'json')) {
      args[fmtIdx + 1] = 'json';
      return true;
    }
    if (fmtIdx === -1 && !args.some((a) => a.startsWith('--output-format='))) {
      args.push('--output-format', 'json');
      return true;
    }
    return false;
  };
  const jsonKind: 'claude' | 'gemini' | null =
    isClaudeCli && upgradeToJson() ? 'claude' : isGeminiCli && upgradeToJson() ? 'gemini' : null;
  const expectClaudeJson = jsonKind === 'claude';
  // Claude: stream-json (needs --verbose) also carries a rate_limit_event with the subscription's
  // official 5-hour / 7-day window utilisation, which a plain json result does not.
  if (expectClaudeJson) {
    const fmtIdx = args.findIndex((a) => a === '--output-format' || a === '-o');
    if (fmtIdx >= 0) args[fmtIdx + 1] = 'stream-json';
    if (!args.includes('--verbose')) args.push('--verbose');
    // the reply text token by token, for the live view
    if (!args.includes('--include-partial-messages')) args.push('--include-partial-messages');
  }
  // Codex: JSONL events (each command, file change and message) instead of plain text
  const codexJson = isCmd('codex') && args[0] === 'exec';
  if (codexJson && !args.includes('--json')) {
    const stdinIdx = args.lastIndexOf('-');
    args.splice(stdinIdx > 0 ? stdinIdx : args.length, 0, '--json');
  }
  // Subagents (Claude's Agent tool): blocked unless the member allows them, since they share the quota.
  // When allowed, forward their text so the run log can show what they are doing (stream-json only).
  if (isClaudeCli) {
    if (provider.allowSubagents) {
      if (expectClaudeJson && !args.includes('--forward-subagent-text')) args.push('--forward-subagent-text');
    } else {
      const denyIdx = args.findIndex((a) => a === '--disallowedTools' || a === '--disallowed-tools');
      if (denyIdx >= 0) {
        if (!args.slice(denyIdx + 1).some((a) => a === 'Agent')) args.splice(denyIdx + 1, 0, 'Agent');
      } else {
        // the flag takes a list, so put it before another option: a trailing prompt argument must not be read as a tool name
        const firstOpt = args.findIndex((a) => a.startsWith('-'));
        args.splice(firstOpt >= 0 ? firstOpt : args.length, 0, '--disallowedTools', 'Agent');
      }
    }
  }
  // MCP servers from the plugin page. Claude: config file + permission for their tools (-p cannot ask).
  // Both flags take lists, so they go before another option. Codex: -c overrides for this run only.
  const mcpSpecs = options.mcp?.specs || [];
  if (mcpSpecs.length && isClaudeCli && options.mcp?.claudeConfigPath) {
    const firstOpt = args.findIndex((a) => a.startsWith('-'));
    args.splice(
      firstOpt >= 0 ? firstOpt : args.length,
      0,
      '--mcp-config',
      shellArg(options.mcp.claudeConfigPath, platform),
      '--allowedTools',
      ...mcpSpecs.map((s) => `mcp__${s.key}`),
    );
  } else if (mcpSpecs.length && isCmd('codex') && args[0] === 'exec') {
    const codex = codexMcpOverrides(mcpSpecs, platform);
    args.splice(1, 0, ...codex.args.map((a) => shellArg(a, platform)));
    Object.assign(extraEnv, codex.env);
    mcpSkipped.push(...codex.skipped);
  }
  // `ollama run --verbose` prints exact prompt / eval token counts to stderr
  if (isOllamaCli && !args.includes('--verbose')) {
    args.splice(1, 0, '--verbose');
  }
  // Codex: computer / browser control from the desktop app's plugins, off unless the member allows it
  if (isCmd('codex') && args[0] === 'exec' && !provider.allowComputerUse && options.codexComputerUseOff?.length) {
    args.splice(1, 0, ...options.codexComputerUseOff);
  }
  // File edits are only unlocked inside an isolated worktree; shell commands stay gated by each CLI.
  if (options.allowEdits) {
    if (isClaudeCli && !args.includes('--permission-mode')) {
      args.push('--permission-mode', 'acceptEdits');
    } else if (isCmd('codex') && args[0] === 'exec' && !args.some((a) => a === '-s' || a === '--sandbox')) {
      args.splice(1, 0, '--sandbox', 'workspace-write');
    } else if (isGeminiCli && !args.includes('--approval-mode')) {
      args.push('--approval-mode', 'auto_edit');
    }
  }
  const model = provider.model?.trim();
  const modelFlag = provider.modelFlag || cliModelFlag(provider.command);
  if (model && isOllamaCli) {
    const runIdx = args.indexOf('run');
    const modelIdx = args.findIndex((a, i) => i > runIdx && !a.startsWith('-'));
    if (modelIdx > runIdx) args[modelIdx] = model;
    else args.splice(runIdx + 1, 0, model);
  } else if (model && modelFlag) {
    const flags = cliModelFlags(provider.command, modelFlag);
    for (let index = args.length - 1; index >= 0; index--) {
      const arg = args[index];
      if (!flags.includes(arg.split('=', 1)[0])) continue;
      const hasSeparateValue = !arg.includes('=') && args[index + 1] && !args[index + 1].startsWith('-');
      args.splice(index, hasSeparateValue ? 2 : 1);
    }
    args.push(modelFlag, shellArg(model, platform));
  }
  const effort = provider.thinkingLevel;
  if (effort && effort !== 'default') {
    if (cmdLower.includes('claude')) {
      const validClaude = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
      if (validClaude.has(effort)) {
        args.push('--effort', effort);
      }
    } else if (cmdLower === 'agy' || cmdLower.endsWith('\\agy') || cmdLower.endsWith('/agy') || cmdLower.endsWith('agy.exe')) {
      const validAgy = new Set(['low', 'medium', 'high', 'max']);
      const mapped = effort === 'xhigh' ? 'max' : effort === 'minimal' ? 'low' : effort;
      if (validAgy.has(mapped)) {
        args.push('--effort', mapped);
      }
    } else if (cmdLower.includes('codex')) {
      const validCodex = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);
      const mapped = effort === 'max' ? 'xhigh' : effort;
      if (validCodex.has(mapped)) {
        args.push('-c', `model_reasoning_effort=${mapped}`);
      }
    }
  }
  if (provider.inputMode === 'arg') {
    args.push(prompt);
  }

  const commandPreview =
    provider.inputMode === 'stdin'
      ? `${provider.command} ${args.join(' ')} < prompt.txt`
      : `${provider.command} ${args.slice(0, -1).join(' ')} "<prompt>"`;


  return { args, jsonKind, expectClaudeJson, codexJson, isOllamaCli, commandPreview, extraEnv, mcpSkipped };
}

export function runProviderCli(
  provider: ProviderConfig,
  prompt: string,
  options: RunCliOptions,
): Promise<RunCliResult> {
  // MCP servers enabled on the plugin page, for the CLIs that can take them
  let mcp: CliMcp | undefined;
  if (options.mcp !== false && /(^|[\\/])(claude|codex)(\.cmd|\.exe)?$/i.test(provider.command.trim())) {
    // the shared browser panel & Skydive desktop pilot come with every Claude / Codex member when active
    const memberLabel = provider.shortName || provider.name;
    const shared = sharedBrowserSpec(memberLabel);
    const desktop = desktopPilotSpec(memberLabel);
    const specs = [
      ...enabledMcpSpecs(loadWorkbench().plugins),
      ...(shared ? [shared] : []),
      ...(desktop ? [desktop] : []),
    ];
    if (specs.length) {
      const isClaude = /(^|[\\/])claude(\.cmd|\.exe)?$/i.test(provider.command.trim());
      mcp = { specs, claudeConfigPath: isClaude ? writeClaudeMcpConfig(dataDirPath(), specs) : undefined };
    }
  }
  const { args, jsonKind, expectClaudeJson, codexJson, isOllamaCli, commandPreview, extraEnv, mcpSkipped } = buildCliInvocation(
    provider,
    prompt,
    {
      allowEdits: options.allowEdits,
      mcp,
      codexComputerUseOff:
        /(^|[\\/])codex(\.cmd|\.exe)?$/i.test(provider.command.trim()) && !provider.allowComputerUse ? codexComputerUseOff() : undefined,
    },
  );
  if (mcp) {
    const used = mcp.specs.filter((s) => !mcpSkipped.some((x) => x.startsWith(s.name))).map((s) => s.name);
    options.onLog?.(`[MCP] 接入 ${used.join('、') || '无'}${mcpSkipped.length ? `；跳过 ${mcpSkipped.join('、')}` : ''}\n`);
  }
  const cwd = fs.existsSync(options.cwd) ? options.cwd : defaultWorkspaceDir();

  // Check the command exists first: with shell:true a missing command only shows up as exit code 1 plus a
  // message in the console code page (garbled GBK on Chinese Windows), which would look like a flaky failure.
  const wb=provider.command==='workbuddy-bundled';
  const ready=wb?workBuddyEntry():ensureCommandExists(provider.command).then(()=>undefined);
  return ready.then(async entry=>{
    const tuned=(provider.thinkingLevel&&provider.thinkingLevel!=='default')||(provider.codeBuddyContext&&provider.codeBuddyContext!=='auto');
    const limits=entry&&tuned?(await codeBuddyLimits())[provider.model||'auto']:undefined;
    return {entry,limits};
  }).then(({entry,limits})=>new Promise<RunCliResult>((resolve, reject) => {
    if(wb&&!entry)throw Error('未安装 CodeBuddy CLI，请先运行 npm run workbuddy:setup');
    // Stopping cmd.exe leaves its Node child running with the output pipes open.
    const directNode = IS_WIN && /^(node|node\.exe)$/i.test(provider.command);
    const child=spawn(entry?process.execPath:directNode?provider.command:shellArg(provider.command, process.platform),
      entry?workBuddyArgs(entry,provider.model||'auto',provider,limits):args,{
      cwd:entry?os.tmpdir():cwd,
      shell: !entry && IS_WIN && !directNode,
      windowsHide: true,
      env:entry?workBuddyEnv():{ ...buildAugmentedEnv(), ...extraEnv },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    // Timeout = "no output for a while", not "ran too long": coding agents legitimately work for many
    // minutes, but one that goes silent is stuck. A generous hard cap still bounds a runaway process.
    // Gemini's json mode prints nothing until it finishes, so it gets a longer quiet window.
    const idleSec = Math.max(30, provider.timeoutSec || 300);
    const quietMs = (jsonKind === 'gemini' ? Math.max(idleSec, 15 * 60) : idleSec) * 1000;
    const hardMs = Math.max(60 * 60 * 1000, quietMs * 6);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const killWith = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimers();
      child.kill();
      reject(new Error(`${message}：${commandPreview}`));
    };
    const armIdleTimer = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(
        () => killWith(`CLI 执行超时（已连续 ${Math.round(quietMs / 1000)}s 没有任何输出，判定为卡住）`),
        quietMs,
      );
    };
    const hardTimer = setTimeout(
      () => killWith(`CLI 执行超时（运行超过 ${Math.round(hardMs / 60000)} 分钟上限）`),
      hardMs,
    );
    function clearTimers() {
      if (timer) clearTimeout(timer);
      clearTimeout(hardTimer);
    }
    armIdleTimer();

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimers();
      child.kill();
      reject(new Error('用户手动终止了当前工作流'));
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    // Claude stream-json and Codex JSONL arrive line by line: turn them into live text and steps as they
    // happen (and subagent activity into the run log)
    const subagents = new Map<string, string>();
    const splitter = new LineSplitter();
    const claudeLive = expectClaudeJson ? new ClaudeLiveParser(cwd) : null;
    const codexLive = codexJson ? new CodexLiveParser(cwd) : null;
    const loggedSteps = new Set<string>();
    const handleLine = (line: string) => {
      if (expectClaudeJson && provider.allowSubagents) {
        for (const msg of claudeSubagentActivity(line, subagents)) options.onLog?.(`${msg}\n`);
      }
      const updates = claudeLive?.feed(line) || codexLive?.feed(line) || [];
      for (const u of updates) {
        // each step once in the plain log too, plus failures
        if (u.step && (!loggedSteps.has(u.step.id) || u.step.status === 'error')) {
          loggedSteps.add(u.step.id);
          options.onLog?.(`[${u.step.status === 'error' ? '失败' : '步骤'}] ${u.step.title}\n`);
        }
        options.onLive?.(u);
      }
    };
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      armIdleTimer();
      const text = chunk.toString('utf8');
      stdout += text;
      if (!jsonKind && !codexJson) {
        options.onLog?.(text);
      } else if (claudeLive || codexLive) {
        for (const line of splitter.push(text)) handleLine(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (settled) return;
      armIdleTimer();
      const text = chunk.toString('utf8');
      stderr += text;
      options.onLog?.(`[stderr] ${text}`);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimers();
      options.signal?.removeEventListener('abort', onAbort);
      reject(
        new Error(
          `无法启动 CLI「${provider.command}」：${err.message}。请确认已安装并在终端完成订阅登录，或在模型池改用 API Key / 邀请外部 Agent 接入。`,
        ),
      );
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimers();
      options.signal?.removeEventListener('abort', onAbort);

      for (const line of splitter.flush()) handleLine(line);
      if(wb&&/Authentication required|Please use \/login/i.test(stderr+'\n'+stdout)){
        reject(Error('CodeBuddy CLI 需要登录，请打开登录终端完成授权'));return;
      }
      if (code === 0) {
        if(options.probe && !stdout.trim()){reject(new Error('命令没有返回正文'));return;}
        let finalOutput = stdout.trim() || stderr.trim() || '（CLI 执行完成，无标准输出）';
        let parsedUsage: TokenUsage | undefined;
        if (codexLive) {
          const t = codexLive.totals;
          if (t.reply.trim()) finalOutput = t.reply.trim();
          if (t.usage) {
            const cached = Math.max(0, Math.round(t.usage.cached_input_tokens || 0));
            const inTok = Math.max(0, Math.round(t.usage.input_tokens || 0));
            const outTok = Math.max(0, Math.round(t.usage.output_tokens || 0));
            parsedUsage = {
              inputTokens: inTok,
              outputTokens: outTok,
              totalTokens: inTok + outTok,
              cacheReadTokens: cached || undefined,
              estimated: false,
              source: 'cli',
            };
            options.onLog?.(`[Codex CLI] 完成（精确计数：输入 ${inTok} / 输出 ${outTok} / 合计 ${inTok + outTok} tokens）\n`);
          }
        }
        if (expectClaudeJson && stdout.trim()) {
          try {
            const { result: parsed, rateLimit } = parseClaudeStream(stdout);
            if (!parsed) throw new Error('no result event');
            if (rateLimit) {
              const quota = claudeRateLimitToQuota(rateLimit);
              if (quota) {
                syncSubscriptionQuota(provider.id, quota);
                options.onLog?.(
                  `[Claude CLI] 订阅额度：5 小时窗口已用 ${quota.usedPercent}%${quota.secondaryUsedPercent !== undefined ? ` · 7 天窗口已用 ${quota.secondaryUsedPercent}%` : ''}\n`,
                );
              }
            }
            if (typeof parsed.result === 'string' && parsed.result.trim()) {
              finalOutput = parsed.result.trim();
            }
            if (parsed.usage) {
              const cacheRead = Math.max(0, Math.round(parsed.usage.cache_read_input_tokens || 0));
              const cacheCreate = Math.max(0, Math.round(parsed.usage.cache_creation_input_tokens || 0));
              const inTok = Math.max(0, Math.round(parsed.usage.input_tokens || 0)) + cacheRead + cacheCreate;
              const outTok = Math.max(0, Math.round(parsed.usage.output_tokens || 0));
              parsedUsage = {
                inputTokens: inTok,
                outputTokens: outTok,
                totalTokens: inTok + outTok,
                cacheReadTokens: cacheRead || undefined,
                costUsd:
                  typeof parsed.total_cost_usd === 'number' && Number.isFinite(parsed.total_cost_usd)
                    ? parsed.total_cost_usd
                    : undefined,
                estimated: false,
                source: 'cli',
              };
              options.onLog?.(
                `[Claude CLI] 完成（精确计数：输入 ${inTok} / 输出 ${outTok} / 合计 ${inTok + outTok} tokens${parsedUsage.costUsd ? ` · $${parsedUsage.costUsd.toFixed(4)}` : ''}）\n`,
              );
            }
          } catch {
            // Fall back to plain stdout if Claude returned non-JSON text
          }
        }
        if (jsonKind === 'gemini' && stdout.trim()) {
          const parsed = parseGeminiJson(stdout);
          if (parsed) {
            if (parsed.response) finalOutput = parsed.response;
            if (parsed.usage) {
              parsedUsage = parsed.usage;
              options.onLog?.(
                `[Gemini CLI] 完成（精确计数：输入 ${parsed.usage.inputTokens} / 输出 ${parsed.usage.outputTokens} / 合计 ${parsed.usage.totalTokens} tokens）\n`,
              );
            }
          }
        }
        if (isOllamaCli) {
          const ollamaUsage = parseOllamaVerbose(stderr);
          if (ollamaUsage) {
            parsedUsage = ollamaUsage;
            // keep the stats lines out of the reply when stdout was empty
            if (!stdout.trim()) finalOutput = '（CLI 执行完成，无标准输出）';
          }
        }
        resolve({
          output: finalOutput,
          exitCode: 0,
          commandPreview,
          usage: parsedUsage,
        });
      } else {
        const detail = (codexLive?.totals.error || stderr || stdout).trim().slice(-1500);
        reject(
          new Error(
            `CLI「${provider.command}」退出码 ${code ?? -1}。\n${detail || '请检查 CLI 是否已登录订阅账号或参数是否兼容。'}`,
          ),
        );
      }
    });

    if (provider.inputMode === 'stdin') {
      child.stdin.write(prompt, 'utf8');
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  }));
}

/** Commands confirmed to exist recently (lookups shell out to where/which, so keep them cheap). */
const knownCommands = new Map<string, number>();
const KNOWN_COMMAND_TTL_MS = 5 * 60 * 1000;

async function ensureCommandExists(command: string): Promise<void> {
  const key = command.trim().toLowerCase();
  const seen = knownCommands.get(key);
  if (seen && Date.now() - seen < KNOWN_COMMAND_TTL_MS) return;
  if (await resolveCommandPath(command)) {
    knownCommands.set(key, Date.now());
    return;
  }
  throw new Error(
    `无法启动 CLI「${command}」：找不到这个命令。请确认已安装并在终端完成订阅登录，或在模型池里改用 API Key / 邀请外部 Agent 接入。`,
  );
}

export function runShellCommand(
  command: string,
  cwd: string,
  options: { signal?: AbortSignal; onLog?: (chunk: string) => void; timeoutSec?: number },
): Promise<RunCliResult> {
  const safeCwd = fs.existsSync(cwd) ? cwd : defaultWorkspaceDir();
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd: safeCwd,
      shell: true,
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timeoutMs = Math.max(30, options.timeoutSec ?? 180) * 1000;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`命令超时：${command}`));
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error('用户手动终止了当前工作流'));
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      options.onLog?.(text);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      options.onLog?.(`[stderr] ${text}`);
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
      if (code === 0) {
        resolve({
          output: combined || '（命令执行成功，无输出）',
          exitCode: 0,
          commandPreview: command,
        });
      } else {
        reject(
          new Error(`命令退出码 ${code ?? -1}：${command}\n${combined.slice(-1500)}`),
        );
      }
    });
  });
}

export async function collectRepoContext(repoPath: string): Promise<string> {
  if (!repoPath || !fs.existsSync(repoPath)) {
    return `（目录不存在或未提供：${repoPath || '空'}）`;
  }
  const lines: string[] = [`目录：${repoPath}`];
  const ignored = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'target', '__pycache__']);

  try {
    const topEntries = fs.readdirSync(repoPath, { withFileTypes: true }).slice(0, 40);
    lines.push('顶层文件/目录：');
    for (const entry of topEntries) {
      if (ignored.has(entry.name)) continue;
      lines.push(`- ${entry.isDirectory() ? '[DIR] ' : ''}${entry.name}`);
      if (entry.isDirectory()) {
        try {
          const sub = fs
            .readdirSync(path.join(repoPath, entry.name), { withFileTypes: true })
            .slice(0, 12);
          for (const s of sub) {
            if (ignored.has(s.name)) continue;
            lines.push(`  - ${s.isDirectory() ? '[DIR] ' : ''}${s.name}`);
          }
        } catch {
          // ignore unreadable subdir
        }
      }
    }
  } catch (err) {
    lines.push(`读取目录失败：${String(err)}`);
  }

  const pkgPath = path.join(repoPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = fs.readFileSync(pkgPath, 'utf8').slice(0, 1800);
      lines.push('\npackage.json 摘录：\n```json\n' + pkg + '\n```');
    } catch {
      // ignore
    }
  }

  return lines.join('\n');
}

export async function collectGitSummary(repoPath: string): Promise<string> {
  if (!repoPath || !fs.existsSync(repoPath)) {
    return '（未指定有效本地仓库路径）';
  }
  try {
    const status = await runShellCommand('git status --short && git diff --stat', repoPath, {
      timeoutSec: 15,
    });
    return status.output || '（工作区干净，暂无未提交改动）';
  } catch (err) {
    return `（当前目录不是 Git 仓库或无改动：${err instanceof Error ? err.message : String(err)}）`;
  }
}
