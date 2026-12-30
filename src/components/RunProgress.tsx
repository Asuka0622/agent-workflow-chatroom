import React, { useRef, useState } from 'react';
import { ChevronDown, Hand, CheckCircle2, Clock, AlertCircle, Loader2 } from 'lucide-react';
import type { WorkflowRun, WorkflowDefinition } from '../../shared/types';
import { useI18n } from '../i18n';

export function RunProgress({ run, workflow, onInspect }: {
  run: WorkflowRun;
  workflow: WorkflowDefinition;
  onInspect: (nodeId: string) => void;
}) {
  const { tr } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const nodes = (run.workflow ?? workflow).nodes;
  const steps = nodes.filter(n => n.enabled !== false && n.kind !== 'human_input');
  if (!steps.length) return null;
  const state = (id: string) => run.nodes[id]?.status ?? 'idle';
  const done = steps.filter(n => ['completed', 'skipped'].includes(state(n.id))).length;
  const status = run.status;
  const live = status === 'running' || status === 'waiting_approval';
  const current = live
    ? steps.find(n => state(n.id) === 'waiting_approval')
      ?? steps.find(n => state(n.id) === 'running')
      ?? steps.find(n => state(n.id) === 'queued')
    : status === 'failed' ? steps.find(n => state(n.id) === 'failed') : undefined;
  const labels = {
    running: tr('运行中', 'Running'), completed: tr('已完成', 'Completed'),
    waiting_approval: tr('待审批', 'Approval'), failed: tr('执行失败', 'Failed'),
    aborted: tr('已停止', 'Stopped'), idle: tr('待命', 'Idle'),
    queued: tr('排队中', 'Queued'), skipped: tr('已跳过', 'Skipped'),
  };
  const Icon = status === 'waiting_approval' ? Hand : status === 'completed' ? CheckCircle2
    : status === 'running' ? Loader2 : status === 'failed' ? AlertCircle : Clock;
  const title = current?.title || (run.workflow ?? workflow).name;
  return (
    <div className="studio-progress-strip run-strip" onKeyDown={e => {
      if (expanded && e.key === 'Escape') {
        e.stopPropagation();
        setExpanded(false);
        trigger.current?.focus();
      }
    }}>
      <button type="button" ref={trigger} className="run-summary" aria-expanded={expanded}
        title={expanded ? tr('收起步骤', 'Collapse steps') : tr('展开全部步骤', 'Show all steps')}
        onClick={() => setExpanded(value => !value)}>
        <span className={'run-phase is-' + status}><Icon size={14} />{labels[status]}</span>
        <span className="run-step-title" title={title}>{title}</span>
        <span className="run-segments" aria-hidden="true">
          {steps.map(n => <i key={n.id} className={'is-' + state(n.id)} />)}
        </span>
        <span className="run-count">{tr('已处理', 'Processed')} {done}/{steps.length}</span>
        <ChevronDown size={14} />
      </button>
      {expanded && (
        <div className="studio-progress-inner">
          {nodes.map(n => {
            const st = n.enabled === false ? 'skipped' : state(n.id);
            return (
              <button key={n.id} type="button" className={'stage-chip status-' + st}
                aria-current={current?.id === n.id ? 'step' : undefined}
                title={n.title + ' · ' + labels[st]} aria-label={n.title + ' · ' + labels[st]}
                onClick={() => { setExpanded(false); onInspect(n.id); }}>
                <span className="stage-chip-dot" />
                <span>{n.title.replace(/（.*）/, '')}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
