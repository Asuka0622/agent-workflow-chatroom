import type { ChatSendPayload, ConnectedAgent, ProviderConfig } from '../shared/types.js';
import { directDesktopOnly, isDesktopMember } from '../shared/relayMember.js';
import { isWebMember, wantsWebDialogue } from './webDialogue.js';
import { hasMention, mentionTokens, removeMention } from '../shared/mentions.js';
import { isCodexSetupName, isCodexSetupProvider } from '../shared/providerModels.js';

/** Member identity used by workflow nodes and chat. A model override applies only to its own run. */
export interface NodeActor {
  id: string;
  shortName: string;
  model?: string;
  avatar?: string;
  accentColor: string;
  isConnectedAgent: boolean;
  provider?: ProviderConfig;
}

export interface MemberDirectory {
  getAgent(id: string): ConnectedAgent | undefined;
  listAgents(): ConnectedAgent[];
}

function agentActor(agent: ConnectedAgent): NodeActor {
  return { id: agent.id, shortName: agent.name, avatar: agent.avatar, accentColor: agent.accentColor, isConnectedAgent: true };
}

function providerActor(provider: ProviderConfig): NodeActor {
  return { id: provider.id, shortName: provider.shortName, avatar: provider.avatar, accentColor: provider.accentColor, isConnectedAgent: false, provider };
}

/**
 * Providers are the caller's snapshot; connected members are looked up live, including on later relay
 * rounds. This code chooses identities, not when or how to dispatch to them.
 */
export class MemberRouter {
  constructor(private readonly directory: MemberDirectory) {}

  resolve(providers: ProviderConfig[], id: string): NodeActor {
    if (id) {
      const agent = this.directory.getAgent(id);
      if (agent) return agentActor(agent);
      const provider = providers.find(p => p.id === id);
      if (provider) return providerActor(provider);
      // Never redirect an explicitly named but missing member's work.
      throw new Error(`找不到成员「${id}」：可能已被删除或改了名字。请重新选择成员。`);
    }
    const firstOnline = this.directory.listAgents().find(a => a.online);
    return firstOnline ? agentActor(firstOnline) : providerActor(providers[0]);
  }

