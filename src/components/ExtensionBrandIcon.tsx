import { MCP_CATALOG } from '../../shared/mcpCatalog';
import type { WorkbenchPlugin } from '../../shared/types';

const MCP_BRAND_FILES = new Map<string, string>([
  ['context7', 'context7.svg'],
  ['openai-docs', 'openai.png'],
  ['microsoft-learn', 'microsoft-learn.ico'],
  ['playwright', 'playwright.svg'],
  ['chrome-devtools', 'chrome-devtools.svg'],
  ['github', 'github.svg'],
  ['git', 'git.svg'],
  ['figma', 'figma.ico'],
  ['dbhub', 'dbhub.svg'],
  ['fetch', 'mcp.svg'],
  ['memory', 'mcp.svg'],
  ['sequential-thinking', 'mcp.svg'],
  ['time', 'mcp.svg'],
  ['everything', 'mcp.svg'],
]);

const ASSET_BASE = '/extension-icons/';

export function officialMcpIcon(catalogId: string): string | undefined {
  const file = MCP_BRAND_FILES.get(catalogId);
  return file ? ASSET_BASE + file : undefined;
}

export function officialPluginIcon(plugin: WorkbenchPlugin): string | undefined {
  if (plugin.kind === 'cli_tool') {
    if (/^git(?:\.exe)?$/i.test(plugin.command || '')) return ASSET_BASE + 'git.svg';
    if (plugin.id === 'plugin_typecheck' || (
      plugin.name === 'TypeScript 校验' && plugin.command === 'npm' && plugin.args?.join(' ') === 'run typecheck'
    )) return ASSET_BASE + 'typescript.svg';
    return undefined;
  }
  if (plugin.kind !== 'mcp_stdio' && plugin.kind !== 'mcp_http') return undefined;

  const catalogIcon = officialMcpIcon(plugin.source || '');
  if (catalogIcon) return catalogIcon;
  if (plugin.id === 'plugin_mcp_fs') return ASSET_BASE + 'mcp.svg';

  if (plugin.kind === 'mcp_http' && plugin.url) {
    const endpoint = plugin.url.replace(/\/$/, '');
    const entry = MCP_CATALOG.find((item) => item.kind === 'mcp_http' && item.url?.replace(/\/$/, '') === endpoint);
    if (entry) return officialMcpIcon(entry.id);
  }
  return undefined;
}

export function ExtensionBrandIcon({ src, compact = false }: { src: string; compact?: boolean }) {
  return (
    <span
      className={compact ? 'extension-brand-plate extension-brand-compact' : 'extension-icon extension-brand-plate'}
      aria-hidden="true"
    >
      <img className="extension-brand-image" src={src} alt="" width={28} height={28} draggable={false} />
    </span>
  );
}
