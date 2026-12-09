import type {
  RobotEvent,
  RobotPhase,
  RobotReducerContext,
  RobotSnapshot,
  RobotVisualState,
  RobotWorkMode,
} from './types';

export const DEFAULT_ROBOT_CONTEXT = {
  sleepAfterMs: 120_000,
  successHoldMs: 2_600,
  cancelledHoldMs: 1_800,
  errorHoldMs: 7_000,
};

export function createRobotSnapshot(
  now = Date.now(),
  mode: RobotWorkMode = 'chat',
  context: Pick<RobotReducerContext, 'sleepAfterMs'> = DEFAULT_ROBOT_CONTEXT,
): RobotSnapshot {
  return {
    phase: 'IDLE',
    visual: 'idle',
    previousPhase: 'IDLE',
    mode,
    requestId: null,
    requestActive: false,
    hasFirstToken: false,
    searchCount: 0,
    toolCount: 0,
    listening: false,
    speaking: false,
    welcomeActive: false,
    welcomePlayed: false,
    lastError: null,
    successUntil: null,
    cancelledUntil: null,
    errorUntil: null,
    sleepAt: now + context.sleepAfterMs,
    lastActivityAt: now,
    updatedAt: now,
    revision: 0,
  };
}

function sanitizeReason(reason?: string): string {
  if (typeof reason !== 'string') return 'Something went wrong while generating a response.';
  const clean = reason.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Something went wrong while generating a response.';
  return clean.slice(0, 240);
}

function isTransientActive(state: RobotSnapshot, now: number): boolean {
  return (
    (state.successUntil !== null && state.successUntil > now) ||
    (state.cancelledUntil !== null && state.cancelledUntil > now) ||
    (state.errorUntil !== null && state.errorUntil > now)
  );
}

/** Derives the application phase and the renderer state from the reducer flags. */
export function deriveRobotPhase(state: RobotSnapshot, now: number): {
  phase: RobotPhase;
  visual: RobotVisualState;
} {
  if (state.listening) return { phase: 'LISTENING', visual: 'listening' };
  if (state.speaking) return { phase: 'SPEAKING', visual: 'speaking' };

  if (state.errorUntil !== null && state.errorUntil > now) {
    return { phase: 'ERROR', visual: 'error' };
  }

  if (state.requestActive) {
    if (state.searchCount > 0) return { phase: 'SEARCHING', visual: 'searching' };
    if (state.hasFirstToken) return { phase: 'GENERATING', visual: 'working' };
    return {
      phase: 'THINKING',
      visual: state.toolCount > 0 && state.mode === 'work' ? 'working' : 'thinking',
    };
  }

  if (state.searchCount > 0) return { phase: 'SEARCHING', visual: 'searching' };

  if (state.welcomeActive) return { phase: 'WELCOME', visual: 'happy' };

  if (state.successUntil !== null && state.successUntil > now) {
    return { phase: 'SUCCESS', visual: 'happy' };
  }

  if (state.cancelledUntil !== null && state.cancelledUntil > now) {
    return { phase: 'CANCELLED', visual: 'idle' };
  }

  if (state.sleepAt !== null && now >= state.sleepAt && !isTransientActive(state, now)) {
    return { phase: 'IDLE', visual: 'sleeping' };
  }

  return { phase: 'IDLE', visual: 'idle' };
}

function clearTransient(state: RobotSnapshot): RobotSnapshot {
  return {
    ...state,
    successUntil: null,
    cancelledUntil: null,
    errorUntil: null,
    lastError: null,
  };
}

function withDerived(state: RobotSnapshot, now: number): RobotSnapshot {
  const derived = deriveRobotPhase(state, now);
  if (derived.phase === state.phase && derived.visual === state.visual) return state;
  return {
    ...state,
    previousPhase: state.phase,
    phase: derived.phase,
    visual: derived.visual,
    updatedAt: now,
    revision: state.revision + 1,
  };
}

