import React, { useState } from 'react';
import {
  Activity,
  Copy,
  RefreshCw,
  Settings2,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import type { ConnectedAgent, RunEvent, WorkflowRun } from '../../shared/types';
import { MemberAvatar } from './MemberAvatar';
import { useI18n } from '../i18n';
import { standbyCommand } from '../../shared/standby';
import { directDesktopOnly } from '../../shared/relayMember';
import { connectionIssue, receivedRealReply, safeConnectionLog } from '../connectionReadiness';
import { AttachmentCapability, ConnectionFix, ConnectionGuide, connectionFix } from './ConnectionHelp';
import { IssueLog } from './IssueLog';

export function buildStandbyPrompt(agentId: string, origin = window.location.origin, en = false): string {
  const wait = standbyCommand(origin, agentId);
  const reply = `chatroom reply --agent ${JSON.stringify(agentId)} --task "<taskId>" --url ${JSON.stringify(origin)} --stdin`;
  if (en) return [
    'Start continuous standby for this local chatroom.',
    '1. Run `'+wait+'` in the foreground. Wait reconnects on interruption.',
    '2. On "handle_task", answer the task and submit with `'+reply+'`. Then return to step 1.',
    '3. End standby only on "stop".',
  ].join('\n');
  return `请在这个本地聊天室开启持续保活。
1. **必须在当前工具调用中前台阻塞运行** \`${wait}\`（严禁放到后台，也不要先给我发总结结束本轮，否则新任务到来时后台进程领单即退出，你会收不到任务且心跳会断）。空等会自动续接，连接中断会重连。
2. 收到 \`action: "handle_task"\` 时完成任务，并用 \`${reply}\` 提交回复，提交后立刻再次前台阻塞运行第 1 步。
3. 收到 \`action: "stop"\` 时再结束待命并向我汇报。`;
}

const standbyEndLabels: Record<NonNullable<ConnectedAgent['lastStandbyEnd']>['reason'], [string, string]> = {
  task: ['已接单，回复后重新监听', 'Task claimed. Start listening again after replying'],
  timeout: ['本轮空等结束', 'Wait expired without a task'],
  disconnected: ['保活连接断开', 'Standby connection disconnected'],
  stopped: ['待命已停止', 'Standby stopped'],
  idle_limit: ['长时间无任务，自动停等', 'Idle standby ended automatically'],
};

export function buildFileBridgePrompt(agentId: string, name: string, en = false): string {
  const directory = 'chatroom-bridge/' + agentId;
  return en
    ? 'Hi ' + name + ', use only the bridge folder that I explicitly opened for this member (' + directory + ' by default).\n' +
      '1. Read the newest task JSON in its tasks folder and tell me the question.\n' +
      '2. After I approve, answer once and save your reply as UTF-8 in replies/<taskId>.md. Do not run background polling.'
    : '你好 ' + name + '，只使用我明确授权给这个成员的桥接目录（默认 ' + directory + '）。\n' +
      '1. 读取其 tasks 文件夹中最新的任务 JSON，告诉我问题。\n' +
      '2. 经我确认后回答一次，把 UTF-8 回复保存为 replies/<taskId>.md。不要后台轮询。';
}

export interface ErrorDiagnosis {
  title: string;
  reason: string;
  steps: string[];
  suggestStandby?: boolean;
  suggestProviders?: boolean;
}

// The chat message action uses the same diagnosis and retains its original return contract.
export function diagnoseMessageError(content: string): ErrorDiagnosis {
  const issue = connectionIssue(content);
  const { title, steps } = connectionFix(issue, (zh) => zh);
  return {
    title, steps,
    reason: '本次没有完成发送验证。',
    suggestStandby: issue === 'timeout' || issue === 'interrupted' || issue === 'unknown',
    suggestProviders: issue !== 'interrupted' && issue !== 'attachment',
  };
}

interface TroubleshootModalProps {
  agents: ConnectedAgent[];
  run?: WorkflowRun | null;
  onClose: () => void;
  onOpenProviders: () => void;
  onStopStandby: (agentId: string, name: string) => Promise<void>;
  onDetectCli: (agentId: string) => Promise<void>;
  onToast: (msg: string) => void;
}

const abnormalEvents = new Set<RunEvent['type']>([
  'chat_failed', 'chat_canceled', 'chat_revert_failed', 'run_failed', 'run_aborted', 'node_failed',
]);
/** the user steering the conversation: shown highlighted so they stand out among the routine events */
const steeringEvents = new Set<RunEvent['type']>(['chat_interrupted', 'chat_retracted', 'chat_reverted']);

export const TroubleshootModal: React.FC<TroubleshootModalProps> = ({
  agents,
  run,
  onClose,
  onOpenProviders,
  onStopStandby,
  onDetectCli,
  onToast,
}) => {
  const { tr, isEn } = useI18n();
  const [action, setAction] = useState('');
  const [onlyAbnormal, setOnlyAbnormal] = useState(false);
  const [logQuery, setLogQuery] = useState('');
  const query = logQuery.trim().toLowerCase();
  const replies = receivedRealReply(run?.messages);
  const events = (run?.events || []).filter((event) =>
    (!onlyAbnormal || abnormalEvents.has(event.type)) &&
    [event.message, event.type, event.turnId, event.taskId, event.memberId, event.nodeId, event.messageId]
      .some((field) => field?.toLowerCase().includes(query)),
  );
  const errorDetails = new Map(run?.messages.filter((message) => message.status === 'error')
    .map((message) => [message.id, connectionIssue(message.content)]));

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      onToast(label);
    } catch {
      onToast(tr('无法访问剪贴板，请检查权限。', 'Could not access the clipboard. Check permissions.'));
    }
  }

  async function perform(key: string, job: () => Promise<void>) {
    if (action) return;
    setAction(key);
    try {
      await job();
    } catch {
      onToast(tr('操作失败，请检查本地服务后再试。', 'Action failed. Check the local service and try again.'));
    } finally {
      setAction('');
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="connection-diag-title"
        style={{ maxWidth: 660 }} onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.stopPropagation();
          onClose();
        }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wrench size={15} />
            <h2 id="connection-diag-title">{tr('连接诊断与会话日志', 'Connection diagnostics and session logs')}</h2>
            <span className="ef-index-tag">DIAG</span>
          </div>
          <button type="button" autoFocus className="mini-icon-btn" onClick={onClose} aria-label={tr('关闭', 'Close')}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <section className="diag-section" aria-labelledby="connection-status-heading">
            <div className="diag-section-head">
              <h3 id="connection-status-heading" className="diag-section-title">
                <Activity size={13} /> {tr('接入状态', 'Connection status')}
              </h3>
              <button type="button" className="tl-btn" onClick={() => { onClose(); onOpenProviders(); }}>
                <Settings2 size={11} /> {tr('打开模型池', 'Open Model pool')}
              </button>
            </div>
            <div className="invite-step-box">
              <strong>{tr('本会话收到真实回复的成员', 'Members with a real reply in this session')} · {replies.size}</strong>
              <p className="pool-hint">{tr(
                '只统计本会话中已完成的非模拟回复；历史回复不证明当前在线。验证新成员时，先单独点名发一句不带附件的短文本。',
                'Counts completed non-simulated replies in this session only. A past reply does not prove current availability. To verify a new member, mention only that member and send a short message without attachments.',
              )}</p>
              <ConnectionGuide />
            </div>
            {agents.length === 0 ? <p className="invite-empty">
              {tr('暂无外部成员。API 和本机 CLI 请在模型池测试。', 'No external members. Test API and local CLI models in Model pool.')}
            </p> : <div className="diag-agent-list">
              {agents.map((a) => {
                const web = /^(doubao|deepseek)-web-/.test(a.relayParent || a.id);
                const desktop = directDesktopOnly(a.relayParent || a.id);
                const bound = a.trigger?.type === 'cli' || a.trigger?.type === 'webhook';
                const manual = !web && !desktop && !bound;
                const listening = Boolean(a.online && a.listening && manual);
                const standbyNeeded = manual && a.online && !listening;
                const status = !a.online ? tr('成员已停用', 'Member disabled')
                  : web ? tr('已登记网页成员', 'Web member registered')
                  : desktop ? tr('已登记桌面成员', 'Desktop member registered')
                  : listening ? tr('本地心跳监听中', 'Local standby active')
                  : bound ? tr('已绑定自动调用', 'Automatic route configured')
                  : tr('仅登记 · 需手动唤醒', 'Registered · Manual wake required');
                return <div className={`diag-agent-row ${standbyNeeded ? 'is-warn' : ''}`} key={a.id}>
                  <MemberAvatar name={a.name} avatar={a.avatar} color={a.accentColor} size={26} radius={4}
                    status={a.busy ? 'busy' : a.online ? 'on' : 'off'} />
                  <div className="diag-agent-info">
                    <div className="diag-agent-top">
                      <strong>{a.name}</strong>
                      <span className={`diag-pill ${!a.online ? 'is-off' : standbyNeeded ? 'is-warn' : ''}`}>{status}</span>
                    </div>
                    <div className="diag-agent-sub">
                      {replies.has(a.id) ? tr('本会话曾收到真实回复', 'Real reply received in this session')
                        : tr('本会话没有已验证回复', 'No verified reply in this session')}
                    </div>
                    {a.online && <div className="diag-agent-sub">
                      {web ? tr('到对应网页检查扩展、登录或验证后，再测试文本发送。', 'Check the extension, sign-in, or verification on the site, then test a text send.')
                        : desktop ? tr('打开原客户端并确认登录，绕过附件先测试一条短消息。', 'Open the original app, confirm sign-in, and try a short message without attachments.')
                        : listening ? tr('待命心跳不调用模型；回复真实任务可能消耗额度。', 'Standby heartbeats do not call the model. Real replies may use quota.')
                        : bound ? tr('绑定不代表可用。先在模型池检查 CLI，或确认 Webhook 服务已启动。', 'A binding does not prove availability. Check the CLI in Model pool or start the webhook service.')
                        : tr('只把待命指令粘贴到信任的外部客户端。文件桥接请使用已授权的目录。', 'Paste standby instructions only into a trusted external client. For file bridging, use the granted folder.')}
                    </div>}
                    {manual && !listening && a.lastStandbyEnd && <div className="diag-agent-sub">
                      {new Date(a.lastStandbyEnd.at).toLocaleTimeString()} · {tr(...standbyEndLabels[a.lastStandbyEnd.reason])}
                    </div>}
                  </div>
                  {(listening || standbyNeeded) && <div className="diag-agent-ops">
                    {listening ? <button type="button" className="btn btn-sm" disabled={Boolean(action)}
                      onClick={() => void perform('stop', () => onStopStandby(a.id, a.name))}>
                      <Square size={11} /> {tr('停等', 'Stop standby')}
                    </button> : <>
                      <button type="button" className="btn btn-ink btn-sm"
                        onClick={() => void copy(buildStandbyPrompt(a.id, window.location.origin, isEn), tr('已复制待命指令', 'Standby instructions copied'))}>
                        <Copy size={11} /> {tr('复制待命指令', 'Copy standby')}
                      </button>
                      <button type="button" className="btn btn-sm"
                        onClick={() => void copy(buildFileBridgePrompt(a.id, a.name, isEn), tr('已复制文件桥接指令', 'File bridge instructions copied'))}>
                        <Copy size={11} /> {tr('文件桥接', 'File bridge')}
                      </button>
                      <button type="button" className="btn btn-sm" disabled={Boolean(action)}
                        onClick={() => void perform('detect', () => onDetectCli(a.id))}>
                        <RefreshCw size={11} className={action === 'detect' ? 'spin' : ''} /> {tr('检测并绑定 CLI', 'Find and bind CLI')}
                      </button>
                    </>}
                  </div>}
                </div>;
              })}
            </div>}
            <details className="pool-tools">
              <summary>{tr('附件按接入方式区分', 'Attachments by connection route')}</summary>
              <ul className="error-diag-steps">
                <li><strong>CLI</strong><AttachmentCapability route="cli" /></li>
                <li><strong>API</strong><AttachmentCapability route="api" /></li>
                <li><strong>{tr('桌面', 'Desktop')}</strong><AttachmentCapability route="desktop" /></li>
                <li><strong>{tr('网页', 'Web')}</strong><AttachmentCapability route="web" /></li>
                <li><strong>{tr('手动接入', 'Manual')}</strong><AttachmentCapability route="manual" /></li>
              </ul>
            </details>
          </section>
          <section className="diag-section" aria-labelledby="session-log-heading">
            <div className="diag-section-head">
              <h3 id="session-log-heading" className="diag-section-title">
                <Activity size={13} /> {tr('当前会话日志', 'Current session log')}
              </h3>
              <button type="button" className="tl-btn" disabled={!events.length}
                aria-describedby="safe-log-note"
                onClick={() => void copy(safeConnectionLog(events), tr('已复制诊断摘要', 'Diagnostic summary copied'))}>
                <Copy size={11} /> {tr('复制诊断摘要', 'Copy diagnostic summary')}
              </button>
            </div>
            <p id="safe-log-note" className="pool-hint">{tr(
              '复制仅包括筛选后的事件类型、时间和耗时，不含原始日志、ID 或消息。',
              'Copy includes only filtered event types, timestamps, and durations, not raw logs, IDs, or messages.',
            )}</p>
            <div className="diag-log-controls">
              <input type="search" className="input" aria-label={tr('搜索会话日志', 'Search the session log')}
                placeholder={tr('搜索成员、事件或任务 ID', 'Search member, event, or task ID')}
                value={logQuery} onChange={(event) => setLogQuery(event.target.value)} />
              <label>
                <input type="checkbox" checked={onlyAbnormal} onChange={(event) => setOnlyAbnormal(event.target.checked)} />
                {tr('仅看异常', 'Issues only')}
              </label>
            </div>
            {events.length === 0 ? <p className="invite-empty">
              {!run ? tr('打开会话后即可查看日志。', 'Open a session to view its log.')
                : run.events?.length ? tr('没有匹配的事件。', 'No matching events.')
                : tr('当前会话暂无事件。', 'No events in this session yet.')}
            </p> : <ol className="diag-log-list">
              {events.slice().reverse().map((event) => {
                const issue = abnormalEvents.has(event.type) && event.messageId ? errorDetails.get(event.messageId) : undefined;
                return <li key={event.id}
                  className={abnormalEvents.has(event.type) ? 'is-abnormal' : steeringEvents.has(event.type) ? 'is-steering' : undefined}>
                  <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleTimeString()}</time>
                  <div>
                    <div>{event.message}</div>
                    <div className="diag-log-meta">
                      {event.turnId && <code title={event.turnId}>{tr('轮次', 'Turn')} {event.turnId}</code>}
                      {(event.taskId || event.messageId) && <code>{event.taskId || event.messageId}</code>}
                      {event.nodeId && <code>{event.nodeId}</code>}
                      {event.durationMs !== undefined && <span>{(event.durationMs / 1000).toFixed(1)} s</span>}
                    </div>
                    {issue && <details>
                      <summary>{tr('修复步骤', 'Fix steps')}</summary>
                      <ConnectionFix issue={issue} />
                    </details>}
                  </div>
                </li>;
              })}
            </ol>}
          </section>
          <IssueLog onToast={onToast} />
        </div>
      </div>
    </div>
  );
};
