import { useEffect, useState } from 'react';
import type { NodeExecutionState } from '../../shared/types';
import { useI18n } from '../i18n';

export function useWorkflowActivityClock(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function secondsSince(value: string | undefined, now: number | undefined): number | undefined {
  if (!value || now === undefined) return;
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return Math.max(0, Math.floor((now - timestamp) / 1000));
}

export function WorkflowNodeLive({
  state, now, showLog = true,
}: { state: NodeExecutionState; now?: number; showLog?: boolean }) {
  const { tr } = useI18n();
  if (state.status !== 'running' && state.status !== 'queued') return null;

  const { activity } = state;
  const phase = state.status === 'queued' ? tr('等待调度', 'Queued')
    : activity?.waitingForMember === true ? tr('等待成员接单', 'Waiting for member')
    : activity?.waitingForMember === false ? tr('已接单', 'Claimed')
    : tr('执行中', 'Running');
  const log = state.logs?.at(-1)?.trim();
  const elapsed = secondsSince(state.startedAt, now);
  const sinceUpdate = secondsSince(activity?.updatedAt, now);
  const count = activity?.count;

  return (
    <span className="workflow-node-activity">
      <span className="workflow-node-activity-meta">
        <span>{phase}</span>
        {count && (
          <span className="workflow-reported-progress" title={tr('成员回报的实际完成量', 'Actual work units reported by the member')}>
            {tr('成员进度', 'Reported')} {count.completed}/{count.total}
          </span>
        )}
        {state.round && state.maxRounds && <span>{tr(`第 ${state.round}/${state.maxRounds} 轮`, `Round ${state.round}/${state.maxRounds}`)}</span>}
        {elapsed !== undefined && <span>{tr(`已用 ${elapsed}s`, `${elapsed}s elapsed`)}</span>}
        {log && sinceUpdate !== undefined && (
          <span>{sinceUpdate < 1 ? tr('刚更新', 'Updated now') : tr(`${sinceUpdate}s 前更新`, `Updated ${sinceUpdate}s ago`)}</span>
        )}
      </span>
      {showLog && log && <span className="workflow-node-activity-log" title={log}>{log}</span>}
    </span>
  );
}
