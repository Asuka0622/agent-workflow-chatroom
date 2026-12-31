import type { TokenUsage } from '../shared/types';

export function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString('en-US');
}

export function estimateInlineTokens(text: string): number {
  const s = (text || '').trim();
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.72 + other / 3.8));
}

export function formatTokenTooltip(u: TokenUsage): string {
  const mode =
    u.source === 'api'
      ? '官方 API 精确计数'
      : u.source === 'cli'
        ? 'Claude CLI 官方 JSON 精确计数'
        : u.source === 'agent' && !u.estimated
          ? '成员主动上报精确计数'
          : '本地中英字符校准估算（外部桌面客户端未开放原始计数）';
  const costLine =
    typeof u.costUsd === 'number' && u.costUsd > 0
      ? `\n本次计费：$${u.costUsd.toFixed(4)}`
      : '';
  return `本次消耗：${u.estimated ? '~' : ''}${u.totalTokens.toLocaleString('en-US')} tokens\n输入：${u.inputTokens.toLocaleString('en-US')} · 输出：${u.outputTokens.toLocaleString('en-US')}${costLine}\n来源：${mode}`;
}
