import React, { useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink, Loader2, Search, X } from 'lucide-react';
import type { PluginKind, WorkbenchConfig, WorkbenchPlugin } from '../../shared/types';
import { MCP_CATALOG, MCP_CATEGORY_LABEL, buildFromCatalog, type McpCatalogCategory, type McpCatalogEntry } from '../../shared/mcpCatalog';
import { parseMcpText, type McpServerDraft } from '../../shared/mcpImport';
import { api } from '../api';
import { useI18n } from '../i18n';

type Mode = 'catalog' | 'paste' | 'local' | 'custom';

interface Props {
  workbench: WorkbenchConfig;
  onSaveWorkbench: (next: WorkbenchConfig, toastMsg?: string) => Promise<void>;
  onClose: () => void;
}

const LOCAL_TOOLS: Array<{ name: string; description: string; command: string; args: string[] }> = [
  { name: 'Git 变更检查', description: '查看仓库暂存与未提交改动', command: 'git', args: ['diff', '--stat'] },
  { name: 'TypeScript 校验', description: '检查当前项目类型错误', command: 'npm', args: ['run', 'typecheck'] },
];

const makeId = () => `plugin_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** Lines like KEY=VALUE (env) or Name: value (headers) into a map. */
function parsePairs(text: string, sep: '=' | ':'): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(sep);
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function describe(d: Pick<McpServerDraft, 'kind' | 'command' | 'args' | 'url'>): string {
  return d.kind === 'mcp_http' ? d.url || '' : [d.command, ...(d.args || [])].join(' ');
}

/** Add MCP servers: a curated list, paste anything (commands / JSON / Codex TOML), import from this machine, or by hand. */
export const McpAddPanel: React.FC<Props> = ({ workbench, onSaveWorkbench, onClose }) => {
  const { tr } = useI18n();
  const [mode, setMode] = useState<Mode>('catalog');
  const [query, setQuery] = useState('');
  const [openEntry, setOpenEntry] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [scan, setScan] = useState<Awaited<ReturnType<typeof api.discoverMcp>>['sources'] | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [custom, setCustom] = useState({ name: '', kind: 'mcp_stdio' as PluginKind, command: '', args: '', url: '', env: '', headers: '' });

  const names = useMemo(() => new Set(workbench.plugins.map((p) => p.name)), [workbench.plugins]);
  const parsed = useMemo(() => (pasteText.trim() ? parseMcpText(pasteText) : null), [pasteText]);

  /** Add (or update and enable, when the name exists) and close. */
  const save = async (items: Array<Omit<WorkbenchPlugin, 'id' | 'enabled' | 'updatedAt'> & { enabled?: boolean }>, toast: string) => {
    const now = new Date().toISOString();
    let plugins = [...workbench.plugins];
    for (const it of items) {
      const existing = plugins.find((p) => p.name === it.name);
      const next: WorkbenchPlugin = { id: existing?.id || makeId(), ...it, enabled: it.enabled ?? true, updatedAt: now };
      plugins = existing ? plugins.map((p) => (p.id === existing.id ? next : p)) : [next, ...plugins];
    }
    await onSaveWorkbench({ ...workbench, plugins }, toast);
    onClose();
  };

  const fromDraft = (d: McpServerDraft, source: string) => ({
    name: d.name,
    kind: d.kind as PluginKind,
    description: d.note || (d.kind === 'mcp_http' ? tr('远程 MCP 服务器', 'Remote MCP server') : tr('本机 MCP 服务器', 'Local MCP server')),
    command: d.command,
    args: d.args,
    url: d.url,
    transport: d.transport,
    env: d.env,
    headers: d.headers,
    source,
    enabled: !d.disabled,
  });

  const addCatalog = async (entry: McpCatalogEntry) => {
    const built = buildFromCatalog(entry, values);
    if (built.missing.length) {
      setFormError(tr(`还缺：${built.missing.join('、')}`, `Missing: ${built.missing.join(', ')}`));
      return;
    }
    await save(
      [{ name: entry.name, kind: entry.kind, description: entry.description, command: built.command, args: built.args, url: built.url, env: built.env, headers: built.headers, source: entry.id }],
      tr(`已添加「${entry.name}」`, `Added "${entry.name}"`),
    );
  };

  const shownCatalog = MCP_CATALOG.filter((e) => {
    const q = query.trim().toLowerCase();
    return !q || `${e.name} ${e.description} ${e.id}`.toLowerCase().includes(q);
  });
  const categories = Object.keys(MCP_CATEGORY_LABEL) as McpCatalogCategory[];

  return (
    <div className="wb-inline-drawer mcp-add">
      <div className="mcp-add-head">
        <div className="studio-segmented">
          {(
            [
              ['catalog', tr('常用', 'Popular')],
              ['paste', tr('粘贴命令 / 配置', 'Paste')],
              ['local', tr('从本机导入', 'From this PC')],
              ['custom', tr('自定义', 'Custom')],
            ] as Array<[Mode, string]>
          ).map(([m, label]) => (
            <button key={m} type="button" className={mode === m ? 'active' : ''} onClick={() => setMode(m)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="mini-icon-btn" onClick={onClose} aria-label={tr('关闭', 'Close')}>
          <X size={14} />
        </button>
      </div>

      {mode === 'catalog' && (
        <div className="mcp-catalog">
          <label className="mcp-search">
            <Search size={12} />
            <input value={query} placeholder={tr('搜索：浏览器、GitHub、数据库…', 'Search: browser, GitHub, database…')} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {categories.map((cat) => {
            const items = shownCatalog.filter((e) => e.category === cat);
            if (!items.length) return null;
            return (
              <section key={cat}>
                <h4>{tr(MCP_CATEGORY_LABEL[cat][0], MCP_CATEGORY_LABEL[cat][1])}</h4>
                <div className="mcp-cards">
                  {items.map((e) => {
                    const added = names.has(e.name);
                    const open = openEntry === e.id;
                    return (
                      <div key={e.id} className={`mcp-card ${open ? 'is-open' : ''}`}>
                        <div className="mcp-card-top">
                          <strong>{e.name}</strong>
                          <span className="wb-mini-tag">{e.kind === 'mcp_http' ? tr('远程', 'Remote') : tr('本机', 'Local')}</span>
                          {e.needs === 'node' && <span className="mcp-tag">Node.js</span>}
                          {e.needs === 'uv' && <span className="mcp-tag">uv</span>}
                          {e.needs === 'app' && <span className="mcp-tag" title={e.needsNote}>{tr('需要应用', 'Needs app')}</span>}
                          {e.inputs?.some((i) => i.secret) && <span className="mcp-tag">{tr('需要令牌', 'Token')}</span>}
                          {e.acts && <span className="mcp-tag is-acts" title={tr('它的工具能改动外部内容', 'Its tools can change things')}>{tr('会对外操作', 'Acts')}</span>}
                          {added && <span className="mcp-tag is-added">{tr('已添加', 'Added')}</span>}
                        </div>
                        <p>{e.description}</p>
                        {e.needsNote && <p className="mcp-card-note">{e.needsNote}</p>}
                        <div className="mcp-card-actions">
                          <a href={e.docs} target="_blank" rel="noreferrer">
                            {tr('说明', 'Docs')} <ExternalLink size={10} />
                          </a>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setFormError('');
                              if (e.inputs?.length) {
                                setValues({});
                                setOpenEntry(open ? null : e.id);
                              } else void addCatalog(e);
                            }}
                          >
                            {added ? tr('重新添加', 'Re-add') : e.inputs?.length ? tr('填写并添加', 'Set up') : tr('添加', 'Add')}
                          </button>
                        </div>
                        {open && (
                          <div className="mcp-card-form">
                            {e.inputs!.map((input) => (
                              <label key={input.key}>
                                <span>
                                  {input.label}
                                  {input.help && (
                                    <a href={input.help} target="_blank" rel="noreferrer">
                                      {tr('去获取', 'Get one')}
                                    </a>
                                  )}
                                </span>
                                <input
                                  className="input"
                                  type={input.secret ? 'password' : 'text'}
                                  placeholder={input.placeholder}
                                  value={values[input.key] || ''}
                                  onChange={(ev) => setValues((v) => ({ ...v, [input.key]: ev.target.value }))}
                                />
                              </label>
                            ))}
                            {formError && <div className="mcp-error">{formError}</div>}
                            <button type="button" className="btn btn-sm btn-ink" onClick={() => void addCatalog(e)}>
                              {tr('添加', 'Add')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {!query.trim() && (
            <section>
              <h4>{tr('本机命令工具（不是 MCP，只能在这里点「测试」运行）', 'Local command tools (not MCP)')}</h4>
              <div className="mcp-cards">
                {LOCAL_TOOLS.map((t) => (
                  <div key={t.name} className="mcp-card">
                    <div className="mcp-card-top">
                      <strong>{t.name}</strong>
                      {names.has(t.name) && <span className="mcp-tag is-added">{tr('已添加', 'Added')}</span>}
                    </div>
                    <p>{t.description}</p>
                    <div className="mcp-card-actions">
                      <code>{[t.command, ...t.args].join(' ')}</code>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void save([{ name: t.name, kind: 'cli_tool', description: t.description, command: t.command, args: t.args }], tr(`已添加「${t.name}」`, `Added "${t.name}"`))}
                      >
                        {tr('添加', 'Add')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {mode === 'paste' && (
        <div className="mcp-paste">
          <textarea
            className="textarea"
            rows={5}
            spellCheck={false}
            value={pasteText}
            placeholder={tr(
              '把 README 里的安装命令或配置直接粘贴进来，例如：\ncodex mcp add context7 -- npx -y @upstash/context7-mcp\nclaude mcp add --transport http github https://api.githubcopilot.com/mcp/\nnpx -y @playwright/mcp@latest\n也可以粘贴 mcpServers JSON（Claude / Cursor），或 Codex 的 [mcp_servers.名字] 配置。',
              'Paste install commands or config from a README: codex mcp add …, claude mcp add …, npx …, mcpServers JSON, or Codex [mcp_servers.x] TOML.',
            )}
            onChange={(e) => setPasteText(e.target.value)}
          />
          {parsed && (
            <div className="mcp-preview">
              {parsed.servers.map((s, i) => (
                <div key={`${s.name}-${i}`} className="mcp-preview-row">
                  <strong>{s.name}</strong>
                  <span className="wb-mini-tag">{s.kind === 'mcp_http' ? (s.transport === 'sse' ? 'SSE' : tr('远程', 'Remote')) : tr('本机', 'Local')}</span>
                  <code>{describe(s)}</code>
                  {s.env && <span className="mcp-tag">{tr(`环境变量 ${Object.keys(s.env).length} 个`, `${Object.keys(s.env).length} env`)}</span>}
                  {s.headers && <span className="mcp-tag">{tr(`请求头 ${Object.keys(s.headers).length} 个`, `${Object.keys(s.headers).length} headers`)}</span>}
                  {s.note && <div className="mcp-card-note">{s.note}</div>}
                </div>
              ))}
              {parsed.errors.map((e) => (
                <div key={e} className="mcp-error">
                  <AlertTriangle size={12} /> {e}
                </div>
              ))}
            </div>
          )}
          <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-ink btn-sm"
              disabled={!parsed?.servers.length}
              onClick={() => void save(parsed!.servers.map((s) => fromDraft(s, 'paste')), tr(`已导入 ${parsed!.servers.length} 个`, `Imported ${parsed!.servers.length}`))}
            >
              {parsed?.servers.length ? tr(`导入 ${parsed.servers.length} 个`, `Import ${parsed.servers.length}`) : tr('导入', 'Import')}
            </button>
          </div>
        </div>
      )}

      {mode === 'local' && (
        <div className="mcp-local">
          <p className="mcp-card-note">
            {tr(
              '读取 Codex、Claude Code、Claude 桌面版、Cursor、Gemini CLI、VS Code、Windsurf 的配置文件，列出里面已经配好的 MCP 服务器。只读取，不会改动它们。',
              'Reads the config files of Codex, Claude, Cursor, Gemini CLI, VS Code and Windsurf and lists their MCP servers. Read-only.',
            )}
          </p>
          <button
            type="button"
            className="btn btn-sm"
            disabled={scanBusy}
            onClick={async () => {
              setScanBusy(true);
              try {
                setScan((await api.discoverMcp()).sources);
                setPicked({});
              } finally {
                setScanBusy(false);
              }
            }}
          >
            {scanBusy ? <Loader2 size={12} className="spin" /> : null}
            {scan ? tr('重新扫描', 'Scan again') : tr('扫描本机', 'Scan this PC')}
          </button>
          {scan && scan.length === 0 && <p className="mcp-card-note">{tr('没找到其他工具里配置的 MCP 服务器。', 'No MCP servers found in other tools.')}</p>}
          {scan?.map((src) => (
            <section key={src.file}>
              <h4 title={src.file}>{src.source}</h4>
              {src.servers.map((s) => {
                const k = `${src.file}::${s.name}`;
                return (
                  <label key={k} className="mcp-preview-row is-pick">
                    <input type="checkbox" checked={Boolean(picked[k])} onChange={(e) => setPicked((p) => ({ ...p, [k]: e.target.checked }))} />
                    <strong>{s.name}</strong>
                    {s.disabled && <span className="mcp-tag">{tr('在原处已停用', 'Off there')}</span>}
                    {names.has(s.name) && <span className="mcp-tag is-added">{tr('已添加', 'Added')}</span>}
                    <code>{describe(s)}</code>
                    {s.note && <div className="mcp-card-note">{s.note}</div>}
                  </label>
                );
              })}
              {src.errors.map((e) => (
                <div key={e} className="mcp-error">
                  <AlertTriangle size={12} /> {e}
                </div>
              ))}
            </section>
          ))}
          {scan && scan.some((s) => s.servers.length) && (
            <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-ink btn-sm"
                disabled={!Object.values(picked).some(Boolean)}
                onClick={() => {
                  const items = scan.flatMap((src) =>
                    src.servers.filter((s) => picked[`${src.file}::${s.name}`]).map((s) => fromDraft(s, src.source)),
                  );
                  void save(items, tr(`已导入 ${items.length} 个`, `Imported ${items.length}`));
                }}
              >
                {tr('导入选中的', 'Import selected')}
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'custom' && (
        <div className="mcp-custom">
          <div className="grid-2">
            <input className="input" placeholder={tr('名称', 'Name')} value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
            <select className="select" value={custom.kind} onChange={(e) => setCustom({ ...custom, kind: e.target.value as PluginKind })}>
              <option value="mcp_stdio">{tr('MCP（本机命令）', 'MCP (local command)')}</option>
              <option value="mcp_http">{tr('MCP（远程地址）', 'MCP (URL)')}</option>
              <option value="cli_tool">{tr('本机命令工具', 'Local CLI tool')}</option>
              <option value="webhook">Webhook</option>
            </select>
          </div>
          {custom.kind === 'mcp_stdio' || custom.kind === 'cli_tool' ? (
            <div className="grid-2">
              <input className="input" placeholder={tr('命令，如 npx / uvx / git', 'Command, e.g. npx')} value={custom.command} onChange={(e) => setCustom({ ...custom, command: e.target.value })} />
              <input className="input" placeholder={tr('参数（空格分隔）', 'Arguments')} value={custom.args} onChange={(e) => setCustom({ ...custom, args: e.target.value })} />
            </div>
          ) : (
            <input className="input" placeholder="https://…" value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} />
          )}
          {custom.kind === 'mcp_stdio' && (
            <textarea className="textarea" rows={2} placeholder={tr('环境变量，每行一个：KEY=VALUE', 'Env vars, one per line: KEY=VALUE')} value={custom.env} onChange={(e) => setCustom({ ...custom, env: e.target.value })} />
          )}
          {custom.kind === 'mcp_http' && (
            <textarea className="textarea" rows={2} placeholder={tr('请求头，每行一个：Authorization: Bearer xxx', 'Headers, one per line: Name: value')} value={custom.headers} onChange={(e) => setCustom({ ...custom, headers: e.target.value })} />
          )}
          <div className="wb-create-foot" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-ink btn-sm"
              disabled={!custom.name.trim() || (custom.kind === 'mcp_stdio' || custom.kind === 'cli_tool' ? !custom.command.trim() : !custom.url.trim())}
              onClick={() =>
                void save(
                  [
                    {
                      name: custom.name.trim(),
                      kind: custom.kind,
                      description: tr('自定义', 'Custom'),
                      command: custom.command.trim() || undefined,
                      args: custom.args.trim() ? custom.args.trim().split(/\s+/) : undefined,
                      url: custom.url.trim() || undefined,
                      env: custom.kind === 'mcp_stdio' ? parsePairs(custom.env, '=') : undefined,
                      headers: custom.kind === 'mcp_http' ? parsePairs(custom.headers, ':') : undefined,
                      source: 'custom',
                    },
                  ],
                  tr(`已添加「${custom.name.trim()}」`, `Added "${custom.name.trim()}"`),
                )
              }
            >
              {tr('保存', 'Save')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
