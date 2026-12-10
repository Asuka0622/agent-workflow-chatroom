import path from 'node:path';
import { agentHub } from './agentHub.js';
import { listRuns } from './store.js';

export class ForbiddenPathError extends Error {
  readonly status = 403;
}

/**
 * The folders this app is allowed to touch: its own folder, its data folder, the agent bridge folder
 * and every folder the user already opened as a room. Opening a room in a folder authorizes it; other
 * folders can be allowed with RINNE_ALLOWED_ROOTS=a;b.
 */
export function authorizedRoots(): string[] {
  const roots = new Set<string>();
  const add = (p?: string | null) => {
    if (p && p.trim()) roots.add(path.resolve(p.trim()));
  };
  add(process.cwd());
  add(process.env.AGENT_WORKFLOW_DATA_DIR || path.resolve(process.cwd(), 'data'));
  add(agentHub.getBridgeRootDir());
  for (const run of listRuns()) add(run.repoPath);
  for (const extra of (process.env.RINNE_ALLOWED_ROOTS || '').split(/[;,]/)) add(extra);
  return [...roots];
}

export function isWithinRoot(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Returns the absolute path, or throws ForbiddenPathError when it is outside every authorized root. */
export function assertAuthorizedPath(target: string, what = '该路径'): string {
  const abs = path.resolve(target);
  if (authorizedRoots().some((root) => isWithinRoot(root, abs))) return abs;
  throw new ForbiddenPathError(`${what}不在已授权的工作区内：请先在对应目录创建会话，或用 RINNE_ALLOWED_ROOTS 放行`);
}
