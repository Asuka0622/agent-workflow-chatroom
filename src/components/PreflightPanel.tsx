import React from 'react';
import { AlertTriangle, CheckCircle2, Crosshair, Loader2, Play, RefreshCw, Stethoscope, X, XCircle, Zap } from 'lucide-react';
import type { PreflightLevel, PreflightReport, ProviderConfig, WorkflowNodeConfig } from '../../shared/types';
import { useI18n } from '../i18n';

interface Props {
  report: PreflightReport | null;
  busy: 'quick' | 'live' | null;
  error: string;
  nodes: WorkflowNodeConfig[];
  providers: ProviderConfig[];
  /** a run is waiting on this check (it found errors) */
  runPending: boolean;
  onRecheck: () => void;
  onLive: () => void;
  onRunAnyway: () => void;
  onLocate: (nodeId: string) => void;
  onSetFallback: (nodeId: string, memberId: string) => void;
  onClose: () => void;
}

const LevelIcon: React.FC<{ level: PreflightLevel }> = ({ level }) =>
  level === 'ok' ? <CheckCircle2 size={13} /> : level === 'warn' ? <AlertTriangle size={13} /> : <XCircle size={13} />;

/** Result of the pre-run check: what will not run, why, and the quickest fix. */
export const PreflightPanel: React.FC<Props> = ({
  report,
  busy,
  error,
  nodes,
  providers,
  runPending,
  onRecheck,
  onLive,
  onRunAnyway,
  onLocate,
  onSetFallback,
  onClose,
}) => {
  const { tr } = useI18n();
  const bad = report?.nodes.filter((n) => n.level !== 'ok') || [];
  const errors = bad.filter((n) => n.level === 'error').length;
  const warns = bad.length - errors;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const headline = !report
    ? tr('检查中…', 'Checking…')
    : report.level === 'ok'
      ? tr(`${report.nodes.length} 个步骤都能运行${report.live ? '（已真实调用确认）' : ''}`, `All ${report.nodes.length} steps can run${report.live ? ' (confirmed with real calls)' : ''}`)
      : tr(
          `${errors ? `${errors} 个步骤会失败` : ''}${errors && warns ? '，' : ''}${warns ? `${warns} 个需要注意` : ''}${report.workflowProblems.length ? `；流程本身有 ${report.workflowProblems.length} 个问题` : ''}`,
          `${errors ? `${errors} steps will fail` : ''}${errors && warns ? ', ' : ''}${warns ? `${warns} need attention` : ''}${report.workflowProblems.length ? `; ${report.workflowProblems.length} workflow issues` : ''}`,
        );

  return (
    <div className={`cc-preflight is-${report?.level || 'ok'}`}>
      <div className="cc-preflight-head">
        <Stethoscope size={14} />
        <strong>{tr('运行前检查', 'Pre-run check')}</strong>
        <span className="cc-preflight-headline">
          {busy ? (busy === 'live' ? tr('正在给每个成员发一句测试…', 'Sending each member a test prompt…') : tr('检查中…', 'Checking…')) : headline}
        </span>
        <div className="cc-preflight-actions">
          <button type="button" className="btn btn-sm" disabled={busy !== null} onClick={onRecheck} title={tr('免费检查：不调用模型', 'Free check: no model is called')}>
            {busy === 'quick' ? <Loader2 size={11} className="spin" /> : <RefreshCw size={11} />}
            <span>{tr('重新检查', 'Recheck')}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={onLive}
            title={tr(
              '给每个订阅命令行 / API 成员真实发一句「回复 OK」，确认现在真的连得上。会消耗少量额度；外部 agent 不会被调用。',
              'Send each subscription CLI / API member a real "reply OK" prompt. Uses a little quota; external agents are not called.',
            )}
          >
            {busy === 'live' ? <Loader2 size={11} className="spin" /> : <Zap size={11} />}
            <span>{tr('真实连通测试', 'Live test')}</span>
          </button>
          {runPending && (
            <button type="button" className="btn btn-sm btn-ink" disabled={busy !== null} onClick={onRunAnyway}>
              <Play size={11} />
              <span>{error || report?.level === 'error' ? tr('仍然运行', 'Run anyway') : tr('继续运行', 'Continue')}</span>
            </button>
          )}
          <button type="button" className="mini-icon-btn" onClick={onClose} aria-label={tr('关闭', 'Close')}>
            <X size={13} />
          </button>
        </div>
      </div>

      {error && <div className="cc-preflight-error">{error}</div>}

      {report && (
        <div className="cc-preflight-body">
          {report.workflowProblems.map((p) => (
            <div key={p.text} className={`cc-pf-row is-${p.level}`}>
              <LevelIcon level={p.level} />
              <span>{p.text}</span>
            </div>
          ))}

          {bad.map((n) => {
            const cfg = nodeById.get(n.nodeId);
            const mainId = cfg?.providerId || '';
            return (
              <div key={n.nodeId} className={`cc-pf-row is-${n.level}`}>
                <LevelIcon level={n.level} />
                <div className="cc-pf-main">
                  <div className="cc-pf-title">
                    <strong>{n.title}</strong>
                    <button type="button" className="cc-pf-link" onClick={() => onLocate(n.nodeId)}>
                      <Crosshair size={11} />
                      {tr('定位', 'Locate')}
                    </button>
                  </div>
                  {n.problems.map((t) => (
                    <div key={t} className="cc-pf-problem">
                      {t}
                    </div>
                  ))}
                  {n.suggestFallback && cfg && (
                    <label className="cc-pf-fix">
                      <span>{tr('给它设个备用成员，连不上时自动换：', 'Give it a fallback member, used when this one fails:')}</span>
                      <select
                        className="select"
                        disabled={busy !== null}
                        value=""
                        onChange={(e) => e.target.value && onSetFallback(n.nodeId, e.target.value)}
                      >
                        <option value="">{tr('选择备用成员…', 'Choose a fallback…')}</option>
                        {providers
                          .filter((p) => p.id !== mainId)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.shortName}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                </div>
              </div>
            );
          })}

          {report.members.length > 0 && (
            <details className="cc-pf-members" open={report.live}>
              <summary>{tr(`用到的成员（${report.members.length}）`, `Members used (${report.members.length})`)}</summary>
              {report.members.map((m) => (
                <div key={m.key} className={`cc-pf-row is-${m.level}`}>
                  <LevelIcon level={m.level} />
                  <div className="cc-pf-main">
                    <strong>{m.name}</strong>
                    <div className="cc-pf-problem">{m.summary}</div>
                    {m.live && (
                      <div className={`cc-pf-live ${m.live.ok ? 'is-ok' : 'is-error'}`}>
                        {m.live.ok ? tr('真实调用：', 'Live: ') : tr('真实调用失败：', 'Live call failed: ')}
                        {m.live.message}
                      </div>
                    )}
                    {report.live && !m.live && (m.kind === 'agent' || m.kind === 'missing') && (
                      <div className="cc-pf-problem">{tr('外部 agent 不做真实调用，只看连接状态。', 'External agents are not called; connection state only.')}</div>
                    )}
                  </div>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
    </div>
  );
};