  directTargets(providers: ProviderConfig[], ids?: string[]): NodeActor[] {
    const actors = (Array.isArray(ids) ? ids : []).map(id => {
      // Empty workflow slots may use a default actor; explicit chat recipients never may.
      if (typeof id !== 'string' || !id.trim()) throw new Error('点名成员 ID 不能为空，请重新选择成员。');
      return this.resolve(providers, id);
    });
    if (actors.some(a => a.isConnectedAgent
      ? isCodexSetupName(this.directory.getAgent(a.id)?.modelName || a.shortName)
      : a.provider && isCodexSetupProvider(a.provider))) {
      throw new Error('请先点击「选择 Codex 模型」，再点名要调用的具体模型。');
    }
    const seen = new Set<string>();
    return actors.filter(a => {
      if (seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    });
  }

  /** The turn's chosen recipients stay fixed, but a desktop's live work profile always wins. */
  audience(actors: NodeActor[], desktopMode: ChatSendPayload['desktopMode']) {
    const selected = new Set(actors.map(a => a.id));
    const webActors = actors.filter(a => a.isConnectedAgent && isWebMember(a.id));
    const selectedWeb = new Set(webActors.map(a => a.id));
    const canRelayDesktop = (id: string) => selected.has(id) && isDesktopMember(id) &&
      desktopMode === 'group' && this.directory.getAgent(id)?.relayProfile?.mode !== 'work';
    const allowsFollowUp = (id: string) => !directDesktopOnly(id) || canRelayDesktop(id);
    // A web member can only receive a relay in its own turn or address another selected member.
    const allowsMention = (sender: string, target: string) => allowsFollowUp(target) &&
      (!isWebMember(target) || selectedWeb.has(target)) && (!isWebMember(sender) || selected.has(target));
    return { webActors, canRelayDesktop, allowsFollowUp, allowsMention };
  }

  private relayPeers(providers: ProviderConfig[], senderId: string) {
    const agents = this.directory.listAgents()
      .filter(a => a.online && a.id !== senderId && !isCodexSetupName(a.modelName || a.name))
      .map(a => ({ id: a.id, name: a.name }));
    const pool = providers
      .filter(p => !p.offline && p.id !== senderId && !isCodexSetupProvider(p))
      .map(p => ({ id: p.id, name: p.shortName }));
    return { agents, pool };
  }

  mentioned(text: string, senderId: string, providers: ProviderConfig[]): string[] {
    if (!text || !text.includes('@')) return [];
    const { agents, pool } = this.relayPeers(providers, senderId);
    // A connected identity takes precedence over a provider with the same ID.
    const candidates = [...agents];
    const ids = new Set(agents.map(a => a.id));
    for (const provider of pool) {
      if (!ids.has(provider.id)) candidates.push(provider);
      ids.add(provider.id);
    }
    if (!candidates.length) return [];

    const matched = new Set<string>();
    let remaining = text.toLowerCase();
    // Match longest full names first, so short tokens cannot consume a longer name.
    for (const candidate of [...candidates].sort((a, b) => b.name.length - a.name.length)) {
      if (hasMention(remaining, candidate.name)) {
        matched.add(candidate.id);
        remaining = removeMention(remaining, candidate.name);
      }
    }
    for (const token of mentionTokens(remaining)) {
      if (isCodexSetupName(token) || token.length < 2) continue;
      for (const candidate of candidates) {
        if (token === '全员' || token === 'all' ||
            candidate.name.toLowerCase().includes(token) || candidate.id.toLowerCase().includes(token)) {
          matched.add(candidate.id);
        }
      }
    }
    return [...matched];
  }

  relayHint(providers: ProviderConfig[], senderId: string, maxRounds: number, round: number): string {
    const { agents, pool } = this.relayPeers(providers, senderId);
    const names = [...new Set([...agents, ...pool].map(p => `@${p.name}`))];
    if (names.length === 0) return '';
    const limitLabel = maxRounds === -1
      ? `当前为无限互聊模式（第 ${round + 1} 轮，用户可随时点击停止）`
      : `当前剩余可接力轮数：${Math.max(0, maxRounds - round)} 轮`;
    return `\n\n【群聊互聊接力说明】${limitLabel}。群里其他在线成员：${names.join('、')}。如果你想继续向某位成员发言或追问，请在正文中直接 @对方完整名字，系统会自动接力给他；若话题已自然收尾无需继续，则不要 @任何人。\n@ 别人交接时写清楚三件事：你已经做完了什么、要他具体做什么、还有哪些没定的地方。他看不到你的思考过程，只看得到你这条回复。`;
  }
}

/** Select the initial speaking mode without scheduling anything or changing the transcript. */
export function planConversation(
  payload: Pick<ChatSendPayload, 'conversationMode' | 'autoRelayMaxRounds' | 'editMode'>,
  content: string,
  targetCount: number,
  attachmentCount: number,
) {
  const raw = payload.autoRelayMaxRounds;
  const autoRelayMaxRounds = raw === -1 ? -1
    : typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(999, Math.floor(raw)) : 0;
  const relayEnabled = autoRelayMaxRounds !== 0 && !attachmentCount;
  const group = targetCount >= 2 && !payload.editMode && !attachmentCount;
  const free = group && (payload.conversationMode === 'free' ||
    (payload.conversationMode !== 'ordered' && /自由聊|自由发言|不用轮流|不必轮流/.test(content)));
  const dialogue = group && !free && (payload.conversationMode === 'ordered' ||
    (targetCount === 2 && wantsWebDialogue(content)));
  return { autoRelayMaxRounds, relayEnabled, free, dialogue, ordered: dialogue && payload.conversationMode === 'ordered' };
}
