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

export function notifyConnectorsChanged(): void {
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

  if (result) return result;

  return {
    checkedAt,
    source: 'backend',
    connectors: [],
    activeConnectors: [],
  };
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
      notifyConnectorsChanged();
      return {
        checkedAt: data.checkedAt || new Date().toISOString(),
        source: 'backend',
        connectors: Array.isArray(data.connectors) ? data.connectors : [],
        activeConnectors: Array.isArray(data.connectors)
          ? data.connectors.filter(isConnectorVisibleOnHome)
          : [],
      };
    }
  } catch {
    // Fallback to clean refresh
  }
  notifyConnectorsChanged();
  return fetchActiveConnectorsFromBackend();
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
      notifyConnectorsChanged();
      return {
        checkedAt: data.checkedAt || new Date().toISOString(),
        source: 'backend',
        connectors: Array.isArray(data.connectors) ? data.connectors : [],
        activeConnectors: Array.isArray(data.connectors)
          ? data.connectors.filter(isConnectorVisibleOnHome)
          : [],
      };
    }
  } catch {
    // Fallback to clean refresh
  }
  notifyConnectorsChanged();
  return fetchActiveConnectorsFromBackend();
}

export function useActiveConnectors() {
  const [connectors, setConnectors] = useState<ActiveConnector[]>([]);
  const [activeConnectors, setActiveConnectors] = useState<ActiveConnector[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [checkedAt, setCheckedAt] = useState<string>('');

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const snapshot = await fetchActiveConnectorsFromBackend(signal);
      if (signal?.aborted) return;
      setConnectors(snapshot.connectors);
      setActiveConnectors(snapshot.activeConnectors.filter(isConnectorVisibleOnHome));
      setCheckedAt(snapshot.checkedAt);
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);

    const handleRefreshEvent = () => {
      void refresh();
    };

    const events = [
      ACTIVE_CONNECTORS_UPDATED_EVENT,
      'manus_connectors_state_changed',
      'manus_workspace_auth_changed',
      'manus_connector_token_refreshed',
      'storage',
    ];
    for (const evt of events) {
      window.addEventListener(evt, handleRefreshEvent);
    }

    const unsubscribeAuth = auth?.onAuthStateChanged?.(() => {
      void refresh();
    });

    return () => {
      controller.abort();
      for (const evt of events) {
        window.removeEventListener(evt, handleRefreshEvent);
      }
      if (typeof unsubscribeAuth === 'function') unsubscribeAuth();
    };
  }, [refresh]);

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
