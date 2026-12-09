import { useCallback, useState } from 'react';
import { useRobotSnapshot } from '@/hooks/useRobotLifecycle';
import type { RobotVisualState } from '@/lib/robot/types';

export type RobotState = RobotVisualState;
export type RobotEvent =
  | 'USER_TYPING'
  | 'USER_SUBMITTED'
  | 'AI_GENERATION_STARTED'
  | 'AI_GENERATION_ENDED'
  | 'AI_GENERATION_CANCELLED'
  | 'SEARCH_STARTED'
  | 'SEARCH_ENDED'
  | 'TOOL_STARTED'
  | 'TOOL_COMPLETED'
  | 'VOICE_LISTENING_STARTED'
  | 'VOICE_LISTENING_STOPPED'
  | 'VOICE_PLAYBACK_STARTED'
  | 'VOICE_PLAYBACK_ENDED'
  | 'VOICE_PLAYBACK_FAILED'
  | 'TASK_SUCCEEDED'
  | 'TASK_FAILED'
  | 'USER_ACTIVITY'
  | 'INACTIVITY_TIMEOUT';

type Activity = 'thinking' | 'searching' | 'listening' | 'speaking' | 'working' | null;

/**
 * Pure compatibility resolver retained for callers/tests that need to map a
 * simple activity matrix to a renderer state. The live application uses the
 * richer lifecycle reducer in `src/lib/robot/robotStateMachine.ts`.
 */
export function resolveRobotState(input: {
  error: boolean;
  activity: Activity;
  happy: boolean;
  sleeping: boolean;
}): RobotState {
  if (input.activity === 'speaking') return 'speaking';
  if (input.error) return 'error';
  if (input.activity === 'listening') return 'listening';
  if (input.activity === 'working') return 'working';
  if (input.activity === 'searching') return 'searching';
  if (input.activity === 'thinking') return 'thinking';
  if (input.happy) return 'happy';
  return input.sleeping ? 'sleeping' : 'idle';
}

/**
 * @deprecated Use `useRobotSnapshot()` / `dispatchRobotEvent()` from
 * `@/hooks/useRobotLifecycle`. Kept as a thin adapter for existing imports.
 */
export function useRobotStateController(_inactivityMs = 60_000) {
  const snapshot = useRobotSnapshot();
  const [draft, setDraft] = useState('');

  const onDraftChange = useCallback((value: string) => {
    setDraft(value);
    if (value.length > 0) emitRobotEvent('USER_TYPING');
    else emitRobotEvent('USER_ACTIVITY');
  }, []);

  return {
    state: snapshot.visual,
    phase: snapshot.phase,
    snapshot,
    draft,
    onDraftChange,
    dispatch: emitRobotEvent,
  };
}

/**
 * Compatibility emitter. Events are consumed by the centralized lifecycle
 * bridge, which owns every visual transition.
 */
export function emitRobotEvent(event: RobotEvent) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('manus_robot_event', { detail: event }));
  }
}
