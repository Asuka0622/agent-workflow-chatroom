import {checkReply,probePrompt} from './connectionProbe.js';
import {binaryParts} from './portableFiles.js';
import { openDoubaoEdge, focusWebWindow } from './doubaoEdge.js';
import { randomBytes } from 'node:crypto';
import type { Express } from 'express';
import type { AgentHub } from './agentHub.js';
import fs from 'node:fs';
import { dataDirPath } from './store.js';
import path from 'node:path';

const phaseLabels = {
  uploading:'正在上传附件到豆包',
  uploadFailed:'未确认豆包附件上传，已停止发送，请检查网页或更新扩展',
  mismatch: '无法确认网页选项，已暂停发送，请取消本轮并检查网页设置',
  resumed: '正在原对话中继续',
  usingHome: '正在使用专用聊天页',
  opening: '正在打开豆包',
  login: '请在豆包标签页登录',
  checking: '正在检查网页输入框',
  verify: '请在豆包标签页完成人机验证',
  generating: '豆包正在回复',
  posting: '等待豆包确认发送',
  noReceipt: '豆包已连接，尚未看到本条消息，不会自动重发',
  receiptTimeout: '豆包未显示本条消息，已结束等待。发送结果未知，未自动重发。',
  collecting: '豆包已有回复，等待完整内容',
  uncertain: '本条消息结果未确认，未自动重发',
  sendPending: '豆包发送按钮未就绪，请检查任务页，确认草稿后可手动发送',
  draftChanged: '豆包输入框与任务不一致，已暂停自动发送，请检查草稿',
  blocked: '页面不可用或有草稿，请检查豆包标签页',
};
const secret = () => randomBytes(24).toString('hex');

