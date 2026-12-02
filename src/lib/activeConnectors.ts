import { useCallback, useEffect, useState } from 'react';
import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';
import { auth, getInMemoryGoogleOAuthToken } from './firebase';
import { getDisabledWorkspaceApps, setWorkspaceAppLinkedState } from './workspaceConnectionStatus';

export type ActiveConnectorStatus =
  | 'active'
  | 'disconnected'
  | 'disabled'
  | 'expired'
  | 'unconfigured'
  | 'error';

export interface ActiveConnector {
  id: string;
  name: string;
  category: 'workspace' | 'storage' | 'notes' | 'developer' | 'communication';
  description: string;
  enabled: boolean;
  connected: boolean;
  status: ActiveConnectorStatus;
  supportsStudySources: boolean;
  accountEmail?: string | null;
  accountName?: string | null;
  expiresAt?: string | null;
  lastVerifiedAt: string;
  isDemo?: boolean;
  isPlaceholder?: boolean;
  errorMessage?: string | null;
}

export interface ActiveConnectorsSnapshot {
  checkedAt: string;
  source: 'backend';
  connectors: ActiveConnector[];
  activeConnectors: ActiveConnector[];
  error?: string;
}

export const ACTIVE_CONNECTORS_UPDATED_EVENT = 'manus_connectors_updated';
export const ENABLED_CONNECTORS_STORAGE_KEY = 'manus_enabled_connectors';
export const DEFAULT_ENABLED_CONNECTORS: string[] = [
  'web_search',
  'code_sandbox',
  'charts',
  'gmail',
  'calendar',
  'drive',
];

export function getEnabledConnectorIds(): string[] {
  if (typeof localStorage === 'undefined') {
    return [...DEFAULT_ENABLED_CONNECTORS];
  }
  try {
    const raw = localStorage.getItem(ENABLED_CONNECTORS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ENABLED_CONNECTORS];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return Array.from(
        new Set(
          parsed
            .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
            .map((item) => item.trim())
        )
      );
    }
  } catch {
    // ignore corrupted storage
  }
  return [...DEFAULT_ENABLED_CONNECTORS];
}

export function setEnabledConnectorIds(ids: string[]): string[] {
  const normalized = Array.from(
    new Set(
      ids
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
    )
  );
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ENABLED_CONNECTORS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACTIVE_CONNECTORS_UPDATED_EVENT, { detail: normalized }));
    window.dispatchEvent(new CustomEvent('manus_connectors_state_changed', { detail: normalized }));
  }
  return normalized;
}

export function toggleEnabledConnectorId(connectorId: string): { next: string[]; enabled: boolean } {
  const current = getEnabledConnectorIds();
  const willEnable = !current.includes(connectorId);
  const next = willEnable
    ? [...current, connectorId]
    : current.filter((id) => id !== connectorId);
  const persisted = setEnabledConnectorIds(next);
  return { next: persisted, enabled: willEnable };
}

export function useEnabledConnectors() {
  const [enabledConnectors, setEnabledState] = useState<string[]>(() => getEnabledConnectorIds());

  useEffect(() => {
    const sync = () => {
      setEnabledState(getEnabledConnectorIds());
    };
    if (typeof window === 'undefined') return;
    window.addEventListener(ACTIVE_CONNECTORS_UPDATED_EVENT, sync);
    window.addEventListener('manus_connectors_state_changed', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(ACTIVE_CONNECTORS_UPDATED_EVENT, sync);
      window.removeEventListener('manus_connectors_state_changed', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setEnabledConnectors = useCallback((ids: string[]) => {
    const next = setEnabledConnectorIds(ids);
    setEnabledState(next);
    return next;
  }, []);

  const toggleConnector = useCallback((connectorId: string) => {
    const result = toggleEnabledConnectorId(connectorId);
    setEnabledState(result.next);
    return result;
  }, []);

  return {
    enabledConnectors,
    setEnabledConnectors,
    toggleConnector,
  };
}

/**
 * Single source of truth for Home Page connector visibility on the client.
 * Displays ONLY connectors where:
 *   enabled === true && connected === true && status === 'active'
 * Hides disconnected, disabled, expired, unconfigured, failed/unavailable, demo, and placeholder connectors.
 */
export function isConnectorVisibleOnHome(connector: Partial<ActiveConnector> | null | undefined): boolean {
  if (!connector) return false;
  if (connector.isDemo === true || connector.isPlaceholder === true) return false;
  if (connector.enabled !== true) return false;
  if (connector.connected !== true) return false;
  if (connector.status !== 'active') return false;
  if (connector.expiresAt) {
    const expMs = Date.parse(connector.expiresAt);
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

async function buildConnectorApiHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  const authHeader = await getFirebaseAuthorizationHeader();
  if (authHeader) {
    headers['Authorization'] = authHeader;
  }

  const googleToken = getInMemoryGoogleOAuthToken();
  if (googleToken) {
    headers['x-google-authorization'] = `Bearer ${googleToken}`;
  }

  const email = auth?.currentUser?.email;
  if (email) {
    headers['x-user-email'] = email;
  }

  const disabledApps = getDisabledWorkspaceApps();
  if (disabledApps.length > 0) {
    headers['x-disabled-apps'] = disabledApps.join(',');
  }

  return headers;
}

// Shared module-level cache & in-flight deduplication so multiple mounted consumers
// (Home, AttachmentMenu, ChatView, ConnectorsStorePanel) share one network fetch.
const CONNECTORS_CACHE_TTL_MS = 5000;
let cachedConnectorsSnapshot: ActiveConnectorsSnapshot | null = null;
let cachedConnectorsAtMs = 0;
let inFlightConnectorsFetch: Promise<ActiveConnectorsSnapshot> | null = null;
const snapshotListeners = new Set<(snapshot: ActiveConnectorsSnapshot) => void>();
let sharedEventsAttached = false;
let coalescedRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let sharedAuthUnsubscribe: (() => void) | null = null;

function publishSnapshot(snapshot: ActiveConnectorsSnapshot): void {
  cachedConnectorsSnapshot = snapshot;
  cachedConnectorsAtMs = Date.now();
  snapshotListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {}
  });
}

function invalidateConnectorsCache(): void {
  cachedConnectorsAtMs = 0;
}

export function notifyConnectorsChanged(): void {
  invalidateConnectorsCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ACTIVE_CONNECTORS_UPDATED_EVENT));
    window.dispatchEvent(new CustomEvent('manus_connectors_state_changed'));
  }
}

