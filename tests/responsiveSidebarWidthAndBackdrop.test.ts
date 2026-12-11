import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { evaluateSidebarSwipeClose } from '../src/lib/touchOptimization';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Deku AI — Responsive Sidebar Width, Outside-Tap Backdrop & Theme Consistency', () => {
  const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');
  const themeSrc = readRepoFile('src/context/ThemeContext.tsx');
  const settingsStoreSrc = readRepoFile('src/lib/settingsStore.ts');

  it('1. configures responsive sidebar widths: exact 80% mobile (80vw) and ~20% desktop (20vw) with reasonable max-width and no horizontal overflow', () => {
    // Must not use 96vw near-fullscreen width
    expect(sidebarSrc).not.toContain('w-[96vw]');
    expect(sidebarSrc).not.toContain('max-w-[420px]');

    // Mobile width: exact 80vw leaving 20% visible backdrop
    expect(sidebarSrc).toContain('w-[80vw]');
    expect(sidebarSrc).toContain('max-w-[80vw]');
    expect(sidebarSrc).toContain('overflow-x-hidden');

    // Desktop width: ~20vw with reasonable min/max widths
    expect(sidebarSrc).toContain('lg:w-[20vw]');
    expect(sidebarSrc).toContain('lg:min-w-[248px]');
    expect(sidebarSrc).toContain('lg:max-w-[320px]');
  });

  it('2. keeps remaining screen visible behind a subtle dimmed backdrop and closes immediately on outside tap without click pass-through', () => {
    expect(sidebarSrc).toContain('data-testid="sidebar-mobile-backdrop"');
    expect(sidebarSrc).toContain('bg-black/45 dark:bg-black/60');
    expect(sidebarSrc).toContain('touch-none overscroll-contain select-none');

    // Outside tap closes immediately and stops propagation
    const backdropBlockMatch = sidebarSrc.match(
      /data-testid="sidebar-mobile-backdrop"[\s\S]*?\/>/
    );
    expect(backdropBlockMatch).not.toBeNull();
    const backdropBlock = backdropBlockMatch![0];
    expect(backdropBlock).toContain('e.preventDefault()');
    expect(backdropBlock).toContain('e.stopPropagation()');
    expect(backdropBlock).toContain('closeSidebar()');
    expect(backdropBlock).not.toContain('lg:hidden');

    // Inside tap on sidebar stops propagation so it never closes the sidebar
    const asideOpenMatch = sidebarSrc.match(
      /data-testid="chatgpt-style-sidebar"[\s\S]*?className=/
    );
    expect(asideOpenMatch).not.toBeNull();
    expect(asideOpenMatch![0]).toContain('onClick={(e) => e.stopPropagation()}');
    expect(asideOpenMatch![0]).toContain('onPointerDown={(e) => e.stopPropagation()}');
  });

  it('3. intercepts Android back button (popstate & backbutton) and Escape key to close the open sidebar first', () => {
    expect(sidebarSrc).toContain('dekuSidebarOpen: true');
    expect(sidebarSrc).toContain("window.addEventListener('popstate', handlePopState)");
    expect(sidebarSrc).toContain("document.addEventListener('backbutton', handleHardwareBackButton)");
    expect(sidebarSrc).toContain("window.addEventListener('keydown', handleKeyDown)");
    expect(sidebarSrc).toContain('window.history.replaceState');
  });

  it('4. locks background scrolling while the sidebar is open and cleans up on close/unmount without scroll locking bugs', () => {
    expect(sidebarSrc).toContain("document.body.style.overflow = 'hidden'");
    expect(sidebarSrc).toContain("document.documentElement.dataset.sidebarOpen = 'true'");
    expect(sidebarSrc).toContain('document.body.style.overflow = prevBodyOverflow');
    expect(sidebarSrc).toContain('delete document.documentElement.dataset.sidebarOpen');
  });

  it('5. synchronizes global Light/Dark theme state across ThemeContext, settingsStore, and Sidebar', () => {
    expect(sidebarSrc).toContain("import { useTheme } from '@/context/ThemeContext'");
    expect(sidebarSrc).toContain('const { resolvedTheme } = useTheme()');
    expect(sidebarSrc).toContain('data-theme={resolvedTheme}');
    expect(sidebarSrc).toContain('bg-[#F7F7F8] dark:bg-[#202020]');

    expect(themeSrc).toContain("window.addEventListener('manus_settings_updated', handleSettingsUpdated)");
    expect(themeSrc).toContain("window.addEventListener('storage', handleStorageChange)");
    expect(themeSrc).toContain('root.dataset.theme = active');
    expect(themeSrc).toContain('root.style.colorScheme = active');

    expect(settingsStoreSrc).toContain("localStorage.setItem('theme', updated.theme)");
    expect(settingsStoreSrc).toContain("localStorage.setItem('theme', defaults.theme)");
  });

  it('6. preserves existing Deku AI navigation items, chat history, bottom Chat/profile bar, and smooth animations without layout shift', () => {
    for (const label of ['Images', 'Library', 'Customize', 'Projects', 'Explore']) {
      expect(sidebarSrc).toContain(`label: '${label}'`);
    }
    expect(sidebarSrc).toContain('data-testid="sidebar-bottom-nav"');
    expect(sidebarSrc).toContain('data-testid="sidebar-new-chat-button"');
    expect(sidebarSrc).toContain('data-testid="sidebar-profile-button"');
    expect(sidebarSrc).toContain('data-testid="sidebar-collapse-button"');
    expect(sidebarSrc).toContain('gpu-accelerated');
    expect(sidebarSrc).toContain('duration-[260ms]');
    expect(sidebarSrc).toContain('cubic-bezier(0.22,1,0.36,1)');
  });

  it('7. enhances mobile sidebar swipe-to-close gesture across drawer & backdrop without hijacking vertical scrolls', () => {
    // Threshold drag closes sidebar
    expect(
      evaluateSidebarSwipeClose({
        isDragging: true,
        dragOffsetX: -90,
        drawerWidth: 300,
        velocityX: -0.2,
        startX: 220,
        startY: 200,
        endX: 130,
        endY: 205,
        durationMs: 320,
      })
    ).toBe(true);

    // Quick left flick closes sidebar even with shorter travel
    expect(
      evaluateSidebarSwipeClose({
        isDragging: true,
        dragOffsetX: -32,
        drawerWidth: 300,
        velocityX: -0.55,
        startX: 200,
        startY: 200,
        endX: 168,
        endY: 204,
        durationMs: 65,
      })
    ).toBe(true);

    // Short hesitant drag or vertical scroll does NOT close sidebar
    expect(
      evaluateSidebarSwipeClose({
        isDragging: true,
        dragOffsetX: -18,
        drawerWidth: 300,
        velocityX: -0.1,
        startX: 200,
        startY: 200,
        endX: 182,
        endY: 215,
        durationMs: 250,
      })
    ).toBe(false);

    expect(
      evaluateSidebarSwipeClose({
        isDragging: false,
        dragOffsetX: 0,
        drawerWidth: 300,
        velocityX: 0,
        startX: 150,
        startY: 300,
        endX: 130,
        endY: 160,
        durationMs: 200,
      })
    ).toBe(false);

    // Wired on both drawer and backdrop, respecting horizontal scrollables
    expect(sidebarSrc).toContain('data-swipe-close-enabled="true"');
    expect(sidebarSrc).toContain('evaluateSidebarSwipeClose');
    expect(sidebarSrc).toContain('isWithinHorizontalScrollable(e.target)');
    expect(sidebarSrc).toContain('handleSidebarTouchCancel');
  });

  it('8. improves sidebar transition accessibility (zero-slide reduced motion, dialog semantics, inert, focus restoration)', () => {
    expect(sidebarSrc).toContain('role="dialog"');
    expect(sidebarSrc).toContain('aria-modal={isOpen ? true : undefined}');
    expect(sidebarSrc).toContain('aria-label="Navigation sidebar"');
    expect(sidebarSrc).toContain('el.inert = !isOpen');
    expect(sidebarSrc).toContain('previouslyFocusedRef');
    expect(sidebarSrc).toContain('motion-reduce:transition-none');
    expect(sidebarSrc).toContain("transitionEnd: { x: '-100%' }");
  });

  it('9. removes the Galaxy UI feature from Sidebar and App routes', () => {
    const appSrc = readRepoFile('src/App.tsx');
    expect(sidebarSrc).not.toContain('sidebar-explore-galaxy');
    expect(sidebarSrc).not.toContain('Galaxy UI');
    expect(sidebarSrc).not.toContain('preloadGalaxyCollectionPage');
    expect(appSrc).not.toContain('path="/galaxy"');
    expect(appSrc).not.toContain('GalaxyCollectionPage');
  });
});
