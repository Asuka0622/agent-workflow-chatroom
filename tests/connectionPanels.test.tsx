import React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { InviteAgentModal } from '../src/components/InviteAgentModal';
import { CatalogReadiness, ModelPickerModal } from '../src/components/ModelPickerModal';
import { ProvidersModal } from '../src/components/ProvidersModal';
import { TroubleshootModal } from '../src/components/TroubleshootModal';
import { ProviderVerification } from '../src/components/ConnectionHelp';
import { I18nProvider } from '../src/i18n';
import type { WorkflowRun } from '../shared/types';
import { actualReply, apiProfile, liveAgent, timestamp } from './fixtures/connectionOnboarding';

const unexpected = () => { throw new Error('A static panel must not take an action'); };

function renderEnglish(element: React.ReactNode) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'en' } });
  try { return renderToStaticMarkup(<I18nProvider>{element}</I18nProvider>); }
  finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

test('invite distinguishes discovered sources from joined members and offers a text-first check', () => {
  const html = renderEnglish(<InviteAgentModal discovering={false}
    sources={[{ id: 'codex', label: 'Fixture CLI' }]} providers={[apiProfile]} webStates={{}}
    roomId="room" agents={[liveAgent]} onPick={unexpected} onMention={unexpected} onJoined={unexpected}
    onClose={unexpected} onRenameAgent={unexpected} onDeleteAgent={unexpected} />);
  assert.match(html, /role="dialog".*aria-label="Add member"/);
  assert.match(html, /Sources \(send unverified\).*Fixture CLI.*Joined · Can mention/s);
  assert.match(html, /To verify: mention one member with text only/);
  assert.doesNotMatch(html, /key\*\*\*\*abcd/);
});

test('model pool distinguishes configured from verified and does not expose keys in the default view', () => {
  const html = renderEnglish(<ProvidersModal providers={[apiProfile]} onClose={unexpected} onSaved={unexpected} />);
  assert.match(html, /role="dialog".*aria-labelledby="pool-title"/);
  assert.match(html, /Configured, not proof of connectivity/);
  assert.match(html, /Connection status and attachments/);
  assert.doesNotMatch(html, /Real text send verified|key\*\*\*\*abcd/);
});

test('real-send control discloses possible spending, marks an edited result stale, and exposes safe fixes', () => {
  const none = renderEnglish(<ProviderVerification provider={apiProfile} onTest={unexpected} />);
  assert.match(none, /may use quota or incur a charge/);
  assert.match(none, /aria-describedby="[^"]+"/);
  assert.doesNotMatch(none, /Real text send verified/);
  const probe = { snapshot: apiProfile, result: { ok: true, latencyMs: 500 } };
  const verified = renderEnglish(<ProviderVerification provider={apiProfile} probe={probe} onTest={unexpected} />);
  assert.match(verified, /Real text send verified/);
  const stale = renderEnglish(<ProviderVerification provider={{ ...apiProfile, model: 'changed' }} probe={probe} onTest={unexpected} />);
  assert.match(stale, /Configuration changed; test is stale/);
  assert.doesNotMatch(stale, /Real text send verified/);
  const failed = renderToStaticMarkup(<ProviderVerification provider={apiProfile}
    probe={{ snapshot: apiProfile, result: { ok: false, latencyMs: 20, issue: 'auth' } }} onTest={unexpected} />);
  assert.match(failed, /登录或密钥未通过/);
  assert.match(failed, /复制修复步骤/);
  assert.doesNotMatch(failed, /key\*\*\*\*abcd/);
});

test('model picker reports startup and stale-list states without claiming send success', () => {
  const startup = renderEnglish(<ModelPickerModal source={{ id: 'fixture', label: 'Fixture' }} onClose={unexpected} onJoined={unexpected} />);
  assert.match(startup, /Reading the model catalog/);
  assert.match(startup, /aria-busy="true"/);
  assert.match(startup, /disabled=""[^>]*>[^<]*(?:<svg[^>]*>.*?<\/svg>\s*)?Refresh models/s);
  const stale = renderEnglish(<CatalogReadiness failed loading={false}
    result={{ catalog: { models: [], allowManual: true }, fetchedAt: Date.parse(timestamp) }} />);
  assert.match(stale, /previous list is for reference only/);
  assert.match(stale, /<time dateTime=/);
});

test('diagnostics shows registration separately from receipt and describes the safe export', () => {
  const run: WorkflowRun = {
    id: 'fixture-room', title: 'Fixture', requirement: '', repoPath: '', branchName: '',
    executionMode: 'real', autoMergeEnabled: false, autoDeployEnabled: false, checkCommand: '',
    deployCommand: '', status: 'idle', createdAt: timestamp, updatedAt: timestamp, nodes: {},
    messages: [actualReply], events: [],
  };
  const html = renderEnglish(<TroubleshootModal agents={[liveAgent]} run={run}
    onClose={unexpected} onOpenProviders={unexpected} onStopStandby={unexpected}
    onDetectCli={unexpected} onToast={unexpected} />);
  assert.match(html, /Registered · Manual wake required/);
  assert.match(html, /Real reply received in this session/);
  assert.match(html, /not raw logs, IDs, or messages/);
  assert.match(html, /aria-label="Close"/);
});
