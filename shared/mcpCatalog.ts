/**
 * Common MCP servers for coding agents, in the spirit of Codex's curated plugin list: one click to add,
 * with a small form for the values a server needs (a token, a connection string). Only servers that
 * work without an OAuth sign-in are listed, because this app cannot complete one for the members.
 */

export type McpCatalogCategory = 'docs' | 'browser' | 'dev' | 'data' | 'utility';

export interface McpCatalogInput {
  key: string;
  label: string;
  placeholder?: string;
  /** shown masked and kept out of previews */
  secret?: boolean;
  optional?: boolean;
  /** where the value goes: an environment variable, a header (with `{value}` in the template), or arguments */
  env?: string;
  header?: string;
  headerTemplate?: string;
  /** appended to args; `{value}` is replaced */
  args?: string[];
  /** where to get it */
  help?: string;
}

export interface McpCatalogEntry {
  id: string;
  name: string;
  category: McpCatalogCategory;
  description: string;
  kind: 'mcp_stdio' | 'mcp_http';
  command?: string;
  args?: string[];
  url?: string;
  inputs?: McpCatalogInput[];
  /** what has to be on this machine */
  needs?: 'node' | 'uv' | 'app';
  needsNote?: string;
  /** its tools can change things outside the conversation (a browser, GitHub, a database) */
  acts?: boolean;
  docs: string;
}

export const MCP_CATEGORY_LABEL: Record<McpCatalogCategory, [string, string]> = {
  docs: ['查文档', 'Docs'],
  browser: ['浏览器与网页', 'Browser & web'],
  dev: ['开发协作', 'Dev tools'],
  data: ['数据', 'Data'],
  utility: ['思考与工具', 'Utilities'],
};

