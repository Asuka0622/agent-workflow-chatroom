import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  FolderOpen,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Stethoscope,
  Terminal,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  PreflightLevel,
  PreflightMember,
  PreflightReport,
  ProviderConfig,
  WorkflowNodeConfig,
} from '../../shared/types';
import { standbyCommand } from '../../shared/standby';
import { buildFileBridgePrompt, buildStandbyPrompt } from './TroubleshootModal';
import { useI18n } from '../i18n';

interface Props {
  report: PreflightReport | null;
  busy: 'quick' | 'live' | null;
  error: string;
  nodes: WorkflowNodeConfig[];
  providers: ProviderConfig[];
  /** a run is waiting on this check (it found errors) */
  runPending: boolean;
  canStartWorkflow?: boolean;
  onStartWorkflow?: () => void;
  defaultRepoPath?: string;
  onRecheck: () => void;
  onLive: () => void;
  onRunAnyway: () => void;
  onLocate: (nodeId: string) => void;
  onSetFallback: (nodeId: string, memberId: string) => void;
  onReplaceNodeMember?: (nodeId: string, memberId: string) => void;
  onChangeRepoPath?: (nextPath: string) => void;
  onPickFolder?: () => Promise<void> | void;
  onOpenProviders?: () => void;
  onSwitchToFlow?: () => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

const LevelIcon: React.FC<{ level: PreflightLevel }> = ({ level }) =>
  level === 'ok' ? <CheckCircle2 size={13} /> : level === 'warn' ? <AlertTriangle size={13} /> : <XCircle size={13} />;

const isStandbyIssue = (m: PreflightMember) =>
  m.kind === 'agent' &&
  (m.issue === 'agent_not_standby' ||
    m.issue === 'agent_offline' ||
    m.issue === 'agent_reconnecting' ||
    m.summary.includes('没有待命') ||
    m.summary.includes('外部成员离线') ||
    m.summary.includes('重连'));

const isBridgeIssue = (m: PreflightMember) =>
  m.kind === 'agent' && (m.issue === 'agent_bridge' || m.summary.includes('文件桥接'));

const isProviderConfigIssue = (m: PreflightMember) =>
  m.issue === 'api_config' ||
  m.issue === 'cli_missing' ||
  m.issue === 'provider_offline' ||
  m.issue === 'quota' ||
  m.issue === 'live_failed';

/** Result of the pre-run check: what will not run, why, and 1-click fixes / copyable instructions. */
export const PreflightPanel: React.FC<Props> = ({
  report,
  busy,
  error,
  nodes,
  providers,
  runPending,
  canStartWorkflow,
  onStartWorkflow,
  defaultRepoPath,
  onRecheck,
  onLive,
  onRunAnyway,
  onLocate,
  onSetFallback,
  onReplaceNodeMember,
  onChangeRepoPath,
  onPickFolder,
  onOpenProviders,
  onSwitchToFlow,
  onToast,
  onClose,
}) => {
  const { tr } = useI18n();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [openCmdKey, setOpenCmdKey] = useState<string | null>(null);
  const [editingRepo, setEditingRepo] = useState(false);
  const [repoDraft, setRepoDraft] = useState(defaultRepoPath || '');

  const bad = report?.nodes.filter((n) => n.level !== 'ok') || [];
  const errors = bad.filter((n) => n.level === 'error').length;
  const warns = bad.length - errors;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const memberByKey = new Map((report?.members || []).map((m) => [m.key, m]));
  const hasBadMember = Boolean(report?.members.some((m) => m.level !== 'ok'));
  const isDesktop = Boolean(typeof window !== 'undefined' && window.desktopApi?.isDesktop);

  const copyText = async (key: string, text: string, toastMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
      onToast?.(toastMsg);
    } catch {
      onToast?.(tr('自动复制失败，请在下方指令框手动全选复制', 'Clipboard copy failed — please copy from the box below'));
    }
  };

