import fs from 'node:fs';
import { createHash } from 'node:crypto';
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

/** Portable ownership slot. Its directory contains a space, which a sanitized member ID can never produce. */
const CLAIMS = '.rinne bridge owners';

export class BridgeOwnershipError extends HttpError {
  constructor() {
    super('成员桥接目录重名或归属无法确认；请先备份并核对本地成员配置及桥接目录，勿共用目录', 409);
  }
}

function ownerStamp(id: string): string {
  // Preserve exact JS code units even for non-normalized IDs.
  return createHash('sha256').update(id, 'utf16le').digest('hex');
}

// Read no more than an expected fixed stamp/header (old READMEs may contain user edits below it).
function beginsWith(file: string, bytes: Buffer): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes.length);
    return fs.readSync(fd, buffer, 0, bytes.length, 0) === bytes.length && buffer.equals(bytes);
  } finally { fs.closeSync(fd); }
}

function assertStamp(slot: string, id: string): void {
  const stamp = Buffer.from(ownerStamp(id));
  if (existingKind(slot, false)?.size !== stamp.length || !beginsWith(slot, stamp)) {
    throw new BridgeOwnershipError();
  }
}

function assertOwnership(root: string, target: string, name: string, id: string, claim: boolean): void {
  try {
    const registry = path.join(root, CLAIMS);
    const slot = path.join(registry, name.toLowerCase());
    if (existingKind(registry, true) && existingKind(slot, false)) {
      assertStamp(slot, id);
      return;
    }
    // Legacy paths carry no separate owner stamp. A matching generated README is affirmative
    // evidence; a directory name (even one matching an ASCII ID exactly) or watch.py alone isn't.
    if (fs.existsSync(root) && fs.readdirSync(root).some(entry =>
        entry.toLowerCase() === name.toLowerCase() && entry !== name)) throw new BridgeOwnershipError();
    if (fs.existsSync(target)) {
      const file = path.join(target, 'README.txt');
      const header = `Multi-Agent Chatroom File Bridge (${id})`;
      if (!existingKind(file, false) || !['\r\n', '\n'].some(end => beginsWith(file, Buffer.from(header + end)))) {
        throw new BridgeOwnershipError();
      }
    }
    if (!claim) return;
    fs.mkdirSync(registry, { recursive:true });
    existingKind(registry, true);
    try {
      fs.writeFileSync(slot, ownerStamp(id), { flag:'wx', mode:0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // A concurrent process won the slot; never overwrite its stamp.
      assertStamp(slot, id);
    }
  } catch {
    // Owner checks are fail-closed; filesystem exceptions can contain user paths.
    throw new BridgeOwnershipError();
  }
}

/**
 * Resolve one direct child of the configured bridge root. Existing member folders
 * may not alias another directory (even one within the root), and the fixed
 * transport directories/control files must not themselves be symbolic links.
 * This is a preflight on a local, user-owned filesystem, not a race-proof
 * sandbox against a separate program concurrently replacing its directories.
 */
function memberBridge(rootPath: string, agentId: string, claim: boolean): string {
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
  assertOwnership(root, target, name, agentId, claim);
  return target;
}

export function resolveMemberBridge(rootPath: string, agentId: string): string {
  return memberBridge(rootPath, agentId, false);
}

/** Claim before creating, reading or cleaning a member's transport files. Claims survive member removal. */
export function claimMemberBridge(rootPath: string, agentId: string): string {
  return memberBridge(rootPath, agentId, true);
}
