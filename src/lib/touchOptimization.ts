/**
 * Deku AI — Master Touch Optimization & Mobile Viewport Engine
 *
 * Pure, low-overhead primitives optimized for Android 4GB RAM devices,
 * WebView/Chrome, and 60Hz/90Hz/120Hz touch displays:
 * 1. VisualViewport & virtual-keyboard height synchronization (no keyboard overlap)
 * 2. Accidental double-tap & duplicate-action guards
 * 3. Bounded screen scroll position preservation across navigation
 * 4. Conflict-free edge-swipe drawer & pull-to-refresh gesture evaluators
 * 5. Horizontal scrollable container detection to eliminate nested gesture conflicts
 * 6. Tap-vs-scroll gesture discrimination (accidental tap prevention)
 */

export const MIN_TOUCH_TARGET_PX = 44;
export const PREFERRED_TOUCH_TARGET_PX = 48;
export const DEFAULT_TAP_GUARD_COOLDOWN_MS = 360;
export const TAP_MOVEMENT_SLOP_PX = 10;
export const TAP_MAX_DURATION_MS = 600;
export const EDGE_SWIPE_ZONE_PX = 28;
export const EDGE_SWIPE_OPEN_THRESHOLD_PX = 52;
export const EDGE_SWIPE_CLOSE_THRESHOLD_PX = 56;
export const EDGE_SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.35;
export const PULL_TO_REFRESH_TRIGGER_PX = 64;
export const PULL_TO_REFRESH_MAX_PULL_PX = 84;

const MAX_SCROLL_ENTRIES = 40;
const screenScrollPositions = new Map<string, number>();

export interface ActionTapGuard {
  canFire: (now?: number) => boolean;
  reset: () => void;
}

/**
 * Prevents accidental double-taps and duplicate submissions on touchscreens
 * without delaying the first tap.
 */
export function createActionTapGuard(cooldownMs = DEFAULT_TAP_GUARD_COOLDOWN_MS): ActionTapGuard {
  let lastFiredAt = -Infinity;
  const safeCooldown = Math.max(0, Number.isFinite(cooldownMs) ? cooldownMs : DEFAULT_TAP_GUARD_COOLDOWN_MS);

  return {
    canFire(now = Date.now()): boolean {
      if (now - lastFiredAt < safeCooldown) {
        return false;
      }
      lastFiredAt = now;
      return true;
    },
    reset(): void {
      lastFiredAt = -Infinity;
    },
  };
}

/**
 * Persists a screen's vertical scroll offset in a bounded LRU map so navigating
 * between Home, Chat tasks, and overlays restores the user's exact reading spot.
 */
export function saveScreenScrollPosition(screenKey: string, scrollTop: number): void {
  if (!screenKey || !Number.isFinite(scrollTop)) return;
  const safeTop = Math.max(0, Math.round(scrollTop));
  if (screenScrollPositions.has(screenKey)) {
    screenScrollPositions.delete(screenKey);
  } else if (screenScrollPositions.size >= MAX_SCROLL_ENTRIES) {
    const oldestKey = screenScrollPositions.keys().next().value;
    if (oldestKey !== undefined) {
      screenScrollPositions.delete(oldestKey);
    }
  }
  screenScrollPositions.set(screenKey, safeTop);
}

export function getScreenScrollPosition(screenKey: string): number | undefined {
  if (!screenKey || !screenScrollPositions.has(screenKey)) return undefined;
  const val = screenScrollPositions.get(screenKey);
  if (val !== undefined) {
    // Refresh recency
    screenScrollPositions.delete(screenKey);
    screenScrollPositions.set(screenKey, val);
  }
  return val;
}

export function clearScreenScrollPosition(screenKey?: string): void {
  if (!screenKey) {
    screenScrollPositions.clear();
    return;
  }
  screenScrollPositions.delete(screenKey);
}

/**
 * Safe light haptic feedback for confirmed touch actions (pull-to-refresh, swipe snap, long press).
 */
export function triggerLightHaptic(durationMs = 10): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore on unsupported browsers/WebViews
  }
}

/**
 * Checks whether a touch event originated inside a horizontally scrollable container,
 * swipeable row, or text input so global edge-swipe / drawer gestures never conflict.
 */
