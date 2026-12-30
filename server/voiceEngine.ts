// Local-first Voice Engine for Skydive Desktop Pilot:
// - Offline Windows System.Speech Recognition (SetInputToWaveFile on 16kHz PCM WAV, zero cloud upload)
// - Optional OpenAI-compatible Whisper transcription endpoint when configured by the user
// - Local Windows System.Speech.Synthesis TTS fallback + capability probing
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  addDesktopAnnotation,
  callDesktopTool,
  clearDesktopAnnotations,
  emergencyStopDesktop,
  runDirectDesktopUiTree,
} from './desktopPilot.js';

const execFileAsync = promisify(execFile);

export type VoiceSttEngine = 'auto' | 'windows_offline' | 'web_speech' | 'whisper';

export interface VoiceSettings {
  sttEngine: VoiceSttEngine;
  lang: string;
  ttsEnabled: boolean;
  autoSend: boolean;
  whisperBaseUrl?: string;
  whisperModel?: string;
  whisperApiKey?: string;
}

export interface VoiceCapabilities {
  windowsOffline: boolean;
  recognizers: Array<{ culture: string; name: string }>;
  voices: Array<{ culture: string; name: string }>;
  whisperConfigured: boolean;
  platform: string;
  voiceHotkey: string;
}

let cachedCaps: VoiceCapabilities | null = null;
let settings: VoiceSettings = {
  sttEngine: 'auto',
  lang: 'zh-CN',
  ttsEnabled: true,
  autoSend: true,
};

