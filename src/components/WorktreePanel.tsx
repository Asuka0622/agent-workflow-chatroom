import React, { useState } from 'react';
import { GitBranch } from 'lucide-react';
import type { NodeWorktree } from '../../shared/types';
import { useI18n } from '../i18n';

/** Review an isolated worktree: change summary, the diff, and merge / discard. */
export const WorktreePanel: React.FC<{
  wt: NodeWorktree;
  loadDiff: () => Promise<{ diff: string }>;
  resolveAction: (action: 'merge' | 'discard') => Promise<unknown>;
  title?: string;
  emptyText?: string;
}> = ({ wt, loadDiff, resolveAction, title, emptyText }) => {
  const { tr } = useI18n();
  const [diff, setDiff] = useState<string | null>(null);
  const [busy, setBusy] = useState<'diff' | 'merge' | 'discard' | null>(null);
  const [error, setError] = useState('');
  const open = wt.status === 'ready' || wt.status === 'conflict' || wt.status === 'collab' || wt.status === 'collab_conflict';
  const onBranch = wt.status === 'collab';

  const toggleDiff = async () => {
    if (diff !== null) {
      setDiff(null);
      return;
    }
    setBusy('diff');
    setError('');
    try {
      setDiff((await loadDiff()).diff || tr('（没有差异）', '(no diff)'));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (action: 'merge' | 'discard') => {
    const ask = onBranch
      ? tr('把这条改动从协作分支撤回？后面其他成员的改动会保留。', 'Take these changes back out of the collaboration branch? Later members’ changes stay.')
      : tr('丢弃这些改动？工作区和分支会被删除，无法恢复。', 'Discard these changes? The worktree and branch are deleted for good.');
    if (action === 'discard' && !window.confirm(ask)) {
      return;
    }
    setBusy(action);
    setError('');
    try {
      await resolveAction(action);
      setDiff(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`cc-wt-panel is-${wt.status}`}>
      <div className="cc-wt-head">
        <GitBranch size={13} />
        <strong>{title || tr('独立工作区', 'Isolated worktree')}</strong>
        <code title={wt.path}>{wt.branch}</code>
      </div>
      <div className="cc-wt-sum">
        {wt.status === 'empty'
          ? emptyText || tr('这个节点没有修改任何文件。', 'This node changed no files.')
          : wt.status === 'collab'
            ? tr(
                `${wt.filesChanged} 个文件 · +${wt.insertions} −${wt.deletions}，已并入本会话的协作分支，后面的成员会在这个基础上继续。会话上方的「应用到工作区」会把所有成员的改动一次写进工作区。`,
                `${wt.filesChanged} files · +${wt.insertions} −${wt.deletions}, on this room’s collaboration branch; later members build on it. "Apply to workspace" above writes everyone’s changes at once.`,
              )
          : wt.status === 'reverted'
            ? tr('已从协作分支撤回。', 'Taken back out of the collaboration branch.')
          : wt.status === 'merged'
            ? tr(`已写进工作区（${wt.filesChanged} 个文件）。`, `In your workspace (${wt.filesChanged} files).`)
            : wt.status === 'discarded'
              ? tr('改动已丢弃。', 'Changes discarded.')
              : tr(
                  `${wt.filesChanged} 个文件 · +${wt.insertions} −${wt.deletions}，还没进入你的仓库。`,
                  `${wt.filesChanged} files · +${wt.insertions} −${wt.deletions}, not in your repo yet.`,
                )}
      </div>
      {wt.status === 'collab_conflict' && (
        <div className="cc-wt-err">
          {wt.error || tr('和协作分支冲突。', 'Clashed with the collaboration branch.')}
          <br />
          {tr('可以在终端里手动合并：', 'Merge it by hand:')} <code>git merge {wt.branch}</code>
        </div>
      )}
      {wt.status === 'conflict' && (
        <div className="cc-wt-err">
          {tr('合并有冲突，已撤回，你的仓库保持原样。可以在终端里手动合并分支：', 'Merge conflicted and was rolled back; your repo is unchanged. Merge the branch by hand:')}
          <code>git merge {wt.branch}</code>
          {wt.error && <pre>{wt.error}</pre>}
        </div>
      )}
      {open && wt.files.length > 0 && (
        <ul className="cc-wt-files">
          {wt.files.slice(0, 12).map((f) => (
            <li key={f}>{f}</li>
          ))}
          {wt.files.length > 12 && <li>… {tr(`还有 ${wt.files.length - 12} 个`, `${wt.files.length - 12} more`)}</li>}
        </ul>
      )}
      {open && wt.filesChanged > 0 && (
        <div className="cc-wt-actions">
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void toggleDiff()}>
            {busy === 'diff' ? tr('读取中…', 'Loading…') : diff !== null ? tr('收起差异', 'Hide diff') : tr('查看差异', 'View diff')}
          </button>
          {(wt.status === 'ready' || wt.status === 'conflict') && (
            <button type="button" className="btn btn-sm btn-ink" disabled={busy !== null} onClick={() => void resolve('merge')}>
              {busy === 'merge' ? tr('合并中…', 'Merging…') : tr('合并到当前分支', 'Merge into current branch')}
            </button>
          )}
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={() => void resolve('discard')}>
            {busy === 'discard' ? tr('处理中…', 'Working…') : onBranch ? tr('撤回这一条', 'Take back out') : tr('丢弃', 'Discard')}
          </button>
        </div>
      )}
      {error && <div className="cc-wt-err">{error}</div>}
      {diff !== null && (
        <pre className="cc-wt-diff">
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
