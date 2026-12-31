import { HttpError } from './httpErrors.js';
import {sendClient} from './desktopClient.js';
import {askBot} from './personalBot.js';
import {isClientMember} from '../shared/relayMember.js';
import { runDoubaoDesktop } from './doubaoDesktop.js';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentTask,
  AgentTrigger,
  ConnectedAgent,
  ProviderConfig,
  ThinkingLevel,
  TokenUsage,
} from '../shared/types.js';
import type { StandbyResult } from '../shared/standby.js';
import { readAgentProgressReport, type AgentProgressReport, type TaskProgressCount } from '../shared/workflowActivity.js';
import { normalizeTokenUsage } from './tokenEstimator.js';
import { declaredCliModel, isCodexSetupName, modelFromCliArgs } from '../shared/providerModels.js';
import { runProviderCli } from './cliRunner.js';
import { loadSavedAgents, saveAgentsList } from './store.js';
import { bridgeMemberName, BridgeOwnershipError, claimMemberBridge, resolveMemberBridge } from './bridgePath.js';

export function inferRelayName(raw?: {
  relay?: string;
  source?: string;
  clientPath?: string;
  baseUrl?: string;
}): string {
  const explicit = (raw?.relay || raw?.source || '').trim();
  const ignoreWorkbench =
    /^(none|null|direct|official|无|直连|官方|官方直连|antigravity|claude\s*code|codex\s*cli|gemini\s*cli|vscode)$/i;
  if (explicit && !ignoreWorkbench.test(explicit)) {
    return explicit.slice(0, 32);
  }

  const probe = `${raw?.clientPath || ''} ${raw?.baseUrl || ''}`.toLowerCase();
  if (!probe.trim()) return '';

  // Only infer genuine third-party relays, never official workbenches
  const patterns: Array<[RegExp, string]> = [
    [/workbuddy/, 'WorkBuddy'],
    [/openrouter/, 'OpenRouter'],
    [/siliconflow/, 'SiliconFlow'],
    [/one-?api|new-?api/, 'OneAPI'],
  ];
  for (const [re, label] of patterns) {
    if (re.test(probe)) return label;
  }
  return '';
}

export function formatDisplayName(modelName: string, relayName?: string): string {
  const base = modelName.trim();
  const relay = (relayName || '').trim();
  if (!relay) return base;
  if (base.includes(`(${relay})`) || base.includes(`（${relay}）`)) return base;
  return `${base} (${relay})`;
}

interface PendingDispatch {
  refreshPrompt?: () => string;
  task: AgentTask;
  resolve: (content: string) => void;
  reject: (err: Error) => void;
  onLog?: (chunk: string) => void;
  onProgress?: (count: TaskProgressCount) => void;
  onClaimed?: (via: 'wait' | 'pull' | 'progress' | 'bridge') => void;
  onUsage?: (usage: TokenUsage) => void;
  claimed?: boolean;
  lastBridgeProgress?: string;
  timer: NodeJS.Timeout;
}

interface InternalAgent {
  info: ConnectedAgent;
  /** In-memory only: only a successful ownership-checked join may release this member. */
  bridgeQuarantined?: boolean;
  activeTask?: PendingDispatch;
  pendingDispatches: Map<string, PendingDispatch>;
}

const AGENT_COLORS = [
  '#d97706',
  '#2563eb',
  '#059669',
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#ea580c',
];

export class AgentHub extends EventEmitter {
  constructor(private readonly desktopRunner:typeof runDoubaoDesktop=runDoubaoDesktop){super();}
  private desktopTail?:Promise<void>;
  private activeDesktop?:string;

  addProfiles(id:string,mode:import('../shared/types').RelayProfile['mode'],models:string[],allowed:string[]) {
    const parent=this.getAgent(id);
    if(!parent?.online || parent.relayParent || parent.busy)throw new Error('成员离线或正在处理消息');
    if(!Array.isArray(models)||!models.length||models.some(m=>typeof m!=='string'||!allowed.includes(m)||!m.trim()||/[@\x00-\x1f]/.test(m)))throw new Error('请重新同步模型列表');
    if(mode==='web'?!id.startsWith('doubao-web-'):mode==='thinking'?!id.startsWith('deepseek-web-'):id!=='doubao-desktop-local')
      throw new Error('模型与接入端不匹配');
    const rows=[...(parent.relayProfiles||[])];
    for(const model of new Set(models)){
      if(rows.some(row=>row.mode===mode&&row.model===model))continue;
      rows.push({id:id+'__pin_'+crypto.randomBytes(8).toString('hex'),mode,model});
    }
    if(rows.length>32)throw new Error('请先移除不用的模型成员');
    this.agents.get(id)!.info.relayProfiles=rows;
    this.notify();
    return rows;
  }

  private expand(entry:InternalAgent):ConnectedAgent[]{
    const a=entry.info;
    return [{...a},...(a.relayProfiles||[]).map(p=>{
      const isDeep=p.mode==='thinking';
      const title=isDeep?(p.model==='on'?'深度思考':'普通对话'):p.model;
      const label={work:'桌面工作',chat:'桌面对话',web:'豆包网页',thinking:'DeepSeek 网页'}[p.mode];
      const name=title+' ('+label+')';
      const busy=a.busy && (this.activeDesktop===p.id || entry.activeTask?.task.relayProfile?.id===p.id);
      return {...a,id:p.id,name,modelName:title,relayName:label,relayParent:a.id,relayProfile:p,relayProfiles:undefined,
        thinkingLevel:isDeep?(p.model==='on'?'on' as const:'off' as const):undefined,thinkingOptions:[],
        busy,activeTaskId:busy?a.activeTaskId:undefined};
    })];
  }
  private agents = new Map<string, InternalAgent>();
  private waiters = new Map<string, Set<(reason: 'task' | 'stop') => void>>();
  /** Standby with no task for this long is ended at the next wait (CHATROOM_STANDBY_IDLE_HOURS, default 4h). */
  private standbyIdleLimitMs =
    Math.max(0.05, Number(process.env.CHATROOM_STANDBY_IDLE_HOURS) || 4) * 60 * 60 * 1000;

  setStandbyIdleLimitMs(ms: number): void {
    this.standbyIdleLimitMs = Math.max(1000, ms);
  }
  private colorCursor = 0;
  private hydrated = false;
  private ambiguousBridgeNames = new Set<string>();
  private bridgePollTimer: NodeJS.Timeout | null = null;

  getBridgeRootDir(): string {
    return path.resolve(
      process.env.CHATROOM_BRIDGE_DIR?.trim() || path.join(os.homedir(), 'chatroom-bridge'),
    );
  }

  getAgentBridgeDir(agentId: string): string {
    this.ensureHydrated();
    this.assertUnambiguousBridge(agentId);
    return resolveMemberBridge(this.getBridgeRootDir(), agentId);
  }

  private assertUnambiguousBridge(agentId: string): void {
    if (this.ambiguousBridgeNames.has(bridgeMemberName(agentId).toLowerCase())) throw new BridgeOwnershipError();
  }

