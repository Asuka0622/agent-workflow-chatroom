import React, { useState } from 'react';
import { GitMerge, Loader2 } from 'lucide-react';
import type { CollabBranch, WorkflowRun } from '../../shared/types';
import { api } from '../api';
import { useI18n } from '../i18n';

interface Props {
  runId: string;
  collab: CollabBranch;
  onRun: (run: WorkflowRun) => void;
}

/**
 * The room's collaboration branch: what all members changed so far, still outside the workspace.
 * Apply writes it all into the workspace (uncommitted); discard drops it.
 */
export const CollabBar: React.FC<Props> = ({ runId, collab, onRun }) => {
  const { tr } = useI18n();
  const [open, setOpen] = useState<'files' | 'diff' | null>(null);
  const [diff, setDiff] = useState('');
  const [busy, setBusy] = useState<'diff' | 'apply' | 'discard' | null>(null);
  const [error, setError] = useState('');

  const showDiff = async () => {
    if (open === 'diff') {
      setOpen(null);
      return;
    }
    setBusy('diff');
    setError('');
    try {
      setDiff((await api.getCollabDiff(runId)).diff || tr('（没有差异）', '(no diff)'));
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
            {open === 'diff' ? tr('收起差异', 'Hide diff') : tr('查看差异', 'View diff')}
          </button>
          <button type="button" className="btn btn-sm btn-ink" disabled={busy !== null} onClick={() => void resolve('apply')}>
            {busy === 'apply' ? tr('写入中…', 'Applying…') : tr('应用到工作区', 'Apply to workspace')}
          </button>
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void resolve('discard')}>
            {tr('丢弃', 'Discard')}
          </button>
        </div>
      </div>
      {error && <div className="collab-bar-error">{error}</div>}
      {open === 'files' && (
        <ul className="collab-bar-files">
          {collab.files.slice(0, 40).map((f) => (
            <li key={f}>{f}</li>
          ))}
          {collab.files.length > 40 && <li>… {tr(`还有 ${collab.files.length - 40} 个`, `${collab.files.length - 40} more`)}</li>}
        </ul>
      )}
      {open === 'diff' && (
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
              {line}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
    </div>
  );
};
