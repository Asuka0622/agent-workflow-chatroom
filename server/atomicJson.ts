import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/** Same-directory replacement: readers get either the entire previous snapshot or the entire new one.
 * Never unlink the live file, even when Windows refuses replacement because another program holds it.
 */
export function writeAtomicJson(file: string, value: unknown, nonce: string = randomUUID()): void {
  const json = JSON.stringify(value, null, 2);
  const dir = path.dirname(file);
  const temp = path.join(dir, `.${path.basename(file, '.json')}-${nonce}.tmp`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  let renamed = false;
  try {
    try {
      fs.writeFileSync(fd, json, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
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
