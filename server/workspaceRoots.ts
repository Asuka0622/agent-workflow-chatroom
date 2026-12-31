import { defaultWorkspaceDir } from './defaultWorkspace.js';
import fs from 'node:fs';
import path from 'node:path';
import { agentHub } from './agentHub.js';
import { listRuns } from './store.js';

export class ForbiddenPathError extends Error {
  readonly status = 403;
}

export class InvalidWorkspaceError extends Error {
  readonly status = 400;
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
  add(defaultWorkspaceDir());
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

/**
 * A room may only be opened in a folder that already exists and is a directory. Opening a room
 * authorizes its folder for the workspace APIs, so a made-up path would silently grant access to
 * whatever shows up there later, and a file path would authorize its parent folder's siblings.
 */
export function assertExistingWorkspaceDir(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new InvalidWorkspaceError('工作区目录不能为空');
  const abs = path.resolve(trimmed);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new InvalidWorkspaceError(`工作区目录不存在：${abs}`);
  }
  if (!stat.isDirectory()) throw new InvalidWorkspaceError(`工作区路径不是目录：${abs}`);
  return abs;
}
