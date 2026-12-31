import type { ChatAttachment, ChatMessage } from '../shared/types';

const prefix = 'quote:';
const excerpt = 'excerpt:';
export const isQuote = (file: ChatAttachment) => (file.id.startsWith(prefix) || file.id.startsWith(excerpt)) && file.mimeType === 'text/plain';

export function quoteSource(file: ChatAttachment, getMessage: (id: string) => ChatMessage | undefined) {
  const source = getMessage(file.id.slice(file.id.indexOf(':') + 1));
  return source && !source.retracted && source.status !== 'streaming' ? source : undefined;
}

export function makeQuote(message: ChatMessage, label: string, selection?: string): ChatAttachment {
  const body = (selection ?? message.content).trim();
  // Keep within the server's 12,000 UTF-16 unit attachment limit.
  const clipped = body.length > 12000;
  const textContent = clipped ? body.slice(0, 11999).replace(/[\uD800-\uDBFF]$/, '') + '…' : body;
  return {
    id: (selection ? excerpt : prefix) + message.id,
    name: label,
    mimeType: 'text/plain',
    size: new TextEncoder().encode(textContent).length,
    textContent,
  };
}

export function replaceQuote(files: ChatAttachment[], quote: ChatAttachment) {
  return [quote, ...files.filter(file => !isQuote(file))];
}

export type QuoteDraft = { before: string; after: string };

// Only undo our own untouched instruction. A user edit always wins.
export function quoteDraft(current: string, previous?: QuoteDraft, instruction?: string): QuoteDraft {
  const before = previous?.after === current ? previous.before : current;
  const after = instruction ? before + (before && !before.endsWith('\n') ? '\n' : '') + instruction : before;
  return { before, after };
}
