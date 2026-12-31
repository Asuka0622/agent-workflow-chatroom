import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Monitor,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderOpen,
  FolderSync,
  Link2,
  Loader2,
  MessageSquare,
  Pencil,
  Plug,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {PersonalBot} from './PersonalBot';
import { DesktopClients,type Inventory } from './DesktopClients';
import {agentSource,providerSource,memberLabel} from '../../shared/memberSource';
import { directOnlyId } from '../chatTargets';
import type { AgentTrigger, ConnectedAgent, ModelPickerSource, ProviderConfig } from '../../shared/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { standbyCommand } from '../../shared/standby';
import { DoubaoPanel } from './DoubaoPanel';
import { Globe } from 'lucide-react';
import { MemberAvatar } from './MemberAvatar';
import { ConnectionGuide } from './ConnectionHelp';
import { mcpHttpSetup } from '../connectionReadiness';

interface InviteAgentModalProps {
  inventory?: Inventory;
  discovering: boolean;
  sources: ModelPickerSource[];
  providers: ProviderConfig[];
  webStates: Record<string,{dot:string;label:string}>;
  onPick: (source:ModelPickerSource)=>void;
  onCloud?:()=>void;
  onMention: (id:string,name:string)=>void;
  roomId: string;
  agents: ConnectedAgent[];
  onClose: () => void;
  onOpenProviders?: () => void;
  onJoined: (agent: ConnectedAgent) => void;
  onRenameAgent: (
    id: string,
    payload: {
      modelName?: string;
      relayName?: string;
      online?: boolean;
      trigger?: AgentTrigger;
    },
  ) => Promise<void>;
  onDeleteAgent: (id: string) => Promise<void>;
}

type ScenarioKey = 'bot' | 'clients' | 'quick' | 'deepseek' | 'doubao' | 'chat' | 'bridge' | 'mcp';