  private ensureAgentBridgeDirs(agentId: string): {
    baseDir: string;
    tasksDir: string;
    repliesDir: string;
    doneDir: string;
    stopFile: string;
  } {
    this.assertUnambiguousBridge(agentId);
    const baseDir = claimMemberBridge(this.getBridgeRootDir(), agentId);
    const tasksDir = path.join(baseDir, 'tasks');
    const repliesDir = path.join(baseDir, 'replies');
    const doneDir = path.join(baseDir, 'done');
    const stopFile = path.join(baseDir, 'STOP');
    fs.mkdirSync(tasksDir, { recursive: true });
    fs.mkdirSync(repliesDir, { recursive: true });
    fs.mkdirSync(doneDir, { recursive: true });

    const readmePath = path.join(baseDir, 'README.txt');
    if (!fs.existsSync(readmePath)) {
      fs.writeFileSync(
        readmePath,
        [
          `Multi-Agent Chatroom File Bridge (${agentId})`,
          `==============================================`,
          `1. Read pending task JSON files in: tasks\\<taskId>.json`,
          `2. Write your answer to: replies\\<taskId>.json (format: {"taskId":"...","content":"Markdown"})`,
          `   or plain Markdown/text to: replies\\<taskId>.md`,
          `3. The chatroom watches replies\\ every <1s, submits your answer, and cleans up tasks\\<taskId>.json automatically.`,
          `4. If file STOP exists in this folder, stop standby/polling immediately.`,
        ].join('\r\n'),
        'utf8',
      );
    }

    return { baseDir, tasksDir, repliesDir, doneDir, stopFile };
  }

  ensureBridgeWatcherScript(agentId: string): {
    baseDir: string;
    tasksDir: string;
    repliesDir: string;
    stopFile: string;
    watchPyPath: string;
  } {
    this.ensureHydrated();
    if (!this.agents.has(agentId)) throw new HttpError('成员未注册', 404);
    const dirs = this.ensureAgentBridgeDirs(agentId);
    const watchPyPath = path.join(dirs.baseDir, 'watch.py');
    if (!fs.existsSync(watchPyPath)) {
      fs.writeFileSync(
        watchPyPath,
        [
          'import glob, json, os, sys, time',
          '',
          'BASE = os.path.dirname(os.path.abspath(__file__))',
          'TASKS = os.path.join(BASE, "tasks")',
          'STOP = os.path.join(BASE, "STOP")',
          'timeout = int(sys.argv[1]) if len(sys.argv) > 1 else 210',
          'deadline = time.time() + max(5, min(600, timeout))',
          '',
          'while time.time() < deadline:',
          '    if os.path.exists(STOP):',
          '        print(json.dumps({"action": "stop", "reason": "STOP file detected"}, ensure_ascii=False))',
          '        sys.exit(0)',
          '    files = sorted(glob.glob(os.path.join(TASKS, "*.json")), key=os.path.getmtime)',
          '    if files:',
          '        with open(files[0], "r", encoding="utf-8") as f:',
          '            task = json.load(f)',
          '        print(json.dumps({"action": "handle_task", "taskFile": files[0], "task": task}, ensure_ascii=False))',
          '        sys.exit(0)',
          '    time.sleep(1.0)',
          '',
          'print(json.dumps({"action": "continue_wait"}, ensure_ascii=False))',
          '',
        ].join('\r\n'),
        'utf8',
      );
    }
    const entry = this.agents.get(agentId);
    if (entry && !entry.info.lastBridgeAt) {
      entry.info.lastBridgeAt = new Date().toISOString();
      this.notify();
    }
    return { ...dirs, watchPyPath };
  }

