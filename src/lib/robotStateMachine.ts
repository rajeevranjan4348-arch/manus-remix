import type { RobotHeadState } from './robotAnimationEngine';

/**
 * Canonical Deku AI Robot Lifecycle States
 */
export type RobotLifecycleState =
  | 'IDLE'
  | 'WELCOME'
  | 'LISTENING'
  | 'THINKING'
  | 'SEARCHING'
  | 'GENERATING'
  | 'SPEAKING'
  | 'SUCCESS'
  | 'ERROR'
  | 'CANCELLED';

/**
 * Rich reusable expression & animation library (18 distinct animations)
 */
export type RobotExpressionName =
  | 'wakeup'
  | 'greeting'
  | 'blinking'
  | 'happy'
  | 'thinking'
  | 'confused'
  | 'curious'
  | 'listening'
  | 'speaking'
  | 'searching'
  | 'success'
  | 'error'
  | 'warning'
  | 'sleep'
  | 'celebration'
  | 'head_tilt'
  | 'eye_tracking'
  | 'reaction';

export type RobotLifecycleEventType =
  | 'APP_OPENED'
  | 'NEW_CHAT_STARTED'
  | 'WELCOME_COMPLETED'
  | 'USER_TYPING'
  | 'USER_SUBMITTED'
  | 'RETRY_REQUESTED'
  | 'SEARCH_STARTED'
  | 'SEARCH_ENDED'
  | 'TOOL_STARTED'
  | 'TOOL_COMPLETED'
  | 'GENERATING_STARTED'
  | 'STREAM_TOKEN_RECEIVED'
  | 'TASK_SUCCEEDED'
  | 'TASK_FAILED'
  | 'TASK_CANCELLED'
  | 'NETWORK_OFFLINE'
  | 'NETWORK_ONLINE'
  | 'VOICE_LISTENING_STARTED'
  | 'VOICE_LISTENING_STOPPED'
  | 'VOICE_PLAYBACK_STARTED'
  | 'VOICE_PLAYBACK_ENDED'
  | 'ROUTE_CHANGED'
  | 'USER_REACTION'
  | 'USER_ACTIVITY'
  | 'INACTIVITY_TIMEOUT'
  | 'RESET_TO_IDLE';

export interface RobotLifecycleEventPayload {
  type: RobotLifecycleEventType;
  requestId?: string | number;
  detail?: string;
  expression?: RobotExpressionName;
  userText?: string;
  route?: string;
  timestamp?: number;
}

export interface RobotExpressionConfig {
  name: RobotExpressionName;
  headState: RobotHeadState;
  cssClass: string;
  intensity: 'subtle' | 'moderate' | 'expressive';
  hasParticles?: 'thinking' | 'searching' | 'celebration';
  hasScanBeam?: boolean;
  hasSoundWave?: 'listening' | 'speaking';
  hasWarningGlow?: boolean;
}

/**
 * Complete registry of all 18 reusable Deku robot expressions & animation mappings.
 */
