import React, { useState } from 'react';
import { api } from '../api';
import type { WorkflowRun } from '../../shared/types';
import { useI18n } from '../i18n';

export function WorkflowRunCard({ run, onRun, onRetry }: { run: WorkflowRun; onRun: (run: WorkflowRun) => void; onRetry: (nodeId: string) => Promise<void> }) {
  const { tr } = useI18n();
  const [shown, setShown] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const nodes = (run.workflow?.nodes ?? []).filter((n) => n.kind !== 'human_input' && n.enabled !== false);
  const state = (id: string) => run.nodes[id]?.status;
  const done = nodes.filter((n) => state(n.id) === 'completed' || state(n.id) === 'skipped').length;
  const current = nodes.filter((n) => state(n.id) === 'running' || state(n.id) === 'waiting_approval');
  const failed = nodes.filter((n) => state(n.id) === 'failed');
  return (
    <details className="collab-bar" style={{ padding: '6px 10px' }} open={failed.length > 0 ? true : undefined}>
      <summary style={{ cursor: 'pointer' }}>
        <strong>{tr('运行任务', 'Workflow run')}</strong> · {done}/{nodes.length}
        {current.length > 0 ? ' · ' + current.map((n) => n.title).join(' / ') : ''}
        {failed.length > 0 ? tr(` · ${failed.length} 步失败`, ` · ${failed.length} failed`) : ''}
      </summary>
      <div>{tr('实际协作分支', 'Actual collaboration branch')}：<code>{run.collab?.branch ?? tr('尚未创建', 'Not created')}</code></div>
      <div>
        {tr('预览地址', 'Preview URL')}：{run.previewUrl
          ? <a href={run.previewUrl} target="_blank" rel="noopener noreferrer">{run.previewUrl}</a>
          : tr('未配置', 'Not configured')}{' '}
        <button type="button" className="btn btn-sm" onClick={() => { setDraft(run.previewUrl || ''); setError(''); setShown(true); }}>{tr('设置', 'Set')}</button>
      </div>
      {shown && <form onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setError('');
        try { onRun((await api.setWorkflowPreview(run.id, draft)).run); setShown(false); }
        catch (err) { setError(err instanceof Error ? err.message : String(err)); }
        finally { setSaving(false); }
      }}>
        <input className="input" type="url" aria-label={tr('预览地址', 'Preview URL')} value={draft} placeholder="http://localhost:5173" onChange={(event) => setDraft(event.currentTarget.value)} />
        <button type="submit" className="btn btn-sm" disabled={saving}>{tr('保存', 'Save')}</button>
        <button type="button" className="btn btn-sm" disabled={saving} onClick={() => setShown(false)}>{tr('取消', 'Cancel')}</button>
      </form>}
      {error && <div className="collab-bar-error">{error}</div>}
      {run.collab?.status === 'applied' && run.deliveryApproval && <div>
        {tr('已验收并写入工作区（未提交）', 'Reviewed and applied (not committed)')}{' · '}
        <code title={run.deliveryApproval.revision.commit}>{run.deliveryApproval.revision.commit.slice(0, 12)}</code>{' · '}
        <time dateTime={run.deliveryApproval.approvedAt}>{new Date(run.deliveryApproval.approvedAt).toLocaleString()}</time>
      </div>}
      {failed.map((n) => <div key={n.id}>
        <span>{n.title}：{run.nodes[n.id]?.error}</span>{' '}
        {['failed', 'aborted'].includes(run.status) && <button type="button" className="btn btn-sm" onClick={() => {
          if (window.confirm(tr('确认这一步没有未处理的副作用，再重跑该步骤及其后续。继续？', 'Check for previous side effects before re-running this step and its dependents. Continue?'))) void onRetry(n.id);
        }}>{tr('从这一步重跑', 'Retry from here')}</button>}
      </div>)}
    </details>
  );
}