export async function fetchActiveConnectorsFromBackend(signal?: AbortSignal): Promise<ActiveConnectorsSnapshot> {
  const checkedAt = new Date().toISOString();
  const headers = await buildConnectorApiHeaders();

  const tryEndpoint = async (url: string): Promise<ActiveConnectorsSnapshot | null> => {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal,
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) return null;
      const data = await res.json();
      if (!data || !Array.isArray(data.connectors)) return null;
      const allConnectors: ActiveConnector[] = data.connectors;
      const activeConnectors = allConnectors.filter(isConnectorVisibleOnHome);
      return {
        checkedAt: data.checkedAt || checkedAt,
        source: 'backend',
        connectors: allConnectors,
        activeConnectors,
      };
    } catch {
      return null;
    }
  };

  const result =
    (await tryEndpoint('/api/connectors/active')) ||
    (await tryEndpoint('/.netlify/functions/connectors'));

  if (result) {
    publishSnapshot(result);
    return result;
  }

  const fallback: ActiveConnectorsSnapshot = {
    checkedAt,
    source: 'backend',
    connectors: [],
    activeConnectors: [],
  };
  publishSnapshot(fallback);
  return fallback;
}

async function fetchSharedActiveConnectors(force = false): Promise<ActiveConnectorsSnapshot> {
  const now = Date.now();
  if (!force && cachedConnectorsSnapshot && now - cachedConnectorsAtMs < CONNECTORS_CACHE_TTL_MS) {
    return cachedConnectorsSnapshot;
  }
  if (inFlightConnectorsFetch) {
    return inFlightConnectorsFetch;
  }
  inFlightConnectorsFetch = fetchActiveConnectorsFromBackend().finally(() => {
    inFlightConnectorsFetch = null;
  });
  return inFlightConnectorsFetch;
}

function scheduleCoalescedRefresh(): void {
  invalidateConnectorsCache();
  if (coalescedRefreshTimer !== null) {
    clearTimeout(coalescedRefreshTimer);
  }
  coalescedRefreshTimer = setTimeout(() => {
    coalescedRefreshTimer = null;
    if (snapshotListeners.size > 0) {
      void fetchSharedActiveConnectors(true);
    }
  }, 120);
}

function ensureSharedConnectorEvents(): void {
  if (sharedEventsAttached || typeof window === 'undefined') return;
  sharedEventsAttached = true;

  const events = [
    ACTIVE_CONNECTORS_UPDATED_EVENT,
    'manus_connectors_state_changed',
    'manus_workspace_auth_changed',
    'manus_connector_token_refreshed',
    'storage',
  ];
  for (const evt of events) {
    window.addEventListener(evt, scheduleCoalescedRefresh);
  }

  const unsub = auth?.onAuthStateChanged?.(() => {
    scheduleCoalescedRefresh();
  });
  if (typeof unsub === 'function') {
    sharedAuthUnsubscribe = unsub;
  }
}

