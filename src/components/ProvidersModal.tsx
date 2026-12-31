import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Save,
  Terminal,
  Trash2,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ProviderConfig,
  ProviderConnectionType,
  ProviderHealth,
  ModelPickerSource,
} from '../../shared/types';
import { CLI_MODEL_SOURCES, configuredModelPickerSources, isCodexCliProvider, isCodexSetupProvider, providerMemberName, providerModelId } from '../../shared/providerModels';
import { api } from '../api';
import { useI18n } from '../i18n';
import { connectionIssue, needsEndpointKeyReview, probeState, providerSetupIssue, type ProviderProbe } from '../connectionReadiness';
import { ConnectionGuide, ProviderVerification } from './ConnectionHelp';

interface ProvidersModalProps {
  onHealth?: (health:ProviderHealth[], clis:Record<string,string>)=>void;
  providers: ProviderConfig[];
  onClose: () => void;
  onOpenInvite?: () => void;
  onOpenModels?: (source: ModelPickerSource) => void;
  /** open the user guide at the platform-rules tab */
  onOpenRules?: () => void;
  onSaved: (updated: ProviderConfig[]) => void;
}

interface ProviderQuickGuide {
  steps: string[];
  docsUrl?: string;
  docsLabel?: string;
  apiKeyUrl?: string;
  apiKeyLabel?: string;
  switchToApi?: {
    label: string;
    connectionType: ProviderConnectionType;
    apiBaseUrl: string;
    model: string;
  };
}

const OPENAI_COMPAT_QUICK_FILLS: Array<{
  label: string;
  apiBaseUrl: string;
  model: string;
  relayName?: string;
  keyUrl: string;
}> = [
  {
    label: 'DeepSeek 官方',
    apiBaseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    label: 'OpenAI 官方',
    apiBaseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    label: 'OpenRouter 中转',
    apiBaseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4.5',
    relayName: 'OpenRouter',
    keyUrl: 'https://openrouter.ai/keys',
  },
  {
    label: '硅基流动',
    apiBaseUrl: 'https://api.siliconflow.cn/v1',
    model: 'deepseek-ai/DeepSeek-V3',
    relayName: '硅基流动',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
  },
  {
    label: '通义千问 · 阿里云百炼',
    apiBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: '',
    relayName: '阿里云百炼',
    keyUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    label: '豆包 · 火山方舟',
    apiBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: '',
    relayName: '火山方舟',
    keyUrl: 'https://console.volcengine.com/ark/',
  },
  {
    label: 'Kimi API',
    apiBaseUrl: 'https://api.moonshot.cn/v1',
    model: '',
    relayName: 'Kimi API',
    keyUrl: 'https://platform.kimi.com/',
  },
  {
    label: '智谱 GLM',
    apiBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: '',
    relayName: '智谱 GLM',
    keyUrl: 'https://open.bigmodel.cn/',
  },
  {
    label: 'xAI · Grok',
    apiBaseUrl: 'https://api.x.ai/v1',
    model: '',
    relayName: 'xAI',
    keyUrl: 'https://console.x.ai/',
  },
  {
    label: 'Mistral',
    apiBaseUrl: 'https://api.mistral.ai/v1',
    model: '',
    relayName: 'Mistral',
    keyUrl: 'https://console.mistral.ai/',
  },
  {
    label: 'Groq',
    apiBaseUrl: 'https://api.groq.com/openai/v1',
    model: '',
    relayName: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
  },
  {
    label: '本机 Ollama（免 Key）',
    apiBaseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5-coder:14b',
    keyUrl: 'https://ollama.com/download',
  },
];

