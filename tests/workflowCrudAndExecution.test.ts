import { fakeProvider, node, reqNode, tmpRoot, waitForRun } from './helpers.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WorkflowDefinition } from '../shared/types.js';
import {
  deleteWorkflowNodeClean,
  groupWorkflowStages,
  insertParallelBranchClean,
} from '../shared/workflowGraphOps.js';
import { WorkflowEngine } from '../server/engine.js';
import { loadWorkflowTemplates, saveProviders, saveWorkflow, saveWorkflowTemplates } from '../server/store.js';

function makeBaseWorkflow(): WorkflowDefinition {
  return {
    id: 'wf_test_e2e',
    name: 'E2E Test Flow',
    description: 'Verifies serial, parallel, merge, approval gate, and clean node deletion',
    nodes: [
      reqNode(),
      node('step_a', 'llm', ['user_requirement'], { title: '方案 A', providerId: 'm1' }),
      node('merge_1', 'llm', ['step_a'], { title: '汇总', providerId: 'm3' }),
      node('gate_1', 'human_gate', ['merge_1'], { title: '人工拍板' }),
      node('final_1', 'llm', ['gate_1'], { title: '终稿', providerId: 'm1' }),
    ],
    edges: [
      { id: 'e1', source: 'user_requirement', target: 'step_a' },
      { id: 'e2', source: 'step_a', target: 'merge_1' },
      { id: 'e3', source: 'merge_1', target: 'gate_1' },
      { id: 'e4', source: 'gate_1', target: 'final_1' },
    ],
  };
}

test('insertParallelBranchClean auto-wires downstream merge & groupWorkflowStages groups parallel waves', () => {
  const wf = makeBaseWorkflow();
  const parB = node('step_b', 'llm', ['user_requirement'], { title: '并行分支 B', providerId: 'm2' });
  const nextNodes = insertParallelBranchClean(wf, 'step_a', parB);

  const merge = nextNodes.find((n) => n.id === 'merge_1');
  assert.ok(merge);
  assert.deepEqual(merge.dependsOn, ['step_a', 'step_b']);

  const stages = groupWorkflowStages(nextNodes);
  assert.equal(stages.length, 4);
  assert.deepEqual(stages[0].map((n) => n.id), ['step_a', 'step_b']);
  assert.deepEqual(stages[1].map((n) => n.id), ['merge_1']);
  assert.deepEqual(stages[2].map((n) => n.id), ['gate_1']);
  assert.deepEqual(stages[3].map((n) => n.id), ['final_1']);
});

test('deleteWorkflowNodeClean preserves sibling branches without shortcut edges & bridges serial chains', () => {
  const wf = makeBaseWorkflow();
  const parB = node('step_b', 'llm', ['user_requirement'], { title: '并行分支 B', providerId: 'm2' });
  const wfWithPar: WorkflowDefinition = {
    ...wf,
    nodes: insertParallelBranchClean(wf, 'step_a', parB),
  };

  // 1. Delete one parallel branch -> Merge should depend ONLY on remaining sibling step_a (NOT user_requirement!)
  const afterDelB = deleteWorkflowNodeClean(wfWithPar, 'step_b');
  assert.ok(afterDelB);
  assert.equal(afterDelB.removed.id, 'step_b');
  const mergeAfterDelB = afterDelB.nextNodes.find((n) => n.id === 'merge_1');
  assert.deepEqual(mergeAfterDelB?.dependsOn, ['step_a']);

  // 2. Delete the last remaining branch step_a -> Merge would be orphaned, so it bridges to user_requirement
  const afterDelA = deleteWorkflowNodeClean({ ...wfWithPar, nodes: afterDelB.nextNodes }, 'step_a');
  assert.ok(afterDelA);
  const mergeAfterDelA = afterDelA.nextNodes.find((n) => n.id === 'merge_1');
  assert.deepEqual(mergeAfterDelA?.dependsOn, ['user_requirement']);

  // 3. Delete serial middle gate_1 -> final_1 bridges cleanly to merge_1
  const afterDelGate = deleteWorkflowNodeClean({ ...wfWithPar, nodes: afterDelA.nextNodes }, 'gate_1');
  assert.ok(afterDelGate);
  const finalAfterDelGate = afterDelGate.nextNodes.find((n) => n.id === 'final_1');
  assert.deepEqual(finalAfterDelGate?.dependsOn, ['merge_1']);

  // 4. Root human_input cannot be deleted
  assert.equal(deleteWorkflowNodeClean(wfWithPar, 'user_requirement'), null);
});

