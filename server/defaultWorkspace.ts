// Electron's portable launcher may start in a fresh self-extraction directory every time.
// Keep user work apart from both the launcher cwd (still used to find application resources)
// and the data directory containing credentials and transcripts.
import fs from 'node:fs';
import path from 'node:path';

let desktopWorkspace: string | undefined;

/** Only the packaged desktop entry point sets a default; CLI/dev keeps the caller's cwd. */
export function initializePackagedWorkspace(userDataDir: string): string {
  if (!path.isAbsolute(userDataDir)) throw new Error('桌面用户目录必须是绝对路径');
  const dir = path.join(userDataDir, 'Workspace');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Do not silently follow a link or junction out of the chosen profile.
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('默认工作区必须是普通目录，不能使用链接或文件');
  desktopWorkspace = dir;
  return dir;
}

export function defaultWorkspaceDir(): string {
  return desktopWorkspace ?? process.cwd();
}
