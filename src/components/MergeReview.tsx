import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../i18n';
import { prepareMerge, plausibleMerge } from '../replyComparison';

type Props = { source: string; onApply: (result: string) => void; onClose: () => void };

export function MergeReview({ source, onApply, onClose }: Props) {
  const { tr } = useI18n();
  const [status, setStatus] = useState('');
  const [result, setResult] = useState('');
  const [pending, setPending] = useState(true);
  const request = useRef<AbortController | null>(null);

  async function run() {
    const { body, removed, structured } = prepareMerge(source);
    setPending(true);
    setResult('');
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const fallback = (reason: string) => {
      setResult(removed ? body : '');
      setStatus([reason, removed ? tr('仅去除 ' + removed + ' 个重复段落', 'Removed duplicate paragraphs only (' + removed + ')') : ''].filter(Boolean).join(' · '));
    };
    try {
      if (structured) return fallback(tr('含代码块或表格，保留原稿', 'Code or table detected. Original preserved.'));
      if (body.length > 5000) return fallback(tr('稿件过长，请分段整理', 'Draft too long. Try shorter sections.'));
      setStatus(tr('正在加载本地模型…', 'Loading local model…'));
      const { enhancePrompt } = await import('../localPromptModel');
      if (signal.aborted) return;
      const output = await enhancePrompt(body, 'merge-draft', signal, () => {
        if (!signal.aborted) setStatus(tr('正在整理…', 'Editing…'));
      }, !/[\u3400-\u9fff]/.test(body), partial => {
        if (!signal.aborted) setStatus(tr('正在整理 · ', 'Editing · ') + partial.length);
      });
      if (signal.aborted) return;
      if (!plausibleMerge(body, output)) return fallback(removed ? '' : tr('改写未通过检查，原稿已保留', 'Revision failed checks. Original preserved.'));
      setResult(output);
      setStatus(tr('本地模型建议 · 请核对原意', 'Local suggestion · Check meaning'));
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof Error ? error.message : '';
      fallback(reason === 'too-long' ? tr('超过 800 个词元，请分段整理', 'Over 800 tokens. Try shorter sections.') :
        reason === 'model-file' ? tr('本地模型文件不可用', 'Local model unavailable') :
        tr('未得到完整改写', 'No complete rewrite'));
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }

  useEffect(() => {
    void run();
    return () => request.current?.abort();
  }, []);

  return <section className="merge-review">
    <div className="comparison-draft-bar">
      <Sparkles size={15} /><span role="status">{status}</span>
      <button type="button" autoFocus onClick={onClose}>{pending ? tr('取消整理', 'Cancel') : tr('保留原稿', 'Keep original')}</button>
      {result && <button type="button" className="draft-append" onClick={() => onApply(result)}>
        {tr('采用整理稿', 'Apply revision')}
      </button>}
    </div>
    <div className="merge-columns">
      <label>{tr('原稿', 'Original')}<textarea aria-label={tr('原稿', 'Original')} readOnly value={source} /></label>
      {result && <label>{tr('整理稿', 'Revision')}<textarea aria-label={tr('整理稿', 'Revision')} readOnly value={result} /></label>}
    </div>
  </section>;
}
