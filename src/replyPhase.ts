import type { ChatMessage } from '../shared/types';

export function replyPhase(msg: ChatMessage) {
  if (msg.status !== 'streaming') return msg.status;
  if (msg.steps?.some(step => step.status === 'running' && step.kind !== 'think')) return 'working';
  if (msg.liveText?.trim()) return 'writing';
  return 'waiting';
}

export function completedReplies(previous: ChatMessage[], current: ChatMessage[]) {
  const pending = new Set(previous.filter(m => m.role === 'assistant' && m.status === 'streaming').map(m => m.id));
  if (!pending.size) return [];
  return current.filter(m => pending.has(m.id) && m.status === 'done' && !m.retracted);
}
