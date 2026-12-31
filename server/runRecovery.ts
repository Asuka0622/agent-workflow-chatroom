import type { WorkflowRun, RunEvent } from '../shared/types.js';

const review = '服务重启，执行结果未知。请先核对工作区、外部操作和已生成的产物；确认可重复执行后再点「从此重跑」。';

/** Reconcile persisted markers only. Opening or listing rooms must never start a scheduler,
 * contact a provider, apply edits, or guess that an interrupted side effect did not happen.
 */
export function recoverInterruptedRun(run: WorkflowRun): Pick<RunEvent, 'type' | 'message'> | undefined {
  let replies = 0;
  for (const message of run.messages) {
    if (message.status !== 'streaming') continue;
    replies++;
    message.status = 'error';
    delete message.wakePrompt;
    delete message.bridgeTaskId;
    delete message.bridgeDirectPrompt;
    delete message.waitingMember;
    const partial = message.liveText?.trim() || '';
    if (!message.content?.trim()) message.content = partial || '（服务重启前回复未完成）';
    message.logs = [...(message.logs || []), '服务重启，未自动重发。请核对已有结果后再手动发送。'];
  }

  const states = Object.values(run.nodes);
  const interrupted = states.filter(s => s.status === 'running' || s.status === 'queued');
  const now = new Date().toISOString();
  for (const state of interrupted) {
    const queued = state.status === 'queued';
    state.status = queued ? 'idle' : 'failed';
    const reason = queued ? '服务重启前此节点尚在排队，未执行。' : review;
    if (!queued) {
      state.finishedAt = now;
      state.error = reason;
    }
    if (state.activity) state.activity.waitingForMember = false;
    state.logs.push(reason);
  }

  const latestLifecycle = run.events.slice().reverse().find(e =>
    ['run_started', 'run_aborted', 'run_failed', 'run_completed'].includes(e.type));
  const lostWorkflow = interrupted.length > 0 ||
    (run.status === 'running' && latestLifecycle?.type === 'run_started');
  const busy = run.status === 'running';
  if (!busy && !interrupted.length && !replies) return;
  if (busy || interrupted.length) {
    if (states.some(s => s.status === 'failed')) run.status = 'failed';
    else if (states.some(s => s.status === 'waiting_approval')) run.status = 'waiting_approval';
    else if (lostWorkflow && states.length && states.every(s => s.status === 'completed' || s.status === 'skipped')) run.status = 'completed';
    else run.status = lostWorkflow ? 'failed' : 'idle';
  }
  const message = `服务重启后已恢复记录：${interrupted.length} 个执行中或排队的节点，${replies} 条未完成的回复。没有自动重放。请核对产物，再手动重跑节点或重发消息。`;
  const type = run.status === 'failed' ? 'run_failed' : run.status === 'completed'
    ? 'run_completed' : run.status === 'waiting_approval' ? 'node_waiting' : 'chat_interrupted';
  return { type, message };
}
