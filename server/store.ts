import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { InvalidRunSnapshot, readRunSnapshot, writeRunSnapshot } from './runSnapshot.js';
import { assertSafeFileName } from './fileNames.js';
import { DEFAULT_PROVIDERS } from '../shared/defaultProviders.js';
import { DEFAULT_WORKBENCH } from '../shared/defaultWorkbench.js';
import { cliCommandName, providerMemberName } from '../shared/providerModels.js';
import { DEFAULT_WORKFLOW } from '../shared/defaultWorkflow.js';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../shared/defaultWorkflowTemplates.js';
import type {
  ConnectedAgent,
  MemberQuotaConfig,
  MemberUsageRecord,
  ProviderConfig,
  TokenUsage,
  WorkbenchConfig,
  WorkbenchSnapshot,
  WorkflowDefinition,
  WorkflowPresetTemplate,
  WorkflowRun,
} from '../shared/types.js';
import { estimateTextTokens } from './tokenEstimator.js';
import {
  ProtectedProviderStorage,
  ProviderStorageError,
  readPlainProviders,
  writePlainProviders,
  type ProviderEncryption,
  type ProviderUpdate,
} from './providerStorage.js';

/** The app's data folder (for files other modules keep next to the data, e.g. generated MCP configs). */
export function dataDirPath(): string {
  return getDataDir();
}

function getDataDir(): string {
  return process.env.AGENT_WORKFLOW_DATA_DIR
    ? path.resolve(process.env.AGENT_WORKFLOW_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

function getPaths() {
  const dataDir = getDataDir();
  return {
    dataDir,
    runsDir: path.join(dataDir, 'runs'),
    providersFile: path.join(dataDir, 'providers.json'),
    workflowFile: path.join(dataDir, 'workflow.json'),
    workflowTemplatesFile: path.join(dataDir, 'workflow-templates.json'),
    agentsFile: path.join(dataDir, 'agents.json'),
    workbenchFile: path.join(dataDir, 'workbench.json'),
    usageFile: path.join(dataDir, 'usage.json'),
  };
}

export function loadWorkflowTemplates(): WorkflowPresetTemplate[] {
  ensureDirs();
  const { workflowTemplatesFile } = getPaths();
  let saved: WorkflowPresetTemplate[] = [];
  if (fs.existsSync(workflowTemplatesFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(workflowTemplatesFile, 'utf8')) as WorkflowPresetTemplate[];
      if (Array.isArray(parsed)) saved = parsed;
    } catch {
      saved = [];
    }
  }

  // Merge built-ins (preserve any user edits to built-in model assignments if saved, add missing built-ins)
  const byId = new Map(saved.map((t) => [t.id, t]));
  const merged: WorkflowPresetTemplate[] = [];
  for (const b of BUILTIN_WORKFLOW_TEMPLATES) {
    const existing = byId.get(b.id);
    if (existing) {
      merged.push({
        ...existing,
        category: existing.category || b.category,
        builtin: true,
      });
      byId.delete(b.id);
    } else {
      merged.push(structuredClone(b));
    }
  }
  for (const custom of byId.values()) {
    merged.push({ ...custom, category: custom.category || 'custom' });
  }
  if (!fs.existsSync(workflowTemplatesFile)) {
    saveWorkflowTemplates(merged);
  }
  return merged;
}

export function saveWorkflowTemplates(templates: WorkflowPresetTemplate[]): void {
  ensureDirs();
  fs.writeFileSync(
    getPaths().workflowTemplatesFile,
    JSON.stringify(templates, null, 2),
    'utf8',
  );
}

export function loadWorkbench(): WorkbenchConfig {
  ensureDirs();
  const { workbenchFile } = getPaths();
  if (!fs.existsSync(workbenchFile)) {
    const fresh = structuredClone(DEFAULT_WORKBENCH);
    saveWorkbench(fresh);
    return fresh;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(workbenchFile, 'utf8')) as Partial<WorkbenchConfig>;
    return {
      skills: Array.isArray(parsed.skills) ? parsed.skills : structuredClone(DEFAULT_WORKBENCH.skills),
      plugins: Array.isArray(parsed.plugins) ? parsed.plugins : structuredClone(DEFAULT_WORKBENCH.plugins),
      knowledge: Array.isArray(parsed.knowledge) ? parsed.knowledge : structuredClone(DEFAULT_WORKBENCH.knowledge),
      templates: Array.isArray(parsed.templates) ? parsed.templates : structuredClone(DEFAULT_WORKBENCH.templates),
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : structuredClone(DEFAULT_WORKBENCH.schedules),
    };
  } catch {
    return structuredClone(DEFAULT_WORKBENCH);
  }
}

