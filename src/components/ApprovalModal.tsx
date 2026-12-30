import React, { useRef, useState } from 'react';
import { CheckCircle2, RotateCcw, X } from 'lucide-react';
import type {
  ApprovalPayload,
  ProviderConfig,
  WorkflowDefinition,
  WorkflowRun,
} from '../../shared/types';
import { MarkdownView } from './MarkdownView';
import { useI18n } from '../i18n';

interface ApprovalModalProps {
  run: WorkflowRun;
  workflow: WorkflowDefinition;
  providers: ProviderConfig[];
  feedback: string;
  onFeedback: (value: string) => void;
  submitting: boolean;
  gateTitle?: string;
  onClose: () => void;
  onSubmit: (payload: ApprovalPayload) => Promise<void>;
}

export const ApprovalModal: React.FC<ApprovalModalProps> = ({
  run,
  workflow,
  providers,
  onClose,
  onSubmit, feedback, onFeedback, submitting, gateTitle,
}) => {
  const { tr } = useI18n();
  const [showPlans, setShowPlans] = useState(Boolean(run.nodes.proposal_a?.output || run.nodes.proposal_b?.output));
  const dialog = useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  const [error, setError] = useState('');

  const providerMap = new Map(providers.map((p) => [p.id, p.shortName]));
  const getLabel = (nodeId: string, fallback: string) => {
    const used = run.nodes[nodeId]?.providerUsed;
    if (used) return used;
    const cfg = workflow.nodes.find((n) => n.id === nodeId);
    return (cfg && providerMap.get(cfg.providerId)) || fallback;
  };

  const labelA = getLabel('proposal_a', tr('模型 A', 'Model A'));
  const labelB = getLabel('proposal_b', tr('模型 B', 'Model B'));
  const labelSynth = getLabel('synthesize', tr('合成模型', 'Synthesizer'));

  const proposalA = run.nodes.proposal_a?.output || tr('（暂无方案 A 产出）', '(No Proposal A output yet)');
  const proposalB = run.nodes.proposal_b?.output || tr('（暂无方案 B 产出）', '(No Proposal B output yet)');
  const synthesis = run.nodes.synthesize?.output || tr('（暂无合成方案）', '(No synthesis yet)');

  const handleAction = async (decision: 'approved' | 'rejected') => {
    setError('');
    if (decision === 'rejected' && !feedback.trim()) {
      setError(
        tr(
          '打回重议时请先填写修改意见，方案板块会按你的意见重出一轮。',
          'Please enter revision feedback before rejecting so the workflow can regenerate.',
        ),
      );
      return;
    }

    try {
      await onSubmit({ decision, feedback: feedback.trim() });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <dialog ref={dialog} className="modal-backdrop review-layer" aria-labelledby="review-title"
      onCancel={e => { e.preventDefault(); if (!submitting) onClose(); }}
      onClick={e => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
      <div className="modal modal-xl approval-review">
        <div className="modal-header">
          <h2 id="review-title">{gateTitle || tr('人工拍板', 'Review')}</h2>
          <div className="review-switch" role="group" aria-label={tr('查看方案', 'Review view')}>
            <button type="button" aria-pressed={showPlans} onClick={() => setShowPlans(true)}>
              {tr('对比 A / B', 'Compare A / B')}
            </button>
            <button type="button" aria-pressed={!showPlans} onClick={() => setShowPlans(false)}>
              {tr('合成定稿', 'Final draft')}
            </button>
          </div>
          <button className="btn btn-sm" disabled={submitting} aria-label={tr('关闭', 'Close')} onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="modal-body">
          <div className={`compare-grid ${showPlans ? 'show-plans' : 'show-final'}`}>
            <div className="compare-col">
              <div className="compare-col-head">{tr('方案 A', 'Proposal A')} · {labelA}</div>
              <div className="compare-col-body">
                <MarkdownView content={proposalA} />
              </div>
            </div>

            <div className="compare-col">
              <div className="compare-col-head">{tr('方案 B', 'Proposal B')} · {labelB}</div>
              <div className="compare-col-body">
                <MarkdownView content={proposalB} />
              </div>
            </div>

            <div className="compare-col review-final" style={{ borderColor: 'var(--ef-blue)', background: 'var(--bg-elevated)' }}>
              <div className="compare-col-head" style={{ background: 'color-mix(in srgb, var(--ef-blue) 10%, transparent)' }}>
                {tr('合成定稿', 'Synthesized Final')} · {labelSynth}
              </div>
              <div className="compare-col-body">
                <MarkdownView content={synthesis} />
              </div>
            </div>
          </div>

        </div>
        {error && <div role="alert" className="review-error">{error}</div>}
        <div className="modal-footer">
          <textarea className="textarea" rows={2} disabled={submitting}
            aria-label={tr('审批意见', 'Review notes')}
            placeholder={tr('填写审批意见（打回时必填）', 'Review notes (required to reject)')}
            value={feedback}
            onChange={e => { onFeedback(e.target.value); setError(''); }}
          />
          <button className="btn" disabled={submitting || !feedback.trim()} onClick={() => handleAction('rejected')}>
            <RotateCcw size={14} />
            {tr('打回重议', 'Reject & Redo')}
          </button>
          <button className="btn btn-ink" disabled={submitting} onClick={() => handleAction('approved')}>
            <CheckCircle2 size={14} />
            {tr('通过并继续', 'Approve & Continue')}
          </button>
        </div>
      </div>
    </dialog>
  );
};
