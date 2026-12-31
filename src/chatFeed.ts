import type { ChatMessage } from '../shared/types';

/** Derive the active feed once per room snapshot, never per rendered reply or composer edit. */
export function buildChatFeed(messages: readonly ChatMessage[]) {
  const byId = new Map<string, ChatMessage>();
  const visible: ChatMessage[] = [];
  const pending: ChatMessage[] = [];
  const repliers = new Set<string>();
  let hasUser = false;
  let hasNotice = false;
  let messageCount = 0;
  let doneAssistantCount = 0;
  let hasStreamingMsg = false;
  let lastRealMessage: ChatMessage | undefined;

  for (const msg of messages) {
    byId.set(msg.id, msg);
    const welcome = msg.role === 'system' && msg.content.startsWith('欢迎来到');
    if (msg.role === 'system') {
      if (!welcome) hasNotice = true;
    } else {
      messageCount++;
      lastRealMessage = msg;
    }
    if (!welcome && msg.status !== 'streaming') visible.push(msg);

    if (msg.role === 'user') {
      hasUser = true;
      repliers.clear();
    } else if (msg.role === 'assistant') {
      if (hasUser) repliers.add(msg.senderId);
      if (msg.status === 'done') doneAssistantCount++;
      if (msg.status === 'streaming') {
        hasStreamingMsg = true;
        if (!msg.retracted) pending.push(msg);
      }
    }
  }

  return {
    getMessage: (id?: string) => id === undefined ? undefined : byId.get(id),
    visible, pending, messageCount, lastRealMessage, doneAssistantCount, hasStreamingMsg,
    isFreshRoom: messageCount === 0 && !hasNotice,
    repliers: [...repliers],
  };
}
