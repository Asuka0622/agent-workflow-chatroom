import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { WorkflowRun } from '../../shared/types';
import { deliveryRevision, sameDelivery, type RevisionPreview } from '../../shared/deliveryEvidence';
import { useI18n } from '../i18n';
import { WorkflowRuntimePanel } from './WorkflowRuntimePanel';

export function WorkflowRunCard({ run, onRetry }: { run: WorkflowRun; onRetry: (nodeId: string) => Promise<void> }) {
  const { tr } = useI18n();
  const [entry, setEntry] = useState(() => {
    try { return localStorage.getItem(`rinne-preview-entry:${run.id}`) || 'index.html'; } catch { return 'index.html'; }
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<RevisionPreview | null>(null);
  const revision = deliveryRevision(run);
  const available = run.status === 'completed' && run.executionMode === 'real' && Boolean(revision);
  const currentPreview = preview && sameDelivery(preview.revision, revision) ? preview : null;
  const check = run.deliveryCheck && sameDelivery(run.deliveryCheck.revision, revision) ? run.deliveryCheck : undefined;
  useEffect(() => {
    if (!available) return;
    let alive = true;
    const refresh = () => {
      if (!busy) void api.getRevisionPreview(run.id).then(({ preview }) => {
        if (alive) setPreview(preview);
      }).catch(() => { if (alive) setPreview(null); });
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [available, run.id, revision?.commit, busy]);
  const nodes = (run.workflow?.nodes ?? []).filter((n) => n.kind !== 'human_input' && n.enabled !== false);
  const state = (id: string) => run.nodes[id]?.status;
  const done = nodes.filter((n) => state(n.id) === 'completed' || state(n.id) === 'skipped').length;
  const current = nodes.filter((n) => state(n.id) === 'running' || state(n.id) === 'waiting_approval');
  const failed = nodes.filter((n) => state(n.id) === 'failed' && !run.nodes[n.id]?.stopped);
  const cardRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (failed.length && cardRef.current) cardRef.current.open = true; }, [failed.length]);
  const stopped = nodes.filter((n) => run.nodes[n.id]?.stopped).length;
  return (
    <details ref={cardRef} className="collab-bar" style={{ padding: '6px 10px' }}>
      <summary style={{ cursor: 'pointer' }}>
        <strong>{tr('运行任务', 'Workflow run')}</strong> · {done}/{nodes.length}
        {current.length > 0 ? ' · ' + current.map((n) => n.title).join(' / ') : ''}
        {stopped > 0 ? tr(` · ${stopped} 步已停止`, ` · ${stopped} stopped`) : ''}
        {failed.length > 0 ? tr(` · ${failed.length} 步失败`, ` · ${failed.length} failed`) : ''}
      </summary>
      <div>{tr('实际协作分支', 'Actual collaboration branch')}：<code>{run.collab?.branch ?? tr('尚未创建', 'Not created')}</code></div>
      <WorkflowRuntimePanel run={run} nodes={nodes} />
      {available && revision && <section aria-label={tr('版本预览与证据', 'Revision preview and evidence')}>
        <div>{tr('当前交付版本', 'Current revision')}：<code title={revision.base}>{revision.base.slice(0, 12)}</code> → <code title={revision.commit}>{revision.commit.slice(0, 12)}</code></div>
        <form onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true); setError('');
          try {
            try { localStorage.setItem(`rinne-preview-entry:${run.id}`, entry.trim()); } catch {}
            setPreview((await api.revisionPreview(run.id, 'start', { ...revision, entry })).preview);
          } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
          finally { setBusy(false); }
        }}>
          <label>{tr('已提交的 HTML 入口', 'Committed HTML entry')}{' '}
            <input className="input" value={entry} placeholder="dist/index.html" required maxLength={500}
              disabled={busy || preview?.status === 'ready'} onChange={(event) => setEntry(event.currentTarget.value)} />
          </label>{' '}
          <button type="submit" className="btn btn-sm" disabled={busy || preview?.status === 'ready'}>
            {tr('启动本机预览', 'Start local preview')}
          </button>{' '}
          {preview && preview.status !== 'stopped' && <button type="button" className="btn btn-sm" disabled={busy} onClick={async () => {
            setBusy(true); setError('');
            try { setPreview((await api.revisionPreview(run.id, 'stop', {})).preview); }
            catch (err) { setError(err instanceof Error ? err.message : String(err)); }
            finally { setBusy(false); }
          }}>{tr('停止并清理', 'Stop and clean up')}</button>}
        </form>
        <small>{tr('只预览已提交的静态产物，不运行项目命令；10 分钟后自动关闭。', 'Committed static output only; no project commands run. Closes after 10 minutes.')}</small>
        {busy && <div role="status">{tr('处理中…', 'Working…')}</div>}
        {currentPreview && <div role="status">
          <div>{currentPreview.log}</div>
          {currentPreview.status === 'ready' && currentPreview.url && <>
            <a href={currentPreview.url} target="_blank" rel="noopener noreferrer">{tr('打开已就绪的预览', 'Open ready preview')}</a>{' · '}
            <label>{tr('手动附加 PNG 截图', 'Attach manual PNG')}{' '}
              <input type="file" accept="image/png" disabled={busy} onChange={(event) => {
                const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
                if (!file) return;
                if (file.size > 2 * 1024 * 1024) { setError(tr('请选择不超过 2 MB 的 PNG', 'Choose a PNG up to 2 MB')); return; }
                setBusy(true); setError('');
                const reader = new FileReader();
                reader.onerror = () => { setError(tr('无法读取截图', 'Could not read screenshot')); setBusy(false); };
                reader.onload = () => {
                  void api.revisionPreview(run.id, 'screenshot', { ...revision, data: String(reader.result) })
                    .then(({ preview }) => setPreview(preview))
                    .catch((err) => setError(err instanceof Error ? err.message : String(err)))
                    .finally(() => setBusy(false));
                };
                reader.readAsDataURL(file);
              }} />
            </label>
          </>}
          {currentPreview.screenshot && <figure>
            <img src={currentPreview.screenshot.data} alt={tr('手动附加的版本截图', 'Manually attached revision screenshot')} style={{ maxWidth: '100%', maxHeight: 250 }} />
            <figcaption>{tr('手动附加，仅本次服务会话；不等于自动浏览器测试。', 'Manually attached for this server session, not an automated browser test.')}</figcaption>
          </figure>}
        </div>}
        {check ? <details>
          <summary>{tr('构建／测试命令记录', 'Build / test command record')} · {check.status === 'passed' ? tr('通过', 'Passed') : tr('失败', 'Failed')}</summary>
          <code>{check.command}</code>
          <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 210, overflow: 'auto' }}>{check.output || tr('无输出', 'No output')}</pre>
        </details> : <div>{tr('这个版本还没有构建／测试记录。', 'No build / test record for this revision.')}</div>}
      </section>}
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
