/**
 * Official account balance lookups for API providers that publish a balance endpoint.
 * Results are written to the member's quota with balanceSource = 'api' so the UI can label them as live.
 * Subscriptions (Claude / Gemini plans) and closed clients (WorkBuddy, Cursor) have no public endpoint,
 * so those stay manual or agent-reported.
 */
import type { ProviderConfig } from '../shared/types.js';
import { loadProviders, updateMemberQuota } from './store.js';

export interface BalanceResult {
  ok: boolean;
  supported: boolean;
  balanceLabel?: string;
  message?: string;
}

const TIMEOUT_MS = 8000;

async function getJson<T>(url: string, apiKey: string, vendor: string): Promise<T> {
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`${vendor} 余额接口返回 ${resp.status}`);
  return (await resp.json()) as T;
}

function originOf(baseUrl: string, fallback: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return fallback;
  }
}

/** Which vendor's balance endpoint applies to this provider, if any. */
export function balanceVendor(provider: ProviderConfig): string | null {
  if (!provider.apiKey?.trim()) return null;
  const base = (provider.apiBaseUrl || '').toLowerCase();
  if (base.includes('deepseek.com')) return 'DeepSeek';
  if (base.includes('openrouter.ai')) return 'OpenRouter';
  if (base.includes('moonshot.cn') || base.includes('moonshot.ai')) return 'Moonshot';
  if (base.includes('siliconflow.cn') || base.includes('siliconflow.com')) return 'SiliconFlow';
  return null;
}

export async function fetchProviderBalance(provider: ProviderConfig): Promise<BalanceResult> {
  const vendor = balanceVendor(provider);
  if (!vendor) {
    return {
      ok: false,
      supported: false,
      message:
        '这个服务商没有公开的余额查询接口（目前自动支持 DeepSeek / OpenRouter / Moonshot / 硅基流动），可以在下方手动填写额度。',
    };
  }
  const apiKey = provider.apiKey!.trim();
  const base = provider.apiBaseUrl || '';
  let label: string;

  if (vendor === 'DeepSeek') {
    const data = await getJson<{
      is_available?: boolean;
      balance_infos?: Array<{ currency?: string; total_balance?: string }>;
    }>('https://api.deepseek.com/user/balance', apiKey, vendor);
    const first = data.balance_infos?.[0];
    label = first ? `${first.currency || 'CNY'} ${first.total_balance ?? '0'}` : data.is_available ? '可用' : '余额不足';
  } else if (vendor === 'OpenRouter') {
    const data = await getJson<{ data?: { total_credits?: number; total_usage?: number } }>(
      'https://openrouter.ai/api/v1/credits',
      apiKey,
      vendor,
    );
    const remain = Math.max(0, (data.data?.total_credits ?? 0) - (data.data?.total_usage ?? 0));
    label = `USD $${remain.toFixed(4)}`;
  } else if (vendor === 'Moonshot') {
    const origin = originOf(base, 'https://api.moonshot.cn');
    const data = await getJson<{ data?: { available_balance?: number } }>(
      `${origin}/v1/users/me/balance`,
      apiKey,
      vendor,
    );
    const currency = origin.includes('moonshot.ai') ? 'USD' : 'CNY';
    label = `${currency} ${(data.data?.available_balance ?? 0).toFixed(2)}`;
  } else {
    const origin = originOf(base, 'https://api.siliconflow.cn');
    const data = await getJson<{ data?: { totalBalance?: string; balance?: string } }>(
      `${origin}/v1/user/info`,
      apiKey,
      vendor,
    );
    label = `CNY ${data.data?.totalBalance ?? data.data?.balance ?? '0'}`;
  }

  updateMemberQuota(provider.id, {
    balanceLabel: label,
    balanceSource: 'api',
    balanceCheckedAt: new Date().toISOString(),
  });
  return { ok: true, supported: true, balanceLabel: label };
}

const lastAutoRefresh = new Map<string, number>();
const AUTO_REFRESH_GAP_MS = 60_000;

/** After a real API call, refresh that member's official balance (at most once a minute, errors ignored). */
export function autoRefreshBalance(memberId: string): void {
  const provider = loadProviders().find((p) => p.id === memberId);
  if (!provider || provider.forceMock || !balanceVendor(provider)) return;
  const now = Date.now();
  if (now - (lastAutoRefresh.get(memberId) || 0) < AUTO_REFRESH_GAP_MS) return;
  lastAutoRefresh.set(memberId, now);
  void fetchProviderBalance(provider).catch(() => {
    // network or key problems surface when the user refreshes by hand
  });
}
