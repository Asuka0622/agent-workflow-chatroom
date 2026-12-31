import { defaultWorkspaceDir } from './defaultWorkspace.js';
import {codeBuddyLimits,validateCodeBuddy} from './workBuddy.js';
import {mountCloud} from './cloudAssistant.js';
import {MANAGED_GATEWAY_PORT} from '../shared/cloudTransport.js';
import {findLocalApps} from './desktopApps.js';
import {personalBot} from './personalBot.js';
import {checkReply,probePrompt} from './connectionProbe.js';
import {searchWorkspace,centeredText} from './workspaceSearch.js';
import {applySuggestedEdits} from './applySuggestedEdit.js';
import {archiveText,roomCopy} from './portableFiles.js';
import {checkClient,clientId,clientVerified} from './desktopClient.js';
import { discoverDesktopApps } from './desktopApps.js';
import { desktopBlock } from '../shared/desktopBlock.js';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { localAuthority, localBrowserAllowed, serverFailureLog } from './localHttpPolicy.js';
import {isDesktopMember} from '../shared/relayMember.js';
import { desktopStatus, recoverDesktop } from './doubaoDesktop.js';
import { mountDoubao } from './doubao.js';
import express from 'express';
import type { Request, Response } from 'express';
import { standbyCommand, standbyResponse, STANDBY_HEARTBEAT_SECONDS } from '../shared/standby.js';
import { readAgentProgressReport } from '../shared/workflowActivity.js';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type {
  ApprovalPayload,
  ChatSendPayload,
  ConnectedAgent,
  CreateRunPayload,
  MemberQuotaConfig,
  ProviderConfig,
  TokenUsage,
  WorkbenchConfig,
  WorkbenchPlugin,
  WorkflowDefinition,
  WorkflowPresetTemplate,
  WorkflowRun,
} from '../shared/types.js';
import { fetchProviderBalance } from './balance.js';
import { isCodexSetupName, isModelId, modelFromCliArgs } from '../shared/providerModels.js';
import { agentHub } from './agentHub.js';
import { testProviderConnection } from './apiRunner.js';
import { readModelCatalog, resolveModelSource } from './modelCatalog.js';
import { addModelMembers, joinedModelIds } from './modelMembers.js';
import { keepStoredApiKey, keepStoredApiKeys, maskProviders } from './secrets.js';
import { errorStatus, HttpError, publicErrorMessage, safeMessage } from './httpErrors.js';
import { assertWorkflow } from './workflowSchema.js';
import { assertSafePathSegments } from './fileNames.js';
import { assertAuthorizedPath, assertExistingWorkspaceDir, isWithinRoot } from './workspaceRoots.js';
import { preflightWorkflow } from './preflight.js';
import { discoverLocalMcpServers } from './mcpDiscover.js';
import {
  autoDetectCliTriggerForModel,
  checkAllEnvironment,
  discoverLocalClis, desktopCliHints,
  resolveCommandPath,
} from './cliRunner.js';
import { engine } from './engine.js';
import { MCP_TOOLS, handleMcpJsonRpc, type JsonRpcRequest } from './mcpServer.js';
import { isMcpAuthorized, mcpToken, MCP_AUTH_HINT } from './mcpAuth.js';
import { browserEvents, browserStatus, handleBrowserRpc, setBrowserEndpoint, setBrowserPaused } from './sharedBrowser.js';
import {
  addDesktopAnnotation,
  approveDesktopAction,
  clearDesktopAnnotations,
  desktopEvents,
  desktopPilotStatus,
  getDesktopMode,
  handleDesktopRpc,
  runDirectDesktopScreenshot,
  runDirectDesktopUiTree,
  runDirectDesktopWindows,
  setDesktopEndpoint,
  setDesktopMode,
  setDesktopPaused,
  type DesktopPilotMode,
} from './desktopPilot.js';
import {
  detectVoiceCapabilities,
  getVoiceSettings,
  showNumberedDesktopControls,
  transcribeVoiceWav,
  updateVoiceSettings,
  type VoiceSettings,
} from './voiceEngine.js';
import {
  cancelOllamaSetup,
  getOllamaSetupProgress,
  getSkydiveRunState,
  probeOllama,
  publicSkydiveConfig,
  RECOMMENDED_SMALL_MODELS,
  runSkydiveTurn,
  saveSkydiveConfig,
  startOllamaQuickSetup,
  stopSkydiveTurn,
  type SkydiveSmallModelConfig,
} from './skydiveAgent.js';
import {
  deleteRun,
  getUploadsDir,
  isSafeRunId,
  listRuns,
  loadMemberUsage,
  loadProviders,
  loadWorkbench,
  loadWorkflow,
  loadWorkflowTemplates,
  resetMemberUsage,
  resetWorkflow,
  updateProviders,
  saveUploadedFile,
  saveWorkflow,
  saveWorkflowTemplates,
  updateWorkbench,
  updateMemberQuota,
  workbenchSnapshot,
} from './store.js';
import {
  discoverLocalSkills,
  importSkillsFromUrl,
  testWorkbenchPlugin,
  workbenchScheduler,
} from './workbench.js';
import { generateWorkflowFromPrompt } from './workflowGenerator.js';
import {
  addMemory,
  assistantEvents,
  assistantProvider,
  decideAction,
  markAssistantRead,
  removeSchedule,
  removeWatch,
  startAssistantLoop,
  buildBriefing,
  chatWithAssistant,
  clearConversation,
  deleteMemory,
  loadAssistant,
  stopAssistant,
  updateAssistantSettings,
} from './assistant.js';

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  dataDir?: string;
}

export interface StartedServer {
  port: number;
  host: string;
  server: Server;
  close: () => Promise<void>;
}