export const ROBOT_EXPRESSION_LIBRARY: Record<RobotExpressionName, RobotExpressionConfig> = {
  wakeup: {
    name: 'wakeup',
    headState: 'idle',
    cssClass: 'deku-robot-anim-wakeup',
    intensity: 'expressive',
  },
  greeting: {
    name: 'greeting',
    headState: 'happy',
    cssClass: 'deku-robot-anim-greeting',
    intensity: 'expressive',
  },
  blinking: {
    name: 'blinking',
    headState: 'idle',
    cssClass: 'deku-robot-anim-blinking',
    intensity: 'subtle',
  },
  happy: {
    name: 'happy',
    headState: 'happy',
    cssClass: 'deku-robot-anim-happy',
    intensity: 'moderate',
  },
  thinking: {
    name: 'thinking',
    headState: 'thinking',
    cssClass: 'deku-robot-anim-thinking',
    intensity: 'moderate',
    hasParticles: 'thinking',
  },
  confused: {
    name: 'confused',
    headState: 'thinking',
    cssClass: 'deku-robot-anim-confused',
    intensity: 'moderate',
  },
  curious: {
    name: 'curious',
    headState: 'searching',
    cssClass: 'deku-robot-anim-curious',
    intensity: 'subtle',
  },
  listening: {
    name: 'listening',
    headState: 'listening',
    cssClass: 'deku-robot-anim-listening',
    intensity: 'moderate',
    hasSoundWave: 'listening',
  },
  speaking: {
    name: 'speaking',
    headState: 'speaking',
    cssClass: 'deku-robot-anim-speaking',
    intensity: 'moderate',
    hasSoundWave: 'speaking',
  },
  searching: {
    name: 'searching',
    headState: 'searching',
    cssClass: 'deku-robot-anim-searching',
    intensity: 'moderate',
    hasParticles: 'searching',
    hasScanBeam: true,
  },
  success: {
    name: 'success',
    headState: 'happy',
    cssClass: 'deku-robot-anim-success',
    intensity: 'expressive',
    hasParticles: 'celebration',
  },
  error: {
    name: 'error',
    headState: 'error',
    cssClass: 'deku-robot-anim-error',
    intensity: 'moderate',
    hasWarningGlow: true,
  },
  warning: {
    name: 'warning',
    headState: 'error',
    cssClass: 'deku-robot-anim-warning',
    intensity: 'moderate',
    hasWarningGlow: true,
  },
  sleep: {
    name: 'sleep',
    headState: 'sleeping',
    cssClass: 'deku-robot-anim-sleep',
    intensity: 'subtle',
  },
  celebration: {
    name: 'celebration',
    headState: 'happy',
    cssClass: 'deku-robot-anim-celebration',
    intensity: 'expressive',
    hasParticles: 'celebration',
  },
  head_tilt: {
    name: 'head_tilt',
    headState: 'thinking',
    cssClass: 'deku-robot-anim-head-tilt',
    intensity: 'subtle',
  },
  eye_tracking: {
    name: 'eye_tracking',
    headState: 'idle',
    cssClass: 'deku-robot-anim-eye-tracking',
    intensity: 'subtle',
  },
  reaction: {
    name: 'reaction',
    headState: 'happy',
    cssClass: 'deku-robot-anim-reaction',
    intensity: 'moderate',
  },
};

export interface RobotMachineSnapshot {
  state: RobotLifecycleState;
  previousState: RobotLifecycleState;
  expression: RobotExpressionName;
  headState: RobotHeadState;
  activeRequestId: string | null;
  lastCompletedRequestId: string | null;
  lastErrorRequestId: string | null;
  statusDetail: string | null;
  lastUserText: string;
  isOffline: boolean;
  transitionCount: number;
  updatedAt: number;
}

export const INITIAL_ROBOT_MACHINE_SNAPSHOT: RobotMachineSnapshot = {
  state: 'IDLE',
  previousState: 'IDLE',
  expression: 'blinking',
  headState: 'idle',
  activeRequestId: null,
  lastCompletedRequestId: null,
  lastErrorRequestId: null,
  statusDetail: null,
  lastUserText: '',
  isOffline: false,
  transitionCount: 0,
  updatedAt: 0,
};

/**
 * Maps canonical RobotLifecycleState to default visual expression and native RobotHeadState.
 */
export function resolveExpressionForState(
  state: RobotLifecycleState,
  override?: RobotExpressionName
): RobotExpressionConfig {
  if (override && ROBOT_EXPRESSION_LIBRARY[override]) {
    return ROBOT_EXPRESSION_LIBRARY[override];
  }
  switch (state) {
    case 'WELCOME':
      return ROBOT_EXPRESSION_LIBRARY.greeting;
    case 'LISTENING':
      return ROBOT_EXPRESSION_LIBRARY.listening;
    case 'THINKING':
      return ROBOT_EXPRESSION_LIBRARY.thinking;
    case 'SEARCHING':
      return ROBOT_EXPRESSION_LIBRARY.searching;
    case 'GENERATING':
      return {
        ...ROBOT_EXPRESSION_LIBRARY.thinking,
        name: 'curious',
        headState: 'working',
        cssClass: 'deku-robot-anim-generating',
        hasParticles: undefined,
      };
    case 'SPEAKING':
      return ROBOT_EXPRESSION_LIBRARY.speaking;
    case 'SUCCESS':
      return ROBOT_EXPRESSION_LIBRARY.celebration;
    case 'ERROR':
      return ROBOT_EXPRESSION_LIBRARY.error;
    case 'CANCELLED':
      return ROBOT_EXPRESSION_LIBRARY.head_tilt;
    case 'IDLE':
    default:
      return ROBOT_EXPRESSION_LIBRARY.blinking;
  }
}