test('end-to-end execution: parallel branches -> merge -> custom human_gate pause -> approve -> completion', async () => {
  const executor = new WorkflowEngine();
  const base = makeBaseWorkflow();
  const parB = node('step_b', 'llm', ['user_requirement'], { title: '并行分支 B', providerId: 'm2' });
  const nodes = insertParallelBranchClean(base, 'step_a', parB);
  const workflow: WorkflowDefinition = {
    ...base,
    nodes,
    edges: nodes.flatMap((n) =>
      (n.dependsOn || []).map((dep) => ({ id: `${dep}-${n.id}`, source: dep, target: n.id })),
    ),
  };

  saveProviders([
    fakeProvider('m1', 'ok', 'A'),
    fakeProvider('m2', 'ok', 'B'),
    fakeProvider('m3', 'ok', 'Merge'),
  ]);
  saveWorkflow(workflow);
  const run = executor.createAndStartRun({
    requirement: '测试并行分支 + 汇总 + 人工拍板全链路',
    repoPath: tmpRoot,
    executionMode: 'real',
    startWorkflow: true,
  });

  // 1. Wait until custom human_gate pauses the workflow
  const paused = await waitForRun(
    () => executor.getRun(run.id),
    (r) =>
      r.status === 'failed' ||
      (r.status === 'waiting_approval' && r.nodes.gate_1?.status === 'waiting_approval'),
  );
  assert.equal(paused.status, 'waiting_approval');
  assert.equal(paused.nodes.step_a?.status, 'completed');
  assert.equal(paused.nodes.step_b?.status, 'completed');
  assert.equal(paused.nodes.merge_1?.status, 'completed');
  assert.match(paused.nodes.step_a?.output || '', /OK from A/);
  assert.match(paused.nodes.step_b?.output || '', /OK from B/);
  assert.match(paused.nodes.merge_1?.output || '', /OK from Merge/);
  assert.equal(paused.nodes.final_1?.status, 'idle');

  // 2. Approve the custom gate_1 and verify final_1 completes the run
  executor.submitApproval(run.id, {
    nodeId: 'gate_1',
    decision: 'approved',
    feedback: '方案清晰，放行定稿',
  });

  const finished = await waitForRun(
    () => executor.getRun(run.id),
    (r) => r.status === 'completed' || r.status === 'failed',
  );
  assert.equal(finished.status, 'completed');
  assert.equal(finished.nodes.gate_1?.status, 'completed');
  assert.equal(finished.nodes.final_1?.status, 'completed');
});

