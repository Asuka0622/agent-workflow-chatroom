import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, MessageCircleQuestion, TextQuote, WandSparkles } from 'lucide-react';
import { useI18n } from '../i18n';

type Picked = { id: string; text: string; left: number; top: number };
const selector = '.studio-user-text, .chat-brief-text, .fold-content .md-view';

export function selectedPassage(feed: HTMLElement, selection: Selection | null): Picked | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const body = (start instanceof Element ? start : start.parentElement)?.closest(selector);
  if (!body || !feed.contains(body) || !body.contains(range.endContainer)) return null;
  const row = body.closest<HTMLElement>('[data-chat-id]');
  if (!row?.dataset.chatId || row.classList.contains('is-retracted')) return null;
  for (const control of body.querySelectorAll('button, .reply-code-tools, .reply-table-nav')) {
    if (range.intersectsNode(control)) return null;
  }
  const text = selection.toString();
  if (!text.trim()) return null;
  const bounds = feed.getBoundingClientRect();
  const rects = Array.from(range.getClientRects()).filter(r =>
    r.width && r.height && r.bottom > bounds.top && r.top < bounds.bottom);
  const rect = selection.focusNode === start && selection.focusOffset === range.startOffset
    ? rects[0] : rects[rects.length - 1];
  if (!rect) return null;
  const left = (rect.left + rect.right) / 2;
  const top = rect.bottom + 52 < Math.min(bounds.bottom, window.innerHeight)
    ? rect.bottom + 7 : Math.max(6, rects[0].top - 47);
  return { id: row.dataset.chatId, text, left, top };
}

export function SelectionQuote({ feed, onQuote, notify }: {
  feed: React.RefObject<HTMLDivElement | null>;
  onQuote: (id: string, text: string, instruction?: string) => void;
  notify: (message: string) => void;
}) {
  const { tr } = useI18n();
  const [picked, setPicked] = useState<Picked | null>(null);
  useEffect(() => {
    const root = feed.current;
    if (!root) return;
    const clear = () => setPicked(null);
    const update = () => setPicked(selectedPassage(root, window.getSelection()));
    const down = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.selection-quote'))) clear();
    };
    const up = (e: MouseEvent) => {
      if (e.button === 0 && e.target instanceof Node && root.contains(e.target)) update();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clear();
      else if (e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) update();
    };
    const changed = () => { if (window.getSelection()?.isCollapsed) clear(); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('mouseup', up);
    document.addEventListener('keyup', key);
    document.addEventListener('selectionchange', changed);
    window.addEventListener('scroll', clear, true);
    window.addEventListener('resize', clear);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('mouseup', up);
      document.removeEventListener('keyup', key);
      document.removeEventListener('selectionchange', changed);
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('resize', clear);
    };
  }, [feed]);
  if (!picked) return null;
  function quote(instruction?: string) {
    if (!picked) return;
    setPicked(null);
    window.getSelection()?.removeAllRanges();
    onQuote(picked.id, picked.text, instruction);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setPicked(null);
      notify(tr('已复制选段', 'Selection copied'));
    } catch {
      notify(tr('无法访问剪贴板，请用 Ctrl+C 复制', 'Clipboard unavailable. Use Ctrl+C to copy.'));
    }
  }

  return createPortal(<div className="selection-quote" role="group" aria-label={tr('选段操作', 'Selection actions')}
    style={{ left: picked.left, top: picked.top }}
    ref={el => {
      if (!el) return;
      const half = el.offsetWidth / 2;
      el.style.left = Math.max(8 + half, Math.min(window.innerWidth - 8 - half, picked.left)) + 'px';
    }}
    onMouseDown={e => e.preventDefault()}>
    <button type="button" onClick={() => copy(picked.text)}>
      <Copy size={14} />{tr('复制', 'Copy')}
    </button>
    <button type="button" onClick={() => quote()} aria-label={tr('引用选段', 'Quote selection')}>
      <TextQuote size={15} />{tr('引用', 'Quote')}
    </button>
    <button type="button" title={tr('引用选段并填写解释请求', 'Draft a request for an explanation')}
      onClick={() => quote(tr('请用通俗的语言解释这段话，并举一个具体的例子。', 'Explain this passage in plain language and give one concrete example.'))}>
      <MessageCircleQuestion size={14} />{tr('解释', 'Explain')}
    </button>
    <button type="button" title={tr('引用选段并填写润色请求', 'Draft a request to polish this passage')}
      onClick={() => quote(tr('请润色这段文字，保留原意和关键信息，让表达更自然、简洁。只返回润色后的版本。', 'Polish this passage for clarity and concision. Preserve its meaning and key details. Return only the revised text.'))}>
      <WandSparkles size={14} />{tr('润色', 'Polish')}
    </button>
  </div>, document.body);
}