export function saveWorkbench(config: WorkbenchConfig): void {
  ensureDirs();
  fs.writeFileSync(getPaths().workbenchFile, JSON.stringify(config, null, 2), 'utf8');
}

export function workbenchSnapshot(workbench = loadWorkbench()): WorkbenchSnapshot {
  const revision = createHash('sha256').update(JSON.stringify(workbench)).digest('hex');
  return { workbench, revision };
}

export function updateWorkbench(update: (current: WorkbenchConfig) => WorkbenchConfig): WorkbenchConfig {
  const current = loadWorkbench();
  const next = update(current);
  if (next !== current) saveWorkbench(next);
  return next;
}

export function loadSavedAgents(): ConnectedAgent[] {
  ensureDirs();
  const { agentsFile } = getPaths();
  if (!fs.existsSync(agentsFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(agentsFile, 'utf8')) as ConnectedAgent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveAgentsList(agents: ConnectedAgent[]): void {
  ensureDirs();
  fs.writeFileSync(getPaths().agentsFile, JSON.stringify(agents, null, 2), 'utf8');
}

export function loadMemberUsage(): Record<string, MemberUsageRecord> {
  ensureDirs();
  const { usageFile } = getPaths();
  if (fs.existsSync(usageFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(usageFile, 'utf8')) as Record<
        string,
        MemberUsageRecord
      >;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // fall through to rebuild
    }
  }

  // First-time backfill from existing saved runs so current members show historical estimates right away
  const backfilled: Record<string, MemberUsageRecord> = {};
  try {
    for (const run of listRuns()) {
      for (const msg of run.messages || []) {
        if (msg.role !== 'assistant' || msg.status !== 'done' || !msg.senderId) continue;
        const outTok = msg.usage?.outputTokens ?? estimateTextTokens(msg.content || '');
        const inTok = msg.usage?.inputTokens ?? Math.max(60, Math.round(outTok * 1.4));
        const total = msg.usage?.totalTokens ?? inTok + outTok;
        const isEst = msg.usage ? Boolean(msg.usage.estimated) : true;
        const cur = backfilled[msg.senderId] || {
          memberId: msg.senderId,
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          exactTokens: 0,
          estimatedTokens: 0,
        };
        cur.calls += 1;
        cur.inputTokens += inTok;
        cur.outputTokens += outTok;
        cur.totalTokens += total;
        if (isEst) cur.estimatedTokens += total;
        else cur.exactTokens += total;
        if (!cur.lastUsedAt || (msg.createdAt && msg.createdAt > cur.lastUsedAt)) {
          cur.lastUsedAt = msg.createdAt;
        }
        backfilled[msg.senderId] = cur;
      }
    }
  } catch {
    // ignore backfill errors
  }
  saveMemberUsage(backfilled);
  return backfilled;
}

export function saveMemberUsage(map: Record<string, MemberUsageRecord>): void {
  ensureDirs();
  fs.writeFileSync(getPaths().usageFile, JSON.stringify(map, null, 2), 'utf8');
}

/**
 * Members that share one login / quota: every member driving the same official CLI (claude, codex,
 * gemini, agy, ollama) is one subscription; API members and other commands stand alone.
 */
export function subscriptionKeyOf(p: Pick<ProviderConfig, 'id' | 'command' | 'connectionType'>): string {
  if (p.connectionType && p.connectionType !== 'cli') return `member:${p.id}`;
  const base = cliCommandName(p.command || '');
  return ['claude', 'codex', 'gemini', 'agy', 'ollama'].includes(base) ? `cli:${base}` : `member:${p.id}`;
}

/** Apply an official quota reading to every member of the same subscription. Returns the member ids updated. */
export function syncSubscriptionQuota(memberId: string, quota: Partial<MemberQuotaConfig>): string[] {
  const providers = loadProviders();
  const source = providers.find((p) => p.id === memberId);
  const key = source ? subscriptionKeyOf(source) : `member:${memberId}`;
  const ids = source ? providers.filter((p) => subscriptionKeyOf(p) === key).map((p) => p.id) : [memberId];
  for (const id of ids) updateMemberQuota(id, quota);
  return ids;
}

export function recordMemberUsage(memberId: string, usage: TokenUsage): MemberUsageRecord {
  const all = loadMemberUsage();
  const cur = all[memberId] || {
    memberId,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    exactTokens: 0,
    estimatedTokens: 0,
  };
  cur.calls += 1;
  cur.inputTokens += Math.max(0, Math.round(usage.inputTokens || 0));
  cur.outputTokens += Math.max(0, Math.round(usage.outputTokens || 0));
  const total = Math.max(0, Math.round(usage.totalTokens || 0));
  cur.totalTokens += total;
  if (usage.estimated) cur.estimatedTokens += total;
  else cur.exactTokens += total;
  if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd > 0) {
    cur.totalCostUsd = Number(((cur.totalCostUsd || 0) + usage.costUsd).toFixed(6));
  }
  if (usage.model) {
    cur.byModel ??= {};
    const m = (cur.byModel[usage.model] ??= { calls: 0, totalTokens: 0 });
    m.calls += 1;
    m.totalTokens += total;
    if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd > 0) {
      m.costUsd = Number(((m.costUsd || 0) + usage.costUsd).toFixed(6));
    }
  }
  if (cur.quota && typeof cur.quota.creditRemaining === 'number' && Number.isFinite(cur.quota.creditRemaining)) {
    const deduct =
      typeof usage.creditsUsed === 'number' && Number.isFinite(usage.creditsUsed) && usage.creditsUsed > 0
        ? usage.creditsUsed
        : typeof cur.quota.creditPerCall === 'number' && Number.isFinite(cur.quota.creditPerCall) && cur.quota.creditPerCall > 0
          ? cur.quota.creditPerCall
          : 0;
    if (deduct > 0) {
      cur.quota.creditRemaining = Math.max(0, Number((cur.quota.creditRemaining - deduct).toFixed(2)));
      cur.quota.updatedAt = new Date().toISOString();
    }
  }
  cur.lastUsedAt = new Date().toISOString();
  all[memberId] = cur;
  saveMemberUsage(all);
  return cur;
}

