import { describe, expect, it } from 'vitest';
import {
  getWorkspacePanelSurfaceKey,
  shouldExitBeforeEnterPanel,
} from '../src/lib/panelNavigation';
import { WORKSPACE_PANEL_EXIT_BEFORE_ENTER_MS } from '../src/lib/panelMotion';

describe('Workspace Panel exitBeforeEnter Orchestration', () => {
  it('defines a positive spring-out exit settle duration constant', () => {
    expect(WORKSPACE_PANEL_EXIT_BEFORE_ENTER_MS).toBeGreaterThan(0);
    expect(WORKSPACE_PANEL_EXIT_BEFORE_ENTER_MS).toBeLessThanOrEqual(250);
  });

  it('maps connectors and plugins to the shared connectors surface', () => {
    expect(getWorkspacePanelSurfaceKey(null)).toBeNull();
    expect(getWorkspacePanelSurfaceKey('history')).toBe('history');
    expect(getWorkspacePanelSurfaceKey('settings')).toBe('settings');
    expect(getWorkspacePanelSurfaceKey('analytics')).toBe('analytics');
    expect(getWorkspacePanelSurfaceKey('connectors')).toBe('connectors');
    expect(getWorkspacePanelSurfaceKey('plugins')).toBe('connectors');
  });

  it('requires exitBeforeEnter only when switching between two distinct open panel surfaces', () => {
    // Opening from closed state or closing to null should not delay
    expect(shouldExitBeforeEnterPanel(null, 'history')).toBe(false);
    expect(shouldExitBeforeEnterPanel('history', null)).toBe(false);
    expect(shouldExitBeforeEnterPanel(null, null)).toBe(false);

    // Same surface transitions (including connectors <-> plugins tab switch) should not exit
    expect(shouldExitBeforeEnterPanel('history', 'history')).toBe(false);
    expect(shouldExitBeforeEnterPanel('connectors', 'plugins')).toBe(false);
    expect(shouldExitBeforeEnterPanel('plugins', 'connectors')).toBe(false);

    // Cross-surface panel switches must run exitBeforeEnter so spring-out completes first
    expect(shouldExitBeforeEnterPanel('history', 'settings')).toBe(true);
    expect(shouldExitBeforeEnterPanel('settings', 'connectors')).toBe(true);
    expect(shouldExitBeforeEnterPanel('plugins', 'history')).toBe(true);
    expect(shouldExitBeforeEnterPanel('analytics', 'settings')).toBe(true);
  });
});
