/**
 * Names that reach the filesystem must not contain what Windows refuses — and above all not ':',
 * which on NTFS does not create a file called "bad:name.txt" but an alternate data stream on "bad".
 */
import { HttpError } from './httpErrors.js';

const ILLEGAL = /[<>:"|?*\u0000-\u001f]/;
const RESERVED_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const MAX_SEGMENT = 255;

/** One name (no separators). Throws a 400 HttpError when it cannot be a file name. */
export function assertSafeFileName(name: string, what = '文件名'): void {
  if (typeof name !== 'string' || !name.trim()) throw new HttpError(`${what}不能为空`, 400);
  if (ILLEGAL.test(name)) {
    throw new HttpError(`${what}包含非法字符（< > : " | ? * 或控制字符）：${name}`, 400);
  }
  if (name.length > MAX_SEGMENT) throw new HttpError(`${what}过长（最多 ${MAX_SEGMENT} 个字符）`, 400);
  if (process.platform === 'win32') {
    if (/[. ]$/.test(name)) throw new HttpError(`${what}不能以点或空格结尾：${name}`, 400);
    if (RESERVED_DEVICE.test(name)) throw new HttpError(`${what}是 Windows 保留设备名：${name}`, 400);
  }
}

/** The same check for every segment of a path; a leading drive letter and `.` / `..` are left to the caller. */
export function assertSafePathSegments(input: string, what = '路径'): void {
  if (typeof input !== 'string' || !input.trim()) throw new HttpError(`${what}不能为空`, 400);
  const withoutDrive = input.replace(/^[A-Za-z]:/, '');
  for (const segment of withoutDrive.split(/[\\/]+/)) {
    if (!segment || segment === '.' || segment === '..') continue;
    assertSafeFileName(segment, what);
  }
}
