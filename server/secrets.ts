import { sameCredentialRoute } from '../shared/providerModels.js';
import { HttpError } from './httpErrors.js';
import type { ProviderConfig } from '../shared/types.js';

export const API_KEY_MASK = '****';

export function maskApiKey(key?: string): string {
  if (!key) return '';
  if (key.length <= 8) return API_KEY_MASK;
  return `${key.slice(0, 3)}${API_KEY_MASK}${key.slice(-4)}`;
}

export function isMaskedApiKey(key?: string): boolean {
  return typeof key === 'string' && key.includes(API_KEY_MASK);
}

export function maskProviders(providers: ProviderConfig[]): ProviderConfig[] {
  return providers.map((provider) => ({ ...provider, apiKey: maskApiKey(provider.apiKey) }));
}

/**
 * The browser only ever holds the masked key. When it sends the mask back (or omits the field) the
 * stored key has to survive; a freshly typed key replaces it and an empty string clears it.
 */
export function keepStoredApiKey(incoming: ProviderConfig, stored?: ProviderConfig): ProviderConfig {
  const key = incoming.apiKey;
  if (key === undefined || isMaskedApiKey(key)) {
    // Compare to the latest committed config (not the draft's original snapshot) on every write or probe.
    if (stored?.apiKey && !sameCredentialRoute(incoming, stored)) {
      throw new HttpError('接入方式或服务地址已变化。请重新输入该服务的密钥，或明确清空旧密钥。', 409);
    }
    if (stored && isMaskedApiKey(key) && maskApiKey(stored.apiKey) !== key) {
      throw new HttpError('已保存的密钥已变化。请重新打开配置核对后再试。', 409);
    }
    return { ...incoming, apiKey: stored?.apiKey ?? '' };
  }
  return { ...incoming, apiKey: key };
}

export function keepStoredApiKeys(incoming: ProviderConfig[], stored: ProviderConfig[]): ProviderConfig[] {
  return incoming.map((provider) => keepStoredApiKey(provider, stored.find((s) => s.id === provider.id)));
}