export const InviteAgentModal: React.FC<InviteAgentModalProps> = ({
  roomId,
  agents, inventory, discovering, sources, providers, webStates, onPick, onMention,onCloud,
  onClose,
  onOpenProviders,
  onJoined,
  onRenameAgent,
  onDeleteAgent,
}) => {
  const { tr,isEn } = useI18n();
  const [initialClient,setInitialClient]=useState('');
  const [scenario, setScenario] = useState<ScenarioKey>('quick');
  const [joinMode, setJoinMode] = useState<'standby' | 'register'>('standby');
  const [mcpMode, setMcpMode] = useState<'http' | 'stdio'>('http');
  const [copiedKey, setCopiedKey] = useState('');

  // Quick File-Bridge state
  const [bridgeName, setBridgeName] = useState('');
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState('');
  const [bridgeResult, setBridgeResult] = useState<{
    agent: ConnectedAgent;
    bridgeDir: string;
    tasksDir: string;
    repliesDir: string;
    watchPyPath: string;
  } | null>(null);

  // Connected members drawer (collapsed by default for clean first-time flow)
  const [showManage, setShowManage] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editModel, setEditModel] = useState('');
  const [editRelay, setEditRelay] = useState('');
  const [editTriggerType, setEditTriggerType] = useState<'manual' | 'cli' | 'webhook'>('manual');
  const [editCmd, setEditCmd] = useState('');
  const [editArgs, setEditArgs] = useState('');
  const [editWebhook, setEditWebhook] = useState('');
  const [detectingId, setDetectingId] = useState('');
  const [detectHint, setDetectHint] = useState<
    Record<
      string,
      {
        found: boolean;
        message: string;
        installCmd?: string;
        loginCmd?: string;
        note?: string;
      }
    >
  >({});

  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  // An HTTP MCP token is for the user's trusted client only, not for display.
  const [mcpAccess, setMcpAccess] = useState<{ token: string } | 'failed' | null>(null);
  const [mcpRetry, setMcpRetry] = useState(0);
  React.useEffect(() => {
    setMcpAccess(null);
    if (scenario !== 'mcp' || mcpMode !== 'http') return;
    const aborter = new AbortController();
    fetch('/api/mcp/token', { signal: aborter.signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { required?: boolean; token?: unknown } | null) => {
        if (aborter.signal.aborted) return;
        if (j?.required === false) setMcpAccess({ token: '' });
        else if (j?.required === true && typeof j.token === 'string' && j.token) setMcpAccess({ token: j.token });
        else setMcpAccess('failed');
      })
      .catch(() => { if (!aborter.signal.aborted) setMcpAccess('failed'); });
    return () => aborter.abort();
  }, [scenario, mcpMode, mcpRetry]);

  const chatPrompt = useMemo(() => {
    const address = `--url ${JSON.stringify(origin)}`;
    const room = roomId ? ` --room ${JSON.stringify(roomId)}` : '';
    const model = tr('你的具体模型名', 'your exact model name');
    const join = `chatroom join --model "<${model}>" ${address}${room} --json`;
    if (joinMode === 'standby') {
      const wait = standbyCommand(origin, '<agentId>');
      if (isEn) return [
        'Join the local chatroom and start continuous standby.',
        '1. Run ' + join + ' and keep the returned agent ID.',
        '2. Replace <agentId> with that ID, then run this in the foreground: ' + wait,
        '3. When you receive "handle_task", answer once and submit with chatroom reply --agent "<agentId>" --task "<taskId>" ' + address + ' --stdin',
        'Return to step 2 after replying. End standby only on "stop".',
      ].join('\n');
      return `请加入本地聊天室并开启持续待命。
1. 运行 \`${join}\`，记住返回的 agentId。
2. 把下列命令中的 <agentId> 换成刚返回的 ID，再**在当前工具调用里前台阻塞运行** \`${wait}\`（严禁放到后台异步执行，也不要先给我发总结结束本轮，否则新任务到来时后台进程领单即退出，你会漏接任务且心跳断开）。空等会自动续接。
3. 接到 \`action: "handle_task"\` 后执行任务，并用 \`chatroom reply --agent "<agentId>" --task "<taskId>" ${address} --stdin\` 回传，回传完成后立刻再次前台阻塞运行第 2 步，直到收到 \`action: "stop"\` 再结束待命。`;
    }
    if (isEn) return 'Register once in the local chatroom. Run ' + join + ' and tell me your model name and how it was registered.';
    return `请一次性加入本地聊天室。运行 \`${join}\`，告诉我你的模型名和最终绑定方式即可。`;
  }, [origin, roomId, joinMode, isEn, tr]);

  const bridgePrompt = useMemo(() => {
    if (!bridgeResult) return '';
    return `python "${bridgeResult.watchPyPath}"`;
  }, [bridgeResult]);

  const mcpToken = mcpAccess && mcpAccess !== 'failed' ? mcpAccess.token : '';
  const mcpCopyReady = mcpAccess !== null && mcpAccess !== 'failed';
  const { clipboard: mcpHttpUrl, preview: mcpDisplayedUrl } = mcpHttpSetup(origin, mcpToken);
  const mcpHttpConfig = (url: string) =>
    JSON.stringify({ mcpServers: { 'multi-agent-chatroom': { url } } }, null, 2);
  const mcpStdioConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            'multi-agent-chatroom': {
              command: 'chatroom',
              args: ['mcp', '--url', origin],
            },
          },
        },
        null,
        2,
      ),
    [origin],
  );

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 2000);
    } catch {
      setCopiedKey('failed');
    }
  };

  const handleQuickBridge = async () => {
    const cleanName = bridgeName.trim();
    if (!cleanName) return;
    setBridgeBusy(true);
    setBridgeError('');
    try {
      const res = await api.createQuickBridgeAgent({
        model: cleanName,
        roomId: roomId || undefined,
      });
      setBridgeResult({
        agent: res.agent,
        bridgeDir: res.bridgeDir,
        tasksDir: res.tasksDir,
        repliesDir: res.repliesDir,
        watchPyPath: res.watchPyPath,
      });
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : '创建文件桥接失败');
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleDetectCli = async (agentId: string) => {
    setDetectingId(agentId);
    try {
      const res = await api.detectAgentCli(agentId);
      setDetectHint((prev) => ({
        ...prev,
        [agentId]: {
          found: res.found,
          message: res.message,
          installCmd: res.suggestion?.installCmd,
          loginCmd: res.suggestion?.loginCmd,
          note: res.suggestion?.note,
        },
      }));
    } catch (err) {
      setDetectHint((prev) => ({
        ...prev,
        [agentId]: {
          found: false,
          message: err instanceof Error ? err.message : '检测失败',
        },
      }));
    } finally {
      setDetectingId('');
    }
  };

  const startEdit = (a: ConnectedAgent) => {
    setEditingId(a.id);
    setEditModel(
      a.modelName || a.name.replace(/\s*[（(][^）)]+[）)]\s*$/, '').trim(),
    );
    setEditRelay(a.relayName || '');
    const t = a.trigger || { type: 'manual' };
    setEditTriggerType(t.type);
    setEditCmd(t.type === 'cli' ? t.command : '');
    setEditArgs(t.type === 'cli' ? (t.args || []).join(' ') : '');
    setEditWebhook(t.type === 'webhook' ? t.url : '');
  };

  const saveEdit = async (id: string) => {
    let trigger: AgentTrigger = { type: 'manual' };
    if (editTriggerType === 'cli' && editCmd.trim()) {
      trigger = {
        type: 'cli',
        command: editCmd.trim(),
        args: editArgs.split(/\s+/).filter(Boolean),
        inputMode: 'stdin',
      };
    } else if (editTriggerType === 'webhook' && editWebhook.trim()) {
      trigger = {
        type: 'webhook',
        url: editWebhook.trim(),
      };
    }
    await onRenameAgent(id, {
      modelName: editModel,
      relayName: editRelay,
      trigger,
    });
    setEditingId(null);
  };

  const triggerBadge = (a: ConnectedAgent) => {
    if (a.trigger?.type === 'cli') return tr('已绑定 CLI', 'CLI bound');
    if (a.trigger?.type === 'webhook') return tr('已配置 Webhook', 'Webhook configured');
    if (a.lastBridgeAt) return tr('文件桥接', 'File bridge');
    return a.listening ? tr('正在监听待命', 'Listening on standby') : tr('仅登记，需手动唤醒', 'Registered; manual wake required');
  };

  const desktop = agents.find(a => a.id === directOnlyId);
  const [botName,setBotName]=useState("");
  const menu = React.useRef<HTMLDivElement>(null);
  const anchor = React.useRef(typeof document === 'undefined' ? null : document.activeElement);
  React.useLayoutEffect(() => {
    if (scenario !== 'quick' || !menu.current) return;
    const el = menu.current;
    const rect = anchor.current?.getBoundingClientRect();
    const place = () => {
      el.style.left = Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, (rect?.right ?? 220) + 8)) + 'px';
      el.style.top = Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, rect?.top ?? 80)) + 'px';
    };
    place();
    el.focus({preventScroll:true});
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    observer?.observe(el);
    window.addEventListener('resize', place);
    return () => { observer?.disconnect(); window.removeEventListener('resize', place); };
  }, [scenario]);
  if (scenario === 'quick') return (
    <div className="invite-dismiss" onClick={onClose}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <div ref={menu} className="invite-quick" role="dialog" tabIndex={-1}
        aria-label={tr('添加成员','Add member')} onClick={e => e.stopPropagation()}>
        <div className="invite-section">{tr('添加成员','Add member')}</div>
        {onCloud&&<button onClick={onCloud}><Globe size={16}/>{tr('云端助理','Cloud assistant')}<small>Muse · Dot</small><ChevronRight size={13}/></button>}
        <button onClick={()=>{setBotName('');setScenario('bot')}}><MessageSquare size={16}/>{tr('个人助理 / Bot','Personal assistant / Bot')}<small>{tr('查找或添加','Find or add')}</small><ChevronRight size={13}/></button>
        <button onClick={()=>{setInitialClient('豆包');setScenario('clients')}}>
          <Monitor size={16}/>{tr('豆包桌面版','Doubao Desktop')}
          <small>{tr('工作模式 · 选模型','Work · Models')}</small><ChevronRight size={13}/>
        </button>
        {inventory?.apps.some(app=>app.name==='WorkBuddy')&&<button onClick={()=>{setInitialClient('WorkBuddy');setScenario('clients')}}>
          <Monitor size={16}/>{tr('WorkBuddy 桌面版','WorkBuddy Desktop')}<small>{tr('已发现','Discovered')}</small><ChevronRight size={13}/>
        </button>}
        <button onClick={()=>{setInitialClient('');setScenario('clients')}}><Monitor size={16}/>{tr('桌面客户端','Desktop apps')}<small>{tr('添加 / 选模型','Add / models')}</small><ChevronRight size={13}/></button>
        {inventory?.apps.filter(a=>['Kimi','千问','Grok','Muse','Dot','Gerkbot','小豆'].includes(a.name)).map(a=>
          <button key={a.name} onClick={()=>{setInitialClient(a.name);setScenario('clients')}}><Monitor size={16}/>{a.name}<small>{a.name==='Kimi'?tr('检测收发','Check app'):tr('选择接入方式','Connect')}</small><ChevronRight size={13}/></button>)}

        {(['doubao','deepseek'] as const).map(site => {
          const agent = agents.find(a => !a.relayParent && a.roomId === roomId && a.id.startsWith(site + '-web-') && a.online);
          const state = agent && webStates[agent.id];
          const ready = agent && state?.dot==='idle';
          const name = site === 'doubao' ? tr('豆包网页版','Doubao Web') : tr('DeepSeek 网页版','DeepSeek Web');
          return <div key={site} className="invite-site">
            <button onClick={() => ready ? onMention(agent.id,agent.name) : setScenario(site)}>
              <Globe size={16}/>{name}
              <small>{ready ? tr('连接可用 · @','Connected · @') : state?.label || tr('连接','Connect')}</small>
              {!ready && <ChevronRight size={13}/>}
            </button>
            {ready && <button className="invite-settings" aria-label={name+tr('连接设置',' settings')} title={tr('连接设置','Connection settings')} onClick={()=>setScenario(site)}><ChevronRight size={15}/></button>}
          </div>;
        })}
        {discovering && !sources.length && <div role="status" className="invite-section">{tr('正在查找本机模型…','Looking for local models…')}</div>}
        {sources.length > 0 && <div className="invite-section">{tr('可选连接（未验证发送）', 'Sources (send unverified)')}</div>}
        {sources.map(source=><button key={source.id} onClick={()=>onPick(source)}>
          {source.id.startsWith('api:') ? <Plug size={16}/> : <Terminal size={16}/>}
          <span title={source.label}>{source.label}</span>
          <small>{tr('选模型','Models')}</small><ChevronRight size={13}/>
        </button>)}
        {providers.length>0 && <div className="invite-section">{tr('已加入 · 可点名','Joined · Can mention')}</div>}
        {providers.map(p=><button key={p.id} onClick={()=>onMention(p.id,p.shortName)}>
          {p.connectionType && p.connectionType!=='cli' ? <Plug size={16}/> : <Terminal size={16}/>}
          <span title={memberLabel(p.shortName,providerSource(p),isEn)}>{memberLabel(p.shortName,providerSource(p),isEn)}</span><small>{tr('@ 点名','Mention')}</small>
        </button>)}
        {providers.length > 0 && <div className="invite-section">
          {tr('验证发送：先单独 @ 一条纯文本。', 'To verify: mention one member with text only.')}
        </div>}
        <div className="invite-divider"/>
        {onOpenProviders && <button onClick={onOpenProviders}><Plug size={16}/>{tr('模型池','Model pool')}<small>API / CLI</small><ChevronRight size={13}/></button>}
        <button onClick={() => setScenario('chat')}><Terminal size={16}/>{tr('手动接入','Manual setup')}<small>IDE / MCP</small><ChevronRight size={13}/></button>
      </div>
    </div>
  );
  const web = scenario === 'doubao' || scenario === 'deepseek';

  const onlineCount = agents.filter((a) => a.online).length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="invite-title"
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented) {
            e.stopPropagation();
            onClose();
          }
        }} style={{ maxWidth: 670 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="btn btn-sm" aria-label={tr('返回添加成员','Back to add member')} onClick={()=>setScenario('quick')}><ArrowLeft size={15}/></button>
            <h2 id="invite-title">{scenario==='clients'&&initialClient==='豆包'?tr('豆包桌面版 · 选择模型','Doubao Desktop · Models'):scenario==='bot'?tr('个人助理 / Bot','Personal assistant / Bot'):scenario==='clients'?tr('桌面客户端','Desktop apps'):web ? tr('连接网页版','Connect web chat') : tr('手动接入','Manual setup')}</h2>
          </div>
          <button autoFocus className="btn btn-sm" onClick={onClose} aria-label={tr('关闭', 'Close')}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          {copiedKey === "failed" && <p role="alert">{tr("复制失败，请检查浏览器剪贴板权限。","Copy failed. Check the browser's clipboard permission.")}</p>}
          <ConnectionGuide route={web ? 'web' : scenario === 'clients' || scenario === 'bot' ? 'desktop' : 'manual'} />
          {scenario==='bot'?<PersonalBot initialName={botName} room={roomId} inventory={inventory} onJoined={onJoined} openClient={name=>{setInitialClient(name);setScenario('clients')}} openBridge={()=>setScenario('mcp')} openPool={onOpenProviders}/>:scenario==='clients'?<DesktopClients onBot={name=>{setBotName(name);setScenario('bot')}} initialClient={initialClient} inventory={inventory} desktop={desktop} room={roomId} onJoined={onJoined} onBack={()=>setScenario('chat')}/>:web ? <DoubaoPanel key={scenario+roomId} room={roomId} site={scenario} /> : <>
          <div className="invite-scenario-grid" role="group" aria-label={tr('选择接入场景', 'Select connection mode')}>
            <button
              type="button"
              aria-pressed={scenario === 'chat'}
              className={`invite-scenario-card ${scenario === 'chat' ? 'active' : ''}`}
              onClick={() => setScenario('chat')}
            >
              <div className="isc-head">
                <MessageSquare size={14} />
                <strong>{tr('对话 / IDE 客户端', 'Chat / IDE Agent')}</strong>
              </div>
              <span>WorkBuddy · Cursor · Antigravity · Cline</span>
            </button>

            <button
              type="button"
              aria-pressed={scenario === 'bridge'}
              className={`invite-scenario-card ${scenario === 'bridge' ? 'active' : ''}`}
              onClick={() => setScenario('bridge')}
            >
              <div className="isc-head">
                <FolderSync size={14} />
                <strong>{tr('受限桌面端（文件桥接）', 'Sandboxed App (File Bridge)')}</strong>
              </div>
              <span>{tr('AWS Quick 等无命令行但可读写目录', 'Apps without shell that can read/write a folder')}</span>
            </button>

            <button
              type="button"
              aria-pressed={scenario === 'mcp'}
              className={`invite-scenario-card ${scenario === 'mcp' ? 'active' : ''}`}
              onClick={() => setScenario('mcp')}
            >
              <div className="isc-head">
                <Plug size={14} />
                <strong>{tr('MCP 客户端', 'MCP Client')}</strong>
              </div>
              <span>Claude Desktop · Cherry Studio · Cursor</span>
            </button>
          </div>
          {/* Step 2: Action Box for Chosen Scenario */}
          {scenario === 'chat' && (
            <div className="invite-step-box">
              <div className="invite-step-head">
                <strong style={{ fontSize: 12.5 }}>
                  {tr('支持终端命令的客户端', 'Clients with shell access')}
                </strong>
                <div className="invite-mode-pills">
                  <button
                    type="button"
                    className={`member-quota-tab ${joinMode === 'standby' ? 'active' : ''}`}
                    aria-pressed={joinMode === 'standby'} onClick={() => setJoinMode('standby')}
                  >
                    {tr('加入并待命', 'Join & wait')}
                  </button>
                  <button
                    type="button"
                    className={`member-quota-tab ${joinMode === 'register' ? 'active' : ''}`}
                    aria-pressed={joinMode === 'register'} onClick={() => setJoinMode('register')}
                  >
                    {tr('仅登记入群', 'Register Only')}
                  </button>
                </div>
              </div>

              <details className="invite-instructions">
                <summary>{tr('查看接入指令','View instructions')}</summary>
                <pre className="invite-prompt-box" tabIndex={0}>{chatPrompt}</pre>
              </details>

              <div className="invite-primary-action-row">
                <span className="invite-micro-hint">
                  {tr('粘贴到信任的客户端。待命只使用本地心跳，处理任务可能消耗额度。','Paste into a trusted client. Standby uses local heartbeats; answering a task may use quota.')}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleCopyText(joinMode, chatPrompt)}
                >
                  {copiedKey === joinMode ? <Check size={14} /> : <Copy size={14} />}
                  {copiedKey === joinMode
                    ? tr('已复制，去粘贴发送', 'Copied — Paste & Send')
                    : tr('复制指令', 'Copy instructions')}
                </button>
              </div>
            </div>
          )}

          {scenario === 'bridge' && (
            <div className="invite-step-box">
              <div className="invite-step-head">
                <strong style={{ fontSize: 12.5 }}>
                  {tr(
                    '为 AWS Quick 等逐轮对话客户端提供单轮回执',
                    'Designed for turn-based desktop apps (one-shot prompt + file reply, zero polling)',
                  )}
                </strong>
              </div>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  value={bridgeName}
                  onChange={(e) => setBridgeName(e.target.value)}
                  aria-label={tr('桥接模型名', 'Bridge model name')}
                  placeholder={tr('优先填写具体模型名，如 DeepSeek V4', 'Enter the model name, e.g. DeepSeek V4')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !bridgeBusy) {
                      void handleQuickBridge();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                  disabled={bridgeBusy || !bridgeName.trim()}
                  onClick={() => void handleQuickBridge()}
                >
                  {bridgeBusy ? <Loader2 size={14} className="spin" /> : <FolderSync size={14} />}
                  {bridgeBusy ? tr('登记中…', 'Registering…') : tr('一键登记该成员', 'Register Member')}
                </button>
              </div>

              {bridgeError && (
                <div className="wb-test-output fail" style={{ marginBottom: 8 }}>
                  {bridgeError}
                </div>
              )}

              {bridgeResult ? (
                <>
                  <div
                    className="wb-test-output ok"
                    style={{
                      marginBottom: 8,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span>
                      已登记成员 <strong>{bridgeResult.agent.name}</strong> 并准备好本地回执目录
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void api.openInExplorer(bridgeResult.bridgeDir)}
                    >
                      <FolderOpen size={12} />
                      打开回执目录
                    </button>
                  </div>

                  <div className="invite-micro-hint" style={{ color: 'var(--text-secondary)', lineHeight: 1.65 }}>
                    <strong>接下来直接去群里 @{bridgeResult.agent.name} 提问即可（无需提前发任何监听指令）：</strong>
                    <div>1. 提问后，消息下方会出现「<strong>复制本轮问题发给对方</strong>」，点一下直接粘贴到 {bridgeResult.agent.name} 对话框；</div>
                    <div>2. 指令里直接附带你的问题与保存路径，<strong>不含轮询/待命字眼</strong>，对方回答并顺手保存文件后 1 秒自动上屏；</div>
                    <div>3. 若对方未开写文件权限，点旁边的「<strong>手动粘贴回复</strong>」也能 1 秒提交到群聊。</div>
                  </div>

                  <details style={{ marginTop: 8, fontSize: 11.5, color: 'var(--text-muted)' }}>
                    <summary style={{ cursor: 'pointer' }}>进阶：若客户端允许跑本机 Python 脚本</summary>
                    <div style={{ marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
                      <code style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {bridgePrompt}
                      </code>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleCopyText('bridge', bridgePrompt)}
                      >
                        {copiedKey === 'bridge' ? <Check size={12} /> : <Copy size={12} />}
                        {copiedKey === 'bridge' ? '已复制' : '复制命令'}
                      </button>
                    </div>
                  </details>
                </>
              ) : (
                <div className="invite-micro-hint">
                  {tr('登记后会建好回执目录。先单独点名发一条纯文本，复制该轮问题到外部客户端，再写回或手动粘贴回复。', 'Registration creates a reply folder. Mention the member with one text message, copy the prompt into the external client, then write or paste its reply.')}
                </div>
              )}
            </div>
          )}

          {scenario === 'mcp' && (
            <div className="invite-step-box">
              <div className="invite-step-head">
                <strong style={{ fontSize: 12.5 }}>
                  {tr('内置标准 MCP Server，任选一种粘贴到客户端', 'Built-in MCP Server — paste either config into your client')}
                </strong>
                <div className="invite-mode-pills">
                  <button
                    type="button"
                    className={`member-quota-tab ${mcpMode === 'http' ? 'active' : ''}`}
                    onClick={() => setMcpMode('http')}
                  >
                    {tr('Streamable HTTP（推荐）', 'Streamable HTTP (Recommended)')}
                  </button>
                  <button
                    type="button"
                    className={`member-quota-tab ${mcpMode === 'stdio' ? 'active' : ''}`}
                    onClick={() => setMcpMode('stdio')}
                  >
                    Stdio (Claude Desktop)
                  </button>
                </div>
              </div>

              {mcpMode === 'http' ? (
                <>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      marginBottom: 8,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>
                      {tr('端点地址：', 'Endpoint: ')}<code>{mcpDisplayedUrl}</code>
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={!mcpCopyReady}
                      onClick={() => void handleCopyText('mcp_url', mcpHttpUrl)}
                    >
                      {copiedKey === 'mcp_url' ? <Check size={12} /> : <Copy size={12} />}
                      {copiedKey === 'mcp_url' ? tr('已复制地址', 'Copied') : mcpToken ? tr('复制含令牌地址', 'Copy URL with token') : tr('复制地址', 'Copy URL')}
                    </button>
                  </div>
                  <pre className="invite-prompt-box" style={{ maxHeight: 132 }}>
                    {mcpHttpConfig(mcpDisplayedUrl)}
                  </pre>
                  {!mcpCopyReady && <div className="invite-primary-action-row">
                    <span role="status" className="invite-micro-hint">{mcpAccess === 'failed'
                      ? tr('无法获取 MCP 连接凭证，检查本地服务后重试。', 'Could not get MCP credentials. Check the local service and retry.')
                      : tr('正在获取 MCP 连接凭证…', 'Getting MCP credentials…')}</span>
                    {mcpAccess === 'failed' && <button type="button" className="btn btn-sm" onClick={() => setMcpRetry(n => n + 1)}>
                      {tr('重试', 'Retry')}
                    </button>}
                  </div>}
                  <div className="invite-primary-action-row">
                    <span className="invite-micro-hint">
                      {tr(
                        '仅粘贴到你信任的 MCP 客户端。含令牌的地址或配置不要发到群聊或求助日志。',
                        'Paste only into a trusted MCP client. Do not share URLs or settings containing the token in chat or support logs.',
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!mcpCopyReady}
                      onClick={() => void handleCopyText('mcp_http', mcpHttpConfig(mcpHttpUrl))}
                    >
                      {copiedKey === 'mcp_http' ? <Check size={14} /> : <Copy size={14} />}
                      {copiedKey === 'mcp_http' ? tr('已复制 JSON', 'Copied JSON') : mcpToken ? tr('复制含令牌的配置', 'Copy config with token') : tr('复制 JSON 配置', 'Copy JSON config')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <pre className="invite-prompt-box" style={{ maxHeight: 132 }}>
                    {mcpStdioConfig}
                  </pre>
                  <div className="invite-primary-action-row">
                    <span className="invite-micro-hint">
                      {tr('适用于 Claude Desktop / Claude Code 等经典 Stdio MCP 宿主。', 'For classic Stdio MCP hosts like Claude Desktop / Claude Code.')}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => void handleCopyText('mcp_stdio', mcpStdioConfig)}
                    >
                      {copiedKey === 'mcp_stdio' ? <Check size={14} /> : <Copy size={14} />}
                      {copiedKey === 'mcp_stdio' ? tr('已复制 JSON', 'Copied JSON') : tr('一键复制 JSON 配置', 'Copy JSON Config')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Collapsible Connected Members Management */}
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              className="invite-manage-toggle"
              onClick={() => setShowManage((v) => !v)}
              aria-expanded={showManage}
            >
              {showManage ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <Link2 size={13} />
              <span>
                {tr(
                  `已接入成员管理（${onlineCount}/${agents.length} 已启用）`,
                  `Connected Members (${onlineCount}/${agents.length} enabled)`,
                )}
              </span>
            </button>

            {showManage && (
              <div style={{ marginTop: 8 }}>
                {agents.length === 0 ? (
                  <div className="invite-empty">
                    {tr('还没有登记外部成员。完成上方的接入步骤后再测试发送。', 'No external members registered. Follow the setup steps above, then test sending.')}
                  </div>
                ) : (
                  <div className="connected-list">
                    {agents.map((a) => (
                      <div
                        key={a.id}
                        className="connected-row"
                        style={{ flexDirection: 'column', alignItems: 'stretch' }}
                      >
                        {editingId === a.id ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div className="grid-2">
                              <input
                                className="input"
                                placeholder="模型名"
                                value={editModel}
                                onChange={(e) => setEditModel(e.target.value)}
                              />
                              <input
                                className="input"
                                placeholder="中转名（可选）"
                                value={editRelay}
                                onChange={(e) => setEditRelay(e.target.value)}
                              />
                            </div>

                            <select
                              className="select"
                              value={editTriggerType}
                              onChange={(e) =>
                                setEditTriggerType(
                                  e.target.value as 'manual' | 'cli' | 'webhook',
                                )
                              }
                            >
                              <option value="cli">⚡ 自动按需拉起本机 CLI（免手动唤醒）</option>
                              <option value="webhook">⚡ 自动回调本地 Webhook（免手动唤醒）</option>
                              <option value="manual">手动复制唤醒指令 / 静默待命</option>
                            </select>

                            {editTriggerType === 'cli' && (
                              <div className="grid-2">
                                <input
                                  className="input"
                                  placeholder="命令名或路径，如 claude / codex / gemini"
                                  value={editCmd}
                                  onChange={(e) => setEditCmd(e.target.value)}
                                />
                                <input
                                  className="input"
                                  placeholder="参数（空格分隔），如 -p 或 exec -"
                                  value={editArgs}
                                  onChange={(e) => setEditArgs(e.target.value)}
                                />
                              </div>
                            )}

                            {editTriggerType === 'webhook' && (
                              <input
                                className="input"
                                placeholder="http://127.0.0.1:PORT/..."
                                value={editWebhook}
                                onChange={(e) => setEditWebhook(e.target.value)}
                              />
                            )}

                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setEditingId(null)}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => void saveEdit(a.id)}
                              >
                                保存启动配置
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                <MemberAvatar
                                  name={a.name}
                                  avatar={a.avatar}
                                  color={a.accentColor}
                                  size={24}
                                  status={!a.online ? 'off' : a.busy ? 'busy' : 'on'}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 6,
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    <span style={{ fontWeight: 650, fontSize: 13 }}>{memberLabel(a.name,agentSource(a),isEn)}</span>
                                    <span
                                      className={`presence-pill is-${!a.online ? 'offline' : a.busy ? 'working' : 'idle'}`}
                                    >
                                      <span
                                        className={`presence-dot ${!a.online ? 'offline' : a.busy ? 'working' : 'idle'}`}
                                      />
                                      {!a.online ? tr('停用', 'Disabled') : a.busy ? tr('工作中', 'Working') : tr('已启用', 'Enabled')}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                                    {triggerBadge(a)}
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                                {(!a.trigger || a.trigger.type === 'manual') && (
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={detectingId === a.id}
                                    title="自动检测本机是否安装了对应 CLI 并绑定自动拉起"
                                    onClick={() => void handleDetectCli(a.id)}
                                  >
                                    {detectingId === a.id ? (
                                      <Loader2 size={12} className="spin" />
                                    ) : (
                                      <Terminal size={12} />
                                    )}
                                    自动绑定 CLI
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  title={a.online ? '设为离线' : '恢复在线'}
                                  onClick={() => void onRenameAgent(a.id, { online: !a.online })}
                                >
                                  {a.online ? '离线' : '上线'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  title="配置启动方式或微调名称"
                                  onClick={() => startEdit(a)}
                                >
                                  <Pencil size={12} />
                                  配置
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  title="移出列表"
                                  onClick={() => void onDeleteAgent(a.id)}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                            {detectHint[a.id] && (
                              <div
                                className={`wb-test-output ${detectHint[a.id].found ? 'ok' : 'fail'}`}
                                style={{ marginTop: 8 }}
                              >
                                <div>{detectHint[a.id].message}</div>
                                {!detectHint[a.id].found && detectHint[a.id].installCmd && (
                                  <div style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                                    安装：<code>{detectHint[a.id].installCmd}</code>
                                    {detectHint[a.id].loginCmd ? (
                                      <>
                                        {' '}
                                        · 登录：<code>{detectHint[a.id].loginCmd}</code>
                                      </>
                                    ) : null}
                                  </div>
                                )}
                                {detectHint[a.id].note && (
                                  <div style={{ marginTop: 3, color: 'var(--text-muted)' }}>
                                    {detectHint[a.id].note}
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          </>}
        </div>

        {scenario!=='clients' && <div className="modal-footer">
          <button className="btn" onClick={() => setScenario("quick")}>{tr("返回","Back")}</button>
          <button className="btn" onClick={onClose}>
            完成
          </button>
        </div>}
      </div>
    </div>
  );
};
