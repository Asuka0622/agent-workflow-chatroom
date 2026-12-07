import { node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { addParallelCollaboration, parallelCollaborationGroups } from '../shared/parallelCollaboration.js';
import { hasWorkflowCycle } from '../shared/workflowGraph.js';
import type { WorkflowDefinition } from '../shared/types.js';
import { agentHub } from '../server/agentHub.js';
import { WorkflowEngine } from '../server/engine.js';

process.env.CHATROOM_BRIDGE_DIR = path.join(tmpRoot, 'parallel-collaboration-bridge');

test('opposite conditional branches are not grouped for peer review', () => {
  const workflow: WorkflowDefinition = {
    id: 'conditional', name: 'Conditional', description: '',
    nodes: [
      reqNode(),
      node('choose', 'condition', ['user_requirement']),
      node('left', 'llm', ['choose'], { providerId: 'a' }),
      node('right', 'llm', ['choose'], { providerId: 'b' }),
    ],
    edges: [
      { id: 'yes', source: 'choose', target: 'left', sourceHandle: 'true' },
      { id: 'no', source: 'choose', target: 'right', sourceHandle: 'false' },
    ],
  };
  assert.deepEqual(parallelCollaborationGroups(workflow), []);
  assert.equal(addParallelCollaboration(workflow, ['left', 'right']), null);
});

test('peer review shares both drafts with both assigned members, then synthesizes their revisions', async () => {
  const left = agentHub.join({ id: 'peer-left', name: 'Peer left' }).agent;
  const right = agentHub.join({ id: 'peer-right', name: 'Peer right' }).agent;
  const executor = new WorkflowEngine();
  const room = executor.createAndStartRun({ repoPath: tmpRoot, startWorkflow: false, executionMode: 'real' });
  const workflow: WorkflowDefinition = {
    id: 'peer-flow', name: 'Peer flow', description: '', maxParallelModels: 2,
    nodes: [
      reqNode(),
      node('left', 'llm', ['user_requirement'], { providerId: left.id, promptTemplate: 'Draft the left part. {{requirement}}' }),
      node('right', 'llm', ['user_requirement'], { providerId: right.id, promptTemplate: 'Draft the right part. {{requirement}}' }),
    ],
    edges: [{ id: 'preserved', source: 'user_requirement', target: 'left', label: 'same wire' }],
  };

  const take = async (member: string, stageId: string) => {
    const result = await agentHub.waitForTask(member, 8);
    assert.ok(result.task, `expected ${stageId} for ${member}`);
    assert.equal(result.task.stageId, stageId);
    return result.task;
  };
  const reply = (member: string, taskId: string, content: string) =>
    assert.ok(agentHub.submitReply(member, { taskId, content }));

  try {
    assert.equal(addParallelCollaboration({
      ...workflow, nodes: workflow.nodes.map((node) => node.id === 'right' ? { ...node, providerId: left.id } : node),
    }, ['left', 'right']), null, 'requires at least two assigned members');
    const reviewWorkflow = addParallelCollaboration(workflow, ['left', 'right']);
    assert.ok(reviewWorkflow);
    assert.deepEqual(reviewWorkflow.nodes.slice(0, workflow.nodes.length), workflow.nodes);
    assert.deepEqual(reviewWorkflow.edges[0], workflow.edges[0]);
    assert.ok(reviewWorkflow.edges.some((edge) => edge.source === 'user_requirement' && edge.target === 'right'));
    assert.equal(hasWorkflowCycle(reviewWorkflow.nodes), false);
    const [reviewLeft, reviewRight, synthesis] = reviewWorkflow.nodes.slice(workflow.nodes.length);
    assert.ok(reviewLeft && reviewRight && synthesis);
    assert.equal(reviewLeft.providerId, left.id);
    assert.equal(reviewRight.providerId, right.id);
    assert.equal(synthesis.providerId, left.id);

    await executor.sendChatMessage(room.id, { mode: 'workflow', content: 'Write a joint plan', workflow: reviewWorkflow });
    const [draftLeft, draftRight] = await Promise.all([take(left.id, 'left'), take(right.id, 'right')]);
    assert.doesNotMatch(draftLeft.prompt, /RIGHT_DRAFT/);
    assert.doesNotMatch(draftRight.prompt, /LEFT_DRAFT/);

    reply(left.id, draftLeft.taskId, 'LEFT_DRAFT with enough detail to review');
    const half = await waitForRun(() => executor.getRun(room.id), (run) => run.nodes.left?.status === 'completed');
    assert.equal(half.nodes[reviewLeft.id].status, 'idle');
    assert.equal(half.nodes[reviewRight.id].status, 'idle');
    reply(right.id, draftRight.taskId, 'RIGHT_DRAFT with enough detail to review');

    const [taskLeft, taskRight] = await Promise.all([take(left.id, reviewLeft.id), take(right.id, reviewRight.id)]);
    for (const task of [taskLeft, taskRight]) {
      assert.match(task.prompt, /LEFT_DRAFT with enough detail to review/);
      assert.match(task.prompt, /RIGHT_DRAFT with enough detail to review/);
    }
    reply(left.id, taskLeft.taskId, 'LEFT_REVISED');
    reply(right.id, taskRight.taskId, 'RIGHT_REVISED');
    const final = await take(left.id, synthesis.id);
    assert.match(final.prompt, /LEFT_REVISED/);
    assert.match(final.prompt, /RIGHT_REVISED/);
    reply(left.id, final.taskId, 'Combined plan');

    const complete = await waitForRun(() => executor.getRun(room.id), (run) => run.status === 'completed');
    assert.equal(complete.nodes[synthesis.id].output, 'Combined plan');
  } finally {
    executor.abortRun(room.id);
    agentHub.leave(left.id);
    agentHub.leave(right.id);
  }
});
