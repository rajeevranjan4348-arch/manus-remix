export type ActiveWorkspacePanel =
  | 'connectors'
  | 'plugins'
  | 'history'
  | 'settings'
  | 'analytics'
  | null;

const VALID_PANELS = new Set<string>([
  'connectors',
  'plugins',
  'history',
  'settings',
  'analytics',
]);

export const PANEL_QUERY_PARAM = 'panel';

export function parsePanelFromSearch(search: string): ActiveWorkspacePanel {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
    const raw = params.get(PANEL_QUERY_PARAM)?.trim().toLowerCase() ?? '';
    if (VALID_PANELS.has(raw)) {
      return raw as Exclude<ActiveWorkspacePanel, null>;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildSearchWithPanel(
  currentSearch: string,
  panel: ActiveWorkspacePanel,
): string {
  const params = new URLSearchParams(
    currentSearch ? (currentSearch.startsWith('?') ? currentSearch : `?${currentSearch}`) : '',
  );

  if (panel && VALID_PANELS.has(panel)) {
    params.set(PANEL_QUERY_PARAM, panel);
  } else {
    params.delete(PANEL_QUERY_PARAM);
  }

  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function isConnectorsPanelActive(panel: ActiveWorkspacePanel): boolean {
  return panel === 'connectors' || panel === 'plugins';
}

export function resolveConnectorsSection(
  panel: ActiveWorkspacePanel,
): 'connectors' | 'plugins' {
  return panel === 'plugins' ? 'plugins' : 'connectors';
}

export type WorkspacePanelSurfaceKey =
  | 'history'
  | 'settings'
  | 'connectors'
  | 'analytics'
  | null;

/**
 * Maps an ActiveWorkspacePanel value to its underlying modal/drawer surface key.
 * Both 'connectors' and 'plugins' share the 'connectors' surface.
 */
export function getWorkspacePanelSurfaceKey(
  panel: ActiveWorkspacePanel,
): WorkspacePanelSurfaceKey {
  if (!panel) return null;
  if (panel === 'connectors' || panel === 'plugins') return 'connectors';
  return panel;
}

/**
 * Determines whether switching from `currentRenderedPanel` to `targetPanel`
 * requires an `exitBeforeEnter` phase so the outgoing panel's spring-out
 * transition completes before the incoming panel begins rendering.
 */
export function shouldExitBeforeEnterPanel(
  currentRenderedPanel: ActiveWorkspacePanel,
  targetPanel: ActiveWorkspacePanel,
): boolean {
  const currentSurface = getWorkspacePanelSurfaceKey(currentRenderedPanel);
  const targetSurface = getWorkspacePanelSurfaceKey(targetPanel);
  return Boolean(currentSurface && targetSurface && currentSurface !== targetSurface);
}