// The short-lived pairing code is exchanged once. The room credential never enters the page.
export function mountDoubao(app: Express, hub: AgentHub, roomExists: (id: string) => boolean, dist: string, site: 'deepseek' | 'doubao' = 'doubao') {
  const deep = site === 'deepseek';
  const name = deep ? 'DeepSeek' : '豆包';
  const phases = Object.fromEntries(Object.entries(phaseLabels).map(([key,value])=>[key,value.replaceAll('豆包',name)]));
  let invite: { room: string; code: string; until: number } | undefined;
  let link: { room: string; id: string; key: string; last: number; ready: boolean; unavailable?: 'closed'|'stale'; observed?:string; observedAt?:number; models?: string[]; model?: string; task?: string; files?:import('../shared/types.js').ChatAttachment[]; phase?: string } | undefined;
  let wake: { id: string; done: (ok: boolean) => void; result: Promise<boolean> } | undefined;
  function disconnect() {
    wake?.done(false);
    if (link && hub.getAgent(link.id)?.online) hub.leave(link.id);
    link = undefined;
  }
  function suspend(reason: 'closed'|'stale') {
    if (!link || link.unavailable===reason) return;
    link.ready=false;
    link.task=undefined;
    link.unavailable=reason;
    link.phase=reason==='closed' ? '网页已关闭' : '网页连接中断';
    if (hub.getAgent(link.id)?.online)
      hub.leave(link.id, name+link.phase+'，本轮已停止。请右键成员打开网页版后重新发送。');
  }
  function markReady() {
    if (!link) return;
    const {id,room}=link;
    if (!link.ready) hub.join({ id, roomId: room, name, model: name, thinkingOptions: deep ? ['default','off','on'] : ['default'], relay: '网页版', trigger: { type: 'manual' } });
    link.ready=true;
    link.unavailable=undefined;
    if (!link.task) link.phase='';
  }
  function expire() {
    if (link && (Date.now() - link.last > 90000 || (link.ready && !hub.getAgent(link.id)?.online))) disconnect();
    else if (link?.ready && Date.now()-link.last >= 8000) suspend('stale');
  }
  function extensionFolder() {
    const source = [path.join(dist,'doubao-extension'), path.resolve('public','doubao-extension')]
      .find(dir => ['manifest.json','verification.js'].every(file=>fs.existsSync(path.join(dir,file))));
    if (!source) return '';
    if (!deep && !source.includes('app.asar')) return source;
    const folder = path.join(dataDirPath(), site + '-extension');
    fs.mkdirSync(folder, { recursive: true });
    for (const file of ['manifest.json','verification.js','worker.js','content.js','popup.html','popup.js']) {
      const input = deep && file === 'content.js' ? 'deepseek.js' : file;
      let text = fs.readFileSync(path.join(source,input),'utf8');
      if (deep) {
        if (file === 'manifest.json') {
          const manifest = JSON.parse(text);
          manifest.content_scripts[0].matches = ['https://chat.deepseek.com/*'];
          manifest.host_permissions = ['http://127.0.0.1/*','https://chat.deepseek.com/*'];
          manifest.name = 'Rinne Relay · DeepSeek';
          text = JSON.stringify(manifest);
        }
        if (file === 'worker.js') text = 'const deepSeekSite = true;\n' + text;
        text = text.replaceAll('豆包','DeepSeek').replaceAll('https://www.doubao.com/chat/','https://chat.deepseek.com/');
      }
      fs.writeFileSync(path.join(folder,file),text);
    }
    return folder;
  }
  let folder = '';
  const timer = setInterval(expire, 1000);
  timer.unref();
  app.post('/api/' + site + '/control', async (req, res) => {
    const { room, action } = req.body ?? {};
    const origin = req.get('origin');
    if (!req.is('application/json') || req.get('X-Relay-UI') !== '1' ||
      (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.sendStatus(403); return;
    }
    expire();
    if (action==='wake' && link && link.room===room && Date.now()-link.last>=8000) disconnect();
    const current = !!link && link.room === room;
    if (action === 'wake' && link) {
      if (!current) { res.status(409).json({error:'已连接其他房间'}); return; }
      if (!wake) {
        const id = secret();
        let finish!: (ok: boolean) => void;
        const result = new Promise<boolean>(resolve => { finish = resolve; });
        const timer = setTimeout(() => wake?.id === id && wake.done(false), 5200);
        wake = {id,result,done(ok) { clearTimeout(timer); wake = undefined; finish(ok); }};
      }
      const focused = await wake.result;
      if (!focused && link && !await focusWebWindow(site)) {
        if (link.room!==room) { res.sendStatus(409); return; }
        disconnect();
        invite={room,code:secret(),until:Date.now()+300000};
        await openDoubaoEdge(folder ||= extensionFolder(),req.socket.localPort+'-'+invite.code,site);
      }
      res.json({focused}); return;
    }
    if (action === 'status') {
      const stale = current && link?.unavailable==='stale';
      res.json({ stale, closed:current && link?.unavailable==='closed', observed: current && !stale && link?.observedAt && Date.now()-link.observedAt<15000 ? link.observed : undefined, models: current ? link?.models : [], model: current ? link?.model : undefined, connected: current, other: !!link && !current, ready: current && !stale && link?.ready && link.phase!==phases.verify, phase: current ? link?.phase : '',
        folder: folder ||= extensionFolder() });
      return;
    }
    if(action==='members'){
      if(!current||!link?.ready||link.unavailable){res.status(409).json({error:'请先连接网页'});return;}
      try{
        const profiles=hub.addProfiles(link.id,deep?'thinking':'web',req.body.models,deep?['off','on']:link.models||[]);
        res.json({profiles});
      }catch(e){res.status(400).json({error:(e as Error).message});}
      return;
    }
    if(action==='test'){
      if(!link || !current || !link.ready || link.unavailable || link.phase===phases.verify){
        res.status(409).json({error:current && link?.phase || '请先打开并登录网页版'});return;
      }
      const agent=hub.getAgent(link.id);
      if(!agent?.online || agent.busy || agent.activeTaskId){res.status(409).json({error:'成员离线或忙碌'});return;}
      const start=Date.now();
      try {
        const answer=await hub.dispatchTask(link.id,{kind:'chat',roomId:room,repoPath:'',prompt:probePrompt},
          {timeoutSec:120});
        res.json(checkReply(answer,start));
      } catch(err){res.status(409).json({error:err instanceof Error?err.message:'测试未完成'});}
      return;
    }
    if (action === 'model' && current && link) {
      const model = req.body.model;
      if (model !== '' && !link.models?.includes(model)) { res.sendStatus(400); return; }
      link.model = model;
      res.json({ok:true}); return;
    }
    if (action === 'disconnect') {
      if (current) disconnect();
      if (invite?.room === room) invite = undefined;
      res.json({ ok: true }); return;
    }
    if ((action !== 'invite' && action !== 'open' && action !== 'wake') || typeof room !== 'string' || !room || !roomExists(room)) {
      res.status(400).json({ error: '请先选择聊天室' }); return;
    }
    if (link) { res.status(409).json({ error: '请先在原房间断开豆包' }); return; }
    invite = { room, code: secret(), until: Date.now() + 300000 };
    const code = req.socket.localPort + '-' + invite.code;
    if (action === 'open' || action === 'wake') {
      try {
        await openDoubaoEdge(folder ||= extensionFolder(), code, site);
        res.json({ launched: true });
      } catch {
        invite = undefined;
        res.status(503).json({ error: '无法启动 Edge，请检查安装或手动连接' });
      }
      return;
    }
    res.json({ code, until: invite.until });
  });
  app.post('/api/' + site + '/extension', (req, res) => {
    const { action, taskId, content, phase } = req.body ?? {};
    const auth = req.get('authorization');
    res.setHeader('Cache-Control', 'no-store');
    expire();
    if (action === 'pair' && invite && invite.until > Date.now() && auth === 'Bearer ' + invite.code && roomExists(invite.room)) {
      const room = invite.room;
      invite = undefined;
      const id = site + '-web-' + Buffer.from(room).toString('base64url');
      link = { room, id, key: secret(), last: Date.now(), ready: false };
      res.json({ key: link.key }); return;
    }
    if (!link || auth !== 'Bearer ' + link.key) { res.sendStatus(401); return; }
    link.last = Date.now();
    const { id, room } = link;
    if (action === 'disconnect') { disconnect(); res.json({ ok: true }); return; }
    if (!roomExists(room)) { disconnect(); res.sendStatus(410); return; }
    if (action==='closed' || (action==='poll' && req.body.pageClosed===true)) {
      if (taskId && link.task && taskId!==link.task) { res.sendStatus(409); return; }
      suspend('closed');
      if (action==='closed') { res.json({ok:true}); return; }
    }
    if (action==='poll' && link.unavailable==='stale' && req.body.pageAlive===true) markReady();
    if (action === 'poll' && wake) { res.json({focus:wake.id}); return; }
    if (action === 'focused' && wake && req.body.id === wake.id) {
      wake.done(true); res.json({ok:true}); return;
    }
    if (action === 'models' && !deep && Array.isArray(req.body.models)) {
      if(typeof req.body.current==='string' && req.body.current.trim() && req.body.current.length<=32){
        link.observed=req.body.current.trim();link.observedAt=Date.now();
      }
      if(req.body.models.length) link.models = req.body.models.filter((v: unknown) => typeof v === 'string' && v.length <= 32 && v.trim()).slice(0,12);
      res.json({ok:true}); return;
    }
    if (action === 'availability') {
      if (phase === 'ready') {

        markReady();
      } else if (phase==='verify' && !link.task) {
        link.phase=phases.verify;
      } else if (phase === 'login' && !link.task) {
        if (link.ready && !hub.getAgent(id)?.busy) {
          link.ready = false;
          hub.leave(id);
        }
        link.phase = phases.login;
      }
      res.json({ ok: true }); return;
    }
    if (!link.ready) { if(action!=='poll'){res.sendStatus(409);return;} res.json({ waiting: true }); return; }
    const agent = hub.getAgent(id);
    if (!agent || agent.roomId !== room) { disconnect(); res.sendStatus(410); return; }
    if (link.task !== agent.activeTaskId) { link.task = undefined; link.phase = ''; }
    if (action === 'poll') {
      if (!link.task && agent.activeTaskId) {
        const task = hub.pullPendingTask(id);
        if (task && task.kind === 'chat' && task.roomId === room) {
          link.files=task.webFiles;
          if(link.files?.length && req.body.filesV1!==true){
            hub.failWebTask(id,task.taskId,'请重载新版网页扩展后再传附件，本条未发送');
            link.files=undefined;res.json({});return;
          }
          link.task = task.taskId;
          link.phase = phases.opening;
          const model=task.relayProfile?.mode==='web'?task.relayProfile.model:link.model;
          res.json({ taskId: task.taskId, prompt: task.prompt, ...(link.files?.length?{fileCount:link.files.length}:{}), ...(deep ? {thinking: task.thinkingLevel || 'default'} : {}), ...(model ? {model} : {}) }); return;
        }
      }
      res.json({ taskId: link.task }); return;
    }
    if (!link.task || taskId !== link.task) { res.sendStatus(409); return; }
    if(action==='files' && link.files?.length){
      try{res.json({files:binaryParts(room,link.files)});}
      catch{res.sendStatus(409)}
      return;
    }
    if (action==='sendFailed') {
      if (!hub.failWebTask(id,taskId,name+'提示消息未能发送，请检查网页后重试。未自动重发。')) { res.sendStatus(409); return; }
      link.task=undefined;
      link.phase='';
      res.json({ok:true}); return;
    }
    if (action === 'check') { res.json({ ok: true }); return; }
    if (action === 'phase' && typeof phase === 'string' && Object.hasOwn(phases, phase)) {
      const message = phases[phase as keyof typeof phases];
      if (phase === 'receiptTimeout'||phase==='uploadFailed') {
        if (!hub.failWebTask(id,taskId,message)) { res.sendStatus(409); return; }
        link.task = undefined;
        link.phase = '';
        res.json({ok:true}); return;
      }
      if (message !== link.phase) hub.reportProgress(id, { taskId, message });
      link.phase = message;
      res.json({ ok: true }); return;
    }
    if (action === 'reply' && typeof content === 'string' && content.trim() && content.length <= 200000 &&
      hub.submitReply(id, { taskId, content })) {
      link.task = undefined;
      link.phase = '';
      res.json({ ok: true }); return;
    }
    res.sendStatus(400);
  });
  return () => { clearInterval(timer); disconnect(); };
}
