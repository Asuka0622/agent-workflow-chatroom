import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  RefreshCw,
  Settings2,
  Square,
  Terminal,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { ConnectedAgent, RunEvent, WorkflowRun } from '../../shared/types';
import { MemberAvatar } from './MemberAvatar';
import { useI18n } from '../i18n';
import { standbyCommand } from '../../shared/standby';

export function buildStandbyPrompt(agentId: string, origin = window.location.origin): string {
  const wait = standbyCommand(origin, agentId);
  const reply = `chatroom reply --agent ${JSON.stringify(agentId)} --task "<taskId>" --url ${JSON.stringify(origin)} --stdin`;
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

export function buildFileBridgePrompt(agentId: string, name: string): string {
  const dir = `C:\\Users\\Administrator\\chatroom-bridge\\${agentId}`;
  return `你好 ${name}，请帮我做一次单次本地文件协作（不需要后台待命或循环轮询）：
1. 读取 \`${dir}\\tasks\` 里最新的一份任务 JSON，先告诉我里面的问题内容；
2. 由我确认后直接回答该问题，并把你的回复保存为 UTF-8 文件放到 \`${dir}\\replies\\<taskId>.md\`（只做这一次即可）。`;
}

export interface ErrorDiagnosis {
  title: string;
  reason: string;
  steps: string[];
  suggestStandby?: boolean;
  suggestProviders?: boolean;
}

import {isNetworkBlock} from '../failureBrief';
export function diagnoseMessageError(content: string): ErrorDiagnosis {
  if(isNetworkBlock(content))return {title:'网络受限',reason:'请求未到达 Anthropic。',steps:['检查服务是否支持当前网络，或更换可用模型。']};
  if(/(?:HTTP\s+|"api_error_status"\s*:\s*|API Error:\s*)403\b/i.test(content))
    return {title:'访问被拒',reason:'服务拒绝访问（HTTP 403）。',steps:['检查网络和模型访问权限。']};
  const lower = (content || '').toLowerCase();
  if (content.includes('服务重启前未完成') || lower.includes('econnreset') || lower.includes('socket hang up')) {
    return {
      title: '桌面端重启或连接中断',
      reason: '该回复生成期间本地服务发生重启或连接断开，旧任务已自动收尾。',
      steps: [
        '直接重新发送一次该问题即可恢复。',
        '若对方是 WorkBuddy / 外部 GUI 模型，请确认左侧栏亮起「⚡ 监听待命」；新版 `chatroom wait` 已支持 2 秒自动重连。',
      ],
      suggestStandby: true,
    };
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api key') || lower.includes('unauthorized') || lower.includes('invalid_api_key')) {
    return {
      title: 'API 鉴权失败（Key 无效或过期）',
      reason: '目标模型接口拒绝了当前凭证或权限不足。',
      steps: [
        '打开左下角「模型池（订阅 / API）」核对 API Key、Base URL 与模型 ID 是否正确。',
        '点击模型卡片里的「测试连接」确认返回 200 OK 后再发送。',
      ],
      suggestProviders: true,
    };
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota') || content.includes('额度')) {
    return {
      title: '触发限流或额度不足',
      reason: '当前模型账号频率受限或余额/订阅配额已用尽。',
      steps: [
        '稍等片刻重试，或在下方改 @ 聊天室里其他在线模型继续。',
        '若需减少额度消耗，请优先使用 `chatroom wait` 零耗保活待命，避免短间隔轮询。',
      ],
      suggestProviders: true,
    };
  }
  if (lower.includes('enoent') || lower.includes('not found') || lower.includes('未安装') || lower.includes('command not found')) {
    return {
      title: '本地 CLI 未安装或不在 PATH 中',
      reason: '系统未能找到对应模型的本地命令行工具。',
      steps: [
        '打开左下角「模型池」查看该模型的安装命令与登录命令，或在终端执行 `claude --version` / `gemini --version` 核实。',
        '也可改用「添加成员」接入外部 Agent，或填写 API Key 走直连模式。',
      ],
      suggestProviders: true,
    };
  }
  if (lower.includes('timeout') || content.includes('超时') || lower.includes('aborted')) {
    return {
      title: '等待响应超时或已中止',
      reason: '模型处理耗时过长、未处于保活监听状态，或本次运行被手动停止。',
      steps: [
        '如果是外部 GUI 模型（如 WorkBuddy），请点击下方「复制保活待命指令」让它进入 `⚡ 监听待命` 后再试。',
        '如果是复杂代码任务，可缩小单次问题范围或在「模型池」调大超时秒数。',
      ],
      suggestStandby: true,
    };
  }
  return {
    title: '执行异常排障建议',
    reason: '模型返回了错误或执行未能正常结束。',
    steps: [
      '点击消息时间旁的箭头，查看执行详情和报错日志。',
      '外部接入模型请确认其已挂起 `chatroom wait` 保活待命；本地 CLI/API 模型请点左下角「模型池」测试连接。',
    ],
    suggestStandby: true,
    suggestProviders: true,
  };
}

import {IssueLog} from './IssueLog';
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
  const { tr } = useI18n();
  const [copiedId, setCopiedId] = useState('');
  const [detectingId, setDetectingId] = useState('');
  const [onlyAbnormal, setOnlyAbnormal] = useState(false);
  const [logQuery, setLogQuery] = useState('');
  const query = logQuery.trim().toLowerCase();
  const events = (run?.events || []).filter((event) =>
    (!onlyAbnormal || abnormalEvents.has(event.type)) &&
    [event.message, event.type, event.turnId, event.taskId, event.memberId, event.nodeId, event.messageId]
      .some((field) => field?.toLowerCase().includes(query)),
  );
  const errorDetails = new Map(run?.messages.filter((message) => message.status === 'error')
    .map((message) => [message.id, message.content]));

  const copySessionLog = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ roomId: run?.id, events }, null, 2));
      onToast(tr('已复制当前筛选下的会话日志', 'Copied the filtered session log'));
    } catch (err) {
      onToast(err instanceof Error ? err.message : tr('无法复制会话日志', 'Could not copy the session log'));
    }
  };

  const copyStandby = async (agent: ConnectedAgent) => {
    await navigator.clipboard.writeText(buildStandbyPrompt(agent.id));
    setCopiedId(agent.id);
    onToast(`已复制「${agent.name}」的保活心跳待命指令（每 15s 心跳 / 自动重连）`);
    setTimeout(() => setCopiedId(''), 1800);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 660 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wrench size={15} />
            <h2>{tr('会话日志与连接诊断', 'Session Logs & Connection Diagnostics')}</h2>
            <span className="ef-index-tag">DIAG</span>
          </div>
          <button type="button" className="mini-icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <IssueLog onToast={onToast}/>
          <section className="diag-section" aria-labelledby="session-log-heading">
            <div className="diag-section-head">
              <h3 id="session-log-heading" className="diag-section-title">
                <Activity size={13} />
                {tr('当前会话日志', 'Current session log')}
              </h3>
              <button type="button" className="tl-btn" onClick={copySessionLog} disabled={!events.length}>
                <Copy size={11} /> {tr('复制日志', 'Copy log')}
              </button>
            </div>
            <div className="diag-log-controls">
              <input
                type="search"
                className="input"
                aria-label={tr('搜索会话日志', 'Search the session log')}
                placeholder={tr('搜索成员、事件或任务 ID', 'Search member, event, or task ID')}
                value={logQuery}
                onChange={(event) => setLogQuery(event.target.value)}
              />
              <label>
                <input type="checkbox" checked={onlyAbnormal} onChange={(event) => setOnlyAbnormal(event.target.checked)} />
                {tr('仅看异常', 'Issues only')}
              </label>
            </div>
            {events.length === 0 ? (
              <p className="invite-empty">
                {!run ? tr('打开会话后即可查看日志。', 'Open a session to view its log.')
                  : run.events?.length ? tr('没有匹配的事件。', 'No matching events.')
                  : tr('当前会话暂无事件。', 'No events in this session yet.')}
              </p>
            ) : (
              <ol className="diag-log-list">
                {events.slice().reverse().map((event) => {
                  const error = abnormalEvents.has(event.type) && event.messageId
                    ? errorDetails.get(event.messageId)
                    : undefined;
                  return (
                    <li
                      key={event.id}
                      className={abnormalEvents.has(event.type) ? 'is-abnormal' : steeringEvents.has(event.type) ? 'is-steering' : undefined}
                    >
                      <time dateTime={event.timestamp}>{new Date(event.timestamp).toLocaleTimeString()}</time>
                      <div>
                        <div>{event.message}</div>
                        <div className="diag-log-meta">
                          {event.turnId && <code title={event.turnId}>{tr('轮次', 'Turn')} {event.turnId}</code>}
                          {(event.taskId || event.messageId) && <code>{event.taskId || event.messageId}</code>}
                          {event.nodeId && <code>{event.nodeId}</code>}
                          {event.durationMs !== undefined && <span>{(event.durationMs / 1000).toFixed(1)} s</span>}
                        </div>
                        {error && (
                          <details>
                            <summary>{tr('错误详情', 'Error details')}</summary>
                            <pre>{error}</pre>
                          </details>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
          {/* Section 1: Real-time Agent Standby Diagnostics */}
          <div className="diag-section">
            <div className="diag-section-head">
              <span className="diag-section-title">
                <Activity size={13} />
                {tr(`外部接入成员实时待命诊断（${agents.length}）`, `Connected Agent Diagnostics (${agents.length})`)}
              </span>
              <button
                type="button"
                className="tl-btn"
                onClick={() => {
                  onClose();
                  onOpenProviders();
                }}
              >
                <Settings2 size={11} />
                {tr('检查模型池', 'Model Pool')}
              </button>
            </div>

            {agents.length === 0 ? (
              <div className="invite-empty">
                {tr(
                  '当前没有外部接入的 Agent 成员；本地订阅 CLI / API 模型会自动由后台直接拉起，无需心跳待命。',
                  'No external agents connected yet. Local CLI and API models run automatically without standby.',
                )}
              </div>
            ) : (
              <div className="diag-agent-list">
                {agents.map((a) => {
                if (/^(doubao|deepseek)-web-/.test(a.id)) return (
                  <div className="diag-agent-row" key={a.id}>
                    <div className="diag-agent-info"><strong>{a.name}</strong>
                      <div className="diag-agent-sub">{a.online
                        ? tr('浏览器扩展已连接。若等待过久，请打开网页检查登录或真人验证。','Extension connected. Check the page for sign-in or verification.')
                        : tr('网页未连接。右键成员打开网页版。','Right-click the member to reopen web chat.')}</div>
                    </div>
                  </div>
                );
                  const isCli = a.trigger?.type === 'cli';
                  const isListening = Boolean(a.listening);
                  const needsStandby = a.online && !isCli && !isListening;

                  return (
                    <div key={a.id} className={`diag-agent-row ${needsStandby ? 'is-warn' : ''}`}>
                      <MemberAvatar
                        name={a.name}
                        avatar={a.avatar}
                        color={a.accentColor}
                        size={26}
                        radius={4}
                        status={a.busy ? 'busy' : a.online ? 'on' : 'off'}
                      />
                      <div className="diag-agent-info">
                        <div className="diag-agent-top">
                          <strong>{a.name}</strong>
                          {!a.online ? (
                            <span className="diag-pill is-off">{tr('已离线', 'Offline')}</span>
                          ) : isCli ? (
                            <span className="diag-pill is-ok">
                              <CheckCircle2 size={10} />
                              {tr('自动 CLI', 'Auto CLI')} ({a.trigger?.type === 'cli' ? a.trigger.command : ''})
                            </span>
                          ) : isListening ? (
                            <span className="diag-pill is-live">
                              <Zap size={10} />
                              {tr('保活心跳监听中（0 token）', 'Live Standby (0 tokens)')}
                            </span>
                          ) : (
                            <span className="diag-pill is-warn">
                              <AlertTriangle size={10} />
                              {tr('未开启保活待命（发消息需手动唤醒）', 'Not on standby (manual wake needed)')}
                            </span>
                          )}
                        </div>
                        <div className="diag-agent-sub">
                          {needsStandby
                            ? tr('解决：点右侧「复制保活指令」发给对方客户端，亮起 ⚡ 监听待命后即可自动秒回。', 'Fix: click "Copy Standby" on the right and send to the client to restore auto-reply.')
                            : isListening
                              ? tr('状态健康：聊天室每 15 秒推送保活心跳，发消息时毫秒级自动唤醒，重启可自动重连。', 'Healthy: 15s keepalive heartbeat active, instant wake, auto-reconnect on restart.')
                              : isCli
                                ? tr('状态健康：已绑定本机 CLI，@ 它时后台直接自动执行。', 'Healthy: bound to local CLI and runs automatically when @mentioned.')
                                : tr('成员当前处于离线状态，点击左侧栏头像可恢复在线。', 'Member is offline. Click its sidebar row to bring it online.')}
                        </div>
                        {!isListening && a.lastStandbyEnd && (
                          <div className="diag-agent-sub">
                            {new Date(a.lastStandbyEnd.at).toLocaleTimeString()} · {tr(...standbyEndLabels[a.lastStandbyEnd.reason])}
                          </div>
                        )}
                      </div>

                      <div className="diag-agent-ops">
                        {isListening ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onStopStandby(a.id, a.name)}
                          >
                            <Square size={11} />
                            {tr('停等', 'Stop')}
                          </button>
                        ) : a.online && !isCli ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-ink btn-sm"
                              onClick={() => void copyStandby(a)}
                            >
                              <Copy size={11} />
                              {copiedId === a.id ? tr('已复制', 'Copied') : tr('复制保活指令', 'Copy Standby')}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="适合 AWS Quick 等只能通过授权文件夹读写的桌面客户端（读写 tasks/*.json → replies/*.json）"
                              onClick={async () => {
                                await navigator.clipboard.writeText(buildFileBridgePrompt(a.id, a.name));
                                setCopiedId(`fb_${a.id}`);
                                onToast(`已复制「${a.name}」的文件夹桥接指令（目录 C:\\Users\\Administrator\\chatroom-bridge\\${a.id}）`);
                                setTimeout(() => setCopiedId(''), 1800);
                              }}
                            >
                              <Copy size={11} />
                              {copiedId === `fb_${a.id}` ? '已复制桥接' : '文件夹桥接'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="尝试自动检测并绑定本机官方 CLI（绑定后永久免待命）"
                              disabled={detectingId === a.id}
                              onClick={async () => {
                                setDetectingId(a.id);
                                try {
                                  await onDetectCli(a.id);
                                } finally {
                                  setDetectingId('');
                                }
                              }}
                            >
                              <RefreshCw size={11} className={detectingId === a.id ? 'spin' : ''} />
                              检 CLI
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Clear Playbooks for Recurring Issues */}
          <div className="diag-section">
            <div className="diag-section-title" style={{ marginBottom: 8 }}>
              <Terminal size={13} />
              高频问题自助解决手册
            </div>

            <div className="diag-faq-list">
              <div className="diag-faq-card">
                <div className="diag-faq-q">01 · 为什么刚才还能自动回，突然又提示「按需唤醒」了？</div>
                <div className="diag-faq-a">
                  <strong>常见原因：</strong>① 上次点击了「仅单次唤醒」（只回 1 条就退出，不会续挂 `chatroom wait`）；② 外部客户端（如 WorkBuddy）单轮对话达到总步数/总时长上限自动结束了；③ 电脑休眠或旧版进程在重启时中断。<br />
                  在上方复制该成员的保活指令。<code>chatroom wait --continuous</code> 会自动续接空等和掉线。收到任务后，成员回复完再继续挂起保活。
                </div>
              </div>

              <div className="diag-faq-card">
                <div className="diag-faq-q">02 · 一直挂着心跳待命会白耗模型额度吗？</div>
                <div className="diag-faq-a">
                  <strong>不会。</strong>等待期间只有本机 `chatroom wait` 进程和聊天室 `127.0.0.1:4310` 之间发本地心跳，<strong>不调用任何大模型接口（0 Token）</strong>。只有你在聊天室里真正 `@` 它时，模型才消耗一次正常推理额度。不用时点左侧栏<strong>「停等」</strong>即可远程让它退出。
                </div>
              </div>

              <div className="diag-faq-card">
                <div className="diag-faq-q">03 · 出现「服务重启前未完成」或模型报错 / 超时怎么办？</div>
                <div className="diag-faq-a">
                  <strong>解决方法：</strong>每条报错消息下方都会自动显示对应原因与修复按钮；若涉及订阅 CLI 登录过期或 API Key 错误，点左下角<strong>「模型池（订阅 / API）」</strong>执行「测试连接」即可快速定位。
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
