import {checkReply,probePrompt,requireReply} from './connectionProbe.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type { ProviderConfig, TokenUsage } from '../shared/types.js';
import { isLoopbackApi } from '../shared/providerModels.js';
import type { RunCliResult } from './cliRunner.js';
import { runProviderCli } from './cliRunner.js';
import { normalizeTokenUsage } from './tokenEstimator.js';

import type {BinaryPart} from './portableFiles.js';
function openAiBody(prompt:string,files?:BinaryPart[]){
  if(!files?.length)return prompt;
  return [{type:'text',text:prompt},...files.map(f=>f.mimeType==='application/pdf'?
    {type:'file',file:{filename:f.name,file_data:'data:application/pdf;base64,'+f.data}}:
    {type:'image_url',image_url:{url:'data:'+f.mimeType+';base64,'+f.data}})];
}
export interface RunApiOptions {
  files?:BinaryPart[];
  signal?: AbortSignal;
  onLog?: (chunk: string) => void;
}

function normalizeBaseUrl(raw: string, fallback: string): string {
  return (raw || fallback).trim().replace(/\/+$/, '');
}

function readContent(value:unknown):string {
  if(typeof value==='string')return value.trim();
  if(!Array.isArray(value))return '';
  return value.filter(part=>part?.type==='text' && typeof part.text==='string').map(part=>part.text).join('').trim();
}

async function runOpenAiCompatible(
  provider: ProviderConfig,
  prompt: string,
  options: RunApiOptions,
  signal: AbortSignal,
): Promise<RunCliResult> {
  const baseUrl = normalizeBaseUrl(provider.apiBaseUrl || '', 'https://api.openai.com/v1');
  const model = (provider.model || '').trim();
  const apiKey = (provider.apiKey || '').trim();
  if (!model) throw new Error(`模型「${provider.shortName}」未填写模型名（如 deepseek-chat / gpt-4o）`);
  if (!apiKey && !isLoopbackApi(baseUrl)) throw new Error(`模型「${provider.shortName}」未填写 API Key`);

  const url = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const commandPreview = `POST ${url} (model: ${model})`;
  options.onLog?.(`[API] 正在请求 ${url}（模型：${model}）...\n`);

  const messages: Array<{ role: string; content: ReturnType<typeof openAiBody> }> = [];
  if (provider.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: provider.systemPrompt.trim() });
  }
  messages.push({ role: 'user', content: openAiBody(prompt,options.files) });

  const reqBody: Record<string, unknown> = {
    model,
    messages,
    stream: false,
  };
  if (provider.thinkingLevel && provider.thinkingLevel !== 'default') {
    if (provider.thinkingLevel === 'on' || provider.thinkingLevel === 'off') {
      reqBody.thinking = {
        type: provider.thinkingLevel === 'on' ? 'enabled' : 'disabled',
      };
    } else {
      reqBody.reasoning_effort =
        provider.thinkingLevel === 'max' ? 'xhigh' : provider.thinkingLevel;
    }
  }

  const res = await fetch(url, {
    redirect: 'error', // never forward the configured credentials or prompt to a different destination
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
    },
    body: JSON.stringify(reqBody),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`API 请求失败 (${res.status})：${rawText.slice(0, 600)}`);
  }

  let data: {
    choices?: Array<{ message?: { content?: string; reasoning_content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`API 返回非 JSON 内容：${rawText.slice(0, 400)}`);
  }

  const msg = data.choices?.[0]?.message;
  const content=readContent(msg?.content);
  const usage: TokenUsage = normalizeTokenUsage(
    data.usage,
    { inputText: prompt, outputText: content },
    'api',
  );
  if (data.usage) {
    options.onLog?.(
      `[API] 完成（输入 ${usage.inputTokens} tokens / 输出 ${usage.outputTokens} tokens / 合计 ${usage.totalTokens}）\n`,
    );
  }
  return {
    output: requireReply(content),
    exitCode: 0,
    commandPreview,
    usage,
  };
}

