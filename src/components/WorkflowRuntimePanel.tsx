import React, { useState } from 'react';
import type { WorkflowNodeConfig, WorkflowRun } from '../../shared/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import './workflow-runtime.css';

export function WorkflowRuntimePanel({ run, nodes }: { run: WorkflowRun; nodes: WorkflowNodeConfig[] }) {
  const { tr } = useI18n();
  const [nodeId, setNodeId] = useState('');
  if (!nodes.length) return null;
  const picked = nodes.find((n) => n.id === nodeId) ??
    nodes.find((n) => run.nodes[n.id]?.status === 'running') ??
    nodes.find((n) => run.nodes[n.id]?.stopped || run.nodes[n.id]?.status === 'failed') ??
    nodes[0];
  const label = (id: string) => {
    const n = run.nodes[id];
    if (n?.stopRequested && !n.stopped) return tr('正在停止', 'Stopping');
    if (n?.stopped) return tr('已手动停止', 'Stopped manually');
    switch (n?.status) {
      case 'running': return tr('运行中', 'Running');
      case 'queued': return tr('排队中', 'Queued');
      case 'waiting_approval': return tr('等你确认', 'Waiting for review');
      case 'completed': return tr('完成', 'Done');
      case 'failed': return tr('失败', 'Failed');
      case 'skipped': return tr('已跳过', 'Skipped');
      default: return tr('未开始', 'Not started');
    }
  };

  return <section className="workflow-runtime" aria-label={tr('运行控制台', 'Runtime console')}>
    <label className="workflow-runtime-selector">
      {tr('查看步骤', 'Inspect step')}
      <select className="input" value={picked.id} onChange={(e) => setNodeId(e.currentTarget.value)}>
        {nodes.map((n) => <option value={n.id} key={n.id}>{n.title} · {label(n.id)}</option>)}
      </select>
    </label>
    <StepRuntime key={picked.id} run={run} node={picked} statusLabel={label(picked.id)} />
  </section>;
}

function StepRuntime({ run, node, statusLabel }: { run: WorkflowRun; node: WorkflowNodeConfig; statusLabel: string }) {
  const { tr } = useI18n();
  const n = run.nodes[node.id];
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'stop' | 'steer' | 'resume' | ''>('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  if (!n) return null;
  const active = n.status === 'running' || n.status === 'queued';
  const stoppable = active && Boolean(n.controlId) && !n.stopRequested && node.kind !== 'human_gate';
  const resumable = Boolean(n.controlId && n.stopped);
  const steerable = Boolean(n.controlId && !n.stopRequested && node.kind === 'llm' && (active || n.status === 'idle' || n.stopped));
  const currentReply = [...run.messages].reverse().find((m) => m.stageId === node.id && m.role === 'assistant');
  const liveCommands = (currentReply?.steps ?? []).filter((s) => s.kind === 'command').slice(-8);
  const executing = active ? liveCommands.filter((s) => s.status === 'running') : [];
  const latestOutput = n.logs.slice(-12).join('\n');

  const send = async (action: 'stop' | 'steer' | 'resume') => {
    if (!n.controlId || busy) return;
    setBusy(action); setError(''); setNotice('');
    try {
      await api.controlWorkflowNode(run.id, node.id, { action, controlId: n.controlId, ...(action === 'steer' ? { message: message.trim() } : {}) });
      if (action === 'steer') {
        setMessage('');
        setNotice(tr('已保存给这一步的指示。', 'Saved direction for this step.'));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(''); }
  };

  return <div>
    <div className="workflow-runtime-meta">
      <strong>{statusLabel}</strong>
      {n.providerUsed && <small>{n.providerUsed}{n.modelUsed ? ' / ' + n.modelUsed : ''}</small>}
      {n.activity?.waitingForMember && <small>{tr('等待成员接单', 'Waiting for member')}</small>}
      {n.activity?.count && <small>{tr('成员上报', 'Member reported')} {n.activity.count.completed}/{n.activity.count.total}</small>}
      {n.activity?.updatedAt && <small>{tr('最近更新', 'Last update')} <time dateTime={n.activity.updatedAt}>{new Date(n.activity.updatedAt).toLocaleTimeString()}</time></small>}
    </div>
    <div className="workflow-runtime-command">
      <small>{active ? tr('当前命令或请求', 'Current command or request') : tr('最近命令或请求', 'Last command or request')}</small>
      <code>{executing.length ? executing.map((s) => s.command || s.title).join('\n') : n.commandPreview || tr('尚未报告命令', 'No command reported')}</code>
      {executing.length > 0 && n.commandPreview && <small>{tr('启动入口', 'Launched via')}: <code>{n.commandPreview}</code></small>}
    </div>
    {n.error && <p className={n.stopped ? undefined : 'collab-bar-error'}>{n.error}</p>}
    <details className="workflow-runtime-output">
      <summary>{tr('最新输出', 'Recent output')}{n.logs.length ? ` · ${Math.min(12, n.logs.length)}` : ''}</summary>
      <pre aria-label={tr('步骤日志', 'Step logs')} tabIndex={0}>{latestOutput || tr('还没有输出。', 'Nothing reported yet.')}</pre>
      {liveCommands.map((step) => <details key={step.id}>
        <summary>{step.title}{step.status === 'error' ? tr('（失败）', ' (failed)') : ''}</summary>
        {step.command && <code>{step.command}</code>}
        <pre tabIndex={0}>{step.detail || tr('没有工具输出。', 'No tool output reported.')}</pre>
      </details>)}
    </details>
    <div className="workflow-runtime-actions">
      {stoppable && <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => void send('stop')}>
        {tr('仅停止这一步', 'Stop only this step')}
      </button>}
      {resumable && <button type="button" className="btn btn-sm" disabled={Boolean(busy)} onClick={() => {
        if (window.confirm(tr('这一步会重新执行。请先确认旧执行没有未处理的副作用。继续？', 'This step will rerun. Check for side effects from its previous attempt before continuing.'))) void send('resume');
      }}>{tr('从这一步重跑', 'Rerun this step')}</button>}
      {n.stopped && <small>{tr('依赖它的步骤不会继续；不相关的分支不受影响。', 'Its dependents wait; unrelated branches are unaffected.')}</small>}
    </div>
    {n.steeringNote && <p><small>{tr('待执行指示', 'Pending direction')}：{n.steeringNote}</small></p>}
    {n.steeringApplied && <p><small>{tr('已交给本步骤', 'Sent to this step')}：{n.steeringApplied}</small></p>}
    {steerable && <form className="workflow-runtime-steer" onSubmit={(e) => { e.preventDefault(); if (message.trim()) void send('steer'); }}>
      <label>{tr('给这一步的下一条指示', 'Direction for this step')}
        <textarea className="input" rows={2} maxLength={2000} value={message}
          onChange={(e) => setMessage(e.currentTarget.value)} placeholder={tr('例如：先补测试，不要改 API', 'Example: Add tests first; leave the API alone')} />
      </label>
      <div>
        <button type="submit" className="btn btn-sm" disabled={!message.trim() || Boolean(busy)}>{n.steeringNote ? tr('更新指示', 'Replace direction') : tr('发送指示', 'Send direction')}</button>
        <small>{tr('不会修改已发出的请求；运行中发送会在下游继续前多调用一次模型，可能计费。云模型会收到这条指示。', 'Does not change a request already underway. Sending while running adds a model call before downstream steps continue and may incur a charge. Cloud providers receive this direction.')}</small>
      </div>
    </form>}
    {busy && <p role="status">{tr('正在处理…', 'Working…')}</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="collab-bar-error">{error}</p>}
  </div>;
}