function getProviderGuide(p: ProviderConfig): ProviderQuickGuide {
  const connType: ProviderConnectionType = p.connectionType || 'cli';
  const id = (p.id || '').toLowerCase();
  const cmd = (p.command || '').toLowerCase();
  const base = (p.apiBaseUrl || '').toLowerCase();

  if (connType === 'cli') {
    if (id.includes('claude') || cmd === 'claude') {
      return {
        docsUrl: 'https://docs.anthropic.com/en/docs/claude-code/overview',
        docsLabel: 'Claude Code 文档',
        apiKeyUrl: 'https://console.anthropic.com/settings/keys',
        apiKeyLabel: '获取 Claude API Key',
        switchToApi: {
          label: '改用 Claude API 直连',
          connectionType: 'anthropic_api',
          apiBaseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-5',
        },
        steps: [
          '点击下方「终端运行」先安装 Claude Code CLI（需本机已装 Node.js / npm）。',
          '点击登录行的「终端运行」，在弹出的窗口中按提示打开浏览器完成 Claude Pro / Max 授权。',
          '授权完成后点「刷新状态」，看到「已找到 claude」后点「发送测试消息」确认能回复，再点底部保存。',
          '登录后点击「选择 Claude Code 模型」，勾选要入群的模型，再按模型名 @。',
        ],
      };
    }
    if (id.includes('gemini') || cmd === 'agy' || cmd === 'gemini') {
      const isAgy = cmd === 'agy' || (p.installCmd || '').includes('antigravity.google');
      return {
        docsUrl: isAgy
          ? 'https://antigravity.google/docs/getting-started'
          : 'https://antigravity.google/docs/cli/reference',
        docsLabel: 'Antigravity CLI 文档',
        apiKeyUrl: 'https://aistudio.google.com/apikey',
        apiKeyLabel: '获取 AI Studio Key',
        switchToApi: {
          label: '改用 Gemini API 直连',
          connectionType: 'gemini_api',
          apiBaseUrl: 'https://generativelanguage.googleapis.com',
          model: 'gemini-2.5-pro',
        },
        steps: isAgy
          ? [
              '点击下方安装行的「终端运行」安装官方 Antigravity CLI（agy，默认安装到 %LOCALAPPDATA%\\agy\\bin）。',
              '点击登录行的「终端运行」启动 agy，用个人 Google / Antigravity 账号完成浏览器授权登录（运行 agy models 可查看模型名）。',
              '授权完成后点「刷新状态」，看到「已找到 agy」后点底部保存（无需重启应用）。',
            ]
          : [
              'Google 已停用旧版 gemini CLI 的个人账号登录，建议改用官方 Antigravity CLI（把命令改为 agy、参数改为 -p --output-format text）。',
              '或者直接点右侧「改用 Gemini API 直连」，用 Google AI Studio API Key 即可免 OAuth 登录直接使用。',
              '配置完成后点「刷新状态」并保存。',
            ],
      };
    }
    if (id.includes('codex') || cmd === 'codex') {
      return {
        docsUrl: 'https://github.com/openai/codex',
        docsLabel: 'Codex CLI 文档',
        apiKeyUrl: 'https://platform.openai.com/api-keys',
        apiKeyLabel: '获取 OpenAI API Key',
        switchToApi: {
          label: '改用 OpenAI API 直连',
          connectionType: 'openai_api',
          apiBaseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o',
        },
        steps: [
          '点「安装」行的「终端运行」安装 Codex 命令行（需要本机有 Node.js / npm）。',
          '点「登录」行的「终端运行」，用 ChatGPT 账号（Plus / Pro / Team 等）授权；在终端输入 codex login status，看到 Logged in 就是登录好了。',
          '回到这里点「刷新状态」，看到「已找到 codex」后先选择具体模型，再测试发送。',
          '登录后点「选择 Codex 模型」，勾选你需要的模型。保存后可在输入框里按模型名 @。',
        ],
      };
    }
    if (id.includes('ollama') || cmd === 'ollama') {
      return {
        docsUrl: 'https://ollama.com/download',
        docsLabel: '下载 Ollama / 查看模型库',
        switchToApi: {
          label: '改用本机 Ollama API（免 Key）',
          connectionType: 'openai_api',
          apiBaseUrl: 'http://127.0.0.1:11434/v1',
          model: 'qwen2.5-coder:14b',
        },
        steps: [
          '点击「下载 Ollama」或安装行的「终端运行」安装 Ollama 客户端并启动。',
          '点击拉取模型行的「终端运行」下载本地模型（如 qwen2.5-coder:14b，纯本地 0 费用）。',
          '下载完成后点「刷新状态」确认就绪，或点右侧一键切为本机 API 直连。',
        ],
      };
    }
    return {
      steps: [
        '把下面「CLI 命令名」和「CLI 参数」改成你本机工具的无头调用方式（支持从 stdin 读取提示词）。',
        '先在本机终端确认该命令可直接输出文本，再点右上角「刷新状态」检测命令是否在 PATH 中。',
        '如果用的是网页版/桌面聊天窗口（如豆包、Cursor、WorkBuddy），建议点顶部「邀请 AI 窗口」更省事。',
      ],
    };
  }

  // API modes
  if (connType === 'anthropic_api') {
    return {
      apiKeyUrl: 'https://console.anthropic.com/settings/keys',
      apiKeyLabel: '前往 Anthropic 获取 Key',
      steps: [
        '点击右侧「前往 Anthropic 获取 Key」登录控制台并创建一个 sk-ant-... 密钥。',
        '将密钥粘贴到下方 API Key 输入框，按需确认 Model ID（如 claude-sonnet-4-5）。',
        '点「发送测试消息」看到绿色通过提示后，点底部「保存模型池」。',
      ],
    };
  }
  if (connType === 'gemini_api') {
    return {
      apiKeyUrl: 'https://aistudio.google.com/apikey',
      apiKeyLabel: '前往 Google AI Studio 获取 Key',
      steps: [
        '点击右侧「前往 Google AI Studio 获取 Key」一键创建免费/付费 API Key。',
        '粘贴到下方 API Key 输入框，模型名可保持 gemini-2.5-pro 或改为 gemini-2.5-flash。',
        '点「发送测试消息」验证通过后，点底部「保存模型池」。',
      ],
    };
  }
  if (connType === 'azure_openai') {
    return {
      apiKeyUrl: 'https://portal.azure.com/',
      apiKeyLabel: '前往 Azure Portal',
      steps: [
        '在 Azure OpenAI 资源页的「密钥和终结点」复制 Endpoint URL 和 KEY 1。',
        '模型名称栏填写你在 Azure AI Foundry 里创建的 Deployment 部署名（非基础模型名）。',
        '点「发送测试消息」验证通过后，点底部「保存模型池」。',
      ],
    };
  }
  if (base.includes('deepseek')) {
    return {
      apiKeyUrl: 'https://platform.deepseek.com/api_keys',
      apiKeyLabel: '前往 DeepSeek 开放平台获取 Key',
      steps: [
        '点击右侧「前往 DeepSeek 开放平台获取 Key」新建一个 API Key。',
        '把 sk-... 粘贴到下方 API Key 框，模型可填 deepseek-chat 或 deepseek-reasoner。',
        '点「发送测试消息」验证通过后，点底部「保存模型池」。',
      ],
    };
  }
  if (/127\.0\.0\.1|localhost/.test(base)) {
    return {
      docsUrl: 'https://ollama.com/download',
      docsLabel: '打开 Ollama 官网',
      steps: [
        '确认本机 Ollama 或本地 OpenAI 兼容服务已启动（默认端口 11434）。',
        '本机服务无需填写 API Key，直接确认模型名（如 qwen2.5-coder:14b）已拉取即可。',
        '点「发送测试消息」验证通过后保存。',
      ],
    };
  }
  return {
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    apiKeyLabel: 'OpenAI Key 入口',
    steps: [
      '可先点下方快捷按钮一键填入 DeepSeek / OpenAI / OpenRouter / 硅基流动 / 本机 Ollama 的地址与默认模型。',
      '前往对应平台获取 API Key 并粘贴到下方输入框。',
      '点「发送测试消息」变绿后，点底部「保存模型池」。',
    ],
  };
}

const CONNECTION_LABELS: Record<ProviderConnectionType, string> = {
  cli: '订阅制（本地 CLI）',
  openai_api: 'OpenAI 兼容 API',
  azure_openai: 'Azure OpenAI API',
  anthropic_api: 'Anthropic API',
  gemini_api: 'Gemini API',
};