/**
 * Pure robot reducer. Every branch is guarded against duplicate/late events so
 * the double dispatch of `TASK_SUCCEEDED` and `manus_stream_done` (or a late
 * search-completion after an error) cannot produce conflicting animations.
 */
export function reduceRobotEvent(
  state: RobotSnapshot,
  event: RobotEvent,
  context: RobotReducerContext,
): RobotSnapshot {
  const now = typeof event.timestamp === 'number' ? event.timestamp : context.now;
  const isTick = event.type === 'TICK';
  let next: RobotSnapshot = isTick
    ? state
    : {
        ...state,
        lastActivityAt: now,
        updatedAt: now,
        sleepAt: now + context.sleepAfterMs,
        ...(event.mode ? { mode: event.mode } : {}),
      };

  switch (event.type) {
    case 'RESET': {
      const reset = createRobotSnapshot(now, state.mode, context);
      return withDerived(
        {
          ...reset,
          welcomePlayed: state.welcomePlayed,
          revision: state.revision,
        },
        now,
      );
    }

    case 'MODE_CHANGED': {
      const mode = event.mode || 'chat';
      if (mode === state.mode) return state;
      next = { ...next, mode };
      // A mode switch is a view change, not a conversation event. Only clear
      // ephemeral search/tool counters when no request is actually running.
      if (!state.requestActive) {
        next = { ...next, searchCount: 0, toolCount: 0 };
      }
      break;
    }

    case 'REQUEST_SUBMITTED':
    case 'RETRY_STARTED': {
      next = clearTransient({
        ...next,
        requestActive: true,
        hasFirstToken: false,
        requestId: event.requestId || null,
        searchCount: 0,
        toolCount: 0,
        listening: false,
        speaking: false,
        welcomeActive: false,
      });
      break;
    }

    case 'GENERATION_STARTED': {
      // Repeated starts for the same request must not reset a streaming phase.
      if (state.requestActive && state.requestId && event.requestId === state.requestId) {
        return state;
      }
      next = clearTransient({
        ...next,
        requestActive: true,
        hasFirstToken: false,
        requestId: event.requestId || state.requestId || null,
        speaking: state.listening ? state.speaking : false,
      });
      break;
    }

    case 'GENERATION_DELTA': {
      if (state.requestActive && state.hasFirstToken && state.requestId === (event.requestId || state.requestId)) {
        return state;
      }
      next = clearTransient({
        ...next,
        requestActive: true,
        hasFirstToken: true,
        requestId: event.requestId || state.requestId || null,
        // The first visible token means research/tool work is done for this
        // turn. Clearing the counters prevents a missed tool-completion event
        // from pinning the robot in SEARCHING while text streams.
        searchCount: 0,
        toolCount: 0,
      });
      break;
    }

    case 'GENERATION_COMPLETED': {
      // Deduplicate completion signals that arrive for an already-finished turn.
      if (!state.requestActive) {
        if (state.successUntil !== null && state.successUntil > now) return state;
        if (state.cancelledUntil !== null && state.cancelledUntil > now) return state;
        if (state.phase === 'IDLE' && state.successUntil === null && state.lastError === null) {
          // No turn was running and there is nothing to celebrate.
          return state;
        }
      }
      next = {
        ...next,
        requestActive: false,
        hasFirstToken: false,
        requestId: null,
        searchCount: 0,
        toolCount: 0,
        successUntil: now + context.successHoldMs,
        cancelledUntil: null,
        errorUntil: null,
        lastError: null,
      };
      break;
    }

    case 'GENERATION_FAILED': {
      next = {
        ...next,
        requestActive: false,
        hasFirstToken: false,
        requestId: null,
        searchCount: 0,
        toolCount: 0,
        listening: false,
        speaking: false,
        successUntil: null,
        cancelledUntil: null,
        errorUntil: now + context.errorHoldMs,
        lastError: sanitizeReason(event.reason),
      };
      break;
    }

    case 'GENERATION_CANCELLED': {
      next = {
        ...next,
        requestActive: false,
        hasFirstToken: false,
        requestId: null,
        searchCount: 0,
        toolCount: 0,
        listening: false,
        speaking: false,
        successUntil: null,
        errorUntil: null,
        lastError: null,
        cancelledUntil: now + context.cancelledHoldMs,
      };
      break;
    }

    case 'SEARCH_STARTED': {
      next = clearTransient({
        ...next,
        searchCount: state.searchCount + 1,
      });
      break;
    }

    case 'SEARCH_ENDED': {
      if (state.searchCount <= 0) return state;
      next = { ...next, searchCount: Math.max(0, state.searchCount - 1) };
      break;
    }

    case 'TOOL_STARTED': {
      next = clearTransient({
        ...next,
        toolCount: state.toolCount + 1,
      });
      break;
    }

    case 'TOOL_COMPLETED':
    case 'TOOL_FAILED': {
      if (state.toolCount <= 0) return state;
      next = { ...next, toolCount: Math.max(0, state.toolCount - 1) };
      break;
    }

    case 'VOICE_LISTENING_STARTED': {
      next = clearTransient({
        ...next,
        listening: true,
        speaking: false,
        welcomeActive: false,
      });
      break;
    }

    case 'VOICE_LISTENING_STOPPED': {
      if (!state.listening) return state;
      next = { ...next, listening: false };
      break;
    }

    case 'SPEECH_STARTED': {
      if (state.speaking) return state;
      next = { ...next, speaking: true, listening: false };
      break;
    }

    case 'SPEECH_ENDED':
    case 'SPEECH_FAILED': {
      if (!state.speaking) return state;
      next = { ...next, speaking: false };
      break;
    }

    case 'WELCOME_STARTED': {
      if (state.welcomePlayed && !state.welcomeActive) return state;
      next = clearTransient({
        ...next,
        welcomeActive: true,
        requestActive: false,
        searchCount: 0,
        toolCount: 0,
      });
      break;
    }

    case 'WELCOME_COMPLETED': {
      if (!state.welcomeActive) {
        return state.welcomePlayed ? state : { ...state, welcomePlayed: true, revision: state.revision + 1 };
      }
      next = { ...next, welcomeActive: false, welcomePlayed: true };
      break;
    }

    case 'USER_ACTIVITY': {
      if (state.visual === 'sleeping') {
        next = { ...next, sleepAt: now + context.sleepAfterMs };
      }
      // Activity must not dismiss an error or a success celebration; those are
      // driven by real lifecycle events, not by pointer movement.
      return withDerived(next, now);
    }

    case 'INACTIVITY': {
      if (state.requestActive || state.listening || state.speaking || state.welcomeActive) return state;
      if (isTransientActive(state, now)) return state;
      next = { ...next, sleepAt: Math.min(state.sleepAt ?? now, now) };
      break;
    }

    case 'TICK': {
      next = { ...state };
      if (state.errorUntil !== null && state.errorUntil <= now) {
        next = { ...next, errorUntil: null, lastError: null };
      }
      if (state.successUntil !== null && state.successUntil <= now) {
        next = { ...next, successUntil: null };
      }
      if (state.cancelledUntil !== null && state.cancelledUntil <= now) {
        next = { ...next, cancelledUntil: null };
      }
      break;
    }

    default:
      return state;
  }

  return withDerived(next, now);
}

/** UI-relevant comparison used to suppress re-renders on timestamps only. */
export function robotSnapshotsEqualForUi(a: RobotSnapshot, b: RobotSnapshot): boolean {
  return (
    a.phase === b.phase &&
    a.visual === b.visual &&
    a.mode === b.mode &&
    a.requestId === b.requestId &&
    a.listening === b.listening &&
    a.speaking === b.speaking &&
    a.welcomeActive === b.welcomeActive &&
    a.welcomePlayed === b.welcomePlayed &&
    a.lastError === b.lastError
  );
}
