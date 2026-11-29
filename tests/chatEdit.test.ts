import { fakeProvider, git, makeRepo, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { ChatMessage } from '../shared/types.js';
import { engine } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

saveProviders([fakeProvider('writer', 'write'), fakeProvider('quiet', 'ok')]);

const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r/g, '');

/** Send one chat message and wait until the member's reply has finished. */
async function ask(repo: string, member: string, editMode: boolean): Promise<{ runId: string; reply: ChatMessage }> {
  const room = engine.createAndStartRun({ title: 't', requirement: '', repoPath: repo, executionMode: 'real', startWorkflow: false });
  await engine.sendChatMessage(room.id, { content: `@${member} 改一下`, targetProviderIds: [member], editMode });
  const run = await waitForRun(
    () => engine.getRun(room.id),
    (r) => r.messages.some((m) => m.role === 'assistant' && m.status !== 'streaming'),
  );
  return { runId: run.id, reply: run.messages.find((m) => m.role === 'assistant')! };
}

describe('edit mode in chat', () => {
  test('on: a CLI member edits on its own branch; the workspace changes only when merged', async () => {
    const repo = makeRepo('chat-edit-on');
    const { runId, reply } = await ask(repo, 'writer', true);
    assert.equal(reply.status, 'done', reply.content);
    assert.equal(reply.worktree?.status, 'ready');
    assert.deepEqual(reply.worktree?.files, ['agent-notes.txt']);
    assert.ok(!fs.existsSync(path.join(repo, 'agent-notes.txt')), 'workspace untouched before merge');
    assert.equal(reply.workspaceChanges, undefined, 'its own branch is not reported as a direct write');
    assert.match(await engine.messageWorktreeDiff(runId, reply.id), /\+\+\+ b\/agent-notes\.txt/);

    const run = await engine.resolveMessageWorktree(runId, reply.id, 'merge');
    const merged = run.messages.find((m) => m.id === reply.id)!;
    assert.equal(merged.worktree?.status, 'merged');
    assert.ok(fs.existsSync(path.join(repo, 'agent-notes.txt')), 'merged into the workspace');
    assert.ok(!fs.existsSync(merged.worktree!.path), 'worktree removed after merge');
    await assert.rejects(engine.resolveMessageWorktree(runId, reply.id, 'discard'), /已经处理过/);
  });

  test('on, nothing changed: no worktree or branch is left behind', async () => {
    const repo = makeRepo('chat-edit-empty');
    const { reply } = await ask(repo, 'quiet', true);
    assert.equal(reply.worktree?.status, 'empty');
    assert.ok(!fs.existsSync(reply.worktree!.path));
    assert.equal(git(repo, 'branch', '--list', 'rinne/*').trim(), '');
  });

  test('off: a member that writes anyway is caught, file by file', async () => {
    const repo = makeRepo('chat-edit-off');
    fs.writeFileSync(path.join(repo, 'src', 'app.txt'), 'already dirty\n');
    const { reply } = await ask(repo, 'writer', false);
    assert.equal(reply.worktree, undefined);
    assert.deepEqual(reply.workspaceChanges, ['agent-notes.txt']);
    assert.equal(read(path.join(repo, 'src', 'app.txt')), 'already dirty\n');
    assert.ok(reply.logs.some((l) => l.includes('只读模式下仍然直接改动了 1 个文件')));
  });
});
