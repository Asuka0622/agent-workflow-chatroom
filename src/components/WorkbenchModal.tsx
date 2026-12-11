import React, { useEffect, useRef, useState } from 'react';
import {
  Blocks,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  FileUp,
  FolderOpen,
  Globe,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  KnowledgeDoc,
  PluginKind,
  ScheduledTask,
  WorkbenchConfig,
  WorkbenchPlugin,
  WorkbenchSkill,
  WorkflowTemplate,
} from '../../shared/types';
import { buildFromCatalog, type McpCatalogEntry } from '../../shared/mcpCatalog';
import { api } from '../api';
import { useI18n } from '../i18n';
import { ExtensionBrandIcon, officialPluginIcon } from './ExtensionBrandIcon';
import {
  ExtensionCenterHeader,
  ExtensionCenterNavigation,
  ExtensionDirectory,
  matchesExtension,
  needsMcpSetup,
  pluginExtensionKind,
  type ExtensionAddAction,
  type ExtensionFilter,
  type ExtensionKind,
  type ExtensionScope,
  type LocalPluginKind,
} from './ExtensionCenter';
import { McpAddPanel } from './McpAddPanel';

export type WorkbenchModalTab = 'extensions' | 'installed' | 'knowledge' | 'automation';

type WorkbenchPage = Exclude<WorkbenchModalTab, 'installed'>;
type PluginEditor = { kind: 'plugin'; pluginKind?: LocalPluginKind } | { kind: 'mcp'; entry?: McpCatalogEntry };

export interface WorkbenchMemberOption {
  id: string;
  name: string;
  color?: string;
}

export type WorkbenchSaveResult = { ok: true } | { ok: false; error: string };

interface WorkbenchModalProps {
  workbench: WorkbenchConfig;
  initialTab: WorkbenchModalTab;
  repoPath: string;
  activeRoomId: string;
  members?: WorkbenchMemberOption[];
  onClose: () => void;
  onSaveWorkbench: (next: WorkbenchConfig, toastMsg?: string) => Promise<WorkbenchSaveResult>;
  onTestPlugin: (pluginId: string) => Promise<void>;
  onRunSchedule: (scheduleId: string) => Promise<void>;
  onInsertPrompt: (text: string, mode?: 'chat' | 'workflow', sendImmediately?: boolean) => void;
}

const PLUGIN_SHORT_KIND: Record<PluginKind, string> = {
  mcp_stdio: 'MCP',
  mcp_http: 'MCP',
  cli_tool: '工具',
  webhook: 'Webhook',
};

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function parseLocalSkillFileText(
  rawText: string,
  fileName: string,
): Array<{ name: string; description: string; prompt: string; trigger?: string }> {
  const trimmed = (rawText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];
  const baseName = fileName.replace(/\.(md|mdc|txt|json)$/i, '').trim() || '外部技能';

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { skills?: unknown[] }).skills)
          ? (parsed as { skills: unknown[] }).skills
          : [parsed];
      const out: Array<{ name: string; description: string; prompt: string; trigger?: string }> = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const prompt = String(obj.prompt || obj.content || obj.instructions || '').trim();
        if (!prompt) continue;
        out.push({
          name: String(obj.name || obj.title || baseName).trim(),
          description: String(obj.description || '').trim() || prompt.slice(0, 80),
          prompt: prompt.slice(0, 12000),
          trigger: typeof obj.trigger === 'string' && obj.trigger.trim() ? obj.trigger.trim() : undefined,
        });
      }
      if (out.length > 0) return out;
    } catch {
      // fall back to Markdown
    }
  }

  let name = baseName;
  let description = '';
  let trigger: string | undefined;
  let body = trimmed;

  const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fmLines = fmMatch[1].split(/\r?\n/);
    body = fmMatch[2].trim();
    let currentKey = '';
    const fmMap: Record<string, string> = {};
    for (const line of fmLines) {
      const keyMatch = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
      if (keyMatch && !line.startsWith(' ') && !line.startsWith('\t')) {
        currentKey = keyMatch[1].toLowerCase();
        const rawVal = keyMatch[2].trim();
        fmMap[currentKey] =
          rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-'
            ? ''
            : rawVal.replace(/^['"]|['"]$/g, '');
      } else if (currentKey && (line.startsWith(' ') || line.startsWith('\t'))) {
        fmMap[currentKey] = `${fmMap[currentKey] ? `${fmMap[currentKey]} ` : ''}${line.trim()}`;
      }
    }
    if (fmMap.name) name = fmMap.name.trim();
    if (fmMap.description) description = fmMap.description.trim();
    if (fmMap.trigger) trigger = fmMap.trigger.trim();
  }

  if (!name || /^skill$/i.test(name)) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1?.[1]?.trim()) name = h1[1].trim().slice(0, 60);
  }
  if (!description) {
    const firstPara = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('---'));
    description = (firstPara || '外部文件导入技能').slice(0, 120);
  }
  const finalPrompt = (body || trimmed).slice(0, 12000);
  return finalPrompt ? [{ name, description, prompt: finalPrompt, trigger }] : [];
}

function formatInterval(minutes: number): string {
  if (minutes < 60) return `每 ${minutes} 分钟`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days === 1 ? '每天' : `每 ${days} 天`;
  }
  if (minutes % 60 === 0) return `每 ${minutes / 60} 小时`;
  return `每 ${minutes} 分钟`;
}

const PillSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  title?: string;
}> = ({ checked, onChange, title }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    title={title}
    className={`pill-switch ${checked ? 'on' : ''}`}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
  >
    <span className="pill-switch-thumb" />
  </button>
);

