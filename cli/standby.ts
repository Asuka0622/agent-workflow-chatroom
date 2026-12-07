import { setTimeout as delay } from 'node:timers/promises';
import { standbyResponse, type StandbyResponse } from '../shared/standby.js';

interface StandbyOptions {
  baseUrl: string;
  agentId: string;
  timeoutSec: number;
  heartbeatSec: number;
  continuous: boolean;
}

type StandbyFrame =
  | { type: 'ready' | 'heartbeat' }
  | { type: 'done' } & StandbyResponse
  | { type: 'error'; error?: string };

class StandbyRejected extends Error {}

async function readWait(
  url: string,
  deadline: number,
  heartbeatMs: number,
  onFrame: (type: 'ready' | 'heartbeat') => void,
): Promise<StandbyResponse> {
  const aborter = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const armWatchdog = () => {
    clearTimeout(timer);
    const remainingMs = deadline - Date.now() + 1500;
    timer = setTimeout(() => aborter.abort(), Math.max(1, Math.min(heartbeatMs, remainingMs)));
  };
  armWatchdog();
  try {
    const response = await fetch(url, { signal: aborter.signal });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && ![408, 429].includes(response.status)) {
        throw new StandbyRejected(`保活请求被拒绝（HTTP ${response.status}），请确认成员和聊天室地址。`);
      }
      throw new Error(`保活请求失败（HTTP ${response.status}）`);
    }
    if (!response.body || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
      void response.body?.cancel().catch(() => undefined);
      throw new StandbyRejected('这个地址没有返回聊天室保活流，请核对 --url 与当前聊天室网址。');
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      armWatchdog();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        let frame: StandbyFrame;
        try {
          frame = JSON.parse(line) as StandbyFrame;
        } catch {
          continue;
        }
        if (frame?.type === 'ready' || frame?.type === 'heartbeat') onFrame(frame.type);
        else if (frame?.type === 'error') throw new StandbyRejected(frame.error || '聊天室拒绝了保活请求。');
        else if (frame?.type === 'done') return standbyResponse({
          task: frame.task ?? null, timeout: Boolean(frame.timeout), stopped: frame.stopped, reason: frame.reason,
        });
      }
    }
    throw new Error('保活连接在任务结束前已断开。');
  } finally {
    clearTimeout(timer);
    await reader?.cancel().catch(() => undefined);
  }
}

export async function waitForStandbyTask(
  options: StandbyOptions,
  report: (line: string) => void = () => {},
): Promise<StandbyResponse> {
  const startedAt = Date.now();
  const deadline = options.continuous ? Number.POSITIVE_INFINITY : startedAt + options.timeoutSec * 1000;
  const heartbeatTimeoutMs = Math.max(5000, (options.heartbeatSec * 2 + 1) * 1000);
  let connectedBefore = false;
  let reconnecting = false;
  let reason: string | undefined;

  while (Date.now() < deadline) {
    const waitSec = options.continuous
      ? options.timeoutSec : Math.max(5, Math.ceil((deadline - Date.now()) / 1000));
    const query = new URLSearchParams({
      timeout: String(waitSec), stream: '1', heartbeat: String(options.heartbeatSec), waitStartedAt: String(startedAt),
    });
    if (options.continuous) query.set('continuous', '1');
    const url = `${options.baseUrl.replace(/\/+$/, '')}/api/agent/${encodeURIComponent(options.agentId)}/wait?${query}`;
    try {
      const outcome = await readWait(url, deadline, heartbeatTimeoutMs, (type) => {
        if (type === 'ready') {
          if (!connectedBefore) report(`[chatroom wait] 已连接保活监听（每 ${options.heartbeatSec}s 心跳）`);
          else if (reconnecting) report('[chatroom wait] 已重新连接，继续保活。');
          connectedBefore = true;
          reconnecting = false;
          reason = undefined;
        } else {
          report(`[chatroom wait] 保活心跳（${Math.round((Date.now() - startedAt) / 1000)}s / 0 token）`);
        }
      });
      if (!options.continuous || outcome.action !== 'continue_wait') return outcome;
      // An older server may end an empty wait even when asked to continue.
      await delay(250);
    } catch (err) {
      if (err instanceof StandbyRejected) throw err;
      reason = '保活连接中断，等待期间未能重新连接。';
      if (!reconnecting && Date.now() < deadline) report('[chatroom wait] 保活连接中断，正在重连…');
      reconnecting = true;
      await delay(Math.max(0, Math.min(2000, deadline - Date.now())));
    }
  }
  return standbyResponse({ task: null, timeout: true, reason });
}
