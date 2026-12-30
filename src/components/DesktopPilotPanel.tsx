import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  Check,
  Crosshair,
  ExternalLink,
  Eye,
  Hand,
  Hash,
  Layers,
  Loader2,
  Mic,
  MicOff,
  Monitor,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n';
import { speakAloud, stopSpeaking, useSkydiveVoice } from '../hooks/useSkydiveVoice';

export type DesktopPilotMode = 'off' | 'guide' | 'assist' | 'auto';

interface DesktopAnnotation {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  step?: number;
  kind: 'guide' | 'pending' | 'action' | 'cursor';
  actor: string;
  createdAt: string;
  expiresAt: number;
}

interface DesktopActivity {
  actor: string;
  action: string;
  kind: 'observe' | 'guide' | 'control' | 'blocked';
  at: string;
}

interface PendingDesktopAction {
  id: string;
  actor: string;
  tool: string;
  summary: string;
  target?: { x: number; y: number; width?: number; height?: number; label?: string };
  createdAt: string;
  expiresAt: number;
}

export interface DesktopPilotStatus {
  available: boolean;
  overlayAvailable: boolean;
  platform: string;
  mode: DesktopPilotMode;
  paused: boolean;
  annotations: DesktopAnnotation[];
  pending: PendingDesktopAction[];
  recent: DesktopActivity[];
  hotkey: string;
}

interface DesktopWindowItem {
  handle: string;
  title: string;
  processName: string;
  bounds: { x: number; y: number; width: number; height: number };
  focused: boolean;
}

interface DesktopUiItem {
  ref: string;
  role: string;
  name: string;
  bounds: { x: number; y: number; width: number; height: number };
  cx: number;
  cy: number;
}

interface ScreenshotView {
  width: number;
  height: number;
  cursor: { x: number; y: number };
  windowTitle: string;
  dataUrl: string;
}

interface DesktopPilotPanelProps {
  onClose: () => void;
  onInsertPrompt: (text: string) => void;
  onToast?: (msg: string) => void;
  ttsEnabled?: boolean;
  onToggleTts?: (next: boolean) => void;
}

const MODES: Array<{ id: DesktopPilotMode; labelZh: string; labelEn: string; descZh: string; descEn: string }> = [
  {
    id: 'off',
    labelZh: '关闭',
    labelEn: 'Off',
    descZh: '完全关闭桌面看屏与操控，成员不可访问屏幕。',
    descEn: 'Desktop vision and control disabled.',
  },
  {
    id: 'guide',
    labelZh: '仅引导',
    labelEn: 'Guide',
    descZh: '安全默认：AI 可看屏、读控件树并在屏幕上画高亮指引框，严禁代点或敲键盘。',
    descEn: 'Safe default: AI can observe and draw screen guides, never clicks or types.',
  },
  {
    id: 'assist',
    labelZh: '确认执行',
    labelEn: 'Confirm',
    descZh: 'AI 点击/输入前会先在屏幕标出目标并弹窗等你「允许执行」，防误操作。',
    descEn: 'Highlights target on screen and asks your approval before clicking or typing.',
  },
  {
    id: 'auto',
    labelZh: '连续接管',
    labelEn: 'Auto',
    descZh: 'AI 可连续操控桌面应用并实时显示执行轨迹，随时按 Ctrl+Shift+Space 急停接管。',
    descEn: 'Continuous desktop control with live highlight trail; press Ctrl+Shift+Space anytime to stop.',
  },
];