export function updateMemberQuota(
  memberId: string,
  quotaPatch: Partial<MemberQuotaConfig>,
): MemberUsageRecord {
  const all = loadMemberUsage();
  const cur = all[memberId] || {
    memberId,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    exactTokens: 0,
    estimatedTokens: 0,
  };
  const nextQuota: MemberQuotaConfig = {
    ...(cur.quota || {}),
    ...quotaPatch,
    updatedAt: new Date().toISOString(),
  };
  if (nextQuota.tokenLimit !== undefined && (!Number.isFinite(nextQuota.tokenLimit) || nextQuota.tokenLimit <= 0)) {
    delete nextQuota.tokenLimit;
  }
  if (nextQuota.callLimit !== undefined && (!Number.isFinite(nextQuota.callLimit) || nextQuota.callLimit <= 0)) {
    delete nextQuota.callLimit;
  }
  if (nextQuota.usedPercent !== undefined) {
    if (!Number.isFinite(nextQuota.usedPercent) || nextQuota.usedPercent < 0) {
      delete nextQuota.usedPercent;
    } else {
      nextQuota.usedPercent = Math.min(100, Math.max(0, Number(nextQuota.usedPercent.toFixed(1))));
    }
  }
  if (nextQuota.secondaryUsedPercent !== undefined) {
    if (!Number.isFinite(nextQuota.secondaryUsedPercent) || nextQuota.secondaryUsedPercent < 0) {
      delete nextQuota.secondaryUsedPercent;
    } else {
      nextQuota.secondaryUsedPercent = Math.min(100, Math.max(0, Number(nextQuota.secondaryUsedPercent.toFixed(1))));
    }
  }
  if (nextQuota.creditTotal !== undefined && (!Number.isFinite(nextQuota.creditTotal) || nextQuota.creditTotal <= 0)) {
    delete nextQuota.creditTotal;
  }
  if (nextQuota.creditRemaining !== undefined && (!Number.isFinite(nextQuota.creditRemaining) || nextQuota.creditRemaining < 0)) {
    delete nextQuota.creditRemaining;
  }
  if (nextQuota.creditPerCall !== undefined && (!Number.isFinite(nextQuota.creditPerCall) || nextQuota.creditPerCall <= 0)) {
    delete nextQuota.creditPerCall;
  }
  cur.quota = nextQuota;
  all[memberId] = cur;
  saveMemberUsage(all);
  return cur;
}

