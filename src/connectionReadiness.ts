import { messageSource } from '../shared/memberSource';
import { isCodexSetupProvider, isLoopbackApi, sameCredentialRoute } from '../shared/providerModels';
import type { ChatMessage, ProviderConfig, RunEvent } from '../shared/types';
import { isNetworkBlock } from './failureBrief';

export type ProbeResult = { ok: boolean; latencyMs: number; issue?: ConnectionIssue };
export type ProviderProbe = {
  snapshot: ProviderConfig;
  result?: ProbeResult;
};

export function probeState(provider: ProviderConfig, probe?: ProviderProbe) {
  if (!probe) return 'untested';
  if (probe.snapshot !== provider) return 'stale';
  return !probe.result ? 'testing' : probe.result.ok ? 'verified' : 'failed';
}

/** Confirms only that the local draft can be tested, not that its endpoint accepts requests. */
export function providerSetupIssue(provider: ProviderConfig) {
  if (provider.forceMock) return 'mock';
  if (isCodexSetupProvider(provider)) return 'codex-model';
  const type = provider.connectionType || 'cli';
  if (type === 'cli') return provider.command.trim() ? undefined : 'command';
  if (type === 'azure_openai' && !provider.apiBaseUrl?.trim()) return 'endpoint';
  if (provider.apiBaseUrl) {
    try {
      const url = new URL(provider.apiBaseUrl.trim());
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash ||
          /[<>]/.test(provider.apiBaseUrl)) return 'endpoint';
    } catch {
      return 'endpoint';
    }
  }
  if (!provider.apiKey?.trim() && !(type === 'openai_api' && isLoopbackApi(provider.apiBaseUrl))) return 'key';
  if (!provider.model?.trim()) return type === 'azure_openai' ? 'deployment' : 'model';
}

/** A mask asks the server to reuse its secret. Do not reuse it for a different endpoint or protocol. */
export function needsEndpointKeyReview(provider: ProviderConfig, saved?: ProviderConfig) {
  return Boolean(saved?.apiKey && (provider.apiKey === undefined || provider.apiKey.includes('****')) &&
    !sameCredentialRoute(provider, saved));
}

export type ConnectionIssue = 'network' | 'access' | 'auth' | 'quota' | 'missing-model' |
  'missing-cli' | 'attachment' | 'timeout' | 'interrupted' | 'unexpected-reply' | 'unknown';

export function connectionIssue(text: string): ConnectionIssue {
  // Match known signals. Never include upstream text in the user-facing fix or copied evidence.
  const status = text.match(/(?:HTTP\s+|"api_error_status"\s*:\s*|API Error:\s*|API (?:请求)?失败\s*\()([45]\d\d)\b/i)?.[1];
  if (isNetworkBlock(text) || /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|failed to fetch|fetch failed|network error/i.test(text)) return 'network';
  if (status === '403') return 'access';
  if (status === '401' || /请先登录|未登录|检查 API 密钥|未填写.*API Key|unauthori[sz]ed|invalid[_ ]api[_ ]key|not logged in|please (?:log|sign)\s*in|(?:authentication|login) (?:failed|required)/i.test(text)) return 'auth';
  if (status === '429' || /rate.?limit|too many requests|quota|resource.exhausted|insufficient.*(?:credit|balance)|额度|余额不足|限流/i.test(text)) return 'quota';
  if (/附件|unsupported.*(?:media|file)|(?:image|pdf).{0,40}(?:unsupported|not supported)|不支持.*(?:图片|PDF)/i.test(text)) return 'attachment';
  if (status === '404' || /(?:model|deployment)[-_ ]not[-_ ]found|(?:model|deployment).{0,70}(?:does not exist|not found|not supported)|(?:模型|部署).{0,40}(?:不存在|未找到|不可用)|选择 Codex 模型/i.test(text)) return 'missing-model';
  if (/ENOENT|command not found|is not recognized|不是内部或外部命令|CLI.{0,30}未安装|未找到.{0,35}(?:安装|PATH)/i.test(text)) return 'missing-cli';
  if (/服务重启前未完成|ECONNRESET|socket hang up/i.test(text)) return 'interrupted';
  if (/timeout|timed out|超时|aborted|手动终止/i.test(text)) return 'timeout';
  if (/未收到预期的 OK|没有返回正文|no (?:response|reply) body/i.test(text)) return 'unexpected-reply';
  return 'unknown';
}

/** Historical evidence, never a proof of a currently online connection. */
export function receivedRealReply(messages: readonly ChatMessage[] = []) {
  return new Set(messages.filter((message) => {
    const source = messageSource(message);
    return message.role === 'assistant' && message.status === 'done' && message.replyTo &&
      !message.retracted && message.content.trim() && source && source !== 'mock';
  }).map((message) => message.senderId));
}

const eventTypes = new Set<RunEvent['type']>([
  'run_started', 'run_completed', 'run_failed', 'run_aborted', 'node_started', 'node_log', 'node_waiting',
  'node_completed', 'node_failed', 'node_skipped', 'approval_submitted', 'chat_sent', 'chat_started',
  'chat_dispatched', 'chat_claimed', 'chat_completed', 'chat_failed', 'chat_canceled', 'chat_interrupted',
  'chat_edit_queued', 'chat_edit_started', 'chat_retracted', 'chat_reverted', 'chat_revert_failed',
]);

export function safeConnectionLog(events: readonly RunEvent[]) {
  return JSON.stringify({ events: events.map((event) => {
    const time = Date.parse(event.timestamp);
    return {
      type: eventTypes.has(event.type) ? event.type : 'unknown',
      timestamp: Number.isFinite(time) ? new Date(time).toISOString() : undefined,
      durationMs: Number.isFinite(event.durationMs) && event.durationMs! >= 0 ? event.durationMs : undefined,
    };
  }) }, null, 2);
}

export type CatalogState = { catalog: import('../shared/types').ModelCatalog; fetchedAt: number };

export function catalogStatus(loading: boolean, requestFailed: boolean, result: CatalogState | null) {
  if (loading) return 'loading';
  if (requestFailed) return result ? 'stale' : 'unavailable';
  if (!result) return 'unavailable';
  // The existing API returns a usable fallback list with a notice on source errors.
  const notice = result.catalog.notice || '';
  if (/无法读取|未返回|请先登录/.test(notice)) return 'fallback';
  return /使用部署名称|填写此 CLI|确认后在下方/.test(notice) ? 'manual' : 'loaded';
}

export function mcpHttpSetup(origin: string, token: string) {
  const endpoint = origin + '/mcp';
  return {
    preview: token ? endpoint + '?token=••••••' : endpoint,
    clipboard: token ? endpoint + '?token=' + encodeURIComponent(token) : endpoint,
  };
}
