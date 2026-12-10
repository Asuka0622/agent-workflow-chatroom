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
    return { ...incoming, apiKey: stored?.apiKey ?? '' };
  }
  return { ...incoming, apiKey: key };
}

export function keepStoredApiKeys(incoming: ProviderConfig[], stored: ProviderConfig[]): ProviderConfig[] {
  return incoming.map((provider) => keepStoredApiKey(provider, stored.find((s) => s.id === provider.id)));
}
