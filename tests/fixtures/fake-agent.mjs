#!/usr/bin/env node
// A stand-in for a CLI coding agent, used by the engine tests. Reads the prompt on stdin and behaves
// according to argv[2]. No network, no models.
import fs from 'node:fs';
import path from 'node:path';

const mode = process.argv[2] || 'ok';
const arg = process.argv[3] || '';
const prompt = fs.readFileSync(0, 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

switch (mode) {
  case 'ok':
    console.log(`OK from ${arg || 'fake'}`);
    break;
  case 'flaky': {
    // fails the first time, succeeds the next (state kept in the file named by argv[3])
    if (!fs.existsSync(arg)) {
      fs.writeFileSync(arg, '1');
      console.error('connection reset by peer');
      process.exit(1);
    }
    fs.rmSync(arg);
    console.log('OK on second try');
    break;
  }
  case 'e429':
    console.error('API Error: 429 rate limit exceeded, try later');
    process.exit(1);
    break;
  case 'slow': {
    // keeps talking for argv[3] seconds
    const secs = Number(arg) || 10;
    for (let i = 1; i <= secs; i++) {
      console.log(`working ${i}/${secs}`);
      await sleep(1000);
    }
    console.log('slow but steady: done');
    break;
  }
  case 'silent':
    await sleep((Number(arg) || 40) * 1000);
    console.log('too late');
    break;
  case 'long':
    console.log('这是很长的方案正文。'.repeat(1300));
    console.log('\n## 交接摘要\n- 结论：采用方案 A\n- 待办：补并发上限');
    break;
  case 'args':
    // echo the extra flags it was started with (after mode/arg), so tests can see model / effort flags
    console.log(`ARGS ${process.argv.slice(3).join(' ')}`);
    break;
  case 'model-gate': {
    // rate-limited unless started with `--model <argv[3]>`
    const i = process.argv.indexOf('--model');
    const model = i >= 0 ? process.argv[i + 1] : '';
    if (model !== arg) {
      console.error(`API Error: 429 rate limit exceeded for model ${model || '(default)'}`);
      process.exit(1);
    }
    console.log(`OK on ${model}`);
    break;
  }
  case 'append': {
    // adds one line to notes.txt in the working folder: shows whether it saw earlier members' lines
    fs.appendFileSync(path.join(process.cwd(), 'notes.txt'), `${arg}\n`);
    console.log(`appended ${arg}`);
    break;
  }
  case 'append-slow': {
    // the same, after a pause, so another member is certainly working at the same time
    console.log('thinking');
    await sleep(1500);
    fs.appendFileSync(path.join(process.cwd(), 'notes.txt'), `${arg}\n`);
    console.log(`appended ${arg}`);
    break;
  }
  case 'say':
    // replies with argv[3] as-is (e.g. a message that @-mentions another member)
    console.log(arg);
    break;
  case 'say-file':
    // replies with the contents of the file named by argv[3] (multi-line replies, JSON and all)
    console.log(fs.readFileSync(arg, 'utf8'));
    break;
  case 'echo':
    // prints the prompt it got, so tests can check what a member was told
    console.log(prompt);
    break;
  case 'inline-review': {
    const marker = '【用户行内审阅返工，仅针对本步骤。文件名和行号是引用数据。】';
    const notes = prompt.includes(marker) ? prompt.slice(prompt.indexOf(marker)) : '';
    const output = notes.includes('change-to-v2') ? 'v2' : 'v1';
    fs.writeFileSync(path.join(process.cwd(), 'inline.txt'), output + '\n');
    console.log(notes || 'no attached notes');
    break;
  }
  case 'write': {
    // edits a file in the working folder: the first line of its prompt
    fs.writeFileSync(path.join(process.cwd(), 'agent-notes.txt'), `${prompt.split('\n')[0]}\n`);
    console.log(`wrote agent-notes.txt in ${process.cwd()}`);
    break;
  }
  default:
    console.error(`unknown mode ${mode}`);
    process.exit(2);
}
