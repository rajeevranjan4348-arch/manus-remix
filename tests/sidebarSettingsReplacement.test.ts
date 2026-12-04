import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(rootDir, relPath), 'utf-8');

describe('Sidebar — Replace Logout Button with Settings Button', () => {
  const sidebarSource = readRepoFile('src/components/layout/Sidebar.tsx');
  const appSource = readRepoFile('src/App.tsx');

  it('completely removes the Logout button, LogOut icon import, and sign-out trigger from Sidebar', () => {
    expect(sidebarSource).not.toContain('LogOut');
    expect(sidebarSource).not.toContain('fbSignOut');
    expect(sidebarSource).not.toContain('Sign out of Firebase');
    expect(sidebarSource).not.toContain('Click to sign out');
  });

  it('places the Settings gear icon in the profile menu and prevents duplicate Settings nav items', () => {
    // No duplicate settings entry in top navItems
    expect(sidebarSource).not.toContain("id: 'settings'");

    expect(sidebarSource).toContain('Cloud Synced');
    expect(sidebarSource).toContain('<Settings2');
    expect(sidebarSource).toContain('deku-icon-gear');
    expect(sidebarSource).toContain('handleOpenSettingsNavigation');
  });

  it('reuses the existing sidebar button animation and touch-target classes without adding a new animation library', () => {
    expect(sidebarSource).toContain('manus-sidebar-item-slide');
    expect(sidebarSource).toContain('manus-icon-spring');
    expect(sidebarSource).toContain('manus-touch-target');
    expect(sidebarSource).toContain('transition-colors');
  });

  it('wires active Settings navigation state and opens the existing Settings experience', () => {
    expect(sidebarSource).toContain('isSettingsRouteActive');
    expect(sidebarSource).toContain("location.pathname.startsWith('/settings')");
    expect(sidebarSource).toContain("aria-current={isSettingsRouteActive ? 'page' : undefined}");
    expect(sidebarSource).toContain('handleOpenSettingsNavigation');
    expect(appSource).toContain("isSettingsActive={isSettingsOpen || location.pathname.startsWith('/settings')}");
  });

  it('preserves existing primary navigation buttons and the Projects section', () => {
    expect(sidebarSource).toContain("label: 'Images'");
    expect(sidebarSource).toContain("label: 'Library'");
    expect(sidebarSource).toContain("label: 'Customize'");
    expect(sidebarSource).toContain("label: 'Projects'");
    expect(sidebarSource).toContain("label: 'Explore'");
  });
});