export function isWithinHorizontalScrollable(target: EventTarget | null): boolean {
  if (!target || typeof Element === 'undefined' || !(target instanceof Element)) {
    return false;
  }

  // Never hijack gestures started on interactive text editors, sliders, or swipeable list items
  if (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [data-swipeable-item="true"], [data-no-edge-swipe="true"], .manus-markdown-table-scroll, .manus-codeblock-scroll'
    )
  ) {
    return true;
  }

  let el: Element | null = target;
  let depth = 0;
  while (el && depth < 12) {
    if (el instanceof HTMLElement) {
      const scrollableX = el.scrollWidth > el.clientWidth + 4;
      if (scrollableX && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const overflowX = window.getComputedStyle(el).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') {
          return true;
        }
      }
    }
    el = el.parentElement;
    depth += 1;
  }

  return false;
}

export interface TapState {
  pointerId: number | null;
  startX: number;
  startY: number;
  startTime: number;
  wasMoved: boolean;
  /** True when the gesture was classified as a scroll/pan (not a tap). */
  wasCancelled: boolean;
  active: boolean;
}

/**
 * Measures whether a completed gesture stayed within the tap slop radius
 * (i.e. qualifies as an intentional tap rather than a scroll or swipe).
 */
export function isWithinTapSlop(state: Pick<TapState, 'startX' | 'startY'>, endX: number, endY: number, slopPx = TAP_MOVEMENT_SLOP_PX): boolean {
  const dx = endX - state.startX;
  const dy = endY - state.startY;
  return Math.sqrt(dx * dx + dy * dy) <= slopPx;
}

/**
 * Attaches passive, capture-phase touch tracking to a scrollable container and
 * suppresses synthetic `click` events that follow a scroll gesture instead of a tap.
 *
 * Root cause it fixes: browsers fire `click` at the element under the finger when
 * `touchend` happens, even after the finger has travelled a long distance during a
 * scroll. That is what makes chat history entries open while scrolling the sidebar.
 *
 * Design constraints:
 * - All listeners are `{ passive: true }` and capture-phase, so scrolling momentum
 *   and nested scroll containers are never blocked or re-laid out.
 * - Zero DOM writes during the gesture: tracking only records coordinates and flips
 *   a flag, so there is no layout thrash and no jank on low-memory Android devices.
 * - The suppression window is micro-short (cleared on the next real tap start), so
 *   legitimate fast interactions are never delayed.
 *
 * Returns a cleanup function that detaches every listener.
 */
export function attachTapScrollDisambiguation(
  container: HTMLElement,
  options?: {
    /** Max finger travel still considered a tap. Defaults to TAP_MOVEMENT_SLOP_PX. */
    slopPx?: number;
    /** Extra selectors whose click events should never be suppressed (e.g. inputs). */
    allowSelectors?: string[];
  }
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !container) {
    return () => {};
  }

  const slopPx = options?.slopPx ?? TAP_MOVEMENT_SLOP_PX;
  const activeTouches = new Map<number, { x: number; y: number; moved: boolean; startTime: number }>();
  let suppressClickUntil = 0;

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 1) {
      // Multi-touch (pinch) can never be a tap: cancel any in-flight tap tracking.
      activeTouches.clear();
      suppressClickUntil = Date.now() + 80;
      return;
    }
    const t = e.touches[0];
    if (!t) return;
    // A new gesture begins: a click queued by a previous scroll gesture has already
    // been dispatched by now, so re-arm tap handling immediately (keeps fast taps responsive).
    suppressClickUntil = 0;
    activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY, moved: false, startTime: Date.now() });
  };

  const handleTouchMove = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i += 1) {
      const t = e.changedTouches[i];
      const state = activeTouches.get(t.identifier);
      if (!state) continue;
      const dx = t.clientX - state.x;
      const dy = t.clientY - state.y;
      if (Math.sqrt(dx * dx + dy * dy) > slopPx) {
        state.moved = true;
      }
    }
  };

  const handleTouchEnd = (e: TouchEvent) => {
    const now = Date.now();
    for (let i = 0; i < e.changedTouches.length; i += 1) {
      const t = e.changedTouches[i];
      const state = activeTouches.get(t.identifier);
      activeTouches.delete(t.identifier);
      if (!state) continue;
      const travelled = Math.abs(t.clientX - state.x) > slopPx || Math.abs(t.clientY - state.y) > slopPx;
      const duration = now - state.startTime;
      // A gesture that moved beyond tap slop, or lasted long enough to be a press-drag,
      // must never emit the synthetic click that follows this touchend.
      if (state.moved || travelled || duration > TAP_MAX_DURATION_MS) {
        suppressClickUntil = now + 400;
      }
    }
  };

  const handleTouchCancel = () => {
    activeTouches.clear();
    suppressClickUntil = Date.now() + 200;
  };

  const handleClickCapture = (e: MouseEvent) => {
    if (Date.now() > suppressClickUntil) return;
    if (e.defaultPrevented) return;
    const target = e.target as Element | null;
    if (target && options?.allowSelectors?.length && target.closest(options.allowSelectors.join(', '))) {
      return;
    }
    // Suppress the scroll-born synthetic click, then forget the flag immediately so
    // the next genuine tap fires on the first attempt.
    suppressClickUntil = 0;
    e.stopPropagation();
    e.preventDefault();
  };

  container.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
  container.addEventListener('touchmove', handleTouchMove, { passive: true, capture: true });
  container.addEventListener('touchend', handleTouchEnd, { passive: true, capture: true });
  container.addEventListener('touchcancel', handleTouchCancel, { passive: true, capture: true });
  container.addEventListener('click', handleClickCapture, { capture: true });

  return () => {
    container.removeEventListener('touchstart', handleTouchStart, { capture: true } as EventListenerOptions);
    container.removeEventListener('touchmove', handleTouchMove, { capture: true } as EventListenerOptions);
    container.removeEventListener('touchend', handleTouchEnd, { capture: true } as EventListenerOptions);
    container.removeEventListener('touchcancel', handleTouchCancel, { capture: true } as EventListenerOptions);
    container.removeEventListener('click', handleClickCapture, { capture: true } as EventListenerOptions);
  };
}

