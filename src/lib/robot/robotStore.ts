import type { RobotEvent, RobotReducerContext, RobotSnapshot, RobotEventType } from './types';
import {
  DEFAULT_ROBOT_CONTEXT,
  createRobotSnapshot,
  reduceRobotEvent,
  robotSnapshotsEqualForUi,
} from './robotStateMachine';

type Listener = () => void;

const SERVER_SNAPSHOT = createRobotSnapshot(0);

function nextTransitionDelay(snapshot: RobotSnapshot, now: number): number | null {
  const deadlines = [snapshot.successUntil, snapshot.cancelledUntil, snapshot.errorUntil]
    .filter((value): value is number => typeof value === 'number' && value > now);

  if (deadlines.length > 0) {
    return Math.max(0, Math.min(...deadlines) - now) + 16;
  }

  if (
    snapshot.phase === 'IDLE' &&
    snapshot.visual !== 'sleeping' &&
    snapshot.sleepAt !== null &&
    snapshot.sleepAt > now
  ) {
    return Math.max(0, snapshot.sleepAt - now) + 16;
  }

  return null;
}

/**
 * Small dependency-free external store that owns the robot lifecycle.
 *
 * React reads it through `useSyncExternalStore`; non-React modules emit typed
 * events through the bridge. It never notifies for timestamp-only changes,
 * which keeps pointer movement and token streaming from re-rendering the tree.
 */
export class RobotLifecycleStore {
  private snapshot: RobotSnapshot;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private context: RobotReducerContext;
  private disposed = false;
  private lastActivityTouchAt = 0;

  constructor(options: Partial<Omit<RobotReducerContext, 'now'>> & { mode?: 'chat' | 'work' } = {}) {
    this.context = {
      ...DEFAULT_ROBOT_CONTEXT,
      ...options,
      now: Date.now(),
    };
    this.snapshot = createRobotSnapshot(Date.now(), options.mode || 'chat', this.context);
  }

  getSnapshot = (): RobotSnapshot => this.snapshot;

  getServerSnapshot = (): RobotSnapshot => SERVER_SNAPSHOT;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // A broken subscriber must not take down the lifecycle engine.
      }
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private schedule(): void {
    this.clearTimer();
    if (this.disposed || typeof window === 'undefined') return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const now = Date.now();
    const delay = nextTransitionDelay(this.snapshot, now);
    if (delay === null) return;

    this.timer = setTimeout(() => {
      this.timer = null;
      this.dispatch({ type: 'TICK' });
    }, Math.min(delay, 2_147_000_000));
  }

  dispatch = (event: RobotEvent): RobotSnapshot => {
    if (this.disposed) return this.snapshot;
    const now = typeof event.timestamp === 'number' ? event.timestamp : Date.now();

    // Pointer/keyboard activity arrives many times per second. Only touch the
    // idle deadline periodically; the reducer still ignores it for UI purposes.
    if (event.type === 'USER_ACTIVITY') {
      if (now - this.lastActivityTouchAt < 4_000) return this.snapshot;
      this.lastActivityTouchAt = now;
    }

    const next = reduceRobotEvent(this.snapshot, event, { ...this.context, now });
    if (next === this.snapshot) {
      this.schedule();
      return this.snapshot;
    }

    const previous = this.snapshot;
    this.snapshot = next;
    if (!robotSnapshotsEqualForUi(previous, next)) {
      this.notify();
    }
    this.schedule();
    return this.snapshot;
  };

  /** Convenience for call sites that only have an event type string. */
  emit(type: RobotEventType, detail: Omit<RobotEvent, 'type'> = {}): RobotSnapshot {
    return this.dispatch({ type, ...detail });
  }

  setMode(mode: 'chat' | 'work'): void {
    this.dispatch({ type: 'MODE_CHANGED', mode });
  }

  /** Wake immediately after the tab becomes visible again. */
  handleVisibilityChange(): void {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.clearTimer();
    } else {
      this.dispatch({ type: 'USER_ACTIVITY' });
      this.schedule();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.listeners.clear();
  }

  /** Test-only inspection of the configured context. */
  getContext(): RobotReducerContext {
    return { ...this.context, now: Date.now() };
  }
}

let singleton: RobotLifecycleStore | null = null;

export function getRobotStore(): RobotLifecycleStore {
  if (!singleton) {
    const initialMode =
      typeof localStorage !== 'undefined' && localStorage.getItem('manus_chat_work_mode') === 'work'
        ? 'work'
        : 'chat';
    singleton = new RobotLifecycleStore({ mode: initialMode });
  }
  return singleton;
}

/** Test helper: replaces the module singleton. */
export function setRobotStoreForTests(store: RobotLifecycleStore | null): void {
  singleton?.dispose();
  singleton = store;
}