export function resetMemberUsage(memberId: string): MemberUsageRecord {
  const all = loadMemberUsage();
  const prevQuota = all[memberId]?.quota;
  const resetRec: MemberUsageRecord = {
    memberId,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    exactTokens: 0,
    estimatedTokens: 0,
    quota: prevQuota,
  };
  all[memberId] = resetRec;
  saveMemberUsage(all);
  return resetRec;
}

function ensureDirs(): void {
  fs.mkdirSync(getPaths().runsDir, { recursive: true });
}

let protectedProviderStorage: ProtectedProviderStorage | undefined;

/** Called in Electron's Windows main process after app readiness and before HTTP startup. */
export async function initializeProtectedProviders(dataDir: string, cipher: ProviderEncryption): Promise<void> {
  const file = path.resolve(dataDir, 'providers.json');
  if (protectedProviderStorage) throw new ProviderStorageError('Windows 模型安全存储已初始化。');
  protectedProviderStorage = await ProtectedProviderStorage.open(file, DEFAULT_PROVIDERS, cipher);
}

function providerStorageFor(file: string): ProtectedProviderStorage | undefined {
  if (protectedProviderStorage && protectedProviderStorage.file !== file) {
    throw new ProviderStorageError('模型配置目录与已初始化的 Windows 安全存储不一致，请重启桌面版。');
  }
  return protectedProviderStorage;
}

function migrateProviderCommands(list: ProviderConfig[]): ProviderConfig[] {
  const agy = DEFAULT_PROVIDERS.find((p) => p.id === 'gemini');
  const needsMigration = (p: ProviderConfig) =>
    p.id === 'gemini' && (!p.connectionType || p.connectionType === 'cli') &&
    p.command === 'gemini' && (p.installCmd || '').includes('@google/gemini-cli');
  if (!agy || !list.some(needsMigration)) return list;
  return list.map(p => needsMigration(p) ? {
    ...p,
    name: agy.name,
    subscriptionHint: agy.subscriptionHint,
    command: agy.command,
    args: [...agy.args],
    modelFlag: agy.modelFlag,
    installCmd: agy.installCmd,
    loginCmd: agy.loginCmd,
    docsHint: agy.docsHint,
  } : p);
}

function normalizeProviders(providers: ProviderConfig[]): ProviderConfig[] {
  return migrateProviderCommands(providers).map(p => ({ ...p, shortName: providerMemberName(p) }));
}

export function loadProviders(): ProviderConfig[] {
  ensureDirs();
  const file = getPaths().providersFile;
  const secure = providerStorageFor(file);
  if (secure) return normalizeProviders(secure.read());
  const { providers, raw } = readPlainProviders(file);
  const migrated = migrateProviderCommands(providers ?? structuredClone(DEFAULT_PROVIDERS));
  if (migrated !== providers) writePlainProviders(file, migrated, raw);
  return normalizeProviders(migrated);
}

/** Standalone/fixture writer. The desktop server must await updateProviders for encrypted persistence. */
export function saveProviders(providers: ProviderConfig[]): void {
  ensureDirs();
  const file = getPaths().providersFile;
  if (providerStorageFor(file)) throw new ProviderStorageError('Windows 模型安全存储需要等待配置更新完成。');
  const { raw } = readPlainProviders(file);
  writePlainProviders(file, providers, raw);
}

/** Make read/modify/commit one serialized operation in the encrypted profile. */
export async function updateProviders<T>(update: ProviderUpdate<T>): Promise<{ providers: ProviderConfig[]; value: T }> {
  ensureDirs();
  const file = getPaths().providersFile;
  const secure = providerStorageFor(file);
  const apply = (current: ProviderConfig[]) => {
    const { providers, value } = update(normalizeProviders(current));
    return { providers: normalizeProviders(providers), value };
  };
  if (secure) return secure.update(apply);
  const { providers: existing, raw } = readPlainProviders(file);
  const committed = apply(existing ?? structuredClone(DEFAULT_PROVIDERS));
  writePlainProviders(file, committed.providers, raw);
  return committed;
}

