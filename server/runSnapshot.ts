import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { WorkflowRun } from '../shared/types.js';

/** A damaged existing room is not a missing room. This message is safe for the room API. */
export class InvalidRunSnapshot extends Error {
  readonly status = 409;
  constructor(readonly runId: string) {
    super(`运行记录 ${runId} 的快照损坏；原文件已保留，请从备份恢复。`);
  }
}

export function readRunSnapshot(dir: string, id: string): WorkflowRun | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dir, 'run.json'), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  let run: WorkflowRun;
  try {
    run = JSON.parse(raw);
  } catch {
    throw new InvalidRunSnapshot(id);
  }
  // Never route writes by an id taken from a different room's file. workflow, materials
  // and messages can legitimately be absent in older snapshots.
  if (!run || run.id !== id || typeof run.createdAt !== 'string' ||
      !run.nodes || typeof run.nodes !== 'object' || Array.isArray(run.nodes) ||
      !Array.isArray(run.events) || run.events.some(e => !e || typeof e.type !== 'string') ||
      (run.materials != null && !Array.isArray(run.materials)) ||
      (run.messages != null && !Array.isArray(run.messages)) ||
      Object.entries(run.nodes).some(([id, n]) => !n || n.nodeId !== id || typeof n.status !== 'string' ||
        !Array.isArray(n.logs) || (n.activity != null && (typeof n.activity !== 'object' || Array.isArray(n.activity)))) ||
      (Array.isArray(run.messages) && run.messages.some(m => !m || typeof m !== 'object' || Array.isArray(m) ||
        (m.content != null && typeof m.content !== 'string') || (m.liveText != null && typeof m.liveText !== 'string') ||
        (m.logs != null && !Array.isArray(m.logs))))) {
    throw new InvalidRunSnapshot(id);
  }
  return run;
}

/** Same-directory replacement: readers get either the entire previous snapshot or the entire new one.
 * Never unlink the live file, even when Windows refuses replacement because another program holds it.
 */
export function writeRunSnapshot(dir: string, run: WorkflowRun): void {
  const json = JSON.stringify(run, null, 2);
  const temp = path.join(dir, `.run-${randomUUID()}.tmp`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  let renamed = false;
  try {
    try {
      fs.writeFileSync(fd, json, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, path.join(dir, 'run.json'));
    renamed = true;
    // Windows cannot open a directory for fsync via Node. Some virtual filesystems
    // also do not support directory sync; file fsync + atomic replacement still apply.
    if (process.platform !== 'win32') {
      const directory = fs.openSync(dir, 'r');
      try {
        fs.fsyncSync(directory);
      } catch (err) {
        if (!['EINVAL', 'ENOTSUP', 'EOPNOTSUPP'].includes((err as NodeJS.ErrnoException).code || '')) throw err;
      } finally {
        fs.closeSync(directory);
      }
    }
  } finally {
    if (!renamed) {
      try { fs.unlinkSync(temp); } catch { /* Do not hide the write/replace error. */ }
    }
  }
}
