import fs from 'node:fs';
import path from 'node:path';
import { writeAtomicJson } from './atomicJson.js';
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

export function writeRunSnapshot(dir: string, run: WorkflowRun): void {
  writeAtomicJson(path.join(dir, 'run.json'), run);
}
