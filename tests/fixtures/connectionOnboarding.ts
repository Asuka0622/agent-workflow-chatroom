import type { ChatMessage, ConnectedAgent, ProviderConfig } from '../../shared/types.js';

export const apiProfile: ProviderConfig = {
  id: 'fixture-api', name: 'Fixture API', shortName: 'Fixture', accentColor: '#123456',
  connectionType: 'openai_api', model: 'fixture-model', apiBaseUrl: 'https://example.invalid/v1',
  apiKey: 'key****abcd', subscriptionHint: '', command: '', args: [], inputMode: 'stdin',
  installCmd: '', loginCmd: '', docsHint: '', timeoutSec: 60,
};

export const timestamp = '2026-12-31T16:00:00.000Z';
export const liveAgent: ConnectedAgent = {
  id: 'fixture-agent', name: 'Fixture Agent', accentColor: '#123456',
  online: true, busy: false, joinedAt: timestamp, lastSeenAt: timestamp,
};
export const actualReply: ChatMessage = {
  id: 'reply', role: 'assistant', senderId: liveAgent.id, senderName: liveAgent.name,
  accentColor: liveAgent.accentColor, memberSource: 'manual', content: 'OK',
  logs: [], status: 'done', replyTo: 'test-message', createdAt: timestamp,
};