export const WorkbenchModal: React.FC<WorkbenchModalProps> = ({
  workbench,
  initialTab,
  repoPath,
  members = [],
  onClose,
  onSaveWorkbench,
  onTestPlugin,
  onRunSchedule,
  onInsertPrompt,
}) => {
  const { tr } = useI18n();
  const [tab, setTab] = useState<WorkbenchPage>(initialTab === 'installed' ? 'extensions' : initialTab);
  const [extensionScope, setExtensionScope] = useState<ExtensionScope>(initialTab === 'installed' ? 'installed' : 'catalog');
  const [extensionFilter, setExtensionFilter] = useState<ExtensionFilter>('all');
  const [extensionQuery, setExtensionQuery] = useState('');
  const [pluginEditor, setPluginEditor] = useState<PluginEditor | null>(null);
  const [extensionBusy, setExtensionBusy] = useState(false);
  const [extensionSavedPulse, setExtensionSavedPulse] = useState(0);
  const [extensionError, setExtensionError] = useState('');
  const extensionOperation = useRef(false);
  const extensionDialogRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLFieldSetElement>(null);
  const [autoSubTab, setAutoSubTab] = useState<'templates' | 'schedules'>('templates');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [testingId, setTestingId] = useState('');
  const [runningSchedId, setRunningSchedId] = useState('');

  // Add-form toggles (only 1 open at a time, super clean!)
  const [showAddForm, setShowAddForm] = useState(false);

  // Skill fields
  const [skillName, setSkillName] = useState('');
  const [skillTrigger, setSkillTrigger] = useState('');
  const [skillPrompt, setSkillPrompt] = useState('');
  const [skillAutoInject, setSkillAutoInject] = useState(false);
  const [skillTargetIds, setSkillTargetIds] = useState<string[]>([]);

  // External Skill Import drawer state
  const [showSkillImport, setShowSkillImport] = useState(false);
  const [skillImportMode, setSkillImportMode] = useState<'scan' | 'file' | 'url'>('scan');
  const [importAutoInject, setImportAutoInject] = useState(true);
  const [importTargetIds, setImportTargetIds] = useState<string[]>([]);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverErr, setDiscoverErr] = useState('');
  const [customScanDir, setCustomScanDir] = useState('');
  const [discoveredSkills, setDiscoveredSkills] = useState<
    Array<{
      key: string;
      name: string;
      description: string;
      prompt: string;
      trigger?: string;
      source: string;
      filePath: string;
    }>
  >([]);
  const [selectedDiscoverKeys, setSelectedDiscoverKeys] = useState<string[]>([]);
  const [skillUrlInput, setSkillUrlInput] = useState('');
  const [skillUrlBusy, setSkillUrlBusy] = useState(false);
  const [skillUrlErr, setSkillUrlErr] = useState('');
  const skillFileInputRef = useRef<HTMLInputElement | null>(null);

  // Knowledge fields
  const [docTitle, setDocTitle] = useState('');
  const [docContent, setDocContent] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Template / Schedule fields
  const [tplName, setTplName] = useState('');
  const [tplMode, setTplMode] = useState<'chat' | 'workflow'>('chat');
  const [tplPrompt, setTplPrompt] = useState('');
  const [schedName, setSchedName] = useState('');
  const [schedInterval, setSchedInterval] = useState(60);
  const [schedPrompt, setSchedPrompt] = useState('');

  const closeEditors = () => {
    setShowAddForm(false);
    setShowSkillImport(false);
    setPluginEditor(null);
    setExtensionError('');
  };

  const switchTab = (next: WorkbenchPage) => {
    setTab(next);
    closeEditors();
    setExpandedId(null);
  };

  const showExtensions = tab === 'extensions';
  useEffect(() => {
    const dialog = extensionDialogRef.current;
    if (!showExtensions || !dialog) return;
    const previousFocus = document.activeElement;
    const keepFocusInside = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target)) dialog.focus({ preventScroll: true });
    };
    dialog.focus({ preventScroll: true });
    document.addEventListener('focusin', keepFocusInside);
    return () => {
      document.removeEventListener('focusin', keepFocusInside);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [showExtensions]);

  const handleExtensionKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;

    const dialog = event.currentTarget;
    const tabbable = Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]',
    )).filter((element) => element.tabIndex >= 0
      && !element.matches(':disabled')
      && !element.closest('[inert], [hidden], [aria-hidden="true"]')
      && element.getClientRects().length > 0
      && getComputedStyle(element).visibility === 'visible');
    const first = tabbable[0];
    const last = tabbable[tabbable.length - 1];
    const active = document.activeElement;
    if (active !== (event.shiftKey ? first : last) && tabbable.some((element) => element === active)) return;
    event.preventDefault();
    ((event.shiftKey ? last : first) ?? dialog).focus();
  };

  const editorOpen = showAddForm || showSkillImport || pluginEditor !== null;
  const showInstalled = showExtensions && !editorOpen && extensionScope === 'installed';
  const filterQuery = extensionQuery.trim().toLowerCase();
  const installedSkills = showInstalled && (extensionFilter === 'all' || extensionFilter === 'skill')
    ? workbench.skills.filter((skill) => matchesExtension(filterQuery, skill.name, skill.trigger, skill.description, skill.category))
    : [];
  const installedPlugins = showInstalled
    ? workbench.plugins.filter((plugin) => (extensionFilter === 'all' || pluginExtensionKind(plugin.kind) === extensionFilter)
      && matchesExtension(filterQuery, plugin.name, plugin.description, plugin.command, plugin.source))
    : [];

  const openExtensionView = (scope: ExtensionScope, filter: ExtensionFilter, query = extensionQuery, itemId: string | null = null) => {
    closeEditors();
    setExtensionScope(scope);
    setExtensionFilter(filter);
    setExtensionQuery(query);
    setExpandedId(itemId);
    contentRef.current?.scrollTo({ top: 0 });
  };

  const performExtensionOperation = async (perform: () => Promise<void>) => {
    if (extensionOperation.current) return false;
    extensionOperation.current = true;
    setExtensionBusy(true);
    setExtensionError('');
    try {
      await perform();
      return true;
    } catch (error) {
      setExtensionError(error instanceof Error ? error.message : tr('操作失败，请重试。', 'The operation failed. Try again.'));
      return false;
    } finally {
      extensionOperation.current = false;
      setExtensionBusy(false);
    }
  };

  const saveExtension = (next: WorkbenchConfig, message?: string) =>
    performExtensionOperation(async () => {
      const result = await onSaveWorkbench(next, message);
      if (!result.ok) throw new Error(result.error);
    });

  const saveAddedExtension = async (next: WorkbenchConfig, message?: string) => {
    const saved = await saveExtension(next, message);
    if (saved) setExtensionSavedPulse((pulse) => pulse + 1);
    return saved;
  };

  const openPluginEditor = (editor: PluginEditor) => {
    closeEditors();
    setPluginEditor(editor);
    contentRef.current?.scrollTo({ top: 0 });
  };

  const finishExtension = (kind: ExtensionKind) => openExtensionView('installed', kind, '');

  const installSkillPreset = (skill: WorkbenchSkill) =>
    saveAddedExtension(
      { ...workbench, skills: [{ ...skill, updatedAt: new Date().toISOString() }, ...workbench.skills] },
      tr(`已添加「${skill.name}」`, `Added "${skill.name}"`),
    );

  const installPluginPreset = (plugin: WorkbenchPlugin) =>
    saveAddedExtension(
      { ...workbench, plugins: [{ ...plugin, updatedAt: new Date().toISOString() }, ...workbench.plugins] },
      tr(`已添加「${plugin.name}」`, `Added "${plugin.name}"`),
    );

  const addDirectoryMcp = (entry: McpCatalogEntry) => {
    if (needsMcpSetup(entry)) {
      openPluginEditor({ kind: 'mcp', entry });
      return;
    }
    const { command, args, url, env, headers } = buildFromCatalog(entry, {});
    void installPluginPreset({
      id: makeId('plugin'), name: entry.name, kind: entry.kind, description: entry.description,
      enabled: true, source: entry.id, command, args, url, env, headers, updatedAt: '',
    });
  };

  const runDiscoverLocalSkills = async (dirOverride?: string) => {
    setDiscoverBusy(true);
    setDiscoverErr('');
    try {
      const targetDir = dirOverride !== undefined ? dirOverride : customScanDir.trim();
      const res = await api.discoverLocalSkills(repoPath, targetDir || undefined);
      setDiscoveredSkills(res.skills);
      setSelectedDiscoverKeys([]);
    } catch (err) {
      setDiscoverErr(err instanceof Error ? err.message : '扫描本机 Skill 目录失败');
      setDiscoveredSkills([]);
    } finally {
      setDiscoverBusy(false);
    }
  };

  const openExtensionAdd = (action: ExtensionAddAction) => {
    if (action === 'mcp' || action === 'plugin') {
      openPluginEditor({ kind: action });
      return;
    }
    closeEditors();
    contentRef.current?.scrollTo({ top: 0 });
    if (action === 'skill') {
      setShowAddForm(true);
    } else {
      setShowSkillImport(true);
      if (skillImportMode === 'scan' && discoveredSkills.length === 0) void runDiscoverLocalSkills();
    }
  };

  const commitImportedSkills = async (
    items: Array<{ name: string; description: string; prompt: string; trigger?: string }>,
    label: string,
  ) => {
    if (items.length === 0) return false;
    const now = new Date().toISOString();
    const created: WorkbenchSkill[] = items.map((item) => ({
      id: makeId('skill'),
      name: item.name.trim() || '外部技能',
      trigger: item.trigger?.trim() || '',
      description: item.description.trim() || '外部导入技能',
      prompt: item.prompt.trim().slice(0, 12000),
      autoInject: importAutoInject,
      enabled: true,
      targetMemberIds: importTargetIds.length > 0 ? [...importTargetIds] : undefined,
      updatedAt: now,
    }));
    const saved = await saveAddedExtension(
      { ...workbench, skills: [...created, ...workbench.skills] },
      `${label}（共 ${created.length} 个 Skill）`,
    );
    if (!saved) return false;
    setSelectedDiscoverKeys([]);
    finishExtension('skill');
    return true;
  };

  const handleImportDiscovered = async () => {
    const picked = discoveredSkills.filter((s) => selectedDiscoverKeys.includes(s.key));
    if (picked.length === 0) return;
    await commitImportedSkills(picked, '已从本机导入');
  };

  const handleUploadSkillFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    const parsedAll: Array<{ name: string; description: string; prompt: string; trigger?: string }> = [];
    for (const file of files) {
      const text = await file.text();
      parsedAll.push(...parseLocalSkillFileText(text, file.name));
    }
    if (parsedAll.length === 0) {
      setSkillUrlErr('所选文件中未解析出有效内容');
      return;
    }
    await commitImportedSkills(parsedAll, '已从文件导入');
  };

  const handleImportSkillFromUrl = async () => {
    const u = skillUrlInput.trim();
    if (!u) return;
    setSkillUrlBusy(true);
    setSkillUrlErr('');
    try {
      const res = await api.importSkillsFromUrl(u);
      if (await commitImportedSkills(res.skills, '已从链接导入')) setSkillUrlInput('');
    } catch (err) {
      setSkillUrlErr(err instanceof Error ? err.message : '拉取链接失败');
    } finally {
      setSkillUrlBusy(false);
    }
  };

  const formatSkillScope = (targetIds?: string[]): string => {
    if (!targetIds || targetIds.length === 0) return '';
    const matchedNames = targetIds
      .map((id) => members.find((m) => m.id === id)?.name)
      .filter((n): n is string => Boolean(n));
    if (matchedNames.length === 0) return `仅 ${targetIds.length} 位成员`;
    if (matchedNames.length <= 2) return `仅 ${matchedNames.join(' · ')}`;
    return `仅 ${matchedNames[0]} 等 ${matchedNames.length} 位`;
  };

  const toggleSkillTarget = (skill: WorkbenchSkill, memberId: string) => {
    const cur = Array.isArray(skill.targetMemberIds) ? skill.targetMemberIds : [];
    const nextIds = cur.includes(memberId)
      ? cur.filter((id) => id !== memberId)
      : [...cur, memberId];
    const skills = workbench.skills.map((x) =>
      x.id === skill.id
        ? {
            ...x,
            targetMemberIds: nextIds.length > 0 ? nextIds : undefined,
            updatedAt: new Date().toISOString(),
          }
        : x,
    );
    void saveExtension({ ...workbench, skills });
  };

  const clearSkillTargets = (skill: WorkbenchSkill) => {
    const skills = workbench.skills.map((x) =>
      x.id === skill.id
        ? { ...x, targetMemberIds: undefined, updatedAt: new Date().toISOString() }
        : x,
    );
    void saveExtension({ ...workbench, skills });
  };

  const handleAddSkill = async () => {
    if (!skillName.trim() || !skillPrompt.trim()) return;
    const scopeDesc =
      skillTargetIds.length > 0
        ? `仅对 ${skillTargetIds.length} 位指定成员生效`
        : skillAutoInject
          ? '自动附加到全部成员对话'
          : '快捷调用指令';
    const item: WorkbenchSkill = {
      id: makeId('skill'),
      name: skillName.trim(),
      trigger: skillTrigger.trim(),
      description: scopeDesc,
      prompt: skillPrompt.trim(),
      autoInject: skillAutoInject,
      enabled: true,
      targetMemberIds: skillTargetIds.length > 0 ? [...skillTargetIds] : undefined,
      updatedAt: new Date().toISOString(),
    };
    const saved = await saveAddedExtension(
      { ...workbench, skills: [item, ...workbench.skills] },
      `已添加「${item.name}」`,
    );
    if (!saved) return;
    setSkillName('');
    setSkillTrigger('');
    setSkillPrompt('');
    setSkillAutoInject(false);
    setSkillTargetIds([]);
    finishExtension('skill');
  };

  const handleAddDoc = async () => {
    if (!docTitle.trim() || !docContent.trim()) return;
    const item: KnowledgeDoc = {
      id: makeId('kb'),
      title: docTitle.trim(),
      content: docContent.trim(),
      pinned: true,
      source: 'manual',
      updatedAt: new Date().toISOString(),
    };
    const saved = await onSaveWorkbench(
      { ...workbench, knowledge: [item, ...workbench.knowledge] },
      `已保存「${item.title}」`,
    );
    if (!saved.ok) return;
    setDocTitle('');
    setDocContent('');
    setShowAddForm(false);
  };

  const handleUploadDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    if (!text.trim()) return;
    const item: KnowledgeDoc = {
      id: makeId('kb'),
      title: file.name,
      content: text.slice(0, 20000),
      pinned: true,
      source: 'file',
      updatedAt: new Date().toISOString(),
    };
    await onSaveWorkbench(
      { ...workbench, knowledge: [item, ...workbench.knowledge] },
      `已导入「${file.name}」`,
    );
  };

  const handleAddTemplate = async () => {
    if (!tplName.trim() || !tplPrompt.trim()) return;
    const item: WorkflowTemplate = {
      id: makeId('tpl'),
      name: tplName.trim(),
      description: tplMode === 'workflow' ? '板块流程' : '群聊模板',
      mode: tplMode,
      prompt: tplPrompt.trim(),
      updatedAt: new Date().toISOString(),
    };
    const saved = await onSaveWorkbench(
      { ...workbench, templates: [item, ...workbench.templates] },
      `已保存「${item.name}」`,
    );
    if (!saved.ok) return;
    setTplName('');
    setTplPrompt('');
    setShowAddForm(false);
  };

  const handleAddSchedule = async () => {
    if (!schedName.trim() || !schedPrompt.trim()) return;
    const interval = Math.max(1, Number(schedInterval) || 60);
    const item: ScheduledTask = {
      id: makeId('sched'),
      name: schedName.trim(),
      enabled: true,
      intervalMinutes: interval,
      mode: 'chat',
      prompt: schedPrompt.trim(),
      nextRunAt: new Date(Date.now() + interval * 60_000).toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const saved = await onSaveWorkbench(
      { ...workbench, schedules: [item, ...workbench.schedules] },
      `已创建定时任务「${item.name}」`,
    );
    if (!saved.ok) return;
    setSchedName('');
    setSchedPrompt('');
    setSchedInterval(60);
    setShowAddForm(false);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={extensionDialogRef}
        className={showExtensions ? 'modal extension-center' : 'modal wb-modal-clean'}
        role="dialog"
        aria-modal="true"
        tabIndex={showExtensions ? -1 : undefined}
        aria-labelledby={showExtensions ? 'extension-center-title' : undefined}
        aria-label={showExtensions ? undefined : tr('工作台', 'Workbench')}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={showExtensions ? handleExtensionKeyDown : undefined}
      >
        {showExtensions ? (
          <>
            <ExtensionCenterHeader
              query={extensionQuery}
              onQueryChange={setExtensionQuery}
              onAdd={openExtensionAdd}
              onClose={onClose}
              busy={extensionBusy}
              savedPulse={extensionSavedPulse}
            />
            <ExtensionCenterNavigation
              scope={extensionScope}
              filter={extensionFilter}
              onScopeChange={(scope) => openExtensionView(scope, extensionFilter)}
              onFilterChange={(filter) => openExtensionView(extensionScope, filter)}
            />
          </>
        ) : (
          <>
        <div className="wb-clean-header">
          <div className="wb-seg-nav">
            <button
              type="button"
              onClick={() => switchTab('extensions')}
            >
              <Blocks size={13} />
              <span>{tr('扩展中心', 'Extensions')}</span>
            </button>
            <button
              type="button"
              className={tab === 'knowledge' ? 'active' : ''}
              onClick={() => switchTab('knowledge')}
            >
              <BookOpen size={13} />
              <span>{tr('资料库', 'Knowledge')}</span>
            </button>
            <button
              type="button"
              className={tab === 'automation' ? 'active' : ''}
              onClick={() => switchTab('automation')}
            >
              <Clock size={13} />
              <span>{tr('模板与定时', 'Templates & Cron')}</span>
            </button>
          </div>
          <button type="button" className="mini-icon-btn" onClick={onClose} title={tr('关闭', 'Close')}>
            <X size={16} />
          </button>
        </div>

        <div className="wb-clean-toolbar">
          {tab === 'automation' ? (
            <div className="studio-segmented">
              <button
                type="button"
                className={autoSubTab === 'templates' ? 'active' : ''}
                onClick={() => {
                  setAutoSubTab('templates');
                  setShowAddForm(false);
                }}
              >
                {tr('快捷模板', 'Templates')} ({workbench.templates.length})
              </button>
              <button
                type="button"
                className={autoSubTab === 'schedules' ? 'active' : ''}
                onClick={() => {
                  setAutoSubTab('schedules');
                  setShowAddForm(false);
                }}
              >
                {tr('定时任务', 'Schedules')} ({workbench.schedules.length})
              </button>
            </div>
          ) : (
            <span className="wb-toolbar-hint">
              {tab === 'knowledge' && tr('开启开关后自动共享给所有模型，也支持直接拖文件进聊天框', 'Pinned docs are shared with all models automatically')}
            </span>
          )}

          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {tab === 'knowledge' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".md,.txt,.json,.yaml,.yml,.ts,.js,.py,.csv"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleUploadDoc(e)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileUp size={13} />
                  {tr('导入文件', 'Import File')}
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn-ink btn-sm"
              onClick={() => {
                setShowAddForm((v) => !v);
                setShowSkillImport(false);
              }}
            >
              <Plus size={13} />
              {tr('添加', 'Add')}
            </button>
          </div>
        </div>
          </>
        )}

        <fieldset
          ref={contentRef}
          className={showExtensions ? 'modal-body wb-clean-body wb-content-controls extension-content' : 'modal-body wb-clean-body wb-content-controls'}
          disabled={showExtensions && extensionBusy}
        >
          {showExtensions && extensionError && <p className="extension-error" role="alert">{extensionError}</p>}
          {showExtensions && !editorOpen && extensionScope === 'catalog' && (
            <ExtensionDirectory
              workbench={workbench}
              filter={extensionFilter}
              query={filterQuery}
              busy={extensionBusy}
              onFilterChange={(filter) => openExtensionView('catalog', filter)}
              onManage={(kind, id, name) => openExtensionView('installed', kind, name, id)}
              onInstallSkill={(skill) => void installSkillPreset(skill)}
              onInstallPlugin={(plugin) => void installPluginPreset(plugin)}
              onConfigureWebhook={() => openPluginEditor({ kind: 'plugin', pluginKind: 'webhook' })}
              onAddMcp={addDirectoryMcp}
            />
          )}
          {/* ===== INLINE COMPACT ADD DRAWERS ===== */}
          {showExtensions && showSkillImport && (
            <div className="wb-inline-drawer">
              <div className="extension-editor-title"><h2>{tr('导入 Skill', 'Import skill')}</h2></div>
              <input
                ref={skillFileInputRef}
                type="file"
                multiple
                accept=".md,.mdc,.txt,.json"
                hidden
                onChange={(e) => void handleUploadSkillFiles(e)}
              />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div className="studio-segmented">
                  <button
                    type="button"
                    className={skillImportMode === 'scan' ? 'active' : ''}
                    onClick={() => {
                      setSkillImportMode('scan');
                      if (discoveredSkills.length === 0) void runDiscoverLocalSkills();
                    }}
                  >
                    {tr('扫描本机', 'Scan Local')}
                  </button>
                  <button
                    type="button"
                    className={skillImportMode === 'file' ? 'active' : ''}
                    onClick={() => setSkillImportMode('file')}
                  >
                    {tr('导入文件', 'From File')}
                  </button>
                  <button
                    type="button"
                    className={skillImportMode === 'url' ? 'active' : ''}
                    onClick={() => setSkillImportMode('url')}
                  >
                    {tr('链接导入', 'From URL')}
                  </button>
                </div>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => setShowSkillImport(false)}
                >
                  <X size={14} />
                </button>
              </div>

              {skillImportMode === 'scan' && (
                <div>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="留空自动扫描 ~/.agents / ~/.claude / ~/.codex / Cursor / 当前项目，或填自定义目录"
                      value={customScanDir}
                      onChange={(e) => setCustomScanDir(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void runDiscoverLocalSkills();
                      }}
                    />
                    {window.desktopApi?.isDesktop && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        title="选择本地目录"
                        onClick={async () => {
                          const picked = await window.desktopApi?.pickFolder(customScanDir || repoPath);
                          if (picked) {
                            setCustomScanDir(picked);
                            void runDiscoverLocalSkills(picked);
                          }
                        }}
                      >
                        <FolderOpen size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={discoverBusy}
                      onClick={() => void runDiscoverLocalSkills()}
                    >
                      {discoverBusy ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
                      扫描
                    </button>
                  </div>

                  {discoverErr && (
                    <div className="wb-test-output fail" style={{ marginBottom: 8 }}>
                      {discoverErr}
                    </div>
                  )}

                  {discoverBusy ? (
                    <div className="wb-discover-empty">正在扫描本机 Skill 目录…</div>
                  ) : discoveredSkills.length === 0 ? (
                    <div className="wb-discover-empty">
                      未在默认路径发现 <code>SKILL.md</code> / <code>.mdc</code>，可输入自定义目录扫描，或切到「导入文件 / 链接导入」。
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
                        <span>发现 {discoveredSkills.length} 个本机 Skill（勾选后一键导入）</span>
                        <button
                          type="button"
                          className="wb-ghost-action"
                          onClick={() => {
                            const existingNames = new Set(workbench.skills.map((x) => x.name.toLowerCase()));
                            const freshKeys = discoveredSkills
                              .filter((s) => !existingNames.has(s.name.toLowerCase()))
                              .map((s) => s.key);
                            setSelectedDiscoverKeys(
                              freshKeys.length > 0 ? freshKeys : discoveredSkills.map((s) => s.key),
                            );
                          }}
                        >
                          全选未导入
                        </button>
                      </div>
                      <div className="wb-discover-list">
                        {discoveredSkills.map((item) => {
                          const checked = selectedDiscoverKeys.includes(item.key);
                          const alreadyAdded = workbench.skills.some(
                            (x) => x.name.toLowerCase() === item.name.toLowerCase(),
                          );
                          return (
                            <label
                              key={item.key}
                              className={`wb-discover-item ${checked ? 'is-picked' : ''}`}
                              title={item.filePath}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  setSelectedDiscoverKeys((prev) =>
                                    e.target.checked
                                      ? [...prev, item.key]
                                      : prev.filter((k) => k !== item.key),
                                  );
                                }}
                              />
                              <div className="wb-discover-body">
                                <div className="wb-row-title-line">
                                  <span className="wb-row-title" style={{ fontSize: 12.5 }}>{item.name}</span>
                                  <span className="wb-mini-tag">{item.source}</span>
                                  {alreadyAdded && <span className="wb-mini-tag accent">已导入</span>}
                                </div>
                                <div className="wb-row-sub">{item.description}</div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}

              {skillImportMode === 'file' && (
                <div className="wb-file-drop-box">
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    支持一次选择多个 <code>SKILL.md</code> / <code>.md</code> / <code>.mdc</code> / <code>.txt</code> / <code>.json</code>，自动解析 YAML 名称与描述。
                  </div>
                  <button
                    type="button"
                    className="btn btn-ink btn-sm"
                    onClick={() => skillFileInputRef.current?.click()}
                  >
                    <FileUp size={13} />
                    选择本地 Skill 文件…
                  </button>
                </div>
              )}

              {skillImportMode === 'url' && (
                <div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="粘贴 GitHub SKILL.md 链接或 Raw Markdown URL，如 https://github.com/.../SKILL.md"
                      value={skillUrlInput}
                      onChange={(e) => setSkillUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !skillUrlBusy) void handleImportSkillFromUrl();
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-ink btn-sm"
                      style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                      disabled={skillUrlBusy || !skillUrlInput.trim()}
                      onClick={() => void handleImportSkillFromUrl()}
                    >
                      {skillUrlBusy ? <Loader2 size={12} className="spin" /> : <Globe size={12} />}
                      {skillUrlBusy ? '拉取中…' : '拉取并导入'}
                    </button>
                  </div>
                  {skillUrlErr && (
                    <div className="wb-test-output fail" style={{ marginTop: 8 }}>
                      {skillUrlErr}
                    </div>
                  )}
                </div>
              )}

              {/* Shared Scope + Auto-Inject Options for Imported Skills */}
              {members.length > 0 && (
                <div className="wb-scope-row">
                  <span className="wb-scope-label">导入生效成员：</span>
                  <div className="wb-scope-chips">
                    <button
                      type="button"
                      className={`wb-scope-chip ${importTargetIds.length === 0 ? 'active' : ''}`}
                      onClick={() => setImportTargetIds([])}
                    >
                      全部成员
                    </button>
                    {members.map((m) => {
                      const picked = importTargetIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`wb-scope-chip ${picked ? 'active' : ''}`}
                          onClick={() =>
                            setImportTargetIds((prev) =>
                              prev.includes(m.id)
                                ? prev.filter((id) => id !== m.id)
                                : [...prev, m.id],
                            )
                          }
                        >
                          <span
                            className="wb-scope-dot"
                            style={{ background: m.color || '#64748b' }}
                          />
                          <span>{m.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="wb-create-foot">
                <label className="wb-check">
                  <input
                    type="checkbox"
                    checked={importAutoInject}
                    onChange={(e) => setImportAutoInject(e.target.checked)}
                  />
                  <span>
                    {importTargetIds.length > 0
                      ? `导入后自动生效（仅所选 ${importTargetIds.length} 位成员）`
                      : '导入后每次对话自动生效'}
                  </span>
                </label>
                {skillImportMode === 'scan' && (
                  <button
                    type="button"
                    className="btn btn-ink btn-sm"
                    disabled={selectedDiscoverKeys.length === 0}
                    onClick={() => void handleImportDiscovered()}
                  >
                    导入选中 ({selectedDiscoverKeys.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {showExtensions && showAddForm && (
            <div className="wb-inline-drawer">
              <div className="extension-editor-title"><h2>{tr('新建 Skill', 'Create skill')}</h2></div>
              <div className="grid-2" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  autoFocus
                  placeholder={tr('技能名称，如：代码审查', 'Skill name, e.g. Code review')}
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                />
                <input
                  className="input"
                  placeholder={tr('触发词（可选），如 /review', 'Optional shortcut, e.g. /review')}
                  value={skillTrigger}
                  onChange={(e) => setSkillTrigger(e.target.value)}
                />
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder={tr('输入指令内容…', 'Enter skill instructions…')}
                value={skillPrompt}
                onChange={(e) => setSkillPrompt(e.target.value)}
              />
              {members.length > 0 && (
                <div className="wb-scope-row">
                  <span className="wb-scope-label">生效成员：</span>
                  <div className="wb-scope-chips">
                    <button
                      type="button"
                      className={`wb-scope-chip ${skillTargetIds.length === 0 ? 'active' : ''}`}
                      onClick={() => setSkillTargetIds([])}
                    >
                      全部成员
                    </button>
                    {members.map((m) => {
                      const picked = skillTargetIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`wb-scope-chip ${picked ? 'active' : ''}`}
                          onClick={() =>
                            setSkillTargetIds((prev) =>
                              prev.includes(m.id)
                                ? prev.filter((id) => id !== m.id)
                                : [...prev, m.id],
                            )
                          }
                        >
                          <span
                            className="wb-scope-dot"
                            style={{ background: m.color || '#64748b' }}
                          />
                          <span>{m.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="wb-create-foot">
                <label className="wb-check">
                  <input
                    type="checkbox"
                    checked={skillAutoInject}
                    onChange={(e) => setSkillAutoInject(e.target.checked)}
                  />
                  <span>
                    {skillTargetIds.length > 0
                      ? `自动生效（仅所选 ${skillTargetIds.length} 位成员）`
                      : '每次对话自动生效'}
                  </span>
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn btn-sm" onClick={() => setShowAddForm(false)}>
                    {tr('取消', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ink btn-sm"
                    disabled={!skillName.trim() || !skillPrompt.trim()}
                    onClick={() => void handleAddSkill()}
                  >
                    {tr('保存', 'Save')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showExtensions && pluginEditor && (
            <>
              <div className="extension-editor-title">
                <h2>{pluginEditor.kind === 'mcp' ? tr('添加 MCP', 'Add MCP') : tr('添加插件', 'Add plugin')}</h2>
                <button type="button" className="btn btn-sm" onClick={closeEditors}>{tr('取消', 'Cancel')}</button>
              </div>
              <McpAddPanel
                key={pluginEditor.kind === 'mcp' ? pluginEditor.entry?.id || 'mcp' : pluginEditor.pluginKind || 'plugin'}
                workbench={workbench}
                target={pluginEditor.kind}
                catalogEntry={pluginEditor.kind === 'mcp' ? pluginEditor.entry : undefined}
                initialPluginKind={pluginEditor.kind === 'plugin' ? pluginEditor.pluginKind : undefined}
                onSaveWorkbench={saveAddedExtension}
                onSaved={() => finishExtension(pluginEditor.kind)}
              />
            </>
          )}

          {showAddForm && tab === 'knowledge' && (
            <div className="wb-inline-drawer">
              <input
                className="input"
                autoFocus
                style={{ marginBottom: 8 }}
                placeholder="资料标题，如：接口规范"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
              />
              <textarea
                className="textarea"
                rows={3}
                placeholder="粘贴项目规范或参考内容..."
                value={docContent}
                onChange={(e) => setDocContent(e.target.value)}
              />
              <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowAddForm(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={!docTitle.trim() || !docContent.trim()}
                  onClick={() => void handleAddDoc()}
                >
                  保存
                </button>
              </div>
            </div>
          )}

          {showAddForm && tab === 'automation' && autoSubTab === 'templates' && (
            <div className="wb-inline-drawer">
              <div className="grid-2" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  autoFocus
                  placeholder="模板名称"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                />
                <select
                  className="select"
                  value={tplMode}
                  onChange={(e) => setTplMode(e.target.value as 'chat' | 'workflow')}
                >
                  <option value="chat">群聊模式</option>
                  <option value="workflow">板块流程模式</option>
                </select>
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="填写模板提示词..."
                value={tplPrompt}
                onChange={(e) => setTplPrompt(e.target.value)}
              />
              <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowAddForm(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={!tplName.trim() || !tplPrompt.trim()}
                  onClick={() => void handleAddTemplate()}
                >
                  保存
                </button>
              </div>
            </div>
          )}

          {showAddForm && tab === 'automation' && autoSubTab === 'schedules' && (
            <div className="wb-inline-drawer">
              <div className="grid-2" style={{ marginBottom: 8 }}>
                <input
                  className="input"
                  autoFocus
                  placeholder="定时任务名称"
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                />
                <select
                  className="select"
                  value={schedInterval}
                  onChange={(e) => setSchedInterval(Number(e.target.value))}
                >
                  <option value={15}>每 15 分钟</option>
                  <option value={30}>每 30 分钟</option>
                  <option value={60}>每 1 小时</option>
                  <option value={360}>每 6 小时</option>
                  <option value={1440}>每天</option>
                </select>
              </div>
              <textarea
                className="textarea"
                rows={2}
                placeholder="定时执行内容..."
                value={schedPrompt}
                onChange={(e) => setSchedPrompt(e.target.value)}
              />
              <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowAddForm(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={!schedName.trim() || !schedPrompt.trim()}
                  onClick={() => void handleAddSchedule()}
                >
                  创建
                </button>
              </div>
            </div>
          )}

          {/* ===== CLEAN CALM LISTS ===== */}
          {showInstalled && (
            <div className="extension-managed">
            {!installedSkills.length && !installedPlugins.length && (
              <p className="extension-empty" role="status">
                {filterQuery ? tr('没有找到匹配的扩展', 'No matching extensions') : tr('还没有添加此类扩展', 'No extensions added in this category')}
              </p>
            )}
            {installedSkills.length > 0 && (
              <section className="extension-section">
              <div className="extension-section-heading"><h2>{tr('Skill', 'Skills')}</h2></div>
              <div className="wb-clean-list">
              {installedSkills.map((s) => {
                const open = expandedId === s.id;
                return (
                  <div key={s.id} className={`wb-row ${s.enabled ? '' : 'is-off'}`}>
                    <div className="wb-row-main">
                      <button type="button" className="extension-row-toggle" aria-expanded={open} onClick={() => setExpandedId(open ? null : s.id)}>
                      <span className="wb-row-chevron">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                      <span className="wb-row-text">
                        <span className="wb-row-title-line">
                          <span className="wb-row-title">{s.name}</span>
                          {s.trigger && <code className="wb-code-tag">{s.trigger}</code>}
                          {s.autoInject && <span className="wb-mini-tag accent">自动生效</span>}
                          {s.targetMemberIds && s.targetMemberIds.length > 0 && (
                            <span className="wb-mini-tag scope">
                              {formatSkillScope(s.targetMemberIds)}
                            </span>
                          )}
                        </span>
                        <span className="wb-row-sub">{s.description}</span>
                      </span>
                      </button>
                      <div className="wb-row-ops">
                        <button
                          type="button"
                          className="wb-ghost-action"
                          onClick={() => {
                            onInsertPrompt(s.prompt, 'chat', false);
                            onClose();
                          }}
                        >
                          使用
                        </button>
                        <PillSwitch
                          checked={s.enabled}
                          title={s.enabled ? '已开启' : '已关闭'}
                          onChange={(checked) => {
                            const skills = workbench.skills.map((x) =>
                              x.id === s.id ? { ...x, enabled: checked } : x,
                            );
                            void saveExtension({ ...workbench, skills });
                          }}
                        />
                      </div>
                    </div>

                    {open && (
                      <div className="wb-row-detail">
                        <div className="wb-detail-box">{s.prompt}</div>
                        {members.length > 0 && (
                          <div className="wb-scope-row">
                            <span className="wb-scope-label">生效成员：</span>
                            <div className="wb-scope-chips">
                              <button
                                type="button"
                                className={`wb-scope-chip ${!s.targetMemberIds || s.targetMemberIds.length === 0 ? 'active' : ''}`}
                                onClick={() => clearSkillTargets(s)}
                              >
                                全部成员
                              </button>
                              {members.map((m) => {
                                const picked = Boolean(s.targetMemberIds?.includes(m.id));
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    className={`wb-scope-chip ${picked ? 'active' : ''}`}
                                    onClick={() => toggleSkillTarget(s, m.id)}
                                  >
                                    <span
                                      className="wb-scope-dot"
                                      style={{ background: m.color || '#64748b' }}
                                    />
                                    <span>{m.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        <div className="wb-detail-bar">
                          <label className="wb-check">
                            <input
                              type="checkbox"
                              checked={s.autoInject}
                              onChange={(e) => {
                                const skills = workbench.skills.map((x) =>
                                  x.id === s.id
                                    ? { ...x, autoInject: e.target.checked, enabled: true }
                                    : x,
                                );
                                void saveExtension({ ...workbench, skills });
                              }}
                            />
                            <span>
                              {s.targetMemberIds && s.targetMemberIds.length > 0
                                ? `自动注入到所选 ${s.targetMemberIds.length} 位成员的对话`
                                : '自动注入每次对话（全部成员）'}
                            </span>
                          </label>
                          <button
                            type="button"
                            className="wb-del-link"
                            onClick={() => {
                              const skills = workbench.skills.filter((x) => x.id !== s.id);
                              void saveExtension({ ...workbench, skills }, tr('已删除', 'Removed'));
                            }}
                          >
                            <Trash2 size={12} />
                            删除
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
              </section>
            )}

            {(['plugin', 'mcp'] as const).map((kind) => {
              const items = installedPlugins.filter((item) => pluginExtensionKind(item.kind) === kind);
              if (!items.length) return null;
              return (
              <section className="extension-section" key={kind}>
              <div className="extension-section-heading">
                <h2>{kind === 'mcp' ? tr('MCP 服务', 'MCP servers') : tr('插件', 'Plugins')}</h2>
              </div>
              {kind === 'mcp' && <p className="mcp-who-note">
                {tr(
                  '启用的 MCP 会接给 Claude、Codex 成员：它们每次回复都会启动这些服务器，并且可以直接调用里面的工具（不再逐个确认）。启用太多会让回复变慢。按量 API 成员和外部 agent 用不了这里的 MCP（外部 agent 用它自己的配置）。',
                  'Enabled MCP servers are given to Claude and Codex members, which start them on every reply and may call their tools without asking. Too many slows replies down. API members and external agents do not get them.',
                )}
              </p>}
              <div className="wb-clean-list">
              {items.map((p) => {
                const open = expandedId === p.id;
                const isTesting = testingId === p.id;
                const brandIcon = officialPluginIcon(p);
                const cmdPreview =
                  p.kind === 'mcp_stdio' || p.kind === 'cli_tool'
                    ? `${p.command || ''} ${(p.args || []).join(' ')}`.trim()
                    : p.url || '';
                return (
                  <div key={p.id} className={`wb-row ${p.enabled ? '' : 'is-off'}`}>
                    <div className="wb-row-main">
                      <button type="button" className="extension-row-toggle" aria-expanded={open} onClick={() => setExpandedId(open ? null : p.id)}>
                      <span className="wb-row-chevron">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                      {brandIcon && <ExtensionBrandIcon src={brandIcon} compact />}
                      <span className="wb-row-text">
                        <span className="wb-row-title-line">
                          <span className="wb-row-title">{p.name}</span>
                          <span className="wb-mini-tag">{PLUGIN_SHORT_KIND[p.kind]}</span>
                          {p.lastTestOk !== undefined && (
                            <span
                              className={`presence-dot ${p.lastTestOk ? 'idle' : 'offline'}`}
                              title={p.lastTestMessage}
                            />
                          )}
                        </span>
                        <span className="wb-row-sub">{p.description}</span>
                      </span>
                      </button>
                      <div className="wb-row-ops">
                        <button
                          type="button"
                          className="wb-ghost-action"
                          disabled={isTesting}
                          onClick={async () => {
                            setTestingId(p.id);
                            setExpandedId(p.id);
                            try {
                              await performExtensionOperation(() => onTestPlugin(p.id));
                            } finally {
                              setTestingId('');
                            }
                          }}
                        >
                          {isTesting ? <Loader2 size={12} className="spin" aria-label={tr('正在测试', 'Testing')} /> : tr('测试', 'Test')}
                        </button>
                        <PillSwitch
                          checked={p.enabled}
                          title={p.enabled ? tr('已开启', 'Enabled') : tr('已关闭', 'Disabled')}
                          onChange={(checked) => {
                            const plugins = workbench.plugins.map((x) =>
                              x.id === p.id ? { ...x, enabled: checked } : x,
                            );
                            void saveExtension({ ...workbench, plugins });
                          }}
                        />
                      </div>
                    </div>

                    {open && (
                      <div className="wb-row-detail">
                        {cmdPreview && <div className="wb-cmd-line">{cmdPreview}</div>}
                        {(p.env || p.headers) && (
                          <div className="wb-row-sub">
                            {p.env && tr(`环境变量：${Object.keys(p.env).join('、')}（值已隐藏）`, `Env: ${Object.keys(p.env).join(', ')} (hidden)`)}
                            {p.env && p.headers && ' · '}
                            {p.headers && tr(`请求头：${Object.keys(p.headers).join('、')}（值已隐藏）`, `Headers: ${Object.keys(p.headers).join(', ')} (hidden)`)}
                          </div>
                        )}
                        {p.lastTestMessage && (
                          <div className={`wb-test-output ${p.lastTestOk ? 'ok' : 'fail'}`}>
                            {p.lastTestMessage}
                          </div>
                        )}
                        <div className="wb-detail-bar" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="wb-del-link"
                            onClick={() => {
                              const plugins = workbench.plugins.filter((x) => x.id !== p.id);
                              void saveExtension({ ...workbench, plugins }, tr('已删除', 'Removed'));
                            }}
                          >
                            <Trash2 size={12} />
                            {kind === 'mcp' ? tr('移除 MCP', 'Remove MCP') : tr('移除插件', 'Remove plugin')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
              </section>
              );
            })}
            </div>
          )}

          {tab === 'knowledge' && (
            <div className="wb-clean-list">
              {workbench.knowledge.length === 0 ? (
                <div className="invite-empty">暂无资料，点右上角「添加」或直接把文件拖到聊天输入框。</div>
              ) : (
                workbench.knowledge.map((doc) => {
                  const open = expandedId === doc.id;
                  return (
                    <div key={doc.id} className={`wb-row ${doc.pinned ? '' : 'is-off'}`}>
                      <div
                        className="wb-row-main"
                        onClick={() => setExpandedId(open ? null : doc.id)}
                      >
                        <span className="wb-row-chevron">
                          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </span>
                        <div className="wb-row-text">
                          <div className="wb-row-title-line">
                            <span className="wb-row-title">{doc.title}</span>
                            <span className="wb-mini-tag">{doc.content.length} 字</span>
                          </div>
                          <div className="wb-row-sub">
                            {doc.pinned ? '已全局共享给所有模型' : '已暂停共享'}
                          </div>
                        </div>
                        <div className="wb-row-ops" onClick={(e) => e.stopPropagation()}>
                          <PillSwitch
                            checked={doc.pinned}
                            title={doc.pinned ? '全局生效中' : '已暂停'}
                            onChange={(checked) => {
                              const knowledge = workbench.knowledge.map((x) =>
                                x.id === doc.id ? { ...x, pinned: checked } : x,
                              );
                              void onSaveWorkbench({ ...workbench, knowledge });
                            }}
                          />
                        </div>
                      </div>

                      {open && (
                        <div className="wb-row-detail">
                          <div className="wb-detail-box">{doc.content}</div>
                          <div className="wb-detail-bar" style={{ justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="wb-del-link"
                              onClick={() => {
                                const knowledge = workbench.knowledge.filter((x) => x.id !== doc.id);
                                void onSaveWorkbench({ ...workbench, knowledge }, '已删除');
                              }}
                            >
                              <Trash2 size={12} />
                              删除资料
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'automation' && autoSubTab === 'templates' && (
            <div className="wb-clean-list">
              {workbench.templates.map((tpl) => {
                const open = expandedId === tpl.id;
                return (
                  <div key={tpl.id} className="wb-row">
                    <div
                      className="wb-row-main"
                      onClick={() => setExpandedId(open ? null : tpl.id)}
                    >
                      <span className="wb-row-chevron">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                      <div className="wb-row-text">
                        <div className="wb-row-title-line">
                          <span className="wb-row-title">{tpl.name}</span>
                          <span className="wb-mini-tag">
                            {tpl.mode === 'workflow' ? '板块流程' : '群聊'}
                          </span>
                        </div>
                        <div className="wb-row-sub">{tpl.description}</div>
                      </div>
                      <div className="wb-row-ops" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="wb-ghost-action"
                          onClick={() => {
                            onInsertPrompt(tpl.prompt, tpl.mode, false);
                            onClose();
                          }}
                        >
                          填入
                        </button>
                        <button
                          type="button"
                          className="btn btn-ink btn-sm"
                          onClick={() => {
                            onInsertPrompt(tpl.prompt, tpl.mode, true);
                            onClose();
                          }}
                        >
                          <Play size={11} />
                          运行
                        </button>
                      </div>
                    </div>

                    {open && (
                      <div className="wb-row-detail">
                        <div className="wb-detail-box">{tpl.prompt}</div>
                        <div className="wb-detail-bar" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="wb-del-link"
                            onClick={() => {
                              const templates = workbench.templates.filter((x) => x.id !== tpl.id);
                              void onSaveWorkbench({ ...workbench, templates }, '已删除');
                            }}
                          >
                            <Trash2 size={12} />
                            删除模板
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'automation' && autoSubTab === 'schedules' && (
            <div className="wb-clean-list">
              {workbench.schedules.map((sc) => {
                const open = expandedId === sc.id;
                const isRunning = runningSchedId === sc.id;
                return (
                  <div key={sc.id} className={`wb-row ${sc.enabled ? '' : 'is-off'}`}>
                    <div
                      className="wb-row-main"
                      onClick={() => setExpandedId(open ? null : sc.id)}
                    >
                      <span className="wb-row-chevron">
                        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </span>
                      <div className="wb-row-text">
                        <div className="wb-row-title-line">
                          <span className="wb-row-title">{sc.name}</span>
                          <span className="wb-mini-tag">{formatInterval(sc.intervalMinutes)}</span>
                        </div>
                        <div className="wb-row-sub">
                          {sc.lastSummary || (sc.enabled ? '等待下次定时触发' : '已暂停')}
                        </div>
                      </div>
                      <div className="wb-row-ops" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="wb-ghost-action"
                          disabled={isRunning}
                          onClick={async () => {
                            setRunningSchedId(sc.id);
                            try {
                              await onRunSchedule(sc.id);
                              onClose();
                            } finally {
                              setRunningSchedId('');
                            }
                          }}
                        >
                          {isRunning ? <Loader2 size={12} className="spin" /> : '运行'}
                        </button>
                        <PillSwitch
                          checked={sc.enabled}
                          onChange={(enabled) => {
                            const schedules = workbench.schedules.map((x) =>
                              x.id === sc.id
                                ? {
                                    ...x,
                                    enabled,
                                    nextRunAt: enabled
                                      ? new Date(Date.now() + (x.intervalMinutes || 60) * 60_000).toISOString()
                                      : undefined,
                                  }
                                : x,
                            );
                            void onSaveWorkbench({ ...workbench, schedules });
                          }}
                        />
                      </div>
                    </div>

                    {open && (
                      <div className="wb-row-detail">
                        <div className="wb-detail-box">{sc.prompt}</div>
                        <div className="wb-detail-bar" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="wb-del-link"
                            onClick={() => {
                              const schedules = workbench.schedules.filter((x) => x.id !== sc.id);
                              void onSaveWorkbench({ ...workbench, schedules }, '已删除');
                            }}
                          >
                            <Trash2 size={12} />
                            删除任务
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </fieldset>
      </div>
    </div>
  );
};
