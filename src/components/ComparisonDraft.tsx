import React, { useEffect, useRef, useState } from 'react';
import { MergeReview } from "./MergeReview";
import { Sparkles, ChevronDown, ChevronUp, Copy, Download, Plus, Undo2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { appendPassage } from '../replyComparison';

function readSelection(dialog: HTMLDialogElement | null) {
  const selection = window.getSelection();
  if (!dialog || !selection || selection.isCollapsed || selection.rangeCount !== 1) return '';
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  const body = (node instanceof Element ? node : node.parentElement)?.closest('.reply-compare-text .md-view');
  if (!body || !dialog.contains(body) || !body.contains(range.endContainer)) return '';
  for (const control of body.querySelectorAll('button, .reply-code-tools, .reply-table-nav')) {
    if (range.intersectsNode(control)) return '';
  }
  return selection.toString().trim();
}

export function ComparisonDraft({ groupId, dialog }: {
  groupId: string;
  dialog: React.RefObject<HTMLDialogElement | null>;
}) {
  const { tr } = useI18n();
  const key = 'ag_comparison_draft:' + groupId;
  const [text, setText] = useState(() => {
    try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
  });
  const [expanded, expand] = useState(!!text);
  const [selected, setSelected] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [notice, setNotice] = useState('');
  const [before, setBefore] = useState<string | null>(null);
  const [review, setReview] = useState(false);
  const [revision, setRevision] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const sync = () => setSelected(!!readSelection(dialog.current));
    document.addEventListener('selectionchange', sync);
    return () => document.removeEventListener('selectionchange', sync);
  }, [dialog]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 2300);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function save(value: string) {
    setText(value);
    setNotice('');
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      setTemporary(false);
    } catch { setTemporary(true); }
  }

  function add() {
    const passage = readSelection(dialog.current);
    if (!passage) return;
    setRevision(false);
    setBefore(text);
    save(appendPassage(text, passage));
    expand(true);
    window.getSelection()?.removeAllRanges();
    requestAnimationFrame(() => {
      const el = editor.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(tr('已复制', 'Copied'));
    } catch {
      expand(true);
      requestAnimationFrame(() => { editor.current?.focus(); editor.current?.select(); });
      setNotice(tr('请按 Ctrl+C 复制', 'Press Ctrl+C to copy'));
    }
  }

  function download() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    link.download = tr('合并稿.md', 'Merged draft.md');
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  const title = tr('合并稿', 'Merged draft');
  if (review) return <footer className="comparison-draft">
    <MergeReview source={text} onClose={() => setReview(false)} onApply={result => {
      setBefore(text);
      setRevision(true);
      save(result);
      setReview(false);
      expand(true);
    }} />
  </footer>;
  const undo = revision ? tr('撤销整理', 'Undo revision') : tr('撤销上次添加', 'Undo last addition');
  const exportTitle = tr('导出 Markdown', 'Export Markdown');
  return <footer className="comparison-draft">
    <div className="comparison-draft-bar">
      <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}{title}
      </button>
      <span role="status">{temporary ? tr('无法保存，关闭前请导出', 'Export before closing') :
        notice || (text ? tr(text.length + ' 字符 · 已存本地', text.length + ' chars · Saved locally') :
          tr('选中任一栏的文字，按顺序加入', 'Select text in either column to add it'))}</span>
      <button type="button" className="draft-append" disabled={!selected}
        onMouseDown={e => e.preventDefault()} onClick={add}><Plus size={15}/>{tr('加入选段', 'Add selection')}</button>
      <button type="button" disabled={!text.trim()} onClick={() => setReview(true)}
        title={tr('仅在本机整理，预览后再采用', 'Local processing. Review before applying.')}>
        <Sparkles size={14}/>{tr('智能整理', 'Organize')}
      </button>
      <button type="button" disabled={before === null} title={undo} aria-label={undo}
        onClick={() => { if (before !== null) save(before); setBefore(null); setRevision(false); }}><Undo2 size={15}/></button>
      <button type="button" disabled={!text.trim()} onClick={copy}><Copy size={14}/>{tr('复制', 'Copy')}</button>
      <button type="button" disabled={!text.trim()} title={exportTitle} aria-label={exportTitle}
        onClick={download}><Download size={15}/></button>
    </div>
    {expanded && <textarea ref={editor} aria-label={title} value={text}
      placeholder={tr('在这里编辑合并后的内容…', 'Edit your merged draft…')}
      onChange={e => { setBefore(null); setRevision(false); save(e.target.value); }} />}
  </footer>;
}
