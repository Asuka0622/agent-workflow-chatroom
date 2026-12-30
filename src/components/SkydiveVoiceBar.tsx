import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUp,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Play,
  Radio,
  RefreshCw,
  Settings2,
  Square,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { speakAloud, stopSpeaking, useSkydiveVoice } from '../hooks/useSkydiveVoice';
import type { DesktopPilotMode, DesktopPilotStatus } from './DesktopPilotPanel';
import { useI18n } from '../i18n';

interface SkydiveConfig {
  backend: 'ollama' | 'openai_compat';
  ollamaUrl: string;
  ollamaModel: string;
  apiBaseUrl: string;
  apiModel: string;
  apiKey?: string;
  hasApiKey?: boolean;
  maxSteps: number;
  ttsEnabled: boolean;
}

interface SkydiveRunState {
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

interface SkydivePreset {
  id: string;
  label: string;
  size: string;
  note: string;
  pullCmd: string;
}

interface OllamaSetupProgress {
  active: boolean;
  stage: 'idle' | 'installing' | 'starting' | 'pulling' | 'done' | 'error';
  model?: string;
  message: string;
  percent?: number;
  error?: string;
}

interface OllamaInfo {
  installed: boolean;
  running: boolean;
  models: Array<{ name: string; sizeGb: string }>;
  setupTask?: OllamaSetupProgress;
}

interface SkydiveVoiceBarProps {
  /** When true, renders as an in-app bottom floating pill inside the main window instead of a standalone frameless window */
  inline?: boolean;
  onCloseInline?: () => void;
}

/**
 * Ultra-minimal Opensky / Skydive Floating Liquid Glass Voice Pill.
 * - Zero debug buttons or sidebars
 * - One orb to speak -> Listen -> Auto-See -> Small-Model Decide -> Act + Voice Reply
 * - Inline 1-click confirmation strip in Confirm mode
 * - Hidden compact gear drawer for picking local Ollama small VLM (qwen3-vl:2b / MAI-UI-2B) or cloud Flash VLM
 */
export const SkydiveVoiceBar: React.FC<SkydiveVoiceBarProps> = ({ inline = false, onCloseInline }) => {
  const { tr } = useI18n();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<DesktopPilotMode>('guide');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [liveCallMode, setLiveCallMode] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [status, setStatus] = useState<DesktopPilotStatus | null>(null);
  const [runState, setRunState] = useState<SkydiveRunState>({
    phase: 'idle',
    step: 0,
    maxSteps: 5,
    statusText: '',
    replyText: '',
  });
  const [config, setConfig] = useState<SkydiveConfig | null>(null);
  const [ollamaInfo, setOllamaInfo] = useState<OllamaInfo>({
    installed: false,
    running: false,
    models: [],
  });
  const [ollamaSetup, setOllamaSetup] = useState<OllamaSetupProgress>({
    active: false,
    stage: 'idle',
    message: '',
  });
  const [presets, setPresets] = useState<SkydivePreset[]>([]);
  const [savingCfg, setSavingCfg] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState('');

  useEffect(() => {
    if (inline) return;
    document.documentElement.classList.add('skydive-bar-root');
    document.body.classList.add('skydive-bar-root');
    return () => {
      document.documentElement.classList.remove('skydive-bar-root');
      document.body.classList.remove('skydive-bar-root');
    };
  }, [inline]);

  const loadConfig = useCallback(async () => {
    try {
      const [r1, r2] = await Promise.all([fetch('/api/desktop/status'), fetch('/api/skydive/config')]);
      if (r1.ok) {
        const st = (await r1.json()) as DesktopPilotStatus;
        setStatus(st);
        setMode(st.mode);
      }
      if (r2.ok) {
        const data = (await r2.json()) as {
          config?: SkydiveConfig;
          ollama?: OllamaInfo;
          presets?: SkydivePreset[];
          runState?: SkydiveRunState;
        };
        if (data.config) {
          setConfig(data.config);
          setTtsEnabled(data.config.ttsEnabled !== false);
        }
        if (data.ollama) {
          setOllamaInfo(data.ollama);
          if (data.ollama.setupTask) setOllamaSetup(data.ollama.setupTask);
        }
        if (data.presets) setPresets(data.presets);
        if (data.runState) setRunState(data.runState);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    const es = new EventSource('/api/desktop/stream');
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          status?: DesktopPilotStatus;
          skydive?: SkydiveRunState;
          ollamaSetup?: OllamaSetupProgress;
        };
        if (msg.status) {
          setStatus(msg.status);
          setMode(msg.status.mode);
        }
        if (msg.skydive) {
          setRunState(msg.skydive);
        }
        if (msg.ollamaSetup) {
          setOllamaSetup(msg.ollamaSetup);
          if (msg.ollamaSetup.stage === 'done') {
            void loadConfig();
          }
        }
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, [loadConfig]);

  // Resize frameless Electron pill cleanly when settings drawer or confirmation bar expands
  const hasPending = Boolean(status && status.pending.length > 0);
  useEffect(() => {
    if (inline) return;
    const targetH = showSettings ? 430 : hasPending ? 176 : 122;
    void window.desktopApi?.skydive?.resizeVoiceBar?.(targetH);
  }, [hasPending, inline, showSettings]);

  const hideBar = useCallback(() => {
    stopSpeaking();
    setShowSettings(false);
    if (inline) {
      onCloseInline?.();
    } else {
      void window.desktopApi?.skydive?.hideVoiceBar?.();
    }
  }, [inline, onCloseInline]);

  const isBusy =
    runState.phase === 'seeing' ||
    runState.phase === 'thinking' ||
    runState.phase === 'acting' ||
    runState.phase === 'confirm';

  const voiceRef = React.useRef<{ setCapturePaused: (p: boolean) => void } | null>(null);

  const runCommand = useCallback(
    async (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      setText('');
      setShowSettings(false);
      // Pause VAD while executing & speaking TTS reply to avoid echo loops, then auto-resume live call!
      voiceRef.current?.setCapturePaused(true);
      let resumedByTts = false;
      try {
        const r = await fetch('/api/skydive/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command: cleaned, mode }),
        });
        const data = (await r.json()) as SkydiveRunState & { ok?: boolean; error?: string };
        if (!r.ok && data.error) {
          setRunState({
            phase: 'error',
            step: 0,
            maxSteps: 5,
            statusText: '执行失败',
            replyText: data.error,
            error: data.error,
          });
          return;
        }
        setRunState(data);
        if (ttsEnabled && data.replyText) {
          resumedByTts = true;
          speakAloud(data.replyText, 'zh-CN', () => {
            window.setTimeout(() => voiceRef.current?.setCapturePaused(false), 260);
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setRunState({ phase: 'error', step: 0, maxSteps: 5, statusText: '网络错误', replyText: msg, error: msg });
      } finally {
        if (!resumedByTts) {
          window.setTimeout(() => voiceRef.current?.setCapturePaused(false), 220);
        }
      }
    },
    [mode, ttsEnabled],
  );

  const stopNow = useCallback(async () => {
    stopSpeaking();
    voiceRef.current?.setCapturePaused(false);
    try {
      await fetch('/api/skydive/stop', { method: 'POST' });
    } catch {
      // ignore
    }
  }, []);

  const voice = useSkydiveVoice({
    lang: 'zh-CN',
    autoSilenceStop: true,
    continuous: liveCallMode,
    onInterim: (interim) => setText(interim),
    onTranscript: (finalText) => {
      void runCommand(finalText);
    },
  });
  voiceRef.current = voice;

  useEffect(() => {
    if (inline) return;
    const off = window.desktopApi?.skydive?.onSummon(() => {
      setText('');
      setShowSettings(false);
      void voice.start();
    });
    return off;
  }, [inline, voice]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isBusy) {
          void stopNow();
        } else {
          void voice.stop(true);
          hideBar();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hideBar, isBusy, stopNow, voice]);

  const cycleMode = async () => {
    const order: DesktopPilotMode[] = ['guide', 'assist', 'auto'];
    const next = order[(order.indexOf(mode) + 1) % order.length];
    setMode(next);
    try {
      await fetch('/api/desktop/mode', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: next }),
      });
    } catch {
      // ignore
    }
  };

  const approvePending = async (id: string, approved: boolean) => {
    try {
      await fetch(`/api/desktop/approve/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ approved }),
      });
    } catch {
      // ignore
    }
  };

  const persistConfig = async (patch: Partial<SkydiveConfig>) => {
    setSavingCfg(true);
    try {
      const r = await fetch('/api/skydive/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await r.json()) as {
        config?: SkydiveConfig;
        ollama?: OllamaInfo;
      };
      if (data.config) setConfig(data.config);
      if (data.ollama) setOllamaInfo(data.ollama);
    } finally {
      setSavingCfg(false);
    }
  };

  const triggerOllamaSetup = async (action: 'quick' | 'install' | 'start' | 'pull', model?: string) => {
    try {
      const r = await fetch('/api/skydive/ollama/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, model: model || config?.ollamaModel || 'qwen3-vl:2b' }),
      });
      const data = (await r.json()) as { setupTask?: OllamaSetupProgress };
      if (data.setupTask) setOllamaSetup(data.setupTask);
    } catch {
      // ignore
    }
  };

  const cancelSetup = async () => {
    try {
      const r = await fetch('/api/skydive/ollama/cancel', { method: 'POST' });
      const data = (await r.json()) as { setupTask?: OllamaSetupProgress };
      if (data.setupTask) setOllamaSetup(data.setupTask);
    } catch {
      // ignore
    }
  };

  const modeLabel =
    mode === 'guide'
      ? tr('仅引导', 'Guide')
      : mode === 'assist'
        ? tr('确认执行', 'Confirm')
        : mode === 'auto'
          ? tr('连续接管', 'Auto')
          : tr('关闭', 'Off');

  const activeModelName = config
    ? config.backend === 'ollama'
      ? config.ollamaModel
      : config.apiModel
    : 'qwen3-vl:2b';

  const statusLine =
    voice.error ||
    (isBusy
      ? runState.statusText
      : runState.phase === 'error'
        ? runState.error || runState.replyText
        : runState.replyText
          ? `${runState.fastPath ? '⚡ ' : ''}${runState.replyText}${runState.latencyMs ? ` · ${(runState.latencyMs / 1000).toFixed(1)}s` : ''}`
          : tr(`小模型 ${activeModelName} · Alt+Space 随时开口说`, `${activeModelName} · Alt+Space to speak`));

  const shellClass = inline ? 'skydive-inline-dock' : 'skydive-bar-shell';

  return (
    <div className={shellClass}>
      <div className="skydive-bar-stack">
        {/* Compact Hidden-by-Default Small-Model Setup Drawer */}
        {showSettings && config && (
          <div className="skydive-cfg-card">
            <div className="skydive-cfg-head">
              <span>{tr('小模型直连引擎（Opensky 架构）', 'Small-Model Direct Engine')}</span>
              <div className="skydive-cfg-tabs">
                <button
                  type="button"
                  className={config.backend === 'ollama' ? 'active' : ''}
                  onClick={() => void persistConfig({ backend: 'ollama' })}
                >
                  {tr('本地 Ollama（离线免费）', 'Local Ollama')}
                </button>
                <button
                  type="button"
                  className={config.backend === 'openai_compat' ? 'active' : ''}
                  onClick={() => void persistConfig({ backend: 'openai_compat' })}
                >
                  {tr('云端小模型 API', 'Cloud Flash API')}
                </button>
              </div>
            </div>

            {config.backend === 'ollama' ? (
              <div className="skydive-cfg-body">
                {(() => {
                  const selectedModel = config.ollamaModel || 'qwen3-vl:2b';
                  const selectedInstalled = ollamaInfo.models.some((m) =>
                    m.name.toLowerCase().startsWith(selectedModel.toLowerCase()),
                  );
                  return (
                    <>
                      <div className="skydive-ollama-bar">
                        <div className="skydive-cfg-status">
                          <span className={`skydive-dot ${ollamaInfo.running ? 'ok' : ''}`} />
                          <span>
                            {ollamaInfo.running
                              ? selectedInstalled
                                ? tr(`已就绪：${selectedModel} 可直接语音操控`, `Ready: ${selectedModel}`)
                                : tr(`Ollama 运行中（已装 ${ollamaInfo.models.length} 个模型）`, `Ollama running`)
                              : ollamaInfo.installed
                                ? tr('已检测到本机 Ollama，尚未启动服务', 'Ollama installed, not running')
                                : tr('未检测到本机 Ollama，点右侧一键自动配好', 'Ollama not installed')}
                          </span>
                        </div>
                        <div className="skydive-ollama-quick-actions">
                          {ollamaSetup.active ? (
                            <button type="button" className="skydive-quick-btn is-cancel" onClick={() => void cancelSetup()}>
                              <X size={11} />
                              <span>{tr('取消', 'Cancel')}</span>
                            </button>
                          ) : !ollamaInfo.installed ? (
                            <>
                              <button
                                type="button"
                                className="skydive-quick-btn primary"
                                onClick={() => void triggerOllamaSetup('quick', selectedModel)}
                              >
                                <Zap size={11} />
                                <span>{tr(`一键配好 Ollama + ${selectedModel}`, `1-Click Setup`)}</span>
                              </button>
                              <a
                                className="skydive-quick-btn"
                                href="https://ollama.com/download/windows"
                                target="_blank"
                                rel="noreferrer"
                                title={tr('如网络较慢可手动打开官网安装包', 'Download installer manually')}
                              >
                                <ExternalLink size={11} />
                                <span>{tr('官网下载', 'Download')}</span>
                              </a>
                            </>
                          ) : !ollamaInfo.running ? (
                            <button
                              type="button"
                              className="skydive-quick-btn primary"
                              onClick={() => void triggerOllamaSetup('start', selectedModel)}
                            >
                              <Play size={11} />
                              <span>{tr('一键启动 Ollama', 'Start Ollama')}</span>
                            </button>
                          ) : !selectedInstalled ? (
                            <button
                              type="button"
                              className="skydive-quick-btn primary"
                              onClick={() => void triggerOllamaSetup('pull', selectedModel)}
                            >
                              <Download size={11} />
                              <span>{tr(`一键拉取 ${selectedModel}`, `Pull ${selectedModel}`)}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="skydive-quick-btn icon-only"
                            title={tr('重新检测本机 Ollama 状态', 'Refresh Ollama status')}
                            onClick={() => void loadConfig()}
                          >
                            <RefreshCw size={11} />
                          </button>
                        </div>
                      </div>

                      {(ollamaSetup.active || ollamaSetup.stage === 'done' || ollamaSetup.stage === 'error') && ollamaSetup.message && (
                        <div className={`skydive-setup-progress is-${ollamaSetup.stage}`}>
                          <div className="skydive-setup-row">
                            {ollamaSetup.active && <Loader2 size={12} className="spin" />}
                            <span>{ollamaSetup.message}</span>
                          </div>
                          {typeof ollamaSetup.percent === 'number' && ollamaSetup.active && (
                            <div className="skydive-setup-track">
                              <div className="skydive-setup-fill" style={{ width: `${ollamaSetup.percent}%` }} />
                            </div>
                          )}
                        </div>
                      )}

                      <div className="skydive-preset-grid">
                        {presets.map((p) => {
                          const installed = ollamaInfo.models.some((m) => m.name.toLowerCase().startsWith(p.id.toLowerCase()));
                          const selected = config.ollamaModel === p.id;
                          return (
                            <div key={p.id} className={`skydive-preset-item ${selected ? 'selected' : ''}`}>
                              <button
                                type="button"
                                className="skydive-preset-pick"
                                onClick={() => void persistConfig({ backend: 'ollama', ollamaModel: p.id })}
                              >
                                <div className="skydive-preset-top">
                                  <strong>{p.label}</strong>
                                  <span>{p.size}</span>
                                  {installed && <em className="is-installed">{tr('已就绪', 'Ready')}</em>}
                                </div>
                                <small>{p.note}</small>
                              </button>
                              {!installed && ollamaInfo.running && !ollamaSetup.active ? (
                                <button
                                  type="button"
                                  className="skydive-copy-cmd"
                                  title={tr(`一键拉取 ${p.id}`, `Pull ${p.id}`)}
                                  onClick={() => void triggerOllamaSetup('pull', p.id)}
                                >
                                  <Download size={11} />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="skydive-copy-cmd"
                                  title={p.pullCmd}
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(p.pullCmd);
                                    setCopiedCmd(p.id);
                                    window.setTimeout(() => setCopiedCmd(''), 1800);
                                  }}
                                >
                                  {copiedCmd === p.id ? <Check size={11} /> : <Copy size={11} />}
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : (
              <div className="skydive-cfg-body">
                <div className="skydive-cfg-row">
                  <input
                    type="text"
                    placeholder="Base URL (如 https://dashscope.aliyuncs.com/compatible-mode/v1)"
                    value={config.apiBaseUrl}
                    onChange={(e) => setConfig({ ...config, apiBaseUrl: e.target.value })}
                  />
                </div>
                <div className="skydive-cfg-row two">
                  <input
                    type="text"
                    placeholder="模型名 (如 qwen-vl-flash / gemini-2.5-flash)"
                    value={config.apiModel}
                    onChange={(e) => setConfig({ ...config, apiModel: e.target.value })}
                  />
                  <input
                    type="password"
                    placeholder={config.hasApiKey ? '已保存密钥（留空不变）' : 'API Key'}
                    value={config.apiKey || ''}
                    onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                  />
                </div>
                <div className="skydive-cfg-foot">
                  <span className="skydive-hint">{tr('支持 Qwen-VL-Flash / Gemini Flash / GLM-4V-Flash / LM Studio', 'Any OpenAI-compatible VLM')}</span>
                  <button
                    type="button"
                    className="skydive-save-btn"
                    disabled={savingCfg}
                    onClick={() =>
                      void persistConfig({
                        backend: 'openai_compat',
                        apiBaseUrl: config.apiBaseUrl,
                        apiModel: config.apiModel,
                        apiKey: config.apiKey,
                      })
                    }
                  >
                    {savingCfg ? tr('保存中…', 'Saving…') : tr('保存', 'Save')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Inline 1-Click Confirmation Strip (Only when Confirm Mode awaits user OK) */}
        {status && status.pending.length > 0 && (
          <div className="skydive-confirm-strip">
            <span className="skydive-confirm-text">
              {tr('待确认：', 'Confirm: ')}
              <strong>{status.pending[0].summary}</strong>
            </span>
            <div className="skydive-confirm-btns">
              <button
                type="button"
                className="skydive-allow-btn"
                onClick={() => void approvePending(status.pending[0].id, true)}
              >
                <Check size={12} />
                {tr('允许', 'Allow')}
              </button>
              <button
                type="button"
                className="skydive-deny-btn"
                onClick={() => void approvePending(status.pending[0].id, false)}
              >
                {tr('拒绝', 'Deny')}
              </button>
            </div>
          </div>
        )}

        {/* Main Ultra-Minimal Floating Liquid Glass Pill */}
        <div
          className={`skydive-bar-capsule ${voice.isListening ? (liveCallMode ? 'is-live-call' : 'is-listening') : ''} ${isBusy ? 'is-busy' : ''}`}
        >
          <button
            type="button"
            className={`skydive-bar-orb ${voice.isListening ? (liveCallMode ? 'is-live-call' : 'is-listening') : ''} ${voice.isTranscribing || isBusy ? 'is-busy' : ''}`}
            onClick={isBusy ? () => void stopNow() : voice.toggle}
            title={
              isBusy
                ? tr('点击急停', 'Stop')
                : voice.isListening
                  ? liveCallMode
                    ? tr('正在长接听通话中，点击挂断', 'Live call active · click to hang up')
                    : tr('点击结束并执行', 'Stop & run')
                  : liveCallMode
                    ? tr('开启 Skydive 长接听（说完自动执行，无需反复点按）', 'Start hands-free live call')
                    : tr('点击说话（单次指令）', 'Speak once')
            }
          >
            {isBusy ? (
              <Square size={14} fill="currentColor" />
            ) : voice.isTranscribing ? (
              <Loader2 size={18} className="spin" />
            ) : voice.isListening ? (
              liveCallMode ? <PhoneOff size={17} /> : <MicOff size={18} />
            ) : (
              <Mic size={18} />
            )}
          </button>

          <div className="skydive-bar-center">
            <div className="skydive-bar-top">
              <input
                type="text"
                className="skydive-bar-input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && text.trim()) {
                    e.preventDefault();
                    void runCommand(text);
                  }
                }}
                placeholder={
                  voice.isListening
                    ? liveCallMode
                      ? voice.isSpeakingNow
                        ? tr('正在听你说话… 停顿即执行', 'Hearing you…')
                        : tr('长接听通话中 · 随时直接开口说…', 'Live call · speak anytime…')
                      : tr('正在聆听… 说完自动看屏执行', 'Listening…')
                    : voice.isTranscribing
                      ? tr('正在识别语音…', 'Transcribing…')
                      : tr('点左侧麦克风开启长接听，或直接打字…', 'Tap mic for live call, or type…')
                }
              />
              {voice.isListening && (
                <div className={`skydive-wave ${voice.isSpeakingNow ? 'is-active' : ''}`} aria-hidden="true">
                  {voice.levels.map((lv, i) => (
                    <span key={i} style={{ transform: `scaleY(${lv.toFixed(2)})` }} />
                  ))}
                </div>
              )}
            </div>
            <div className="skydive-bar-meta">
              <button type="button" className={`skydive-mode-pill is-${mode}`} onClick={cycleMode}>
                <span className="dot" />
                {modeLabel}
              </button>
              <button
                type="button"
                className={`skydive-mini-btn ${liveCallMode ? 'active' : ''}`}
                onClick={() => {
                  if (voice.isListening) void voice.stop(true);
                  setLiveCallMode((v) => !v);
                }}
                title={tr('长接听：点一次麦克风持续待命，每说完一句自动看屏执行并继续听下一句', 'Continuous hands-free voice call mode')}
              >
                <Radio size={11} />
                <span>{liveCallMode ? tr('长接听', 'Live') : tr('单次', 'Once')}</span>
              </button>
              <button
                type="button"
                className={`skydive-mini-btn ${ttsEnabled ? 'active' : ''}`}
                onClick={() => {
                  const next = !ttsEnabled;
                  setTtsEnabled(next);
                  if (!next) stopSpeaking();
                  void persistConfig({ ttsEnabled: next });
                }}
                title={tr('语音播报', 'Voice reply')}
              >
                {ttsEnabled ? <Volume2 size={12} /> : <VolumeX size={12} />}
              </button>
              <span className={`skydive-hint ${runState.phase === 'error' ? 'is-err' : ''}`} title={statusLine}>
                {statusLine}
              </span>
            </div>
          </div>

          <div className="skydive-bar-actions">
            {text.trim() && !isBusy && (
              <button
                type="button"
                className="skydive-send-btn"
                onClick={() => void runCommand(text)}
                title={tr('执行', 'Run')}
              >
                <ArrowUp size={15} />
              </button>
            )}
            <button
              type="button"
              className={`skydive-close-btn ${showSettings ? 'active' : ''}`}
              onClick={() => {
                setShowSettings((v) => !v);
                void loadConfig();
              }}
              title={tr('切换小模型（Ollama / 云端 Flash）', 'Small model settings')}
            >
              <Settings2 size={14} />
            </button>
            <button
              type="button"
              className="skydive-close-btn"
              onClick={() => {
                void voice.stop(true);
                hideBar();
              }}
              title={tr('收起 (Esc)', 'Hide (Esc)')}
            >
              <X size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
