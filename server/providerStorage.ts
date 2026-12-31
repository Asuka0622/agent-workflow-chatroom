import { createHash, randomUUID } from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type { ProviderConfig } from '../shared/types.js';
import { HttpError } from './httpErrors.js';

const FORMAT = 'rinne-providers-safe-storage';
const CORRUPT = '模型配置损坏或格式不受支持，原文件未修改。请检查配置或恢复备份。';
const LOCKED = '模型配置已由 Windows 桌面版加密，请使用加密时的 Windows 用户账户打开桌面版。';

export class ProviderStorageError extends HttpError {
  constructor(message: string) {
    super(message, 503);
    this.name = 'ProviderStorageError';
  }
}

export interface ProviderEncryption {
  encrypt(plaintext: string): Promise<Buffer>;
  decrypt(ciphertext: Buffer): Promise<{ plaintext: string; rotate?: boolean }>;
}

export type ProviderUpdate<T> = (current: ProviderConfig[]) => { providers: ProviderConfig[]; value: T };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // JSON parse errors can quote pieces of the document (and secrets).
    throw new ProviderStorageError(CORRUPT);
  }
}

function asProviders(value: unknown): ProviderConfig[] {
  // Check fields read during normalization without discarding forward-compatible fields.
  const optionalStrings = ['apiKey', 'model', 'modelFlag', 'relayName', 'shortName',
    'catalogLabel', 'displayNameOverride', 'installCmd'];
  if (!Array.isArray(value) || !value.length || value.some(p =>
    !p || typeof p !== 'object' || Array.isArray(p) || typeof p.id !== 'string' || !p.id.trim() ||
    ((!p.connectionType || p.connectionType === 'cli') && typeof p.command !== 'string') ||
    optionalStrings.some(key => p[key] != null && typeof p[key] !== 'string') ||
    (p.args != null && (!Array.isArray(p.args) || p.args.some((arg: unknown) => typeof arg !== 'string')))
  )) {
    throw new ProviderStorageError(CORRUPT);
  }
  return value as ProviderConfig[];
}

function isProtected(value: unknown): value is { format: string; version?: unknown; ciphertext?: unknown } {
  return typeof value === 'object' && value !== null && 'format' in value && value.format === FORMAT;
}

function readRaw(file: string): string | null {
  try {
    const stat = fs.lstatSync(file);
    // Replacing a link could leave the original plaintext copy in place.
    if (!stat.isFile() || stat.nlink !== 1) {
      throw new ProviderStorageError('模型配置不是独立的普通文件，原文件未修改。');
    }
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err instanceof ProviderStorageError) throw err;
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new ProviderStorageError('无法读取模型配置，原文件未修改。');
  }
}

const host = createHash('sha256').update(os.hostname()).digest('hex').slice(0, 16);
const claimPattern = /^\.providers-writer-([a-f0-9]{16})-([1-9]\d*)-([a-f0-9-]{36})$/;
const busy = () => new ProviderStorageError('模型配置正被其他程序保存，请稍后重试。若持续出现，请检查配置写锁。');

function checkOtherWriters(dir: string, mine: string): void {
  for (const entry of fs.readdirSync(dir)) {
    if (entry === mine) continue;
    const match = claimPattern.exec(entry);
    if (!match) continue;
    // Never steal a live, unknown, remote or paused writer's claim. A claim has
    // a unique name per attempt; sweeping a dead owner cannot unlink a new owner.
    if (match[1] !== host) throw busy();
    try {
      process.kill(Number(match[2]), 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
        // The abandoned temporary file may contain standalone plaintext. Remove
        // that file first; keep its claim on cleanup errors so a retry can sweep it.
        for (const name of [`.providers-${match[3]}.tmp`, entry]) {
          try { fs.unlinkSync(path.join(dir, name)); }
          catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
        }
        continue;
      }
    }
    throw busy();
  }
}

function replaceFile(file: string, text: string, expected: string | null): void {
  const dir = path.dirname(file);
  const nonce = randomUUID();
  const temp = path.join(dir, '.providers-' + nonce + '.tmp');
  // Publish intent before looking for competitors. Two overlapping writers
  // cannot both see an empty set of other writers. CAS still rejects stale data.
  const claim = `.providers-writer-${host}-${process.pid}-${nonce}`;
  const lock = path.join(dir, claim);
  let locked = false;
  let created = false;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const handle = fs.openSync(lock, 'wx', 0o600);
    locked = true;
    fs.closeSync(handle);
    checkOtherWriters(dir, claim);
    if (readRaw(file) !== expected) throw new ProviderStorageError('模型配置已被其他程序修改，请重启后再保存。');
    const fd = fs.openSync(temp, 'wx', 0o600);
    created = true;
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (readRaw(file) !== expected) throw new ProviderStorageError('模型配置已被其他程序修改，请重启后再保存。');
    fs.renameSync(temp, file);
    created = false;
  } catch (err) {
    if (err instanceof ProviderStorageError) throw err;
    throw new ProviderStorageError('无法保存模型配置，原文件未修改。');
  } finally {
    if (created) {
      try { fs.unlinkSync(temp); } catch { /* Do not hide the original error. */ }
    }
    if (locked) {
      try { fs.unlinkSync(lock); } catch { /* Fail closed on future writes if cleanup failed. */ }
    }
  }
}