  const renderMemberCmdDrawer = (m: PreflightMember, drawerKey: string) => {
    if (/^(doubao|deepseek)-web-/.test(m.memberId) || openCmdKey !== drawerKey) return null;
    const isBridge = isBridgeIssue(m);
    const fullPrompt = isBridge
      ? buildFileBridgePrompt(m.memberId, m.name)
      : buildStandbyPrompt(m.memberId);
    const cliOnly = standbyCommand(window.location.origin, m.memberId);
    return (
      <div className="cc-pf-cmd-box">
        <div className="cc-pf-cmd-head">
          <span>
            {isBridge
              ? tr(`把下面指令发给「${m.name}」执行单次文件桥接协作：`, `Send this prompt to "${m.name}" for file-bridge collaboration:`)
              : tr(
                  `把下面指令粘贴发给「${m.name}」所在窗口，对方运行后即可进入实时监听待命：`,
                  `Paste this prompt into "${m.name}" to enable live standby:`,
                )}
          </span>
          <button
            type="button"
            className="mini-icon-btn"
            onClick={() => setOpenCmdKey(null)}
            aria-label={tr('收起指令', 'Hide command')}
          >
            <X size={12} />
          </button>
        </div>
        <pre className="cc-pf-cmd-pre">{fullPrompt}</pre>
        <div className="cc-pf-cmd-actions">
          <button
            type="button"
            className="cc-pf-fix-btn is-primary"
            onClick={() =>
              void copyText(
                `${drawerKey}_full`,
                fullPrompt,
                tr(`已复制「${m.name}」的唤醒待命指令，粘贴发送即可`, `Copied standby prompt for "${m.name}"`),
              )
            }
          >
            {copiedKey === `${drawerKey}_full` ? <Check size={11} /> : <Copy size={11} />}
            <span>{copiedKey === `${drawerKey}_full` ? tr('已复制', 'Copied') : tr('复制完整指令', 'Copy prompt')}</span>
          </button>
          {!isBridge && (
            <button
              type="button"
              className="cc-pf-fix-btn"
              onClick={() =>
                void copyText(
                  `${drawerKey}_cli`,
                  cliOnly,
                  tr('已复制保活 CLI 命令（适合直接在终端运行）', 'Copied standby CLI command'),
                )
              }
            >
              {copiedKey === `${drawerKey}_cli` ? <Check size={11} /> : <Terminal size={11} />}
              <span>{copiedKey === `${drawerKey}_cli` ? tr('已复制命令', 'Copied') : tr('仅复制 CLI 命令', 'Copy CLI only')}</span>
            </button>
          )}
          <button
            type="button"
            className="cc-pf-fix-btn"
            disabled={busy !== null}
            onClick={onRecheck}
          >
            <RefreshCw size={11} />
            <span>{tr('已唤醒，重新检查', 'Recheck now')}</span>
          </button>
        </div>
      </div>
    );
  };

  const renderMemberQuickBtns = (m: PreflightMember, scopePrefix: string) => {
    if (/^(doubao|deepseek)-web-/.test(m.memberId)) return null;
    const drawerKey = `${scopePrefix}_${m.key}`;
    if (isStandbyIssue(m)) {
      const prompt = buildStandbyPrompt(m.memberId);
      const copyKey = `${drawerKey}_quick`;
      return (
        <button
          key={drawerKey}
          type="button"
          className="cc-pf-fix-btn is-primary"
          onClick={() => {
            setOpenCmdKey(drawerKey);
            void copyText(
              copyKey,
              prompt,
              tr(`已复制「${m.name}」保活待命指令，发给它即可实时接单`, `Copied standby prompt for "${m.name}"`),
            );
          }}
        >
          {copiedKey === copyKey ? <Check size={11} /> : <Copy size={11} />}
          <span>
            {copiedKey === copyKey
              ? tr(`已复制「${m.name}」唤醒指令`, `Copied for ${m.name}`)
              : tr(`弹出并复制「${m.name}」保活指令`, `Copy wake command (${m.name})`)}
          </span>
        </button>
      );
    }
    if (isBridgeIssue(m)) {
      const prompt = buildFileBridgePrompt(m.memberId, m.name);
      const copyKey = `${drawerKey}_bridge`;
      return (
        <button
          key={drawerKey}
          type="button"
          className="cc-pf-fix-btn is-primary"
          onClick={() => {
            setOpenCmdKey(drawerKey);
            void copyText(
              copyKey,
              prompt,
              tr(`已复制「${m.name}」文件桥接指令`, `Copied file-bridge prompt for "${m.name}"`),
            );
          }}
        >
          {copiedKey === copyKey ? <Check size={11} /> : <Copy size={11} />}
          <span>{copiedKey === copyKey ? tr('已复制桥接指令', 'Copied') : tr(`复制「${m.name}」桥接指令`, `Copy bridge prompt`)}</span>
        </button>
      );
    }
    if (isProviderConfigIssue(m) && onOpenProviders) {
      return (
        <button
          key={drawerKey}
          type="button"
          className="cc-pf-fix-btn"
          onClick={onOpenProviders}
        >
          <Settings2 size={11} />
          <span>{tr('打开模型池配置', 'Open Model Pool')}</span>
        </button>
      );
    }
    return null;
  };