export function mapLifecycleStateToHeadState(
  state: RobotLifecycleState,
  expression?: RobotExpressionName
): RobotHeadState {
  if (expression && ROBOT_EXPRESSION_LIBRARY[expression]) {
    if (state === 'GENERATING') return 'working';
    if (state === 'CANCELLED') return 'idle';
    return ROBOT_EXPRESSION_LIBRARY[expression].headState;
  }
  return resolveExpressionForState(state).headState;
}

function normalizeRequestId(reqId?: string | number): string | null {
  if (reqId === undefined || reqId === null || reqId === '') return null;
  return String(reqId);
}

/**
 * Pure deterministic reducer for the centralized Deku AI Robot State Machine.
 * Prevents conflicting transitions and duplicate celebration/error triggers for the same requestId.
 */
export function transitionRobotStateMachine(
  current: RobotMachineSnapshot,
  payload: RobotLifecycleEventPayload
): RobotMachineSnapshot {
  const now = payload.timestamp ?? Date.now();
  const reqId = normalizeRequestId(payload.requestId);
  const nextUserText = payload.userText?.trim() ? payload.userText.trim() : current.lastUserText;

  const commit = (
    nextState: RobotLifecycleState,
    expression?: RobotExpressionName,
    extra: Partial<RobotMachineSnapshot> = {}
  ): RobotMachineSnapshot => {
    const exprCfg = resolveExpressionForState(nextState, expression);
    const resolvedHeadState =
      nextState === 'GENERATING'
        ? 'working'
        : nextState === 'CANCELLED'
          ? 'idle'
          : exprCfg.headState;

    const unchanged =
      current.state === nextState &&
      current.expression === exprCfg.name &&
      current.statusDetail === (extra.statusDetail !== undefined ? extra.statusDetail : current.statusDetail) &&
      current.isOffline === (extra.isOffline !== undefined ? extra.isOffline : current.isOffline);

    if (unchanged && Object.keys(extra).length === 0) {
      return current;
    }

    return {
      ...current,
      ...extra,
      previousState: current.state !== nextState ? current.state : current.previousState,
      state: nextState,
      expression: exprCfg.name,
      headState: resolvedHeadState,
      lastUserText: nextUserText,
      transitionCount: current.transitionCount + 1,
      updatedAt: now,
    };
  };

  switch (payload.type) {
    case 'APP_OPENED':
    case 'NEW_CHAT_STARTED': {
      // Never interrupt active voice or AI execution with a welcome animation
      if (
        current.state === 'THINKING' ||
        current.state === 'SEARCHING' ||
        current.state === 'GENERATING' ||
        current.state === 'LISTENING' ||
        current.state === 'SPEAKING'
      ) {
        return current;
      }
      return commit('WELCOME', payload.expression || 'wakeup', {
        statusDetail: payload.detail ?? null,
      });
    }

    case 'WELCOME_COMPLETED': {
      if (current.state !== 'WELCOME') return current;
      return commit('IDLE', 'blinking', { statusDetail: null });
    }

    case 'USER_TYPING': {
      if (
        current.state === 'THINKING' ||
        current.state === 'SEARCHING' ||
        current.state === 'GENERATING' ||
        current.state === 'LISTENING' ||
        current.state === 'SPEAKING'
      ) {
        return current;
      }
      const clean = (payload.userText || '').trim().toLowerCase();
      let expr: RobotExpressionName = 'curious';
      if (/\b(hi|hello|hey|namaste|thanks|thank you|awesome|great|kaise|shukriya)\b/.test(clean)) {
        expr = 'happy';
      } else if (/\b(search|find|latest|news|research|who is|kya hai|khojo)\b/.test(clean)) {
        expr = 'searching';
      } else if (clean.length > 0) {
        expr = 'head_tilt';
      }
      return commit('IDLE', expr, { statusDetail: null });
    }

    case 'USER_SUBMITTED':
    case 'RETRY_REQUESTED': {
      return commit('THINKING', 'thinking', {
        activeRequestId: reqId ?? `req_${now}`,
        statusDetail: payload.detail ?? null,
        isOffline: false,
      });
    }

    case 'SEARCH_STARTED': {
      if (reqId && current.activeRequestId && reqId !== current.activeRequestId) {
        return current;
      }
      if (current.state === 'LISTENING' || current.state === 'SPEAKING') {
        return current;
      }
      return commit('SEARCHING', 'searching', {
        activeRequestId: reqId ?? current.activeRequestId,
        statusDetail: payload.detail ?? null,
      });
    }

    case 'SEARCH_ENDED': {
      if (current.state !== 'SEARCHING') return current;
      return commit('THINKING', 'thinking', { statusDetail: payload.detail ?? null });
    }

    case 'TOOL_STARTED': {
      if (current.state === 'LISTENING' || current.state === 'SPEAKING') return current;
      const detailLower = (payload.detail || '').toLowerCase();
      if (
        detailLower.includes('search') ||
        detailLower.includes('research') ||
        detailLower.includes('fetch') ||
        detailLower.includes('web')
      ) {
        return commit('SEARCHING', 'searching', {
          activeRequestId: reqId ?? current.activeRequestId,
          statusDetail: payload.detail ?? null,
        });
      }
      return commit('GENERATING', 'curious', {
        activeRequestId: reqId ?? current.activeRequestId,
        statusDetail: payload.detail ?? null,
      });
    }

    case 'TOOL_COMPLETED': {
      if (current.state !== 'SEARCHING' && current.state !== 'GENERATING') return current;
      return commit('THINKING', 'thinking', { statusDetail: null });
    }

    case 'GENERATING_STARTED':
    case 'STREAM_TOKEN_RECEIVED': {
      if (reqId && current.activeRequestId && reqId !== current.activeRequestId) {
        return current;
      }
      if (current.state === 'LISTENING' || current.state === 'SPEAKING') {
        return current;
      }
      // Do NOT churn transitionCount on every single streamed token once already in GENERATING
      if (current.state === 'GENERATING') {
        return current;
      }
      return commit('GENERATING', 'curious', {
        activeRequestId: reqId ?? current.activeRequestId,
        statusDetail: payload.detail ?? null,
      });
    }

    case 'TASK_SUCCEEDED': {
      const targetReqId = reqId ?? current.activeRequestId;
      // Deduplicate: never trigger celebration twice for the same completed response
      if (targetReqId && current.lastCompletedRequestId === targetReqId) {
        return current;
      }
      if (current.state === 'LISTENING' || current.state === 'SPEAKING') {
        return {
          ...current,
          activeRequestId: null,
          lastCompletedRequestId: targetReqId,
        };
      }
      return commit('SUCCESS', 'celebration', {
        activeRequestId: null,
        lastCompletedRequestId: targetReqId,
        statusDetail: payload.detail ?? null,
        isOffline: false,
      });
    }

    case 'TASK_FAILED': {
      const targetReqId = reqId ?? current.activeRequestId;
      if (targetReqId && current.lastErrorRequestId === targetReqId && current.state === 'ERROR') {
        return current;
      }
      return commit('ERROR', payload.expression || 'error', {
        activeRequestId: null,
        lastErrorRequestId: targetReqId,
        statusDetail: payload.detail ?? null,
      });
    }

    case 'NETWORK_OFFLINE': {
      return commit('ERROR', 'warning', {
        activeRequestId: null,
        statusDetail: payload.detail || 'Connection lost',
        isOffline: true,
      });
    }

    case 'NETWORK_ONLINE': {
      if (!current.isOffline) return current;
      return commit('IDLE', 'happy', {
        statusDetail: null,
        isOffline: false,
      });
    }

    case 'TASK_CANCELLED': {
      return commit('CANCELLED', 'head_tilt', {
        activeRequestId: null,
        statusDetail: payload.detail ?? null,
      });
    }

    case 'VOICE_LISTENING_STARTED': {
      return commit('LISTENING', 'listening', {
        statusDetail: payload.detail ?? null,
      });
    }

    case 'VOICE_LISTENING_STOPPED': {
      if (current.state !== 'LISTENING') return current;
      return commit('IDLE', 'blinking', { statusDetail: null });
    }

    case 'VOICE_PLAYBACK_STARTED': {
      return commit('SPEAKING', 'speaking', {
        statusDetail: payload.detail ?? null,
      });
    }

    case 'VOICE_PLAYBACK_ENDED': {
      if (current.state !== 'SPEAKING') return current;
      return commit('IDLE', 'blinking', { statusDetail: null });
    }

    case 'ROUTE_CHANGED': {
      // Navigating between Chat and Work clears transient completion/cancel badges
      // without interrupting active thinking/searching/generating/voice sessions.
      if (
        current.state === 'SUCCESS' ||
        current.state === 'CANCELLED' ||
        current.state === 'WELCOME'
      ) {
        return commit('IDLE', 'blinking', { statusDetail: null });
      }
      return current;
    }

    case 'USER_REACTION': {
      if (
        current.state === 'THINKING' ||
        current.state === 'SEARCHING' ||
        current.state === 'GENERATING'
      ) {
        return current;
      }
      return commit(current.state === 'ERROR' ? 'IDLE' : current.state, payload.expression || 'reaction', {
        statusDetail: payload.detail ?? null,
      });
    }

    case 'USER_ACTIVITY': {
      if (current.state === 'IDLE' && current.expression === 'sleep') {
        return commit('IDLE', 'wakeup', { statusDetail: null });
      }
      return current;
    }

    case 'INACTIVITY_TIMEOUT': {
      if (current.state !== 'IDLE') return current;
      return commit('IDLE', 'sleep', { statusDetail: null });
    }

    case 'RESET_TO_IDLE': {
      return commit('IDLE', 'blinking', {
        activeRequestId: null,
        statusDetail: null,
      });
    }

    default:
      return current;
  }
}

