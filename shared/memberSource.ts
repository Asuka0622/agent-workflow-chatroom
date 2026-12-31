import type {ChatMessage,ConnectedAgent,ProviderConfig} from './types.js';
import {directDesktopOnly} from './relayMember.js';

const sources={
  desktop:['桌面版','Desktop'],web:['网页版','Web'],cli:['CLI','CLI'],api:['API','API'],
  manual:['手动接入','Manual'],mock:['模拟','Mock'],
} as const;
export type MemberSource=keyof typeof sources;

export function providerSource(p:Pick<ProviderConfig,'connectionType'>):MemberSource {
  return !p.connectionType||p.connectionType==='cli'?'cli':'api';
}

function adapterSource(id:string):MemberSource|undefined {
  if(id.startsWith('botapi-'))return 'api';
  if(id.startsWith('botcopy-'))return 'manual';
  if(directDesktopOnly(id))return 'desktop';
  if(/^(doubao|deepseek)-web-/.test(id))return 'web';
}

export function agentSource(a:Pick<ConnectedAgent,'id'|'relayParent'|'trigger'|'relayName'>):MemberSource {
  const known=adapterSource(a.relayParent||a.id);
  if(known)return known;
  if(a.trigger?.type==='cli')return 'cli';
  if(a.trigger?.type==='webhook')return 'api';
  const relay=a.relayName?.trim()||'';
  if(/^(网页版|Web)$/i.test(relay))return 'web';
  if(/^(桌面版|Desktop|WorkBuddy|Claude Desktop|Cherry Studio)$/i.test(relay))return 'desktop';
  if(/^(API|CLI)$/i.test(relay))return relay.toLowerCase() as 'api'|'cli';
  return 'manual';
}

export function messageSource(m:Pick<ChatMessage,'memberSource'|'senderId'|'stageTitle'>,current?:MemberSource) {
  if(m.memberSource)return m.memberSource;
  const stage=m.stageTitle||'';
  if(stage.endsWith('群聊 · 模拟'))return 'mock';
  if(stage.endsWith('群聊 · 订阅 CLI'))return 'cli';
  if(stage.endsWith('群聊 · API'))return 'api';
  return adapterSource(m.senderId)||current;
}

// Presentation only. Keep names and exact @mention tokens unchanged in storage and prompts.
export function memberLabel(name:string,source?:MemberSource,en=false){
  if(!source)return name;
  const base=name.replace(/(?:\s*[(（](?:桌面版|网页版|CLI|API|Desktop|Web|手动接入|Manual|模拟|Mock)[)）])+$/i,'').trimEnd()||name;
  return base+(en?' ('+sources[source][1]+')':'（'+sources[source][0]+'）');
}
