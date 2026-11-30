import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { computeAttachmentMenuViewportMetrics } from '../src/lib/attachmentMenuLayout';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Plus (+) AttachmentMenu Dynamic Viewport & Scroll Architecture', () => {
  it('adapts menu maxHeight across small Android portrait, landscape, tablet, desktop, and open keyboard', () => {
    // Small Android portrait (e.g. 360x640 with Android gesture/nav bar safe area)
    const smallPortrait = computeAttachmentMenuViewportMetrics({
      innerHeight: 640,
      visualViewportHeight: 640,
      safeAreaTop: 24,
      safeAreaBottom: 16,
    });
    expect(smallPortrait.maxHeightPx).toBeLessThan(640);
    expect(smallPortrait.maxHeightPx).toBeGreaterThan(500);
    expect(smallPortrait.collisionPaddingTop).toBeGreaterThanOrEqual(34);
    expect(smallPortrait.collisionPaddingBottom).toBeGreaterThanOrEqual(28);
    expect(smallPortrait.keyboardInsetPx).toBe(0);

    // Small Android portrait with virtual keyboard open (visualViewport shrinks to 340px)
    const keyboardOpen = computeAttachmentMenuViewportMetrics({
      innerHeight: 740,
      visualViewportHeight: 340,
      visualViewportOffsetTop: 0,
      safeAreaBottom: 16,
    });
    expect(keyboardOpen.keyboardInsetPx).toBe(400);
    expect(keyboardOpen.maxHeightPx).toBeLessThan(340);
    expect(keyboardOpen.maxHeightPx).toBeGreaterThanOrEqual(160);
    expect(keyboardOpen.collisionPaddingBottom).toBeGreaterThanOrEqual(420);

    // Mobile landscape (e.g. 800x360)
    const landscape = computeAttachmentMenuViewportMetrics({
      innerHeight: 360,
      visualViewportHeight: 360,
    });
    expect(landscape.maxHeightPx).toBeLessThan(360);
    expect(landscape.maxHeightPx).toBeGreaterThanOrEqual(300);

    // Desktop viewport (e.g. 1440x900)
    const desktop = computeAttachmentMenuViewportMetrics({
      innerHeight: 900,
      visualViewportHeight: 900,
    });
    expect(desktop.maxHeightPx).toBeGreaterThan(800);
    expect(desktop.maxHeightPx).toBeLessThan(900);
  });

  it('configures dynamic max-height, collision avoidance, internal scrolling, safe areas, and touch disambiguation in AttachmentMenu.tsx', () => {
    const src = readRepoFile('src/components/chat/AttachmentMenu.tsx');

    // Dynamic viewport tracking and collision guards
    expect(src).toContain('readCurrentAttachmentMenuViewportMetrics');
    expect(src).toContain('window.visualViewport');
    expect(src).toContain('orientationchange');
    expect(src).toContain('avoidCollisions={true}');
    expect(src).toContain('sticky="always"');
    expect(src).toContain('--radix-popover-content-available-height');
    expect(src).toContain('var(--app-viewport-height, 100dvh)');
    expect(src).toContain('env(safe-area-inset-top, 0px)');
    expect(src).toContain('env(safe-area-inset-bottom, 0px)');

    // Internal scrolling container with bottom padding & touch safeguards
    expect(src).toContain('data-testid="attachment-menu-scroll-container"');
    expect(src).toContain('overflow-y-auto');
    expect(src).toContain('overscroll-y-contain');
    expect(src).toContain('touch-pan-y');
    expect(src).toContain('attachTapScrollDisambiguation');
    expect(src).toContain('data-no-edge-swipe="true"');
    expect(src).toContain('pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]');

    // Preserves strict section ordering (Features -> PLUGINS -> Utilities) and all existing utilities
    const menuSection = src.slice(src.indexOf('data-testid="attachment-menu-scroll-container"'));
    const featuresIdx = menuSection.indexOf('data-testid="plus-menu-features-section"');
    const pluginsIdx = menuSection.indexOf('data-testid="plus-menu-plugins-section"');
    const utilitiesIdx = menuSection.indexOf('data-testid="plus-menu-utilities-section"');
    expect(featuresIdx).toBeGreaterThan(-1);
    expect(pluginsIdx).toBeGreaterThan(featuresIdx);
    expect(utilitiesIdx).toBeGreaterThan(pluginsIdx);

    const utilityItems = [
      'Voice call',
      'Camera',
      'Live screen share',
      'Live transcribe',
      'Photos',
      'Files',
      'Connectors',
    ];
    let prevIndex = utilitiesIdx;
    for (const label of utilityItems) {
      const idx = menuSection.indexOf(label, prevIndex);
      expect(idx).toBeGreaterThan(prevIndex);
      prevIndex = idx;
    }
    expect(src).toContain('rounded-[28px]');
    expect(src).toContain('dark:bg-[#202124]');
  });
});