const API_PRESETS: Array<{
  label: string;
  labelEn: string;
  cli?: boolean;
  create: () => ProviderConfig;
}> = [
  {
    label: '+ DeepSeek API',
    labelEn: '+ DeepSeek API',
    create: () => ({
      id: `deepseek_${Date.now().toString(36).slice(-4)}`,
      name: 'DeepSeek',
      shortName: 'DeepSeek',
      accentColor: '#4f46e5',
      connectionType: 'openai_api',
      subscriptionHint: 'OpenAI 兼容 API（DeepSeek 官方或中转）',
      command: 'api',
      args: [],
      inputMode: 'stdin',
      apiBaseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      installCmd: '',
      loginCmd: '',
      docsHint: '填入 DeepSeek API Key 即可直接在聊天室 @DeepSeek 或分配到任意板块。',
      timeoutSec: 180,
      forceMock: false,
    }),
  },
  {
    label: '+ OpenAI 兼容 API',
    labelEn: '+ OpenAI-Compat API',
    create: () => ({
      id: `openai_${Date.now().toString(36).slice(-4)}`,
      name: 'OpenAI 兼容模型',
      shortName: 'GPT / 兼容',
      accentColor: '#059669',
      connectionType: 'openai_api',
      subscriptionHint: '通吃 OpenAI / Kimi / Qwen / 智谱 / OpenRouter / 硅基流动 / OneAPI',
      command: 'api',
      args: [],
      inputMode: 'stdin',
      apiBaseUrl: 'https://api.openai.com/v1',
      apiKey: '',
      model: 'gpt-4o',
      installCmd: '',
      loginCmd: '',
      docsHint: '修改 Base URL、API Key 和模型名即可接入任意 OpenAI 兼容服务。',
      timeoutSec: 180,
      forceMock: false,
    }),
  },
  {
    label: '+ Azure OpenAI',
    labelEn: '+ Azure OpenAI',
    create: () => ({
      id: `azure_${Date.now().toString(36).slice(-4)}`,
      name: 'Azure OpenAI',
      shortName: 'Azure GPT',
      accentColor: '#0284c7',
      connectionType: 'azure_openai',
      subscriptionHint: 'Azure OpenAI（使用 api-key 请求头与 Deployment 部署名）',
      command: 'api',
      args: [],
      inputMode: 'stdin',
      apiBaseUrl: 'https://<your-resource>.openai.azure.com',
      apiKey: '',
      model: 'gpt-4o',
      installCmd: '',
      loginCmd: '',
      docsHint: 'Base URL 填 Azure Resource Endpoint（或完整含 api-version 的部署 URL），模型名称填 Deployment Name。',
      timeoutSec: 180,
      forceMock: false,
    }),
  },
  {
    label: '+ Claude API',
    labelEn: '+ Claude API',
    create: () => ({
      id: `claude_api_${Date.now().toString(36).slice(-4)}`,
      name: 'Claude API',
      shortName: 'Claude API',
      accentColor: '#d97706',
      connectionType: 'anthropic_api',
      subscriptionHint: 'Anthropic Messages API（官方或代理）',
      command: 'api',
      args: [],
      inputMode: 'stdin',
      apiBaseUrl: 'https://api.anthropic.com',
      apiKey: '',
      model: 'claude-sonnet-4-5',
      installCmd: '',
      loginCmd: '',
      docsHint: '填入 Anthropic API Key 即可按量直连 Claude。',
      timeoutSec: 180,
      forceMock: false,
    }),
  },
  {
    label: '+ Gemini API',
    labelEn: '+ Gemini API',
    create: () => ({
      id: `gemini_api_${Date.now().toString(36).slice(-4)}`,
      name: 'Gemini API',
      shortName: 'Gemini API',
      accentColor: '#2563eb',
      connectionType: 'gemini_api',
      subscriptionHint: 'Google Gemini REST API（AI Studio Key）',
      command: 'api',
      args: [],
      inputMode: 'stdin',
      apiBaseUrl: 'https://generativelanguage.googleapis.com',
      apiKey: '',
      model: 'gemini-2.5-pro',
      installCmd: '',
      loginCmd: '',
      docsHint: '填入 Google AI Studio Key 即可直连 Gemini API。',
      timeoutSec: 180,
      forceMock: false,
    }),
  },
  {
    cli: true,
    label: '+ Antigravity CLI (agy)',
    labelEn: '+ Antigravity CLI (agy)',
    create: () => ({
      id: `agy_${Date.now().toString(36).slice(-4)}`,
      name: 'Antigravity CLI (Gemini)',
      shortName: 'Gemini (agy)',
      accentColor: '#2563eb',
      connectionType: 'cli',
      subscriptionHint: 'Google 账号 / Antigravity 订阅（官方 Antigravity CLI · agy）',
      command: 'agy',
      args: ['-p', '--output-format', 'text'],
      inputMode: 'stdin',
      modelFlag: '--model',
      model: '',
      installCmd: 'irm https://antigravity.google/cli/install.ps1 | iex',
      loginCmd: 'agy',
      docsHint: '首次运行 agy 完成 Google / Antigravity 登录，支持 agy -p --output-format text 读取 stdin 执行。',
      timeoutSec: 300,
      forceMock: false,
    }),
  },
  {
    cli: true,
    label: '+ 订阅制 CLI',
    labelEn: '+ Local CLI',
    create: () => ({
      id: `cli_${Date.now().toString(36).slice(-4)}`,
      name: '自定义订阅 CLI',
      shortName: '新 CLI',
      accentColor: '#0891b2',
      connectionType: 'cli',
      subscriptionHint: '本机官方订阅 CLI 或本地 Ollama / 自定义脚本',
      command: 'claude',
      args: ['-p'],
      inputMode: 'stdin',
      modelFlag: '--model',
      model: '',
      installCmd: '# 填写该 CLI 的安装命令',
      loginCmd: '# 完成该 CLI 的订阅登录',
      docsHint: '支持任意读取 stdin 或参数的本地命令行工具。',
      timeoutSec: 300,
      forceMock: false,
    }),
  },
];