async function runAnthropicApi(
  provider: ProviderConfig,
  prompt: string,
  options: RunApiOptions,
  signal: AbortSignal,
): Promise<RunCliResult> {
  const baseUrl = normalizeBaseUrl(provider.apiBaseUrl || '', 'https://api.anthropic.com');
  const model = (provider.model || 'claude-sonnet-4-5').trim();
  const apiKey = (provider.apiKey || '').trim();
  if (!apiKey) throw new Error(`模型「${provider.shortName}」未填写 Anthropic API Key`);

  const url = baseUrl.endsWith('/v1/messages')
    ? baseUrl
    : baseUrl.endsWith('/v1')
      ? `${baseUrl}/messages`
      : `${baseUrl}/v1/messages`;
  const commandPreview = `POST ${url} (model: ${model})`;
  options.onLog?.(`[Anthropic API] 正在请求 ${url}（模型：${model}）...\n`);

  const thinkingBudgets: Record<string, number> = {
    low: 2048,
    medium: 6000,
    high: 12000,
    xhigh: 20000,
    max: 32000,
    on: 12000,
  };
  const budget =
    provider.thinkingLevel &&
    provider.thinkingLevel !== 'default' &&
    provider.thinkingLevel !== 'off'
      ? thinkingBudgets[provider.thinkingLevel]
      : undefined;

  const body: Record<string, unknown> = {
    model,
    max_tokens: budget ? budget + 4096 : 4096,
    messages: [{role:'user',content:options.files?.length?[
      ...options.files.map(f=>({type:f.mimeType==='application/pdf'?'document':'image',
        source:{type:'base64',media_type:f.mimeType,data:f.data}})),{type:'text',text:prompt}
    ]:prompt}],
  };
  if (budget) {
    body.thinking = { type: 'enabled', budget_tokens: budget };
  }
  if (provider.systemPrompt?.trim()) {
    body.system = provider.systemPrompt.trim();
  }

  const res = await fetch(url, {
    redirect: 'error', // never forward the configured credentials or prompt to a different destination
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Anthropic API 失败 (${res.status})：${rawText.slice(0, 600)}`);
  }

  const data = JSON.parse(rawText) as {
    content?: Array<{ type?: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  const text = (data.content || [])
    .filter((b) => b.type === 'text' && b.text)
    .map((b) => b.text)
    .join('\n')
    .trim();

  const usage: TokenUsage = normalizeTokenUsage(
    data.usage,
    { inputText: prompt, outputText: text },
    'api',
  );
  if (data.usage) {
    options.onLog?.(
      `[Anthropic API] 完成（输入 ${usage.inputTokens} / 输出 ${usage.outputTokens} / 合计 ${usage.totalTokens} tokens）\n`,
    );
  }
  return {
    output: requireReply(text),
    exitCode: 0,
    commandPreview,
    usage,
  };
}

async function runGeminiApi(
  provider: ProviderConfig,
  prompt: string,
  options: RunApiOptions,
  signal: AbortSignal,
): Promise<RunCliResult> {
  const baseUrl = normalizeBaseUrl(
    provider.apiBaseUrl || '',
    'https://generativelanguage.googleapis.com',
  ).replace(/\/v1beta$/, '');
  const model = (provider.model || 'gemini-2.5-pro').trim();
  const apiKey = (provider.apiKey || '').trim();
  if (!apiKey) throw new Error(`模型「${provider.shortName}」未填写 Gemini API Key`);

  const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const safePreviewUrl = `${baseUrl}/v1beta/models/${model}:generateContent`;
  const commandPreview = `POST ${safePreviewUrl}`;
  options.onLog?.(`[Gemini API] 正在请求 ${safePreviewUrl}...\n`);

  const geminiBudgets: Record<string, number> = {
    off: 0,
    minimal: 512,
    low: 1024,
    medium: 4096,
    high: 16384,
    xhigh: 24576,
    max: 24576,
    on: 8192,
  };
  const gBudget =
    provider.thinkingLevel && provider.thinkingLevel !== 'default'
      ? geminiBudgets[provider.thinkingLevel]
      : undefined;

  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: prompt },...(options.files||[]).map(f=>({inlineData:{mimeType:f.mimeType,data:f.data}}))] }],
  };
  if (gBudget !== undefined) {
    body.generationConfig = { thinkingConfig: { thinkingBudget: gBudget } };
  }
  if (provider.systemPrompt?.trim()) {
    body.systemInstruction = { parts: [{ text: provider.systemPrompt.trim() }] };
  }

  const res = await fetch(url, {
    redirect: 'error', // never forward the configured credentials or prompt to a different destination
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Gemini API 失败 (${res.status})：${rawText.slice(0, 600)}`);
  }

  const data = JSON.parse(rawText) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };
  const text = (data.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('\n')
    .trim();

  const usage: TokenUsage = normalizeTokenUsage(
    data.usageMetadata
      ? {
          inputTokens: data.usageMetadata.promptTokenCount,
          outputTokens: data.usageMetadata.candidatesTokenCount,
          totalTokens: data.usageMetadata.totalTokenCount,
        }
      : undefined,
    { inputText: prompt, outputText: text },
    'api',
  );
  options.onLog?.(
    `[Gemini API] 请求完成（输入 ${usage.inputTokens} / 输出 ${usage.outputTokens} / 合计 ${usage.totalTokens} tokens）。\n`,
  );
  return {
    output: requireReply(text),
    exitCode: 0,
    commandPreview,
    usage,
  };
}

