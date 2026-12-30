// Opensky-inspired Small-Model Direct Skydive Loop (Listen -> See -> Decide -> Act).
// Talks directly over HTTP to a lightweight local VLM (Ollama qwen3-vl:2b / qwen3-vl:4b /
// MAI-UI-2B / UI-TARS-2B) or any fast OpenAI-compatible Flash VLM — bypassing heavy CLI
// cold-starts and chatroom overhead for sub-second-to-2s reactive desktop guidance & control.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
import {
  addDesktopAnnotation,
  callDesktopTool,
  desktopEvents,
  emergencyStopDesktop,
  getDesktopMode,
  runDirectDesktopCompactFrame,
  runDirectDesktopUiTree,
  type DesktopPilotMode,
} from './desktopPilot.js';
import { tryLocalVoiceFastPath } from './voiceEngine.js';
import { dataDirPath } from './store.js';
import type { DesktopUiElement } from './windowsDesktopDriver.js';

export type SkydiveBackend = 'ollama' | 'openai_compat';

export interface SkydiveSmallModelConfig {
  backend: SkydiveBackend;
  ollamaUrl: string;
  ollamaModel: string;
  apiBaseUrl: string;
  apiModel: string;
  apiKey?: string;
  maxSteps: number;
  ttsEnabled: boolean;
}

export interface SkydiveRunState {
  phase: 'idle' | 'seeing' | 'thinking' | 'acting' | 'confirm' | 'done' | 'error';
  step: number;
  maxSteps: number;
  statusText: string;
  replyText: string;
  modelUsed?: string;
  latencyMs?: number;
  fastPath?: boolean;
  error?: string;
}

export interface SkydivePresetModel {
  id: string;
  label: string;
  size: string;
  note: string;
  pullCmd: string;
}

export const RECOMMENDED_SMALL_MODELS: SkydivePresetModel[] = [
  {
    id: 'qwen3-vl:2b',
    label: 'Qwen3-VL 2B',
    size: '~1.9 GB',
    note: 'Ollama 官方支持，中文对话自然 + 极速定位（推荐首试）',
    pullCmd: 'ollama pull qwen3-vl:2b',
  },
  {
    id: 'qwen3-vl:4b',
    label: 'Qwen3-VL 4B',
    size: '~3.3 GB',
    note: '4060 8GB 黄金平衡档，多步复杂界面更稳',
    pullCmd: 'ollama pull qwen3-vl:4b',
  },
  {
    id: 'Maternion/mai-ui:2b',
    label: 'MAI-UI 2B',
    size: '~1.6 GB',
    note: '专精 GUI 按钮定位，高分屏小图标命中率极高',
    pullCmd: 'ollama pull Maternion/mai-ui:2b',
  },
  {
    id: 'qwen2.5vl:3b',
    label: 'Qwen2.5-VL 3B',
    size: '~2.6 GB',
    note: '成熟稳定的轻量视觉模型',
    pullCmd: 'ollama pull qwen2.5vl:3b',
  },
];

const DEFAULT_CONFIG: SkydiveSmallModelConfig = {
  backend: 'ollama',
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen3-vl:2b',
  apiBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiModel: 'qwen-vl-flash',
  maxSteps: 5,
  ttsEnabled: true,
};

export interface SkydiveActionDecision {
  say?: string;
  action: 'annotate' | 'click' | 'double_click' | 'right_click' | 'type' | 'hotkey' | 'scroll' | 'focus' | 'done' | 'ask';
  ref?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  text?: string;
  submit?: boolean;
  keys?: string;
  dy?: number;
  target?: string;
  label?: string;
  done?: boolean;
}

export type VlmCaller = (input: {
  config: SkydiveSmallModelConfig;
  systemPrompt: string;
  userPrompt: string;
  imageBase64: string;
  imageMime: 'image/jpeg' | 'image/png';
  signal: AbortSignal;
}) => Promise<string>;

export interface OllamaSetupProgress {
  active: boolean;
  stage: 'idle' | 'installing' | 'starting' | 'pulling' | 'done' | 'error';
  model?: string;
  message: string;
  percent?: number;
  error?: string;
}

let customVlmCaller: VlmCaller | null = null;
let loadedConfig: SkydiveSmallModelConfig | null = null;
let activeAbort: AbortController | null = null;
let setupAbort: AbortController | null = null;
let setupChild: ChildProcess | null = null;
let setupProgress: OllamaSetupProgress = {
  active: false,
  stage: 'idle',
  message: '',
};
let runState: SkydiveRunState = {
  phase: 'idle',
  step: 0,
  maxSteps: 5,
  statusText: '',
  replyText: '',
};

function setSetupProgress(next: OllamaSetupProgress): void {
  setupProgress = { ...next };
  desktopEvents.emit('ollama_setup', setupProgress);
}

export function getOllamaSetupProgress(): OllamaSetupProgress {
  return { ...setupProgress };
}