async function runPsEncoded(script: string, timeoutMs = 18_000): Promise<string> {
  if (process.platform !== 'win32') {
    throw new Error('Windows 离线语音引擎仅支持 Windows 系统。');
  }
  const prelude = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
`;
  const tmpPs = path.join(os.tmpdir(), `rinne-voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.ps1`);
  fs.writeFileSync(tmpPs, `\uFEFF${prelude}\n${script}`, 'utf8');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmpPs],
      { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    );
    return stdout.trim();
  } finally {
    try {
      if (fs.existsSync(tmpPs)) fs.unlinkSync(tmpPs);
    } catch {}
  }
}

export function getVoiceSettings(): VoiceSettings {
  return {
    ...settings,
    ...(settings.whisperApiKey ? { whisperApiKey: '••••••••' } : {}),
  };
}

export function updateVoiceSettings(patch: Partial<VoiceSettings>): VoiceSettings {
  if (patch.sttEngine === 'auto' || patch.sttEngine === 'windows_offline' || patch.sttEngine === 'web_speech' || patch.sttEngine === 'whisper') {
    settings.sttEngine = patch.sttEngine;
  }
  if (typeof patch.lang === 'string' && patch.lang.trim()) {
    settings.lang = patch.lang.trim().slice(0, 16);
  }
  if (typeof patch.ttsEnabled === 'boolean') settings.ttsEnabled = patch.ttsEnabled;
  if (typeof patch.autoSend === 'boolean') settings.autoSend = patch.autoSend;
  if (typeof patch.whisperBaseUrl === 'string') settings.whisperBaseUrl = patch.whisperBaseUrl.trim() || undefined;
  if (typeof patch.whisperModel === 'string') settings.whisperModel = patch.whisperModel.trim() || undefined;
  if (typeof patch.whisperApiKey === 'string' && patch.whisperApiKey.trim() && !patch.whisperApiKey.includes('••••')) {
    settings.whisperApiKey = patch.whisperApiKey.trim();
  }
  return getVoiceSettings();
}

export async function detectVoiceCapabilities(force = false): Promise<VoiceCapabilities> {
  if (cachedCaps && !force) {
    return {
      ...cachedCaps,
      whisperConfigured: Boolean(settings.whisperBaseUrl && settings.whisperApiKey),
    };
  }
  if (process.platform !== 'win32') {
    cachedCaps = {
      windowsOffline: false,
      recognizers: [],
      voices: [],
      whisperConfigured: Boolean(settings.whisperBaseUrl && settings.whisperApiKey),
      platform: process.platform,
      voiceHotkey: 'Alt+Space',
    };
    return cachedCaps;
  }
  try {
    const out = await runPsEncoded(`
Add-Type -AssemblyName System.Speech
$recs = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | ForEach-Object {
  [PSCustomObject]@{ culture = $_.Culture.Name; name = $_.Name }
})
$voices = @((New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object {
  [PSCustomObject]@{ culture = $_.VoiceInfo.Culture.Name; name = $_.VoiceInfo.Name }
})
[PSCustomObject]@{ recognizers = $recs; voices = $voices } | ConvertTo-Json -Depth 4 -Compress
`, 10_000);
    const parsed = JSON.parse(out || '{}') as {
      recognizers?: Array<{ culture: string; name: string }>;
      voices?: Array<{ culture: string; name: string }>;
    };
    const recognizers = Array.isArray(parsed.recognizers) ? parsed.recognizers : [];
    const voices = Array.isArray(parsed.voices) ? parsed.voices : [];
    cachedCaps = {
      windowsOffline: recognizers.length > 0,
      recognizers,
      voices,
      whisperConfigured: Boolean(settings.whisperBaseUrl && settings.whisperApiKey),
      platform: process.platform,
      voiceHotkey: 'Alt+Space',
    };
    return cachedCaps;
  } catch {
    cachedCaps = {
      windowsOffline: false,
      recognizers: [],
      voices: [],
      whisperConfigured: Boolean(settings.whisperBaseUrl && settings.whisperApiKey),
      platform: process.platform,
      voiceHotkey: 'Alt+Space',
    };
    return cachedCaps;
  }
}

export async function transcribeWithWindowsOffline(wavBuffer: Buffer, preferredLang?: string): Promise<string> {
  if (wavBuffer.length < 44 || wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF') {
    throw new Error('音频数据格式无效（需要 PCM WAV 格式）');
  }
  const tmpWav = path.join(os.tmpdir(), `rinne-stt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`);
  fs.writeFileSync(tmpWav, wavBuffer);
  const wavB64 = Buffer.from(tmpWav, 'utf8').toString('base64');
  const langB64 = Buffer.from(preferredLang || settings.lang || 'zh-CN', 'utf8').toString('base64');
  try {
    const out = await runPsEncoded(`
Add-Type -AssemblyName System.Speech
$wavPath = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${wavB64}'))
$wantedLang = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${langB64}'))
$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
if ($installed.Count -eq 0) { throw "未检测到系统离线语音识别包" }

$picked = $installed | Where-Object { $_.Culture.Name -ieq $wantedLang } | Select-Object -First 1
if (-not $picked) {
  $prefix = $wantedLang.Split('-')[0]
  $picked = $installed | Where-Object { $_.Culture.Name.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
}
if (-not $picked) { $picked = $installed[0] }

$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($picked)
$engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
$engine.SetInputToWaveFile($wavPath)

$chunks = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt 24; $i++) {
  $res = $engine.Recognize()
  if ($null -eq $res) { break }
  $t = ($res.Text -as [string])
  if ($t -and $t.Trim()) { [void]$chunks.Add($t.Trim()) }
}
$engine.Dispose()
[PSCustomObject]@{ text = ($chunks -join ' '); culture = $picked.Culture.Name } | ConvertTo-Json -Compress
`, 20_000);
    const parsed = JSON.parse(out || '{}') as { text?: string };
    return (parsed.text || '').trim();
  } finally {
    try {
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    } catch {
      // ignore cleanup error
    }
  }
}

export async function transcribeWithWhisperApi(wavBuffer: Buffer, lang?: string): Promise<string> {
  const baseUrl = settings.whisperBaseUrl?.replace(/\/$/, '');
  const apiKey = settings.whisperApiKey;
  if (!baseUrl || !apiKey) {
    throw new Error('尚未配置 Whisper API 地址或密钥');
  }
  const url = baseUrl.endsWith('/audio/transcriptions') ? baseUrl : `${baseUrl}/audio/transcriptions`;
  const form = new FormData();
  const blob = new Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' });
  form.append('file', blob, 'voice.wav');
  form.append('model', settings.whisperModel || 'whisper-1');
  const shortLang = (lang || settings.lang || 'zh-CN').split('-')[0];
  if (shortLang) form.append('language', shortLang);

  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`Whisper 转写失败 (HTTP ${resp.status}): ${errBody.slice(0, 140)}`);
  }
  const json = (await resp.json()) as { text?: string };
  return (json.text || '').trim();
}

export async function transcribeVoiceWav(
  wavBuffer: Buffer,
  options?: { lang?: string; engine?: VoiceSttEngine },
): Promise<{ text: string; engineUsed: string }> {
  const enginePref = options?.engine || settings.sttEngine;
  const whisperReady = Boolean(settings.whisperBaseUrl && settings.whisperApiKey);

  if (enginePref === 'whisper' || (enginePref === 'auto' && whisperReady)) {
    const text = await transcribeWithWhisperApi(wavBuffer, options?.lang);
    return { text, engineUsed: 'whisper' };
  }

  const text = await transcribeWithWindowsOffline(wavBuffer, options?.lang);
  return { text, engineUsed: 'windows_offline' };
}

export function buildSkydiveVoicePrompt(transcript: string, mode: string): string {
  const modeHint =
    mode === 'guide'
      ? '当前桌面领航处于【仅引导（只看不点）】模式：请先用 desktop_screenshot / desktop_ui_tree 查看用户屏幕，再用 desktop_annotate 在屏幕上画出清晰的高亮指引框，并用 1~3 句简洁口语回答（方便语音播报），切勿点击或输入。'
      : mode === 'assist'
        ? '当前桌面领航处于【确认执行】模式：请先看屏/读控件树定位目标，再发起 desktop_click / desktop_type 等操作（系统会自动弹窗让用户确认），并用简洁口语反馈进度。'
        : mode === 'auto'
          ? '当前桌面领航处于【连续接管】模式：请先看屏/读控件树，直接分步操作桌面完成用户语音指令，并用 1~3 句简洁口语汇报结果。'
          : '桌面领航当前已关闭，请直接用简洁口语回复用户问题；若需要操控桌面请提醒用户在顶栏打开桌面领航。';
  return `[Skydive 语音指令]\n用户口述：${transcript.trim()}\n\n（${modeHint}）`;
}

/**
 * Opensky-inspired Set-of-Mark numbered controls overlay:
 * Inspects interactive Windows UIA controls and draws numbered badges (1..16)
 * so the user can say "点 3 号" / "click 5" for sub-300ms exact targeting.
 */
export async function showNumberedDesktopControls(windowTitle?: string, maxBadges = 16): Promise<{
  windowTitle: string;
  count: number;
}> {
  const tree = await runDirectDesktopUiTree(windowTitle, Math.max(8, Math.min(24, maxBadges)));
  clearDesktopAnnotations();
  const capped = tree.elements.slice(0, maxBadges);
  capped.forEach((el, idx) => {
    addDesktopAnnotation({
      x: el.bounds.x,
      y: el.bounds.y,
      width: el.bounds.width,
      height: el.bounds.height,
      label: el.name ? el.name.slice(0, 18) : el.role,
      step: idx + 1,
      kind: 'guide',
      actor: '编号指引',
      durationMs: 18_000,
    });
  });
  return { windowTitle: tree.windowTitle, count: capped.length };
}

function parseChineseOrArabicNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const map: Record<string, number> = {
    零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  if (trimmed in map) return map[trimmed];
  if (trimmed.startsWith('十') && trimmed.length === 2 && trimmed[1] in map) return 10 + map[trimmed[1]];
  if (trimmed.length === 2 && trimmed[1] === '十' && trimmed[0] in map) return map[trimmed[0]] * 10;
  if (trimmed.length === 3 && trimmed[1] === '十' && trimmed[0] in map && trimmed[2] in map) {
    return map[trimmed[0]] * 10 + map[trimmed[2]];
  }
  return null;
}

export interface FastPathResult {
  matched: boolean;
  ok?: boolean;
  message?: string;
}

/**
 * Opensky-inspired Local Voice Fast-Path Router (<300ms, 0 LLM tokens).
 * Handles common desktop actions (scroll, numbered click, show numbers, hotkeys,
 * window focus, clear overlay, emergency stop) directly via Desktop Pilot while
 * still honoring guide / assist / auto safety gates.
 */
export async function tryLocalVoiceFastPath(transcript: string): Promise<FastPathResult> {
  const raw = transcript.trim();
  const clean = raw.replace(/[。，！？.,!?]+$/g, '').trim();
  const lower = clean.toLowerCase();

  // 1. Emergency stop
  if (/^(急停|紧急停止|暂停操控|停下|emergency stop|stop pilot)$/i.test(clean)) {
    emergencyStopDesktop('语音指令触发急停');
    return { matched: true, ok: true, message: '已急停接管并暂停桌面操控。' };
  }

  // 2. Clear annotations / hide numbers
  if (/^(清除高亮|清除标注|隐藏编号|关闭标注|取消高亮|clear annotations?|hide numbers?)$/i.test(clean)) {
    clearDesktopAnnotations();
    return { matched: true, ok: true, message: '已清除屏幕高亮与编号。' };
  }

  // 3. Show numbered controls (Set-of-Mark)
  if (/^(显示编号|标出按钮|标出控件|编号模式|给按钮编号|show numbers?|number controls?)$/i.test(clean)) {
    const res = await showNumberedDesktopControls();
    return {
      matched: true,
      ok: true,
      message: res.count > 0
        ? `已为「${res.windowTitle || '当前窗口'}」标出 ${res.count} 个编号控件，直接说「点 3 号」即可操作。`
        : '当前窗口未检测到原生 UIA 控件，可以直接口述让 AI 看屏定位。',
    };
  }

  // 4. Numbered click: "点 3 号", "点击第 5 个", "双击 2 号", "click 4"
  const numMatch =
    clean.match(/^(双击|右键点击|右键点|点击|点)\s*第?\s*([0-9一二两三四五六七八九十]+)\s*[号个]?$/) ||
    lower.match(/^(double\s+click|right\s+click|click)\s+#?(\d+)$/);
  if (numMatch) {
    const verb = numMatch[1];
    const idx = parseChineseOrArabicNumber(numMatch[2]);
    if (idx && idx >= 1 && idx <= 120) {
      const ref = `d${idx}`;
      const doubleClick = /双击|double/i.test(verb);
      const button = /右键|right/i.test(verb) ? 'right' : 'left';
      const toolRes = await callDesktopTool('desktop_click', { ref, button, doubleClick }, '语音快通');
      const txt = toolRes.content[0]?.type === 'text' ? toolRes.content[0].text : '';
      return { matched: true, ok: !toolRes.isError, message: txt || `已触发 ${ref}` };
    }
  }

  // 5. Scroll down / up
  if (/^(往下滚|向下滚|往下滑|向下滚动|下一页|scroll down)$/i.test(clean)) {
    const r = await callDesktopTool('desktop_scroll', { dy: 480 }, '语音快通');
    return { matched: true, ok: !r.isError, message: r.content[0]?.type === 'text' ? r.content[0].text : '已向下滚动' };
  }
  if (/^(往上滚|向上滚|往上滑|向上滚动|上一页|scroll up)$/i.test(clean)) {
    const r = await callDesktopTool('desktop_scroll', { dy: -480 }, '语音快通');
    return { matched: true, ok: !r.isError, message: r.content[0]?.type === 'text' ? r.content[0].text : '已向上滚动' };
  }

  // 6. Focus window: "切到 Edge", "切换窗口 微信", "focus vscode"
  const focusMatch =
    clean.match(/^(?:切到|切换到|切换窗口|打开窗口|聚焦)\s*(.+)$/) ||
    clean.match(/^(?:focus|switch to)\s+(.+)$/i);
  if (focusMatch && focusMatch[1].trim().length >= 2) {
    const r = await callDesktopTool('desktop_focus_window', { target: focusMatch[1].trim() }, '语音快通');
    return { matched: true, ok: !r.isError, message: r.content[0]?.type === 'text' ? r.content[0].text : '已切换窗口' };
  }

  // 7. Common shortcuts
  const hotkeyMap: Array<[RegExp, string, string]> = [
    [/^(按?回车|确认回车|press enter|enter)$/i, 'Enter', '回车'],
    [/^(按?esc|按取消|escape)$/i, 'Escape', 'Esc'],
    [/^(复制|copy)$/i, 'Ctrl+C', '复制 (Ctrl+C)'],
    [/^(粘贴|paste)$/i, 'Ctrl+V', '粘贴 (Ctrl+V)'],
    [/^(撤销|undo)$/i, 'Ctrl+Z', '撤销 (Ctrl+Z)'],
    [/^(保存|save)$/i, 'Ctrl+S', '保存 (Ctrl+S)'],
    [/^(刷新页面|刷新|refresh|reload)$/i, 'F5', '刷新 (F5)'],
    [/^(后退|返回上一页|go back)$/i, 'Alt+Left', '返回 (Alt+Left)'],
  ];
  for (const [re, keys, label] of hotkeyMap) {
    if (re.test(clean)) {
      const r = await callDesktopTool('desktop_hotkey', { keys }, '语音快通');
      return {
        matched: true,
        ok: !r.isError,
        message: r.content[0]?.type === 'text' ? r.content[0].text : `已执行${label}`,
      };
    }
  }

  return { matched: false };
}