  const headline = !report
    ? tr('检查中…', 'Checking…')
    : report.level === 'ok'
      ? tr(`${report.nodes.length} 个步骤都能运行${report.live ? '（已真实调用确认）' : ''}`, `All ${report.nodes.length} steps can run${report.live ? ' (confirmed with real calls)' : ''}`)
      : tr(
          `${errors ? `${errors} 个步骤会失败` : ''}${errors && warns ? '，' : ''}${warns ? `${warns} 个需要注意` : ''}${report.workflowProblems.length ? `${errors || warns ? '；' : ''}流程本身有 ${report.workflowProblems.length} 个问题` : ''}`,
          `${errors ? `${errors} steps will fail` : ''}${errors && warns ? ', ' : ''}${warns ? `${warns} need attention` : ''}${report.workflowProblems.length ? `${errors || warns ? '; ' : ''}${report.workflowProblems.length} workflow issues` : ''}`,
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
          {!busy && report.level === 'ok' && (
            <div className="cc-pf-success-banner">
              <div className="cc-pf-success-left">
                <CheckCircle2 size={17} />
                <div className="cc-pf-success-text">
                  <strong>{tr('全部检查通过，已就绪', 'All Checks Passed')}</strong>
                  <span>
                    {tr(
                      `${report.nodes.length} 个步骤、${report.members.length} 位成员均正常${report.live ? '（已通过真实连通测试）' : ''}，可以立刻运行。`,
                      `${report.nodes.length} steps & ${report.members.length} members ready${report.live ? ' (live-verified)' : ''}.`,
                    )}
                  </span>
                </div>
              </div>
              <div className="cc-pf-success-actions">
                {runPending ? (
                  <button type="button" className="cc-pf-go-btn" onClick={onRunAnyway}>
                    <Play size={11} fill="currentColor" />
                    <span>{tr('立即继续运行', 'Continue Run')}</span>
                  </button>
                ) : canStartWorkflow && onStartWorkflow ? (
                  <button type="button" className="cc-pf-go-btn" onClick={onStartWorkflow}>
                    <Play size={11} fill="currentColor" />
                    <span>{tr('立即开始运行', 'Run Now')}</span>
                  </button>
                ) : null}
                <button type="button" className="cc-pf-fix-btn" onClick={onClose}>
                  {tr('知道了', 'Done')}
                </button>
              </div>
            </div>
          )}

          {!busy && report.level === 'warn' && runPending && (
            <div className="cc-pf-ready-strip">
              <CheckCircle2 size={14} />
              <span>
                {tr(
                  '阻塞问题已解决，下方仅为提醒项，现在可以直接启动工作流。',
                  'Blocking issues are resolved — remaining items are warnings only.',
                )}
              </span>
              <button type="button" className="cc-pf-go-btn" onClick={onRunAnyway}>
                <Play size={11} fill="currentColor" />
                <span>{tr('继续运行', 'Continue Run')}</span>
              </button>
            </div>
          )}

          {report.workflowProblems.map((p) => {
            const isMissingRepo = p.code === 'missing_repo' || p.text.startsWith('工作区目录不存在');
            const isCycle = p.code === 'cycle' || p.text.includes('连成了环');
            return (
              <div key={p.text} className={`cc-pf-row is-${p.level}`}>
                <LevelIcon level={p.level} />
                <div className="cc-pf-main">
                  <div className="cc-pf-problem-strong">{p.text}</div>
                  {isMissingRepo && (onChangeRepoPath || onPickFolder) && (
                    <div className="cc-pf-fix-row">
                      {defaultRepoPath && onChangeRepoPath && (
                        <button
                          type="button"
                          className="cc-pf-fix-btn is-primary"
                          disabled={busy !== null}
                          onClick={() => {
                            setEditingRepo(false);
                            onChangeRepoPath(defaultRepoPath);
                          }}
                        >
                          <RotateCcw size={11} />
                          <span>{tr(`一键改用默认目录（${defaultRepoPath}）`, `Use default folder (${defaultRepoPath})`)}</span>
                        </button>
                      )}
                      {isDesktop && onPickFolder ? (
                        <button
                          type="button"
                          className="cc-pf-fix-btn"
                          disabled={busy !== null}
                          onClick={() => void onPickFolder()}
                        >
                          <FolderOpen size={11} />
                          <span>{tr('选择其他文件夹', 'Choose folder')}</span>
                        </button>
                      ) : onChangeRepoPath ? (
                        <button
                          type="button"
                          className="cc-pf-fix-btn"
                          disabled={busy !== null}
                          onClick={() => {
                            setRepoDraft(defaultRepoPath || '');
                            setEditingRepo((v) => !v);
                          }}
                        >
                          <FolderOpen size={11} />
                          <span>{tr('手动填写目录', 'Set path')}</span>
                        </button>
                      ) : null}
                    </div>
                  )}
                  {isMissingRepo && editingRepo && onChangeRepoPath && (
                    <div className="cc-pf-path-editor">
                      <input
                        type="text"
                        className="cc-pf-path-input"
                        placeholder={tr('输入存在的本地文件夹路径，例如 D:\\video', 'Enter an existing local folder path')}
                        value={repoDraft}
                        onChange={(e) => setRepoDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && repoDraft.trim()) {
                            onChangeRepoPath(repoDraft.trim());
                            setEditingRepo(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="cc-pf-fix-btn is-primary"
                        disabled={!repoDraft.trim()}
                        onClick={() => {
                          if (!repoDraft.trim()) return;
                          onChangeRepoPath(repoDraft.trim());
                          setEditingRepo(false);
                        }}
                      >
                        {tr('应用并重检', 'Apply')}
                      </button>
                    </div>
                  )}
                  {isCycle && onSwitchToFlow && (
                    <div className="cc-pf-fix-row">
                      <button type="button" className="cc-pf-fix-btn is-primary" onClick={onSwitchToFlow}>
                        <GitBranch size={11} />
                        <span>{tr('前往流程图断开环线', 'Open Flow to break cycle')}</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {bad.map((n) => {
            const cfg = nodeById.get(n.nodeId);
            const mainId = cfg?.providerId || '';
            const badMembers = n.memberKeys
              .map((k) => memberByKey.get(k))
              .filter((m): m is PreflightMember => Boolean(m && m.level !== 'ok'));
            const canSwapMember =
              Boolean(onReplaceNodeMember) &&
              cfg &&
              (cfg.kind === 'llm' || cfg.kind === 'review_loop' || cfg.kind === 'debate' || cfg.kind === 'consensus') &&
              badMembers.length > 0;
            return (
              <div key={n.nodeId} className={`cc-pf-row is-${n.level}`}>
                <LevelIcon level={n.level} />
                <div className="cc-pf-main">
                  <div className="cc-pf-title">
                    <strong>{n.title}</strong>
                    <button type="button" className="cc-pf-link" onClick={() => onLocate(n.nodeId)}>
                      <Crosshair size={11} />
                      {tr('定位并编辑', 'Locate')}
                    </button>
                  </div>
                  {n.problems.map((t) => (
                    <div key={t} className="cc-pf-problem">
                      {t}
                    </div>
                  ))}
                  {(badMembers.length > 0 || canSwapMember) && (
                    <div className="cc-pf-fix-row">
                      {badMembers.map((m) => renderMemberQuickBtns(m, `node_${n.nodeId}`))}
                      {canSwapMember && (
                        <label className="cc-pf-swap">
                          <span>{tr('或直接换成员：', 'Or swap:')}</span>
                          <select
                            className="select"
                            disabled={busy !== null}
                            value=""
                            onChange={(e) => e.target.value && onReplaceNodeMember?.(n.nodeId, e.target.value)}
                          >
                            <option value="">{tr('选择其他在线成员…', 'Switch member…')}</option>
                            {providers
                              .filter((p) => p.id !== mainId && !p.offline)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.shortName}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                    </div>
                  )}
                  {badMembers.map((m) => (
                    <React.Fragment key={`drawer_node_${n.nodeId}_${m.key}`}>
                      {renderMemberCmdDrawer(m, `node_${n.nodeId}_${m.key}`)}
                    </React.Fragment>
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
            <details className="cc-pf-members" open={report.live || hasBadMember}>
              <summary>{tr(`用到的成员（${report.members.length}）`, `Members used (${report.members.length})`)}</summary>
              {report.members.map((m) => (
                <div key={m.key} className={`cc-pf-row is-${m.level}`}>
                  <LevelIcon level={m.level} />
                  <div className="cc-pf-main">
                    <div className="cc-pf-title">
                      <strong>{m.name}</strong>
                      {m.level !== 'ok' && renderMemberQuickBtns(m, 'member')}
                    </div>
                    <div className="cc-pf-problem">{m.summary}</div>
                    {renderMemberCmdDrawer(m, `member_${m.key}`)}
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
