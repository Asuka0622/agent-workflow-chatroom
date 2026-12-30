import { refineSuggestions } from '../promptQuality';
import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Undo2, X } from 'lucide-react';
import { useI18n } from '../i18n';

type Props = {
  value: string;
  disabled: boolean;
  onOpen: () => void;
  onChange: (text: string) => void;
};

export function ComposerEnhance({ value, disabled, onOpen, onChange }: Props) {
  const { tr, isEn } = useI18n();
  const [stage, setStage] = useState<'loading' | 'writing' | 'review' | 'error' | null>(null);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [count, setCount] = useState(0);
  const [original, setOriginal] = useState(false);
  const [modelUsed, setModelUsed] = useState(false);
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  const source = useRef('');
  const request = useRef<AbortController | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLElement>(null);

  function close() {
    request.current?.abort();
    request.current = null;
    setStage(null);
    setError('');
    setOriginal(false);
    setResult('');
  }

  useEffect(() => {
    if (value !== source.current || disabled) close();
    setUndo(prev => prev?.after === value ? prev : null);
  }, [value, disabled]);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!stage) return;
    function outside(e: PointerEvent) {
      if (!popover.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) close();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        close();
        button.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [stage]);

  async function generate() {
    if (request.current || disabled || !value.trim()) return;
    onOpen();
    source.current = value;
    const controller = new AbortController();
    request.current = controller;
    setStage('loading');
    setError('');
    setOriginal(false);
    setCount(0);
    try {
      const { enhancePrompt } = await import('../localPromptModel');
      const english = !/[\u3400-\u9fff]/.test(value) && (isEn || /[a-z]{3}/i.test(value));
      const extra = await enhancePrompt(value, 'chat', controller.signal, () => setStage('writing'), english,
        partial => { if (!controller.signal.aborted) setCount(Array.from(partial).length); });
      if (controller.signal.aborted) return;
      const { checks, accepted } = refineSuggestions(value, extra);
      if (!checks.length && !accepted.length) throw Error('retry');
      const sections = [value.trimEnd()];
      if (checks.length) sections.push('按原文核对\n' + checks.map(line => '- ' + line).join('\n'));
      if (accepted.length) sections.push((english ? 'Steps and deliverables' : '执行步骤与交付要求') +
        '\n' + accepted.map((line, i) => (i + 1) + '. ' + line).join('\n'));
      setModelUsed(accepted.length > 0);
      setResult(sections.join('\n\n'));
      setStage('review');
    } catch (e) {
      if (controller.signal.aborted) return;
      const reason = e instanceof Error ? e.message : '';
      setError(reason === 'too-long' ? tr('超过 1600 个词元，请缩短原文。', 'Shorten the prompt to 1600 tokens.') :
        reason === 'model-file' ? tr('缺少模型，请运行 npm run model:setup 并重新构建。', 'Run npm run model:setup and rebuild.') :
        tr('未能生成有效草稿，原文已保留。', 'Could not enhance this draft. Your text is unchanged.'));
      setStage(result ? 'review' : 'error');
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  function stop() {
    if (!result) { close(); return; }
    request.current?.abort();
    request.current = null;
    setStage('review');
  }

  const label = tr('增强提示词', 'Enhance prompt');
  const loading = stage === 'loading' || stage === 'writing';
  return <>
    {undo && undo.after === value && !stage && <button type="button" className="composer-mic-btn"
      title={tr('撤销增强', 'Undo enhancement')} onClick={() => { setUndo(null); onChange(undo.before); }}>
      <Undo2 size={15}/>
    </button>}
    <button type="button" ref={button} className="composer-mic-btn composer-enhance-btn"
      aria-label={label} aria-expanded={!!stage} disabled={disabled || !value.trim()}
      title={value.trim() ? label + ' · Qwen2.5 0.5B' : tr('输入任务后增强提示词', 'Type a task to enhance')}
      onClick={stage ? close : generate}><Sparkles size={16}/></button>
    {stage && <section className="composer-enhance-panel" ref={popover} aria-label={label}>
      <header><Sparkles size={15}/><strong>{label}</strong><small>{tr('本机', 'Local')} · Qwen2.5 0.5B</small>
        <button type="button" className="mini-icon-btn" title={tr('关闭', 'Close')} onClick={close}><X size={15}/></button>
      </header>
      {error && <div role="alert">{error}</div>}
      {loading && <div role="status">{stage === 'loading' ? tr('正在加载本地模型…', 'Loading local model…') :
        tr('正在细化任务步骤…', 'Refining task steps…')}
        {count > 0 && <small aria-hidden="true"> · {count} {tr('字符', 'chars')}</small>}</div>}
      {stage === 'review' && <>
        <div className="enhance-compare">
          <button type="button" aria-pressed={original} onClick={() => setOriginal(true)}>{tr('原文', 'Original')}</button>
          <button type="button" aria-pressed={!original} onClick={() => setOriginal(false)}>{tr('增强稿', 'Enhanced')}</button>
          <small>{!original && !modelUsed ? tr('仅保留原文约束', 'Original constraints only') :
            Array.from(original ? value : result).length + tr(' 字符', ' chars')}</small>
        </div>
        <textarea className="textarea" key={String(original)} readOnly={original}
          aria-label={original ? tr('原文', 'Original') : tr('增强后的草稿', 'Enhanced draft')}
          value={original ? value : result} onChange={e => setResult(e.target.value)}/>
      </>}
      <footer>
        <small>{tr('仅修改草稿，不会发送', 'Draft only · Never auto-sent')}</small>
        {loading ? <button type="button" className="btn btn-sm" onClick={stop}>{tr('停止', 'Stop')}</button> :
          <button type="button" className="btn btn-sm" onClick={generate}>{tr('重新生成', 'Retry')}</button>}
        {stage === 'review' && <button className="btn btn-ink btn-sm" type="button"
          disabled={original || !result.trim() || value !== source.current || disabled} onClick={() => {
            setUndo({ before: value, after: result });
            onChange(result);
            close();
          }}>{tr('采用', 'Apply')}</button>}
      </footer>
    </section>}
  </>;
}
