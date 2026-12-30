import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceState = 'idle' | 'listening' | 'transcribing' | 'error';

export interface UseSkydiveVoiceOptions {
  lang?: string;
  autoSilenceStop?: boolean;
  /** Keep microphone continuously open across turns (Skydive live call mode) */
  continuous?: boolean;
  onTranscript?: (text: string, engineUsed: string) => void;
  onInterim?: (text: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function getWebSpeechCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function downsampleTo16k(chunks: Float32Array[], sourceRate: number): Int16Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }

  const targetRate = 16000;
  if (sourceRate <= targetRate) {
    const out = new Int16Array(merged.length);
    for (let i = 0; i < merged.length; i++) {
      const s = Math.max(-1, Math.min(1, merged[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = sourceRate / targetRate;
  const newLen = Math.max(1, Math.floor(merged.length / ratio));
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += merged[j];
      count++;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function encodePcm16WavBase64(pcm: Int16Array, sampleRate = 16000): string {
  const dataBytes = pcm.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }
  const bytes = new Uint8Array(buf);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function cleanForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' 代码块已省略 ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export function speakAloud(text: string, lang = 'zh-CN', onEnd?: () => void): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  const cleaned = cleanForSpeech(text);
  if (!cleaned) {
    onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleaned);
    const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
    utter.lang = hasCjk ? 'zh-CN' : lang;
    utter.rate = 1.1;
    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((v) =>
      hasCjk ? /^zh/i.test(v.lang) : v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()),
    );
    if (preferred) utter.voice = preferred;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      onEnd?.();
    };
    utter.onend = done;
    utter.onerror = done;
    // Safety fallback in case Chromium misses onend
    window.setTimeout(done, Math.max(2000, cleaned.length * 260));
    window.speechSynthesis.speak(utter);
  } catch {
    onEnd?.();
  }
}

export function stopSpeaking(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

const ZERO_BARS = [0.14, 0.18, 0.15, 0.22, 0.16, 0.2, 0.18, 0.14, 0.19, 0.15, 0.17, 0.14];

export function useSkydiveVoice(options: UseSkydiveVoiceOptions = {}) {
  const { lang = 'zh-CN', autoSilenceStop = true, continuous = false, onTranscript, onInterim } = options;
  const [state, setState] = useState<VoiceState>('idle');
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState('');
  const [levels, setLevels] = useState<number[]>(ZERO_BARS);
  const [isSpeakingNow, setIsSpeakingNow] = useState(false);

  const onTranscriptRef = useRef(onTranscript);
  const onInterimRef = useRef(onInterim);
  const continuousRef = useRef(continuous);
  onTranscriptRef.current = onTranscript;
  onInterimRef.current = onInterim;
  continuousRef.current = continuous;

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const preRollRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(48000);
  const rafRef = useRef<number>(0);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const webSpeechFinalRef = useRef<string>('');
  const webSpeechFailedRef = useRef<boolean>(false);
  const stoppingRef = useRef<boolean>(false);
  const transcribingUtteranceRef = useRef<boolean>(false);
  const mutedCaptureRef = useRef<boolean>(false);
  const spokeDetectedRef = useRef<boolean>(false);
  const speechStartedAtRef = useRef<number>(0);
  const lastVoiceAtRef = useRef<number>(0);
  const startedAtRef = useRef<number>(0);

  /** Temporarily pause VAD capture (e.g. while TTS speaks or AI executes) without closing the mic call */
  const setCapturePaused = useCallback((paused: boolean) => {
    mutedCaptureRef.current = paused;
    if (paused) {
      chunksRef.current = [];
      spokeDetectedRef.current = false;
      setIsSpeakingNow(false);
    }
  }, []);

  const cleanupAudio = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (procRef.current) {
      try {
        procRef.current.disconnect();
      } catch {}
      procRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {}
      analyserRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsSpeakingNow(false);
    setLevels(ZERO_BARS);
  }, []);

  /** Flush one spoken utterance in continuous live-call mode while keeping mic stream open */
  const flushContinuousUtterance = useCallback(async () => {
    if (transcribingUtteranceRef.current) return;
    const captured = chunksRef.current.slice();
    const rate = sampleRateRef.current;
    const liveWebText = webSpeechFinalRef.current.trim();
    const webFailed = webSpeechFailedRef.current;

    chunksRef.current = [];
    spokeDetectedRef.current = false;
    webSpeechFinalRef.current = '';
    setIsSpeakingNow(false);

    if (liveWebText && !webFailed) {
      setInterimText('');
      onTranscriptRef.current?.(liveWebText, 'web_speech');
      return;
    }

    if (captured.length === 0) return;

    transcribingUtteranceRef.current = true;
    setState('transcribing');
    try {
      const pcm = downsampleTo16k(captured, rate);
      const audioBase64 = encodePcm16WavBase64(pcm, 16000);
      const resp = await fetch('/api/desktop/voice/transcribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audioBase64, lang }),
      });
      const data = (await resp.json()) as { text?: string; engineUsed?: string; error?: string };
      const finalText = resp.ok ? (data.text || '').trim() : '';
      if (finalText) {
        setError('');
        onTranscriptRef.current?.(finalText, data.engineUsed || 'windows_offline');
      }
    } catch {
      // keep live call alive across transient STT failures
    } finally {
      transcribingUtteranceRef.current = false;
      if (streamRef.current) {
        setState('listening');
      }
    }
  }, [lang]);

  const stop = useCallback(async (cancel = false) => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;

    const rec = recRef.current;
    recRef.current = null;
    if (rec) {
      try {
        if (cancel) rec.abort();
        else rec.stop();
      } catch {}
    }

    const captured = chunksRef.current.slice();
    const rate = sampleRateRef.current;
    chunksRef.current = [];
    preRollRef.current = [];
    spokeDetectedRef.current = false;
    cleanupAudio();

    if (cancel || continuousRef.current) {
      setState('idle');
      setInterimText('');
      stoppingRef.current = false;
      return;
    }

    // If browser Web Speech API already produced crisp live text, use it immediately!
    const liveWebText = webSpeechFinalRef.current.trim();
    if (liveWebText && !webSpeechFailedRef.current) {
      setState('idle');
      setInterimText('');
      stoppingRef.current = false;
      onTranscriptRef.current?.(liveWebText, 'web_speech');
      return;
    }

    if (captured.length === 0) {
      setState('idle');
      stoppingRef.current = false;
      return;
    }

    setState('transcribing');
    try {
      const pcm = downsampleTo16k(captured, rate);
      const audioBase64 = encodePcm16WavBase64(pcm, 16000);
      const resp = await fetch('/api/desktop/voice/transcribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audioBase64, lang }),
      });
      const data = (await resp.json()) as { text?: string; engineUsed?: string; error?: string };
      if (!resp.ok) throw new Error(data.error || '语音识别失败');
      const finalText = (data.text || '').trim();
      setState('idle');
      setInterimText('');
      if (finalText) {
        onTranscriptRef.current?.(finalText, data.engineUsed || 'windows_offline');
      } else {
        setError('未识别到清晰语音，请靠近麦克风重试或直接输入');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    } finally {
      stoppingRef.current = false;
    }
  }, [cleanupAudio, lang]);