export function loadWorkflow(): WorkflowDefinition {
  ensureDirs();
  const { workflowFile } = getPaths();
  if (!fs.existsSync(workflowFile)) {
    saveWorkflow(DEFAULT_WORKFLOW);
    return structuredClone(DEFAULT_WORKFLOW);
  }
  try {
    const raw = fs.readFileSync(workflowFile, 'utf8');
    const parsed = JSON.parse(raw) as WorkflowDefinition;
    if (
      parsed &&
      Array.isArray(parsed.nodes) &&
      parsed.nodes.length > 0
    ) {
      return parsed;
    }
  } catch {
    // Fallback to defaults
  }
  const fresh = structuredClone(DEFAULT_WORKFLOW);
  saveWorkflow(fresh);
  return fresh;
}

export function saveWorkflow(workflow: WorkflowDefinition): void {
  ensureDirs();
  fs.writeFileSync(getPaths().workflowFile, JSON.stringify(workflow, null, 2), 'utf8');
}

export function resetWorkflow(): WorkflowDefinition {
  const def = structuredClone(DEFAULT_WORKFLOW);
  saveWorkflow(def);
  return def;
}

/** Run ids become folder names, so anything that is not a plain id must never reach the filesystem. */
export function isSafeRunId(runId: unknown): runId is string {
  return typeof runId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(runId);
}

export function getRunDir(runId: string): string {
  if (!isSafeRunId(runId)) throw new Error('非法的运行 ID');
  return path.join(getPaths().runsDir, runId);
}

export function saveRun(run: WorkflowRun): void {
  ensureDirs();
  const dir = getRunDir(run.id);
  fs.mkdirSync(dir, { recursive: true });
  writeRunSnapshot(dir, run);
}

export function saveArtifact(
  runId: string,
  filename: string,
  content: string,
): string {
  const artifactsDir = path.join(getRunDir(runId), 'artifacts');
  fs.mkdirSync(artifactsDir, { recursive: true });
  const base = path.basename(filename);
  assertSafeFileName(base, '产物文件名');
  const filePath = path.join(artifactsDir, base);
  fs.writeFileSync(filePath, content, 'utf8');
  return filePath;
}

export function getUploadsDir(runId: string): string {
  const dir = path.join(getRunDir(runId), 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function saveUploadedFile(
  runId: string,
  originalName: string,
  buffer: Buffer,
): { storedName: string; savedPath: string } {
  const dir = getUploadsDir(runId);
  const base = path.basename(originalName || 'file').replace(/[\\/:*?"<>|]+/g, '_');
  const stamp = Date.now().toString(36)+randomBytes(6).toString('hex');
  // the slice can cut a name right after a dot or space, which Windows then refuses
  const storedName = `${stamp}_${base}`.slice(0, 120).replace(/[. ]+$/, '') || `${stamp}_file`;
  const savedPath = path.join(dir, storedName);
  fs.writeFileSync(savedPath, buffer, {flag:'wx'});
  return { storedName, savedPath };
}

export function loadRun(runId: string): WorkflowRun | null {
  if (!isSafeRunId(runId)) return null;
  ensureDirs();
  return readRunSnapshot(getRunDir(runId), runId);
}

export function listRuns(): WorkflowRun[] {
  ensureDirs();
  const { runsDir } = getPaths();
  if (!fs.existsSync(runsDir)) return [];
  const entries = fs.readdirSync(runsDir, { withFileTypes: true });
  const runs: WorkflowRun[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const run = loadRun(entry.name);
      if (run) runs.push(run);
    } catch (err) {
      if (!(err instanceof InvalidRunSnapshot)) throw err;
      // One damaged room must not prevent access to healthy ones. Direct GET returns 409.
      console.warn('[rinne]', err.message);
    }
  }
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return runs;
}

export function deleteRun(runId: string): boolean {
  if (!isSafeRunId(runId)) return false;
  const dir = getRunDir(runId);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}
