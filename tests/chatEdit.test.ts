import { fakeProvider, git, makeRepo, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { ChatMessage } from '../shared/types.js';
import { engine } from '../server/engine.js';
import { saveProviders } from '../server/store.js';

saveProviders([fakeProvider('writer', 'write'), fakeProvider('quiet', 'ok'), fakeProvider('m1', 'append', 'one'), fakeProvider('m2', 'append', 'two')]);

const read = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r/g, '');

/** Send one chat message and wait until the member's reply has finished. */
async function ask(repo: string, member: string, editMode: boolean, roomId?: string): Promise<{ runId: string; reply: ChatMessage }> {
  const id = roomId || engine.createAndStartRun({ title: 't', requirement: '', repoPath: repo, executionMode: 'real', startWorkflow: false }).id;
  const before = engine.getRun(id)!.messages.filter((m) => m.role === 'assistant').length;
  await engine.sendChatMessage(id, { content: `@${member} 改一下`, targetProviderIds: [member], editMode });
  const run = await waitForRun(
    () => engine.getRun(id),
    (r) => r.messages.filter((m) => m.role === 'assistant' && m.status !== 'streaming').length > before,
  );
  return { runId: run.id, reply: run.messages.filter((m) => m.role === 'assistant')[before] };
}

describe('edit mode in chat', () => {
  test('on: a CLI member edits on its own worktree; the change joins the room’s branch, the workspace changes when applied', async () => {
    const repo = makeRepo('chat-edit-on');
    const { runId, reply } = await ask(repo, 'writer', true);
    assert.equal(reply.status, 'done', reply.content);
    assert.equal(reply.worktree?.status, 'collab');
    assert.deepEqual(reply.worktree?.files, ['agent-notes.txt']);
    assert.ok(!fs.existsSync(path.join(repo, 'agent-notes.txt')), 'workspace untouched before applying');
    assert.ok(!fs.existsSync(reply.worktree!.path), 'its own worktree is gone once joined');
    assert.equal(reply.workspaceChanges, undefined, 'its own branch is not reported as a direct write');
    assert.match(await engine.messageWorktreeDiff(runId, reply.id), /\+\+\+ b\/agent-notes\.txt/);
    assert.match(await engine.collabBranchDiff(runId), /agent-notes\.txt/);
    await assert.rejects(engine.resolveMessageWorktree(runId, reply.id, 'merge'), /应用到工作区/);

    const run = await engine.resolveCollabBranch(runId, 'apply');
    assert.equal(run.messages.find((m) => m.id === reply.id)!.worktree?.status, 'merged');
    assert.ok(fs.existsSync(path.join(repo, 'agent-notes.txt')), 'written into the workspace');
    assert.match(run.messages[run.messages.length - 1].content, /已把协作分支的改动写进工作区/);
  });

  test('the next member continues from the previous one; one can be taken back out', async () => {
    const repo = makeRepo('chat-edit-chain');
    const first = await ask(repo, 'm1', true);
    const second = await ask(repo, 'm2', true, first.runId);
    assert.equal(second.reply.worktree?.status, 'collab');
    const view = engine.getRun(first.runId)!.collab!.viewPath;
    assert.equal(read(path.join(view, 'notes.txt')), 'one\ntwo\n', 'm2 appended to the file m1 wrote');
    // m2's change can be taken back out on its own
    const run = await engine.resolveMessageWorktree(first.runId, second.reply.id, 'discard');
    assert.equal(run.messages.find((m) => m.id === second.reply.id)!.worktree?.status, 'reverted');
    assert.equal(read(path.join(view, 'notes.txt')), 'one\n');
  });

  test('on, nothing changed: no worktree or branch is left behind', async () => {
    const repo = makeRepo('chat-edit-empty');
    const { reply } = await ask(repo, 'quiet', true);
    assert.equal(reply.worktree?.status, 'empty');
    assert.ok(!fs.existsSync(reply.worktree!.path));
    assert.equal(git(repo, 'branch', '--list', 'rinne/*/chat-*').trim(), '', 'no branch left for the reply');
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
