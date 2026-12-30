import { PromptTools } from './PromptTools';
import React, { useRef, useState } from 'react';
import { Maximize2, Minimize2, Save, Sparkles, Eye } from 'lucide-react';
import { useI18n } from '../i18n';
import type { WorkflowNodeConfig, WorkflowRun } from '../../shared/types';

type Props = {
  node: WorkflowNodeConfig;
  nodes: WorkflowNodeConfig[];
  value: string;
  onChange: (value: string) => void;
  onSave: () => Promise<void>;
  dirty: boolean;
  busy: boolean;
  run?: WorkflowRun | null;
  providerName?: string;
};

export function insertVariable(text: string, start: number, end: number, token: string) {
  return { text: text.slice(0, start) + token + text.slice(end), caret: start + token.length };
}

function transfer(from: HTMLTextAreaElement, to: HTMLTextAreaElement, toggle: () => void) {
  const { selectionStart, selectionEnd, selectionDirection } = from;
  const extent = from.scrollHeight - from.clientHeight;
  const position = extent > 0 ? from.scrollTop / extent : 0;
  toggle();
  to.scrollTop = position * Math.max(0, to.scrollHeight - to.clientHeight);
  to.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  to.focus({ preventScroll: true });
}

export function PromptEditor({ node, nodes, value, onChange, onSave, dirty, busy, run, providerName }: Props) {
  const { tr } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const inline = useRef<HTMLTextAreaElement>(null);
  const expanded = useRef<HTMLTextAreaElement>(null);
  const upstream = node.dependsOn.map(id => nodes.find(n => n.id === id))
    .filter((n): n is WorkflowNodeConfig => !!n && n.kind !== 'human_input');
  const variables = [
    ['{{requirement}}', tr('需求', 'Requirement')],
    ['{{previousOutput}}', tr('上游产出', 'Previous output')],
    ['{{repoContext}}', tr('仓库上下文', 'Repo context')],
  ];
  const heading = tr('提示词模板', 'Prompt template');
  const chars = Array.from(value).length;
  const count = tr(`${chars} 字符`, `${chars} characters`);

  type Mode = 'preview' | 'enhance';
  const [mode, setMode] = useState<Mode | null>(null);
  const [undo, setUndo] = useState<{ old: string; next: string } | null>(null);
  function open(tool: Mode | null = null) {
    setMode(tool);
    if (!dialog.current || !inline.current || !expanded.current) return;
    transfer(inline.current, expanded.current, () => dialog.current?.showModal());
  }
  function close() {
    if (!dialog.current || !inline.current || !expanded.current) return;
    transfer(expanded.current, inline.current, () => dialog.current?.close());
    setMode(null);
  }
  function insert(token: string) {
    const area = dialog.current?.open ? expanded.current : inline.current;
    if (!area) return;
    const { selectionStart, selectionEnd } = area;
    area.focus({ preventScroll: true });
    area.setSelectionRange(selectionStart, selectionEnd);
    // Native insertion preserves the browser's textarea undo history when available.
    if (document.execCommand?.('insertText', false, token)) return;
    const next = insertVariable(area.value, selectionStart, selectionEnd, token);
    area.value = next.text;
    area.setSelectionRange(next.caret, next.caret);
    onChange(next.text);
  }

  function fields(full: boolean) {
    return <>
      <div className="cc-prompt-tools">
        {variables.map(([token, name]) =>
          <button type="button" key={token} title={token} onClick={() => insert(token)}>+ {name}</button>)}
      </div>
      <textarea className="textarea" aria-label={heading} rows={8} spellCheck={false}
        id={full ? 'cc-prompt-expanded' : 'cc-edit-prompt'} ref={full ? expanded : inline}
        value={value} onChange={e => onChange(e.target.value)} />
      {upstream.length > 0 && <div className="cc-ref-chips">
        {upstream.map(dep => <span className="cc-ref-chip" key={dep.id}>
          <em title={dep.title}>{dep.title}</em>
          {(['summary', 'full'] as const).map(kind => {
            const token = '{{' + kind + '.' + dep.id + '}}';
            const label = kind === 'summary' ? tr('摘要', 'Summary') : tr('全文', 'Full text');
            return <button key={kind} type="button" title={token} aria-label={dep.title + ' · ' + label}
              onClick={() => insert(token)}>{label}</button>;
          })}
        </span>)}
      </div>}
    </>;
  }

  return <div className="cc-field cc-prompt">
    <div className="cc-prompt-bar">
      <label htmlFor="cc-edit-prompt">{heading}</label>
      <small>{count}</small>
      <button type="button" aria-haspopup="dialog" onClick={() => open()}>
        <Maximize2 size={13}/>{tr('全屏编辑', 'Expand')}
      </button>
    </div>
    <div className="cc-prompt-actions">
      <button type="button" onClick={() => open('enhance')}><Sparkles size={14}/>{tr('增强提示词', 'Enhance')}</button>
      <button type="button" onClick={() => open('preview')}><Eye size={14}/>{tr('实时预览', 'Preview')}</button>
    </div>
    {fields(false)}
    <dialog className="cc-prompt-dialog" ref={dialog} aria-labelledby="cc-prompt-heading"
      onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation(); }}
      onCancel={e => { e.preventDefault(); close(); }}>
      <div className="cc-prompt-bar">
        <strong id="cc-prompt-heading">{node.title} · {heading}</strong>
        <button type="button" onClick={close} title="Esc"><Minimize2 size={15}/>{tr('返回配置', 'Back')}</button>
      </div>
      <div className="cc-prompt-actions">
        <button type="button" aria-pressed={mode === 'enhance'} onClick={() => setMode(mode === 'enhance' ? null : 'enhance')}>
          <Sparkles size={14}/>{tr('增强提示词', 'Enhance')}</button>
        <button type="button" aria-pressed={mode === 'preview'} onClick={() => setMode(mode === 'preview' ? null : 'preview')}>
          <Eye size={14}/>{tr('实时预览', 'Preview')}</button>
        {undo && undo.next === value && <button type="button" onClick={() => { onChange(undo.old); setUndo(null); }}>
          {tr('撤销增强', 'Undo enhancement')}</button>}
      </div>
      <div className="cc-prompt-split">
        <div className="cc-prompt-original">{fields(true)}</div>
        {mode && <PromptTools key={mode} mode={mode} node={node} nodes={nodes} value={value} run={run}
          providerName={providerName} apply={next => {
            setUndo({ old: value, next });
            onChange(next);
            setMode('preview');
          }}/>}
      </div>
      <div className="cc-prompt-bar">
        <small>{count}</small>
        {dirty && !busy && <small>{tr('节点未保存', 'Unsaved node')}</small>}
        <button type="button" className="btn btn-ink btn-sm" disabled={!dirty || busy}
          title="Ctrl/⌘ S" onClick={() => void onSave()}>
          <Save size={14}/>{busy ? tr('保存中…', 'Saving…') : tr('保存节点', 'Save node')}
        </button>
      </div>
    </dialog>
  </div>;
}