test('workflow execution after deleting a parallel branch runs cleanly without dangling dependencies', async () => {
  const executor = new WorkflowEngine();
  const base = makeBaseWorkflow();
  const parB = node('step_b', 'llm', ['user_requirement'], { title: '并行分支 B', providerId: 'm2' });
  const withPar: WorkflowDefinition = {
    ...base,
    nodes: insertParallelBranchClean(base, 'step_a', parB),
  };
  const delPar = deleteWorkflowNodeClean(withPar, 'step_b');
  assert.ok(delPar);
  const delGate = deleteWorkflowNodeClean({ ...withPar, nodes: delPar.nextNodes }, 'gate_1');
  assert.ok(delGate);
  const cleanedWf: WorkflowDefinition = {
    ...withPar,
    nodes: delGate.nextNodes,
    edges: delGate.nextNodes.flatMap((n) =>
      (n.dependsOn || []).map((dep) => ({ id: `${dep}-${n.id}`, source: dep, target: n.id })),
    ),
  };

  saveProviders([
    fakeProvider('m1', 'ok', 'A'),
    fakeProvider('m2', 'ok', 'B'),
    fakeProvider('m3', 'ok', 'Merge'),
  ]);
  saveWorkflow(cleanedWf);
  const run = executor.createAndStartRun({
    requirement: '删除并行分支与拍板节点后继续执行',
    repoPath: tmpRoot,
    executionMode: 'real',
    startWorkflow: true,
  });

  const finished = await waitForRun(
    () => executor.getRun(run.id),
    (r) => r.status === 'completed' || r.status === 'failed',
  );
  assert.equal(finished.status, 'completed');
  assert.equal(finished.nodes.step_a?.status, 'completed');
  assert.equal(finished.nodes.merge_1?.status, 'completed');
  assert.equal(finished.nodes.final_1?.status, 'completed');
  assert.equal(finished.nodes.step_b, undefined);
  assert.equal(finished.nodes.gate_1, undefined);
});

test('custom workflow template save & delete preserves builtin presets', () => {
  const initial = loadWorkflowTemplates();
  assert.ok(initial.some((t) => t.builtin), 'should have builtin templates');
  const customId = 'tpl_e2e_custom_1';
  const customWf = makeBaseWorkflow();
  const withCustom = [
    ...initial,
    {
      id: customId,
      name: 'E2E 自定义画布',
      description: '测试保存与删除',
      builtin: false,
      workflow: { ...customWf, id: customId, name: 'E2E 自定义画布' },
      updatedAt: new Date().toISOString(),
    },
  ];
  saveWorkflowTemplates(withCustom);
  const loaded = loadWorkflowTemplates();
  assert.ok(loaded.some((t) => t.id === customId && !t.builtin));

  // Remove custom template and verify builtin templates remain intact
  const afterDelete = loaded.filter((t) => t.id !== customId);
  saveWorkflowTemplates(afterDelete);
  const finalList = loadWorkflowTemplates();
  assert.equal(finalList.some((t) => t.id === customId), false);
  assert.equal(finalList.filter((t) => t.builtin).length, initial.filter((t) => t.builtin).length);
});

test('workflow launched from canvas with file attachment forwards attachment content to nodes', async () => {
  const executor = new WorkflowEngine();
  saveProviders([fakeProvider('m1', 'ok', 'ReadDoc')]);
  const wf: WorkflowDefinition = {
    id: 'wf_attach_e2e',
    name: 'Attachment Flow',
    description: '',
    nodes: [
      reqNode(),
      node('step_1', 'llm', ['user_requirement'], { title: '分析文档', providerId: 'm1' }),
    ],
    edges: [{ id: 'e1', source: 'user_requirement', target: 'step_1' }],
  };
  const room = executor.createAndStartRun({
    repoPath: tmpRoot,
    executionMode: 'real',
    startWorkflow: false,
  });

  await executor.sendChatMessage(room.id, {
    mode: 'workflow',
    content: '',
    workflow: wf,
    attachments: [
      {
        id: 'att_1',
        name: 'brief.md',
        size: 128,
        mimeType: 'text/markdown',
        textContent: '# 项目需求\n请实现多模型附件工作流。',
      },
    ],
  });

  const finished = await waitForRun(
    () => executor.getRun(room.id),
    (r) => r.status === 'completed' || r.status === 'failed',
  );
  assert.equal(finished.status, 'completed');
  assert.match(finished.requirement, /brief\.md/);
  assert.match(finished.requirement, /多模型附件工作流/);
  assert.equal(finished.nodes.step_1?.status, 'completed');
});
