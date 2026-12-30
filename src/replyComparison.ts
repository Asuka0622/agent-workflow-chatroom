import type { ChatMessage } from '../shared/types';

export function comparableReplies(messages: ChatMessage[]) {
  return messages.filter(m => m.role === 'assistant' && m.status === 'done' && !m.retracted && m.content.trim());
}

// Prefer a different author, but still allow two iterations from the same member.
export function comparisonPair(messages: ChatMessage[], preferred?: string) {
  const left = messages.find(m => m.id === preferred) ?? messages[0];
  const right = messages.find(m => m.senderId !== left?.senderId) ?? messages.find(m => m.id !== left?.id);
  return left && right ? [left.id, right.id] as const : null;
}

export function appendPassage(draft: string, selection: string) {
  const text = selection.trim();
  if (!text) return draft;
  if (!draft.trim()) return text;
  const separator = draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n';
  return draft + separator + text;
}

// Avoid treating repeated lines inside a code block or table as duplicate prose.
export function prepareMerge(source: string) {
  const structured = /(?:^|\n)\s*(?:```|~~~|\|)|\|[ \t]*:?-{3,}:?[ \t]*\||^(?: {4}|\t)\S/m.test(source);
  if (structured) return { body: source, structured, removed: 0 };
  const seen = new Set<string>();
  let removed = 0;
  const body = source.trim().split(/\n[ \t]*\n+/).filter(block => {
    const key = block.trim();
    if (!seen.has(key)) { seen.add(key); return true; }
    removed++;
    return false;
  }).join('\n\n');
  return { body, structured, removed };
}

export function plausibleMerge(source: string, result: string) {
  const text = result.trim();
  if (!text || text === source.trim() || text.length < source.length * 0.55 ||
      text.length > source.length * 1.6 + 20 || /<\|im_|```/.test(text)) return false;
  // Small models sometimes echo a complete sentence at the end of an otherwise valid edit.
  const sentences = (s: string) => s.split(/[。！？!?\n]|\.\s+/)
    .map(line => line.replace(/\s+/g, '').replace(/\.$/, '')).filter(line => line.length >= 5);
  const original = sentences(source);
  const seen = new Set<string>();
  for (const line of sentences(text)) {
    if (seen.has(line) && original.filter(s => s === line).length < 2) return false;
    seen.add(line);
  }
  const facts = (s: string) => (s.match(/https?:\/\/[^\s，。；）]+|`[^`]+`|\d+(?:[.:/-]\d+)*%?/g) ?? []).sort();
  return JSON.stringify(facts(source)) === JSON.stringify(facts(text));
}