export interface EdgeSwipeInput {
  mode: 'open' | 'close';
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  edgeZonePx?: number;
}

/**
 * Evaluates whether a completed touch swipe should open or close the left mobile sidebar.
 * Enforces strict horizontal directional dominance so vertical scrolling is never hijacked.
 */
export function evaluateEdgeSwipeGesture(input: EdgeSwipeInput): boolean {
  const dx = input.endX - input.startX;
  const dy = input.endY - input.startY;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const safeDuration = Math.max(16, input.durationMs);
  const velocityX = absX / safeDuration; // px per ms

  // Require clear horizontal intent (prevents false triggers during diagonal vertical scrolls)
  if (absX < absY * 1.35 || absX < 28) {
    return false;
  }

  if (input.mode === 'open') {
    const edgeZone = input.edgeZonePx ?? EDGE_SWIPE_ZONE_PX;
    if (input.startX > edgeZone) return false;
    if (dx <= 0) return false;
    return dx >= EDGE_SWIPE_OPEN_THRESHOLD_PX || (dx >= 34 && velocityX >= EDGE_SWIPE_FLICK_VELOCITY_PX_PER_MS);
  }

  // Close mode: swipe left anywhere on open sidebar
  if (dx >= 0) return false;
  return absX >= EDGE_SWIPE_CLOSE_THRESHOLD_PX || (absX >= 36 && velocityX >= EDGE_SWIPE_FLICK_VELOCITY_PX_PER_MS);
}

export interface SidebarSwipeCloseInput {
  isDragging: boolean;
  dragOffsetX: number;
  drawerWidth: number;
  velocityX: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
}

/**
 * Evaluates whether an interactive horizontal drag or left-flick gesture should close
 * the mobile navigation sidebar drawer.
 */
export function evaluateSidebarSwipeClose(input: SidebarSwipeCloseInput): boolean {
  const safeDrawerWidth = Math.max(1, input.drawerWidth);
  const absOffset = Math.abs(Math.min(0, input.dragOffsetX));
  const dragRatio = absOffset / safeDrawerWidth;
  const isPastCloseThreshold = input.isDragging && (dragRatio >= 0.26 || absOffset >= 72);
  const isQuickLeftFlick = input.isDragging && input.velocityX <= -0.38 && absOffset >= 24;

  return (
    isPastCloseThreshold ||
    isQuickLeftFlick ||
    evaluateEdgeSwipeGesture({
      mode: 'close',
      startX: input.startX,
      startY: input.startY,
      endX: input.endX,
      endY: input.endY,
      durationMs: input.durationMs,
    })
  );
}

export interface PullToRefreshInput {
  scrollTop: number;
  deltaX: number;
  deltaY: number;
  isRefreshing: boolean;
  triggerThresholdPx?: number;
  maxPullPx?: number;
}

export interface PullToRefreshEvaluation {
  active: boolean;
  pullDistancePx: number;
  readyToTrigger: boolean;
  progress: number;
}

/**
 * Evaluates pull-to-refresh gesture with rubber-band resistance.
 * Strictly inert unless the scroll container is resting at scrollTop <= 0
 * and the user pulls downward with clear vertical dominance.
 */
