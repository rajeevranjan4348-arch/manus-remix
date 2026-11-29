import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  createActionTapGuard,
  saveScreenScrollPosition,
  getScreenScrollPosition,
  clearScreenScrollPosition,
  evaluateEdgeSwipeGesture,
  evaluatePullToRefreshGesture,
  computeMobileViewportMetrics,
  isWithinTapSlop,
  TAP_MOVEMENT_SLOP_PX,
  TAP_MAX_DURATION_MS,
  EDGE_SWIPE_ZONE_PX,
  PULL_TO_REFRESH_TRIGGER_PX,
  PULL_TO_REFRESH_MAX_PULL_PX,
} from '../src/lib/touchOptimization';

const ROOT = path.resolve(__dirname, '..');
const readFile = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf-8');

describe('Master Touch Optimization — Core Primitives', () => {
  beforeEach(() => {
    clearScreenScrollPosition();
  });

  describe('createActionTapGuard (double-tap & duplicate-action protection)', () => {
    it('allows immediate first tap and blocks rapid duplicate taps inside cooldown', () => {
      const guard = createActionTapGuard(360);
      expect(guard.canFire(1000)).toBe(true);
      expect(guard.canFire(1050)).toBe(false);
      expect(guard.canFire(1359)).toBe(false);
      expect(guard.canFire(1360)).toBe(true);
    });

    it('supports explicit reset to immediately allow the next tap', () => {
      const guard = createActionTapGuard(500);
      expect(guard.canFire(2000)).toBe(true);
      expect(guard.canFire(2100)).toBe(false);
      guard.reset();
      expect(guard.canFire(2100)).toBe(true);
    });
  });

  describe('Screen scroll position persistence (bounded LRU)', () => {
    it('saves, rounds, clamps negative values, and restores scroll offsets', () => {
      saveScreenScrollPosition('screen:home', 248.7);
      expect(getScreenScrollPosition('screen:home')).toBe(249);

      saveScreenScrollPosition('screen:home', -40);
      expect(getScreenScrollPosition('screen:home')).toBe(0);

      saveScreenScrollPosition('screen:invalid', Number.NaN);
      expect(getScreenScrollPosition('screen:invalid')).toBeUndefined();
    });

    it('evicts the oldest entry past the 40-entry LRU bound while keeping recently read keys', () => {
      for (let i = 0; i < 40; i++) {
        saveScreenScrollPosition(`chat:task-${i}`, i * 10);
      }
      // Touch task-0 so it becomes most recently used
      expect(getScreenScrollPosition('chat:task-0')).toBe(0);
      // Insert 41st entry; task-1 (now oldest) should be evicted, not task-0
      saveScreenScrollPosition('chat:task-40', 400);
      expect(getScreenScrollPosition('chat:task-0')).toBe(0);
      expect(getScreenScrollPosition('chat:task-1')).toBeUndefined();
      expect(getScreenScrollPosition('chat:task-40')).toBe(400);
    });
  });

  describe('evaluateEdgeSwipeGesture (conflict-free sidebar open/close)', () => {
    it('opens sidebar on a clean left-edge swipe right or quick flick', () => {
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX: 12,
          startY: 300,
          endX: 80,
          endY: 312,
          durationMs: 220,
        })
      ).toBe(true);

      // Quick flick from edge
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX: EDGE_SWIPE_ZONE_PX,
          startY: 300,
          endX: EDGE_SWIPE_ZONE_PX + 38,
          endY: 306,
          durationMs: 80,
        })
      ).toBe(true);
    });

    it('rejects non-edge starts, vertical scrolls, and diagonal scrolls', () => {
      // Started outside left edge zone
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX: 120,
          startY: 300,
          endX: 240,
          endY: 302,
          durationMs: 180,
        })
      ).toBe(false);

      // Vertical scroll near edge
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX: 10,
          startY: 200,
          endX: 40,
          endY: 360,
          durationMs: 180,
        })
      ).toBe(false);

      // Diagonal swipe without horizontal dominance
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX: 8,
          startY: 200,
          endX: 60,
          endY: 245,
          durationMs: 150,
        })
      ).toBe(false);
    });

    it('closes sidebar on swipe-left and rejects swipe-right in close mode', () => {
      expect(
        evaluateEdgeSwipeGesture({
          mode: 'close',
          startX: 220,
          startY: 250,
          endX: 140,
          endY: 260,
          durationMs: 200,
        })
      ).toBe(true);

      expect(
        evaluateEdgeSwipeGesture({
          mode: 'close',
          startX: 140,
          startY: 250,
          endX: 240,
          endY: 255,
          durationMs: 160,
        })
      ).toBe(false);
    });
  });

  describe('evaluatePullToRefreshGesture (natural pull-to-refresh without scroll interference)', () => {
    it('stays completely inert when scrolled down, already refreshing, or swiping horizontally', () => {
      expect(
        evaluatePullToRefreshGesture({
          scrollTop: 24,
          deltaX: 0,
          deltaY: 120,
          isRefreshing: false,
        }).active
      ).toBe(false);

      expect(
        evaluatePullToRefreshGesture({
          scrollTop: 0,
          deltaX: 0,
          deltaY: 120,
          isRefreshing: true,
        }).active
      ).toBe(false);

      // Horizontal/diagonal swipe (e.g. swipe-to-dismiss / swipe-to-delete)
      expect(
        evaluatePullToRefreshGesture({
          scrollTop: 0,
          deltaX: 70,
          deltaY: 80,
          isRefreshing: false,
        }).active
      ).toBe(false);
    });

    it('applies rubber-band resistance, caps at maxPullPx, and signals readyToTrigger at threshold', () => {
      const partial = evaluatePullToRefreshGesture({
        scrollTop: 0,
        deltaX: 4,
        deltaY: 60,
        isRefreshing: false,
      });
      expect(partial.active).toBe(true);
      expect(partial.pullDistancePx).toBeLessThan(PULL_TO_REFRESH_TRIGGER_PX);
      expect(partial.readyToTrigger).toBe(false);

      const full = evaluatePullToRefreshGesture({
        scrollTop: 0,
        deltaX: 5,
        deltaY: 220,
        isRefreshing: false,
      });
      expect(full.active).toBe(true);
      expect(full.readyToTrigger).toBe(true);
      expect(full.pullDistancePx).toBe(PULL_TO_REFRESH_MAX_PULL_PX);
      expect(full.progress).toBe(1);
    });
  });

  describe('computeMobileViewportMetrics (Android virtual keyboard sync)', () => {
    it('ignores minor browser URL-bar height changes below 120px', () => {
      const res = computeMobileViewportMetrics({
        innerHeight: 840,
        visualViewportHeight: 780,
        visualViewportOffsetTop: 0,
      });
      expect(res.isKeyboardOpen).toBe(false);
      expect(res.keyboardInset).toBe(0);
      expect(res.viewportHeight).toBe(780);
    });

    it('detects virtual keyboard opening and computes accurate inset', () => {
      const res = computeMobileViewportMetrics({
        innerHeight: 840,
        visualViewportHeight: 510,
        visualViewportOffsetTop: 0,
      });
      expect(res.isKeyboardOpen).toBe(true);
      expect(res.keyboardInset).toBe(330);
      expect(res.viewportHeight).toBe(510);
    });

    it('falls back cleanly when visualViewport metrics are unavailable', () => {
      const res = computeMobileViewportMetrics({ innerHeight: 800 });
      expect(res.isKeyboardOpen).toBe(false);
      expect(res.keyboardInset).toBe(0);
      expect(res.viewportHeight).toBe(800);
    });
  });
});