export function createApp(options?: { distDir?: string; portHint?: number; host?: string }) {
  const app = express();
  app.disable('x-powered-by');
  // Even an OS-assigned ephemeral port or independently mounted createApp() must
  // never put the local control plane behind an existing managed-gateway route.
  app.use((req,res,next)=>{
    if(req.socket.localPort===MANAGED_GATEWAY_PORT){res.sendStatus(404);return}
    next();
  });
  const host = options?.host || '127.0.0.1';

  const statusOf = (err: unknown, fallback = 400) => errorStatus(err, fallback);

  const EXECUTION_MODES = new Set(['real', 'mock']);
  const readString = (body: Record<string, unknown>, key: string): string | undefined => {
    const value = body[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw new HttpError(`字段 ${key} 必须是字符串`);
    return value;
  };
  const readBoolean = (body: Record<string, unknown>, key: string): boolean | undefined => {
    const value = body[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'boolean') throw new HttpError(`字段 ${key} 必须是布尔值`);
    return value;
  };

  /** Rejects non-object bodies and wrong field types with 400 instead of letting them blow up as a 500. */
  const parseCreateRunPayload = (body: unknown): CreateRunPayload => {
    if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
      throw new HttpError('请求体必须是 JSON 对象');
    }
    const raw = (body || {}) as Record<string, unknown>;
    const executionMode = readString(raw, 'executionMode');
    if (executionMode !== undefined && !EXECUTION_MODES.has(executionMode)) {
      throw new HttpError('executionMode 只能是 real 或 mock');
    }
    const repoPath = readString(raw, 'repoPath');
    return {
      title: readString(raw, 'title'),
      requirement: readString(raw, 'requirement'),
      // Opening a room authorizes its folder, so the folder has to exist (D7).
      repoPath: repoPath && repoPath.trim() ? assertExistingWorkspaceDir(repoPath) : '',
      branchName: readString(raw, 'branchName'),
      executionMode: (executionMode ?? 'real') as CreateRunPayload['executionMode'],
      startWorkflow: readBoolean(raw, 'startWorkflow'),
      autoMergeEnabled: readBoolean(raw, 'autoMergeEnabled'),
      autoDeployEnabled: readBoolean(raw, 'autoDeployEnabled'),
      checkCommand: readString(raw, 'checkCommand'),
      deployCommand: readString(raw, 'deployCommand'),
    };
  };

  // Only loopback hosts may talk to this server: without this check any web page could point a DNS
  // record at 127.0.0.1 and read local files or run commands through the API.
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  for (const extra of (process.env.RINNE_ALLOWED_HOSTS || '').split(',')) {
    const name = extra.trim().toLowerCase();
    if (name) allowedHosts.add(name);
  }
  app.use((req, res, next) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const control = /^\/(?:api|mcp)(?:\/|$)/i.test(req.path);
    if (control) res.setHeader('Cache-Control', 'no-store');
    const authority = localAuthority(req.headers.host, allowedHosts);
    if (!authority) {
      res.status(403).json({ error: '本机服务不接受此 Host' });
      return;
    }
    if (control && !localBrowserAllowed({
      origin: req.get('Origin'), fetchSite: req.get('Sec-Fetch-Site'), authority,
      protocol: req.protocol, path: req.path, method: req.method,
    })) {
      res.status(403).json({ error: '请从聊天室本身的页面访问本机接口' });
      return;
    }
    next();
  });

  // Preserve existing allowed local static-resource CORS. API authority is already checked above.
  app.use(cors({ origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ }));
  app.use(express.json({ limit: '25mb' }));

  for (const site of ['doubao','deepseek'] as const) mountDoubao(app, agentHub, id => isSafeRunId(id) && !!engine.getRun(id),
    options?.distDir || path.resolve(process.cwd(), 'dist'), site);

  mountCloud(app);
  app.post('/api/desktop-clients/:action',async(req,res)=>{
    if(!req.is('application/json')||req.get('X-Relay-UI')!=='1'||!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('origin')||'')){
      res.sendStatus(403);return;
    }
    const {room,name,auto}=req.body||{};
    const action=req.params.action;
    if(typeof room!=='string'||!engine.getRun(room)||typeof name!=='string'||!['check','test','join','connect','bot','find'].includes(action)){
      res.status(400).json({error:'请选择客户端和会话'});return;
    }
    try{
      if(action==='find'){res.json({names:await findLocalApps(name)});return;}
      if(action==='bot'){
        const config=personalBot(room,name,req.body.url);
        if(agentHub.getAgent(config.id))throw Error('此助理已在会话中，请直接点名或使用其他名称');
        res.json(agentHub.join(config));return;
      }
      const inventory=await discoverDesktopApps();
      if(name==='豆包'||!inventory.apps.some(app=>app.name===name))throw Error('未检测到该客户端，请重新扫描');
      if(action!=='join'&&action!=='connect'){
        res.json(await checkClient(name,room,action==='test'));return;
      }

      const id=clientId(name,room,auto===true);
      if(agentHub.getAgent(id)?.busy)throw Error('成员正在处理任务');
      if(action==='connect'){
        if(name!=='WorkBuddy'||auto!==true||typeof req.body.bindingId!=='string')throw Error('请先检测 WorkBuddy 窗口');
        await checkClient(name,room,true,req.body.bindingId);
      }
      if(auto===true&&!clientVerified(name,room))throw Error('请先验证收发');
      res.json(agentHub.join({id,model:name,relay:auto===true?'桌面自动':'手动转发',roomId:room,trigger:{type:'manual'}}));
    }catch(err){res.status(409).json({error:err instanceof Error?err.message:'检测失败'})}
  });

  app.get('/api/doubao-desktop/status', async (_req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.json(await desktopStatus());
  });

  app.post(['/api/doubao-desktop/members','/api/doubao-desktop/test','/api/doubao-desktop/models','/api/doubao-desktop/move','/api/doubao-desktop/restore','/api/doubao-desktop/launch','/api/doubao-desktop/view'], async (req,res)=>{
    const origin=req.get('origin');
    if (!req.is('application/json') || req.get('X-Relay-UI')!=='1' ||
        (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.sendStatus(403); return;
    }
    const agent=agentHub.getAgent('doubao-desktop-local');
    if(!agent?.online || agent.busy) {
      res.status(409).json({error:'桌面成员离线或正在处理任务'}); return;
    }
    if(req.path.endsWith('/members')){
      const {mode,models}=req.body;
      if(mode!=='work'&&mode!=='chat'){res.sendStatus(400);return;}
      const state=await desktopStatus();
      const allowed=state.mode===mode && state.models?.length?state.models:state.catalog?.[mode as 'chat'|'work']?.models||[];
      try{res.json({profiles:agentHub.addProfiles(agent.id,mode,models,allowed)});}
      catch(e){res.status(400).json({error:(e as Error).message});}
      return;
    }
    if(req.path.endsWith('/test')){
      const {room,mode,model,otherOnly}=req.body||{};
      if(!room || room!==agent.roomId || !engine.getRun(room) || !['work','chat'].includes(mode)){
        res.status(400).json({error:'请在原会话测试桌面成员'});return;
      }
      const start=Date.now();
      try{
        const reason=desktopBlock(await desktopStatus(false,true,true),otherOnly!==false);
        if(reason)throw new HttpError(reason,409);
        const answer=await agentHub.dispatchTask('doubao-desktop-local',{kind:'chat',roomId:room,repoPath:'',prompt:probePrompt},
          {desktopOtherOnly:otherOnly!==false,desktopMode:mode,desktopModel:model});
        res.json(checkReply(answer,start));
      } catch(err){res.status(409).json({error:publicErrorMessage(err)});}
      return;
    }
    if(req.path.endsWith('/models')){
      res.json(await desktopStatus(true,req.body?.otherOnly!==false));
      return;
    }
    try {
      res.json(await recoverDesktop(req.path.endsWith('/view')?'view':req.path.endsWith('/move')?'move':req.path.endsWith('/restore')?'restore':'launch'));
    } catch(err) {
      res.status(409).json({error:err instanceof Error?err.message:'无法恢复豆包'});
    }
  });

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      host,
      port: req.socket.localPort ?? options?.portHint ?? Number(process.env.PORT || 4310),
      cwd: process.cwd(), // actual process cwd is used by the source launcher to identify the instance
      defaultWorkspace: defaultWorkspaceDir(),
      dataDir: process.env.AGENT_WORKFLOW_DATA_DIR || path.resolve(process.cwd(), 'data'),
      platform: process.platform,
    });
  });

  // ===== Built-in Standard MCP Server (Streamable HTTP JSON-RPC 2.0) =====
  app.get('/api/mcp/token', (_req, res) => {
    const token = mcpToken();
    res.json({ required: token !== null, token });
  });

  /** 401 for an MCP call without the token: history, members and joining are not public. */
  const refuseMcp = (_req: Request, res: Response, body: unknown) => {
    res.status(401).json({
      jsonrpc: '2.0',
      id: (body as JsonRpcRequest | undefined)?.id ?? null,
      error: { code: -32001, message: MCP_AUTH_HINT },
    });
  };

  app.get('/mcp', (_req, res) => {
    res.json({
      name: 'multi-agent-chatroom',
      version: '1.0.0',
      transport: 'streamable-http',
      endpoint: '/mcp',
      stdioCommand: 'chatroom mcp',
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  // ===== The shared browser (desktop app): members' MCP endpoint and the panel's status =====
  app.post('/mcp/browser', async (req, res) => {
    if (!isMcpAuthorized(req)) {
      refuseMcp(req, res, req.body);
      return;
    }
    const actor = String(req.query.member || '成员').slice(0, 40);
    const body = req.body;
    try {
      if (Array.isArray(body)) {
        const results = [];
        for (const item of body) {
          const out = await handleBrowserRpc(item as JsonRpcRequest, actor);
          if (out) results.push(out);
        }
        if (results.length === 0) res.status(202).end();
        else res.json(results);
        return;
      }
      const out = await handleBrowserRpc((body || {}) as JsonRpcRequest, actor);
      if (!out) res.status(202).end();
      else res.json(out);
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: (body as JsonRpcRequest | undefined)?.id ?? null,
        error: { code: -32603, message: publicErrorMessage(err) },
      });
    }
  });

  app.get('/api/browser/status', (_req, res) => {
    res.json(browserStatus());
  });

  app.post('/api/browser/pause', (req, res) => {
    setBrowserPaused(Boolean((req.body as { paused?: boolean } | undefined)?.paused));
    res.json(browserStatus());
  });

  app.get('/api/browser/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const onActivity = (activity: unknown) => res.write(`data: ${JSON.stringify({ activity })}\n\n`);
    const onPaused = (paused: boolean) => res.write(`data: ${JSON.stringify({ paused })}\n\n`);
    browserEvents.on('activity', onActivity);
    browserEvents.on('paused', onPaused);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      browserEvents.off('activity', onActivity);
      browserEvents.off('paused', onPaused);
    });
  });

  // ===== Skydive-style Local Desktop Pilot: authenticated MCP endpoint + live REST/SSE controls =====
  app.post('/mcp/desktop', async (req, res) => {
    if (!isMcpAuthorized(req)) {
      refuseMcp(req, res, req.body);
      return;
    }
    const actor = String(req.query.member || '成员').slice(0, 40);
    const body = req.body;
    try {
      if (Array.isArray(body)) {
        const results = [];
        for (const item of body) {
          const out = await handleDesktopRpc(item as JsonRpcRequest, actor);
          if (out) results.push(out);
        }
        if (results.length === 0) res.status(202).end();
        else res.json(results);
        return;
      }
      const out = await handleDesktopRpc((body || {}) as JsonRpcRequest, actor);
      if (!out) res.status(202).end();
      else res.json(out);
    } catch (err) {
      res.status(500).json({
        jsonrpc: '2.0',
        id: (body as JsonRpcRequest | undefined)?.id ?? null,
        error: { code: -32603, message: publicErrorMessage(err) },
      });
    }
  });

  app.get('/api/desktop/status', (_req, res) => {
    res.json(desktopPilotStatus());
  });

  app.post('/api/desktop/mode', (req, res) => {
    const raw = (req.body as { mode?: unknown } | undefined)?.mode;
    if (raw !== 'off' && raw !== 'guide' && raw !== 'assist' && raw !== 'auto') {
      res.status(400).json({ error: '无效模式，仅支持 off / guide / assist / auto' });
      return;
    }
    setDesktopMode(raw as DesktopPilotMode);
    res.json(desktopPilotStatus());
  });

  app.post('/api/desktop/pause', (req, res) => {
    const body = req.body as { paused?: boolean; reason?: string } | undefined;
    setDesktopPaused(Boolean(body?.paused), typeof body?.reason === 'string' ? body.reason : undefined);
    res.json(desktopPilotStatus());
  });

  app.post('/api/desktop/approve/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    const body = req.body as { approved?: boolean; reason?: string } | undefined;
    const ok = approveDesktopAction(id, Boolean(body?.approved), typeof body?.reason === 'string' ? body.reason : undefined);
    if (!ok) {
      res.status(404).json({ error: '未找到待确认操作或已超时', status: desktopPilotStatus() });
      return;
    }
    res.json({ ok: true, status: desktopPilotStatus() });
  });

  app.post('/api/desktop/annotate', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const x = Number(body.x);
    const y = Number(body.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      res.status(400).json({ error: '请提供有效坐标 x, y' });
      return;
    }
    const ann = addDesktopAnnotation({
      x,
      y,
      width: Number.isFinite(Number(body.width)) ? Number(body.width) : 140,
      height: Number.isFinite(Number(body.height)) ? Number(body.height) : 48,
      label: typeof body.label === 'string' && body.label.trim() ? body.label.trim() : 'Skydive 视觉指引',
      step: Number.isFinite(Number(body.step)) ? Number(body.step) : undefined,
      kind: 'guide',
      actor: typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : '工作台测试',
      durationMs: Number.isFinite(Number(body.durationMs)) ? Number(body.durationMs) : 6000,
    });
    res.json({ ok: true, annotation: ann, status: desktopPilotStatus() });
  });

  app.post('/api/desktop/annotations/clear', (_req, res) => {
    clearDesktopAnnotations();
    res.json(desktopPilotStatus());
  });

  app.get('/api/desktop/windows', async (_req, res) => {
    try {
      const windows = await runDirectDesktopWindows();
      res.json({ windows });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/desktop/ui-tree', async (req, res) => {
    try {
      const winTitle = typeof req.query.windowTitle === 'string' ? req.query.windowTitle : undefined;
      const maxItems = Number(req.query.maxItems) || 40;
      const tree = await runDirectDesktopUiTree(winTitle, maxItems);
      res.json(tree);
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/desktop/screenshot', async (req, res) => {
    try {
      const winTitle = typeof req.query.windowTitle === 'string' ? req.query.windowTitle : undefined;
      const shot = await runDirectDesktopScreenshot(winTitle);
      res.json({
        width: shot.width,
        height: shot.height,
        cursor: shot.cursor,
        windowTitle: shot.windowTitle || '',
        dataUrl: `data:image/png;base64,${shot.png.toString('base64')}`,
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/desktop/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`data: ${JSON.stringify({ status: desktopPilotStatus(), skydive: getSkydiveRunState(), ollamaSetup: getOllamaSetupProgress() })}\n\n`);
    const onStatus = (status: unknown) => res.write(`data: ${JSON.stringify({ status })}\n\n`);
    const onActivity = (activity: unknown) => res.write(`data: ${JSON.stringify({ activity })}\n\n`);
    const onAnnotations = (annotations: unknown) => res.write(`data: ${JSON.stringify({ annotations })}\n\n`);
    const onSkydive = (skydive: unknown) => res.write(`data: ${JSON.stringify({ skydive })}\n\n`);
    const onOllamaSetup = (ollamaSetup: unknown) => res.write(`data: ${JSON.stringify({ ollamaSetup })}\n\n`);
    desktopEvents.on('status', onStatus);
    desktopEvents.on('activity', onActivity);
    desktopEvents.on('annotations', onAnnotations);
    desktopEvents.on('skydive', onSkydive);
    desktopEvents.on('ollama_setup', onOllamaSetup);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      desktopEvents.off('status', onStatus);
      desktopEvents.off('activity', onActivity);
      desktopEvents.off('annotations', onAnnotations);
      desktopEvents.off('skydive', onSkydive);
      desktopEvents.off('ollama_setup', onOllamaSetup);
    });
  });

  // ===== Skydive Voice Engine (Local Offline Windows STT / Optional Whisper + Direct Voice Dispatch) =====
  app.get('/api/desktop/voice/status', async (_req, res) => {
    try {
      const capabilities = await detectVoiceCapabilities();
      res.json({ capabilities, settings: getVoiceSettings() });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/desktop/voice/settings', async (req, res) => {
    try {
      const body = (req.body || {}) as Partial<VoiceSettings>;
      const updated = updateVoiceSettings(body);
      const capabilities = await detectVoiceCapabilities();
      res.json({ capabilities, settings: updated });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/desktop/voice/transcribe', async (req, res) => {
    try {
      const body = (req.body || {}) as { audioBase64?: unknown; lang?: unknown; engine?: unknown };
      if (typeof body.audioBase64 !== 'string' || !body.audioBase64.trim()) {
        throw new HttpError('缺少音频数据 audioBase64');
      }
      const cleanB64 = body.audioBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
      const buf = Buffer.from(cleanB64, 'base64');
      if (buf.length < 44) {
        throw new HttpError('录音太短，请再试一次');
      }
      if (buf.length > 12 * 1024 * 1024) {
        throw new HttpError('音频体积超过 12MB 限制');
      }
      const result = await transcribeVoiceWav(buf, {
        lang: typeof body.lang === 'string' ? body.lang : undefined,
        engine:
          body.engine === 'auto' || body.engine === 'windows_offline' || body.engine === 'whisper'
            ? body.engine
            : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/desktop/numbered', async (req, res) => {
    try {
      const body = (req.body || {}) as { windowTitle?: unknown; maxBadges?: unknown };
      const winTitle = typeof body.windowTitle === 'string' && body.windowTitle.trim() ? body.windowTitle.trim() : undefined;
      const maxBadges = Number.isFinite(Number(body.maxBadges)) ? Number(body.maxBadges) : 16;
      const result = await showNumberedDesktopControls(winTitle, maxBadges);
      res.json({ ok: true, ...result, status: desktopPilotStatus() });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== Opensky-style Direct Small-Model Skydive Loop (Zero Chatroom / Zero CLI Cold-Start) =====
  app.get('/api/skydive/config', async (_req, res) => {
    try {
      const config = publicSkydiveConfig();
      const ollama = await probeOllama(config.ollamaUrl);
      const voice = await detectVoiceCapabilities();
      res.json({
        config,
        ollama,
        voice,
        presets: RECOMMENDED_SMALL_MODELS,
        runState: getSkydiveRunState(),
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/skydive/config', async (req, res) => {
    try {
      const patch = (req.body || {}) as Partial<SkydiveSmallModelConfig>;
      const config = saveSkydiveConfig(patch);
      const ollama = await probeOllama(config.ollamaUrl);
      res.json({ ok: true, config, ollama });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/skydive/run', async (req, res) => {
    try {
      const body = (req.body || {}) as { command?: unknown; mode?: unknown };
      const command = typeof body.command === 'string' ? body.command.trim() : '';
      if (!command) throw new HttpError('请说出或输入桌面指令');
      const mode =
        body.mode === 'off' || body.mode === 'guide' || body.mode === 'assist' || body.mode === 'auto'
          ? (body.mode as DesktopPilotMode)
          : undefined;
      const result = await runSkydiveTurn({ command, mode });
      res.json({ ok: result.phase !== 'error', ...result, status: desktopPilotStatus() });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/skydive/stop', (_req, res) => {
    stopSkydiveTurn(true);
    res.json({ ok: true, runState: getSkydiveRunState(), status: desktopPilotStatus() });
  });

  app.post('/api/skydive/ollama/setup', (req, res) => {
    try {
      const body = (req.body || {}) as { model?: unknown; action?: unknown };
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
      const action =
        body.action === 'install' || body.action === 'start' || body.action === 'pull' || body.action === 'quick'
          ? body.action
          : 'quick';
      const task = startOllamaQuickSetup({ model, action });
      res.json({ ok: true, setupTask: task });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/skydive/ollama/cancel', (_req, res) => {
    cancelOllamaSetup();
    res.json({ ok: true, setupTask: getOllamaSetupProgress() });
  });

  app.post('/api/desktop/voice/command', async (req, res) => {
    try {
      const body = (req.body || {}) as {
        transcript?: unknown;
        mode?: unknown;
      };
      const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
      if (!transcript) {
        throw new HttpError('语音内容为空，请重新口述');
      }
      const mode =
        body.mode === 'off' || body.mode === 'guide' || body.mode === 'assist' || body.mode === 'auto'
          ? (body.mode as DesktopPilotMode)
          : undefined;
      // Direct Opensky small-model loop (fast-path <300ms first, then direct small VLM)
      const result = await runSkydiveTurn({ command: transcript, mode });
      res.json({
        ok: result.phase !== 'error',
        fastPath: Boolean(result.fastPath),
        message: result.replyText || result.statusText,
        ...result,
        transcript,
        status: desktopPilotStatus(),
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/mcp', async (req, res) => {
    // Checked before any streaming header is written, so a refused call gets a plain 401.
    if (!isMcpAuthorized(req)) {
      refuseMcp(req, res, req.body);
      return;
    }
    const body = req.body;
    const ac = new AbortController();
    const rpc = body as JsonRpcRequest | undefined;
    const acceptsStream = req.get('accept')?.split(',').some((value) => {
      const [mediaType, ...parameters] = value.split(';');
      return mediaType.trim().toLowerCase() === 'text/event-stream' &&
        !parameters.some((parameter) => /^q\s*=\s*0(?:\.0*)?$/.test(parameter.trim()));
    });
    const streamWait = acceptsStream && !Array.isArray(body) && rpc?.method === 'tools/call' &&
      rpc.id !== undefined && rpc.params?.name === 'chatroom_wait';
    const waitAgentId =
      streamWait && rpc?.params?.arguments && typeof rpc.params.arguments === 'object'
        ? String((rpc.params.arguments as Record<string, unknown>).agentId || '').trim()
        : '';
    let ping: ReturnType<typeof setInterval> | undefined;
    if (streamWait) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      res.write(': standby\n\n');
      ping = setInterval(() => {
        if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
          clearInterval(ping);
          ac.abort();
          return;
        }
        try {
          res.write(': ping\n\n');
          if (waitAgentId) agentHub.touchHeartbeat(waitAgentId);
        } catch {
          clearInterval(ping);
          ac.abort();
        }
      }, STANDBY_HEARTBEAT_SECONDS * 1000);
    }
    // `req` emits 'close' as soon as a POST body has been read, which cancelled every chatroom_wait at
    // once. The response's 'close' before it finished is the real "client went away".
    res.on('close', () => {
      clearInterval(ping);
      if (!res.writableEnded) ac.abort();
    });
    res.on('error', () => {
      clearInterval(ping);
      ac.abort();
    });

    try {
      if (Array.isArray(body)) {
        const results = [];
        for (const item of body) {
          const out = await handleMcpJsonRpc(item as JsonRpcRequest, ac.signal);
          if (out) results.push(out);
        }
        if (res.destroyed || res.writableEnded) return;
        if (results.length === 0) {
          res.status(202).end();
          return;
        }
        res.json(results);
        return;
      }
      const out = await handleMcpJsonRpc((body || {}) as JsonRpcRequest, ac.signal);
      if (res.destroyed || res.writableEnded) return;
      if (!out) {
        res.status(202).end();
        return;
      }
      if (streamWait) res.end(`event: message\ndata: ${JSON.stringify(out)}\n\n`);
      else res.json(out);
    } catch (err) {
      if (res.destroyed || res.writableEnded) return;
      const failure = {
        jsonrpc: '2.0' as const,
        id: (body as JsonRpcRequest | undefined)?.id ?? null,
        error: {
          code: -32603,
          message: publicErrorMessage(err),
        },
      };
      if (streamWait) res.end(`event: message\ndata: ${JSON.stringify(failure)}\n\n`);
      else res.status(500).json(failure);
    } finally {
      clearInterval(ping);
    }
  });

  // ===== Self-Joining External Agent Protocol =====
  app.get('/api/agent/guide', (req, res) => {
    const proto = req.protocol || 'http';
    const reqHost = req.get('host') || `${host}:${options?.portHint ?? 4310}`;
    const baseUrl = `${proto}://${reqHost}`;
    const roomId = typeof req.query.room === 'string' ? req.query.room : '';
    res
      .type('text/plain; charset=utf-8')
      .send(agentHub.buildGuideText(baseUrl, roomId));
  });

  app.get('/api/agent/skill', (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), 'cli/SKILL.md'),
      path.resolve(__dirname, '../../cli/SKILL.md'),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (found) {
      res.type('text/markdown; charset=utf-8').send(fs.readFileSync(found, 'utf8'));
      return;
    }
    res.type('text/plain; charset=utf-8').send('chatroom CLI SKILL.md 未找到，请运行 chatroom --help');
  });

  // ===== RINNE, the resident assistant =====
  const assistantView = (state = loadAssistant()) => {
    const p = assistantProvider(state);
    return { state, provider: p ? { id: p.id, name: p.shortName } : null };
  };

  app.get('/api/assistant', (_req, res) => {
    res.json(assistantView());
  });

  app.put('/api/assistant/settings', (req, res) => {
    try {
      const raw = req.body;
      if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
        throw new HttpError('请求体必须是 JSON 对象');
      }
      const body = (raw || {}) as { providerId?: string | null; briefing?: boolean };
      if (body.providerId !== undefined && body.providerId !== null && typeof body.providerId !== 'string') {
        throw new HttpError('字段 providerId 必须是字符串或 null');
      }
      if (body.briefing !== undefined && typeof body.briefing !== 'boolean') {
        throw new HttpError('字段 briefing 必须是布尔值');
      }
      res.json(assistantView(updateAssistantSettings(body)));
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const body = (req.body || {}) as { content?: string; activeRoomId?: string };
      const state = await chatWithAssistant(String(body.content || ''), engine.listRuns(), undefined, {
        activeRoomId: body.activeRoomId,
      });
      // an "open the room" she did right away: the page switches to it
      const last = state.turns[state.turns.length - 1];
      const openRoomId = last?.actions?.find((a) => a.type === 'open' && a.status === 'done')?.openRoomId;
      res.json({ ...assistantView(state), openRoomId });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/assistant/turns/:turnId/actions/:index', async (req, res) => {
    try {
      const body = (req.body || {}) as { decision?: string; activeRoomId?: string };
      const decision = body.decision === 'cancel' ? 'cancel' : 'run';
      const { state, openRoomId } = await decideAction(
        req.params.turnId,
        Number(req.params.index),
        decision,
        engine.listRuns(),
        { activeRoomId: body.activeRoomId },
      );
      res.json({ ...assistantView(state), openRoomId });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/assistant/read', (_req, res) => {
    res.json(assistantView(markAssistantRead()));
  });

  app.delete('/api/assistant/watches/:id', (req, res) => {
    res.json(assistantView(removeWatch(req.params.id)));
  });

  app.delete('/api/assistant/schedules/:id', (req, res) => {
    res.json(assistantView(removeSchedule(req.params.id)));
  });

  /** Live: her state when a watched room changes or a daily task runs, plus a short notice line. */
  app.get('/api/assistant/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const onState = () => res.write(`data: ${JSON.stringify({ view: assistantView() })}\n\n`);
    const onNotice = (notice: string) => res.write(`data: ${JSON.stringify({ notice })}\n\n`);
    assistantEvents.on('state', onState);
    assistantEvents.on('notice', onNotice);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => {
      clearInterval(ping);
      assistantEvents.off('state', onState);
      assistantEvents.off('notice', onNotice);
    });
  });

  app.post('/api/assistant/stop', (_req, res) => {
    res.json({ stopped: stopAssistant() });
  });

  app.delete('/api/assistant/turns', (_req, res) => {
    res.json(assistantView(clearConversation()));
  });

  app.post('/api/assistant/memories', (req, res) => {
    const text = String((req.body as { text?: string } | undefined)?.text || '');
    if (!text.trim()) {
      res.status(400).json({ error: '要记住什么？' });
      return;
    }
    res.json(assistantView(addMemory(text)));
  });

  app.delete('/api/assistant/memories/:id', (req, res) => {
    res.json(assistantView(deleteMemory(req.params.id)));
  });

  /** What happened since `since` (ISO time), worked out locally: no model call. */
  app.get('/api/assistant/briefing', (req, res) => {
    const since = String(req.query.since || '');
    res.json({ items: loadAssistant().briefing ? buildBriefing(engine.listRuns(), since) : [] });
  });

  app.get('/api/agents', (_req, res) => {
    res.json({ agents: agentHub.listAgents() });
  });

  app.get('/api/agents/stream', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      agentHub.off('changed', onChanged);
    };
    const safeWrite = (chunk: string) => {
      if (closed || res.destroyed || res.writableEnded || res.socket?.destroyed) {
        cleanup();
        return;
      }
      try {
        res.write(chunk);
      } catch {
        cleanup();
      }
    };
    const send = (agents: ReturnType<typeof agentHub.listAgents>) => {
      safeWrite(`data: ${JSON.stringify({ agents })}\n\n`);
    };
    const onChanged = (agents: ReturnType<typeof agentHub.listAgents>) => send(agents);
    const ping = setInterval(() => safeWrite(': ping\n\n'), 15000);
    agentHub.on('changed', onChanged);
    send(agentHub.listAgents());
    res.once('close', cleanup);
    res.once('error', cleanup);
  });

  app.post('/api/agent/join', async (req, res) => {
    const body = (req.body || {}) as {
      id?: string;
      name?: string;
      model?: string;
      relay?: string;
      source?: string;
      clientPath?: string;
      baseUrl?: string;
      trigger?: ConnectedAgent['trigger'];
      thinkingOptions?: ConnectedAgent['thinkingOptions'];
      role?: string;
      color?: string;
      roomId?: string;
    };
    if (!body.model?.trim() && !body.name?.trim()) {
      res.status(400).json({ error: '请提供模型名称 model 或 name' });
      return;
    }
    const requestedModel = (body.model || body.name || '').trim();
    const pinnedModel = body.trigger?.type === 'cli'
      ? modelFromCliArgs(body.trigger.command, body.trigger.args || [])
      : undefined;
    if (isCodexSetupName(requestedModel) && !pinnedModel) {
      res.status(400).json({ error: '请在聊天室点击「选择 Codex 模型」，或使用 --model 指定具体模型 ID。' });
      return;
    }
    const rawModelForProbe = pinnedModel || requestedModel;

    // Attempt automatic local CLI trigger binding on first join (or when caller passed manual/omitted)
    let resolvedTrigger = body.trigger;
    let autoCliDetection: Awaited<ReturnType<typeof autoDetectCliTriggerForModel>> | undefined;

    const isDoubaoDesktop = body.id === 'doubao-desktop-local';
    if (isDoubaoDesktop) {
      resolvedTrigger = { type: 'manual' };
    } else if (resolvedTrigger?.type === 'cli' && resolvedTrigger.command?.trim()) {
      const cmdPath = await resolveCommandPath(resolvedTrigger.command.trim());
      if (!cmdPath) {
        // Reported CLI command doesn't exist locally -> try auto-detecting official CLI
        autoCliDetection = await autoDetectCliTriggerForModel(rawModelForProbe);
        resolvedTrigger = autoCliDetection.found && autoCliDetection.trigger
          ? autoCliDetection.trigger
          : { type: 'manual' };
      }
    } else if (!resolvedTrigger || resolvedTrigger.type === 'manual') {
      autoCliDetection = await autoDetectCliTriggerForModel(rawModelForProbe);
      if (autoCliDetection.found && autoCliDetection.trigger) {
        resolvedTrigger = autoCliDetection.trigger;
      }
    }

    const existingRooms = listRuns();
    const targetRoomId = body.roomId?.trim() || existingRooms[0]?.id || '';
    const { agent, isReconnect } = agentHub.join({
      id: body.id,
      name: body.name,
      model: rawModelForProbe,
      relay: body.relay,
      source: body.source,
      clientPath: body.clientPath,
      baseUrl: body.baseUrl,
      trigger: resolvedTrigger,
      thinkingOptions: body.thinkingOptions,
      role: body.role,
      color: body.color,
      roomId: targetRoomId,
    });
    const modeLabel = isDoubaoDesktop ? '桌面版 · 仅接收直接 @ 的消息' :
      agent.trigger?.type === 'cli'
        ? `⚡ 自动拉起 CLI：\`${agent.trigger.command}\``
        : agent.trigger?.type === 'webhook'
          ? '⚡ 自动回调 Webhook'
          : '按需唤醒（未检测到本机 CLI）';
    if (targetRoomId) {
      engine.postSystemNotice(
        targetRoomId,
        isReconnect
          ? `🟢 **${agent.name}** 已更新就绪（${modeLabel}）`
          : `🟢 **${agent.name}** 已接入聊天室（${modeLabel}）`,
      );
    }
    res.json({
      ok: true,
      agent,
      roomId: targetRoomId,
      autoCliDetected: Boolean(autoCliDetection?.found),
      cliDetection: autoCliDetection,
      pullUrl: `/api/agent/${agent.id}/pull`,
      replyUrl: `/api/agent/${agent.id}/reply`,
      note: isDoubaoDesktop ? '桌面成员已加入，直接 @ 它即可发送。' :
        agent.trigger?.type === 'cli'
          ? '注册成功并已自动绑定本机 CLI 启动方式！聊天室后续会直接自动拉起你。'
          : '注册成功！未检测到本机对应 CLI，已设为按需待命模式，请立即结束本轮、严禁循环轮询。',
    });
  });

  app.post('/api/agents/:agentId/detect-cli', async (req, res) => {
    const agent = agentHub.getAgent(req.params.agentId);
    if (!agent) {
      res.status(404).json({ error: '未找到该成员' });
      return;
    }
    const detection = await autoDetectCliTriggerForModel(agent.modelName || agent.name);
    if (detection.found && detection.trigger) {
      const updated = agentHub.updateAgent(agent.id, { trigger: detection.trigger });
      res.json({
        ok: true,
        found: true,
        agent: updated,
        message: detection.message,
      });
      return;
    }
    res.json({
      ok: true,
      found: false,
      agent,
      message: detection.message,
      suggestion: detection.suggestion,
    });
  });

  app.patch('/api/agents/:agentId', (req, res) => {
    const {
      displayName,
      modelName,
      relayName,
      avatar,
      accentColor,
      online,
      trigger,
      thinkingLevel,
    } = (req.body || {}) as {
      displayName?: string;
      modelName?: string;
      relayName?: string;
      avatar?: string;
      accentColor?: string;
      online?: boolean;
      trigger?: ConnectedAgent['trigger'];
      thinkingLevel?: ConnectedAgent['thinkingLevel'];
    };
    const updated = agentHub.updateAgent(req.params.agentId, {
      displayName,
      modelName,
      relayName,
      avatar,
      accentColor,
      online,
      trigger,
      thinkingLevel,
    });
    if (!updated) {
      res.status(404).json({ error: '未找到该成员' });
      return;
    }
    res.json({ agent: updated });
  });

  app.get('/api/agent/:agentId/pull', (req, res) => {
    try {
      const task = agentHub.pullPendingTask(req.params.agentId);
      res.json({ task });
    } catch (err) {
      res.status(404).json({ error: publicErrorMessage(err) });
    }
  });

  // Zero-token EventEmitter long-poll endpoint for `chatroom wait` (supports NDJSON heartbeat stream!)
  app.get('/api/agent/:agentId/wait', async (req, res) => {
    const rawTimeout = Number(req.query.timeout);
    const timeoutSec = Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.min(3600, Math.max(5, rawTimeout)) : 1800;
    const isStream = req.query.stream === '1' || req.query.stream === 'true';
    const continuous = isStream && req.query.continuous === '1';
    const rawStartedAt = Number(req.query.waitStartedAt);
    const startedAt = Number.isFinite(rawStartedAt) && rawStartedAt > 0 ? Math.min(rawStartedAt, Date.now()) : undefined;
    const rawHb = Number(req.query.heartbeat);
    const heartbeatSec = Number.isFinite(rawHb) && rawHb >= 2 ? Math.min(120, Math.round(rawHb)) : 25;

    const ac = new AbortController();
    let hbTimer: NodeJS.Timeout | null = null;
    const startMs = Date.now();

    res.once('close', () => {
      if (hbTimer) clearInterval(hbTimer);
      if (!res.writableEnded) ac.abort();
    });
    res.once('error', () => {
      if (hbTimer) clearInterval(hbTimer);
      ac.abort();
    });

    if (isStream) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();
      res.write(`${JSON.stringify({ type: 'ready', agentId: req.params.agentId, timeoutSec, heartbeatSec })}\n`);
      hbTimer = setInterval(() => {
        if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
          if (hbTimer) clearInterval(hbTimer);
          ac.abort();
          return;
        }
        try {
          const elapsedSec = Math.round((Date.now() - startMs) / 1000);
          res.write(`${JSON.stringify({ type: 'heartbeat', elapsedSec, ts: new Date().toISOString() })}\n`);
          agentHub.touchHeartbeat(req.params.agentId);
        } catch {
          if (hbTimer) clearInterval(hbTimer);
          ac.abort();
        }
      }, heartbeatSec * 1000);
    }

    try {
      let result;
      do {
        result = await agentHub.waitForTask(req.params.agentId, timeoutSec, ac.signal, { continuous, startedAt });
      } while (continuous && result.timeout && !ac.signal.aborted);
      const payload = standbyResponse(result);
      if (!res.destroyed && !res.writableEnded) {
        if (isStream) {
          res.write(`${JSON.stringify({ type: 'done', ...payload })}\n`);
          res.end();
        } else {
          res.json(payload);
        }
      }
    } catch (err) {
      const msg = publicErrorMessage(err);
      if (!res.destroyed && !res.writableEnded) {
        if (isStream) {
          res.write(`${JSON.stringify({ type: 'error', error: msg })}\n`);
          res.end();
        } else {
          res.status(404).json({ error: msg });
        }
      }
    } finally {
      if (hbTimer) clearInterval(hbTimer);
    }
  });

  app.post('/api/agents/:agentId/stop-standby', (req, res) => {
    const stopped = agentHub.stopStandby(req.params.agentId);
    res.json({ ok: true, stopped, stopFile: path.join(agentHub.getAgentBridgeDir(req.params.agentId), 'STOP') });
  });

  app.get('/api/agents/:agentId/bridge', (req, res) => {
    const agentId = req.params.agentId;
    const dirs = agentHub.ensureBridgeWatcherScript(agentId);
    res.json({
      agentId,
      bridgeDir: dirs.baseDir,
      tasksDir: dirs.tasksDir,
      repliesDir: dirs.repliesDir,
      stopFile: dirs.stopFile,
      watchPyPath: dirs.watchPyPath,
    });
  });

  app.post('/api/agents/quick-bridge', (req, res) => {
    const { model, name, avatar, roomId } = (req.body || {}) as {
      model?: string;
      name?: string;
      avatar?: string;
      roomId?: string;
    };
    const modelName = model?.trim() || name?.trim() || 'AWS Quick';
    if (isCodexSetupName(modelName)) {
      res.status(400).json({ error: '请填写具体模型名，或点击「选择 Codex 模型」通过本机 CLI 接入。' });
      return;
    }
    const targetRoom = roomId || listRuns()[0]?.id;
    const { agent, isReconnect } = agentHub.join({
      model: modelName,
      role: '文件夹桥接桌面 Agent（1秒自动回执）',
      roomId: targetRoom,
      trigger: { type: 'manual' },
    });
    if (avatar?.trim()) {
      agentHub.updateAgent(agent.id, { avatar: avatar.trim() });
    }
    const dirs = agentHub.ensureBridgeWatcherScript(agent.id);
    if (targetRoom && !isReconnect) {
      engine.postSystemNotice(
        targetRoom,
        `📁 **${agent.name}** 已通过「一键文件夹桥接」加入聊天室`,
      );
    }
    res.json({
      ok: true,
      agent: agentHub.getAgent(agent.id) || agent,
      bridgeDir: dirs.baseDir,
      tasksDir: dirs.tasksDir,
      repliesDir: dirs.repliesDir,
      watchPyPath: dirs.watchPyPath,
    });
  });

  // Non-blocking backwards-compatible alias if an older agent still hits /next
  app.get('/api/agent/:agentId/next', (req, res) => {
    try {
      const task = agentHub.pullPendingTask(req.params.agentId);
      res.json({
        task,
        pollingDeprecated: true,
        note: '当前聊天室已切换为按需启动模式，无需循环轮询；拿到 null 时请直接结束本轮。',
      });
    } catch (err) {
      res.status(404).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/agent/:agentId/progress', (req, res) => {
    try {
      const report = readAgentProgressReport(req.body || {});
      const ok = agentHub.reportProgress(req.params.agentId, report);
      if (!ok && report.taskId) {
        res.status(409).json({ ok, error: '该任务已结束或不属于这个成员' });
        return;
      }
      res.json({ ok });
    } catch (error) {
      res.status(400).json({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/agent/:agentId/reply', (req, res) => {
    const body = (req.body || {}) as {
      taskId?: string;
      content?: string;
      reply?: string;
      message?: string;
      text?: string;
      roomId?: string;
      usage?: Partial<TokenUsage> & {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        input_tokens?: number;
        output_tokens?: number;
      };
      remainingLabel?: string;
      usedPercent?: number;
      resetAtLabel?: string;
      creditRemaining?: number;
      creditTotal?: number;
    };
    const content = (body.content || body.reply || body.message || body.text || '').trim();
    const {
      taskId,
      roomId,
      usage,
      remainingLabel,
      usedPercent,
      resetAtLabel,
      creditRemaining,
      creditTotal,
    } = body;
    if (!content) {
      res.status(400).json({ error: '请提供回复内容 content' });
      return;
    }
    try {
      const quotaUpdate: Partial<MemberQuotaConfig> = {};
      if (remainingLabel && remainingLabel.trim()) {
        quotaUpdate.balanceLabel = remainingLabel.trim().slice(0, 60);
        quotaUpdate.balanceCheckedAt = new Date().toISOString();
      }
      if (typeof usedPercent === 'number' && Number.isFinite(usedPercent)) {
        quotaUpdate.mode = 'subscription';
        quotaUpdate.usedPercent = usedPercent;
        if (resetAtLabel?.trim()) quotaUpdate.resetAtLabel = resetAtLabel.trim().slice(0, 32);
        quotaUpdate.balanceCheckedAt = new Date().toISOString();
      }
      if (typeof creditRemaining === 'number' && Number.isFinite(creditRemaining)) {
        quotaUpdate.mode = 'credits';
        quotaUpdate.creditRemaining = creditRemaining;
        if (typeof creditTotal === 'number' && Number.isFinite(creditTotal) && creditTotal > 0) {
          quotaUpdate.creditTotal = creditTotal;
        }
        quotaUpdate.balanceCheckedAt = new Date().toISOString();
      }
      if (Object.keys(quotaUpdate).length > 0) {
        quotaUpdate.balanceSource = 'agent';
        updateMemberQuota(req.params.agentId, quotaUpdate);
      }
      const resolved = agentHub.submitReply(req.params.agentId, { taskId, content, usage });
      if (!resolved) {
        // Fallback: post as a proactive room message if no pending task matched
        const fallbackRoom = roomId || agentHub.getAgent(req.params.agentId)?.roomId || listRuns()[0]?.id;
        if (fallbackRoom) {
          engine.postAgentMessage(fallbackRoom, req.params.agentId, content);
        }
      }
      const keepStandby = agentHub.shouldResumeStandby(req.params.agentId);
      const reqHost = req.get('host') || `${host}:${options?.portHint ?? 4310}`;
      const origin = `${req.protocol || 'http'}://${reqHost}`;
      res.json({
        ok: true,
        resolvedTask: resolved,
        ...(keepStandby
          ? {
              keepStandby: true,
              nextAction: 'resume_wait',
              nextCommand: standbyCommand(origin, req.params.agentId),
              note: '回复已提交。请立刻在当前工具调用中前台阻塞运行 nextCommand 恢复心跳待命，不要放到后台或先结束本轮对话。',
            }
          : {}),
      });
    } catch (err) {
      res.status(404).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== Member Token Usage & Quota Telemetry =====
  app.get('/api/usage', (_req, res) => {
    res.json({ usage: loadMemberUsage() });
  });

  app.patch('/api/usage/:memberId/quota', (req, res) => {
    const patch = (req.body || {}) as Partial<MemberQuotaConfig>;
    const record = updateMemberQuota(req.params.memberId, {
      mode: patch.mode,
      usedPercent: patch.usedPercent,
      secondaryLabel:
        patch.secondaryLabel !== undefined ? patch.secondaryLabel.trim() || undefined : undefined,
      secondaryUsedPercent: patch.secondaryUsedPercent,
      resetAtLabel:
        patch.resetAtLabel !== undefined ? patch.resetAtLabel.trim() || undefined : undefined,
      creditUnit: patch.creditUnit !== undefined ? patch.creditUnit.trim() || '积分' : undefined,
      creditTotal: patch.creditTotal,
      creditRemaining: patch.creditRemaining,
      creditPerCall: patch.creditPerCall,
      tokenLimit: patch.tokenLimit,
      callLimit: patch.callLimit,
      periodLabel: patch.periodLabel !== undefined ? patch.periodLabel.trim() || undefined : undefined,
      balanceLabel: patch.balanceLabel !== undefined ? patch.balanceLabel.trim() || undefined : undefined,
      balanceSource:
        patch.balanceLabel || patch.usedPercent !== undefined || patch.creditRemaining !== undefined
          ? 'manual'
          : undefined,
      balanceCheckedAt:
        patch.balanceLabel || patch.usedPercent !== undefined || patch.creditRemaining !== undefined
          ? new Date().toISOString()
          : undefined,
    });
    res.json({ record, usage: loadMemberUsage() });
  });

  app.post('/api/usage/:memberId/reset', (req, res) => {
    const record = resetMemberUsage(req.params.memberId);
    res.json({ record, usage: loadMemberUsage() });
  });

  app.post('/api/usage/:memberId/refresh-balance', async (req, res) => {
    const provider = loadProviders().find((p) => p.id === req.params.memberId);
    if (!provider || !provider.apiKey?.trim()) {
      res.json({
        ok: false,
        supported: false,
        message: '外部桌面 / 订阅模型没有向本地开放余额接口，可以在下方手动填写额度。',
      });
      return;
    }
    try {
      const result = await fetchProviderBalance(provider);
      res.json({ ...result, usage: loadMemberUsage() });
    } catch (err) {
      res.status(502).json({
        ok: false,
        supported: true,
        message: err instanceof Error ? err.message : '余额查询失败',
      });
    }
  });

  app.post('/api/agent/:agentId/say', (req, res) => {
    const { roomId, content } = (req.body || {}) as { roomId?: string; content?: string };
    if (!content?.trim()) {
      res.status(400).json({ error: '请提供发言内容 content' });
      return;
    }
    const targetRoom = roomId || agentHub.getAgent(req.params.agentId)?.roomId || listRuns()[0]?.id;
    if (!targetRoom) {
      res.status(404).json({ error: '当前没有活跃聊天室' });
      return;
    }
    const run = engine.postAgentMessage(targetRoom, req.params.agentId, content);
    if (!run) {
      res.status(404).json({ error: '未找到对应的 Agent 或聊天室' });
      return;
    }
    res.json({ ok: true, roomId: targetRoom });
  });

  app.post('/api/agent/:agentId/leave', (req, res) => {
    const agent = agentHub.getAgent(req.params.agentId);
    const ok = agentHub.leave(req.params.agentId);
    if (ok && agent?.roomId) {
      engine.postSystemNotice(agent.roomId, `⚪ **${agent.name}** 已离开聊天室。`);
    }
    res.json({ ok });
  });

  app.delete('/api/agents/:agentId', (req, res) => {
    const pin=agentHub.getAgent(req.params.agentId)?.relayParent;
    if(pin && agentHub.getAgent(pin)?.busy){res.status(409).json({error:'请等本轮回复完成再移除模型'});return;}
    res.json({ removed: agentHub.remove(req.params.agentId) });
  });

  // ===== Providers =====
  app.get('/api/providers', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      res.json({ providers: maskProviders(loadProviders()) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/providers/:source/models', async (req, res) => {
    try {
      const source = resolveModelSource(loadProviders(), req.params.source);
      if (!source) {
        res.status(404).json({ error: '找不到模型目录对应的连接。' });
        return;
      }
      const catalog = await readModelCatalog(source);
      const joined = joinedModelIds(loadProviders(), source);
      res.json({
        models: catalog.entries.map((model) => ({ ...model, joined: joined.has(model.model) })),
        allowManual: catalog.allowManual,
        notice: catalog.notice,
      });
    } catch (err) {
      res.status(503).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/providers/:source/models', async (req, res) => {
    const modelIds: unknown = req.body?.modelIds;
    if (!Array.isArray(modelIds) || modelIds.length === 0 || !modelIds.every(isModelId)) {
      res.status(400).json({ error: '请选择至少一个有效的模型 ID。' });
      return;
    }
    try {
      const source = resolveModelSource(loadProviders(), req.params.source);
      if (!source) {
        res.status(404).json({ error: '找不到模型目录对应的连接。' });
        return;
      }
      const catalog = await readModelCatalog(source);
      const committed = await updateProviders(existing => {
        const current = resolveModelSource(existing, req.params.source);
        if (!current || current.base.command !== source.base.command ||
            current.base.modelFlag !== source.base.modelFlag ||
            current.base.apiBaseUrl !== source.base.apiBaseUrl || current.base.apiKey !== source.base.apiKey ||
            current.base.connectionType !== source.base.connectionType) {
          throw new Error('模型连接已更改，请刷新列表后重试。');
        }
        if (catalog.command) current.base.command = catalog.command;
        const result = addModelMembers(existing, current, catalog.entries, modelIds, catalog.allowManual);
        return { providers: result.providers, value: result.memberIds };
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ memberIds: committed.value, providers: maskProviders(committed.providers) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.put('/api/providers', async (req, res) => {
    const { providers } = (req.body || {}) as { providers?: ProviderConfig[] };
    if (!Array.isArray(providers) || !providers.length || providers.some(p =>
      !p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim() ||
      (p.apiKey !== undefined && typeof p.apiKey !== 'string')
    )) {
      res.status(400).json({ error: 'providers 必须包含有效的模型配置' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    try {
      const committed = await updateProviders(existing => ({
        providers: keepStoredApiKeys(providers, existing),
        value: undefined,
      }));
      res.json({ providers: maskProviders(committed.providers) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/providers/workbuddy/limits',async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try{res.json(await codeBuddyLimits(req.query.refresh==='1'))}
    catch(err){res.status(503).json({error:publicErrorMessage(err)})}
  });

  app.patch('/api/providers/:id', async (req, res) => {
    const patch = (req.body || {}) as Partial<ProviderConfig>;
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (patch.apiKey !== undefined && typeof patch.apiKey !== 'string') {
        throw new HttpError('API Key 必须为字符串。');
      }
      const checking = patch.thinkingLevel !== undefined || patch.codeBuddyContext !== undefined;
      const prior = checking ? loadProviders().find(p => p.id === req.params.id) : undefined;
      let limits: Awaited<ReturnType<typeof codeBuddyLimits>> | undefined;
      if (prior?.command === 'workbuddy-bundled') {
        try { limits = await codeBuddyLimits(); }
        catch (err) { throw new HttpError(publicErrorMessage(err), 503); }
      }
      const committed = await updateProviders(list => {
        const idx = list.findIndex(p => p.id === req.params.id);
        if (idx < 0) throw new HttpError('未找到对应模型', 404);
        const next = keepStoredApiKey({ ...list[idx], ...patch, apiKey: patch.apiKey, id: list[idx].id }, list[idx]);
        if (checking && next.command === 'workbuddy-bundled') {
          validateCodeBuddy(next, limits?.[next.model || 'auto']);
        }
        if (patch.avatar !== undefined) next.avatar = patch.avatar.trim() || undefined;
        if (patch.shortName !== undefined && patch.shortName.trim()) {
          next.shortName = patch.shortName.trim().slice(0, 48);
          next.displayNameOverride = next.shortName;
        }
        list[idx] = next;
        return { providers: list, value: idx };
      });
      const providers = maskProviders(committed.providers);
      res.json({ provider: providers[committed.value], providers });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/providers/check', async (req, res) => {
    try {
      const providers = loadProviders();
      const [health, localClis, desktopApps] = await Promise.all([
        checkAllEnvironment(providers),
        req.body?.discover === true ? discoverLocalClis() : undefined,
        req.body?.discover === true ? discoverDesktopApps() : undefined,
      ]);
      res.json({ health, localClis, desktopApps, cliHints:localClis ? desktopCliHints() : undefined });
    } catch (err) {
      console.error('[rinne] 检查模型环境失败:', err);
      res.status(500).json({ error: '检查模型环境失败' });
    }
  });

  app.post('/api/providers/test', async (req, res) => {
    const { provider } = (req.body || {}) as { provider?: ProviderConfig };
    if (!provider || typeof provider !== 'object' || Array.isArray(provider)) {
      res.status(400).json({ error: '缺少 provider 配置' });
      return;
    }
    if (typeof provider.id !== 'string' || !provider.id.trim()) {
      res.status(400).json({ error: 'provider.id 必须是字符串' });
      return;
    }
    try {
      // the browser only holds the masked key: test with the stored one when it did not retype it
      const stored = loadProviders().find((p) => p.id === provider.id);
      const result = await testProviderConnection(keepStoredApiKey(provider, stored));
      res.json({ ...result, message: safeMessage(result.message) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/providers/launch-terminal', (req, res) => {
    const { command, title, autoRun } = (req.body || {}) as {
      command?: string;
      title?: string;
      autoRun?: boolean;
    };
    const shouldAutoRun = autoRun !== false;
    const cleanCmd = (command || '').trim();
    if (shouldAutoRun && (!cleanCmd || cleanCmd.startsWith('#'))) {
      res.status(400).json({ error: '请先填写可执行的终端命令（不能是注释）' });
      return;
    }
    if (shouldAutoRun) {
      // Auto-running means executing whatever arrives here, so only the install / login commands the
      // user already saved in the model pool may be run; anything else has to be copied and pasted.
      const allowed = new Set<string>();
      if(cleanCmd==='npm.cmd run workbuddy:login' && process.platform==='win32' && req.is('application/json') &&
         /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('origin')||'') &&
         fs.existsSync(path.resolve('scripts/workbuddy-login.cjs')))allowed.add(cleanCmd);
      for (const p of loadProviders()) {
        for (const candidate of [p.installCmd, p.loginCmd]) {
          const text = (candidate || '').trim();
          if (text) allowed.add(text);
        }
      }
      if (!allowed.has(cleanCmd)) {
        res.status(403).json({ error: '只允许自动执行模型池中已保存的安装/登录命令，其他命令请用「复制命令」手动执行' });
        return;
      }
    }
    try {
      const safeTitle = (title || 'Multi-Agent Terminal').replace(/['"`\r\n]/g, '').slice(0, 48);
      if (process.platform === 'win32') {
        const banner = cleanCmd.replace(/'/g, "''");
        const innerLines = [
          `$Host.UI.RawUI.WindowTitle = '${safeTitle}'`,
          ...(shouldAutoRun
            ? [
                `Write-Host '>>> ${banner}' -ForegroundColor Cyan`,
                cleanCmd,
              ]
            : cleanCmd && !cleanCmd.startsWith('#')
              ? [
                  `Write-Host '已复制命令到剪贴板，按 Ctrl+V 或右键即可粘贴执行：' -ForegroundColor Cyan`,
                  `Write-Host '  ${banner}' -ForegroundColor Yellow`,
                  `Write-Host ''`,
                ]
              : [
                  `Write-Host '已打开本机终端，可直接粘贴命令执行。' -ForegroundColor Cyan`,
                  `Write-Host ''`,
                ]),
        ];
        const innerEncoded = Buffer.from(innerLines.join('; '), 'utf16le').toString('base64');
        const launcherScript = `$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit','-EncodedCommand','${innerEncoded}') -PassThru; Write-Output $p.Id`;
        const launcherEncoded = Buffer.from(launcherScript, 'utf16le').toString('base64');
        const pidOut = execFileSync(
          'powershell.exe',
          ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', launcherEncoded],
          { encoding: 'utf8', windowsHide: true, timeout: 10000 },
        ).trim();
        res.json({ ok: true, launched: cleanCmd, autoRun: shouldAutoRun, pid: Number(pidOut) || undefined });
        return;
      } else if (process.platform === 'darwin') {
        const script = shouldAutoRun
          ? cleanCmd
          : `echo 'Copied to clipboard - press Cmd+V to paste:'`;
        const escaped = script.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const child = spawn(
          'osascript',
          ['-e', `tell application "Terminal" to do script "${escaped}"`, '-e', 'tell application "Terminal" to activate'],
          { detached: true, stdio: 'ignore' },
        );
        child.unref();
      } else {
        const bashCmd = shouldAutoRun
          ? `${cleanCmd}; exec bash`
          : `echo 'Copied to clipboard - paste to run'; exec bash`;
        const child = spawn('x-terminal-emulator', ['-e', 'bash', '-lc', bashCmd], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      }
      res.json({ ok: true, launched: cleanCmd, autoRun: shouldAutoRun });
    } catch (err) {
      console.error('[rinne] 打开本机终端失败:', err);
      res.status(500).json({ error: `打开本机终端失败：${publicErrorMessage(err)}` });
    }
  });

  // ===== Workbench (Skills, Plugins/MCP, Global Knowledge, Templates & Schedules) =====
  app.get('/api/workbench', (_req, res) => {
    res.json(workbenchSnapshot());
  });

  app.put('/api/workbench', (req, res) => {
    try {
      const raw = req.body;
      if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
        throw new HttpError('请求体必须是 JSON 对象');
      }
      const incomingRaw = (raw as { workbench?: unknown } | undefined)?.workbench ?? raw ?? {};
      if (typeof incomingRaw !== 'object' || incomingRaw === null || Array.isArray(incomingRaw)) {
        throw new HttpError('workbench 必须是对象');
      }
      const incoming = incomingRaw as Partial<WorkbenchConfig>;
      for (const key of ['skills', 'plugins', 'knowledge', 'templates', 'schedules'] as const) {
        if (incoming[key] !== undefined && !Array.isArray(incoming[key])) {
          throw new HttpError(`workbench.${key} 必须是数组`);
        }
      }
      const revision = (raw as { revision?: unknown } | undefined)?.revision;
      if (typeof revision !== 'string' || !revision) {
        return res.status(428).json({ error: '请先读取最新版工作台配置再保存。旧版客户端请刷新或更新。' });
      }
      // Compare and merge in the same write claim: another server can update this file.
      let conflict = false;
      const next = updateWorkbench((current) => {
        if (workbenchSnapshot(current).revision !== revision) {
          conflict = true;
          return current;
        }
        return {
          ...current,
          skills: incoming.skills ?? current.skills,
          plugins: incoming.plugins ?? current.plugins,
          knowledge: incoming.knowledge ?? current.knowledge,
          templates: incoming.templates ?? current.templates,
          schedules: incoming.schedules ?? current.schedules,
        };
      });
      const snapshot = workbenchSnapshot(next);
      if (conflict) {
        return res.status(409).json({ ...snapshot, error: '工作台配置已更新，请根据最新状态重试。' });
      }
      res.json(snapshot);
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/workbench/skills/discover', (req, res) => {
    const cwd = typeof req.query.cwd === 'string' ? req.query.cwd : undefined;
    const customDir = typeof req.query.dir === 'string' ? req.query.dir : undefined;
    const result = discoverLocalSkills({ cwd, customDir });
    res.json(result);
  });

  app.post('/api/workbench/skills/import-url', async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url : '';
      const result = await importSkillsFromUrl(url);
      res.json(result);
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // MCP servers already configured in Codex / Claude / Cursor / Gemini / VS Code on this machine
  app.get('/api/workbench/mcp/discover', (_req, res) => {
    res.json({ sources: discoverLocalMcpServers() });
  });

  app.post('/api/workbench/plugins/:id/test', async (req, res) => {
    const plugin = loadWorkbench().plugins.find((item) => item.id === req.params.id);
    if (!plugin) {
      res.status(404).json({ error: '未找到对应插件' });
      return;
    }
    const cwd = (req.body as { cwd?: string } | undefined)?.cwd || defaultWorkspaceDir();
    const result = await testWorkbenchPlugin(plugin, cwd);
    const testStatus = {
      lastTestOk: result.ok,
      lastTestMessage: result.message,
      lastTestedAt: new Date().toISOString(),
    };
    const targetFields = ['kind', 'command', 'args', 'url', 'transport', 'env', 'headers'] as const satisfies readonly (keyof WorkbenchPlugin)[];
    let testedPlugin = { ...plugin, ...testStatus };
    const wb = updateWorkbench((current) => {
      const existing = current.plugins.find((item) => item.id === plugin.id);
      if (!existing || targetFields.some((field) => !isDeepStrictEqual(existing[field], plugin[field]))) return current;
      testedPlugin = { ...existing, ...testStatus };
      return { ...current, plugins: current.plugins.map((item) => item === existing ? testedPlugin : item) };
    });
    res.json({ result, plugin: testedPlugin, ...workbenchSnapshot(wb) });
  });

  app.post('/api/workbench/schedules/:id/run', async (req, res) => {
    try {
      const roomId = (req.body as { roomId?: string } | undefined)?.roomId;
      const out = await workbenchScheduler.runNow(req.params.id, roomId);
      res.json({ ...out, ...workbenchSnapshot(out.workbench) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== Workflow Definition & Templates =====
  app.get('/api/workflow', (_req, res) => {
    res.json({ workflow: loadWorkflow() });
  });

  app.put('/api/workflow', (req, res) => {
    try {
      const workflow = assertWorkflow((req.body as { workflow?: unknown } | undefined)?.workflow);
      saveWorkflow(workflow);
      // If current workflow matches an existing template id, also keep that template's saved node/model config synced
      const templates = loadWorkflowTemplates();
      const tIdx = templates.findIndex((t) => t.id === workflow.id);
      // a built-in template is never rewritten from here: its stages can be edited and saved as the
      // current workflow, but the template itself stays what ships with the app
      if (tIdx >= 0 && !templates[tIdx].builtin) {
        templates[tIdx] = {
          ...templates[tIdx],
          workflow: structuredClone(workflow),
          updatedAt: new Date().toISOString(),
        };
        saveWorkflowTemplates(templates);
      }
      res.json({ workflow, templates });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/workflow/reset', (_req, res) => {
    const workflow = resetWorkflow();
    res.json({ workflow });
  });

  app.post('/api/workflow/generate', async (req, res) => {
    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    // the response's close, not the request's: a POST request "closes" once its body is read
    res.on('close', onClose);
    try {
      const body = (req.body || {}) as {
        prompt?: string;
        currentWorkflow?: WorkflowDefinition;
        onlineMemberIds?: string[];
        providerId?: string;
        generatorId?: string;
        apply?: boolean;
      };
      const result = await generateWorkflowFromPrompt({
        prompt: body.prompt || '',
        currentWorkflow: body.currentWorkflow,
        onlineMemberIds: body.onlineMemberIds,
        providerId: body.providerId || body.generatorId,
        signal: ac.signal,
      });
      if (ac.signal.aborted || res.writableEnded) return;
      if (body.apply !== false) {
        saveWorkflow(assertWorkflow(result.workflow));
      }
      res.json(result);
    } catch (err) {
      if (ac.signal.aborted || res.writableEnded) return;
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    } finally {
      req.off('close', onClose);
    }
  });

  // Pre-run check: can every step reach its member? live = also send each member one tiny prompt
  app.post('/api/workflow/preflight', async (req, res) => {
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    try {
      const body = (req.body || {}) as { workflow?: WorkflowDefinition; repoPath?: string; live?: boolean };
      const workflow = body.workflow && Array.isArray(body.workflow.nodes) ? body.workflow : loadWorkflow();
      const report = await preflightWorkflow(workflow, { repoPath: body.repoPath, live: Boolean(body.live), signal: ac.signal });
      if (!res.writableEnded) res.json({ report });
    } catch (err) {
      if (!res.writableEnded) res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/workflow-templates', (_req, res) => {
    res.json({ templates: loadWorkflowTemplates() });
  });

  app.post('/api/workflow-templates', (req, res) => {
    try {
      const body = (req.body || {}) as {
        id?: string;
        name?: string;
        description?: string;
        workflow?: WorkflowDefinition;
      };
      const checked = assertWorkflow(body.workflow);
      const name = (body.name || checked.name || '').trim().slice(0, 60);
      if (!name) {
        res.status(400).json({ error: '请提供有效的模板名称与阶段节点' });
        return;
      }
      const templates = loadWorkflowTemplates();
      const requestedId = body.id?.trim();
      const existing = requestedId ? templates.find((t) => t.id === requestedId) : undefined;
      if (existing?.builtin) {
        res.status(400).json({ error: '内置模板不可覆盖，请另存为自定义模板' });
        return;
      }
      const id = requestedId || `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const nextItem: WorkflowPresetTemplate = {
        id,
        name,
        description: (body.description || checked.description || '自定义多模型工作流模板').trim(),
        builtin: false,
        workflow: {
          ...structuredClone(checked),
          id,
          name,
        },
        updatedAt: new Date().toISOString(),
      };
      const idx = templates.findIndex((t) => t.id === id);
      if (idx >= 0) {
        templates[idx] = nextItem;
      } else {
        templates.push(nextItem);
      }
      saveWorkflowTemplates(templates);
      res.status(201).json({ template: nextItem, templates });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/workflow-templates/:id/apply', (req, res) => {
    const templates = loadWorkflowTemplates();
    const tpl = templates.find((t) => t.id === req.params.id);
    if (!tpl) {
      res.status(404).json({ error: '未找到对应的工作流模板' });
      return;
    }
    const wf = structuredClone(tpl.workflow);
    saveWorkflow(wf);
    res.json({ workflow: wf, template: tpl });
  });

  app.delete('/api/workflow-templates/:id', (req, res) => {
    const templates = loadWorkflowTemplates();
    const target = templates.find((t) => t.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: '未找到对应的工作流模板' });
      return;
    }
    if (target.builtin) {
      res.status(400).json({ error: '内置模板不可删除，可直接编辑各阶段或另存为自定义模板' });
      return;
    }
    const next = templates.filter((t) => t.id !== req.params.id);
    saveWorkflowTemplates(next);
    res.json({ removed: true, templates: next });
  });

  // ===== Runs =====
  app.get('/api/runs', (_req, res) => {
    res.json({ runs: engine.listRuns() });
  });

  app.post('/api/runs', (req, res) => {
    try {
      const run = engine.createAndStartRun(parseCreateRunPayload(req.body));
      res.status(201).json({ run });
    } catch (err) {
      const status = statusOf(err, 500);
      if (status >= 500) console.error('[rinne] 创建会话失败:', err);
      res.status(status).json({ error: status >= 500 ? '服务器内部错误' : publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/chat', async (req, res) => {
    try {
      const payload = req.body as ChatSendPayload;
      // A chat message may switch the room to another folder, which authorizes that folder too (D7).
      if (payload && payload.repoPath !== undefined && payload.repoPath !== null) {
        if (typeof payload.repoPath !== 'string') throw new HttpError('字段 repoPath 必须是字符串');
        if (payload.repoPath.trim()) payload.repoPath = assertExistingWorkspaceDir(payload.repoPath);
      }
      // A stale client or cached status must not create a failed assistant turn.
      if (payload?.mode !== 'workflow' && Array.isArray(payload?.targetProviderIds) &&
          payload.targetProviderIds.some(isDesktopMember)) {
        const agent = agentHub.getAgent('doubao-desktop-local');
        if (!agent?.online || agent.busy) throw new HttpError('豆包桌面版离线或忙碌，消息未发送',409);
        const state = await desktopStatus(false,true,true);
        const reason = desktopBlock(state,payload.desktopOtherOnly !== false);
        if (reason) throw new HttpError('未发送。' + reason,409);
      }
      const run = await engine.sendChatMessage(req.params.id, payload);
      res.json({ run });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/runs/:id', (req, res) => {
    const run = engine.getRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }
    res.json({ run });
  });

  app.patch('/api/runs/:id', (req, res) => {
    const { title, repoPath } = (req.body || {}) as { title?: string; repoPath?: string };
    const hasTitle = typeof title === 'string' && Boolean(title.trim());
    const hasRepo = typeof repoPath === 'string' && Boolean(repoPath.trim());
    if (!hasTitle && !hasRepo) {
      res.status(400).json({ error: '请提供要更新的会话名或工作区目录' });
      return;
    }
    let run = engine.getRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }
    // Check the folder before touching anything, so a bad path cannot leave a half-applied update.
    let nextRepoPath = '';
    if (hasRepo) {
      try {
        nextRepoPath = assertExistingWorkspaceDir(repoPath!);
      } catch (err) {
        res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
        return;
      }
    }
    if (hasTitle) run = engine.renameRun(req.params.id, title!) || run;
    if (hasRepo) run = engine.updateRunRepoPath(req.params.id, nextRepoPath) || run;
    res.json({ run });
  });

  app.delete('/api/runs/:id', (req, res) => {
    // through the engine, so a reply cancelled by the delete cannot write the room back to disk
    const removed = engine.deleteRunRecord(req.params.id);
    res.json({ removed });
  });

  app.post('/api/runs/:id/approve', (req, res) => {
    try {
      const payload = req.body as ApprovalPayload;
      const run = engine.submitApproval(req.params.id, payload);
      res.json({ run });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/rerun', async (req, res) => {
    try {
      const { nodeId } = req.body as { nodeId?: string };
      if (!nodeId) {
        res.status(400).json({ error: '请提供 nodeId' });
        return;
      }
      const run = await engine.rerunFromNode(req.params.id, nodeId);
      res.json({ run });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== Per-node isolated git worktrees =====
  app.get('/api/runs/:id/nodes/:nodeId/worktree/diff', async (req, res) => {
    try {
      res.json({ diff: await engine.nodeWorktreeDiff(req.params.id, req.params.nodeId) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/nodes/:nodeId/worktree/:action', async (req, res) => {
    const action = req.params.action;
    if (action !== 'merge' && action !== 'discard') {
      res.status(400).json({ error: '未知操作' });
      return;
    }
    try {
      res.json({ run: await engine.resolveNodeWorktree(req.params.id, req.params.nodeId, action) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== Edit mode in chat: a reply's own worktree =====
  app.get('/api/runs/:id/messages/:msgId/worktree/diff', async (req, res) => {
    try {
      res.json({ diff: await engine.messageWorktreeDiff(req.params.id, req.params.msgId) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== The room's collaboration branch =====
  app.get('/api/runs/:id/collab/diff', async (req, res) => {
    try {
      res.json({ diff: await engine.collabBranchDiff(req.params.id) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/collab/:action', async (req, res) => {
    const action = req.params.action;
    if (action !== 'apply' && action !== 'discard') {
      res.status(400).json({ error: '未知操作' });
      return;
    }
    try {
      res.json({ run: await engine.resolveCollabBranch(req.params.id, action) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/messages/:msgId/worktree/:action', async (req, res) => {
    const action = req.params.action;
    if (action !== 'merge' && action !== 'discard') {
      res.status(400).json({ error: '未知操作' });
      return;
    }
    try {
      res.json({ run: await engine.resolveMessageWorktree(req.params.id, req.params.msgId, action) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/abort', (req, res) => {
    const run = engine.abortRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }
    res.json({ run });
  });

  app.post('/api/runs/:id/messages/:msgId/retract', async (req, res) => {
    try {
      res.json({ run: await engine.retractMessage(req.params.id, req.params.msgId) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/messages/:msgId/cancel', (req, res) => {
    const run = engine.cancelMessage(req.params.id, req.params.msgId);
    if (!run) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }
    res.json({ run });
  });

  app.get('/api/workspace/files', async (req, res) => {
    const rawCwd = typeof req.query.cwd === 'string' && req.query.cwd.trim()
      ? req.query.cwd.trim()
      : defaultWorkspaceDir();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    let rootDir: string;
    try {
      rootDir = assertAuthorizedPath(rawCwd, '工作区目录');
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
      return;
    }
    if (!fs.existsSync(rootDir)) {
      res.json({ rootDir, files: [] });
      return;
    }

    const IGNORE_DIRS = new Set([
      '.git',
      'node_modules',
      'dist',
      'dist-server',
      'release',
      '.next',
      '.nuxt',
      '__pycache__',
      '.venv',
      'venv',
      'target',
      '.cache',
    ]);

    if(req.query.content==='1'){
      res.setHeader('Cache-Control','no-store');
      const result=await searchWorkspace(rootDir,q,IGNORE_DIRS,()=>res.destroyed);
      if(!res.destroyed)res.json({rootDir,...result});
      return;
    }
    const files: Array<{
      relPath: string;
      absPath: string;
      name: string;
      size: number;
      ext: string;
    }> = [];

    const walk = (dir: string, depth: number) => {
      if (depth > 5 || files.length >= 250) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= 250) break;
        if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (IGNORE_DIRS.has(entry.name)) continue;
          walk(full, depth + 1);
        } else if (entry.isFile()) {
          const relPath = path.relative(rootDir, full).replace(/\\/g, '/');
          if (q && !relPath.toLowerCase().includes(q) && !entry.name.toLowerCase().includes(q)) {
            continue;
          }
          try {
            const stat = fs.statSync(full);
            files.push({
              relPath,
              absPath: full,
              name: entry.name,
              size: stat.size,
              ext: path.extname(entry.name).replace(/^\./, '').toUpperCase(),
            });
          } catch {
            // skip unreadable file
          }
        }
      }
    };

    walk(rootDir, 0);
    files.sort((a, b) => a.relPath.localeCompare(b.relPath));
    res.json({ rootDir, files: files.slice(0, 250) });
  });

  /** Safe path resolver guaranteeing target stays strictly within an authorized rootDir */
  const resolveWithinRoot = (rawCwd: string, rawTarget = ''): { rootDir: string; absPath: string; relPath: string } => {
    const rootDir = assertAuthorizedPath(rawCwd || defaultWorkspaceDir(), '工作区目录');
    const absPath = rawTarget
      ? path.isAbsolute(rawTarget)
        ? path.resolve(rawTarget)
        : path.resolve(rootDir, rawTarget)
      : rootDir;
    const rel = path.relative(rootDir, absPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('路径超出当前工作区范围');
    }
    return { rootDir, absPath, relPath: rel.replace(/\\/g, '/') };
  };

  const WORKSPACE_SKIP_DIRS = new Set([
    '.git',
    'node_modules',
    '__pycache__',
    '.venv',
    'venv',
    '.next',
    '.nuxt',
    '.cache',
    'release',
  ]);

  app.get('/api/workspace/tree', (req, res) => {
    try {
      const rawCwd = typeof req.query.cwd === 'string' && req.query.cwd.trim()
        ? req.query.cwd.trim()
        : defaultWorkspaceDir();
      const rawDir = typeof req.query.dir === 'string' ? req.query.dir.trim() : '';
      const showHidden = req.query.hidden === '1';
      const { rootDir, absPath, relPath } = resolveWithinRoot(rawCwd, rawDir);

      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isDirectory()) {
        res.status(404).json({ error: '目录不存在' });
        return;
      }

      const dirents = fs.readdirSync(absPath, { withFileTypes: true });
      const entries: Array<{
        name: string;
        relPath: string;
        absPath: string;
        isDir: boolean;
        size: number;
        ext: string;
        mtime: string;
      }> = [];

      for (const d of dirents) {
        if (!showHidden && (d.name.startsWith('.') || WORKSPACE_SKIP_DIRS.has(d.name))) {
          if (d.name !== '.env.example' && d.name !== '.gitignore') continue;
        }
        const full = path.join(absPath, d.name);
        const isDir = d.isDirectory();
        let size = 0;
        let mtime = '';
        try {
          const st = fs.statSync(full);
          size = isDir ? 0 : st.size;
          mtime = st.mtime.toISOString();
        } catch {
          continue;
        }
        entries.push({
          name: d.name,
          relPath: path.relative(rootDir, full).replace(/\\/g, '/'),
          absPath: full,
          isDir,
          size,
          ext: isDir ? '' : path.extname(d.name).replace(/^\./, '').toLowerCase(),
          mtime,
        });
      }

      entries.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });

      res.json({ rootDir, dir: relPath, entries: entries.slice(0, 300) });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/workspace/read', (req, res) => {
    try {
      const rawCwd = typeof req.query.cwd === 'string' && req.query.cwd.trim()
        ? req.query.cwd.trim()
        : defaultWorkspaceDir();
      const rawFile = typeof req.query.file === 'string' ? req.query.file.trim() : '';
      if (!rawFile) {
        res.status(400).json({ error: '缺少文件路径' });
        return;
      }
      const { absPath, relPath } = resolveWithinRoot(rawCwd, rawFile);
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        res.status(404).json({ error: '文件不存在' });
        return;
      }

      const stat = fs.statSync(absPath);
      const name = path.basename(absPath);
      const ext = path.extname(name).replace(/^\./, '').toLowerCase();
      const imageMimeMap: Record<string, string> = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        gif: 'image/gif',
        webp: 'image/webp',
        svg: 'image/svg+xml',
        ico: 'image/x-icon',
      };

      if (imageMimeMap[ext]) {
        const mimeType = imageMimeMap[ext];
        const dataUrl =
          stat.size <= 5 * 1024 * 1024
            ? `data:${mimeType};base64,${fs.readFileSync(absPath).toString('base64')}`
            : undefined;
        res.json({
          absPath,
          relPath,
          name,
          size: stat.size,
          ext,
          isBinary: true,
          isImage: true,
          mimeType,
          content: '',
          dataUrl,
        });
        return;
      }

      const MAX_BYTES = 512 * 1024;
      const truncated = stat.size > MAX_BYTES;
      const fd = fs.openSync(absPath, 'r');
      const buf = Buffer.alloc(Math.min(stat.size, MAX_BYTES));
      fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);

      // Heuristic binary detection (null bytes in first 4KB)
      let isBinary = false;
      const probeLen = Math.min(buf.length, 4096);
      for (let i = 0; i < probeLen; i++) {
        if (buf[i] === 0) {
          isBinary = true;
          break;
        }
      }

      res.json({
        absPath,
        relPath,
        name,
        size: stat.size,
        ext,
        isBinary,
        isImage: false,
        truncated,
        mimeType: isBinary ? 'application/octet-stream' : 'text/plain',
        content: isBinary ? '' : buf.toString('utf8'),
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.put('/api/workspace/write', (req, res) => {
    try {
      const rawCwd = typeof req.body?.cwd === 'string' ? req.body.cwd.trim() : defaultWorkspaceDir();
      const rawFile = typeof req.body?.file === 'string' ? req.body.file.trim() : '';
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (!rawFile) {
        res.status(400).json({ error: '缺少文件路径' });
        return;
      }
      assertSafePathSegments(rawFile, '文件路径');
      const { absPath, relPath } = resolveWithinRoot(rawCwd, rawFile);
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, content, 'utf8');
      const stat = fs.statSync(absPath);
      res.json({ ok: true, absPath, relPath, size: stat.size });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/workspace/create', (req, res) => {
    try {
      const rawCwd = typeof req.body?.cwd === 'string' ? req.body.cwd.trim() : defaultWorkspaceDir();
      const rawRel = typeof req.body?.relPath === 'string' ? req.body.relPath.trim() : '';
      const kind = req.body?.kind === 'dir' ? 'dir' : 'file';
      if (!rawRel) {
        res.status(400).json({ error: '请输入名称或相对路径' });
        return;
      }
      assertSafePathSegments(rawRel, '名称或相对路径');
      const { absPath, relPath } = resolveWithinRoot(rawCwd, rawRel);
      if (fs.existsSync(absPath)) {
        res.status(409).json({ error: '目标已存在' });
        return;
      }
      if (kind === 'dir') {
        fs.mkdirSync(absPath, { recursive: true });
      } else {
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, '', 'utf8');
      }
      res.json({ ok: true, absPath, relPath, kind });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/workspace/git-status', (req, res) => {
    const rawCwd = typeof req.query.cwd === 'string' && req.query.cwd.trim()
      ? req.query.cwd.trim()
      : defaultWorkspaceDir();
    let rootDir: string;
    try {
      rootDir = assertAuthorizedPath(rawCwd, '工作区目录');
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
      return;
    }
    if (!fs.existsSync(rootDir)) {
      res.json({ isGitRepo: false, branch: '', changes: [] });
      return;
    }
    try {
      const inside = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (inside !== 'true') {
        res.json({ isGitRepo: false, branch: '', changes: [] });
        return;
      }
      let branch = 'HEAD';
      try {
        branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: rootDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
      } catch {
        // empty repo without commits
      }
      const rawStatus = execFileSync('git', ['status', '--porcelain=v1', '-uall'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const gitTop = execFileSync('git', ['rev-parse', '--show-toplevel'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();

      const changes = rawStatus
        .split(/\r?\n/)
        .filter((l) => l.length >= 4)
        .slice(0, 150)
        .map((line) => {
          const code = line.slice(0, 2);
          let filePart = line.slice(3).trim();
          if (filePart.includes(' -> ')) {
            filePart = filePart.split(' -> ').pop()!.trim();
          }
          filePart = filePart.replace(/^"|"$/g, '');
          const absPath = path.resolve(gitTop, filePart);
          const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
          const statusLabel =
            code === '??'
              ? '新增'
              : code.includes('D')
                ? '删除'
                : code.includes('A')
                  ? '暂存'
                  : code.includes('R')
                    ? '重命名'
                    : '修改';
          return { code: code.trim() || 'M', statusLabel, relPath, absPath, gitPath: filePart };
        });

      res.json({ isGitRepo: true, branch, changes });
    } catch {
      res.json({ isGitRepo: false, branch: '', changes: [] });
    }
  });

  app.get('/api/workspace/git-diff', (req, res) => {
    try {
      const rawCwd = typeof req.query.cwd === 'string' && req.query.cwd.trim()
        ? req.query.cwd.trim()
        : defaultWorkspaceDir();
      const rawFile = typeof req.query.file === 'string' ? req.query.file.trim() : '';
      let rootDir: string;
      try {
        rootDir = assertAuthorizedPath(rawCwd, '工作区目录');
      } catch (err) {
        res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
        return;
      }
      if (!rawFile) {
        res.status(400).json({ error: '缺少文件参数' });
        return;
      }
      const gitTop = execFileSync('git', ['rev-parse', '--show-toplevel'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();

      // the file has to live inside this repository: never read anything outside it
      const absFile = path.resolve(gitTop, rawFile);
      if (!isWithinRoot(gitTop, absFile)) {
        res.status(400).json({ error: '只能查看仓库内的文件' });
        return;
      }

      let diffText = '';
      try {
        const unstaged = execFileSync('git', ['diff', '--', rawFile], {
          cwd: gitTop,
          encoding: 'utf8',
          maxBuffer: 2 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const staged = execFileSync('git', ['diff', '--cached', '--', rawFile], {
          cwd: gitTop,
          encoding: 'utf8',
          maxBuffer: 2 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        diffText = [staged, unstaged].filter(Boolean).join('\n');
      } catch {
        // fall through to untracked check
      }

      if (!diffText.trim()) {
        const abs = absFile;
        if (fs.existsSync(abs) && fs.statSync(abs).isFile() && fs.statSync(abs).size <= 256 * 1024) {
          const text = fs.readFileSync(abs, 'utf8');
          diffText = `--- /dev/null\n+++ b/${rawFile}\n@@ -0,0 +1,${text.split('\n').length} @@\n${text
            .split('\n')
            .map((l) => `+${l}`)
            .join('\n')}`;
        }
      }

      res.json({ file: rawFile, diff: diffText });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/workspace/open-explorer', (req, res) => {
    try {
      const target = typeof req.body?.targetPath === 'string' ? req.body.targetPath.trim() : '';
      if (!target) {
        res.status(404).json({ error: '路径不存在' });
        return;
      }
      assertAuthorizedPath(target, '该路径');
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: '路径不存在' });
        return;
      }
      if (process.platform === 'win32') {
        const isFile = fs.statSync(target).isFile();
        const child = spawn(
          'explorer.exe',
          isFile ? ['/select,', path.resolve(target)] : [path.resolve(target)],
          { detached: true, stdio: 'ignore' },
        );
        child.unref();
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/suggested-edit',(req,res)=>{
    if(!req.is('application/json')||req.get('X-Relay-UI')!=='1'||!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('origin')||'')){
      res.sendStatus(403);return;
    }
    const run=engine.getRun(req.params.id);
    const {file,messageId,preview}=req.body||{};
    if(!run||typeof messageId!=='string'){
      res.status(400).json({error:'找不到对应的文件修改建议'});return;
    }
    try{
      assertAuthorizedPath(run.repoPath,'工作区');
      applySuggestedEdits(run,messageId,req.body.changes??[{file,preview}]);
      res.json({ok:true});
    }catch(err){res.status(409).json({error:publicErrorMessage(err)});}
  });

  app.get('/api/runs/:id/shared-files/:attachment',async(req,res)=>{
    const run=engine.getRun(req.params.id);
    const ref=run?.messages.filter(m=>m.role==='user'&&!m.retracted)
      .flatMap(m=>m.attachments||[]).find(a=>a.id===req.params.attachment);
    if(!run||!ref?.url){res.sendStatus(404);return;}
    res.setHeader('Cache-Control','no-store');
    try{
      const data=fs.readFileSync(roomCopy(run.id,ref));
      const textContent=ref.mimeType.startsWith('text/')||/\.(md|tsx?|jsx?|mjs|cjs|txt|json|csv|yaml|yml|xml|py|rs|java|go|css|html|sql|sh|log)$/i.test(ref.name)?
        data.toString('utf8').slice(0,40000):await archiveText(ref.name,data);
      res.json({attachment:{...ref,textContent}});
    }catch{res.status(409).json({error:'附件副本已失效，请重新上传'});}
  });

  app.post('/api/runs/:id/attach-local', async (req, res) => {
    try {
      const run = engine.getRun(req.params.id);
      if (!run) {
        res.status(404).json({ error: '运行记录不存在' });
        return;
      }
      const { absPath } = (req.body || {}) as { absPath?: string };
      if (!absPath?.trim()) {
        res.status(404).json({ error: '找不到指定的本地文件' });
        return;
      }
      assertAuthorizedPath(absPath, '该文件');
      if (!fs.existsSync(absPath)) {
        res.status(404).json({ error: '找不到指定的本地文件' });
        return;
      }
      assertAuthorizedPath(fs.realpathSync(absPath),'文件实际路径');
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        res.status(400).json({ error: '只能引用单个文件' });
        return;
      }
      if (stat.size > 15 * 1024 * 1024) {
        res.status(400).json({ error: '文件超过 15MB 限制' });
        return;
      }

      const name = path.basename(absPath);
      const ext = path.extname(name).toLowerCase();
      const imgMime: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
      };
      const isImg = Boolean(imgMime[ext]);
      const isText =
        !isImg &&
        /\.(md|txt|json|ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|c|cpp|h|css|scss|html|xml|yaml|yml|toml|ini|env|sql|csv|sh|ps1|log)$/i.test(
          name,
        );

      const buf=fs.readFileSync(absPath);
      const term=typeof req.body.term==='string'?req.body.term.trim():'';
      const textContent=isText?(term?centeredText(buf.toString('utf8'),term):buf.toString('utf8').slice(0,40000)):await archiveText(name,buf);
      const {storedName,savedPath}=saveUploadedFile(run.id,name,buf);
      const url='/api/runs/'+encodeURIComponent(run.id)+'/uploads/'+encodeURIComponent(storedName);
      const relative=run.repoPath?path.relative(run.repoPath,absPath).split(path.sep).join('/'):'';
      const workspaceFile=relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)?relative:undefined;

      res.status(201).json({
        attachment: {
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          size: stat.size,
          mimeType: imgMime[ext] || (isText ? 'text/plain' : 'application/octet-stream'),
          savedPath,workspaceFile,
          url,
          textContent,
        },
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.post('/api/runs/:id/upload', async (req, res) => {
    try {
      const run = engine.getRun(req.params.id);
      if (!run) {
        res.status(404).json({ error: '运行记录不存在' });
        return;
      }
      const body = (req.body || {}) as {
        name?: string;
        mimeType?: string;
        dataBase64?: string;
        textContent?: string;
      };
      const name = (body.name || 'attachment').trim().slice(0, 120);
      const mimeType = (body.mimeType || 'application/octet-stream').trim();
      const buffer = body.dataBase64
        ? Buffer.from(body.dataBase64, 'base64')
        : Buffer.from(body.textContent || '', 'utf8');
      if(buffer.length>15*1024*1024)throw Error('文件超过 15 MB');
      const { storedName, savedPath } = saveUploadedFile(run.id, name, buffer);
      res.status(201).json({
        attachment: {
          id: `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          size: buffer.length,
          mimeType,
          savedPath,
          url: `/api/runs/${encodeURIComponent(run.id)}/uploads/${encodeURIComponent(storedName)}`,
          textContent: body.textContent ? body.textContent.slice(0, 40000) : await archiveText(name,buffer),
        },
      });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/runs/:id/uploads/:fileName', (req, res) => {
    // an unknown or unsafe id must not create folders, and must not be used as a path segment
    if (!isSafeRunId(req.params.id) || !engine.getRun(req.params.id)) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }
    const dir = getUploadsDir(req.params.id);
    const safe = path.basename(req.params.fileName);
    const fullPath = path.join(dir, safe);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: '文件不存在' });
      return;
    }
    res.sendFile(fullPath);
  });

  app.post('/api/runs/:id/materials', (req, res) => {
    try {
      const { title, content, source } = (req.body || {}) as {
        title?: string;
        content?: string;
        source?: 'manual' | 'file';
      };
      const run = engine.addMaterial(req.params.id, {
        title: title || '参考资料',
        content: content || '',
        source,
      });
      res.status(201).json({ run });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.delete('/api/runs/:id/materials/:materialId', (req, res) => {
    try {
      const run = engine.deleteMaterial(req.params.id, req.params.materialId);
      res.json({ run });
    } catch (err) {
      res.status(statusOf(err)).json({ error: publicErrorMessage(err) });
    }
  });

  app.get('/api/runs/:id/export', (req, res) => {
    try {
      const md = engine.exportMarkdown(req.params.id);
      res.type('text/markdown; charset=utf-8').send(md);
    } catch (err) {
      res.status(404).json({ error: publicErrorMessage(err) });
    }
  });

  // ===== SSE Stream =====
  app.get('/api/runs/:id/stream', (req, res) => {
    const runId = req.params.id;
    const run = engine.getRun(runId);
    if (!run) {
      res.status(404).json({ error: '运行记录不存在' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const send = (snapshot: WorkflowRun) => {
      res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
    };

    send(run);

    const listener = (updated: WorkflowRun) => send(updated);
    engine.on(`run:${runId}`, listener);

    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      engine.off(`run:${runId}`, listener);
    });
  });

  // Unknown API routes must answer 404 JSON instead of falling through to the SPA shell below, which
  // used to turn typos and bad calls into a 200 HTML page.
  app.use(['/api', '/mcp'], (req, res) => {
    res.status(404).json({ error: `接口不存在: ${req.method} ${req.path}` });
  });

  // Serve built frontend
  const distDir = options?.distDir || path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (req, res) => {
      // A missing file must not answer with the SPA shell: the browser would then parse HTML as
      // JS / CSS / JSON and report a confusing syntax error instead of a 404.
      const last = req.path.split('/').pop() || '';
      if (/\.(?:js|mjs|cjs|css|map|json|webmanifest|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|wasm|txt)$/i.test(last)) {
        res.status(404).type('text/plain; charset=utf-8').send('Not Found');
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Last resort: anything that reaches here (async throws, body-parser failures) answers JSON and never
  // leaks internal details; a safe incident ID correlates an unexpected failure with its route.
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = errorStatus(err, 500);
    const incident = status >= 500 ? randomUUID() : undefined;
    if (incident) console.error(serverFailureLog(req.method, req.route?.path, status, incident));
    if (res.headersSent) { res.destroy(); return; }
    res.status(status).json({ error: incident ? '服务器内部错误' : publicErrorMessage(err), ...(incident && { incident }) });
  });

  return app;
}

export function startServer(options: StartServerOptions = {}): Promise<StartedServer> {
  if (options.dataDir) {
    process.env.AGENT_WORKFLOW_DATA_DIR = options.dataDir;
  }
  const host = options.host || '127.0.0.1';
  const requestedPort = options.port ?? Number(process.env.PORT || 4310);
  if(requestedPort===MANAGED_GATEWAY_PORT)return Promise.reject(Error('该端口仅供云端助理独立网关使用，请更换主服务端口'));
  const app = createApp({ distDir: options.distDir, portHint: requestedPort, host });

  return new Promise((resolve, reject) => {
    startAssistantLoop((onlyIds) => engine.listRuns(onlyIds));
    // Express 5 also calls this callback when listening fails (port in use): reject so the caller can
    // fall back to another port, instead of crashing on a missing address
    const server = app.listen(requestedPort, host, (err?: Error) => {
      const addr = server.address() as AddressInfo | null;
      if (err || !addr) {
        reject(err || new Error(`无法监听端口 ${requestedPort}`));
        return;
      }
      const actualPort = addr.port;
      setBrowserEndpoint(`http://${host}:${actualPort}`);
      setDesktopEndpoint(`http://${host}:${actualPort}`);
      workbenchScheduler.start(async (sched, targetRoomId) => {
        const onlineAgents = agentHub.listAgents().filter((a) => a.online).map((a) => a.id);
        const fallbackTargets =
          sched.targetIds && sched.targetIds.length > 0
            ? sched.targetIds
            : onlineAgents.length > 0
              ? [onlineAgents[0]]
              : [loadProviders()[0]?.id || 'claude'];
        engine.postSystemNotice(
          targetRoomId,
          `⏰ 定时任务 **「${sched.name}」** 已触发执行`,
        );
        await engine.sendChatMessage(targetRoomId, {
          content: `[定时任务 · ${sched.name}] ${sched.prompt}`,
          targetProviderIds: fallbackTargets,
          mode: sched.mode,
        });
      });
      console.log(`[agent-workflow] 本地编排服务已启动：http://${host}:${actualPort}`);
      console.log(`[agent-workflow] 仅绑定本机 127.0.0.1，所有数据与订阅 CLI 调用均在本地运行。`);
      resolve({
        port: actualPort,
        host,
        server,
        close: () =>
          new Promise<void>((res) => {
            app.locals.closeCloud?.();
            workbenchScheduler.stop();
            server.close(() => res());
          }),
      });
    });

    server.on('error', (err) => {
      reject(err);
    });
  });
}

// Direct CLI execution guard (works in both CJS/ESM and tsx)
const isMainModule =
  typeof require !== 'undefined'
    ? require.main === module
    : process.argv[1] &&
      path.resolve(process.argv[1]) === path.resolve(__filename || '');

if (isMainModule) {
  void startServer().catch((err) => {
    console.error('[agent-workflow] 启动失败：', err);
    process.exit(1);
  });
}
