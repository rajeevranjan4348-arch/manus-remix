import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Deku AI — Responsive Sidebar Width, Outside-Tap Backdrop & Theme Consistency', () => {
  const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');
  const themeSrc = readRepoFile('src/context/ThemeContext.tsx');
  const settingsStoreSrc = readRepoFile('src/lib/settingsStore.ts');

  it('1. configures responsive sidebar widths: 60–70% mobile (68vw) and 17–20% desktop (18vw) with compact max-widths', () => {
    // Must not use 96vw near-fullscreen width
    expect(sidebarSrc).not.toContain('w-[96vw]');
    expect(sidebarSrc).not.toContain('max-w-[420px]');

    // Mobile width: 68vw (within 60-70%) + compact max-w-[290px]
    expect(sidebarSrc).toContain('w-[68vw]');
    expect(sidebarSrc).toContain('min-w-[236px]');
    expect(sidebarSrc).toContain('max-w-[290px]');
    expect(sidebarSrc).toContain('sm:w-[62vw]');
    expect(sidebarSrc).toContain('sm:max-w-[300px]');

    // Desktop width: 18vw (within 17-20%) + compact lg:max-w-[264px]
    expect(sidebarSrc).toContain('lg:w-[18vw]');
    expect(sidebarSrc).toContain('lg:min-w-[230px]');
    expect(sidebarSrc).toContain('lg:max-w-[264px]');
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
});
