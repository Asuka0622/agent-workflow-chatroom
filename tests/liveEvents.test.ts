import './helpers.js';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildCliInvocation } from '../server/cliRunner.js';
import { ClaudeLiveParser, CodexLiveParser, LineSplitter, unwrapShell, type LiveUpdate } from '../server/liveEvents.js';
import { fakeProvider } from './helpers.js';

const j = (o: unknown) => JSON.stringify(o);
const feedAll = (p: { feed: (l: string) => LiveUpdate[] }, lines: string[]) => lines.flatMap((l) => p.feed(l));
const textOf = (ups: LiveUpdate[]) =>
  ups.reduce((t, u) => (u.text !== undefined ? u.text : t + (u.textDelta || '')), '');

describe('live progress from the CLIs', () => {
  test('Claude: text arrives token by token, tool calls become steps that finish', () => {
    const cwd = process.platform === 'win32' ? 'C:\\proj' : '/proj';
    const file = process.platform === 'win32' ? 'C:\\proj\\src\\app.ts' : '/proj/src/app.ts';
    const p = new ClaudeLiveParser(cwd);
    const ups = feedAll(p, [
      j({ type: 'system', subtype: 'init' }),
      j({ type: 'stream_event', event: { type: 'message_start' } }),
      j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '我先看' } } }),
      j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '一下文件。' } } }),
      j({ type: 'assistant', message: { content: [{ type: 'text', text: '我先看一下文件。' }, { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: file } }] } }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: '1\tconst a = 1;' }] } }),
      j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Edit', input: { file_path: file, old_string: 'const a = 1;', new_string: 'const a = 2;' } }] } }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'ok' }] } }),
      j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'npm test' } }] } }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't3', content: '1 failing', is_error: true }] } }),
      j({ type: 'stream_event', event: { type: 'message_start' } }),
      j({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '改好了。' } } }),
      j({ type: 'result', result: '我先看一下文件。\n\n改好了。' }),
      'not json at all',
    ]);
    assert.equal(textOf(ups), '我先看一下文件。\n\n改好了。', 'deltas only; the whole text block is not added twice');
    const steps = new Map(ups.filter((u) => u.step).map((u) => [u.step!.id, u.step!]));
    assert.deepEqual([...steps.values()].map((s) => [s.kind, s.title, s.status]), [
      ['read', '读取 src/app.ts', 'done'],
      ['edit', '修改 src/app.ts', 'done'],
      ['command', '运行 npm test', 'error'],
    ]);
    assert.equal(steps.get('t2')!.detail, '- const a = 1;\n+ const a = 2;', 'an edit shows what changed');
    assert.equal(steps.get('t3')!.detail, '1 failing', 'a failed command shows its output');
    assert.equal(steps.get('t1')!.detail, undefined, 'a read does not dump the file');
  });

  test('Claude: subagent text is not the reply, its tools are marked', () => {
    const p = new ClaudeLiveParser();
    const ups = feedAll(p, [
      j({ type: 'stream_event', parent_tool_use_id: 'a1', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '子代理在说话' } } }),
      j({ type: 'assistant', parent_tool_use_id: 'a1', message: { content: [{ type: 'tool_use', id: 's1', name: 'Grep', input: { pattern: 'TODO' } }] } }),
    ]);
    assert.equal(textOf(ups), '');
    assert.equal(ups[0].step!.title, '（子代理）搜索 TODO');
  });

  test('Codex: messages are the reply, commands and file changes are steps, usage is read', () => {
    const p = new CodexLiveParser('/proj');
    const ups = feedAll(p, [
      j({ type: 'thread.started', thread_id: 'x' }),
      j({ type: 'turn.started' }),
      j({ type: 'item.completed', item: { id: 'i0', type: 'reasoning', text: '先跑测试看看哪里失败' } }),
      j({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'npm test', status: 'in_progress' } }),
      j({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'npm test', aggregated_output: '2 passing', exit_code: 0, status: 'completed' } }),
      j({ type: 'item.completed', item: { id: 'i2', type: 'file_change', changes: [{ path: '/proj/a.ts', kind: 'update' }, { path: '/proj/b.ts', kind: 'add' }], status: 'completed' } }),
      j({ type: 'item.completed', item: { id: 'i3', type: 'todo_list', items: [{ text: '修 bug', completed: true }, { text: '补测试', completed: false }] } }),
      j({ type: 'item.completed', item: { id: 'i4', type: 'agent_message', text: '修好了，两个测试都过了。' } }),
      j({ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 90 } }),
    ]);
    assert.equal(textOf(ups), '修好了，两个测试都过了。');
    assert.equal(p.totals.reply, '修好了，两个测试都过了。');
    assert.deepEqual(p.totals.usage, { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 90 });
    const last = new Map(ups.filter((u) => u.step).map((u) => [u.step!.id, u.step!]));
    assert.equal(last.get('i0')!.kind, 'think');
    assert.deepEqual([last.get('i1')!.title, last.get('i1')!.status, last.get('i1')!.detail], ['运行 npm test', 'done', '2 passing']);
    assert.equal(last.get('i2')!.title, '修改 2 个文件');
    assert.equal(last.get('i2')!.detail, '修改 a.ts\n新建 b.ts');
    assert.equal(last.get('i3')!.title, '更新计划（1/2 完成）');
    // the running state was reported before it finished
    assert.equal(ups.find((u) => u.step?.id === 'i1')!.step!.status, 'running');
  });

  test('Codex: a failed command is an error step; a failed turn is remembered', () => {
    const p = new CodexLiveParser();
    const ups = feedAll(p, [
      j({ type: 'item.completed', item: { id: 'c', type: 'command_execution', command: 'npm run build', exit_code: 2, aggregated_output: 'error TS2322' } }),
      j({ type: 'turn.failed', error: { message: 'stream disconnected' } }),
    ]);
    assert.equal(ups[0].step!.status, 'error');
    assert.equal(p.totals.error, 'stream disconnected');
  });

  test('Codex, as seen in a real run: shell wrapper unwrapped, config notices once and not as failures, reply = last message', () => {
    const p = new CodexLiveParser();
    const notice = 'Codex is ignoring 1 unrecognized configuration setting. Check for typos or deprecated keys.';
    const ups = feedAll(p, [
      j({ type: 'item.completed', item: { id: 'item_0', type: 'error', message: notice } }),
      j({ type: 'item.completed', item: { id: 'item_1', type: 'error', message: notice } }),
      j({ type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: '我会先运行这条命令。' } }),
      j({ type: 'item.started', item: { id: 'item_3', type: 'command_execution', command: '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "node -e \\"console.log(1)\\""', status: 'in_progress' } }),
      j({ type: 'item.completed', item: { id: 'item_4', type: 'agent_message', text: '输出是 `1`。' } }),
    ]);
    const steps = ups.filter((u) => u.step).map((u) => u.step!);
    assert.equal(steps.filter((s) => s.title.startsWith('提示：')).length, 1, 'the same notice once');
    assert.equal(steps[0].status, 'done', 'a notice is not a failure');
    assert.equal(steps[1].title, '运行 node -e "console.log(1)"');
    assert.equal(p.totals.reply, '输出是 `1`。', 'the reply is the last message');
    assert.equal(textOf(ups), '我会先运行这条命令。\n\n输出是 `1`。', 'live view shows the progress notes too');
    assert.equal(unwrapShell("/bin/bash -lc 'ls -la'"), 'ls -la');
    assert.equal(unwrapShell('cmd.exe /c dir'), 'dir');
    assert.equal(unwrapShell('npm test'), 'npm test');
  });

  test('the shared browser tools read as browser steps, for Claude and for Codex', () => {
    const claude = new ClaudeLiveParser();
    const ups = feedAll(claude, [
      j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b1', name: 'mcp__shared_browser__browser_type', input: { ref: 'e3', text: '你好，环音' } }] } }),
      j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b2', name: 'mcp__shared_browser__browser_screenshot', input: {} }] } }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b2', content: '[Image: source: C:\\x.png]' }] } }),
      j({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'm1', name: 'mcp__github__search', input: {} }] } }),
    ]);
    const titles = ups.map((u) => u.step!.title);
    assert.deepEqual(titles, ['浏览器：输入「你好，环音」', '浏览器：截图', '浏览器：截图', '调用 MCP github · search']);
    assert.equal(ups[2].step!.detail, undefined, 'no image-file pointer as detail');
    assert.equal(ups[0].step!.kind, 'web');
    const codex = new CodexLiveParser();
    const cu = codex.feed(j({ type: 'item.started', item: { id: 'c1', type: 'mcp_tool_call', server: 'shared_browser', tool: 'browser_open', arguments: { url: 'http://localhost:5173' } } }));
    assert.equal(cu[0].step!.title, '浏览器：打开 http://localhost:5173');
  });

  test('lines split across chunks are put back together', () => {
    const s = new LineSplitter();
    assert.deepEqual(s.push('{"a":'), []);
    assert.deepEqual(s.push('1}\n{"b"'), ['{"a":1}']);
    assert.deepEqual(s.push(':2}\r\n'), ['{"b":2}']);
    assert.deepEqual(s.push('{"c":3}'), []);
    assert.deepEqual(s.flush(), ['{"c":3}']);
  });

  test('the CLIs are asked for their event streams', () => {
    const claude = buildCliInvocation(fakeProvider('c', 'ok', '', { command: 'claude', args: ['-p', '--output-format', 'text'] }), 'p').args;
    assert.ok(claude.includes('stream-json') && claude.includes('--verbose') && claude.includes('--include-partial-messages'));
    const codex = buildCliInvocation(fakeProvider('x', 'ok', '', { command: 'codex', args: ['exec', '-'] }), 'p');
    assert.equal(codex.codexJson, true);
    assert.deepEqual(codex.args.slice(-2), ['--json', '-'], '--json goes before the stdin marker');
    const again = buildCliInvocation(fakeProvider('x', 'ok', '', { command: 'codex', args: ['exec', '--json', '-'] }), 'p');
    assert.equal(again.args.filter((a) => a === '--json').length, 1);
    const other = buildCliInvocation(fakeProvider('n', 'ok'), 'p');
    assert.equal(other.codexJson, false);
  });
});