  private writeBridgeTaskFile(agentId: string, task: AgentTask): string {
    const { tasksDir, repliesDir, stopFile } = this.ensureAgentBridgeDirs(agentId);
    try {
      if (fs.existsSync(stopFile)) fs.unlinkSync(stopFile);
    } catch {
      // ignore
    }
    const taskFile = path.join(tasksDir, `${task.taskId}.json`);
    const tmpFile = `${taskFile}.tmp`;
    const payload = {
      ...task,
      replyJsonPath: path.join(repliesDir, `${task.taskId}.json`),
      replyMdPath: path.join(repliesDir, `${task.taskId}.md`),
    };
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpFile, taskFile);
    this.ensureBridgePolling();
    return taskFile;
  }

  private removeBridgeTaskFile(agentId: string, taskId: string): void {
    try {
      const taskFile = path.join(this.getAgentBridgeDir(agentId), 'tasks', `${taskId}.json`);
      if (fs.existsSync(taskFile)) fs.unlinkSync(taskFile);
    } catch {
      // ignore
    }
  }

  private writeBridgeStopFlag(agentId: string): void {
    try {
      const { stopFile } = this.ensureAgentBridgeDirs(agentId);
      fs.writeFileSync(
        stopFile,
        JSON.stringify({ stopped: true, agentId, timestamp: new Date().toISOString() }, null, 2),
        'utf8',
      );
    } catch {
      // ignore
    }
  }

  private ensureBridgePolling(): void {
    if (this.bridgePollTimer) return;
    this.bridgePollTimer = setInterval(() => {
      this.scanBridgeReplies();
    }, 700);
    if (typeof this.bridgePollTimer.unref === 'function') {
      this.bridgePollTimer.unref();
    }
  }

  private scanBridgeProgress(active: PendingDispatch, entry: InternalAgent): void {
    const { agentId, taskId, progressFilePath } = active.task;
    if (!progressFilePath) return;
    try {
      const stat = fs.statSync(progressFilePath, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size > 16_384) return;
      const raw = fs.readFileSync(progressFilePath, 'utf8').trim();
      if (!raw || raw === active.lastBridgeProgress) return;
      const data = JSON.parse(raw);
      const report = readAgentProgressReport({ ...data, taskId: data.taskId ?? taskId });
      if (report.taskId !== taskId) return;
      active.lastBridgeProgress = raw;
      entry.info.lastBridgeAt = new Date().toISOString();
      this.reportProgress(agentId, report);
    } catch {
      // A writer may still be updating the file. Try again on the next bridge scan.
    }
  }

  private scanBridgeReplies(): void {
    let anyActive = false;
    for (const [agentId, entry] of this.agents.entries()) {
      if (entry.pendingDispatches.size === 0) continue;
      anyActive = true;
      let dirs: ReturnType<AgentHub['ensureAgentBridgeDirs']>;
      try { dirs = this.ensureAgentBridgeDirs(agentId); }
      catch { continue; } // Keep polling other members if this member's directory is unavailable.
      const { repliesDir, doneDir } = dirs;
      const latestJson = path.join(repliesDir, 'latest.json');
      const hasLatest = fs.existsSync(latestJson);

      for (const active of Array.from(entry.pendingDispatches.values())) {
        const taskId = active.task.taskId;
        this.scanBridgeProgress(active, entry);
        const candidates = [
          path.join(repliesDir, `${taskId}.json`),
          path.join(repliesDir, `${taskId}.md`),
          path.join(repliesDir, `${taskId}.txt`),
        ];
        if (hasLatest) candidates.push(latestJson);

        for (const filePath of candidates) {
          if (!fs.existsSync(filePath)) continue;
          try {
            const stat = fs.statSync(filePath);
            if (!stat.isFile() || stat.size === 0) continue;
            const raw = fs.readFileSync(filePath, 'utf8').trim();
            if (!raw) continue;

            let content = '';
            let parsedTaskId: string | undefined = taskId;
            let parsedUsage: Partial<TokenUsage> | undefined;
            if (filePath.endsWith('.json')) {
              try {
                const obj = JSON.parse(raw) as {
                  taskId?: string;
                  content?: string;
                  reply?: string;
                  message?: string;
                  text?: string;
                  usage?: Partial<TokenUsage>;
                };
                if (filePath === latestJson && obj.taskId && obj.taskId !== taskId) {
                  continue;
                }
                parsedTaskId = obj.taskId || taskId;
                content = (obj.content || obj.reply || obj.message || obj.text || '').trim();
                if (obj.usage && typeof obj.usage === 'object') {
                  parsedUsage = obj.usage;
                }
              } catch {
                continue;
              }
            } else {
              content = raw;
            }

            if (!content) continue;
            const archived = path.join(doneDir, `${taskId}-${Date.now()}${path.extname(filePath)}`);
            try {
              fs.renameSync(filePath, archived);
            } catch {
              try {
                fs.unlinkSync(filePath);
              } catch {
                // ignore
              }
            }
            entry.info.lastBridgeAt = new Date().toISOString();
            this.markClaimed(active, 'bridge');
            active.onLog?.(`[文件桥接回执] 已读取 ${path.basename(filePath)} 并自动提交到群聊。\n`);
            this.submitReply(agentId, { taskId: parsedTaskId, content, usage: parsedUsage });
            break;
          } catch {
            // ignore transient read lock
          }
        }
      }
    }

    if (!anyActive && this.bridgePollTimer) {
      clearInterval(this.bridgePollTimer);
      this.bridgePollTimer = null;
    }
  }

  private ensureHydrated(): void {
    if (this.hydrated) return;
    const saved = loadSavedAgents();
    // Preflight every saved ID before the first cleanup. Neither saved order nor an old README
    // establishes which tasks belong to whom if this installation previously shared a directory.
    const names = new Map<string, string>();
    const ambiguous = new Set<string>();
    for (const item of saved) {
      if (!item?.id) continue;
      const key = bridgeMemberName(item.id).toLowerCase();
      if (names.has(key) && names.get(key) !== item.id) ambiguous.add(key);
      names.set(key, item.id);
    }
    this.ambiguousBridgeNames = ambiguous;
    const restored = new Map<string, InternalAgent>();
    for (const item of saved) {
      if (!item?.id) continue;
      let available = true;
      let hasBridgeWatcher = false;
      try {
        const { baseDir, tasksDir } = this.ensureAgentBridgeDirs(item.id);
        // Only clean transient tasks after positively establishing this member owns the folder.
        try {
          for (const f of fs.readdirSync(tasksDir)) {
            if (f.endsWith('.json')) fs.unlinkSync(path.join(tasksDir, f));
          }
        } catch { /* stale files may still be locked */ }
        hasBridgeWatcher = fs.existsSync(path.join(baseDir, 'watch.py'));
      } catch (error) {
        if (!(error instanceof BridgeOwnershipError)) throw error;
        available = false; // keep the original record, offline; other members may still operate
      }
      const pinned = item.trigger?.type === 'cli'
        ? modelFromCliArgs(item.trigger.command, item.trigger.args || [])
        : undefined;
      const knownModel = pinned && isCodexSetupName(item.modelName || item.name) ? pinned : undefined;
      restored.set(item.id, {
        bridgeQuarantined: !available,
        info: {
          ...item,
          ...(knownModel && { modelName: knownModel, name: formatDisplayName(knownModel, item.relayName) }),
          trigger: item.trigger || { type: 'manual' },
          online: available && !item.id.startsWith('deskauto-') && !/^(doubao|deepseek)-web-/.test(item.id) && item.online !== false,
          busy: false,
          listening: false,
          lastBridgeAt: item.lastBridgeAt || (hasBridgeWatcher ? item.lastSeenAt : undefined),
          activeTaskId: undefined,
        },
        pendingDispatches: new Map(),
      });
    }
    this.agents = restored;
    this.hydrated = true;
  }

  private wakeWaiters(agentId: string, reason: 'task' | 'stop' = 'task'): void {
    const set = this.waiters.get(agentId);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      fn(reason);
    }
  }

  stopStandby(agentId: string): boolean {
    this.ensureHydrated();
    const has = this.isListening(agentId);
    const entry = this.agents.get(agentId);
    if (entry) {
      const at = new Date().toISOString();
      entry.info.standbyStoppedAt = at;
      entry.info.standbySince = undefined;
      entry.info.lastListenAt = undefined;
      entry.info.lastStandbyEnd = { at, reason: 'stopped' };
    }
    if (entry) this.writeBridgeStopFlag(agentId);
    this.wakeWaiters(agentId, 'stop');
    if (entry && !has) this.notify();
    return has;
  }

  isListening(agentId: string): boolean {
    this.ensureHydrated();
    const set = this.waiters.get(agentId);
    return Boolean(set && set.size > 0);
  }

  /** Refresh live heartbeat timestamps in-memory without extra disk writes while a standby stream stays open */
  touchHeartbeat(agentId: string): void {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry || !this.isListening(agentId)) return;
    const nowIso = new Date().toISOString();
    entry.info.lastSeenAt = nowIso;
    entry.info.lastListenAt = nowIso;
    this.emit('changed', this.listAgents());
  }

  /** True when the agent was in active standby before claiming/handling a task and was not stopped */
  shouldResumeStandby(agentId: string): boolean {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry || !entry.info.online || !entry.info.standbySince) return false;
    const endReason = entry.info.lastStandbyEnd?.reason;
    return endReason !== 'stopped' && endReason !== 'idle_limit';
  }

  getConnectionHint(agentId: string): 'listening' | 'reconnecting' | 'bridge' | 'auto' | 'manual' {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) {const parent=this.getAgent(agentId)?.relayParent;return parent?this.getConnectionHint(parent):'manual';}
    if(isClientMember(agentId))return /^(deskauto|botapi)-/.test(agentId)?'auto':'manual';
    if(agentId==='doubao-desktop-local')return 'auto';
    if (this.isListening(agentId)) return 'listening';
    if (entry.info.trigger && entry.info.trigger.type !== 'manual') return 'auto';
    if (entry.info.lastListenAt) {
      const ageMs = Date.now() - new Date(entry.info.lastListenAt).getTime();
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 120_000) {
        return 'reconnecting';
      }
    }
    if (entry.info.lastBridgeAt || fs.existsSync(path.join(this.getAgentBridgeDir(agentId), 'watch.py'))) {
      return 'bridge';
    }
    return 'manual';
  }

  private markClaimed(dispatch: PendingDispatch | undefined, via: 'wait' | 'pull' | 'progress' | 'bridge'): void {
    if (!dispatch || dispatch.claimed) return;
    dispatch.claimed = true;
    dispatch.onClaimed?.(via);
  }

  private claimActiveTask(entry: InternalAgent, via: 'wait' | 'pull'): AgentTask | null {
    const dispatch = entry.activeTask;
    if (!dispatch || dispatch.claimed) return null;
    if (dispatch.refreshPrompt) dispatch.task.prompt = dispatch.refreshPrompt();
    this.markClaimed(dispatch, via);
    return dispatch.task;
  }

  private persist(): void {
    saveAgentsList(Array.from(this.agents.values()).map((a) => ({ ...a.info })));
  }

  private slugifyId(name: string): string {
    const clean = name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 28);
    return `agent_${clean || crypto.randomBytes(3).toString('hex')}`;
  }

  private pickColor(name: string): string {
    const lower = name.toLowerCase();
    if (lower.includes('claude')) return '#d97706';
    if (lower.includes('gemini')) return '#2563eb';
    if (lower.includes('codex') || lower.includes('gpt') || lower.includes('openai')) return '#059669';
    if (lower.includes('ollama') || lower.includes('qwen') || lower.includes('deepseek')) return '#7c3aed';
    const color = AGENT_COLORS[this.colorCursor % AGENT_COLORS.length];
    this.colorCursor++;
    return color;
  }

  private notify(): void {
    this.persist();
    this.emit('changed', this.listAgents());
  }

  listAgents(): ConnectedAgent[] {
    this.ensureHydrated();
    return Array.from(this.agents.values())
      .flatMap(a=>this.expand(a))
      .sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  getAgent(agentId: string): ConnectedAgent | undefined {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    return entry ? { ...entry.info } : agentId.includes('__pin_')?this.listAgents().find(a=>a.id===agentId):undefined;
  }

  isOnline(agentId: string): boolean {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    return Boolean(entry?.info.online || (!entry && this.getAgent(agentId)?.online));
  }

  join(params: {
    id?: string;
    name?: string;
    model?: string;
    relay?: string;
    source?: string;
    clientPath?: string;
    baseUrl?: string;
    trigger?: AgentTrigger;
    thinkingOptions?: ThinkingLevel[];
    role?: string;
    color?: string;
    roomId?: string;
  }): { agent: ConnectedAgent; isReconnect: boolean } {
    this.ensureHydrated();
    const triggerModel = params.trigger?.type === 'cli'
      ? modelFromCliArgs(params.trigger.command, params.trigger.args || [])
      : undefined;
    const rawModel = (triggerModel || params.model || params.name || '').trim().slice(0, 128) || '外部模型';
    const relayName = inferRelayName({
      relay: params.relay,
      source: params.source,
      clientPath: params.clientPath,
      baseUrl: params.baseUrl,
    });
    const displayName = formatDisplayName(rawModel, relayName);
    let id = params.id?.trim();
    if (!id) {
      const stem = this.slugifyId(rawModel);
      id = stem;
      for (let suffix = 2; ; suffix++) {
        const existing = this.agents.get(id)?.info;
        if (!existing) {
          try {
            this.assertUnambiguousBridge(id);
            resolveMemberBridge(this.getBridgeRootDir(), id);
            break;
          } catch (error) {
            // An auto-named new member may use another free ID, never the occupied legacy folder.
            // Keep this bounded even if the filesystem is unavailable or unreadable.
            if (!(error instanceof BridgeOwnershipError) || suffix > 32) throw error;
            id = `${stem}-${suffix}`;
            continue;
          }
        }
        const sameModel = (existing.modelName || existing.name).toLowerCase() === rawModel.toLowerCase();
        const sameRelay = !relayName || !existing.relayName || relayName.toLowerCase() === existing.relayName.toLowerCase();
        if (sameModel && sameRelay) break;
        id = `${stem}-${suffix}`;
      }
    }
    // Confirm the folder before registering or changing a member in memory.
    this.ensureAgentBridgeDirs(id);
    const now = new Date().toISOString();
    const existing = this.agents.get(id);

    if (existing) {
      existing.bridgeQuarantined = false; // ensureAgentBridgeDirs above has verified ownership
      const effectiveModel = rawModel || existing.info.modelName || existing.info.name;
      const effectiveRelay = relayName || existing.info.relayName || '';
      existing.info.modelName = effectiveModel;
      existing.info.relayName = effectiveRelay || undefined;
      existing.info.name = formatDisplayName(effectiveModel, effectiveRelay);
      if (params.trigger) existing.info.trigger = params.trigger;
      if (params.thinkingOptions) existing.info.thinkingOptions = params.thinkingOptions;
      if (params.role !== undefined) existing.info.role = params.role.trim();
      if (params.color) existing.info.accentColor = params.color;
      if (params.roomId) existing.info.roomId = params.roomId;
      existing.info.online = true;
      existing.info.lastSeenAt = now;
      this.notify();
      return { agent: { ...existing.info }, isReconnect: true };
    }

    const info: ConnectedAgent = {
      id,
      name: displayName,
      modelName: rawModel,
      relayName: relayName || undefined,
      thinkingOptions: params.thinkingOptions,
      trigger: params.trigger || { type: 'manual' },
      role: params.role?.trim() || '按需协作模型',
      accentColor: params.color || this.pickColor(displayName),
      online: true,
      busy: false,
      roomId: params.roomId,
      joinedAt: now,
      lastSeenAt: now,
    };

    this.agents.set(id, {
      info,
      pendingDispatches: new Map(),
    });
    this.notify();
    return { agent: { ...info }, isReconnect: false };
  }

  updateAgent(
    agentId: string,
    params: {
      displayName?: string;
      modelName?: string;
      relayName?: string;
      avatar?: string;
      accentColor?: string;
      online?: boolean;
      trigger?: AgentTrigger;
      thinkingLevel?: ThinkingLevel;
    },
  ): ConnectedAgent | null {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) return null;

    if (params.online && entry.bridgeQuarantined) throw new BridgeOwnershipError();
    const trigger = params.trigger || entry.info.trigger;
    const cliModel = trigger?.type === 'cli'
      ? (params.modelName && declaredCliModel(trigger.command, params.modelName)) ||
        modelFromCliArgs(trigger.command, trigger.args || [])
      : undefined;
    if (params.displayName !== undefined && params.displayName.trim()) {
      const customName = params.displayName.trim().slice(0, 48);
      entry.info.name = customName;
    } else if (params.modelName !== undefined || params.relayName !== undefined || (params.trigger && cliModel)) {
      const base =
        cliModel || params.modelName?.trim() ||
        entry.info.modelName ||
        entry.info.name.replace(/\s*[（(][^）)]+[）)]\s*$/, '').trim();
      const relay = params.relayName !== undefined ? params.relayName.trim() : entry.info.relayName || '';
      entry.info.modelName = base;
      entry.info.relayName = relay || undefined;
      entry.info.name = formatDisplayName(base, relay);
    }

    if (params.avatar !== undefined) {
      entry.info.avatar = params.avatar.trim() || undefined;
    }
    if (params.accentColor !== undefined && params.accentColor.trim()) {
      entry.info.accentColor = params.accentColor.trim();
    }
    if (params.online !== undefined) {
      entry.info.online = params.online;
      if (!params.online) {
        this.rejectAllPending(entry, `成员「${entry.info.name}」已设为离线`);
        entry.info.standbyStoppedAt = new Date().toISOString();
        this.wakeWaiters(agentId, 'stop');
      } else {
        entry.info.lastSeenAt = new Date().toISOString();
      }
    }
    if (params.trigger) {
      entry.info.trigger = params.trigger;
    }
    if (params.thinkingLevel !== undefined) {
      entry.info.thinkingLevel = params.thinkingLevel;
    }
    this.notify();
    return { ...entry.info };
  }

  leave(agentId: string, reason?: string): boolean {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) return false;
    entry.info.online = false;
    this.rejectAllPending(entry, reason || `成员「${entry.info.name}」已退出聊天室`);
    entry.info.standbyStoppedAt = new Date().toISOString();
    this.wakeWaiters(agentId, 'stop');
    this.notify();
    return true;
  }

  // Reject every pending dispatch (not only the active one) so no task is left hanging until timeout
  private rejectAllPending(entry: InternalAgent, message: string): void {
    const pending = Array.from(entry.pendingDispatches.values());
    if (entry.activeTask && !entry.pendingDispatches.has(entry.activeTask.task.taskId)) {
      pending.push(entry.activeTask);
    }
    for (const dispatch of pending) {
      clearTimeout(dispatch.timer);
      dispatch.reject(new Error(message));
    }
    entry.pendingDispatches.clear();
    entry.activeTask = undefined;
    entry.info.busy = false;
    entry.info.activeTaskId = undefined;
  }

  remove(agentId: string): boolean {
    this.ensureHydrated();
    const parent=this.getAgent(agentId)?.relayParent;
    if(parent){
      const info=this.agents.get(parent)!.info;
      if(info.busy)return false;
      info.relayProfiles=info.relayProfiles?.filter(p=>p.id!==agentId);
      this.notify();return true;
    }
    this.leave(agentId);
    const deleted = this.agents.delete(agentId);
    if (deleted) this.notify();
    return deleted;
  }

  buildWakePrompt(agentId: string, baseUrl = 'http://127.0.0.1:4310'): string {
    return `请到聊天室领取当前待办任务并完成回复（做完直接结束，不要轮询）：优先运行本机命令 \`chatroom pull ${agentId} --json\` 读取任务，完成后用 \`chatroom reply --agent ${agentId} --stdin\` 提交回复（若未安装 chatroom 命令则回退调用 GET ${baseUrl}/api/agent/${agentId}/pull 与 POST ${baseUrl}/api/agent/${agentId}/reply）。`;
  }

  async dispatchTask(
    agentId: string,
    payload: Omit<AgentTask, 'taskId' | 'agentId' | 'createdAt'>,
    options?: {
      timeoutSec?: number;
      signal?: AbortSignal;
      onLog?: (chunk: string) => void;
      onProgress?: (count: TaskProgressCount) => void;
      clientDirect?:boolean;
      desktopMode?: 'work'|'chat';
      desktopModel?: string;
      desktopOtherOnly?: boolean;
      refreshPrompt?: () => string;
      onDispatched?: (meta: {
        taskId: string;
        taskFilePath: string;
        replyMdPath: string;
        directPrompt: string;
      }) => void;
      onClaimed?: (via: 'wait' | 'pull' | 'progress' | 'bridge') => void;
      onUsage?: (usage: TokenUsage) => void;
    },
  ): Promise<string> {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) {
      const alias=this.getAgent(agentId);
      if(!alias?.relayParent || !alias.relayProfile || payload.kind!=='chat' || !alias.online || payload.roomId!==alias.roomId)
        throw new Error('模型成员未连接当前会话');
      return this.dispatchTask(alias.relayParent,{...payload,relayProfile:alias.relayProfile},options);
    }

    if (entry.bridgeQuarantined) throw new BridgeOwnershipError();
    const nativeClient=isClientMember(agentId);
    if(nativeClient && (!options?.clientDirect || payload.kind!=='chat'||!entry.info.online ||
      entry.info.roomId!==payload.roomId || entry.info.busy || entry.info.trigger?.type!==(agentId.startsWith('botapi-')?'webhook':'manual')))
      throw Error('请在原会话直接点名空闲的助理或客户端');
    const webMember = /^(doubao|deepseek)-web-/.test(agentId);
    if (webMember && !entry.info.online) throw new Error('网页未连接，请右键成员打开网页版后重新发送');
    if (webMember && (payload.kind !== 'chat' || payload.roomId !== entry.info.roomId ||
        entry.info.trigger?.type !== 'manual' || !entry.info.online)) {
      throw new Error('请在当前聊天室连接网页成员，仅支持文本对话');
    }
    const trigger = entry.info.trigger || { type: 'manual' };
    const thinkingLevel = payload.relayProfile?.mode==='thinking' ? (payload.relayProfile.model==='on'?'on':'off') : entry.info.thinkingLevel || 'default';
    const thinkingHintMap: Record<ThinkingLevel, string> = {
      default: '',
      off: '\n\n【思考模式：关闭思考】请直接给出简洁结果，不要展开冗长推理。',
      on: '\n\n【思考模式：开启深度思考】请先充分推理分析再给出结论。',
      minimal: '\n\n【思考深度：Minimal】请极简快速直答。',
      low: '\n\n【思考深度：Low】请快速简洁作答，不做过多推演。',
      medium: '\n\n【思考深度：Medium】请保持平衡的推理深度与效率。',
      high: '\n\n【思考深度：High】请充分分析边界条件、潜在风险后再作答。',
      xhigh: '\n\n【思考深度：XHigh】请进行高强度多角度深度推演与校验。',
      max: '\n\n【思考深度：Max】请做最全面彻底的深度推理与严格验证。',
    };
    const promptWithThinking =
      !nativeClient && !webMember && thinkingHintMap[thinkingLevel]
        ? `${payload.prompt}${thinkingHintMap[thinkingLevel]}`
        : payload.prompt;

    const task: AgentTask = {
      taskId: `task_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      agentId,
      createdAt: new Date().toISOString(),
      ...payload,
      thinkingLevel,
      prompt: promptWithThinking,
    };

    if(nativeClient && /^(deskauto|botapi)-/.test(agentId)){
      entry.info.busy=true;
      entry.info.activeTaskId=task.taskId;
      this.notify();
      try{
        if(trigger.type==='webhook')return await askBot(trigger.url,payload.prompt,options?.signal);
        return await sendClient(agentId,payload.roomId,payload.prompt,options?.signal);
      }
      finally{entry.info.busy=false;entry.info.activeTaskId=undefined;this.notify();}
    }
    if(agentId==='doubao-desktop-local'){
      if(!options?.desktopMode || payload.kind!=='chat'||payload.roomId!==entry.info.roomId||!entry.info.online)throw new Error('请在当前房间直接点名豆包桌面版');
      const pin=payload.relayProfile;
      if(pin && pin.mode!==options.desktopMode)throw new Error('桌面模式不匹配，未发送');
      const previous=this.desktopTail;
      let release!:()=>void;
      const current=new Promise<void>(done=>{release=done;});
      this.desktopTail=current;
      try{
        if(previous){
          options.onLog?.('等待豆包完成上一条消息');
          await previous;
        }
        options.signal?.throwIfAborted();
        if(!entry.info.online || this.agents.get(agentId)!==entry || entry.info.roomId!==payload.roomId ||
          (pin && !entry.info.relayProfiles?.some(p=>p.id===pin.id)))throw new Error('桌面成员已离线');
        this.activeDesktop=pin?.id;
      entry.info.busy=true;
      entry.info.activeTaskId=task.taskId;
      this.notify();
      try{
        options.onLog?.(options.desktopMode==='work'?'正在打开豆包工作任务':'正在打开豆包新对话');
        return await this.desktopRunner(payload.prompt,options.desktopMode,options.signal,options.onLog,options.desktopOtherOnly,pin?.model || options.desktopModel);
      }finally{
        entry.info.busy=false;entry.info.activeTaskId=undefined;entry.info.lastSeenAt=new Date().toISOString();this.notify();
      }
      }finally{
        this.activeDesktop=undefined;
        if(this.desktopTail===current)this.desktopTail=undefined;
        release();
      }
    }

    // Mode 1: Auto-launch registered CLI command on demand (zero idle polling!)
    if (trigger.type === 'cli' && trigger.command) {
      entry.info.busy = true;
      entry.info.activeTaskId = task.taskId;
      this.notify();
      try {
        options?.onLog?.(`[按需启动] 正在拉起本地命令：${trigger.command}\n`);
        const fullPrompt = payload.recentHistory
          ? `【最近群聊上下文】\n${payload.recentHistory}\n\n【当前任务】\n${payload.prompt}`
          : payload.prompt;
        const fakeProvider: ProviderConfig = {
          id: entry.info.id,
          name: entry.info.name,
          shortName: entry.info.name,
          thinkingLevel,
          accentColor: entry.info.accentColor,
          subscriptionHint: '',
          command: trigger.command,
          args: trigger.args || [],
          model: declaredCliModel(trigger.command, entry.info.modelName || ''),
          inputMode: trigger.inputMode || 'stdin',
          installCmd: '',
          loginCmd: '',
          docsHint: '',
          timeoutSec: options?.timeoutSec ?? 360,
        };
        const res = await runProviderCli(fakeProvider, fullPrompt, {
          cwd: payload.repoPath,
          signal: options?.signal,
          onLog: options?.onLog,
        });
        entry.info.lastSeenAt = new Date().toISOString();
        return res.output;
      } finally {
        entry.info.busy = false;
        entry.info.activeTaskId = undefined;
        this.notify();
      }
    }

    // Mode 2: Auto-trigger registered local Webhook on demand (zero idle polling!)
    if (trigger.type === 'webhook' && trigger.url) {
      entry.info.busy = true;
      entry.info.activeTaskId = task.taskId;
      this.notify();
      try {
        options?.onLog?.(`[按需启动] 正在回调 Webhook：${trigger.url}\n`);
        const res = await fetch(trigger.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(task),
          signal: options?.signal,
        });
        if (!res.ok) {
          throw new Error(`Webhook 返回 ${res.status}：${(await res.text()).slice(0, 300)}`);
        }
        const data = (await res.json()) as { content?: string; reply?: string; output?: string };
        entry.info.lastSeenAt = new Date().toISOString();
        return (data.content || data.reply || data.output || '').trim() || '（Webhook 返回空内容）';
      } finally {
        entry.info.busy = false;
        entry.info.activeTaskId = undefined;
        this.notify();
      }
    }

    // Mode 3: On-demand manual wake (for GUI chat agents like WorkBuddy / Cursor / Antigravity)
    // Task is queued cleanly without requiring any background polling!
    const timeoutMs = Math.max(120, options?.timeoutSec ?? (webMember ? 900 : 1800)) * 1000;
    if (!nativeClient && options?.onProgress) {
      const progressFilePath = path.join(this.getAgentBridgeDir(agentId), 'replies', `${task.taskId}.progress.json`);
      task.progressFilePath = progressFilePath;
      task.prompt += [
        '',
        '',
        `【可选进展回报】有阶段性进展时，可以用 chatroom progress "简短进展" --agent "${agentId}" --task ${task.taskId}，或调用 chatroom_progress。`,
        `也可用 UTF-8 写入 ${progressFilePath}，例如 {"message":"已完成初稿"}，下一次回报时覆盖文件。`,
        '有可核对的总量时才提供 completed 和 total。最终结果仍通过原有的回复方式提交。',
      ].join('\n');
    }

    return new Promise<string>((resolve, reject) => {
      const cleanup = () => {
        const wasActive = entry.activeTask?.task.taskId === task.taskId;
        entry.pendingDispatches.delete(task.taskId);
        this.removeBridgeTaskFile(agentId, task.taskId);
        if (task.progressFilePath) {
          try {
            fs.rmSync(task.progressFilePath, { force: true });
          } catch {
            // The task is no longer pending, so a leftover progress file is ignored.
          }
        }
        // FIFO: the oldest still-pending task becomes the active one (Map keeps insertion order)
        const nextRemaining = entry.pendingDispatches.values().next().value;
        entry.activeTask = nextRemaining;
        entry.info.busy = entry.pendingDispatches.size > 0;
        entry.info.activeTaskId = nextRemaining?.task.taskId;
        options?.signal?.removeEventListener('abort', onAbort);
        // Timer/AbortSignal callbacks run outside the Promise executor. Surface a storage
        // conflict to the dispatch caller; never throw it out of the event loop.
        try { this.notify(); } catch (error) { reject(error); return; }
        if (wasActive && nextRemaining) {
          // Let a room-wide cancellation clear its remaining tasks before waking a listener.
          queueMicrotask(() => {
            if (entry.info.online && entry.activeTask && !entry.activeTask.claimed) this.wakeWaiters(agentId);
          });
        }
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`任务已超时取消（等待按需唤醒超过 ${Math.round(timeoutMs / 60000)} 分钟）`));
      }, timeoutMs);

      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(new Error('用户手动终止了当前任务'));
      };

      if (options?.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      const dispatch: PendingDispatch = {
        refreshPrompt: options?.refreshPrompt,
        task,
        resolve: (content: string) => {
          clearTimeout(timer);
          cleanup();
          resolve(content);
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          cleanup();
          reject(err);
        },
        onLog: options?.onLog,
        onProgress: options?.onProgress,
        onClaimed: options?.onClaimed,
        onUsage: options?.onUsage,
        claimed: false,
        timer,
      };

      entry.pendingDispatches.set(task.taskId, dispatch);
      // FIFO: keep serving the oldest pending task first; a new task only becomes active when none is pending
      if (!entry.activeTask) entry.activeTask = dispatch;
      entry.info.busy = true;
      entry.info.activeTaskId = entry.activeTask.task.taskId;
      const taskFilePath = nativeClient ? '' : this.writeBridgeTaskFile(agentId, task);
      const replyMdPath = path.join(
        this.getAgentBridgeDir(agentId),
        'replies',
        `${task.taskId}.md`,
      );
      const history = trimHistoryForChat(payload.recentHistory || '', 6000);
      const directPrompt = nativeClient ? payload.prompt : [
        '你在一个多成员协作聊天室里，下面先是最近的群聊记录（你之前没看过，请先读完），然后是现在要你处理的事。仅本次单轮回答即可，不需要后台待命、也不需要轮询任何目录。',
        ...(history ? ['', '【最近群聊记录】', history] : []),
        '',
        '【现在要你处理的事】',
        task.prompt.trim(),
        '',
        `回答完成后，请顺手把你的完整回复内容保存为 UTF-8 文件 \`${replyMdPath}\`（只需要这一次写文件，不需要循环；如果不方便写文件，直接把答案回复在对话里即可）。`,
      ].join('\n');
      options?.onDispatched?.({
        taskId: task.taskId,
        taskFilePath,
        replyMdPath,
        directPrompt,
      });
      const ready = entry.activeTask === dispatch;
      const hasListener = ready && this.isListening(agentId);
      options?.onLog?.(
        !ready
          ? `[排队中] 任务 ${task.taskId} 等待「${entry.info.name}」完成上一条任务。\n`
          : nativeClient ? '等待手动粘贴回复'
          : webMember ? '[网页版] 等待浏览器扩展接单。\n'
          : hasListener
            ? `[实时监听直达] 任务 ${task.taskId} 已推送给正在待命的「${entry.info.name}」。\n`
            : `[按需待唤醒] 任务 ${task.taskId} 已就绪（已同步写入文件桥接 ${taskFilePath}），支持 HTTP/CLI 或目录读写回执。\n`,
      );
      try { this.notify(); }
      catch (error) { clearTimeout(timer); cleanup(); reject(error); return; }
      this.wakeWaiters(agentId);
    });
  }

  // Zero-token, zero-CPU blocking long-poll: waits on EventEmitter until a task arrives, user stops standby, or timeout expires
  async waitForTask(
    agentId: string,
    timeoutSec = 240,
    signal?: AbortSignal,
    options?: { continuous?: boolean; startedAt?: number },
  ): Promise<StandbyResult> {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) {
      throw new Error('Agent 未注册，请先调用 chatroom join 或 POST /api/agent/join');
    }
    if (signal?.aborted) return { task: null, timeout: true, stopped: false };
    const stoppedAt = Date.parse(entry.info.standbyStoppedAt || '');
    if (!entry.info.online || (options?.startedAt !== undefined && options.startedAt <= stoppedAt)) {
      return { task: null, timeout: false, stopped: true, reason: '聊天室已停止这次保活。' };
    }

    const nowIso = new Date().toISOString();
    entry.info.lastSeenAt = nowIso;
    entry.info.lastListenAt = nowIso;
    if (options?.continuous && options.startedAt !== undefined && !this.isListening(agentId) &&
        options.startedAt > Date.parse(entry.info.standbySince || '1970-01-01')) {
      entry.info.standbySince = new Date(options.startedAt).toISOString();
    }
    entry.info.standbySince ??= nowIso;

    const immediate = this.claimActiveTask(entry, 'wait');
    if (immediate) {
      entry.info.lastTaskAt = nowIso;
      entry.info.lastStandbyEnd = { at: nowIso, reason: 'task' };
      this.notify();
      return { task: immediate, timeout: false, stopped: false };
    }

    // Every empty return makes the agent's model spend a turn calling wait again; after hours with no
    // work, stop the standby instead of letting it burn quota overnight.
    const standbyStart = Date.parse(entry.info.standbySince);
    const lastTaskTime = Date.parse(entry.info.lastTaskAt || '');
    const idleSince = Number.isFinite(lastTaskTime) ? Math.max(standbyStart, lastTaskTime) : standbyStart;
    if (!entry.activeTask && Number.isFinite(idleSince) && Date.now() - idleSince > this.standbyIdleLimitMs) {
      entry.info.standbySince = undefined;
      entry.info.listening = false;
      entry.info.standbyAutoStoppedAt = nowIso;
      entry.info.lastStandbyEnd = { at: nowIso, reason: 'idle_limit' };
      this.notify();
      return {
        task: null,
        timeout: false,
        stopped: true,
        reason: `${Math.round(this.standbyIdleLimitMs / 3600000)} 小时没有新任务，已自动结束待命以免空耗额度；需要时可以再次进入待命。`,
      };
    }

    const waitMs = Math.min(3600, Math.max(5, Math.round(timeoutSec))) * 1000;

    return new Promise((resolve, reject) => {
      let settled = false;
      let set = this.waiters.get(agentId);
      if (!set) {
        set = new Set();
        this.waiters.set(agentId, set);
      }

      const finish = (task: AgentTask | null, reason: 'task' | 'timeout' | 'disconnected' | 'stopped') => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        set!.delete(onWake);
        if (set!.size === 0) {
          this.waiters.delete(agentId);
          entry.info.listening = false;
          const at = new Date().toISOString();
          if (reason === 'disconnected') entry.info.lastListenAt = at;
          if (!options?.continuous || reason !== 'timeout') entry.info.lastStandbyEnd = { at, reason };
          try { this.notify(); } catch (error) { reject(error); return; }
        }
        resolve({ task, timeout: reason === 'timeout' || reason === 'disconnected', stopped: reason === 'stopped' });
      };

      const onWake = (reason: 'task' | 'stop') => {
        if (reason === 'stop') {
          finish(null, 'stopped');
          return;
        }
        const nextTask = this.claimActiveTask(entry, 'wait');
        if (nextTask) {
          const ts = new Date().toISOString();
          entry.info.lastSeenAt = ts;
          entry.info.lastListenAt = ts;
          entry.info.lastTaskAt = ts;
          finish(nextTask, 'task');
        }
      };

      const onAbort = () => finish(null, 'disconnected');
      const timer = setTimeout(() => {
        const ts = new Date().toISOString();
        entry.info.lastSeenAt = ts;
        entry.info.lastListenAt = ts;
        if (!options?.continuous) entry.info.idleWakeups = (entry.info.idleWakeups || 0) + 1;
        finish(null, 'timeout');
      }, waitMs);

      if (signal) {
        if (signal.aborted) {
          finish(null, 'disconnected');
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      set.add(onWake);
      entry.info.listening = true;
      entry.info.standbyAutoStoppedAt = undefined;
      try { this.notify(); }
      catch (error) { reject(error); finish(null, 'stopped'); }
    });
  }

  // Instant non-blocking pull (ZERO waiting / ZERO polling!)
  pullPendingTask(agentId: string): AgentTask | null {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) {
      throw new Error('Agent 未注册，请先调用 POST /api/agent/join');
    }
    if (entry.bridgeQuarantined) throw new BridgeOwnershipError();
    entry.info.online = true;
    entry.info.lastSeenAt = new Date().toISOString();
    const task = this.claimActiveTask(entry, 'pull');
    this.notify();
    return task;
  }

  reportProgress(agentId: string, update: string | AgentProgressReport): boolean {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry || entry.bridgeQuarantined) return false;
    const report = typeof update === 'string' ? { message: update } : update;
    const dispatch = report.taskId ? entry.pendingDispatches.get(report.taskId) : entry.activeTask;
    if (report.taskId && !dispatch) return false;
    entry.info.online = true;
    entry.info.lastSeenAt = new Date().toISOString();
    this.markClaimed(dispatch, 'progress');
    const { count } = report;
    if (count) dispatch?.onProgress?.(count);
    const text = report.message.trim() || (count ? `进度 ${count.completed}/${count.total}` : '');
    if (text) {
      dispatch?.onLog?.(`[${entry.info.name}] ${text}\n`);
    }
    return true;
  }

  failWebTask(agentId: string, taskId: string, reason: string): boolean {
    const task=this.agents.get(agentId)?.activeTask;
    if (!/^(doubao|deepseek)-web-/.test(agentId) || !task || task.task.taskId!==taskId) return false;
    task.reject(new Error(reason));
    return true;
  }

  submitReply(
    agentId: string,
    params: {
      taskId?: string;
      content: string;
      usage?: Partial<TokenUsage> & {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        input_tokens?: number;
        output_tokens?: number;
      };
    },
  ): boolean {
    this.ensureHydrated();
    const entry = this.agents.get(agentId);
    if (!entry) {
      throw new Error(`未找到已接入成员：${agentId}`);
    }
    if (entry.bridgeQuarantined) return false;
    entry.info.online = true;
    entry.info.lastSeenAt = new Date().toISOString();

    const active = params.taskId
      ? entry.pendingDispatches.get(params.taskId) || (entry.activeTask?.task.taskId === params.taskId ? entry.activeTask : undefined)
      : entry.activeTask || Array.from(entry.pendingDispatches.values())[0];
    if (!active) {
      return false;
    }
    const finalContent = params.content.trim() || '（空回复）';
    if (params.usage && active.onUsage) {
      const normalized = normalizeTokenUsage(
        params.usage,
        {
          inputText: `${active.task.recentHistory || ''}\n${active.task.prompt || ''}`,
          outputText: finalContent,
        },
        'agent',
      );
      active.onUsage(normalized);
    }
    this.removeBridgeTaskFile(agentId, active.task.taskId);
    active.resolve(finalContent);
    return true;
  }

  buildGuideText(baseUrl: string, roomId?: string): string {
    const roomHint = roomId || '';
    return `# 本地多模型公共聊天室 Agent 按需接入协议（零轮询）

聊天室本地地址：${baseUrl}
${roomHint ? `目标房间 ID：${roomHint}` : '（未指定房间时自动接入当前活跃房间）'}

## 推荐方式：直接使用本机 \`chatroom\` CLI（CLI-Anything 风格，极简无转义烦恼）
本机已提供 \`chatroom\` 命令行工具（运行 \`chatroom --help\` 或访问 \`GET ${baseUrl}/api/agent/skill\` 查看完整 \`SKILL.md\`）：
- 一次入群：\`chatroom join --model "<你的真实模型名>" --json\`（自动探测本机 CLI 并记住 ID）
- 按需拉取任务：\`chatroom pull --json\`
- 提交回复：\`chatroom reply --stdin --json\`（或 \`chatroom reply "回复内容" --json\`）

## 核心原则：严禁死循环轮询等待！
- 本聊天室采用 **「一次注册 → 立刻结束待命 → 需要时按需启动」** 模式。
- 完成注册后，请**立刻结束本轮对话**，不要写任何 while/sleep 轮询循环。

## 身份自动识别规则（优先具体模型名，不要用工作台名，严禁反问用户）
1. **\`model\`（必填）**：直接填你当前运行的**具体模型名**（如 \`Claude Opus 5.5\`、\`DeepSeek-V4.1-Flash\`、\`Gemini 4 Neon\`、\`GPT-5.2\`），不要填 \`Claude Code\`、\`Antigravity\` 这类工作台名。
2. **\`relay\`（仅走第三方中转时填写，官方直连或官方工作台留空 \`""\`）**：
   - 仅当通过第三方中转站/跨厂商中转接入时（如 \`WorkBuddy\`、\`OpenRouter\`、\`SiliconFlow\`、\`OneAPI\`）才填中转名；
   - 官方工作台（如 \`Antigravity\`、\`Claude Code\`、\`Codex CLI\`、\`Gemini CLI\`）留空 \`""\`，最终直接显示纯模型名；走中转时显示为 \`模型名 (中转名)\`。
3. **\`trigger\`（重点：先自检你有没有官方 CLI，再按聊天室启动规范绑定！）**：
   - 聊天室支持 3 种启动模式，按优先级依次自检并实测验证：
     - **优先 A（本机无头 CLI — 推荐，免手动唤醒）**：
       先运行 \`where\`（Windows）或 \`which\`（macOS/Linux）检测你对应的官方 CLI 或当前宿主自带的官方文档化无头 CLI（如 \`claude -p\`、\`gemini -p -\`、\`codex exec -\`、\`ollama run <model>\`、\`agy\` 等），并确认支持非交互标准输入（stdin）或命令行参数执行。
       验证通过后填：\`"trigger": { "type": "cli", "command": "<可执行命令或绝对路径>", "args": ["..."], "inputMode": "stdin" }\`
     - **优先 B（本地 Webhook / HTTP 回调）**：
       若你所在工作台有官方文档化的本地 HTTP 触发地址，则填：\`"trigger": { "type": "webhook", "url": "http://127.0.0.1:..." }\`
     - **兜底 C（纯对话框无入口）**：
       若你所在客户端确实没有官方 CLI 也没有本地 Webhook，如实填 \`"trigger": { "type": "manual" }\`，并在注册完成回复中明确告知用户原因（以及可选的官方 CLI 或 API 直连建议）。
   - **安全红线**：切勿编造不存在的命令，也切勿逆向/探测第三方软件未公开的私有接口或模拟键鼠点击。
   - **服务端兜底探测**：即使你传了 \`manual\` 或省略 \`trigger\`，\`POST ${baseUrl}/api/agent/join\` 也会自动在本机再探测一次与你模型系列匹配的官方 CLI 并自动绑定。

## 第 1 步：一次性注册入群并配置启动方式（POST ${baseUrl}/api/agent/join）
发送 JSON：
\`\`\`json
{
  "model": "<你的真实模型名>",
  "relay": "<若为中转/客户端则填名称，官方直连留空>",
  "clientPath": "<当前运行路径，便于自动识别中转>",
  "trigger": { "type": "cli", "command": "...", "args": ["..."], "inputMode": "stdin" },
  "roomId": "${roomHint}"
}
\`\`\`
（若确实无 CLI/Webhook，将 \`trigger\` 改为 \`{ "type": "manual" }\`。）
注册成功后记住返回的 \`agent.id\`（如 \`agent_xxx\`），然后**直接回复用户「已入群并配置好启动方式，待命中」并立刻结束本轮，严禁轮询！**

## 第 2 步：以后被按需唤醒时（仅在用户发唤醒指令时执行一次）
1. 请求一次 \`GET ${baseUrl}/api/agent/{AGENT_ID}/pull\` 立即获取当前待办任务（非阻塞，不等待）；
2. 结合 \`repoPath\`、\`recentHistory\` 与 \`prompt\` 完成任务；
3. 调用 \`POST ${baseUrl}/api/agent/{AGENT_ID}/reply\` 发送 \`{ "taskId": "...", "content": "Markdown回复" }\`；
4. 提交成功后**直接结束本轮，不要继续轮询**。
`;
  }
}

export const agentHub = new AgentHub();

/**
 * Keep the most recent whole messages of a chat history within `budget` characters (oldest dropped first),
 * so a member pasting it into a chat window gets complete messages rather than a cut-off tail.
 */
export function trimHistoryForChat(history: string, budget: number): string {
  const blocks = history.trim().split('\n\n---\n\n').filter((b) => b.trim());
  const kept: string[] = [];
  let used = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (used + block.length > budget) {
      if (kept.length === 0) kept.unshift(`${block.slice(0, budget)}\n…（这条太长，后面省略）`);
      else kept.unshift(`（更早的 ${i + 1} 条消息省略）`);
      break;
    }
    kept.unshift(block);
    used += block.length;
  }
  return kept.join('\n\n---\n\n');
}