  const start = useCallback(async () => {
    if (state === 'listening' || state === 'transcribing') return;
    setError('');
    setInterimText('');
    webSpeechFinalRef.current = '';
    webSpeechFailedRef.current = false;
    chunksRef.current = [];
    preRollRef.current = [];
    spokeDetectedRef.current = false;
    transcribingUtteranceRef.current = false;
    mutedCaptureRef.current = false;
    stoppingRef.current = false;
    startedAtRef.current = Date.now();
    lastVoiceAtRef.current = Date.now();

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('当前环境不支持麦克风访问');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      sampleRateRef.current = ctx.sampleRate || 48000;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.72;
      analyserRef.current = analyser;

      const proc = ctx.createScriptProcessor(4096, 1, 1);
      procRef.current = proc;
      proc.onaudioprocess = (ev) => {
        if (mutedCaptureRef.current || transcribingUtteranceRef.current) return;
        const rawInput = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(rawInput);

        let sumSq = 0;
        for (let i = 0; i < copy.length; i += 4) sumSq += copy[i] * copy[i];
        const rms = Math.sqrt(sumSq / (copy.length / 4));
        const now = Date.now();

        if (continuousRef.current) {
          // Continuous Skydive Live-Call VAD: keep small 350ms pre-roll, record on speech, flush on 1.2s pause
          if (!spokeDetectedRef.current) {
            preRollRef.current.push(copy);
            if (preRollRef.current.length > 4) preRollRef.current.shift();
            if (rms > 0.028) {
              spokeDetectedRef.current = true;
              speechStartedAtRef.current = now;
              lastVoiceAtRef.current = now;
              chunksRef.current = [...preRollRef.current];
              preRollRef.current = [];
              setIsSpeakingNow(true);
            }
          } else {
            chunksRef.current.push(copy);
            if (rms > 0.022) {
              lastVoiceAtRef.current = now;
            }
            const spokenMs = now - speechStartedAtRef.current;
            const silenceMs = now - lastVoiceAtRef.current;
            if ((silenceMs > 1250 && spokenMs > 380) || spokenMs > 16_000) {
              void flushContinuousUtterance();
            } else if (silenceMs > 1250 && spokenMs <= 380) {
              // Brief click/cough noise: discard cleanly without calling STT
              chunksRef.current = [];
              spokeDetectedRef.current = false;
              setIsSpeakingNow(false);
            }
          }
          return;
        }

        // Single-shot push-to-talk mode
        chunksRef.current.push(copy);
        if (rms > 0.025) {
          spokeDetectedRef.current = true;
          lastVoiceAtRef.current = now;
        }
        if (autoSilenceStop) {
          const elapsed = now - startedAtRef.current;
          const silence = now - lastVoiceAtRef.current;
          if ((spokeDetectedRef.current && silence > 1500 && elapsed > 850) || elapsed > 20_000) {
            void stop(false);
          }
        }
      };

      source.connect(analyser);
      analyser.connect(proc);
      proc.connect(ctx.destination);

      // Start browser Web Speech API opportunistically for instant interim text (safe fallback to local WAV STT)
      const Ctor = getWebSpeechCtor();
      if (Ctor) {
        try {
          const rec = new Ctor();
          rec.lang = lang;
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev) => {
            let text = '';
            for (let i = 0; i < ev.results.length; i++) {
              text += ev.results[i][0]?.transcript || '';
            }
            const trimmed = text.trim();
            if (trimmed) {
              webSpeechFinalRef.current = trimmed;
              spokeDetectedRef.current = true;
              lastVoiceAtRef.current = Date.now();
              setInterimText(trimmed);
              onInterimRef.current?.(trimmed);
            }
          };
          rec.onerror = () => {
            webSpeechFailedRef.current = true;
          };
          rec.start();
          recRef.current = rec;
        } catch {
          webSpeechFailedRef.current = true;
        }
      }

      const freq = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(freq);
        const bars: number[] = [];
        for (let i = 0; i < 12; i++) {
          const v = (freq[i * 2] ?? 0) / 255;
          bars.push(Math.max(0.14, Math.min(1, v * 1.45)));
        }
        setLevels(bars);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
      setState('listening');
    } catch (e) {
      cleanupAudio();
      const raw = e instanceof Error ? e.message : String(e);
      setError(
        /denied|permission|notallowed/i.test(raw)
          ? '麦克风权限被拒绝，请在系统/浏览器允许麦克风访问后重试'
          : raw,
      );
      setState('error');
    }
  }, [autoSilenceStop, cleanupAudio, flushContinuousUtterance, lang, state, stop]);

  const toggle = useCallback(() => {
    if (state === 'listening') {
      void stop(continuousRef.current);
    } else if (state !== 'transcribing') {
      void start();
    }
  }, [start, state, stop]);

  useEffect(() => {
    return () => {
      void stop(true);
    };
  }, [stop]);

  return {
    state,
    isListening: state === 'listening',
    isTranscribing: state === 'transcribing',
    isSpeakingNow,
    interimText,
    error,
    levels,
    start,
    stop,
    toggle,
    setCapturePaused,
    clearError: () => setError(''),
  };
}
