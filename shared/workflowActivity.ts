export interface TaskProgressCount {
  completed: number;
  total: number;
}

export interface AgentProgressReport {
  taskId?: string;
  message: string;
  count?: TaskProgressCount;
}

export interface WorkflowNodeActivity {
  updatedAt: string;
  memberName?: string;
  waitingForMember?: boolean;
  count?: TaskProgressCount;
}

export function readAgentProgressReport(input: Record<string, unknown>): AgentProgressReport {
  const taskId = typeof input.taskId === 'string' ? input.taskId.trim() || undefined : undefined;
  if (input.taskId !== undefined && !taskId) throw new Error('请提供有效的任务 ID');
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  const { completed, total } = input;
  if (completed === undefined && total === undefined) {
    if (taskId && !message) throw new Error('请填写文字进展或实际完成量');
    return { taskId, message };
  }
  if (!taskId) throw new Error('上报完成量时请附上本次任务 ID');
  if (typeof completed !== 'number' || typeof total !== 'number' ||
    !Number.isSafeInteger(completed) || !Number.isSafeInteger(total) ||
    total <= 0 || completed < 0 || completed > total) {
    throw new Error('请填写有效的完成量和总量，完成量须在零与总量之间');
  }
  return { taskId, message, count: { completed, total } };
}
