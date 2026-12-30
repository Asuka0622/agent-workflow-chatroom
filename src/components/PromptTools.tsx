import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { previewPrompt } from '../promptPreview';
import type { WorkflowNodeConfig, WorkflowRun } from '../../shared/types';

type Props = {
  mode: 'preview' | 'enhance';
  node: WorkflowNodeConfig;
  nodes: WorkflowNodeConfig[];
  run?: WorkflowRun | null;
  providerName?: string;
  value: string;
  apply: (text: string) => void;
};

export function PromptTools({ mode, node, nodes, run, providerName, value, apply }: Props) {
  const { tr, isEn } = useI18n();
  const preview = useMemo(() => mode === 'preview'
    ? previewPrompt(value, node, nodes, run, providerName, isEn)
    : null, [mode, value, node, nodes, run, providerName, isEn]);
  const [source, setSource] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [partial, setPartial] = useState('');
  const [error, setError] = useState('');
  const [stage, setStage] = useState<'loading' | 'writing' | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  async function generate() {
    if (request.current || !value.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    setStage('loading');
    setPartial('');
    setError('');
    try {
      const { enhancePrompt } = await import('../localPromptModel');
      const english = !/[\u3400-\u9fff]/.test(value) && (isEn || /[a-z]{3}/i.test(value.replace(/\{\{.*?\}\}/g, '')));
      const text = await enhancePrompt(value, node.kind, controller.signal, () => setStage('writing'), english, setPartial);
      if (!controller.signal.aborted) {
        setSource(value);
        setSuggestion(text);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        const code = e instanceof Error ? e.message : '';
        setError(code === 'too-long' ? tr('提示词超过 1600 个词元，请缩短后再试。', 'Shorten the prompt to 1600 tokens or less.') :
          code === 'model-file' ? tr('缺少完整模型，请运行 npm run model:setup 后重新构建。', 'Run npm run model:setup and rebuild.') :
          code === 'retry' ? tr('没有生成完整的新建议，请重试。', 'No complete suggestion. Try again.') :
          tr('本机推理失败，请检查可用内存和浏览器 WebAssembly 支持。', 'Local inference failed. Check memory and WebAssembly support.'));
      }
    } finally {
      setPartial('');
      request.current = null;
      setStage(null);
    }
  }

  if (preview) return <section className="cc-prompt-side" aria-label={tr('模板预览', 'Template preview')}>
    <strong>{tr('模板预览', 'Template preview')}</strong>
    <small>{run ? tr('使用当前运行记录', 'Current run') : tr('暂无匹配的运行记录', 'No matching run')}
      {node.kind === 'review_loop' && tr(' · 首轮', ' · First round')}
      {!value && node.kind !== 'review_loop' && tr(' · 默认模板', ' · Default template')}
      {tr(' · 不含运行时追加的材料和交接指令', ' · Excludes appended materials and handoff instructions')}</small>
    {preview.absent.length > 0 && <small>{tr('缺少产出', 'Missing outputs')} · {preview.absent.join('、')}</small>}
    <pre tabIndex={0}>{preview.text || tr('暂无提示词', 'Empty prompt')}</pre>
  </section>;

  const stale = source !== value;
  const unsafe = /\{\{|\}\}/.test(suggestion);
  return <section className="cc-prompt-side" aria-label={tr('本地增强', 'Local enhancement')}>
    <strong>{tr('本地增强', 'Local enhancement')} · Qwen2.5 0.5B</strong>
    <small>{tr('仅分析模板原文，不读取变量值。采用后追加到草稿，保存节点才生效。', 'Uses the template only. Apply appends to the draft. Save the node to commit.')}</small>
    <div className="cc-prompt-bar">
      <span role="status">{stage === 'loading' ? tr('正在加载本地模型…', 'Loading model…') :
        stage === 'writing' ? tr('正在生成建议…', 'Generating…') :
        !value.trim() ? tr('请先输入提示词', 'Enter a prompt first') : tr('补充建议', 'Suggested additions')}</span>
      {stage ? <button type="button" onClick={() => request.current?.abort()}>{tr('停止', 'Stop')}</button> :
        <button type="button" className="btn btn-sm" disabled={!value.trim()} onClick={generate}>
          {suggestion ? tr('重新生成', 'Regenerate') : tr('生成建议', 'Generate')}
        </button>}
    </div>
    {error && <small role="alert">{error}</small>}
    {stage === 'writing' && partial && <pre aria-live="off">{partial}</pre>}
    {source && !stage && <>
      <textarea className="textarea" aria-label={tr('编辑增强建议', 'Edit suggestions')} value={suggestion}
        onChange={e => setSuggestion(e.target.value)} />
      {stale && <small role="status">{tr('原文已更改，请重新生成。', 'Prompt changed. Regenerate first.')}</small>}
      {unsafe && <small>{tr('请移除建议中的模板变量，避免重复引用。', 'Remove template variables from the suggestion.')}</small>}
      <button className="btn btn-ink btn-sm" type="button" disabled={stale || unsafe || !suggestion.trim()}
        onClick={() => apply(value + '\n\n' + suggestion.trim())}>{tr('采用并追加到草稿', 'Append to draft')}</button>
    </>}
  </section>;
}
