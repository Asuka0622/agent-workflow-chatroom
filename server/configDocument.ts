import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { writeAtomicJson } from './atomicJson.js';
import { HttpError } from './httpErrors.js';

export type Decoder<T> = (value: unknown) => T;

function invalid(file: string): HttpError {
  // JSON.parse errors can echo secrets from workbench plugins. Only report a fixed basename.
  return new HttpError(`${path.basename(file)} 已损坏或格式不受支持。原文件未被覆盖，请先备份并修复，或恢复有效备份。`, 409);
}

/** Only ENOENT means first use. Invalid JSON, a shape mismatch and I/O errors are not absence. */
export function readDocument<T>(file: string, decode: Decoder<T>): T | undefined {
  let raw: string;
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.nlink !== 1) throw new HttpError(`${path.basename(file)} 不是独立的普通文件，请检查数据目录。`, 409);
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  try { return decode(JSON.parse(raw)); }
  catch { throw invalid(file); }
}

const host = createHash('sha256').update(os.hostname()).digest('hex').slice(0, 16);
const ownerPattern = /^([a-f0-9]{16})-([1-9]\d*)-([a-f0-9-]{36})$/;

/** Unique per-attempt claims prevent deleting a replacement lock. Two overlapping writers may
 * both get a conflict, but neither can publish an unchecked read-modify-write. Do not steal a
 * remote, inaccessible or live owner's claim. Process death before rename keeps the prior JSON.
 */
function withWriter<T>(file: string, action: (nonce: string) => T): T {
  const dir = path.dirname(file);
  const prefix = '.' + path.basename(file) + '.writer-';
  const nonce = randomUUID();
  const mine = prefix + host + '-' + process.pid + '-' + nonce;
  const claim = path.join(dir, mine);
  const fd = fs.openSync(claim, 'wx', 0o600);
  try {
    fs.closeSync(fd);
    for (const name of fs.readdirSync(dir)) {
      if (name === mine || !name.startsWith(prefix)) continue;
      const owner = ownerPattern.exec(name.slice(prefix.length));
      if (owner && owner[1] === host) {
        try { process.kill(Number(owner[2]), 0); }
        catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
            // Only remove a dead writer's private staging file, never promote it.
            for (const abandoned of [`.${path.basename(file, '.json')}-${owner[3]}.tmp`, name]) {
              try { fs.unlinkSync(path.join(dir, abandoned)); }
              catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
            }
            continue;
          }
        }
      }
      throw new HttpError(`${path.basename(file)} 正被其他程序保存，请稍后重试。`, 409);
    }
    return action(nonce);
  } finally {
    fs.unlinkSync(claim);
  }
}

/** A fresh read under the claim also prevents a direct save from covering damaged on-disk bytes. */
export function changeDocument<T>(file: string, decode: Decoder<T>, mutate: (current: T | undefined) => T): T {
  return withWriter(file, nonce => {
    const current = readDocument(file, decode);
    const next = mutate(current);
    // Callers must return a different object when publishing edits.
    if (next !== current) {
      try { decode(next); } catch { throw new HttpError(`待保存的 ${path.basename(file)} 格式不正确。`); }
      writeAtomicJson(file, next, nonce);
    }
    return next;
  });
}

export function loadOrCreate<T>(file: string, decode: Decoder<T>, create: () => T): T {
  return readDocument(file, decode) ?? changeDocument(file, decode, (current) => current ?? create());
}
