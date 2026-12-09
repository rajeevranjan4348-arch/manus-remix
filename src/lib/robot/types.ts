/**
 * Canonical types for the Deku robot interaction lifecycle.
 *
 * The lifecycle is intentionally independent of React and of the underlying
 * `robot-heads` renderer. The renderer only knows how to draw a small set of
 * visual states; this module owns the richer application lifecycle.
 */

export type RobotPhase =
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

/** Visual states supported by the `robot-heads` renderer. */
export type RobotVisualState =
  | 'idle'
  | 'thinking'
  | 'searching'
  | 'listening'
  | 'speaking'
  | 'working'
  | 'happy'
  | 'error'
  | 'sleeping';

export type RobotWorkMode = 'chat' | 'work';

export type RobotEventType =
  | 'REQUEST_SUBMITTED'
  | 'GENERATION_STARTED'
  | 'GENERATION_DELTA'
  | 'GENERATION_COMPLETED'
  | 'GENERATION_FAILED'
  | 'GENERATION_CANCELLED'
  | 'RETRY_STARTED'
  | 'SEARCH_STARTED'
  | 'SEARCH_ENDED'
  | 'TOOL_STARTED'
  | 'TOOL_COMPLETED'
  | 'TOOL_FAILED'
  | 'VOICE_LISTENING_STARTED'
  | 'VOICE_LISTENING_STOPPED'
  | 'SPEECH_STARTED'
  | 'SPEECH_ENDED'
  | 'SPEECH_FAILED'
  | 'WELCOME_STARTED'
  | 'WELCOME_COMPLETED'
  | 'USER_ACTIVITY'
  | 'INACTIVITY'
  | 'MODE_CHANGED'
  | 'RESET'
  | 'TICK';

export interface RobotEvent {
  type: RobotEventType;
  /** Correlates stream deltas, completion, cancellation and errors. */
  requestId?: string;
  mode?: RobotWorkMode;
  /** Human-readable, already-sanitized reason. Never render raw provider text. */
  reason?: string;
  timestamp?: number;
}

export interface RobotSnapshot {
  phase: RobotPhase;
  visual: RobotVisualState;
  previousPhase: RobotPhase;
  mode: RobotWorkMode;
  requestId: string | null;
  requestActive: boolean;
  hasFirstToken: boolean;
  searchCount: number;
  toolCount: number;
  listening: boolean;
  speaking: boolean;
  welcomeActive: boolean;
  welcomePlayed: boolean;
  lastError: string | null;
  /** Monotonic deadlines for transient states. */
  successUntil: number | null;
  cancelledUntil: number | null;
  errorUntil: number | null;
  /** When an idle session becomes sleeping. */
  sleepAt: number | null;
  lastActivityAt: number;
  updatedAt: number;
  /** Monotonic counter used by consumers that need a change signal. */
  revision: number;
}

export interface RobotReducerContext {
  now: number;
  /** Idle time before the robot goes to sleep. */
  sleepAfterMs: number;
  /** How long the success celebration stays on screen. */
  successHoldMs: number;
  /** How long a cancelled build/response stays visible. */
  cancelledHoldMs: number;
  /** How long an error remains visible before returning to idle. */
  errorHoldMs: number;
}
