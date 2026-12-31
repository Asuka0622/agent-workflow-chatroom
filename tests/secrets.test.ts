import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ProviderConfig } from '../shared/types.js';
import { isMaskedApiKey, keepStoredApiKey, keepStoredApiKeys, maskApiKey, maskProviders } from '../server/secrets.js';

const provider = (id: string, apiKey?: string): ProviderConfig => ({
  id,
  name: id,
  shortName: id,
  accentColor: '#64748b',
  subscriptionHint: '',
  command: 'node',
  args: [],
  inputMode: 'stdin',
  installCmd: '',
  loginCmd: '',
  docsHint: '',
  timeoutSec: 60,
  apiKey,
});

describe('API keys never leave the server in clear text', () => {
  test('maskApiKey keeps only the first 3 and last 4 characters', () => {
    assert.equal(maskApiKey('sk-qa-SECRET-1234567890'), 'sk-****7890');
    assert.equal(maskApiKey('abcdefghijkl'), 'abc****ijkl');
  });

  test('short and empty keys are fully masked', () => {
    assert.equal(maskApiKey('12345678'), '****');
    assert.equal(maskApiKey('abc'), '****');
    assert.equal(maskApiKey(''), '');
    assert.equal(maskApiKey(undefined), '');
  });

  test('isMaskedApiKey recognises the mask', () => {
    assert.equal(isMaskedApiKey('sk-****7890'), true);
    assert.equal(isMaskedApiKey('sk-real-key'), false);
    assert.equal(isMaskedApiKey(undefined), false);
  });

  test('maskProviders masks every member without touching the rest', () => {
    const masked = maskProviders([provider('a', 'sk-qa-SECRET-1234567890'), provider('b')]);
    assert.equal(masked[0].apiKey, 'sk-****7890');
    assert.equal(masked[0].id, 'a');
    assert.equal(masked[1].apiKey, '');
  });

  test('sending the mask back keeps the stored key', () => {
    const stored = provider('a', 'sk-real-1234567890');
    assert.equal(keepStoredApiKey(provider('a', 'sk-****7890'), stored).apiKey, 'sk-real-1234567890');
    assert.equal(keepStoredApiKey(provider('a'), stored).apiKey, 'sk-real-1234567890');
  });

  test('a new key replaces the stored one and an empty string clears it', () => {
    const stored = provider('a', 'sk-real-1234567890');
    assert.equal(keepStoredApiKey(provider('a', 'sk-brand-new-key'), stored).apiKey, 'sk-brand-new-key');
    assert.equal(keepStoredApiKey(provider('a', ''), stored).apiKey, '');
    assert.equal(keepStoredApiKey(provider('a', 'sk-****7890')).apiKey, '');
  });

  test('a saved key requires the same endpoint and protocol, including when a draft omits the key', () => {
    const base = { ...provider('a', 'sk-real-1234567890'), connectionType: 'openai_api' as const, apiBaseUrl: 'https://fixture.invalid/one' };
    for (const key of [maskApiKey(base.apiKey), undefined]) {
      const draft = { ...base, apiKey: key };
      assert.equal(keepStoredApiKey({ ...draft, apiBaseUrl: base.apiBaseUrl + '/' }, base).apiKey, base.apiKey);
      assert.throws(() => keepStoredApiKey({ ...draft, apiBaseUrl: 'https://fixture.invalid/two' }, base), /服务地址已变化/);
      assert.throws(() => keepStoredApiKey({ ...draft, connectionType: 'anthropic_api' }, base), /服务地址已变化/);
    }
    assert.throws(() => keepStoredApiKey({ ...base, apiKey: 'sk-****0000' }, base), /密钥已变化/);
    for (const key of ['', 'retyped-key']) {
      assert.equal(keepStoredApiKey({ ...base, apiBaseUrl: 'https://other.invalid', apiKey: key }, base).apiKey, key);
    }
  });

  test('keepStoredApiKeys matches members by id', () => {
    const stored = [provider('a', 'sk-aaa-11111111'), provider('b', 'sk-bbb-22222222')];
    const next = keepStoredApiKeys([provider('a', 'sk-****1111'), provider('b', 'sk-new-b')], stored);
    assert.equal(next[0].apiKey, 'sk-aaa-11111111');
    assert.equal(next[1].apiKey, 'sk-new-b');
  });
});
