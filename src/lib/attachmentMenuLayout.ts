/**
 * Dynamic viewport & collision layout calculator for the Plus (+) AttachmentMenu.
 *
 * Ensures the menu:
 * - Never extends beyond the visible screen height (including Android nav bars & safe areas)
 * - Dynamically adapts to orientation changes and virtual keyboard appearance via VisualViewport
 * - Stays anchored cleanly above/below the Plus (+) trigger without clipping first or last items
 */

export interface AttachmentMenuViewportInput {
  innerHeight: number;
  visualViewportHeight?: number;
  visualViewportOffsetTop?: number;
  safeAreaTop?: number;
  safeAreaBottom?: number;
}

export interface AttachmentMenuViewportMetrics {
  /** Maximum height in px that keeps the popover completely inside the visible viewport */
  maxHeightPx: number;
  /** Top collision padding in px (accounts for status bar / safe area) */
  collisionPaddingTop: number;
  /** Bottom collision padding in px (accounts for Android nav bar, safe area, and open keyboard) */
  collisionPaddingBottom: number;
  /** Horizontal collision padding in px */
  collisionPaddingHorizontal: number;
  /** Detected virtual keyboard height in px (0 when closed) */
  keyboardInsetPx: number;
}

const MIN_USABLE_MENU_HEIGHT_PX = 160;
const BASE_EDGE_PADDING_PX = 12;
const KEYBOARD_DETECTION_THRESHOLD_PX = 80;

export function computeAttachmentMenuViewportMetrics(
  input: AttachmentMenuViewportInput
): AttachmentMenuViewportMetrics {
  const layoutHeight = Math.max(240, Math.round(Number.isFinite(input.innerHeight) ? input.innerHeight : 760));
  const vvHeight =
    typeof input.visualViewportHeight === 'number' &&
    Number.isFinite(input.visualViewportHeight) &&
    input.visualViewportHeight > 0
      ? Math.round(input.visualViewportHeight)
      : layoutHeight;
  const vvOffsetTop =
    typeof input.visualViewportOffsetTop === 'number' &&
    Number.isFinite(input.visualViewportOffsetTop) &&
    input.visualViewportOffsetTop > 0
      ? Math.round(input.visualViewportOffsetTop)
      : 0;

  const safeTop = Math.max(0, Math.round(Number.isFinite(input.safeAreaTop) ? input.safeAreaTop! : 0));
  const safeBottom = Math.max(0, Math.round(Number.isFinite(input.safeAreaBottom) ? input.safeAreaBottom! : 0));

  const visibleHeight = Math.min(layoutHeight, vvHeight);
  const rawKeyboardDiff = Math.max(0, layoutHeight - vvHeight - vvOffsetTop);
  const keyboardInsetPx = rawKeyboardDiff >= KEYBOARD_DETECTION_THRESHOLD_PX ? rawKeyboardDiff : 0;

  const collisionPaddingTop = Math.max(BASE_EDGE_PADDING_PX, safeTop + 10) + vvOffsetTop;
  const collisionPaddingBottom =
    Math.max(BASE_EDGE_PADDING_PX, safeBottom + 12) + keyboardInsetPx;
  const collisionPaddingHorizontal = BASE_EDGE_PADDING_PX;

  // Leave top + bottom breathing room inside the live visible viewport so neither edge can clip
  const verticalMargins = Math.max(BASE_EDGE_PADDING_PX, safeTop + 10) + Math.max(BASE_EDGE_PADDING_PX, safeBottom + 12) + 8;
  const maxHeightPx = Math.max(
    MIN_USABLE_MENU_HEIGHT_PX,
    Math.round(visibleHeight - verticalMargins)
  );

  return {
    maxHeightPx,
    collisionPaddingTop,
    collisionPaddingBottom,
    collisionPaddingHorizontal,
    keyboardInsetPx,
  };
}

/**
 * Reads live browser / Android WebView viewport metrics cleanly.
 */
export function readCurrentAttachmentMenuViewportMetrics(): AttachmentMenuViewportMetrics {
  if (typeof window === 'undefined') {
    return computeAttachmentMenuViewportMetrics({ innerHeight: 760 });
  }
  const vv = window.visualViewport;
  return computeAttachmentMenuViewportMetrics({
    innerHeight: window.innerHeight,
    visualViewportHeight: vv?.height,
    visualViewportOffsetTop: vv?.offsetTop,
  });
}
