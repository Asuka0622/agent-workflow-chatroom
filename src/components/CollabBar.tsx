import React, { useMemo, useState } from 'react';
import { GitMerge, Loader2 } from 'lucide-react';
import type { CollabBranch, WorkflowRun } from '../../shared/types';
import { deliveryRevision, sameDelivery } from '../../shared/deliveryEvidence';
import { diffAnchors, type InlineReviewInput } from '../../shared/inlineReview';
import { api } from '../api';
import { useI18n } from '../i18n';

interface Props {
  run: WorkflowRun;
  collab: CollabBranch;
  onRun: (run: WorkflowRun) => void;
}

/**
 * The room's collaboration branch: what all members changed so far, still outside the workspace.
 * Apply writes it all into the workspace (uncommitted); discard drops it.
 */
export const CollabBar: React.FC<Props> = ({ run, collab, onRun }) => {
  const { tr } = useI18n();
  const runId = run.id;
  const revision = deliveryRevision(run)!;
  const needsApproval = Boolean(run.workflow && run.executionMode === 'real');
  const approved = sameDelivery(run.deliveryApproval?.revision, revision);
  const checked = sameDelivery(run.deliveryCheck?.revision, revision) && run.deliveryCheck?.command === run.checkCommand;
  const contributors = [...new Set([
    ...run.messages.filter((m) => m.worktree?.status === 'collab').map((m) => m.senderName),
    ...Object.values(run.nodes).filter((n) => n.worktree?.status === 'collab').map((n) => n.providerUsed),
  ].filter(Boolean))];
  const [open, setOpen] = useState<'files' | 'diff' | null>(null);
  const [diff, setDiff] = useState('');
  const [busy, setBusy] = useState<'diff' | 'apply' | 'discard' | 'check' | 'approve' | 'reject' | 'compare' | null>(null);
  const [shownRevision, setShownRevision] = useState<typeof revision>();
  const reviewed = sameDelivery(shownRevision, revision);
  const [digest, setDigest] = useState('');
  const [comments, setComments] = useState<InlineReviewInput[]>([]);
  const [row, setRow] = useState<number | null>(null);
  const [nodeId, setNodeId] = useState('');
  const [comment, setComment] = useState('');
  const [comparison, setComparison] = useState<{ diff: string; commit: string; old: string }>();
  const anchors = useMemo(() => diffAnchors(diff), [diff]);
  const targets = run.workflow?.nodes.filter((n) => n.kind === 'llm' && n.enabled !== false && run.nodes[n.id]?.status === 'completed') ?? [];
  const canComment = needsApproval && run.status === 'completed' && reviewed && Boolean(digest) && targets.length > 0;

  const inspect = async (action: 'check' | 'approve') => {
    if (action === 'check' && !window.confirm(tr(
      `在当前提交的独立工作区执行：${run.checkCommand}？只运行你信任的命令。`,
      `Run in a separate worktree for this commit: ${run.checkCommand}? Only run commands you trust.`,
    ))) return;
    setBusy(action);
    setError('');
    try { onRun((await api.reviewDelivery(runId, action, revision)).run); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(null); }
  };
  const [error, setError] = useState('');

  const showDiff = async () => {
    if (open === 'diff' && reviewed) {
      setOpen(null);
      return;
    }
    setBusy('diff');
    setError('');
    try {
      if (needsApproval) {
        const result = await api.inlineReview(runId, 'diff', revision);
        if (!reviewed || digest !== result.digest) { setComments([]); setRow(null); setComment(''); }
        setDiff(result.diff || '');
        setDigest(result.digest || '');
      } else setDiff((await api.getCollabDiff(runId, revision)).diff || '');
      setShownRevision(revision);
      setOpen('diff');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (action: 'apply' | 'discard') => {
    const ask =
      action === 'apply'
        ? tr(
            `把协作分支上的改动（${collab.filesChanged} 个文件）写进工作区？只写文件、不提交；你自己没提交的改动会保留。`,
            `Write the branch's changes (${collab.filesChanged} files) into the workspace? Files only, nothing committed; your own uncommitted changes stay.`,
          )
        : tr('丢弃协作分支上所有成员的改动？工作区不会变化，这一步无法撤销。', 'Discard every member’s changes on the branch? The workspace stays as it is. This cannot be undone.');
    if (!window.confirm(ask)) return;
    setBusy(action);
    setError('');
    try {
      const { run } = await api.resolveCollab(runId, action);
      onRun(run);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="collab-bar">
      <div className="collab-bar-row">
        <GitMerge size={14} />
        <span className="collab-bar-text">
          <strong>{tr('协作分支', 'Collaboration branch')}</strong>
          {tr(
            ` · ${collab.filesChanged} 个文件 +${collab.insertions} −${collab.deletions} · 来自 ${collab.pieces} 次改动，还没写进工作区`,
            ` · ${collab.filesChanged} files +${collab.insertions} −${collab.deletions} · from ${collab.pieces} edits, not in the workspace yet`,
          )}
        </span>
        <div className="collab-bar-actions">
          <button type="button" className="btn btn-sm" onClick={() => setOpen(open === 'files' ? null : 'files')}>
            {open === 'files' ? tr('收起', 'Hide') : tr('文件', 'Files')}
          </button>
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void showDiff()}>
            {busy === 'diff' ? <Loader2 size={11} className="spin" /> : null}
            {open === 'diff' && reviewed ? tr('收起差异', 'Hide diff') : tr('查看差异', 'View diff')}
          </button>
          <button type="button" className="btn btn-sm btn-ink" disabled={busy !== null || (needsApproval && (!approved || !checked || run.deliveryCheck?.status !== 'passed' || run.status !== 'completed'))} onClick={() => void resolve('apply')}>
            {busy === 'apply' ? tr('写入中…', 'Applying…') : tr('应用到工作区', 'Apply to workspace')}
          </button>
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void resolve('discard')}>
            {tr('丢弃', 'Discard')}
          </button>
        </div>
      </div>
      {needsApproval && <div className="collab-bar-row" style={{ flexWrap: 'wrap' }}>
        <span className="collab-bar-text">
          <strong>{tr('交付验收', 'Delivery review')}</strong>{' · '}
          <code title={revision.commit}>{revision.commit.slice(0, 12)}</code>{' · '}
          {tr('改动来自', 'Changes by')} {contributors.join(', ') || tr('未记录', 'Not recorded')}{' · '}
          {approved ? tr('人工已验收', 'Human approved') : run.deliveryApproval ? tr('版本已变化，需复审', 'Revision changed; review again') : tr('待验收', 'Needs review')}
        </span>
        <button type="button" className="btn btn-sm" disabled={busy !== null || run.status !== 'completed'} onClick={() => void inspect('check')}>
          {busy === 'check' ? tr('检查中…', 'Checking…') : tr('在该提交运行检查', 'Run checks on this commit')}
        </button>
        <button type="button" className="btn btn-sm" disabled={busy !== null || run.status !== 'completed' || !reviewed || !checked || run.deliveryCheck?.status !== 'passed'} onClick={() => void inspect('approve')}>
          {tr('验收此提交', 'Approve this commit')}
        </button>
        {checked && run.deliveryCheck && <details style={{ width: '100%' }}>
          <summary>{run.deliveryCheck.status === 'passed' ? tr('检查通过', 'Checks passed') : tr('检查失败', 'Checks failed')} · <code>{run.deliveryCheck.command}</code></summary>
          <pre className="cc-wt-diff collab-bar-diff">{run.deliveryCheck.output}</pre>
        </details>}
      </div>}
      {error && <div className="collab-bar-error">{error}</div>}
      {open === 'files' && (
        <ul className="collab-bar-files">
          {collab.files.slice(0, 40).map((f) => (
            <li key={f}>{f}</li>
          ))}
          {collab.files.length > 40 && <li>… {tr(`还有 ${collab.files.length - 40} 个`, `${collab.files.length - 40} more`)}</li>}
        </ul>
      )}
      {needsApproval && !reviewed && comments.length > 0 && <small>{tr('版本已改变，旧草稿不能提交。重新打开差异后再批注。', 'Revision changed. Reopen the diff before adding new comments.')}</small>}
      {open === 'diff' && reviewed && (
        <pre className="cc-wt-diff collab-bar-diff">
          {diff.split('\n').map((line, i) => (
            <span
              key={i}
              className={
                line.startsWith('+++') || line.startsWith('---')
                  ? 'is-file'
                  : line.startsWith('+')
                    ? 'is-add'
                    : line.startsWith('-')
                      ? 'is-del'
                      : line.startsWith('@@')
                        ? 'is-hunk'
                        : line.startsWith('diff ')
                          ? 'is-head'
                          : undefined
              }
            >
              {canComment && anchors.has(i) && <button type="button" className="btn btn-sm"
                title={tr('批注此处', 'Comment here')}
                aria-label={tr(`批注差异第 ${i + 1} 行`, `Comment on diff row ${i + 1}`)}
                onClick={() => { setRow(i); setComment(''); }}>＋</button>}{line}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
      {canComment && open === 'diff' && row !== null && <form onSubmit={(event) => {
        event.preventDefault();
        if (!comment.trim() || !targets.some((n) => n.id === nodeId) || comments.length >= 8) return;
        setComments([...comments, { row, nodeId, text: comment.trim() }]); setRow(null); setComment('');
      }}>
        <div><code>{anchors.get(row)?.file}</code>{' · '}{tr(`差异第 ${row + 1} 行`, `Diff row ${row + 1}`)}</div>
        <label>{tr('返工起点', 'Rework starting step')}{' '}
          <select className="input" required value={nodeId} onChange={(event) => setNodeId(event.currentTarget.value)}>
            <option value="">{tr('由你选择模型步骤', 'Choose a model step')}</option>
            {targets.map((n) => <option key={n.id} value={n.id}>{n.title} ({n.id})</option>)}
          </select>
        </label>{' '}
        <textarea className="input" aria-label={tr('批注内容', 'Review comment')} rows={2} maxLength={1000} required
          value={comment} onChange={(event) => setComment(event.currentTarget.value)} />
        <button className="btn btn-sm" type="submit" disabled={comments.length >= 8}>{tr('加入返工清单', 'Add to rework list')}</button>{' '}
        <button className="btn btn-sm" type="button" onClick={() => setRow(null)}>{tr('取消', 'Cancel')}</button>
      </form>}
      {reviewed && open === 'diff' && comments.length > 0 && <section aria-label={tr('返工清单', 'Rework list')}>
        <ul>{comments.map((c, i) => <li key={i}>
          <code>{anchors.get(c.row)?.file}</code> · {c.nodeId} · {c.text}{' '}
          <button className="btn btn-sm" type="button" onClick={() => setComments(comments.filter((_, j) => j !== i))}>
            {tr('移除', 'Remove')}
          </button>
        </li>)}</ul>
        <button className="btn btn-sm btn-ink" type="button" disabled={!canComment || busy !== null} onClick={async () => {
          if (!window.confirm(tr(
            '提交这些批注，并只重跑你选定的模型步骤及依赖它们的后续步骤？其他分支保留。',
            'Send these comments and rerun only the selected model steps and their dependents? Other branches stay as they are.',
          ))) return;
          setBusy('reject'); setError('');
          try {
            const result = await api.inlineReview(runId, 'reject', { ...revision, digest, comments });
            if (result.run) { setComments([]); setRow(null); setOpen(null); onRun(result.run); }
          } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
          finally { setBusy(null); }
        }}>{tr('按批注打回所选步骤', 'Request targeted rework')}</button>
      </section>}
      {run.inlineReviews?.length ? <details>
        <summary>{tr('返工记录', 'Rework history')}</summary>
        {[...run.inlineReviews].reverse().map((batch) => <div key={batch.id}>
          <code>{batch.revision.commit.slice(0, 12)}</code> · {batch.comments.length} {tr('条批注', 'comments')}{' '}
          <button className="btn btn-sm" type="button" disabled={busy !== null || run.status !== 'completed'}
            onClick={async () => {
              setBusy('compare'); setError('');
              try {
                const result = await api.inlineReview(runId, 'compare', { ...revision, batchId: batch.id });
                setComparison({ diff: result.diff || tr('与返工前没有文件差异', 'No file differences since review'), commit: revision.commit, old: batch.revision.commit });
              } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
              finally { setBusy(null); }
            }}>{tr('对比返工前与当前', 'Compare previous and current')}</button>
          <ul>{batch.comments.map((c, i) => <li key={i}><code>{c.anchor.file}</code> · {c.nodeId} · {c.text}</li>)}</ul>
        </div>)}
        {comparison?.commit === revision.commit && <div>
          <code>{comparison.old.slice(0, 12)} → {revision.commit.slice(0, 12)}</code>
          <pre className="cc-wt-diff collab-bar-diff">{comparison.diff}</pre>
        </div>}
      </details> : null}
    </div>
  );
};
