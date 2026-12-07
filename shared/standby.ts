import type { AgentTask } from './types.js';

export const STANDBY_HEARTBEAT_SECONDS = 15;

export interface StandbyResult {
  task: AgentTask | null;
  timeout: boolean;
  stopped?: boolean;
  reason?: string;
}

export interface StandbyResponse extends StandbyResult {
  keepStandby: boolean;
  action: 'handle_task' | 'stop' | 'continue_wait';
}

export function standbyResponse(result: StandbyResult): StandbyResponse {
  return {
    ...result,
    keepStandby: !result.stopped,
    action: result.task ? 'handle_task' : result.stopped ? 'stop' : 'continue_wait',
  };
}

export function standbyCommand(origin: string, agentId?: string): string {
  const member = agentId ? ' ' + JSON.stringify(agentId) : '';
  return `chatroom wait${member} --url ${JSON.stringify(origin)} --continuous --heartbeat ${STANDBY_HEARTBEAT_SECONDS} --json`;
}