export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: 'context7',
    name: 'Context7',
    category: 'docs',
    description: '查各种库和框架的最新文档与示例，避免模型用过时的 API。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
    needs: 'node',
    docs: 'https://github.com/upstash/context7',
  },
  {
    id: 'openai-docs',
    name: 'OpenAI 开发者文档',
    category: 'docs',
    description: '查 OpenAI API、Codex 的官方文档（远程服务，不用安装）。',
    kind: 'mcp_http',
    url: 'https://developers.openai.com/mcp',
    docs: 'https://developers.openai.com/learn/docs-mcp',
  },
  {
    id: 'microsoft-learn',
    name: 'Microsoft Learn 文档',
    category: 'docs',
    description: '查微软官方文档：.NET、Azure、Windows、TypeScript 等（远程服务，不用安装）。',
    kind: 'mcp_http',
    url: 'https://learn.microsoft.com/api/mcp',
    docs: 'https://github.com/MicrosoftDocs/mcp',
  },
  {
    id: 'playwright',
    name: 'Playwright 浏览器',
    category: 'browser',
    description: '让模型打开网页、点击、填表、截图，适合测网页和自动化操作。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    needs: 'node',
    acts: true,
    docs: 'https://github.com/microsoft/playwright-mcp',
  },
  {
    id: 'chrome-devtools',
    name: 'Chrome DevTools',
    category: 'browser',
    description: '用 Chrome 开发者工具调试网页：控制台、网络请求、性能分析。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', 'chrome-devtools-mcp@latest'],
    needs: 'node',
    acts: true,
    docs: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
  },
  {
    id: 'fetch',
    name: 'Fetch 抓网页',
    category: 'browser',
    description: '抓取网页并转成 Markdown 给模型读（官方参考实现）。',
    kind: 'mcp_stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    needs: 'uv',
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/fetch',
  },
  {
    id: 'github',
    name: 'GitHub（官方远程）',
    category: 'dev',
    description: '读写仓库、Issue、PR、Actions。用你的个人访问令牌登录。',
    kind: 'mcp_http',
    url: 'https://api.githubcopilot.com/mcp/',
    inputs: [
      {
        key: 'token',
        label: 'GitHub 个人访问令牌（PAT）',
        placeholder: 'github_pat_…',
        secret: true,
        header: 'Authorization',
        headerTemplate: 'Bearer {value}',
        help: 'https://github.com/settings/personal-access-tokens',
      },
    ],
    acts: true,
    docs: 'https://github.com/github/github-mcp-server',
  },
  {
    id: 'git',
    name: 'Git 本地仓库',
    category: 'dev',
    description: '查看提交历史、差异、分支，也能提交（官方参考实现）。',
    kind: 'mcp_stdio',
    command: 'uvx',
    args: ['mcp-server-git'],
    inputs: [
      {
        key: 'repo',
        label: '仓库路径（可留空：由模型每次指定）',
        placeholder: 'D:\\my-project',
        optional: true,
        args: ['--repository', '{value}'],
      },
    ],
    needs: 'uv',
    acts: true,
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/git',
  },
  {
    id: 'figma',
    name: 'Figma 设计稿（本机）',
    category: 'dev',
    description: '读取 Figma 桌面版里选中的设计稿，照着写界面。',
    kind: 'mcp_http',
    url: 'http://127.0.0.1:3845/mcp',
    needs: 'app',
    needsNote: '需要 Figma 桌面版：打开设计文件，在快捷操作里搜 Enable desktop MCP server；可能要付费席位',
    docs: 'https://help.figma.com/hc/en-us/articles/35281186390679',
  },
  {
    id: 'dbhub',
    name: '数据库（DBHub）',
    category: 'data',
    description: '连接 PostgreSQL、MySQL、SQL Server、SQLite 等数据库，查表结构和数据。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@bytebase/dbhub'],
    inputs: [
      {
        key: 'dsn',
        label: '数据库连接串',
        placeholder: 'postgres://user:password@localhost:5432/dbname',
        secret: true,
        args: ['--dsn', '{value}'],
      },
    ],
    needs: 'node',
    acts: true,
    docs: 'https://github.com/bytebase/dbhub',
  },
  {
    id: 'memory',
    name: 'Memory 长期记忆',
    category: 'data',
    description: '用知识图谱记住人物、项目和约定，下次对话还能查到（官方参考实现）。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    needs: 'node',
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/memory',
  },
  {
    id: 'sequential-thinking',
    name: 'Sequential Thinking',
    category: 'utility',
    description: '把复杂问题拆成一步步推理，可以回头修正（官方参考实现）。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
    needs: 'node',
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking',
  },
  {
    id: 'time',
    name: 'Time 时间与时区',
    category: 'utility',
    description: '查当前时间、换算时区（官方参考实现）。',
    kind: 'mcp_stdio',
    command: 'uvx',
    args: ['mcp-server-time'],
    needs: 'uv',
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/time',
  },
  {
    id: 'everything',
    name: 'MCP 测试服务器',
    category: 'utility',
    description: '官方的演示服务器，什么都有一点：用来确认 MCP 在本机能不能跑通。',
    kind: 'mcp_stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-everything'],
    needs: 'node',
    docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/everything',
  },
];

/** Fill a catalog entry's inputs into a plugin's command / args / env / headers. */
export function buildFromCatalog(
  entry: McpCatalogEntry,
  values: Record<string, string>,
): { command?: string; args?: string[]; url?: string; env?: Record<string, string>; headers?: Record<string, string>; missing: string[] } {
  const args = [...(entry.args || [])];
  const env: Record<string, string> = {};
  const headers: Record<string, string> = {};
  const missing: string[] = [];
  for (const input of entry.inputs || []) {
    const value = (values[input.key] || '').trim();
    if (!value) {
      if (!input.optional) missing.push(input.label);
      continue;
    }
    if (input.env) env[input.env] = value;
    if (input.header) headers[input.header] = (input.headerTemplate || '{value}').replace('{value}', value);
    if (input.args) args.push(...input.args.map((a) => a.replace('{value}', value)));
  }
  return {
    command: entry.command,
    args: entry.kind === 'mcp_stdio' ? args : undefined,
    url: entry.url,
    env: Object.keys(env).length ? env : undefined,
    headers: Object.keys(headers).length ? headers : undefined,
    missing,
  };
}
