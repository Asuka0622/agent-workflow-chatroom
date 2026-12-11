import React, { useRef, useState, type ReactNode } from 'react';
import {
  Check, ChevronDown, ChevronRight, CodeXml, Compass, FileText, FileUp, Network,
  Package, Plus, Puzzle, Search, Sparkles, Terminal, Webhook, X,
} from 'lucide-react';
import { DEFAULT_WORKBENCH } from '../../shared/defaultWorkbench';
import { MCP_CATALOG, MCP_CATEGORY_LABEL, type McpCatalogEntry } from '../../shared/mcpCatalog';
import type { PluginKind, WorkbenchConfig, WorkbenchPlugin, WorkbenchSkill } from '../../shared/types';
import { useI18n } from '../i18n';
import { ExtensionBrandIcon, officialMcpIcon, officialPluginIcon } from './ExtensionBrandIcon';

export type ExtensionKind = 'plugin' | 'skill' | 'mcp';
export type ExtensionFilter = 'all' | ExtensionKind;
export type ExtensionScope = 'catalog' | 'installed';
export type ExtensionAddAction = ExtensionKind | 'import-skill';
export type LocalPluginKind = Extract<PluginKind, 'cli_tool' | 'webhook'>;

export function pluginExtensionKind(kind: PluginKind): 'plugin' | 'mcp' {
  return kind === 'mcp_stdio' || kind === 'mcp_http' ? 'mcp' : 'plugin';
}

export function matchesExtension(query: string, ...fields: Array<string | undefined>): boolean {
  return !query || fields.join(' ').toLowerCase().includes(query);
}

export function needsMcpSetup(entry: McpCatalogEntry): boolean {
  return Boolean(entry.inputs?.length || entry.needs || entry.acts);
}

const EXTENSION_KINDS: ExtensionKind[] = ['plugin', 'skill', 'mcp'];
const KIND_LABEL: Record<ExtensionKind, [string, string]> = {
  plugin: ['插件', 'Plugins'],
  skill: ['Skill', 'Skills'],
  mcp: ['MCP', 'MCP'],
};

interface HeaderProps {
  query: string;
  onQueryChange: (query: string) => void;
  onAdd: (action: ExtensionAddAction) => void;
  onClose: () => void;
  busy: boolean;
  savedPulse: number;
}

