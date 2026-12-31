import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './httpErrors.js';

/** Keep ordinary (including Chinese model) legacy bridge folder names; do not interpret an ID as a path. */
export function bridgeMemberName(agentId: string): string {
  if (typeof agentId !== 'string' || !agentId.trim() || /[\\/\u0000-\u001f]/.test(agentId)) {
    throw new HttpError('成员 ID 不是有效的桥接目录名称');
  }
  const name = agentId.replace(/[^a-zA-Z0-9._-]+/g, '_');
  // Reject names with ambiguous Windows filesystem semantics on every platform:
  // persisted agent IDs are portable between installations.
  if (!name || name.length > 255 || /\.$/.test(name) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new HttpError('成员 ID 不是有效的桥接目录名称');
  }
  return name;
}

function existingKind(target: string, directory: boolean): fs.Stats | undefined {
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (stat && (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile()))) {
    throw new HttpError('桥接目录含有链接或类型不符的文件，请检查本地目录后重试', 409);
  }
  return stat;
}

/**
 * Resolve one direct child of the configured bridge root. Existing member folders
 * may not alias another directory (even one within the root), and the fixed
 * transport directories/control files must not themselves be symbolic links.
 * This is a preflight on a local, user-owned filesystem, not a race-proof
 * sandbox against a separate program concurrently replacing its directories.
 */
export function resolveMemberBridge(rootPath: string, agentId: string): string {
  const name = bridgeMemberName(agentId);
  const root = path.resolve(rootPath);
  const target = path.join(root, name);
  if (path.relative(root, target) !== name || path.dirname(target) !== root) {
    throw new HttpError('成员桥接目录必须是桥接根目录的直接子目录');
  }
  if (existingKind(target, true)) {
    const canonicalRoot = fs.realpathSync(root);
    const canonicalTarget = fs.realpathSync(target);
    if (path.relative(canonicalRoot, canonicalTarget) !== name) {
      throw new HttpError('成员桥接目录与配置的根目录不匹配', 409);
    }
    for (const subdir of ['tasks', 'replies', 'done']) existingKind(path.join(target, subdir), true);
    for (const file of ['STOP', 'README.txt', 'watch.py']) existingKind(path.join(target, file), false);
  }
  return target;
}
