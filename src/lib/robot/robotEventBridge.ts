import { emitRobotLifecycleEvent } from '@/lib/robotStateMachine';

export type WorkModeRobotEvent =
  | 'BUILD_STARTED'
  | 'REFINE_STARTED'
  | 'PREVIEW_READY'
  | 'BUILD_FAILED'
  | 'BUILD_CANCELLED'
  | (string & {});

/**
 * Maps Work Mode build lifecycle events onto Deku AI's canonical robot state machine.
 */
export function publishRobotLifecycleEvent(
  eventType: WorkModeRobotEvent,
  payload?: Record<string, unknown>,
): void {
  const projectId = typeof payload?.projectId === 'string' ? payload.projectId : undefined;
  const reason = typeof payload?.reason === 'string' ? payload.reason : undefined;

  switch (eventType) {
    case 'BUILD_STARTED':
      emitRobotLifecycleEvent({
        type: 'TOOL_STARTED',
        requestId: projectId,
        detail: 'Building project...',
      });
      return;
    case 'REFINE_STARTED':
      emitRobotLifecycleEvent({
        type: 'TOOL_STARTED',
        requestId: projectId,
        detail: reason || 'Refining project...',
      });
      return;
    case 'PREVIEW_READY':
      emitRobotLifecycleEvent({
        type: 'TASK_SUCCEEDED',
        requestId: projectId,
        detail: 'Project preview is live!',
      });
      return;
    case 'BUILD_FAILED':
      emitRobotLifecycleEvent({
        type: 'TASK_FAILED',
        requestId: projectId,
        detail: reason || 'Project build failed.',
      });
      return;
    case 'BUILD_CANCELLED':
      emitRobotLifecycleEvent({
        type: 'TASK_CANCELLED',
        requestId: projectId,
      });
      return;
    default:
      emitRobotLifecycleEvent({
        type: 'USER_ACTIVITY',
        requestId: projectId,
        detail: reason,
      });
  }
}
