import { makeRepo, reqNode, node, fakeProvider, waitForRun, git } from './helpers.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { engine, WorkflowEngine } from '../server/engine.js';
import { startServer } from '../server/index.js';
import { loadWorkflow, saveWorkflow, saveProviders } from '../server/store.js';
import { deliveryRevision } from '../shared/deliveryEvidence.js';
import { diffAnchors } from '../shared/inlineReview.js';

test('binds inline comments to file, hunk and changed line rather than header-looking file content', () => {
  const diff = ['diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1,2 +1,2 @@', ' keep', '---old', '+++new'].join('\n');
  const rows = diffAnchors(diff);
  assert.deepEqual([...rows.values()].map((r) => [r.row, r.kind, r.before, r.after]), [
    [0, 'file', undefined, undefined], [3, 'hunk', 1, 1], [5, 'deletion', 2, undefined], [6, 'addition', undefined, 2],
  ]);
});

test('HTTP inline review rejects stale anchors, reruns only selected path and compares actual older/newer Git commits', async (t) => {
  const srv = await startServer({ port: 0 });
  t.after(() => srv.close());
  const repo = makeRepo('inline-review');
  saveProviders([fakeProvider('writer', 'inline-review'), fakeProvider('plain', 'ok')]);
  saveWorkflow({ ...loadWorkflow(), edges: [], nodes: [
    reqNode(),
    node('writer', 'llm', ['user_requirement'], { providerId: 'writer', codeEdits: true, promptTemplate: 'No template feedback.' }),
    node('dependent', 'llm', ['writer'], { providerId: 'plain', promptTemplate: 'Ignore prior output.' }),
    node('independent', 'llm', ['user_requirement'], { providerId: 'plain' }),
  ] });
  const { id } = engine.createAndStartRun({ repoPath: repo, requirement: 'inline review', executionMode: 'real' });
  const completed = () => waitForRun(() => engine.getRun(id), (r) => r.status === 'completed');
  const first = await completed();
  const rev = deliveryRevision(first)!;
  const untouched = { ...first.nodes.independent };
  const oldDependent = first.nodes.dependent.finishedAt;
  const post = (action: string, body: object, headers = {}) => fetch(`http://127.0.0.1:${srv.port}/api/runs/${id}/inline-review/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Rinne-Inline-Review': 'manual', ...headers }, body: JSON.stringify(body),
  });
  const fetched = await post('diff', rev);
  assert.equal(fetched.status, 200);
  const { diff, digest } = await fetched.json() as { diff: string; digest: string };
  const anchor = [...diffAnchors(diff).values()].find((a) => a.kind === 'addition')!;
  assert.match(anchor.file, /inline.txt/);
  const comments = [{ row: anchor.row, nodeId: 'writer', text: 'change-to-v2' }, { row: 0, nodeId: 'writer', text: 'second-note' }];
  const rejected = await post('reject', { ...rev, digest: 'stale', comments });
  assert.equal(rejected.status, 400);
  const external = await post('reject', { ...rev, digest, comments }, { Origin: 'https://not-rinne.invalid' });
  assert.equal(external.status, 403);
  const submitted = await post('reject', { ...rev, digest, comments });
  assert.equal(submitted.status, 200, await submitted.clone().text());
  const second = await completed();
  const current = deliveryRevision(second)!;
  assert.notEqual(current.commit, rev.commit);
  assert.deepEqual(second.nodes.independent, untouched);
  assert.notEqual(second.nodes.dependent.finishedAt, oldDependent);
  assert.match(second.nodes.writer.output, /change-to-v2/);
  assert.match(second.nodes.writer.output, /second-note/);
  assert.doesNotMatch(second.nodes.dependent.output, /second-note/);
  assert.equal(second.nodes.dependent.inlineReviewFeedback, undefined);
  assert.match(git(repo, 'status', '--porcelain'), /^$/);
  const batch = second.inlineReviews![0];
  assert.deepEqual(batch.revision, rev);
  assert.deepEqual(new WorkflowEngine().getRun(id)?.inlineReviews?.[0], batch);
  const compared = await post('compare', { ...current, batchId: batch.id });
  assert.equal(compared.status, 200);
  const comparison = await compared.json() as { diff: string };
  assert.match(comparison.diff, /-v1\n\+v2/);
  assert.equal((await post('reject', { ...rev, digest, comments })).status, 400);
});