export async function findOllamaBinary(): Promise<string | null> {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidates = [
      path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'),
      'C:\\Program Files\\Ollama\\ollama.exe',
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    try {
      const { stdout } = await execFileAsync('where.exe', ['ollama'], { timeout: 3000, windowsHide: true });
      const first = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && fs.existsSync(l));
      if (first) return first;
    } catch {
      // not in PATH
    }
    return null;
  }
  try {
    const { stdout } = await execFileAsync('which', ['ollama'], { timeout: 3000 });
    const first = stdout.trim().split(/\r?\n/)[0];
    return first || null;
  } catch {
    return null;
  }
}

function configFilePath(): string {
  return path.join(dataDirPath(), 'skydive-config.json');
}

export function loadSkydiveConfig(): SkydiveSmallModelConfig {
  if (loadedConfig) return loadedConfig;
  try {
    const file = configFilePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<SkydiveSmallModelConfig>;
      loadedConfig = {
        ...DEFAULT_CONFIG,
        ...parsed,
        maxSteps: Math.max(1, Math.min(8, Number(parsed.maxSteps) || DEFAULT_CONFIG.maxSteps)),
      };
      return loadedConfig;
    }
  } catch {
    // ignore corrupt config
  }
  loadedConfig = { ...DEFAULT_CONFIG };
  return loadedConfig;
}

export function publicSkydiveConfig(): SkydiveSmallModelConfig & { hasApiKey: boolean } {
  const cfg = loadSkydiveConfig();
  return {
    ...cfg,
    apiKey: cfg.apiKey ? '••••••••' : '',
    hasApiKey: Boolean(cfg.apiKey),
  };
}

export function saveSkydiveConfig(patch: Partial<SkydiveSmallModelConfig>): SkydiveSmallModelConfig & { hasApiKey: boolean } {
  const cur = loadSkydiveConfig();
  const next: SkydiveSmallModelConfig = {
    backend: patch.backend === 'openai_compat' ? 'openai_compat' : patch.backend === 'ollama' ? 'ollama' : cur.backend,
    ollamaUrl: typeof patch.ollamaUrl === 'string' && patch.ollamaUrl.trim() ? patch.ollamaUrl.trim().replace(/\/$/, '') : cur.ollamaUrl,
    ollamaModel: typeof patch.ollamaModel === 'string' && patch.ollamaModel.trim() ? patch.ollamaModel.trim() : cur.ollamaModel,
    apiBaseUrl: typeof patch.apiBaseUrl === 'string' && patch.apiBaseUrl.trim() ? patch.apiBaseUrl.trim().replace(/\/$/, '') : cur.apiBaseUrl,
    apiModel: typeof patch.apiModel === 'string' && patch.apiModel.trim() ? patch.apiModel.trim() : cur.apiModel,
    apiKey:
      typeof patch.apiKey === 'string'
        ? patch.apiKey.includes('••••')
          ? cur.apiKey
          : patch.apiKey.trim() || undefined
        : cur.apiKey,
    maxSteps:
      typeof patch.maxSteps === 'number' && Number.isFinite(patch.maxSteps)
        ? Math.max(1, Math.min(8, Math.round(patch.maxSteps)))
        : cur.maxSteps,
    ttsEnabled: typeof patch.ttsEnabled === 'boolean' ? patch.ttsEnabled : cur.ttsEnabled,
  };
  loadedConfig = next;
  try {
    fs.mkdirSync(path.dirname(configFilePath()), { recursive: true });
    fs.writeFileSync(configFilePath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // ignore write failure in readonly test dirs
  }
  return publicSkydiveConfig();
}

export function registerSkydiveVlmCaller(caller: VlmCaller | null): void {
  customVlmCaller = caller;
}

export function getSkydiveRunState(): SkydiveRunState {
  return { ...runState };
}

function setRunState(patch: Partial<SkydiveRunState>): void {
  runState = { ...runState, ...patch };
  desktopEvents.emit('skydive', { ...runState });
}

export async function probeOllama(ollamaUrl?: string): Promise<{
  installed: boolean;
  binaryPath?: string;
  running: boolean;
  models: Array<{ name: string; sizeGb: string }>;
  setupTask: OllamaSetupProgress;
}> {
  const base = (ollamaUrl || loadSkydiveConfig().ollamaUrl).replace(/\/$/, '');
  const binaryPath = await findOllamaBinary();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 1600);
  try {
    const resp = await fetch(`${base}/api/tags`, { signal: ac.signal });
    if (!resp.ok) {
      return {
        installed: Boolean(binaryPath),
        ...(binaryPath ? { binaryPath } : {}),
        running: false,
        models: [],
        setupTask: getOllamaSetupProgress(),
      };
    }
    const data = (await resp.json()) as { models?: Array<{ name?: string; size?: number }> };
    const models = (data.models || [])
      .filter((m) => m.name)
      .map((m) => ({
        name: String(m.name),
        sizeGb: typeof m.size === 'number' ? `${(m.size / 1e9).toFixed(1)} GB` : '',
      }));
    return {
      installed: true,
      ...(binaryPath ? { binaryPath } : {}),
      running: true,
      models,
      setupTask: getOllamaSetupProgress(),
    };
  } catch {
    return {
      installed: Boolean(binaryPath),
      ...(binaryPath ? { binaryPath } : {}),
      running: false,
      models: [],
      setupTask: getOllamaSetupProgress(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function cancelOllamaSetup(): void {
  if (setupAbort) {
    setupAbort.abort();
    setupAbort = null;
  }
  if (setupChild && !setupChild.killed) {
    try {
      setupChild.kill();
    } catch {}
    setupChild = null;
  }
  setSetupProgress({ active: false, stage: 'idle', message: '已取消配置' });
}

async function waitForOllamaRunning(baseUrl: string, timeoutMs = 12_000, signal?: AbortSignal): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return false;
    try {
      const r = await fetch(`${baseUrl}/api/tags`, { signal });
      if (r.ok) return true;
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 600));
  }
  return false;
}

const OLLAMA_SETUP_MIRRORS = [
  {
    name: '国内加速镜像',
    url: 'https://gh-proxy.com/https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe',
  },
  {
    name: 'Ollama 官方',
    url: 'https://ollama.com/download/OllamaSetup.exe',
  },
];

async function pickFastestOllamaMirror(signal: AbortSignal): Promise<{ name: string; url: string; totalBytes: number; acceptsRange: boolean }> {
  setSetupProgress({
    active: true,
    stage: 'installing',
    percent: 0,
    message: '正在测速选择最快的 Ollama 下载线路…',
  });

  const probes = OLLAMA_SETUP_MIRRORS.map(async (m) => {
    const ac = new AbortController();
    const onParentAbort = () => ac.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), 6000);
    const t0 = Date.now();
    try {
      const resp = await fetch(m.url, { method: 'HEAD', redirect: 'follow', signal: ac.signal });
      const total = Number(resp.headers.get('content-length') || 0);
      if (!resp.ok || total < 50 * 1024 * 1024) throw new Error(`HTTP ${resp.status}`);
      const acceptsRange = (resp.headers.get('accept-ranges') || '').toLowerCase().includes('bytes');
      return { name: m.name, url: resp.url || m.url, totalBytes: total, acceptsRange, ms: Date.now() - t0 };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onParentAbort);
    }
  });

  try {
    return await Promise.any(probes);
  } catch {
    throw new Error('无法连接 Ollama 下载线路，请检查网络或点「官网下载」手动安装。');
  }
}

