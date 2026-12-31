import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { rename, rm, mkdir } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const dir = new URL('../public/models/prompt-qwen/', import.meta.url);
const target = fileURLToPath(new URL('model.gguf', dir));
const url = 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_0.gguf';
const expected = '7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed';

async function verified(path) {
  if (!existsSync(path)) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex') === expected;
}

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--verify-only')) throw new Error('用法：npm run model:setup -- [--verify-only]');
if (!await verified(target)) {
  if (args.includes('--verify-only')) throw new Error('本地模型缺失或校验失败。请运行 npm run model:setup，或移除无效模型后重新打包。');
  await mkdir(dir, { recursive: true });
  const tmp = target + '.' + process.pid + '.tmp';
  try {
    console.log('Downloading Qwen2.5 0.5B Instruct Q4_0 (429 MB)');
    const response = await fetch(url);
    if (!response.ok || !response.body) throw Error('Model download failed ' + response.status);
    await pipeline(response.body, createWriteStream(tmp, { flags: 'wx' }));
    if (!await verified(tmp)) throw Error('Model checksum mismatch');
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}
console.log('Verified Qwen2.5 0.5B Instruct Q4_0');