function cleanupSharedConnectorEventsIfIdle(): void {
  if (!sharedEventsAttached || snapshotListeners.size > 0 || typeof window === 'undefined') return;
  sharedEventsAttached = false;
  if (coalescedRefreshTimer !== null) {
    clearTimeout(coalescedRefreshTimer);
    coalescedRefreshTimer = null;
  }
  const events = [
    ACTIVE_CONNECTORS_UPDATED_EVENT,
    'manus_connectors_state_changed',
    'manus_workspace_auth_changed',
    'manus_connector_token_refreshed',
    'storage',
  ];
  for (const evt of events) {
    window.removeEventListener(evt, scheduleCoalescedRefresh);
  }
  if (sharedAuthUnsubscribe) {
    sharedAuthUnsubscribe();
    sharedAuthUnsubscribe = null;
  }
}

export async function toggleConnectorEnabledOnBackend(
  connectorId: string,
  enabled: boolean
): Promise<ActiveConnectorsSnapshot> {
  const safeId = connectorId.trim().toLowerCase();
  // Mirror Google Workspace app toggle locally for header propagation
  if (['drive', 'gmail', 'calendar', 'sheets'].includes(safeId)) {
    setWorkspaceAppLinkedState(safeId as any, enabled);
  }
  const headers = await buildConnectorApiHeaders();
  try {
    const res = await fetch('/api/connectors/toggle', {
      method: 'POST',
      headers,
      body: JSON.stringify({ connectorId: safeId, enabled }),
    });
    if (res.ok) {
      const data = await res.json();
      const snapshot: ActiveConnectorsSnapshot = {
        checkedAt: data.checkedAt || new Date().toISOString(),
        source: 'backend',
        connectors: Array.isArray(data.connectors) ? data.connectors : [],
        activeConnectors: Array.isArray(data.connectors)
          ? data.connectors.filter(isConnectorVisibleOnHome)
          : [],
      };
      publishSnapshot(snapshot);
      notifyConnectorsChanged();
      return snapshot;
    }
  } catch {
    // Fallback to clean refresh
  }
  notifyConnectorsChanged();
  return fetchSharedActiveConnectors(true);
}

export async function disconnectConnectorOnBackend(
  connectorId: string
): Promise<ActiveConnectorsSnapshot> {
  const safeId = connectorId.trim().toLowerCase();
  if (['drive', 'gmail', 'calendar', 'sheets'].includes(safeId)) {
    setWorkspaceAppLinkedState(safeId as any, false);
  }
  const headers = await buildConnectorApiHeaders();
  try {
    const res = await fetch(`/api/connectors/${encodeURIComponent(safeId)}/disconnect`, {
      method: 'POST',
      headers,
    });
    if (res.ok) {
      const data = await res.json();
      const snapshot: ActiveConnectorsSnapshot = {
        checkedAt: data.checkedAt || new Date().toISOString(),
        source: 'backend',
        connectors: Array.isArray(data.connectors) ? data.connectors : [],
        activeConnectors: Array.isArray(data.connectors)
          ? data.connectors.filter(isConnectorVisibleOnHome)
          : [],
      };
      publishSnapshot(snapshot);
      notifyConnectorsChanged();
      return snapshot;
    }
  } catch {
    // Fallback to clean refresh
  }
  notifyConnectorsChanged();
  return fetchSharedActiveConnectors(true);
}

export function useActiveConnectors() {
  const [connectors, setConnectors] = useState<ActiveConnector[]>(
    () => cachedConnectorsSnapshot?.connectors ?? []
  );
  const [activeConnectors, setActiveConnectors] = useState<ActiveConnector[]>(
    () => cachedConnectorsSnapshot?.activeConnectors.filter(isConnectorVisibleOnHome) ?? []
  );
  const [loading, setLoading] = useState<boolean>(() => cachedConnectorsSnapshot === null);
  const [checkedAt, setCheckedAt] = useState<string>(() => cachedConnectorsSnapshot?.checkedAt ?? '');

  const applySnapshot = useCallback((snapshot: ActiveConnectorsSnapshot) => {
    setConnectors(snapshot.connectors);
    setActiveConnectors(snapshot.activeConnectors.filter(isConnectorVisibleOnHome));
    setCheckedAt(snapshot.checkedAt);
    setLoading(false);
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const snapshot = await fetchSharedActiveConnectors(true);
      if (signal?.aborted) return;
      applySnapshot(snapshot);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [applySnapshot]);

  useEffect(() => {
    let active = true;
    const listener = (snapshot: ActiveConnectorsSnapshot) => {
      if (!active) return;
      applySnapshot(snapshot);
    };

    snapshotListeners.add(listener);
    ensureSharedConnectorEvents();

    void fetchSharedActiveConnectors(false).then((snapshot) => {
      if (active) applySnapshot(snapshot);
    });

    return () => {
      active = false;
      snapshotListeners.delete(listener);
      cleanupSharedConnectorEventsIfIdle();
    };
  }, [applySnapshot]);

  const activeStudyConnectors = activeConnectors.filter((c) => c.supportsStudySources);

  return {
    connectors,
    activeConnectors,
    activeStudyConnectors,
    loading,
    checkedAt,
    refresh,
  };
}