async function downloadFileParallel(
  url: string,
  destPath: string,
  totalBytes: number,
  acceptsRange: boolean,
  mirrorName: string,
  signal: AbortSignal,
): Promise<void> {
  const fh = await fs.promises.open(destPath, 'w');
  try {
    if (!acceptsRange || totalBytes <= 0) {
      // Single-stream fallback with live progress
      const resp = await fetch(url, { signal });
      if (!resp.ok || !resp.body) throw new Error(`下载失败 HTTP ${resp.status}`);
      const reader = resp.body.getReader();
      let downloaded = 0;
      const started = Date.now();
      let lastReport = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await fh.write(value, 0, value.length, downloaded);
        downloaded += value.length;
        const now = Date.now();
        if (now - lastReport > 450) {
          lastReport = now;
          const mb = (downloaded / 1048576).toFixed(0);
          const totMb = totalBytes > 0 ? (totalBytes / 1048576).toFixed(0) : '?';
          const speed = (downloaded / 1048576 / Math.max(0.2, (now - started) / 1000)).toFixed(1);
          const pct = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : undefined;
          setSetupProgress({
            active: true,
            stage: 'installing',
            ...(pct !== undefined ? { percent: pct } : {}),
            message: `正在下载 Ollama (${mirrorName}) · ${mb}/${totMb} MB · ${speed} MB/s`,
          });
        }
      }
      return;
    }

    // 8-thread dynamic Range chunk downloader (4MB slices, auto-retry up to 4x per slice)
    const sliceSize = 4 * 1024 * 1024;
    const tasks: Array<{ start: number; end: number }> = [];
    for (let pos = 0; pos < totalBytes; pos += sliceSize) {
      tasks.push({ start: pos, end: Math.min(totalBytes - 1, pos + sliceSize - 1) });
    }

    let nextIdx = 0;
    let downloaded = 0;
    const started = Date.now();
    let lastReport = 0;
    const totalMb = (totalBytes / 1048576).toFixed(0);
    const concurrency = 8;

    const report = (force = false) => {
      const now = Date.now();
      if (!force && now - lastReport < 450) return;
      lastReport = now;
      const mb = (downloaded / 1048576).toFixed(0);
      const speed = (downloaded / 1048576 / Math.max(0.2, (now - started) / 1000)).toFixed(1);
      const pct = Math.min(99, Math.round((downloaded / totalBytes) * 100));
      setSetupProgress({
        active: true,
        stage: 'installing',
        percent: pct,
        message: `8线程高速下载 Ollama (${mirrorName}) · ${mb}/${totalMb} MB · ${speed} MB/s · ${pct}%`,
      });
    };

    const worker = async () => {
      while (true) {
        if (signal.aborted) throw new Error('已取消下载');
        const idx = nextIdx++;
        if (idx >= tasks.length) return;
        const { start, end } = tasks[idx];
        const expected = end - start + 1;

        let ok = false;
        let lastErr: unknown;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (signal.aborted) throw new Error('已取消下载');
          const chunkAc = new AbortController();
          const onAbort = () => chunkAc.abort();
          signal.addEventListener('abort', onAbort, { once: true });
          const timer = setTimeout(() => chunkAc.abort(), 35_000);
          let chunkBytes = 0;
          try {
            const resp = await fetch(url, {
              headers: { Range: `bytes=${start}-${end}` },
              signal: chunkAc.signal,
            });
            if (resp.status !== 206 && resp.status !== 200) {
              throw new Error(`HTTP ${resp.status}`);
            }
            if (!resp.body) throw new Error('空响应流');
            const reader = resp.body.getReader();
            let writePos = start;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              await fh.write(value, 0, value.length, writePos);
              writePos += value.length;
              chunkBytes += value.length;
              downloaded += value.length;
              report();
            }
            if (chunkBytes < expected) {
              throw new Error(`分片不完整 (${chunkBytes}/${expected})`);
            }
            ok = true;
            break;
          } catch (err) {
            downloaded = Math.max(0, downloaded - chunkBytes);
            lastErr = err;
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          } finally {
            clearTimeout(timer);
            signal.removeEventListener('abort', onAbort);
          }
        }
        if (!ok) {
          throw new Error(`下载分片失败：${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    report(true);
  } finally {
    await fh.close();
  }
}

async function installOllamaViaMirror(signal: AbortSignal): Promise<string> {
  if (process.platform !== 'win32') {
    throw new Error('一键安装仅支持 Windows，请前往 https://ollama.com/download 安装 Ollama。');
  }
  const picked = await pickFastestOllamaMirror(signal);
  const installerPath = path.join(os.tmpdir(), 'rinne-OllamaSetup.exe');

  try {
    await downloadFileParallel(picked.url, installerPath, picked.totalBytes, picked.acceptsRange, picked.name, signal);
  } catch (err) {
    try {
      if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
    } catch {}
    throw err;
  }

  setSetupProgress({
    active: true,
    stage: 'installing',
    percent: 100,
    message: '安装包已下完，正在静默安装 Ollama 到本机（约 20–40 秒）…',
  });

  await new Promise<void>((resolve, reject) => {
    const child = spawn(installerPath, ['/VERYSILENT', '/NORESTART'], { windowsHide: true });
    setupChild = child;
    const onAbort = () => {
      try {
        child.kill();
      } catch {}
      reject(new Error('已取消安装'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => {
      signal.removeEventListener('abort', onAbort);
      setupChild = null;
      reject(new Error(`启动安装程序失败：${err.message}`));
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      setupChild = null;
      if (code === 0) resolve();
      else reject(new Error(`Ollama 安装程序返回退出码 ${code}，可手动运行 ${installerPath}`));
    });
  });

  try {
    if (fs.existsSync(installerPath)) fs.unlinkSync(installerPath);
  } catch {}

  // Wait briefly for Windows file system to finish placing ollama.exe
  for (let i = 0; i < 10; i++) {
    const bin = await findOllamaBinary();
    if (bin) return bin;
    await new Promise((r) => setTimeout(r, 800));
  }
  throw new Error('Ollama 安装已完成，但尚未找到可执行文件，请点刷新检测或稍候再试。');
}

async function ensureOllamaStarted(baseUrl: string, signal: AbortSignal): Promise<void> {
  if (await waitForOllamaRunning(baseUrl, 1200, signal)) return;
  const bin = await findOllamaBinary();
  if (!bin) throw new Error('尚未检测到本机 Ollama，请先一键安装。');
  setSetupProgress({
    active: true,
    stage: 'starting',
    message: '正在启动本机 Ollama 服务…',
  });
  const child = spawn(bin, ['serve'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  const ok = await waitForOllamaRunning(baseUrl, 12_000, signal);
  if (!ok) {
    throw new Error('Ollama 服务启动超时，请手动打开系统托盘里的 Ollama 后重试。');
  }
}

async function pullOllamaModelStream(baseUrl: string, model: string, signal: AbortSignal): Promise<void> {
  setSetupProgress({
    active: true,
    stage: 'pulling',
    model,
    percent: 0,
    message: `正在拉取 ${model}…`,
  });
  const resp = await fetch(`${baseUrl}/api/pull`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal,
    body: JSON.stringify({ name: model, stream: true }),
  });
  if (!resp.ok || !resp.body) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`拉取模型 ${model} 失败 (HTTP ${resp.status})：${txt.slice(0, 120)}`);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed) as {
          status?: string;
          completed?: number;
          total?: number;
          error?: string;
        };
        if (obj.error) throw new Error(obj.error);
        const pct =
          typeof obj.completed === 'number' && typeof obj.total === 'number' && obj.total > 0
            ? Math.min(100, Math.round((obj.completed / obj.total) * 100))
            : undefined;
        setSetupProgress({
          active: true,
          stage: 'pulling',
          model,
          ...(pct !== undefined ? { percent: pct } : {}),
          message:
            pct !== undefined
              ? `正在下载 ${model} · ${pct}%`
              : `正在配置 ${model}（${obj.status || '准备中'}）…`,
        });
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }
  }
}

export function startOllamaQuickSetup(options: {
  model?: string;
  action?: 'quick' | 'install' | 'start' | 'pull';
}): OllamaSetupProgress {
  if (setupProgress.active) return getOllamaSetupProgress();
  const cfg = loadSkydiveConfig();
  const baseUrl = cfg.ollamaUrl.replace(/\/$/, '');
  const model = (options.model || cfg.ollamaModel || 'qwen3-vl:2b').trim();
  const action = options.action || 'quick';

  const ac = new AbortController();
  setupAbort = ac;

  setSetupProgress({
    active: true,
    stage: action === 'start' ? 'starting' : action === 'pull' ? 'pulling' : 'installing',
    model,
    message: '正在准备本机 Ollama 环境…',
  });

  void (async () => {
    try {
      let bin = await findOllamaBinary();
      if ((action === 'quick' || action === 'install') && !bin) {
        bin = await installOllamaViaMirror(ac.signal);
      }
      if (action === 'install') {
        await ensureOllamaStarted(baseUrl, ac.signal);
        setSetupProgress({ active: false, stage: 'done', model, percent: 100, message: 'Ollama 已安装并启动！' });
        return;
      }
      await ensureOllamaStarted(baseUrl, ac.signal);
      if (action === 'start') {
        setSetupProgress({ active: false, stage: 'done', model, percent: 100, message: '本机 Ollama 服务已启动！' });
        return;
      }
      const probed = await probeOllama(baseUrl);
      const alreadyPulled = probed.models.some((m) => m.name.toLowerCase().startsWith(model.toLowerCase()));
      if (!alreadyPulled) {
        await pullOllamaModelStream(baseUrl, model, ac.signal);
      }
      saveSkydiveConfig({ backend: 'ollama', ollamaModel: model });
      setSetupProgress({
        active: false,
        stage: 'done',
        model,
        percent: 100,
        message: `已就绪！本机 ${model} 可以直接语音操控了`,
      });
    } catch (err) {
      if (ac.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      setSetupProgress({
        active: false,
        stage: 'error',
        model,
        message: msg,
        error: msg,
      });
    } finally {
      if (setupAbort === ac) setupAbort = null;
    }
  })();

  return getOllamaSetupProgress();
}

export function stopSkydiveTurn(triggerEmergency = true): void {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (triggerEmergency) {
    emergencyStopDesktop('用户停止了 Skydive 小模型任务');
  }
  setRunState({ phase: 'idle', statusText: '已停止', error: undefined });
}

export function parseDecisionJson(raw: string): SkydiveActionDecision {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const slice = firstBrace >= 0 && lastBrace > firstBrace ? candidate.slice(firstBrace, lastBrace + 1) : candidate;
  const obj = JSON.parse(slice) as Record<string, unknown>;
  const validActions = new Set([
    'annotate', 'click', 'double_click', 'right_click', 'type', 'hotkey', 'scroll', 'focus', 'done', 'ask',
  ]);
  const rawAction = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : 'done';
  const action = (validActions.has(rawAction) ? rawAction : 'done') as SkydiveActionDecision['action'];
  return {
    say: typeof obj.say === 'string' ? obj.say.trim() : undefined,
    action,
    ref: typeof obj.ref === 'string' ? obj.ref.trim() : undefined,
    x: typeof obj.x === 'number' && Number.isFinite(obj.x) ? obj.x : undefined,
    y: typeof obj.y === 'number' && Number.isFinite(obj.y) ? obj.y : undefined,
    width: typeof obj.width === 'number' && Number.isFinite(obj.width) ? obj.width : undefined,
    height: typeof obj.height === 'number' && Number.isFinite(obj.height) ? obj.height : undefined,
    text: typeof obj.text === 'string' ? obj.text : undefined,
    submit: obj.submit === true,
    keys: typeof obj.keys === 'string' ? obj.keys.trim() : undefined,
    dy: typeof obj.dy === 'number' && Number.isFinite(obj.dy) ? obj.dy : undefined,
    target: typeof obj.target === 'string' ? obj.target.trim() : undefined,
    label: typeof obj.label === 'string' ? obj.label.trim() : undefined,
    done: obj.done === true || action === 'done' || action === 'ask',
  };
}

async function defaultVlmCaller(input: {
  config: SkydiveSmallModelConfig;
  systemPrompt: string;
  userPrompt: string;
  imageBase64: string;
  imageMime: 'image/jpeg' | 'image/png';
  signal: AbortSignal;
}): Promise<string> {
  const { config, systemPrompt, userPrompt, imageBase64, imageMime, signal } = input;
  if (config.backend === 'ollama') {
    const url = `${config.ollamaUrl.replace(/\/$/, '')}/api/chat`;
    const isQwen3 = /qwen3/i.test(config.ollamaModel);
    const messages: Array<{ role: string; content: string; images?: string[] }> = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt, images: [imageBase64] },
    ];
    // Critical fix: Qwen3-VL in Ollama ignores `think: false` and burns num_predict inside <think>,
    // returning empty content. Prefilling an empty closed <think> block eliminates thinking latency (73s -> ~1.2s).
    if (isQwen3) {
      messages.push({ role: 'assistant', content: '<think>\n\n</think>\n' });
    }
    const stepAc = new AbortController();
    const onParentAbort = () => stepAc.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });
    const timeout = setTimeout(() => stepAc.abort(), 14_000);
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        signal: stepAc.signal,
        body: JSON.stringify({
          model: config.ollamaModel,
          stream: false,
          keep_alive: '10m',
          options: { temperature: 0.1, num_predict: 140 },
          messages,
        }),
      });
    } catch (err) {
      if (stepAc.signal.aborted && !signal.aborted) {
        throw new Error(`本机模型「${config.ollamaModel}」响应超时（>14s），请重试或换更轻的 2B 模型`);
      }
      throw new Error(
        `未检测到本地 Ollama 服务 (${config.ollamaUrl})。请先点 ⚙ 一键配好 Ollama，或切到云端小模型 API。`,
      );
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onParentAbort);
    }
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      if (resp.status === 404 || /not found/i.test(body)) {
        throw new Error(`本地 Ollama 尚未拉取模型「${config.ollamaModel}」，请点 ⚙ 一键拉取`);
      }
      throw new Error(`Ollama 调用失败 (HTTP ${resp.status})：${body.slice(0, 140)}`);
    }
    const json = (await resp.json()) as { message?: { content?: string } };
    return json.message?.content || '';
  }

  // OpenAI-compatible fast vision API (Qwen-VL-Flash, Gemini Flash OpenAI compat, GLM-4V-Flash, GPT-4o-mini, LM Studio...)
  if (!config.apiKey && !/^https?:\/\/(127\.0\.0\.1|localhost)/i.test(config.apiBaseUrl)) {
    throw new Error('请先点右上角 ⚙ 填入云端小模型 API Key（或切回本地 Ollama 离线模型）。');
  }
  const base = config.apiBaseUrl.replace(/\/$/, '');
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    },
    signal,
    body: JSON.stringify({
      model: config.apiModel,
      temperature: 0.1,
      max_tokens: 240,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: `data:${imageMime};base64,${imageBase64}` } },
          ],
        },
      ],
    }),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`小模型 API 调用失败 (HTTP ${resp.status})：${body.slice(0, 160)}`);
  }
  const json = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return json.choices?.[0]?.message?.content || '';
}

function buildSystemPrompt(mode: DesktopPilotMode): string {
  const modeRule =
    mode === 'guide'
      ? '【仅引导模式】：只能输出 action="annotate"（标出目标）或 "done"，禁止 click/type/hotkey。'
      : '【执行模式】：若控件表有匹配项优先填 ref（如 "d5"）；否则直接看图给 0~1000 归一化坐标 x,y 执行 click/type/hotkey/scroll/focus。单步完成后设 done=true。';

  return `你是极速桌面助手 Skydive。只输出一个紧凑 JSON，不要任何解释。
${modeRule}
重要坐标规范：x 和 y 必须使用 0~1000 归一化比例（左上角 0,0，中心 500,500，右下角 1000,1000）。

JSON 模板：
{"say":"15字内简短口语","action":"annotate|click|double_click|right_click|type|hotkey|scroll|focus|done","ref":"","x":500,"y":500,"label":"短标注","text":"","submit":false,"keys":"","dy":480,"target":"","done":true}`;
}

function formatCompactUiList(elements: DesktopUiElement[], screenW: number, screenH: number): string {
  if (elements.length === 0) return '（无控件表，请直接看图输出 0~1000 归一化坐标 x,y）';
  return elements
    .slice(0, 30)
    .map((e) => {
      const nx = Math.round((e.cx / Math.max(1, screenW)) * 1000);
      const ny = Math.round((e.cy / Math.max(1, screenH)) * 1000);
      return `[${e.ref}] ${e.role} "${e.name || ''}" (${nx},${ny})`;
    })
    .join('\n');
}

function scaleCoordToScreen(
  decision: SkydiveActionDecision,
  frameW: number,
  frameH: number,
  screenW: number,
  screenH: number,
): { x?: number; y?: number; width?: number; height?: number } {
  if (decision.x === undefined || decision.y === undefined) return {};
  // Qwen3-VL / MAI-UI / UI-TARS natively ground in 0..1000 normalized space
  if (decision.x >= 0 && decision.x <= 1000 && decision.y >= 0 && decision.y <= 1000) {
    return {
      x: Math.round((decision.x / 1000) * screenW),
      y: Math.round((decision.y / 1000) * screenH),
      width: decision.width ? Math.round((decision.width / 1000) * screenW) : undefined,
      height: decision.height ? Math.round((decision.height / 1000) * screenH) : undefined,
    };
  }
  const sx = screenW / Math.max(1, frameW);
  const sy = screenH / Math.max(1, frameH);
  return {
    x: Math.round(decision.x * sx),
    y: Math.round(decision.y * sy),
    width: decision.width ? Math.round(decision.width * sx) : undefined,
    height: decision.height ? Math.round(decision.height * sy) : undefined,
  };
}

export async function runSkydiveTurn(input: {
  command: string;
  mode?: DesktopPilotMode;
}): Promise<SkydiveRunState> {
  const command = input.command.trim();
  if (!command) {
    throw new Error('请先说出或输入指令');
  }

  // Cancel any previous in-flight Skydive loop cleanly
  if (activeAbort) activeAbort.abort();
  const ac = new AbortController();
  activeAbort = ac;

  const t0 = Date.now();
  const cfg = loadSkydiveConfig();
  const mode = input.mode || getDesktopMode();
  const modelLabel = cfg.backend === 'ollama' ? cfg.ollamaModel : cfg.apiModel;

  // 0. Opensky sub-300ms local fast-path router (0 model tokens!)
  const fast = await tryLocalVoiceFastPath(command);
  if (fast.matched) {
    const doneState: SkydiveRunState = {
      phase: fast.ok === false ? 'error' : 'done',
      step: 1,
      maxSteps: 1,
      statusText: fast.ok === false ? '安全模式拦截' : '⚡ 本地直达完成',
      replyText: fast.message || '已完成',
      modelUsed: '本地快通',
      latencyMs: Date.now() - t0,
      fastPath: true,
      ...(fast.ok === false ? { error: fast.message } : {}),
    };
    setRunState(doneState);
    if (activeAbort === ac) activeAbort = null;
    return doneState;
  }

  if (mode === 'off') {
    const offState: SkydiveRunState = {
      phase: 'error',
      step: 0,
      maxSteps: cfg.maxSteps,
      statusText: '桌面领航已关闭',
      replyText: '请先切换为「仅引导 / 确认执行 / 接管」模式。',
      error: '桌面领航当前已关闭',
    };
    setRunState(offState);
    if (activeAbort === ac) activeAbort = null;
    return offState;
  }

  const history: string[] = [];
  const maxSteps = mode === 'guide' ? 1 : cfg.maxSteps;
  const callVlm = customVlmCaller || defaultVlmCaller;

  try {
    for (let step = 1; step <= maxSteps; step++) {
      if (ac.signal.aborted) break;

      setRunState({
        phase: 'seeing',
        step,
        maxSteps,
        statusText: step === 1 ? '正在看屏幕…' : `第 ${step} 步：检查屏幕变化…`,
        modelUsed: modelLabel,
        fastPath: false,
        error: undefined,
      });

      // Fast parallel perception: 960px JPEG cuts VLM visual tokens by ~3.5x;
      // hard 1.1s race cap on UIA prevents heavy Chromium/Electron windows from stalling 18s!
      const fastUiTree = Promise.race([
        runDirectDesktopUiTree(undefined, 30).catch(() => ({ windowTitle: '', elements: [] as DesktopUiElement[] })),
        new Promise<{ windowTitle: string; elements: DesktopUiElement[] }>((resolve) =>
          setTimeout(() => resolve({ windowTitle: '', elements: [] }), 1100),
        ),
      ]);

      const [frame, uiTree] = await Promise.all([
        runDirectDesktopCompactFrame(960, 70),
        fastUiTree,
      ]);

      if (ac.signal.aborted) break;

      setRunState({
        phase: 'thinking',
        step,
        maxSteps,
        statusText: `${modelLabel} 决策中…`,
      });

      const userPrompt = [
        `用户指令：${command}`,
        `窗口：${uiTree.windowTitle || '当前桌面'}`,
        history.length > 0 ? `已完成：\n${history.join('\n')}` : '',
        `控件表（坐标均为 0~1000）：\n${formatCompactUiList(uiTree.elements, frame.screenWidth, frame.screenHeight)}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const rawReply = await callVlm({
        config: cfg,
        systemPrompt: buildSystemPrompt(mode),
        userPrompt,
        imageBase64: frame.imageBase64,
        imageMime: frame.imageMime,
        signal: ac.signal,
      });

      if (ac.signal.aborted) break;

      let decision: SkydiveActionDecision;
      try {
        decision = parseDecisionJson(rawReply);
      } catch {
        decision = { action: 'done', say: rawReply.trim().slice(0, 80) || '我看完了当前屏幕。', done: true };
      }

      const say = decision.say || decision.label || '正在处理';
      const scaled = scaleCoordToScreen(decision, frame.frameWidth, frame.frameHeight, frame.screenWidth, frame.screenHeight);

      if (decision.action === 'done' || decision.action === 'ask') {
        const finalState: SkydiveRunState = {
          phase: 'done',
          step,
          maxSteps,
          statusText: '已完成',
          replyText: say,
          modelUsed: modelLabel,
          latencyMs: Date.now() - t0,
        };
        setRunState(finalState);
        return finalState;
      }

      setRunState({
        phase: mode === 'assist' && decision.action !== 'annotate' ? 'confirm' : 'acting',
        step,
        maxSteps,
        statusText: mode === 'assist' && decision.action !== 'annotate' ? `等待确认：${say}` : say,
        replyText: say,
      });

      let outcomeText = '';
      let actionError = false;

      if (decision.action === 'annotate' || mode === 'guide') {
        const el = decision.ref ? uiTree.elements.find((e) => e.ref === decision.ref) : undefined;
        const aw = el ? el.bounds.width : (scaled.width ?? 120);
        const ah = el ? el.bounds.height : (scaled.height ?? 42);
        const ax = el ? el.bounds.x : scaled.x !== undefined ? Math.max(0, Math.round(scaled.x - aw / 2)) : undefined;
        const ay = el ? el.bounds.y : scaled.y !== undefined ? Math.max(0, Math.round(scaled.y - ah / 2)) : undefined;
        if (ax !== undefined && ay !== undefined) {
          addDesktopAnnotation({
            x: ax,
            y: ay,
            width: aw,
            height: ah,
            label: decision.label || say,
            step,
            kind: 'guide',
            actor: modelLabel,
            durationMs: 10_000,
          });
          outcomeText = `已标出位置「${decision.label || say}」`;
        } else {
          outcomeText = say;
        }
        const guideDone: SkydiveRunState = {
          phase: 'done',
          step,
          maxSteps,
          statusText: '已在屏幕标出指引',
          replyText: say,
          modelUsed: modelLabel,
          latencyMs: Date.now() - t0,
        };
        setRunState(guideDone);
        return guideDone;
      }

      if (decision.action === 'click' || decision.action === 'double_click' || decision.action === 'right_click') {
        const r = await callDesktopTool(
          'desktop_click',
          {
            ...(decision.ref ? { ref: decision.ref } : {}),
            ...(scaled.x !== undefined && scaled.y !== undefined ? { x: scaled.x, y: scaled.y } : {}),
            button: decision.action === 'right_click' ? 'right' : 'left',
            doubleClick: decision.action === 'double_click',
            label: decision.label || say,
          },
          modelLabel,
        );
        actionError = Boolean(r.isError);
        outcomeText = r.content[0]?.type === 'text' ? r.content[0].text : '';
      } else if (decision.action === 'type') {
        const r = await callDesktopTool(
          'desktop_type',
          { text: decision.text || '', submit: decision.submit === true },
          modelLabel,
        );
        actionError = Boolean(r.isError);
        outcomeText = r.content[0]?.type === 'text' ? r.content[0].text : '';
      } else if (decision.action === 'hotkey') {
        const r = await callDesktopTool('desktop_hotkey', { keys: decision.keys || 'Enter' }, modelLabel);
        actionError = Boolean(r.isError);
        outcomeText = r.content[0]?.type === 'text' ? r.content[0].text : '';
      } else if (decision.action === 'scroll') {
        const r = await callDesktopTool('desktop_scroll', { dy: decision.dy ?? 420 }, modelLabel);
        actionError = Boolean(r.isError);
        outcomeText = r.content[0]?.type === 'text' ? r.content[0].text : '';
      } else if (decision.action === 'focus') {
        const r = await callDesktopTool('desktop_focus_window', { target: decision.target || '' }, modelLabel);
        actionError = Boolean(r.isError);
        outcomeText = r.content[0]?.type === 'text' ? r.content[0].text : '';
      }

      history.push(`步骤 ${step}: ${decision.action} -> ${outcomeText}`);

      if (actionError) {
        const errState: SkydiveRunState = {
          phase: 'error',
          step,
          maxSteps,
          statusText: '已停止',
          replyText: outcomeText || '操作未执行',
          modelUsed: modelLabel,
          latencyMs: Date.now() - t0,
          error: outcomeText || '操作未执行',
        };
        setRunState(errState);
        return errState;
      }

      if (decision.done || step === maxSteps) {
        const doneState: SkydiveRunState = {
          phase: 'done',
          step,
          maxSteps,
          statusText: '已完成',
          replyText: say,
          modelUsed: modelLabel,
          latencyMs: Date.now() - t0,
        };
        setRunState(doneState);
        return doneState;
      }

      // Brief settle wait so the OS UI finishes repainting before next screenshot
      await new Promise((r) => setTimeout(r, 380));
    }

    return getSkydiveRunState();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const errState: SkydiveRunState = {
      phase: 'error',
      step: runState.step,
      maxSteps,
      statusText: '执行出错',
      replyText: msg,
      modelUsed: modelLabel,
      latencyMs: Date.now() - t0,
      error: msg,
    };
    setRunState(errState);
    return errState;
  } finally {
    if (activeAbort === ac) activeAbort = null;
  }
}