export function readPlainProviders(file: string): { providers: ProviderConfig[] | null; raw: string | null } {
  const raw = readRaw(file);
  if (raw === null) return { providers: null, raw };
  const value = parseJson(raw);
  if (isProtected(value)) throw new ProviderStorageError(LOCKED);
  return { providers: asProviders(value), raw };
}

export function writePlainProviders(file: string, providers: ProviderConfig[], expected: string | null): void {
  if (expected !== null && isProtected(parseJson(expected))) throw new ProviderStorageError(LOCKED);
  replaceFile(file, JSON.stringify(asProviders(providers), null, 2), expected);
}

async function encode(providers: ProviderConfig[], cipher: ProviderEncryption): Promise<string> {
  const json = JSON.stringify(asProviders(providers));
  try {
    const ciphertext = await cipher.encrypt(json);
    if (!ciphertext.length) throw new Error();
    return JSON.stringify({ format: FORMAT, version: 1, ciphertext: ciphertext.toString('base64') });
  } catch {
    throw new ProviderStorageError('Windows 安全存储加密失败，原模型配置未修改。');
  }
}

async function decode(
  document: { version?: unknown; ciphertext?: unknown },
  cipher: ProviderEncryption,
): Promise<{ providers: ProviderConfig[]; rotate?: boolean }> {
  const { version, ciphertext } = document;
  if (version !== 1 || typeof ciphertext !== 'string' || !ciphertext) {
    throw new ProviderStorageError(CORRUPT);
  }
  const bytes = Buffer.from(ciphertext, 'base64');
  if (bytes.toString('base64') !== ciphertext) throw new ProviderStorageError(CORRUPT);
  let decoded;
  try {
    decoded = await cipher.decrypt(bytes);
  } catch {
    throw new ProviderStorageError(LOCKED);
  }
  return { providers: asProviders(parseJson(decoded.plaintext)), rotate: decoded.rotate };
}

/** Check the seal before an atomic replace so a failing codec cannot overwrite a usable file. */
async function verifiedSeal(providers: ProviderConfig[], cipher: ProviderEncryption): Promise<string> {
  const sealed = await encode(providers, cipher);
  try {
    const verified = await decode(JSON.parse(sealed), cipher);
    if (JSON.stringify(verified.providers) !== JSON.stringify(providers)) throw new Error();
  } catch {
    throw new ProviderStorageError('Windows 安全存储验证失败，原模型配置未修改。');
  }
  return sealed;
}

/** Owned by the Windows Electron main process; only committed settings are visible to synchronous readers. */
export class ProtectedProviderStorage {
  private queue = Promise.resolve();

  private constructor(
    readonly file: string,
    private readonly cipher: ProviderEncryption,
    private providers: ProviderConfig[],
    private raw: string,
  ) {}

  static async open(file: string, defaults: ProviderConfig[], cipher: ProviderEncryption): Promise<ProtectedProviderStorage> {
    const raw = readRaw(file);
    const value = raw === null ? defaults : parseJson(raw);
    if (raw !== null && isProtected(value)) {
      const { providers, rotate } = await decode(value, cipher);
      if (!rotate) return new ProtectedProviderStorage(file, cipher, providers, raw);
      const next = await verifiedSeal(providers, cipher);
      replaceFile(file, next, raw);
      return new ProtectedProviderStorage(file, cipher, providers, next);
    }

    // Encrypt and verify readability before replacing the old, unencrypted document.
    const providers = structuredClone(asProviders(value));
    const next = await verifiedSeal(providers, cipher);
    replaceFile(file, next, raw);
    return new ProtectedProviderStorage(file, cipher, providers, next);
  }

  read(): ProviderConfig[] {
    return structuredClone(this.providers);
  }

  update<T>(update: ProviderUpdate<T>): Promise<{ providers: ProviderConfig[]; value: T }> {
    const result = this.queue.then(async () => {
      const { providers, value } = update(this.read());
      const snapshot = structuredClone(asProviders(providers));
      const raw = await verifiedSeal(snapshot, this.cipher);
      replaceFile(this.file, raw, this.raw);
      this.raw = raw;
      this.providers = snapshot;
      return { providers: this.read(), value };
    });
    this.queue = result.then(() => {}, () => {});
    return result;
  }
}