async function runAzureOpenAi(
  provider: ProviderConfig,
  prompt: string,
  options: RunApiOptions,
  signal: AbortSignal,
): Promise<RunCliResult> {
  const rawBase = normalizeBaseUrl(provider.apiBaseUrl || '', '');
  const deployment = (provider.model || '').trim();
  const apiKey = (provider.apiKey || '').trim();
  if (!rawBase) {
    throw new Error(
      `Azure OpenAI 模型「${provider.shortName}」未填写 Endpoint（如 https://<resource>.openai.azure.com）`,
    );
  }
  if (!apiKey) {
    throw new Error(`Azure OpenAI 模型「${provider.shortName}」未填写 API Key`);
  }

  let url = rawBase;
  if (!/\/chat\/completions(\?|$)/i.test(url)) {
    if (!deployment) {
      throw new Error(
        `Azure OpenAI 模型「${provider.shortName}」未填写部署名（Deployment Name / 模型名称）`,
      );
    }
    const [baseNoQuery, queryStr] = url.split('?');
    const cleanBase = baseNoQuery.replace(/\/+$/, '');
    const apiVersion =
      new URLSearchParams(queryStr || '').get('api-version') || '2024-10-21';
    url = `${cleanBase}/openai/deployments/${encodeURIComponent(deployment)}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`;
  }

  const commandPreview = `POST ${url} (Azure deployment: ${deployment || 'inline'})`;
  options.onLog?.(`[Azure OpenAI] 正在请求 ${url}...\n`);

  const messages: Array<{ role: string; content: ReturnType<typeof openAiBody> }> = [];
  if (provider.systemPrompt?.trim()) {
    messages.push({ role: 'system', content: provider.systemPrompt.trim() });
  }
  messages.push({ role: 'user', content: openAiBody(prompt,options.files) });

  const reqBody: Record<string, unknown> = {
    messages,
    stream: false,
  };
  if (provider.thinkingLevel && provider.thinkingLevel !== 'default' && provider.thinkingLevel !== 'off') {
    reqBody.reasoning_effort =
      provider.thinkingLevel === 'max' ? 'xhigh' : provider.thinkingLevel === 'on' ? 'high' : provider.thinkingLevel;
  }

  const res = await fetch(url, {
    redirect: 'error', // never forward the configured credentials or prompt to a different destination
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': apiKey,
    },
    body: JSON.stringify(reqBody),
    signal,
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Azure OpenAI 请求失败 (${res.status})：${rawText.slice(0, 600)}`);
  }

  let data: {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`Azure OpenAI 返回非 JSON 内容：${rawText.slice(0, 400)}`);
  }

  const content=readContent(data.choices?.[0]?.message?.content);
  const usage: TokenUsage = normalizeTokenUsage(
    data.usage,
    { inputText: prompt, outputText: content },
    'api',
  );
  if (data.usage) {
    options.onLog?.(
      `[Azure OpenAI] 完成（输入 ${usage.inputTokens} / 输出 ${usage.outputTokens} / 合计 ${usage.totalTokens} tokens）\n`,
    );
  }
  return {
    output: requireReply(content),
    exitCode: 0,
    commandPreview,
    usage,
  };
}

export function isApiProvider(provider?: ProviderConfig): boolean {
  return Boolean(
    provider &&
      provider.connectionType &&
      provider.connectionType !== 'cli',
  );
}

export async function runProviderApi(
  provider: ProviderConfig,
  prompt: string,
  options: RunApiOptions = {},
): Promise<RunCliResult> {
  const timeoutMs = Math.max(15, provider.timeoutSec || 180) * 1000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    switch (provider.connectionType) {
      case 'openai_api':
        return await runOpenAiCompatible(provider, prompt, options, controller.signal);
      case 'azure_openai':
        return await runAzureOpenAi(provider, prompt, options, controller.signal);
      case 'anthropic_api':
        return await runAnthropicApi(provider, prompt, options, controller.signal);
      case 'gemini_api':
        return await runGeminiApi(provider, prompt, options, controller.signal);
      default:
        throw new Error(`不支持的 API 类型：${String(provider.connectionType)}`);
    }
  } catch (err) {
    if (options.signal?.aborted) {
      throw new Error('用户手动终止了当前任务');
    }
    if (controller.signal.aborted) {
      throw new Error(`API 请求超时（>${provider.timeoutSec || 180}s）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function testProviderConnection(
  provider: ProviderConfig,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  let dir:string|undefined;
  try {
    if(isApiProvider(provider)){
      const result=await runProviderApi({...provider,systemPrompt:'',timeoutSec:25},probePrompt);
      return checkReply(result.output,start);
    }
    dir=await mkdtemp(path.join(tmpdir(),'rinne-check-'));
    const codex=/(^|[\\/])codex(\.cmd|\.exe)?$/i.test(provider.command.trim()) && provider.args?.[0]==='exec';
    const target=codex?{...provider,args:['exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','-'],inputMode:'stdin' as const}:provider;
    const result=await runProviderCli({...target,timeoutSec:90,allowSubagents:false,allowComputerUse:false},probePrompt,
      {cwd:dir,mcp:false,allowEdits:false,probe:true});
    return checkReply(result.output,start);
  } catch(err){
    const msg=err instanceof Error?err.message:String(err);
    const login=/login|log in|401|unauthori|not logged|登录/i.test(msg);
    return {ok:false,latencyMs:Date.now()-start,message:login?
      (isApiProvider(provider)?'请检查 API 密钥':'请先登录，再重试'):msg.slice(0,300)};
  } finally {
    if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});
  }
}