export function ExtensionCenterHeader({ query, onQueryChange, onAdd, onClose, busy, savedPulse }: HeaderProps) {
  const { tr } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const actions = [
    { id: 'plugin', label: tr('添加插件', 'Add plugin'), Icon: Terminal },
    { id: 'skill', label: tr('新建 Skill', 'Create skill'), Icon: Sparkles },
    { id: 'import-skill', label: tr('导入 Skill', 'Import skill'), Icon: FileUp },
    { id: 'mcp', label: tr('添加 MCP', 'Add MCP'), Icon: Network },
  ] as const;

  return (
    <header className="extension-center-header">
      <div className="extension-center-title">
        <span className="extension-icon" aria-hidden="true"><Puzzle size={19} /></span>
        <h1 id="extension-center-title">{tr('扩展中心', 'Extensions')}</h1>
      </div>
      <div className="extension-center-actions">
        <div className="extension-search-shell" data-filled={query.length > 0}>
          <label className="extension-search">
            <Search size={17} aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              aria-label={tr('搜索扩展', 'Search extensions')}
              placeholder={tr('搜索扩展', 'Search extensions')}
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="extension-search-clear"
            aria-label={tr('清空搜索', 'Clear search')}
            disabled={!query}
            onClick={() => {
              onQueryChange('');
              searchRef.current?.focus();
            }}
          >
            <span className="extension-search-drop"><X size={13} aria-hidden="true" /></span>
          </button>
        </div>
        <div
          className="extension-add-menu"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && menuOpen) {
              event.stopPropagation();
              setMenuOpen(false);
              event.currentTarget.querySelector('button')?.focus();
            }
          }}
        >
          <button
            type="button"
            className="extension-add-button"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? 'extension-add-options' : undefined}
            disabled={busy}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Plus size={17} aria-hidden="true" />
            <span>{tr('添加扩展', 'Add extension')}</span>
            <ChevronDown size={14} aria-hidden="true" />
            {savedPulse > 0 && (
              <span className="extension-add-confirmation" key={savedPulse} aria-hidden="true">
                <Check size={15} /> {tr('已添加', 'Added')}
              </span>
            )}
          </button>
          {menuOpen && (
            <div id="extension-add-options" className="extension-add-options">
              {actions.map(({ id, label, Icon }) => (
                <button key={id} type="button" onClick={() => { setMenuOpen(false); onAdd(id); }}>
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <button type="button" className="extension-close" onClick={onClose} aria-label={tr('关闭扩展中心', 'Close extensions')}>
        <X size={20} aria-hidden="true" />
      </button>
    </header>
  );
}

interface NavigationProps {
  scope: ExtensionScope;
  filter: ExtensionFilter;
  onScopeChange: (scope: ExtensionScope) => void;
  onFilterChange: (filter: ExtensionFilter) => void;
}

export function ExtensionCenterNavigation({ scope, filter, onScopeChange, onFilterChange }: NavigationProps) {
  const { tr } = useI18n();
  return (
    <nav className="extension-navigation" aria-label={tr('扩展导航', 'Extension navigation')}>
      <div
        className="extension-navigation-group"
        role="group"
        aria-label={tr('范围', 'Scope')}
        style={{ '--extension-nav-index': scope === 'catalog' ? 0 : 1 } as React.CSSProperties}
      >
        <button type="button" aria-pressed={scope === 'catalog'} onClick={() => onScopeChange('catalog')}>
          <Compass size={17} aria-hidden="true" /> {tr('目录', 'Directory')}
        </button>
        <button type="button" aria-pressed={scope === 'installed'} onClick={() => onScopeChange('installed')}>
          <Package size={17} aria-hidden="true" /> {tr('已添加', 'Installed')}
        </button>
      </div>
      <div
        className="extension-navigation-group"
        role="group"
        aria-label={tr('扩展类型', 'Extension type')}
        style={{ '--extension-nav-index': filter === 'all' ? 0 : EXTENSION_KINDS.indexOf(filter) + 1 } as React.CSSProperties}
      >
        <button type="button" aria-pressed={filter === 'all'} onClick={() => onFilterChange('all')}>
          {tr('全部', 'All')}
        </button>
        {EXTENSION_KINDS.map((kind) => (
          <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => onFilterChange(kind)}>
            {tr(...KIND_LABEL[kind])}
          </button>
        ))}
      </div>
    </nav>
  );
}

const GIT_STATUS = DEFAULT_WORKBENCH.plugins.find((plugin) => plugin.id === 'plugin_git_status')!;
const CLI_PRESETS: WorkbenchPlugin[] = [
  GIT_STATUS,
  { ...GIT_STATUS, id: 'plugin_git_diff', name: 'Git 变更检查', description: '查看仓库暂存与未提交改动', args: ['diff', '--stat'] },
  { ...GIT_STATUS, id: 'plugin_typecheck', name: 'TypeScript 校验', description: '检查当前项目类型错误', command: 'npm', args: ['run', 'typecheck'] },
];

interface DirectoryProps {
  workbench: WorkbenchConfig;
  filter: ExtensionFilter;
  query: string;
  busy: boolean;
  onFilterChange: (filter: ExtensionFilter) => void;
  onManage: (kind: ExtensionKind, id: string, name: string) => void;
  onInstallSkill: (skill: WorkbenchSkill) => void;
  onInstallPlugin: (plugin: WorkbenchPlugin) => void;
  onConfigureWebhook: () => void;
  onAddMcp: (entry: McpCatalogEntry) => void;
}

interface DirectoryItem {
  id: string;
  name: string;
  description: string;
  keywords?: string;
  icon: ReactNode;
  brandIcon?: string;
  tone?: 'violet' | 'cyan' | 'green';
  installed?: { id: string; name: string };
  action: string;
  onAction: () => void;
}

export function ExtensionDirectory({
  workbench, filter, query, busy, onFilterChange, onManage,
  onInstallSkill, onInstallPlugin, onConfigureWebhook, onAddMcp,
}: DirectoryProps) {
  const { tr } = useI18n();
  const add = tr('添加', 'Add');
  const configure = tr('配置', 'Configure');
  const installedLabel = tr('已添加', 'Installed');
  const cliItems: DirectoryItem[] = CLI_PRESETS.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    description: plugin.id === GIT_STATUS.id
      ? tr('查看分支和未提交变更', 'View the branch and uncommitted changes')
      : plugin.description,
    keywords: [plugin.command, ...(plugin.args || [])].join(' '),
    icon: <Terminal size={23} />,
    brandIcon: officialPluginIcon(plugin),
    installed: workbench.plugins.find((item) => item.kind === 'cli_tool' && (item.id === plugin.id || item.name === plugin.name)),
    action: add,
    onAction: () => onInstallPlugin(plugin),
  }));
  cliItems.splice(1, 0, {
    id: 'webhook',
    name: 'Webhook',
    description: tr('向指定地址发送事件通知', 'Send event notifications to an endpoint'),
    icon: <Webhook size={23} />,
    tone: 'violet',
    action: configure,
    onAction: onConfigureWebhook,
  });

  const groups: Record<ExtensionKind, DirectoryItem[]> = {
    plugin: cliItems,
    skill: DEFAULT_WORKBENCH.skills.map((skill, index) => ({
      id: skill.id,
      name: skill.name,
      description: index === 0 ? tr('用简洁中文直接给出结论', 'Give direct answers in concise Chinese')
        : index === 1 ? tr('按严重程度整理代码问题', 'Identify code findings by severity') : skill.description,
      keywords: [skill.trigger, skill.category].join(' '),
      icon: index === 0 ? <FileText size={23} /> : index === 1 ? <CodeXml size={23} /> : <Sparkles size={23} />,
      tone: index === 0 ? 'cyan' : index === 1 ? 'green' : 'violet',
      installed: workbench.skills.find((item) => item.id === skill.id || item.name === skill.name),
      action: add,
      onAction: () => onInstallSkill(skill),
    })),
    mcp: MCP_CATALOG.map((entry) => ({
      id: entry.id,
      name: entry.name,
      description: entry.id === 'context7' ? tr('查询最新库文档与代码示例', 'Find library docs and code examples')
        : entry.id === 'openai-docs' ? tr('搜索官方开发文档', 'Search the official developer documentation') : entry.description,
      keywords: [entry.id, entry.description, ...MCP_CATEGORY_LABEL[entry.category]].join(' '),
      icon: entry.category === 'docs' && entry.id !== 'context7' ? <FileText size={23} /> : <Network size={23} />,
      brandIcon: officialMcpIcon(entry.id),
      tone: entry.id === 'context7' ? 'violet' : undefined,
      installed: workbench.plugins.find((item) => pluginExtensionKind(item.kind) === 'mcp' && (item.source === entry.id || item.name === entry.name)),
      action: needsMcpSetup(entry) ? configure : add,
      onAction: () => onAddMcp(entry),
    })),
  };

  const sections = EXTENSION_KINDS
    .filter((kind) => filter === 'all' || kind === filter)
    .map((kind) => ({ kind, items: groups[kind].filter((item) => matchesExtension(query, item.name, item.description, item.keywords)) }))
    .filter(({ items }) => items.length > 0);

  if (sections.length === 0) {
    return <p className="extension-empty" role="status">{tr('没有找到匹配的扩展', 'No matching extensions')}</p>;
  }

  return (
    <div className="extension-directory">
      {sections.map(({ kind, items }) => {
        const preview = filter === 'all' && !query && items.length > 2;
        return (
          <section key={kind} className="extension-section">
            <div className="extension-section-heading">
              <h2>{kind === 'mcp' ? tr('MCP 服务', 'MCP servers') : tr(...KIND_LABEL[kind])}</h2>
              {preview && (
                <button type="button" onClick={() => onFilterChange(kind)} aria-label={tr('查看全部 ' + KIND_LABEL[kind][0], 'View all ' + KIND_LABEL[kind][1])}>
                  {tr('查看全部', 'View all')} <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="extension-directory-grid">
              {(preview ? items.slice(0, 2) : items).map((item) => (
                <article className="extension-card" key={item.id} aria-label={item.name}>
                  {item.brandIcon
                    ? <ExtensionBrandIcon src={item.brandIcon} />
                    : <span className="extension-icon" data-tone={item.tone} aria-hidden="true">{item.icon}</span>}
                  <div className="extension-card-copy">
                    <h3>{item.name}</h3>
                    <p>{item.description}</p>
                  </div>
                  {item.installed ? (
                    <button
                      type="button"
                      className="extension-card-action is-installed"
                      aria-label={tr('管理 ' + item.name, 'Manage ' + item.name)}
                      onClick={() => onManage(kind, item.installed!.id, item.installed!.name)}
                    >
                      <Check size={14} aria-hidden="true" /> {installedLabel}
                    </button>
                  ) : (
                    <button type="button" className="extension-card-action" disabled={busy} onClick={item.onAction} aria-label={item.action + ' ' + item.name}>
                      {item.action}
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