export const DesktopPilotPanel: React.FC<DesktopPilotPanelProps> = ({
  onClose,
  onInsertPrompt,
  onToast,
  ttsEnabled = true,
  onToggleTts,
}) => {
  const { tr } = useI18n();
  const [status, setStatus] = useState<DesktopPilotStatus | null>(null);
  const [voiceCaps, setVoiceCaps] = useState<{
    windowsOffline: boolean;
    whisperConfigured: boolean;
    recognizers: Array<{ culture: string; name: string }>;
  } | null>(null);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [lastTranscript, setLastTranscript] = useState('');
  const [dispatchingVoice, setDispatchingVoice] = useState(false);
  const [busyMode, setBusyMode] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [screenshot, setScreenshot] = useState<ScreenshotView | null>(null);
  const [scanningWins, setScanningWins] = useState(false);
  const [windows, setWindows] = useState<DesktopWindowItem[]>([]);
  const [selectedWin, setSelectedWin] = useState<string>('');
  const [scanningTree, setScanningTree] = useState(false);
  const [uiElements, setUiElements] = useState<DesktopUiItem[]>([]);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const loadStatus = useCallback(async () => {
    try {
      const [r1, r2] = await Promise.all([fetch('/api/desktop/status'), fetch('/api/desktop/voice/status')]);
      if (r1.ok) {
        const data = (await r1.json()) as DesktopPilotStatus;
        setStatus(data);
      }
      if (r2.ok) {
        const vData = (await r2.json()) as {
          capabilities?: { windowsOffline: boolean; whisperConfigured: boolean; recognizers: Array<{ culture: string; name: string }> };
        };
        if (vData.capabilities) setVoiceCaps(vData.capabilities);
      }
    } catch {
      // ignore
    }
  }, []);

  const dispatchVoiceTranscript = useCallback(
    async (transcript: string, engineUsed: string) => {
      const clean = transcript.trim();
      if (!clean) return;
      setLastTranscript(`${clean} (${engineUsed === 'web_speech' ? '实时语音' : engineUsed === 'whisper' ? 'Whisper' : 'Windows 离线'})`);
      if (!autoSendVoice) {
        onInsertPrompt(clean);
        onToast?.(tr(`已填入语音识别文字：${clean.slice(0, 20)}`, `Inserted voice transcript`));
        return;
      }
      setDispatchingVoice(true);
      setErrorMsg('');
      try {
        const r = await fetch('/api/desktop/voice/command', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ transcript: clean, mode: status?.mode || 'guide' }),
        });
        const data = (await r.json()) as { ok?: boolean; fastPath?: boolean; message?: string; error?: string };
        if (!r.ok) throw new Error(data.error || '发送语音指令失败');
        if (data.fastPath) {
          const msg = data.message || '已本地直达执行';
          onToast?.(`⚡ ${msg}`);
          if (ttsEnabled) speakAloud(msg);
        } else {
          onToast?.(tr(`已语音派发给 AI：${clean.slice(0, 22)}`, `Voice command sent`));
          if (ttsEnabled) {
            speakAloud(`收到：${clean.slice(0, 32)}，正在查看屏幕。`);
          }
        }
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setDispatchingVoice(false);
      }
    },
    [autoSendVoice, onInsertPrompt, onToast, status?.mode, tr, ttsEnabled],
  );

  const voice = useSkydiveVoice({
    lang: 'zh-CN',
    autoSilenceStop: true,
    onTranscript: (t, engineUsed) => {
      void dispatchVoiceTranscript(t, engineUsed);
    },
  });

  useEffect(() => {
    void loadStatus();
    const es = new EventSource('/api/desktop/stream');
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          status?: DesktopPilotStatus;
          activity?: DesktopActivity;
          annotations?: DesktopAnnotation[];
        };
        if (msg.status) {
          setStatus(msg.status);
        } else {
          setStatus((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              ...(msg.annotations ? { annotations: msg.annotations } : {}),
              ...(msg.activity ? { recent: [...prev.recent.slice(-15), msg.activity] } : {}),
            };
          });
        }
      } catch {
        // ignore
      }
    };
    return () => es.close();
  }, [loadStatus]);

  const changeMode = async (next: DesktopPilotMode) => {
    setBusyMode(true);
    setErrorMsg('');
    try {
      const r = await fetch('/api/desktop/mode', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: next }),
      });
      const data = (await r.json()) as DesktopPilotStatus & { error?: string };
      if (!r.ok) throw new Error(data.error || '切换失败');
      setStatus(data);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyMode(false);
    }
  };

  const togglePause = async () => {
    if (!status) return;
    try {
      const r = await fetch('/api/desktop/pause', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ paused: !status.paused }),
      });
      const data = (await r.json()) as DesktopPilotStatus;
      if (r.ok) setStatus(data);
    } catch {
      // ignore
    }
  };

  const handleApprove = async (id: string, approved: boolean) => {
    try {
      const r = await fetch(`/api/desktop/approve/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ approved }),
      });
      const data = (await r.json()) as { status?: DesktopPilotStatus };
      if (data.status) setStatus(data.status);
    } catch {
      // ignore
    }
  };

  const captureScreen = async (winTitle?: string) => {
    setCapturing(true);
    setErrorMsg('');
    try {
      const q = winTitle ? `?windowTitle=${encodeURIComponent(winTitle)}` : '';
      const r = await fetch(`/api/desktop/screenshot${q}`);
      const data = (await r.json()) as ScreenshotView & { error?: string };
      if (!r.ok) throw new Error(data.error || '截屏失败');
      setScreenshot(data);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCapturing(false);
    }
  };

  const scanWindows = async () => {
    setScanningWins(true);
    setErrorMsg('');
    try {
      const r = await fetch('/api/desktop/windows');
      const data = (await r.json()) as { windows?: DesktopWindowItem[]; error?: string };
      if (!r.ok) throw new Error(data.error || '扫描窗口失败');
      setWindows(data.windows || []);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setScanningWins(false);
    }
  };

  const inspectWindowUi = async (winTitle: string) => {
    setSelectedWin(winTitle);
    setScanningTree(true);
    setErrorMsg('');
    try {
      const r = await fetch(`/api/desktop/ui-tree?windowTitle=${encodeURIComponent(winTitle)}&maxItems=36`);
      const data = (await r.json()) as { elements?: DesktopUiItem[]; error?: string };
      if (!r.ok) throw new Error(data.error || '读取控件失败');
      setUiElements(data.elements || []);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setScanningTree(false);
    }
  };

  const highlightTarget = async (input: { x: number; y: number; width: number; height: number; label: string; step?: number }) => {
    try {
      const r = await fetch('/api/desktop/annotate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...input, durationMs: 6500 }),
      });
      const data = (await r.json()) as { status?: DesktopPilotStatus; error?: string };
      if (!r.ok) throw new Error(data.error || '标注失败');
      if (data.status) setStatus(data.status);
      onToast?.(tr(`已标出屏幕高亮：${input.label}`, `Highlighted on screen: ${input.label}`));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const testOverlay = async () => {
    const cx = screenshot ? Math.round(screenshot.width * 0.32) : 420;
    const cy = screenshot ? Math.round(screenshot.height * 0.28) : 260;
    await highlightTarget({
      x: cx,
      y: cy,
      width: 220,
      height: 64,
      label: tr('Skydive 视觉引导测试框', 'Skydive Visual Guide Test'),
      step: 1,
    });
  };

  const showNumbered = async () => {
    setScanningTree(true);
    setErrorMsg('');
    try {
      const r = await fetch('/api/desktop/numbered', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ windowTitle: selectedWin || undefined, maxBadges: 16 }),
      });
      const data = (await r.json()) as { count?: number; windowTitle?: string; status?: DesktopPilotStatus; error?: string };
      if (!r.ok) throw new Error(data.error || '编号标注失败');
      if (data.status) setStatus(data.status);
      onToast?.(
        data.count
          ? tr(`已标出 ${data.count} 个编号控件，直接说「点 3 号」即可`, `Numbered ${data.count} controls`)
          : tr('当前窗口未检测到原生控件，可直接截屏定位', 'No native controls detected'),
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setScanningTree(false);
    }
  };

  const clearAnnotations = async () => {
    try {
      const r = await fetch('/api/desktop/annotations/clear', { method: 'POST' });
      const data = (await r.json()) as DesktopPilotStatus;
      if (r.ok) setStatus(data);
    } catch {
      // ignore
    }
  };

  const activeMode = status?.mode || 'guide';
  const activeModeMeta = MODES.find((m) => m.id === activeMode) || MODES[1];
  const modeIndex = Math.max(0, MODES.findIndex((m) => m.id === activeMode));

  return (
    <aside className="dp-panel" aria-label={tr('桌面领航 Skydive', 'Desktop Pilot Skydive')}>
      <div className="dp-header">
        <div className="dp-title-row">
          <span className={`dp-status-dot is-${status?.paused ? 'paused' : activeMode}`} />
          <Monitor size={15} />
          <span className="dp-title">{tr('桌面领航', 'Desktop Pilot')}</span>
          <span className="dp-badge">Skydive</span>
        </div>
        <div className="dp-header-actions">
          <button
            type="button"
            className={`dp-pause-btn ${status?.paused ? 'is-paused' : ''}`}
            onClick={togglePause}
            title={tr('紧急接管 / 恢复（全局热键 Ctrl+Shift+Space）', 'Emergency pause / resume (Ctrl+Shift+Space)')}
          >
            {status?.paused ? <Play size={12} /> : <Hand size={12} />}
            <span>{status?.paused ? tr('恢复', 'Resume') : tr('急停接管', 'Take Over')}</span>
          </button>
          <button type="button" className="studio-icon-btn" onClick={onClose} title={tr('收起面板', 'Close')}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="dp-scroll">
        {/* Skydive Voice Command Hero */}
        <section className={`dp-card dp-voice-hero ${voice.isListening ? 'is-listening' : ''}`}>
          <div className="dp-card-head">
            <span className="dp-card-label">
              <Mic size={13} />
              {tr('Skydive 语音操控', 'Skydive Voice Control')}
            </span>
            <button
              type="button"
              className="dp-hotkey-btn"
              onClick={() => {
                if (window.desktopApi?.skydive) {
                  void window.desktopApi.skydive.openVoiceBar();
                } else {
                  window.open('/?skydiveBar=1', 'skydive-voice-bar', 'width=680,height=160');
                }
              }}
              title={tr('打开独立悬浮语音条（桌面端全局快捷键 Alt+Space）', 'Open floating voice bar (Alt+Space)')}
            >
              <ExternalLink size={11} />
              <span>{tr('悬浮语音条 · Alt+Space', 'Float Bar · Alt+Space')}</span>
            </button>
          </div>

          <div className="dp-voice-main">
            <button
              type="button"
              className={`dp-voice-orb ${voice.isListening ? 'is-listening' : ''} ${voice.isTranscribing || dispatchingVoice ? 'is-busy' : ''}`}
              onClick={voice.toggle}
              disabled={voice.isTranscribing || dispatchingVoice}
            >
              {voice.isTranscribing || dispatchingVoice ? (
                <Loader2 size={18} className="spin" />
              ) : voice.isListening ? (
                <MicOff size={18} />
              ) : (
                <Mic size={18} />
              )}
            </button>
            <div className="dp-voice-copy">
              <div className="dp-voice-headline">
                {voice.isListening
                  ? tr('正在聆听… 说完停顿 1.5 秒自动识别', 'Listening… pauses auto-send')
                  : voice.isTranscribing
                    ? tr('正在本地离线识别语音…', 'Transcribing voice locally…')
                    : dispatchingVoice
                      ? tr('正在派发给 AI 看屏处理…', 'Dispatching to AI…')
                      : tr('点一下直接开口说桌面指令', 'Tap to speak a desktop command')}
              </div>
              <div className="dp-voice-wave" aria-hidden="true">
                {voice.levels.map((lv, idx) => (
                  <span key={idx} style={{ transform: `scaleY(${voice.isListening ? lv.toFixed(2) : '0.18'})` }} />
                ))}
              </div>
              {(voice.interimText || lastTranscript) && (
                <div className="dp-voice-transcript">
                  {voice.interimText || lastTranscript}
                </div>
              )}
              {voice.error && <div className="dp-voice-err">{voice.error}</div>}
            </div>
          </div>

          <div className="dp-voice-toggles">
            <button
              type="button"
              className={`dp-toggle-pill ${autoSendVoice ? 'active' : ''}`}
              onClick={() => setAutoSendVoice((v) => !v)}
            >
              {autoSendVoice ? tr('说完直接发给 AI', 'Auto-send') : tr('仅填入输入框', 'Fill composer')}
            </button>
            <button
              type="button"
              className={`dp-toggle-pill ${ttsEnabled ? 'active' : ''}`}
              onClick={() => {
                const next = !ttsEnabled;
                if (!next) stopSpeaking();
                onToggleTts?.(next);
              }}
            >
              {ttsEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
              <span>{ttsEnabled ? tr('语音播报回复', 'TTS On') : tr('已静音', 'Muted')}</span>
            </button>
            <span className="dp-cap-pill is-ok">
              {voiceCaps?.whisperConfigured
                ? 'Whisper API'
                : voiceCaps?.windowsOffline
                  ? tr(`离线识别 (${voiceCaps.recognizers[0]?.culture || 'zh-CN'})`, 'Offline STT')
                  : tr('浏览器语音', 'Web Speech')}
            </span>
          </div>
        </section>

        {/* Safety Mode Switcher */}
        <section className="dp-card">
          <div className="dp-card-head">
            <span className="dp-card-label">
              {activeMode === 'auto' ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
              {tr('安全模式', 'Safety Mode')}
            </span>
            <span className="dp-hotkey-chip" title={tr('桌面版任意界面按此热键立即急停', 'Global emergency stop hotkey in desktop app')}>
              {status?.hotkey || 'Ctrl+Shift+Space'}
            </span>
          </div>

          <div
            className="dp-mode-seg"
            style={{ '--seg-idx': modeIndex } as React.CSSProperties}
            role="radiogroup"
            aria-label={tr('桌面操控安全级别', 'Desktop safety mode')}
          >
            <span className="dp-mode-slider" aria-hidden="true" />
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={activeMode === m.id}
                disabled={busyMode}
                className={activeMode === m.id ? 'active' : ''}
                onClick={() => void changeMode(m.id)}
              >
                {tr(m.labelZh, m.labelEn)}
              </button>
            ))}
          </div>

          <p className="dp-mode-desc">{tr(activeModeMeta.descZh, activeModeMeta.descEn)}</p>
          <div className="dp-cap-row">
            <span className={`dp-cap-pill ${status?.available ? 'is-ok' : ''}`}>
              {status?.available ? tr('Win32 / UIA 驱动就绪', 'Win32 / UIA Ready') : tr('需 Windows 环境', 'Windows Required')}
            </span>
            <span className={`dp-cap-pill ${status?.overlayAvailable ? 'is-ok' : ''}`}>
              {status?.overlayAvailable
                ? tr('桌面透明引导层已激活', 'OS Overlay Active')
                : tr('面板内预览引导层（桌面端自动开启全屏浮层）', 'Panel Preview Overlay')}
            </span>
          </div>
        </section>

        {/* Pending Approval Queue (Confirm / Dry-Run Mode) */}
        {status && status.pending.length > 0 && (
          <section className="dp-card is-pending">
            <div className="dp-card-head">
              <span className="dp-card-label">
                <ShieldAlert size={13} />
                {tr(`待你确认的桌面操作 (${status.pending.length})`, `Pending Approval (${status.pending.length})`)}
              </span>
            </div>
            <div className="dp-pending-list">
              {status.pending.map((p) => (
                <div key={p.id} className="dp-pending-item">
                  <div className="dp-pending-meta">
                    <strong>{p.actor}</strong>
                    <span>{p.summary}</span>
                  </div>
                  <div className="dp-pending-btns">
                    <button
                      type="button"
                      className="dp-approve-btn"
                      onClick={() => void handleApprove(p.id, true)}
                    >
                      <Check size={12} />
                      {tr('允许执行', 'Approve')}
                    </button>
                    <button
                      type="button"
                      className="dp-deny-btn"
                      onClick={() => void handleApprove(p.id, false)}
                    >
                      <X size={12} />
                      {tr('拒绝', 'Deny')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {errorMsg && <div className="dp-error">{errorMsg}</div>}

        {/* Quick Actions & Visual Guidance Preview */}
        <section className="dp-card">
          <div className="dp-card-head">
            <span className="dp-card-label">
              <Eye size={13} />
              {tr('实时看屏与视觉引导', 'Live Vision & Guidance')}
            </span>
            {status && status.annotations.length > 0 && (
              <button type="button" className="dp-link-btn" onClick={clearAnnotations}>
                <Trash2 size={11} />
                {tr(`清除标注 (${status.annotations.length})`, `Clear (${status.annotations.length})`)}
              </button>
            )}
          </div>

          <div className="dp-action-row">
            <button
              type="button"
              className="dp-btn primary"
              disabled={capturing || !status?.available}
              onClick={() => void captureScreen()}
            >
              {capturing ? <Loader2 size={13} className="spin" /> : <Camera size={13} />}
              {tr('截取屏幕', 'Capture')}
            </button>
            <button
              type="button"
              className="dp-btn"
              disabled={scanningWins || !status?.available}
              onClick={() => void scanWindows()}
            >
              {scanningWins ? <Loader2 size={13} className="spin" /> : <Layers size={13} />}
              {tr('扫描窗口', 'Windows')}
            </button>
            <button
              type="button"
              className="dp-btn"
              disabled={scanningTree || !status?.available}
              onClick={() => void showNumbered()}
              title={tr('借鉴 Opensky：为窗口按钮标出 1~16 号徽章，可直接语音说「点 3 号」毫秒级执行', 'Number controls 1..16 for instant voice targeting')}
            >
              <Hash size={13} />
              {tr('显示编号', 'Numbers')}
            </button>
            <button type="button" className="dp-btn" onClick={() => void testOverlay()}>
              <Crosshair size={13} />
              {tr('测试高亮框', 'Test Guide')}
            </button>
          </div>

          {screenshot && (
            <div className="dp-preview-wrap">
              <div className="dp-preview-stage">
                <img src={screenshot.dataUrl} alt="Desktop preview" className="dp-preview-img" />
                {status?.annotations.map((a) => {
                  const leftPct = Math.max(0, Math.min(96, (a.x / Math.max(1, screenshot.width)) * 100));
                  const topPct = Math.max(0, Math.min(94, (a.y / Math.max(1, screenshot.height)) * 100));
                  const wPct = Math.max(3, Math.min(100 - leftPct, (a.width / Math.max(1, screenshot.width)) * 100));
                  const hPct = Math.max(3, Math.min(100 - topPct, (a.height / Math.max(1, screenshot.height)) * 100));
                  return (
                    <div
                      key={a.id}
                      className={`dp-preview-ann kind-${a.kind}`}
                      style={{ left: `${leftPct}%`, top: `${topPct}%`, width: `${wPct}%`, height: `${hPct}%` }}
                    >
                      <span className="dp-preview-ann-tag">
                        {typeof a.step === 'number' ? `${a.step}. ` : ''}
                        {a.label}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="dp-preview-meta">
                <span>{screenshot.width}×{screenshot.height}</span>
                <span>{tr(`鼠标 (${screenshot.cursor.x}, ${screenshot.cursor.y})`, `Cursor (${screenshot.cursor.x}, ${screenshot.cursor.y})`)}</span>
              </div>
            </div>
          )}

          {/* Windows + UI Automation Controls */}
          {windows.length > 0 && (
            <div className="dp-win-list">
              <div className="dp-subhead">{tr(`当前可见窗口 (${windows.length}) · 点选扫描控件`, `Visible Windows (${windows.length})`)}</div>
              {windows.slice(0, 8).map((w) => (
                <button
                  key={w.handle}
                  type="button"
                  className={`dp-win-row ${selectedWin === w.title ? 'active' : ''}`}
                  onClick={() => void inspectWindowUi(w.title)}
                >
                  <span className="dp-win-title">{w.focused ? '★ ' : ''}{w.title}</span>
                  <span className="dp-win-proc">{w.processName}</span>
                </button>
              ))}
            </div>
          )}

          {scanningTree && (
            <div className="dp-loading-row">
              <Loader2 size={13} className="spin" />
              <span>{tr('正在通过 Windows UIA 扫描可交互控件…', 'Scanning UI Automation tree…')}</span>
            </div>
          )}

          {!scanningTree && uiElements.length > 0 && (
            <div className="dp-ui-list">
              <div className="dp-subhead">
                {tr(`「${selectedWin.slice(0, 18)}」控件 (${uiElements.length}) · 点击即在屏幕高亮`, `Controls (${uiElements.length}) · Click to highlight`)}
              </div>
              <div className="dp-ui-chips">
                {uiElements.slice(0, 20).map((el) => (
                  <button
                    key={el.ref}
                    type="button"
                    className="dp-ui-chip"
                    title={`${el.role} "${el.name}" (${el.cx}, ${el.cy})`}
                    onClick={() =>
                      void highlightTarget({
                        x: el.bounds.x,
                        y: el.bounds.y,
                        width: el.bounds.width,
                        height: el.bounds.height,
                        label: `${el.role}: ${el.name || el.ref}`,
                      })
                    }
                  >
                    <span className="dp-ui-ref">{el.ref}</span>
                    <span className="dp-ui-name">{el.name || el.role}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Quick Skydive Prompts for Chatroom Members */}
        <section className="dp-card">
          <div className="dp-card-head">
            <span className="dp-card-label">
              <Sparkles size={13} />
              {tr('一键让模型使用桌面领航', 'Quick Skydive Prompts')}
            </span>
          </div>
          <div className="dp-prompt-list">
            <button
              type="button"
              className="dp-prompt-chip"
              onClick={() =>
                onInsertPrompt(
                  '请调用桌面领航工具（desktop_screenshot / desktop_ui_tree）先查看我当前屏幕，再用 desktop_annotate 在屏幕上画高亮指引框告诉我下一步该点哪里（只引导不点击）。',
                )
              }
            >
              {tr('看当前屏幕并画高亮框指引下一步（只看不点）', 'Inspect screen & highlight next step (guide only)')}
            </button>
            <button
              type="button"
              className="dp-prompt-chip"
              onClick={() =>
                onInsertPrompt(
                  '请调用 desktop_windows 扫描我当前打开的桌面应用，告诉我各窗口状态并等待我的下一步指令。',
                )
              }
            >
              {tr('扫描我电脑当前打开的窗口并汇报状态', 'Scan open desktop windows & report status')}
            </button>
          </div>
        </section>

        {/* Activity Timeline */}
        <section className="dp-card">
          <div className="dp-card-head">
            <span className="dp-card-label">{tr('实时操控日志', 'Live Activity Log')}</span>
            <span className="dp-mcp-tag">/mcp/desktop</span>
          </div>
          {!status || status.recent.length === 0 ? (
            <p className="dp-empty">
              {tr(
                '已自动挂载给支持 MCP 的 Claude / Codex / 外接成员。调用 desktop_* 工具后这里会实时显示轨迹。',
                'Automatically attached to MCP-capable members. Desktop actions will appear here in real time.',
              )}
            </p>
          ) : (
            <div className="dp-log-list">
              {[...status.recent].reverse().slice(0, 12).map((item, idx) => (
                <div key={`${item.at}_${idx}`} className={`dp-log-row is-${item.kind}`}>
                  <span className="dp-log-actor">{item.actor}</span>
                  <span className="dp-log-action">{item.action}</span>
                  <span className="dp-log-time">{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
};