describe('Master Touch Optimization — Tap-vs-Scroll Disambiguation', () => {
  describe('isWithinTapSlop (tap vs scroll gesture classification)', () => {
    it('classifies a stationary finger lift as a tap', () => {
      expect(isWithinTapSlop({ startX: 120, startY: 300 }, 121, 299)).toBe(true);
      expect(isWithinTapSlop({ startX: 120, startY: 300 }, 120, 300)).toBe(true);
    });

    it('classifies finger travel beyond the slop radius as a scroll gesture', () => {
      expect(
        isWithinTapSlop({ startX: 120, startY: 300 }, 120, 300 + TAP_MOVEMENT_SLOP_PX + 1)
      ).toBe(false);
      expect(
        isWithinTapSlop({ startX: 120, startY: 300 }, 120 + TAP_MOVEMENT_SLOP_PX + 6, 300)
      ).toBe(false);
    });

    it('keeps movement exactly at the slop boundary within tap tolerance', () => {
      expect(
        isWithinTapSlop({ startX: 120, startY: 300 }, 120 + TAP_MOVEMENT_SLOP_PX, 300)
      ).toBe(true);
    });
  });

  it('exposes slop and duration constants tuned for accidental-tap prevention', () => {
    expect(TAP_MOVEMENT_SLOP_PX).toBeGreaterThanOrEqual(8);
    expect(TAP_MOVEMENT_SLOP_PX).toBeLessThanOrEqual(14);
    expect(TAP_MAX_DURATION_MS).toBeGreaterThanOrEqual(400);
  });

  it('wires tap-scroll disambiguation into every scrollable interaction surface', () => {
    // Mobile sidebar drawer: scrolling chat history must never open a conversation
    const sidebar = readFile('src/components/layout/Sidebar.tsx');
    expect(sidebar).toContain('attachTapScrollDisambiguation');
    expect(sidebar).toContain('taskNavTapGuardRef');
    expect(sidebar).toContain('createActionTapGuard(300)');

    // HistoryPanel: flick through 50+ entries and release without opening a chat
    const historyPanel = readFile('src/components/history/HistoryPanel.tsx');
    expect(historyPanel).toContain('attachTapScrollDisambiguation');
    expect(historyPanel).toContain('openTaskTapGuardRef');

    // Main chat scroller and MyAIChat scroller: no accidental message actions
    const chatView = readFile('src/components/agent/ChatView.tsx');
    expect(chatView).toContain('attachTapScrollDisambiguation');
    expect(chatView).toContain('detachTapGuard()');

    const myAi = readFile('src/components/chat/MyAIChat.tsx');
    expect(myAi).toContain('attachTapScrollDisambiguation');
    expect(myAi).toContain('detachTapGuard()');

    // Swipeable rows: vertical scroll locking must also kill the trailing click
    const swipeItem = readFile('src/components/history/SwipeableHistoryItem.tsx');
    const verticalLockBlock = swipeItem.match(/directionRef\.current = 'vertical';[\s\S]{0,200}/);
    expect(verticalLockBlock).toBeTruthy();
    expect(verticalLockBlock![0]).toContain('hasMovedRef.current = true');
  });
});