export const ProvidersModal: React.FC<ProvidersModalProps> = ({
  providers,
  onClose,
  onOpenInvite,
  onOpenModels,
  onOpenRules,
  onSaved, onHealth,
}) => {
  const { isEn, tr } = useI18n();
  const [draft, setDraft] = useState<ProviderConfig[]>(() =>
    structuredClone(providers).map((p) => ({
      ...p,
      connectionType: p.connectionType || 'cli',
    })),
  );
  const initial = React.useRef(draft);
  const dirty = draft !== initial.current && JSON.stringify(draft) !== JSON.stringify(initial.current);
  const [route, setRoute] = useState<'cli' | 'api' | 'desktop'>('cli');
  const [inventory,setInventory]=useState<{state:string;apps:{name:string;source:string}[]}>();
  const installedApps=inventory?.apps ?? [];
  const [expanded, setExpanded] = useState<string | null>(null);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [saveError, setSaveError] = useState(false);
  const pendingCard = React.useRef<string | null>(null);
  const card = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (expanded && expanded === pendingCard.current && card.current) {
      card.current.focus({ preventScroll: true });
      card.current.scrollIntoView({ block: 'start' });
      pendingCard.current = null;
    }
  }, [expanded]);
  const [health, setHealth] = useState<ProviderHealth[]>([]);
  const [cliHints,setCliHints]=useState<Record<string,string>>({});
  const [localClis, setLocalClis] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const checkId = React.useRef(0);
  const [saving, setSaving] = useState(false);
  const requestLeave = (action: () => void) => {
    if (saving) return;
    if (dirty) setLeave(() => action);
    else action();
  };
  const [copiedKey, setCopiedKey] = useState('');
  const [copyOpenTerminal, setCopyOpenTerminal] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('providers_copy_open_terminal');
      return saved === '1';
    } catch {
      return false;
    }
  });
  const [terminalNotice, setTerminalNotice] = useState<Record<string, string>>({});
  const [visibleKeys, setVisibleKeys] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<Record<string, ProviderProbe>>({});
  const inFlight = React.useRef(new Set<string>());
  const savedById = new Map(initial.current.map(provider => [provider.id, provider]));
  const needsKeyReview = (provider: ProviderConfig) => needsEndpointKeyReview(provider, savedById.get(provider.id));
  const hasKeyReview = draft.some(needsKeyReview);

  const runHealthCheck = async () => {
    const id = ++checkId.current;
    setChecking(true);
    setCheckFailed(false);
    try {
      const res = await api.checkProviders(true);
      if (id !== checkId.current) return;
      setHealth(res.health);
      onHealth?.(res.health,res.localClis ?? {});
      setCliHints(res.cliHints ?? {});
      setInventory(res.desktopApps);
      setLocalClis(res.localClis ?? {});
    } catch {
      if (id !== checkId.current) return;
      setHealth([]);
      setLocalClis({});
      setCliHints({});
      setInventory(undefined);
      setCheckFailed(true);
    } finally {
      if (id === checkId.current) setChecking(false);
    }
  };

  useEffect(() => {
    void runHealthCheck();
  }, []);

  const healthMap = new Map(health.map((h) => [h.id, h]));

  const updateField = (idx: number, patch: Partial<ProviderConfig>) => {
    setDraft((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        return {
          ...item,
          ...patch,
          ...('model' in patch && patch.model !== item.model && {
            catalogLabel: isCodexCliProvider(item) ? patch.model?.trim() || undefined : undefined,
            ...(!patch.model?.trim() && { shortName: item.name || item.shortName }),
          }),
        };
      }),
    );
  };

  const switchConnectionType = (idx: number, nextType: ProviderConnectionType) => {
    setDraft((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const patch: Partial<ProviderConfig> = { connectionType: nextType };
        if (nextType === 'openai_api' && !item.apiBaseUrl) {
          patch.apiBaseUrl = 'https://api.openai.com/v1';
          if (!item.model) patch.model = 'gpt-4o';
        } else if (nextType === 'azure_openai' && !item.apiBaseUrl) {
          patch.apiBaseUrl = 'https://<your-resource>.openai.azure.com';
          if (!item.model) patch.model = 'gpt-4o';
        } else if (nextType === 'anthropic_api' && !item.apiBaseUrl) {
          patch.apiBaseUrl = 'https://api.anthropic.com';
          if (!item.model) patch.model = 'claude-sonnet-4-5';
        } else if (nextType === 'gemini_api' && !item.apiBaseUrl) {
          patch.apiBaseUrl = 'https://generativelanguage.googleapis.com';
          if (!item.model) patch.model = 'gemini-2.5-pro';
        }
        return { ...item, ...patch };
      }),
    );
  };

  const addPreset = (creator: () => ProviderConfig) => {
    const added = creator();
    pendingCard.current = added.id;
    setExpanded(added.id);
    setDraft(prev => [added, ...prev]);
  };

  const removeProvider = (idx: number) => {
    if (draft.length <= 1) return;
    setDraft((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleTestApi = async (provider: ProviderConfig) => {
    if (inFlight.current.has(provider.id) || providerSetupIssue(provider) || needsKeyReview(provider)) return;
    inFlight.current.add(provider.id);
    setTestResults((prev) => ({ ...prev, [provider.id]: { snapshot: provider } }));
    try {
      const res = await api.testProvider(provider);
      const ok = res.ok === true;
      setTestResults((prev) => ({
        ...prev, [provider.id]: { snapshot: provider, result: {
          ok, latencyMs: res.latencyMs, issue: ok ? undefined : connectionIssue(res.message || ''),
        } },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev, [provider.id]: { snapshot: provider, result: {
          ok: false, latencyMs: -1, issue: connectionIssue(err instanceof Error ? err.message : ''),
        } },
      }));
    } finally {
      inFlight.current.delete(provider.id);
    }
  };

  const toggleCopyOpenTerminal = (checked: boolean) => {
    setCopyOpenTerminal(checked);
    try {
      localStorage.setItem('providers_copy_open_terminal', checked ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const copyCmd = async (
    key: string,
    text: string,
    opts?: { providerId?: string; title?: string },
  ) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        if (!document.execCommand('copy')) throw new Error();
      } catch {
        if (opts?.providerId) {
          setTerminalNotice((prev) => ({
            ...prev, [opts.providerId!]: tr('复制失败，请手动选择命令。', 'Could not copy. Select the command manually.'),
          }));
        }
        return;
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
    if (copyOpenTerminal) {
      try {
        await api.launchProviderTerminal(text, opts?.title || '本机终端', false);
        if (opts?.providerId) {
          setTerminalNotice((prev) => ({
            ...prev,
            [opts.providerId!]: '已复制命令并自动弹出本机终端，直接按 Ctrl+V / 右键粘贴回车即可',
          }));
        }
      } catch (err) {
        if (opts?.providerId) {
          setTerminalNotice((prev) => ({
            ...prev,
            [opts.providerId!]: tr('命令已复制，未能打开终端。', 'Command copied; could not open a terminal.'),
          }));
        }
      }
    }
  };

  const launchInTerminal = async (providerId: string, cmd: string, title: string) => {
    const clean = cmd.trim();
    if (!clean || clean.startsWith('#')) {
      setTerminalNotice((prev) => ({ ...prev, [providerId]: '当前命令是注释占位，请先填写实际命令' }));
      return;
    }
    try {
      await api.launchProviderTerminal(clean, title, true);
      setTerminalNotice((prev) => ({
        ...prev,
        [providerId]: '已弹出本机终端运行命令；安装或登录完成后点右上角「检测环境」刷新状态',
      }));
    } catch (err) {
      setTerminalNotice((prev) => ({
        ...prev,
        [providerId]: tr('未能打开终端。复制命令后可手动运行。', 'Could not open a terminal. Copy the command and run it manually.'),
      }));
    }
  };

  const openExternal = (url: string) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSave = async () => {
    if (hasKeyReview || saving) return;
    setSaveError(false);
    setSaving(true);
    try {
      const res = await api.saveProviders(draft);
      onSaved(res.providers);
      onClose();
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  const detected = CLI_MODEL_SOURCES.filter((source) => localClis[source.id]);
  const renderStatus = (h: ProviderHealth | undefined, label: string) => {
    if (checking || !h || h.lookupFailed) {
      const status = checking ? tr('检测中…', 'Checking…')
        : checkFailed || h?.lookupFailed ? tr('检测失败', 'Check failed')
        : tr('保存后检测', 'Save to check');
      return <span className="health-pill">{label} · {status}</span>;
    }
    if(h.installed && !h.version)return <span className="health-pill" title={h.resolvedPath}>{label} · {tr('已发现，版本未验证','Found, version unverified')}</span>;
    return (
      <span className={`health-pill ${h.installed ? 'ok' : 'miss'}`} title={[h.resolvedPath, h.version].filter(Boolean).join('\n')}>
        {h.installed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
        {h.installed ? tr(`已找到 ${label}`, `${label} found`) : tr(`未检测到 ${label}`, `${label} not found`)}
      </span>
    );
  };

  return (
    <div className="modal-backdrop" onClick={() => requestLeave(onClose)}>
      <div className="modal modal-xl pool-panel" role="dialog" aria-modal="true" aria-labelledby="pool-title"
        onClick={e => e.stopPropagation()} onKeyDown={e => {
          if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing) return;
          e.stopPropagation();
          if (leave) setLeave(null);
          else requestLeave(onClose);
        }}>
        <div className="modal-header">
          <h2 id="pool-title">{tr('模型池', 'Model pool')}</h2>
          <button className="btn btn-sm" onClick={runHealthCheck} disabled={checking}>
            <RefreshCw size={13} className={checking ? 'spin' : ''} />
            {checking ? tr('检测中…', 'Checking…') : tr('检测环境', 'Check environment')}
          </button>
          <button autoFocus className="btn btn-sm" aria-label={tr('关闭', 'Close')} onClick={() => requestLeave(onClose)}><X size={15} /></button>
        </div>
        <div className="modal-body">
          <div className="pool-routes">
            <button aria-pressed={route === 'cli'} onClick={() => setRoute('cli')}>{tr('本机 CLI', 'Local CLI')}</button>
            <button aria-pressed={route==='desktop'} onClick={()=>setRoute('desktop')}>
              {tr('桌面客户端','Desktop apps')} {inventory?.state==='ok' ? installedApps.length : ''}
            </button>
            <button aria-pressed={route === 'api'} onClick={() => setRoute('api')}>{tr('API 直连', 'Direct API')}</button>
            {onOpenInvite && <button onClick={() => requestLeave(onOpenInvite)}>{tr('邀请 AI 窗口', 'Invite AI')} <ArrowRight size={13}/></button>}
          </div>
          <ConnectionGuide route={route} />
          {route==='desktop' ? <section className="pool-desktops">
            {(checking || inventory?.state!=='ok' || !installedApps.length) && <p className="pool-hint" role="status">
              {checking ? tr('检测中…','Checking…') : inventory?.state==='unsupported' ? tr('仅支持 Windows','Windows only')
                : inventory?.state!=='ok' ? tr('检测失败，请重试','Could not scan. Try again.') : tr('未找到客户端','No apps found')}
            </p>}
            <ul>{installedApps.map(({name})=>
              <li key={name}><strong>{name}</strong>
                {name==='豆包' && <span className="health-pill">{tr('有收发入口，未验证','Relay available; not verified')}</span>}
              </li>)}</ul>
            <details className="pool-tools">
              <summary>{tr('找不到应用？','Missing an app?')}</summary>
              <p className="pool-hint">{tr('便携版可在开始菜单添加同名快捷方式，再点「检测环境」。','Add a Start menu shortcut with the app name, then scan again.')}</p>
            </details>
          </section> : <>
          {route === 'cli' ? <>
          {(checking || checkFailed || !detected.length) && <p className="pool-hint" role="status">
            {checking ? tr('检测中…','Checking…') : checkFailed ? tr('检测失败，请重试','Could not scan. Try again.') : tr('未找到本机 CLI','No local CLI found')}
          </p>}
          {onOpenModels && detected.length>0 && (
            <div className="model-picker-sources" aria-label={tr('选择模型','Choose a model')}>
              {detected.map(source =>
                <button type="button" key={source.id} className="btn btn-sm" title={localClis[source.id]} onClick={() => requestLeave(() => onOpenModels(source))}>
                  {source.label}<ArrowRight size={13}/>
                </button>)}
            </div>
          )}
          {onOpenModels && !checking && detected.length<CLI_MODEL_SOURCES.length && <details className="pool-tools">
            <summary>{tr('更多 CLI','More CLIs')}</summary>
            <div className="model-picker-sources">
              {CLI_MODEL_SOURCES.filter(source=>!localClis[source.id]).map(source=>
                <button type="button" key={source.id} className="btn btn-sm" onClick={()=>requestLeave(()=>onOpenModels(source))}>
                  <UserPlus size={13}/>{source.label}
                </button>)}
            </div>
            {cliHints.antigravity && !localClis.antigravity && <p className="pool-hint">{tr('Antigravity 仅检测到桌面版。','Only the Antigravity desktop app was found.')}</p>}
            {cliHints.copilot && !localClis.copilot && <p className="pool-hint">{tr('未找到独立的 Copilot CLI。','Standalone Copilot CLI not found.')}</p>}
          </details>}
          <details className="pool-tools">
            <summary>{tr('工具与终端', 'Local tools and terminal settings')}</summary>
          <div
            style={{
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
              padding: '8px 12px',
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <strong>{tr('本机工具：', 'Local Tools:')}</strong>
              {renderStatus(healthMap.get('git'), 'git')}
              {renderStatus(healthMap.get('gh'), tr('gh（可选）', 'gh (optional)'))}
            </div>

            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label
                className="copy-terminal-toggle"
                title={tr(
                  '开启后，点任意命令的「复制」按钮都会顺便弹出一个本机终端窗口，直接 Ctrl+V 就能粘贴执行',
                  'When enabled, clicking Copy also opens a local PowerShell terminal ready for Ctrl+V',
                )}
              >
                <input
                  type="checkbox"
                  checked={copyOpenTerminal}
                  onChange={(e) => toggleCopyOpenTerminal(e.target.checked)}
                />
                <Terminal size={12} />
                <span>{tr('复制命令后自动打开终端', 'Auto-open terminal on copy')}</span>
              </label>
              <button
                type="button"
                className="btn btn-sm"
                title={tr('直接打开一个空白本机 PowerShell 终端', 'Open a blank local PowerShell window')}
                onClick={() => void api.launchProviderTerminal('', 'Local Terminal', false)}
              >
                <Terminal size={12} />
                <span>{tr('打开终端', 'Open Terminal')}</span>
              </button>
            </div>
          </div>

          </details>
          </> : <>
            {onOpenModels && configuredModelPickerSources(providers).map(source =>
              <button key={source.id} className="btn btn-sm" onClick={() => requestLeave(() => onOpenModels(source))}>
                {tr(`选择 ${source.label} 模型`, `Choose ${source.label} models`)}
              </button>)}
          </>}
          <div className="pool-presets">
            {API_PRESETS.filter(preset => Boolean(preset.cli) === (route === 'cli')).map(preset =>
              <button key={preset.label} className="btn btn-sm" onClick={() => addPreset(preset.create)}>
                {isEn ? preset.labelEn : preset.label}
              </button>)}
          </div>
          <div className="pool-caption">
            <strong>{tr('模型配置', 'Configurations')} · {draft.length}</strong>
            {onOpenRules && <button className="guide-inline-link" onClick={onOpenRules}>{tr('订阅与 API 规则', 'Subscription and API rules')}</button>}
          </div>
          {draft.map((p, idx) => {
            const connType: ProviderConnectionType = p.connectionType || 'cli';
            const isApi = connType !== 'cli';
            const saved = healthMap.get(p.id);
            const h = saved?.command === p.command ? saved : undefined;
            const probe = testResults[p.id];
            const setupIssue = providerSetupIssue(p);
            const keyReview = needsKeyReview(p);
            const configHint = keyReview ? tr('线路已更改，请重新输入该服务的密钥或清空旧密钥。', 'Endpoint changed. Enter the correct key for this service or clear the old key.')
              : setupIssue === 'key' ? tr('缺少 API 密钥', 'API key needed')
              : setupIssue === 'deployment' ? tr('缺少 Azure 部署名', 'Azure deployment name needed')
              : setupIssue === 'model' ? tr('缺少模型 ID', 'Model ID needed')
              : setupIssue === 'endpoint' ? tr('请填写有效的 HTTP(S) 服务地址，不要在 URL 中加入凭证。', 'Enter a valid HTTP(S) endpoint without credentials in the URL.')
              : setupIssue === 'command' ? tr('缺少 CLI 命令', 'CLI command needed')
              : setupIssue === 'codex-model' ? tr('先选择一个具体的 Codex 模型，再测试。', 'Choose a specific Codex model before testing.')
              : setupIssue === 'mock' ? tr('当前使用模拟模式，不可验证真实发送。', 'This configuration uses simulation and cannot verify a real send.')
              : undefined;
            const guide = getProviderGuide(p);
            const guideSteps = !isEn ? guide.steps : isApi ? [
              'Use the provider console for the service URL and credentials.',
              connType === 'azure_openai' ? 'Enter the deployment name, not the base model name.' : 'Enter the exact model ID from that provider.',
              'Use Send test message to verify a text reply. Save the connection before refreshing the model catalog.',
            ] : [
              'Use the official installation and sign-in instructions below, then check the environment again.',
              'Choose a specific model if prompted. Discovery alone does not confirm your sign-in.',
              'Send a test message, then save your changes.',
            ];
            const connLabelMap: Record<ProviderConnectionType, string> = isEn
              ? {
                  cli: 'Subscription (Local CLI)',
                  openai_api: 'OpenAI-Compatible API',
                  azure_openai: 'Azure OpenAI API',
                  anthropic_api: 'Anthropic API',
                  gemini_api: 'Gemini API',
                }
              : CONNECTION_LABELS;

            return (
              <div key={p.id} className="provider-card" tabIndex={-1} ref={expanded === p.id ? card : undefined}>
                <div className="provider-card-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: p.accentColor,
                      }}
                    />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>
                        {isCodexSetupProvider(p)
                          ? tr('Codex CLI 设置', 'Codex CLI setup')
                          : providerMemberName(p)}
                        <span className="conn-type-badge">
                          {connLabelMap[connType]}
                        </span>
                      </div>
                      {expanded===p.id && p.subscriptionHint && <small>{p.subscriptionHint}</small>}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {isApi ? (
                      <span className="health-pill">
                        {configHint ? tr('配置待完善', 'Setup incomplete')
                          : tr('已配置，非连通证明', 'Configured, not proof of connectivity')}
                      </span>
                    ) : renderStatus(h, p.command)}
                    {probeState(p, probe) === 'verified' && <span className="health-pill ok">
                      {tr('真实文本发送已验证', 'Real text send verified')}
                    </span>}
                    {!isApi && h?.command === 'agy' && !h.installed && localClis['gemini-cli'] && (
                      <span className="health-pill ok" title={localClis['gemini-cli']}>
                        {tr('已找到 Gemini CLI，可在上方选择模型', 'Gemini CLI found. Choose models above.')}
                      </span>
                    )}

                    <button className="btn btn-sm" aria-expanded={expanded === p.id} aria-controls={`provider-config-${idx}`}
                      onClick={() => {
                        pendingCard.current = expanded === p.id ? null : p.id;
                        setExpanded(pendingCard.current);
                      }}>
                      {expanded === p.id ? tr('收起', 'Collapse') : tr('配置', 'Configure')}
                    </button>
                    {expanded === p.id && draft.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        title={tr('删除此模型', 'Delete model')}
                        onClick={() => removeProvider(idx)}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>

                {expanded === p.id && <div id={`provider-config-${idx}`}>
                {/* Common row: Display Name + Relay + Connection Mode */}
                <div className="grid-2" style={{ marginTop: 10 }}>
                  <div className="field" style={{ marginBottom: 8 }}>
                    <label>{tr('成员昵称（可选）', 'Member nickname (optional)')}</label>
                    <input
                      className="input"
                      placeholder={providerMemberName({ ...p, displayNameOverride: undefined })}
                      value={p.displayNameOverride || ''}
                      onChange={(e) =>
                        updateField(idx, { displayNameOverride: e.target.value })
                      }
                    />
                  </div>
                  <div className="field" style={{ marginBottom: 8 }}>
                    <label>{tr('中转 / 平台名（可选，如 WorkBuddy / OpenRouter）', 'Relay / Platform (optional)')}</label>
                    <input
                      className="input"
                      placeholder={tr('直连官方留空；中转填名称，自动加括号', 'Leave blank for direct; relay name adds suffix')}
                      value={p.relayName || ''}
                      onChange={(e) => updateField(idx, { relayName: e.target.value })}
                    />
                  </div>
                </div>

                <div className="field" style={{ marginBottom: 8 }}>
                  <label>{tr('接入方式（订阅制 CLI 或 API）', 'Connection Type (CLI or Direct API)')}</label>
                  <select
                    className="select"
                    value={connType}
                    onChange={(e) =>
                      switchConnectionType(idx, e.target.value as ProviderConnectionType)
                    }
                  >
                    <option value="cli">{tr('订阅制（调用本机官方 CLI / Ollama）', 'Subscription (Local CLI / Ollama)')}</option>
                    <option value="openai_api">{tr('API · OpenAI 兼容（OpenAI / DeepSeek / Kimi / Qwen / 中转）', 'API · OpenAI-Compatible (OpenAI / DeepSeek / OpenRouter)')}</option>
                    <option value="azure_openai">{tr('API · Azure OpenAI（api-key 头 + Deployment 部署名）', 'API · Azure OpenAI (api-key + Deployment)')}</option>
                    <option value="anthropic_api">{tr('API · Anthropic（Claude 官方或兼容代理）', 'API · Anthropic (Claude Official or Proxy)')}</option>
                    <option value="gemini_api">{tr('API · Google Gemini REST', 'API · Google Gemini REST')}</option>
                  </select>
                </div>

                {!isApi && keyReview && <div className="pool-hint">
                  {configHint} <button type="button" className="btn btn-sm" onClick={() => updateField(idx, { apiKey: '' })}>
                    {tr('清空旧 API 密钥', 'Clear previous API key')}
                  </button>
                </div>}
                {isApi ? (
                  <>
                    {/* API Step-by-Step Guide & Quick Actions */}
                    <div className="provider-guide-box">
                      <div className="provider-guide-head">
                        <strong>{tr('配置步骤', 'Setup steps')}</strong>
                        <div className="provider-quick-links">
                          {guide.apiKeyUrl && (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => openExternal(guide.apiKeyUrl!)}
                            >
                              <KeyRound size={11} />
                              <span>{isEn ? 'Provider console' : guide.apiKeyLabel || '去官网获取 API Key'}</span>
                              <ExternalLink size={11} />
                            </button>
                          )}
                          {guide.docsUrl && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => openExternal(guide.docsUrl!)}
                            >
                              <span>{isEn ? 'Official documentation' : guide.docsLabel || '官方文档'}</span>
                              <ExternalLink size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                      <ol className="provider-guide-steps">
                        {guideSteps.map((s, si) => (
                          <li key={si}>{s}</li>
                        ))}
                      </ol>
                      {connType === 'openai_api' && (
                        <div className="provider-quick-fills">
                          <span className="provider-quick-fills-label">{tr('一键填地址：', 'Endpoint presets:')}</span>
                          {OPENAI_COMPAT_QUICK_FILLS.map((qf) => (
                            <button
                              key={qf.label}
                              type="button"
                              className="preset-chip"
                              title={qf.model ? `填入 ${qf.apiBaseUrl} / ${qf.model}` : `填入 ${qf.apiBaseUrl}`}
                              onClick={() =>
                                updateField(idx, {
                                  apiBaseUrl: qf.apiBaseUrl,
                                  model: qf.model,
                                  relayName: qf.relayName || '',
                                })
                              }
                            >
                              {qf.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="grid-2">
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label htmlFor={`provider-endpoint-${idx}`}>
                          {connType === 'azure_openai' ? tr('Azure 终结点 / 完整部署 URL', 'Azure endpoint / deployment URL') : 'API Base URL'}
                        </label>
                        <input id={`provider-endpoint-${idx}`}
                          className="input"
                          placeholder={
                            connType === 'azure_openai'
                              ? 'https://<resource>.openai.azure.com（或完整部署 URL）'
                              : '例如：https://api.deepseek.com/v1'
                          }
                          value={p.apiBaseUrl || ''}
                          onChange={(e) => updateField(idx, { apiBaseUrl: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label htmlFor={`provider-model-${idx}`}>
                          {connType === 'azure_openai' ? tr('部署名 *', 'Deployment name *') : tr('模型 ID *', 'Model ID *')}
                        </label>
                        <input id={`provider-model-${idx}`}
                          className="input"
                          placeholder={
                            connType === 'azure_openai'
                              ? '例如：gpt-4o / gpt-5-mini（Azure Portal 中的部署名称）'
                              : '例如：deepseek-chat / gpt-4o / qwen-max / claude-sonnet-4-5'
                          }
                          value={p.model || ''}
                          onChange={(e) => updateField(idx, { model: e.target.value })}
                        />
                      </div>
                    </div>

                    <div className="field" style={{ marginBottom: 8 }}>
                      <label htmlFor={`provider-key-${idx}`}>API Key</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input id={`provider-key-${idx}`}
                          type={visibleKeys[p.id] ? 'text' : 'password'}
                          className="input"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="sk-..."
                          value={p.apiKey || ''}
                          onChange={(e) => updateField(idx, { apiKey: e.target.value })}
                        />
                        <button type="button" className="btn" style={{ flexShrink: 0 }}
                          aria-label={visibleKeys[p.id] ? tr('隐藏密钥', 'Hide API key') : tr('显示密钥', 'Show API key')}
                          onClick={() => setVisibleKeys((prev) => ({ ...prev, [p.id]: !prev[p.id] }))}>
                          {visibleKeys[p.id] ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                      <small>{tr('密钥由本地服务保存，并发送给所配置的 API 服务用于认证。请核对服务地址。',
                        'The local service stores your key and sends it to the configured API endpoint for authentication. Check the endpoint.')}</small>
                    </div>
                    {configHint && <p className="pool-hint" role="status">{configHint}</p>}
                    <ProviderVerification provider={p} probe={probe} disabled={Boolean(configHint)} onTest={() => void handleTestApi(p)} />
                  </>
                ) : (
                  <>
                    <div className="grid-2">
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label>{tr('CLI 命令名', 'CLI Command')}</label>
                        <input
                          className="input"
                          value={p.command}
                          onChange={(e) => updateField(idx, { command: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label>{tr('CLI 参数（空格分隔）', 'CLI Args (space-separated)')}</label>
                        <input
                          className="input"
                          value={p.args.join(' ')}
                          onChange={(e) =>
                            updateField(idx, {
                              args: e.target.value.split(/\s+/).filter(Boolean),
                            })
                          }
                        />
                      </div>
                    </div>

                    <div className="grid-2">
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label>{tr('模型 ID（优先用于入群和调用）', 'Model ID (used for chat and requests)')}</label>
                        <input
                          className="input"
                          placeholder={providerModelId(p) || tr('使用 CLI 当前默认模型', 'Use the current CLI default')}
                          value={p.model || ''}
                          onChange={(e) => updateField(idx, { model: e.target.value })}
                        />
                      </div>
                      <div className="field" style={{ marginBottom: 8 }}>
                        <label>{tr('提示词传入方式 & 超时（秒）', 'Prompt Input & Timeout (s)')}</label>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <select
                            className="select"
                            value={p.inputMode}
                            onChange={(e) =>
                              updateField(idx, {
                                inputMode: e.target.value as 'stdin' | 'arg',
                              })
                            }
                          >
                            <option value="stdin">{tr('stdin 管道', 'stdin pipe')}</option>
                            <option value="arg">{tr('命令行参数', 'CLI arg')}</option>
                          </select>
                          <input
                            type="number"
                            className="input"
                            style={{ width: 84 }}
                            value={p.timeoutSec}
                            onChange={(e) =>
                              updateField(idx, {
                                timeoutSec: Math.max(30, Number(e.target.value) || 300),
                              })
                            }
                          />
                        </div>
                      </div>
                    </div>

                    {/claude(\.cmd|\.exe)?$/i.test(p.command.trim()) && (
                      <label
                        className="copy-terminal-toggle subagent-toggle"
                        title={tr(
                          '开启后，Claude 可以自己开子代理分头查资料、读代码；子代理和它共用同一个订阅额度，过程会显示在运行日志里。关闭时禁用它的子代理工具。',
                          'When on, Claude may start subagents to search and read in parallel; they share the same subscription quota and their progress shows in the run log. When off, its subagent tool is disabled.',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(p.allowSubagents)}
                          onChange={(e) => updateField(idx, { allowSubagents: e.target.checked })}
                        />
                        <span>
                          {tr('允许开子代理（共用订阅额度，默认关闭）', 'Allow subagents (share the subscription quota; off by default)')}
                        </span>
                      </label>
                    )}

                    {/codex(\.cmd|\.exe)?$/i.test(p.command.trim()) && (
                      <label
                        className="copy-terminal-toggle subagent-toggle"
                        title={tr(
                          'Codex 会读取你本机的 Codex 配置：桌面版装的 computer-use、浏览器、Chrome 插件在这里也能用，而且操作窗口、浏览器时不会逐个确认。关闭时只对聊天室里的这次调用关掉它们，不改你的 Codex 配置。',
                          'Codex reads your own Codex config, so the computer-use, browser and Chrome plugins from its desktop app work here too, without asking per action. When off, they are switched off for the chatroom’s calls only; your Codex config is not changed.',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(p.allowComputerUse)}
                          onChange={(e) => updateField(idx, { allowComputerUse: e.target.checked })}
                        />
                        <span>
                          {tr('允许操控电脑和浏览器（不会逐个确认，默认关闭）', 'Allow computer & browser control (no per-action confirm; off by default)')}
                        </span>
                      </label>
                    )}

                    <div className="provider-guide-box">
                      <div className="provider-guide-head">
                        <strong>
                          {tr('操作步骤', 'Setup Steps')} ({h?.installed ? tr('已检测到本机 CLI', 'CLI detected') : tr('按步骤 1 → 2 → 3 完成配置', 'Follow steps 1 → 2 → 3')})
                        </strong>
                        <div className="provider-quick-links">
                          {guide.docsUrl && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => openExternal(guide.docsUrl!)}
                            >
                              <span>{isEn ? 'Official documentation' : guide.docsLabel || '官方文档'}</span>
                              <ExternalLink size={11} />
                            </button>
                          )}
                          {guide.switchToApi && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                updateField(idx, {
                                  connectionType: guide.switchToApi!.connectionType,
                                  apiBaseUrl: guide.switchToApi!.apiBaseUrl,
                                  model: guide.switchToApi!.model,
                                })
                              }
                            >
                              <KeyRound size={11} />
                              <span>{tr(guide.switchToApi.label, 'Switch to Direct API')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={checking}
                            onClick={() => void runHealthCheck()}
                          >
                            <RefreshCw size={11} className={checking ? 'spin' : ''} />
                            <span>{tr('刷新状态', 'Refresh')}</span>
                          </button>
                        </div>
                      </div>

                      <ol className="provider-guide-steps">
                        {guideSteps.map((s, si) => (
                          <li key={si}>{s}</li>
                        ))}
                      </ol>

                      {(p.installCmd || p.loginCmd) && (
                        <div className="provider-cmd-list">
                          {p.installCmd && (
                            <div className="provider-cmd-row">
                              <span className="provider-cmd-text">
                                <strong>{tr('① 安装：', '① Install: ')}</strong>
                                <code>{p.installCmd}</code>
                              </span>
                              <div className="provider-cmd-actions">
                                {!p.installCmd.trim().startsWith('#') && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    onClick={() =>
                                      void launchInTerminal(p.id, p.installCmd, `${p.shortName} Install`)
                                    }
                                  >
                                    <Terminal size={11} />
                                    <span>{tr('终端运行', 'Run in Terminal')}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  title={
                                    copyOpenTerminal
                                      ? tr('复制命令并自动打开本机终端（不自动执行，粘贴确认后回车）', 'Copy command & open local terminal')
                                      : tr('仅复制命令到剪贴板', 'Copy command to clipboard')
                                  }
                                  onClick={() =>
                                    void copyCmd(`${p.id}-install`, p.installCmd, {
                                      providerId: p.id,
                                      title: `${p.shortName} Install`,
                                    })
                                  }
                                >
                                  <Copy size={11} />
                                  {copiedKey === `${p.id}-install`
                                    ? copyOpenTerminal
                                      ? tr('已复制', 'Copied')
                                      : tr('已复制', 'Copied')
                                    : copyOpenTerminal
                                      ? tr('复制并开终端', 'Copy + Terminal')
                                      : tr('复制', 'Copy')}
                                </button>
                              </div>
                            </div>
                          )}
                          {p.loginCmd && (
                            <div className="provider-cmd-row">
                              <span className="provider-cmd-text">
                                <strong>{tr('② 登录：', '② Sign In: ')}</strong>
                                <code>{p.loginCmd}</code>
                              </span>
                              <div className="provider-cmd-actions">
                                {!p.loginCmd.trim().startsWith('#') && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ink"
                                    onClick={() =>
                                      void launchInTerminal(p.id, p.loginCmd, `${p.shortName} Sign In`)
                                    }
                                  >
                                    <Terminal size={11} />
                                    <span>{tr('终端运行', 'Run in Terminal')}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  title={
                                    copyOpenTerminal
                                      ? tr('复制命令并自动打开本机终端（不自动执行，粘贴确认后回车）', 'Copy command & open local terminal')
                                      : tr('仅复制命令到剪贴板', 'Copy command to clipboard')
                                  }
                                  onClick={() =>
                                    void copyCmd(`${p.id}-login`, p.loginCmd, {
                                      providerId: p.id,
                                      title: `${p.shortName} Sign In`,
                                    })
                                  }
                                >
                                  <Copy size={11} />
                                  {copiedKey === `${p.id}-login`
                                    ? copyOpenTerminal
                                      ? tr('已复制', 'Copied')
                                      : tr('已复制', 'Copied')
                                    : copyOpenTerminal
                                      ? tr('复制并开终端', 'Copy + Terminal')
                                      : tr('复制', 'Copy')}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {terminalNotice[p.id] && (
                        <div role="status" className="provider-terminal-notice">{terminalNotice[p.id]}</div>
                      )}
                    </div>
                    {configHint && <p className="pool-hint" role="status">{configHint}</p>}
                    {!configHint && !h?.installed && <p className="pool-hint">
                      {tr('未找到 CLI？安装后保存变更并点「检测环境」。已知可用的命令也可直接测试。',
                        'CLI not found? Install it, save edits, and check the environment. You can still test a command you know works.')}
                    </p>}
                    <ProviderVerification provider={p} probe={probe} disabled={Boolean(configHint)} onTest={() => void handleTestApi(p)} />
                  </>
                )}
                </div>}
              </div>
            );
          })}
          </>}
        </div>

        <div className="modal-footer">
          {leave ? <>
            <span role="alert">{tr('要放弃未保存的修改吗？', 'Discard unsaved changes?')}</span>
            <button autoFocus className="btn btn-primary" onClick={() => setLeave(null)}>{tr('继续编辑', 'Keep editing')}</button>
            <button className="btn" onClick={leave}>{tr('放弃修改', 'Discard changes')}</button>
          </> : route==='desktop' && !dirty ? <button className="btn" onClick={onClose}>{tr('完成','Done')}</button> : <>
          {saveError && <span role="alert">{tr('保存失败，请重试', 'Save failed. Try again.')}</span>}
          <button className="btn" onClick={() => requestLeave(onClose)} disabled={saving}>
            {tr('取消', 'Cancel')}
          </button>
          {hasKeyReview && <span role="status">{tr('保存前请处理改过服务地址的 API 密钥。', 'Review API keys for changed endpoints before saving.')}</span>}
          <button className="btn btn-primary" onClick={handleSave} disabled={saving || hasKeyReview}>
            <Save size={14} />
            {saving ? tr('保存中...', 'Saving...') : tr('保存模型池', 'Save Model Pool')}
          </button>
          </>}
        </div>
      </div>
    </div>
  );
};