export const ROBOT_LIFECYCLE_EVENT_NAME = 'deku_robot_lifecycle_event';
export const ROBOT_VOICE_LEVEL_EVENT_NAME = 'deku_robot_voice_level';

export interface RobotVoiceLevelDetail {
  level: number;
  source: 'listening' | 'speaking' | 'idle';
  timestamp: number;
}

type SnapshotListener = (snapshot: RobotMachineSnapshot) => void;

/**
 * Centralized RobotEventBridge singleton:
 * - Owns the single source of truth for Deku robot's lifecycle state
 * - Automatically manages auto-settle timers (SUCCESS -> IDLE, CANCELLED -> IDLE, WELCOME -> IDLE)
 * - Deduplicates rapid identical events and bridges legacy `manus_robot_state_change` listeners
 */
class RobotEventBridge {
  private snapshot: RobotMachineSnapshot = { ...INITIAL_ROBOT_MACHINE_SNAPSHOT };
  private listeners = new Set<SnapshotListener>();
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeStepTimer: ReturnType<typeof setTimeout> | null = null;
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  private windowBound = false;

  constructor() {
    this.bindBrowserEvents();
  }

  private clearTimers(): void {
    if (this.settleTimer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
    if (this.wakeStepTimer) {
      clearTimeout(this.wakeStepTimer);
      this.wakeStepTimer = null;
    }
  }

  private scheduleInactivity(): void {
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    if (typeof window === 'undefined' || typeof document === 'undefined' || document.hidden) {
      return;
    }
    if (this.snapshot.state !== 'IDLE' || this.snapshot.expression === 'sleep') {
      return;
    }
    this.inactivityTimer = setTimeout(() => {
      this.inactivityTimer = null;
      if (this.snapshot.state === 'IDLE') {
        this.dispatch({ type: 'INACTIVITY_TIMEOUT' });
      }
    }, 65_000);
  }

  private bindBrowserEvents(): void {
    if (this.windowBound || typeof window === 'undefined') return;
    this.windowBound = true;

    window.addEventListener(ROBOT_LIFECYCLE_EVENT_NAME, (event: Event) => {
      const payload = (event as CustomEvent<RobotLifecycleEventPayload>).detail;
      if (payload?.type) {
        this.dispatch(payload);
      }
    });

    window.addEventListener('offline', () => {
      if (
        this.snapshot.state === 'THINKING' ||
        this.snapshot.state === 'SEARCHING' ||
        this.snapshot.state === 'GENERATING'
      ) {
        this.dispatch({ type: 'NETWORK_OFFLINE', detail: 'Connection lost' });
      }
    });

    window.addEventListener('online', () => {
      if (this.snapshot.isOffline) {
        this.dispatch({ type: 'NETWORK_ONLINE' });
      }
    });
  }

  public getSnapshot(): RobotMachineSnapshot {
    return this.snapshot;
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public resetForTests(): void {
    this.clearTimers();
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    this.snapshot = { ...INITIAL_ROBOT_MACHINE_SNAPSHOT };
  }

  public dispatch(payload: RobotLifecycleEventPayload): RobotMachineSnapshot {
    const prev = this.snapshot;
    const next = transitionRobotStateMachine(prev, payload);
    if (next === prev) {
      return prev;
    }

    this.snapshot = next;
    this.clearTimers();

    // Schedule natural multi-stage transitions so animations feel alive and never get stuck
    if (next.state === 'WELCOME' && next.expression === 'wakeup') {
      this.wakeStepTimer = setTimeout(() => {
        this.wakeStepTimer = null;
        if (this.snapshot.state === 'WELCOME') {
          this.snapshot = {
            ...this.snapshot,
            expression: 'greeting',
            headState: 'happy',
            updatedAt: Date.now(),
          };
          this.notifyAll();
        }
      }, 950);

      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.snapshot.state === 'WELCOME') {
          this.dispatch({ type: 'WELCOME_COMPLETED' });
        }
      }, 6500);
    } else if (next.state === 'SUCCESS') {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.snapshot.state === 'SUCCESS') {
          this.dispatch({ type: 'RESET_TO_IDLE' });
        }
      }, 3800);
    } else if (next.state === 'CANCELLED') {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.snapshot.state === 'CANCELLED') {
          this.dispatch({ type: 'RESET_TO_IDLE' });
        }
      }, 1700);
    } else if (next.state === 'IDLE' && next.expression === 'reaction') {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.snapshot.state === 'IDLE' && this.snapshot.expression === 'reaction') {
          this.dispatch({ type: 'RESET_TO_IDLE' });
        }
      }, 1600);
    }

    this.scheduleInactivity();
    this.notifyAll();

    // Bridge backward-compatible `manus_robot_state_change` event when headState changes
    if (typeof window !== 'undefined' && prev.headState !== next.headState) {
      window.dispatchEvent(
        new CustomEvent('manus_robot_state_change', {
          detail: next.headState,
        })
      );
    }

    return next;
  }

  private notifyAll(): void {
    const snap = this.snapshot;
    this.listeners.forEach((listener) => {
      try {
        listener(snap);
      } catch {
        // Keep listener errors isolated
      }
    });
  }
}

export const robotEventBridge = new RobotEventBridge();

export function emitRobotLifecycleEvent(payload: RobotLifecycleEventPayload): RobotMachineSnapshot {
  return robotEventBridge.dispatch(payload);
}

export function publishRobotVoiceLevel(
  level: number,
  source: 'listening' | 'speaking' | 'idle'
): void {
  if (typeof window === 'undefined') return;
  const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  window.dispatchEvent(
    new CustomEvent<RobotVoiceLevelDetail>(ROBOT_VOICE_LEVEL_EVENT_NAME, {
      detail: {
        level: clamped,
        source,
        timestamp: Date.now(),
      },
    })
  );
}