describe('Master Touch Optimization — Application Integration & Preservation Checks', () => {
  it('configures Android safe-area and virtual-keyboard resize viewport meta in index.html', () => {
    const html = readFile('index.html');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('interactive-widget=resizes-content');
  });

  it('enforces 44px touch targets, hover-only gating, CSS containment, and non-janky scrollers in index.css and manus-motion.css', () => {
    const css = readFile('src/index.css');
    expect(css).toContain('--app-viewport-height: 100dvh;');
    expect(css).toContain('--keyboard-inset-height: 0px;');
    expect(css).toContain('@media (hover: hover) and (pointer: fine)');
    expect(css).toContain('contain: layout style;');
    expect(css).toContain('scroll-behavior: auto;');
    expect(css).toContain('overscroll-behavior-y: contain;');
    expect(css).toContain('.manus-context-menu-backdrop');
    expect(css).toContain('touch-action: none;');

    const motionCss = readFile('src/manus-motion.css');
    // Ensure message bubbles no longer force permanent will-change compositor layer bloat
    expect(motionCss).not.toMatch(/:where\(\[data-message\][^}]*will-change:\s*transform,\s*opacity/);
  });

  it('wires viewport sync and edge-swipe navigation cleanly in App.tsx, Sidebar.tsx, and Topbar.tsx', () => {
    const app = readFile('src/App.tsx');
    expect(app).toContain('initMobileViewportSync');
    expect(app).toContain('evaluateEdgeSwipeGesture');
    expect(app).toContain('isWithinHorizontalScrollable');
    expect(app).toContain('--app-viewport-height');

    const sidebar = readFile('src/components/layout/Sidebar.tsx');
    expect(sidebar).toContain('evaluateEdgeSwipeGesture');
    expect(sidebar).toContain('env(safe-area-inset-bottom)');
    expect(sidebar).toContain('--app-viewport-height');

    const topbar = readFile('src/components/layout/Topbar.tsx');
    expect(topbar).toContain('createActionTapGuard');
    expect(topbar).toContain("addEventListener('pointerdown'");
    expect(topbar).toContain('env(safe-area-inset-top');
  });

  it('protects chat send/start actions against double taps and keeps streaming touch scrolling jank-free', () => {
    const chatView = readFile('src/components/agent/ChatView.tsx');
    expect(chatView).toContain('isSendingRef');
    expect(chatView).toContain('sendTapGuardRef');
    expect(chatView).toContain('isUserTouchingScrollerRef');
    expect(chatView).toContain("addEventListener('touchstart', onTouchStart, { passive: true })");
    expect(chatView).toContain('saveScreenScrollPosition(`chat:${taskIdRef.current}`');
    // Floating scroll-to-bottom button must NOT use hardcoded bottom-28 overlay over composer
    expect(chatView).not.toContain('absolute bottom-28 sm:bottom-32');

    const home = readFile('src/pages/Home.tsx');
    expect(home).toContain('startTapGuardRef');
    expect(home).toContain("saveScreenScrollPosition('screen:home'");
    expect(home).toContain('env(safe-area-inset-bottom)');

    const myAi = readFile('src/components/chat/MyAIChat.tsx');
    expect(myAi).toContain('submitTapGuardRef');
    expect(myAi).toContain('isSubmittingRef');
    expect(myAi).toContain('isUserTouchingMainRef');
    expect(myAi).not.toContain('overscroll-contain scroll-smooth');
  });

  it('fixes gesture conflicts, stale drag refs, passive listeners, and pull-to-refresh in SwipeableHistoryItem, MessageContextMenu, and HistoryPanel', () => {
    const swipeItem = readFile('src/components/history/SwipeableHistoryItem.tsx');
    expect(swipeItem).toContain('offsetXRef');
    expect(swipeItem).toContain('cleanupMouseListenersRef');
    expect(swipeItem).toContain('data-swipeable-item="true"');
    expect(swipeItem).toContain('min-h-[44px] min-w-[44px]');

    const ctxMenu = readFile('src/components/agent/MessageContextMenu.tsx');
    expect(ctxMenu).toContain('scrollCleanupRef');
    expect(ctxMenu).toContain('window.visualViewport?.addEventListener');
    expect(ctxMenu).toContain('touch-none');
    expect(ctxMenu).not.toContain('onTouchStart={handleBackdropPressStart}');

    const historyPanel = readFile('src/components/history/HistoryPanel.tsx');
    expect(historyPanel).toContain('evaluatePullToRefreshGesture');
    expect(historyPanel).toContain('history-pull-to-refresh-indicator');
    expect(historyPanel).toContain("saveScreenScrollPosition('screen:history'");
  });
});

