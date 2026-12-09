import type { RobotEvent, RobotSnapshot } from './types';
import { getRobotStore, type RobotLifecycleStore } from './robotStore';

export const ROBOT_WORK_EVENT = 'manus_work_project_event';
const ROBOT_DISPATCH_EVENT = 'manus_robot_dispatch';

type Cleanup = () => void;

let activeCleanup: Cleanup | null = null;
let activeStore: RobotLifecycleStore | null = null;
let attachCount = 0;

function readMode(): 'chat' | 'work' {
  try {
    return localStorage.getItem('manus_chat_work_mode') === 'work' ? 'work' : 'chat';
  } catch {
    return 'chat';
  }
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? (value as Record<string, any>) : {};
}

/**
 * Wires the real application lifecycle (SSE stream, task status, tool calls,
 * voice recognition, speech playback and Work Mode builds) into the robot
 * state machine. No component needs to invent loading states.
 */
export function attachRobotEventBridge(store: RobotLifecycleStore = getRobotStore()): Cleanup {
  if (typeof window === 'undefined') return () => {};

  if (activeCleanup && activeStore === store) {
    attachCount += 1;
    return () => {
      attachCount = Math.max(0, attachCount - 1);
      if (attachCount === 0 && activeCleanup) {
        activeCleanup();
        activeCleanup = null;
        activeStore = null;
      }
    };
  }

  activeCleanup?.();
  activeStore = store;
  attachCount = 1;

  let lastDeltaRequestId: string | null = null;
  let lastLegacyVisual: string | null = null;
  let suppressCompletionUntil = 0;

  const dispatch = (event: RobotEvent) => store.dispatch(event);

  const onLegacyRobotEvent = (raw: Event) => {
    const type = (raw as CustomEvent).detail;
    if (typeof type !== 'string') return;
    switch (type) {
      case 'USER_TYPING':
      case 'USER_ACTIVITY':
        dispatch({ type: 'USER_ACTIVITY' });
        break;
      case 'USER_SUBMITTED':
        dispatch({ type: 'REQUEST_SUBMITTED', mode: readMode() });
        break;
      case 'AI_GENERATION_STARTED':
        dispatch({ type: 'GENERATION_STARTED', mode: readMode() });
        break;
      case 'AI_GENERATION_ENDED':
        if (Date.now() >= suppressCompletionUntil) dispatch({ type: 'GENERATION_COMPLETED' });
        break;
      case 'AI_GENERATION_CANCELLED':
        suppressCompletionUntil = Date.now() + 5_000;
        dispatch({ type: 'GENERATION_CANCELLED' });
        break;
      case 'SEARCH_STARTED':
        dispatch({ type: 'SEARCH_STARTED', mode: readMode() });
        break;
      case 'SEARCH_ENDED':
        dispatch({ type: 'SEARCH_ENDED' });
        break;
      case 'TOOL_STARTED':
        dispatch({ type: 'TOOL_STARTED', mode: readMode() });
        break;
      case 'TOOL_COMPLETED':
        dispatch({ type: 'TOOL_COMPLETED' });
        break;
      case 'VOICE_LISTENING_STARTED':
        dispatch({ type: 'VOICE_LISTENING_STARTED' });
        break;
      case 'VOICE_LISTENING_STOPPED':
        dispatch({ type: 'VOICE_LISTENING_STOPPED' });
        break;
      case 'VOICE_PLAYBACK_STARTED':
        dispatch({ type: 'SPEECH_STARTED' });
        break;
      case 'VOICE_PLAYBACK_ENDED':
        dispatch({ type: 'SPEECH_ENDED' });
        break;
      case 'VOICE_PLAYBACK_FAILED':
        dispatch({ type: 'SPEECH_FAILED' });
        break;
      case 'TASK_SUCCEEDED':
        if (Date.now() >= suppressCompletionUntil) dispatch({ type: 'GENERATION_COMPLETED' });
        break;
      case 'TASK_FAILED':
        dispatch({ type: 'GENERATION_FAILED', reason: 'Something went wrong while generating a response.' });
        break;
      case 'INACTIVITY_TIMEOUT':
        dispatch({ type: 'INACTIVITY' });
        break;
      default:
        break;
    }
  };

  const onStreamStarted = (raw: Event) => {
    const detail = asRecord((raw as CustomEvent).detail);
    lastDeltaRequestId = typeof detail.requestId === 'string' ? detail.requestId : null;
    dispatch({
      type: 'GENERATION_STARTED',
      requestId: lastDeltaRequestId || undefined,
      mode: readMode(),
    });
  };

  const onStreamDelta = (raw: Event) => {
    const detail = asRecord((raw as CustomEvent).detail);
    const requestId = typeof detail.requestId === 'string' ? detail.requestId : null;
    if (requestId && lastDeltaRequestId === requestId) return;
    if (!requestId && lastDeltaRequestId === '__anon__') return;
    lastDeltaRequestId = requestId || '__anon__';
    dispatch({ type: 'GENERATION_DELTA', requestId: requestId || undefined });
  };

  const onStreamDone = (raw: Event) => {
    const detail = asRecord((raw as CustomEvent).detail);
    const requestId = typeof detail.requestId === 'string' ? detail.requestId : undefined;
    lastDeltaRequestId = null;
    if (Date.now() < suppressCompletionUntil) return;

    if (detail.finishReason === 'error') {
      dispatch({
        type: 'GENERATION_FAILED',
        requestId,
        reason: typeof detail.error === 'string' ? detail.error : 'The AI service could not finish this response.',
      });
    } else {
      dispatch({ type: 'GENERATION_COMPLETED', requestId });
    }
  };

  const onModeChanged = (raw: Event) => {
    const detail = (raw as CustomEvent).detail;
    const mode =
      typeof detail === 'string'
        ? detail === 'work'
          ? 'work'
          : 'chat'
        : detail?.mode === 'work'
          ? 'work'
          : readMode();
    dispatch({ type: 'MODE_CHANGED', mode });
  };

  const onWorkEvent = (raw: Event) => {
    const detail = asRecord((raw as CustomEvent).detail);
    const type = typeof detail.type === 'string' ? detail.type : '';
    switch (type) {
      case 'PLAN_READY':
      case 'BUILD_STARTED':
      case 'REFINE_STARTED':
        dispatch({ type: 'REQUEST_SUBMITTED', mode: 'work' });
        break;
      case 'PREVIEW_READY':
      case 'REFINE_COMPLETED':
        dispatch({ type: 'GENERATION_COMPLETED', mode: 'work' });
        break;
      case 'BUILD_FAILED':
        dispatch({
          type: 'GENERATION_FAILED',
          mode: 'work',
          reason: typeof detail.reason === 'string' ? detail.reason : 'The project build failed.',
        });
        break;
      case 'BUILD_CANCELLED':
        suppressCompletionUntil = Date.now() + 5_000;
        dispatch({ type: 'GENERATION_CANCELLED', mode: 'work' });
        break;
      default:
        break;
    }
  };

  const onExplicitDispatch = (raw: Event) => {
    const detail = (raw as CustomEvent).detail;
    if (typeof detail === 'string') {
      dispatch({ type: detail as RobotEvent['type'] });
    } else if (detail && typeof detail === 'object' && typeof detail.type === 'string') {
      dispatch(detail as RobotEvent);
    }
  };

  const onUserActivity = () => dispatch({ type: 'USER_ACTIVITY' });
  const onVisibility = () => store.handleVisibilityChange();

  const publish = (snapshot: RobotSnapshot) => {
    if (snapshot.visual !== lastLegacyVisual) {
      lastLegacyVisual = snapshot.visual;
      try {
        window.dispatchEvent(new CustomEvent('manus_robot_state_change', { detail: snapshot.visual }));
      } catch {
        // Non-fatal: legacy listeners are optional.
      }
    }
    try {
      window.dispatchEvent(new CustomEvent('manus_robot_lifecycle', { detail: snapshot }));
    } catch {
      // Non-fatal.
    }
  };

  const unsubscribeStore = store.subscribe(() => publish(store.getSnapshot()));
  publish(store.getSnapshot());

  window.addEventListener('manus_robot_event', onLegacyRobotEvent as EventListener);
  window.addEventListener('manus_stream_started', onStreamStarted);
  window.addEventListener('manus_stream_delta', onStreamDelta);
  window.addEventListener('manus_stream_done', onStreamDone);
  window.addEventListener('manus_mode_changed', onModeChanged as EventListener);
  window.addEventListener(ROBOT_WORK_EVENT, onWorkEvent as EventListener);
  window.addEventListener(ROBOT_DISPATCH_EVENT, onExplicitDispatch as EventListener);
  window.addEventListener('pointerdown', onUserActivity, { passive: true });
  window.addEventListener('keydown', onUserActivity, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);

  const cleanup = () => {
    unsubscribeStore();
    window.removeEventListener('manus_robot_event', onLegacyRobotEvent as EventListener);
    window.removeEventListener('manus_stream_started', onStreamStarted);
    window.removeEventListener('manus_stream_delta', onStreamDelta);
    window.removeEventListener('manus_stream_done', onStreamDone);
    window.removeEventListener('manus_mode_changed', onModeChanged as EventListener);
    window.removeEventListener(ROBOT_WORK_EVENT, onWorkEvent as EventListener);
    window.removeEventListener(ROBOT_DISPATCH_EVENT, onExplicitDispatch as EventListener);
    window.removeEventListener('pointerdown', onUserActivity);
    window.removeEventListener('keydown', onUserActivity);
    document.removeEventListener('visibilitychange', onVisibility);
  };

  activeCleanup = cleanup;
  return () => {
    attachCount = Math.max(0, attachCount - 1);
    if (attachCount === 0 && activeCleanup) {
      activeCleanup();
      activeCleanup = null;
      activeStore = null;
    }
  };
}

/** Typed helper used by feature modules (Work Mode, voice, etc.). */
export function publishRobotLifecycleEvent(type: string, detail: Record<string, unknown> = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ROBOT_WORK_EVENT, { detail: { type, ...detail } }));
}
