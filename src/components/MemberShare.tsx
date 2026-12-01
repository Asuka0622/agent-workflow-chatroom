import React, { useMemo, useState } from 'react';
import type { WorkflowRun } from '../../shared/types';
import { compactCount, memberShare, type ShareKind } from '../../shared/memberShare';
import { useI18n } from '../i18n';

const KIND_KEY = 'ag_member_share_kind';

/**
 * Who did what in this room: one bar split by member, a row per member, and one line on what matters
 * most. Three views: replies, changed lines on the collaboration branch, and model usage.
 */
export const MemberShare: React.FC<{ run: WorkflowRun | null }> = ({ run }) => {
  const { tr } = useI18n();
  const [kind, setKind] = useState<ShareKind>(() => {
    try {
      const k = localStorage.getItem(KIND_KEY);
      return k === 'code' || k === 'cost' ? k : 'talk';
    } catch {
      return 'talk';
    }
  });
  const view = useMemo(() => memberShare(run, kind), [run, kind]);
  const pick = (k: ShareKind) => {
    setKind(k);
    try {
      localStorage.setItem(KIND_KEY, k);
    } catch {
      // remembering is a convenience
    }
  };

  const members = view.rows.filter((r) => r.id !== 'human');
  const top = members[0];
  const collabPending = run?.collab?.status === 'active' ? run.collab.filesChanged : 0;

  let head = '';
  let sub = '';
  let foot = '';
  if (kind === 'talk') {
    head = tr(`${view.total} 条消息`, `${view.total} messages`);
    sub = tr(`${view.rows.length} 位参与`, `${view.rows.length} taking part`);
    foot = top
      ? tr(`说得最多：${top.name}（${top.value} 条）`, `Most active: ${top.name} (${top.value})`)
      : tr('还没有成员回复', 'No member has replied yet');
  } else if (kind === 'code') {
    head = view.total ? `+${view.added} −${view.removed}` : tr('还没有改动', 'No changes yet');
    sub = view.total ? tr(`${view.files} 个文件`, `${view.files} files`) : '';
    foot = !view.total
      ? tr('打开「改文件」模式后，成员改的代码会记在这里', 'Turn on edit mode and members’ code changes show up here')
      : collabPending
        ? tr(`协作分支上还有 ${collabPending} 个文件等你应用到工作区`, `${collabPending} files on the collaboration branch wait to be applied`)
        : tr('改动都已应用或撤回', 'All changes applied or taken back');
  } else {
    head = view.total ? `${compactCount(view.total)} tokens` : tr('还没有用量', 'No usage yet');
    sub = view.costUsd ? tr(`约 $${view.costUsd.toFixed(2)}`, `about $${view.costUsd.toFixed(2)}`) : '';
    foot = top
      ? tr(`用得最多：${top.name}（${top.pct}%）`, `Biggest user: ${top.name} (${top.pct}%)`)
      : tr('成员回复后，这里会显示各自花了多少', 'Each member’s usage shows up once they reply');
  }

  return (
    <section className="member-share" aria-label={tr('本房间分工', 'Who did what in this room')}>
      <div className="ms-head">
        <span className="ms-label">{tr('本房间分工', 'Who did what')}</span>
        <div className="ms-switch" role="tablist">
          {(
            [
              ['talk', tr('发言', 'Replies')],
              ['code', tr('改动', 'Changes')],
              ['cost', tr('用量', 'Usage')],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => pick(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="ms-total">
        <strong>{head}</strong>
        {sub && <span>{sub}</span>}
      </div>
      <div className="ms-bar" role="img" aria-label={view.rows.map((r) => `${r.name} ${r.pct}%`).join('，')}>
        {view.rows.map((r) => (
          <span key={r.id} style={{ flexGrow: r.value, background: r.color }} title={`${r.name} ${r.pct}%`} />
        ))}
      </div>
      {view.rows.length > 0 && (
        <ul className="ms-rows">
          {view.rows.map((r) => (
            <li key={r.id}>
              <i style={{ background: r.color }} aria-hidden="true" />
              <span className="ms-name">{r.name}</span>
              <span className="ms-val">
                {kind === 'talk' ? tr(`${r.value} 条`, String(r.value)) : kind === 'code' ? tr(`${r.value} 行`, `${r.value} lines`) : compactCount(r.value)}
              </span>
              <span className="ms-pct">{r.pct}%</span>
            </li>
          ))}
        </ul>
      )}
      <div className="ms-foot">{foot}</div>
    </section>
  );
};