export function evaluatePullToRefreshGesture(input: PullToRefreshInput): PullToRefreshEvaluation {
  if (input.isRefreshing || input.scrollTop > 1 || input.deltaY <= 4) {
    return { active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 };
  }

  // Ignore horizontal / diagonal swipes (e.g. swipe-to-dismiss or swipe-to-delete)
  if (Math.abs(input.deltaX) * 1.5 >= input.deltaY) {
    return { active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 };
  }

  const triggerThreshold = input.triggerThresholdPx ?? PULL_TO_REFRESH_TRIGGER_PX;
  const maxPull = input.maxPullPx ?? PULL_TO_REFRESH_MAX_PULL_PX;
  // Natural rubber-band damping curve
  const damped = Math.min(maxPull, Math.round(input.deltaY * 0.48));
  const progress = Math.min(1, Number((damped / triggerThreshold).toFixed(3)));

  return {
    active: damped > 4,
    pullDistancePx: damped,
    readyToTrigger: damped >= triggerThreshold,
    progress,
  };
}

export interface ViewportMetrics {
  viewportHeight: number;
  keyboardInset: number;
  isKeyboardOpen: boolean;
}

/**
 * Computes effective layout height and virtual keyboard inset from window + visualViewport metrics.
 */
export function computeMobileViewportMetrics(params: {
  innerHeight: number;
  visualViewportHeight?: number;
  visualViewportOffsetTop?: number;
}): ViewportMetrics {
  const layoutHeight = Math.max(1, Math.round(params.innerHeight || 0));
  const vvHeight =
    typeof params.visualViewportHeight === 'number' && Number.isFinite(params.visualViewportHeight) && params.visualViewportHeight > 0
      ? Math.round(params.visualViewportHeight)
      : layoutHeight;
  const vvOffsetTop =
    typeof params.visualViewportOffsetTop === 'number' && Number.isFinite(params.visualViewportOffsetTop)
      ? Math.max(0, Math.round(params.visualViewportOffsetTop))
      : 0;

  const rawDiff = Math.max(0, layoutHeight - vvHeight - vvOffsetTop);
  // Treat >= 120px height reduction as an active virtual keyboard (avoids false positives from browser URL bars)
  const isKeyboardOpen = rawDiff >= 120;
  const keyboardInset = isKeyboardOpen ? rawDiff : 0;

  return {
    viewportHeight: vvHeight,
    keyboardInset,
    isKeyboardOpen,
  };
}

/**
 * Synchronizes Android/iOS VisualViewport dimensions and virtual keyboard state
 * to CSS custom properties (`--app-viewport-height`, `--keyboard-inset-height`)
 * using passive, RAF-coalesced listeners with deterministic cleanup.
 */
export function initMobileViewportSync(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  let rafId: number | null = null;
  let prevKeyboardOpen = false;

  const isCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window
      : 'ontouchstart' in window;
  root.dataset.touchDevice = isCoarsePointer ? 'true' : 'false';

  const applyMetrics = () => {
    rafId = null;
    const vv = window.visualViewport;
    const metrics = computeMobileViewportMetrics({
      innerHeight: window.innerHeight,
      visualViewportHeight: vv?.height,
      visualViewportOffsetTop: vv?.offsetTop,
    });

    root.style.setProperty('--app-viewport-height', `${metrics.viewportHeight}px`);
    root.style.setProperty('--keyboard-inset-height', `${metrics.keyboardInset}px`);
    root.dataset.keyboardOpen = metrics.isKeyboardOpen ? 'true' : 'false';

    // When virtual keyboard opens on Android/iOS, gently keep focused input visible above the keyboard
    if (metrics.isKeyboardOpen && !prevKeyboardOpen) {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT' || activeEl.isContentEditable)
      ) {
        try {
          activeEl.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        } catch {
          // Ignore on restricted WebViews
        }
      }
    }
    prevKeyboardOpen = metrics.isKeyboardOpen;
  };

  const scheduleSync = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(applyMetrics);
  };

  applyMetrics();

  const vv = window.visualViewport;
  vv?.addEventListener('resize', scheduleSync, { passive: true });
  vv?.addEventListener('scroll', scheduleSync, { passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  window.addEventListener('orientationchange', scheduleSync, { passive: true });

  return () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    vv?.removeEventListener('resize', scheduleSync);
    vv?.removeEventListener('scroll', scheduleSync);
    window.removeEventListener('resize', scheduleSync);
    window.removeEventListener('orientationchange', scheduleSync);
  };
}
