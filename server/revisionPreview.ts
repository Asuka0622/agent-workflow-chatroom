import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { sameDelivery, type DeliveryRevision, type RevisionPreview } from '../shared/deliveryEvidence.js';
import type { NodeWorktree, WorkflowRun } from '../shared/types.js';
import { assertCurrentDelivery } from './collab.js';
import { HttpError } from './httpErrors.js';
import { createNodeWorktree, discardNodeWorktree } from './worktrees.js';

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.gif': 'image/gif',
};
const TTL_MS = 10 * 60 * 1000;
const png = Buffer.from('89504e470d0a1a0a', 'hex');
function segments(relative: string): string[] {
  const parts = relative.split('/');
  if (relative.length > 500 || parts.some((part) => !part || part.startsWith('.') || /[\\\\:%\x00-\x1f]/.test(part))) {
    throw new HttpError('请输入不含隐藏目录或上级跳转的相对路径');
  }
  return parts;
}
function within(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
async function localFile(root: string, relative: string) {
  const candidate = path.join(root, ...segments(relative));
  const resolved = await fs.realpath(candidate);
  // Never follow a committed symlink, even one whose target is inside the worktree.
  if (resolved !== candidate || !within(root, resolved)) throw new HttpError('预览不能访问符号链接或工作区外文件');
  const st = await fs.stat(resolved);
  if (!st.isFile() || st.size > 25 * 1024 * 1024) throw new HttpError('预览只支持不超过 25 MB 的普通文件');
  return resolved;
}
interface Session {
  runId: string;
  state: RevisionPreview;
  server?: Server;
  worktree?: NodeWorktree;
  timeout?: ReturnType<typeof setTimeout>;
}
async function cleanup(session: Session) {
  clearTimeout(session.timeout);
  if (session.server?.listening) {
    const server = session.server;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
  session.server = undefined;
  if (session.worktree) {
    await discardNodeWorktree(session.worktree);
    try {
      await fs.lstat(session.worktree.path);
      throw new Error('预览工作区未移除');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    session.worktree = undefined;
  }
}
export class RevisionPreviewManager {
  private active?: Session;

  async start(run: WorkflowRun, revision: DeliveryRevision, entry: string): Promise<RevisionPreview> {
    if (!run.workflow || run.status !== 'completed' || run.executionMode !== 'real') throw new HttpError('先完成真实工作流');
    if (!entry.toLowerCase().endsWith('.html')) throw new HttpError('请选择已提交的 HTML 入口（如 dist/index.html）');
    const parts = segments(entry);
    if (this.active?.state.status === 'starting' || this.active?.state.status === 'ready') {
      throw new HttpError('请先停止当前预览', 409);
    }
    if (this.active?.worktree) throw new HttpError('上个预览尚未完成清理，请先停止重试', 409);
    const session: Session = { runId: run.id, state: { entry, revision, status: 'starting', log: '正在检出指定 Git 版本' } };
    this.active = session;
    try {
      await assertCurrentDelivery(run, revision);
      if (session.state.status !== 'starting') return session.state;
      session.worktree = await createNodeWorktree(run.repoPath, run.id, 'preview-' + randomBytes(8).toString('hex'), { base: revision.commit });
      if (session.state.status !== 'starting') { await cleanup(session); return session.state; }
      const worktreeRoot = session.worktree.path;
      await localFile(worktreeRoot, entry);
      const root = path.join(worktreeRoot, ...parts.slice(0, -1));
      const index = parts.at(-1)!;
      const token = randomBytes(18).toString('hex');
      let port = 0;
      const server = createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        // Isolate preview JavaScript from the RINNE origin. No same-origin access, forms,
        // popups, frames, or outbound fetch; do not run any package scripts on the host.
        res.setHeader('Content-Security-Policy', "sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        if (!['GET', 'HEAD'].includes(req.method || '') || req.headers.host !== '127.0.0.1:' + port) {
          res.writeHead(403).end(); return;
        }
        try {
          const raw = (req.url || '').split('?')[0];
          const prefix = '/' + token + '/';
          if (!raw.startsWith(prefix)) { res.writeHead(404).end(); return; }
          const relative = decodeURIComponent(raw.slice(prefix.length)) || index;
          const contentType = mime[path.extname(relative).toLowerCase()];
          if (!contentType) { res.writeHead(404).end(); return; }
          const file = await localFile(root, relative);
          // Modules in a sandboxed page have an opaque origin. Only this capability-URL
          // asset server permits it; no RINNE API or non-preview directory gets this header.
          res.setHeader('Access-Control-Allow-Origin', 'null');
          res.setHeader('Content-Type', contentType);
          res.end(req.method === 'HEAD' ? undefined : await fs.readFile(file));
        } catch { res.writeHead(404).end(); }
      });
      session.server = server;
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => { port = (server.address() as AddressInfo).port; resolve(); });
      });
      if (session.state.status !== 'starting') { await cleanup(session); return session.state; }
      const url = 'http://127.0.0.1:' + port + '/' + token + '/';
      const response = await fetch(url, { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(2000) });
      if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/html')) throw new HttpError('本机预览未就绪');
      await assertCurrentDelivery(run, revision);
      if (session.state.status !== 'starting') { await cleanup(session); return session.state; }
      session.state = { ...session.state, url, status: 'ready', log: '已检查该版本的 HTML 可以从本机打开；未执行浏览器烟雾测试', readyAt: new Date().toISOString() };
      session.timeout = setTimeout(() => { void this.stop(run.id).catch(() => {}); }, TTL_MS);
      session.timeout.unref();
      return session.state;
    } catch {
      try {
        await cleanup(session);
        session.state = { entry, revision, status: 'failed', log: '预览未就绪。确认版本仍有效，且 HTML 与资源已经提交（不支持符号链接）' };
      } catch {
        session.state = { entry, revision, status: 'failed', log: '预览未就绪，清理失败；请点击停止后重试' };
      }
      return session.state;
    }
  }
  async status(run: WorkflowRun): Promise<RevisionPreview | null> {
    const session = this.active;
    if (!session || session.runId !== run.id) return null;
    if (session.state.status === 'ready') {
      try { await assertCurrentDelivery(run, session.state.revision); }
      catch { await this.stop(run.id); }
    }
    return session.state;
  }
  async stop(runId?: string): Promise<RevisionPreview | null> {
    const session = this.active;
    if (!session || (runId && session.runId !== runId)) return null;
    const { revision, entry, screenshot } = session.state;
    session.state = { revision, entry, screenshot, status: 'stopped', log: '预览已停止' };
    try { await cleanup(session); }
    catch {
      session.state = { revision, entry, screenshot, status: 'failed', log: '预览已关闭，但工作区清理失败，请重试' };
    }
    return session.state;
  }
  async attach(run: WorkflowRun, revision: DeliveryRevision, data: string): Promise<RevisionPreview> {
    const session = this.active;
    if (!session || session.runId !== run.id || session.state.status !== 'ready' || !sameDelivery(revision, session.state.revision)) {
      throw new HttpError('只能为当前已就绪的预览附加截图');
    }
    await assertCurrentDelivery(run, revision);
    if (this.active !== session || session.state.status !== 'ready') throw new HttpError('预览已停止');
    if (data.length > 2_800_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new HttpError('请选择不超过 2 MB 的 PNG');
    const bytes = Buffer.from(data.slice(22), 'base64');
    if (bytes.length < 33 || bytes.length > 2 * 1024 * 1024 || !bytes.subarray(0, 8).equals(png) || bytes.subarray(12, 16).toString('ascii') !== 'IHDR') {
      throw new HttpError('PNG 文件无效');
    }
    if (bytes.readUInt32BE(16) > 8192 || bytes.readUInt32BE(20) > 8192) throw new HttpError('截图尺寸过大');
    session.state = { ...session.state, screenshot: { source: 'manual', data, capturedAt: new Date().toISOString() } };
    return session.state;
  }
}
