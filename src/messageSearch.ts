import type { ChatMessage } from '../shared/types';

export function matchingMessages(messages: ChatMessage[], query: string, bookmarks?: ReadonlySet<string>) {
  const needle = query.trim().toLowerCase();
  if (!needle && !bookmarks) return [];
  return messages.filter(m => {
    if (m.retracted || m.status === 'streaming' || (m.role === 'system' && m.content.startsWith('欢迎来到'))) return false;
    if (bookmarks && !bookmarks.has(m.id)) return false;
    if (!needle) return true;
    const text = m.content.toLowerCase();
    return text.includes(needle) || (m.role !== 'user' &&
      text.replace(/`([^`]+)`|\*\*([^*]+)\*\*/g, '$1$2').includes(needle));
  });
}

export function nextMatch(current: number, size: number, step: number) {
  return size ? (current + step + size) % size : -1;
}

// Map matches back to the original text nodes, including matches across bold/inline code.
export function findRanges(root: HTMLElement, query: string) {
  const ranges: Range[] = [];
  const term = query.trim();
  if (!term) return ranges;
  const pattern = new RegExp(term.replace(/[.*+?^${}()[\]\\]/g, '\\$&'), 'giu');
  const blocks = root.matches('.studio-user-text') ? [root] :
    root.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, pre, td, th, blockquote');
  for (const block of blocks) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes: { node: Node; start: number; end: number }[] = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = text.length;
      text += node.nodeValue;
      nodes.push({ node, start, end: text.length });
    }
    let i = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      while (nodes[i].end <= start) i++;
      const range = document.createRange();
      range.setStart(nodes[i].node, start - nodes[i].start);
      while (nodes[i].end < end) i++;
      range.setEnd(nodes[i].node, end - nodes[i].start);
      ranges.push(range);
    }
  }
  return ranges;
}
