import { resolveBackendGoogleIntegrations } from './workspaceIntegrationsHandler';
import { getUserToken, revokeUserToken } from './connectorsService';

export type ActiveConnectorStatus =
  | 'active'
  | 'disconnected'
  | 'disabled'
  | 'expired'
  | 'unconfigured'
  | 'error';

export interface BackendConnectorRecord {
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

export interface ActiveConnectorsResponse {
  checkedAt: string;
  source: 'backend';
  connectors: BackendConnectorRecord[];
  activeConnectors: BackendConnectorRecord[];
}

// Per-user server-side enabled/disabled state overrides (key: `${userId}:${connectorId}`)
const userConnectorEnabledOverrides = new Map<string, boolean>();

const THIRD_PARTY_CONNECTOR_SPECS: Array<{
  id: string;
  name: string;
  category: BackendConnectorRecord['category'];
  description: string;
  supportsStudySources: boolean;
}> = [
  {
    id: 'onedrive',
    name: 'OneDrive',
    category: 'storage',
    description: 'Read selected documents and PDFs from Microsoft OneDrive',
    supportsStudySources: true,
  },
  {
    id: 'dropbox',
    name: 'Dropbox',
    category: 'storage',
    description: 'Access selected PDFs and files stored in Dropbox',
    supportsStudySources: true,
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'notes',
    description: 'Study selected Notion pages and workspace notes',
    supportsStudySources: true,
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'developer',
    description: 'Access authorized repositories, issues, and pull requests',
    supportsStudySources: false,
  },
  {
    id: 'slack',
    name: 'Slack',
    category: 'communication',
    description: 'Search channels and messages in connected Slack workspaces',
    supportsStudySources: false,
  },
  {
    id: 'linear',
    name: 'Linear',
    category: 'developer',
    description: 'Track authorized Linear issues and engineering projects',
    supportsStudySources: false,
  },
];

const EXTRA_GOOGLE_STUDY_CONNECTORS: Array<{
  id: string;
  name: string;
  description: string;
  scopeKeywords: string[];
  supportsStudySources: boolean;
}> = [
  {
    id: 'docs',
    name: 'Google Docs',
    description: 'Read and study selected Google Docs documents',
    scopeKeywords: ['auth/documents', 'auth/drive'],
    supportsStudySources: true,
  },
];

/**
 * Single source of truth for Home Page connector visibility.
 * A connector is ONLY visible when:
 *   enabled === true && connected === true && status === 'active'
 * and it is NOT expired, demo, or placeholder.
 */
export function isConnectorEligibleForHome(connector: Partial<BackendConnectorRecord> | null | undefined): boolean {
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

export function setServerConnectorEnabledState(userId: string, connectorId: string, enabled: boolean): void {
  const safeUser = (userId || '').trim();
  const safeId = connectorId.trim().toLowerCase();
  if (!safeUser || !safeId) return;
  userConnectorEnabledOverrides.set(`${safeUser}:${safeId}`, Boolean(enabled));
}

export function getServerConnectorEnabledState(userId: string, connectorId: string, disabledSet: Set<string>): boolean {
  const safeUser = (userId || '').trim();
  const safeId = connectorId.trim().toLowerCase();
  if (disabledSet.has(safeId)) return false;
  if (!safeUser) return true;
  const override = userConnectorEnabledOverrides.get(`${safeUser}:${safeId}`);
  if (typeof override === 'boolean') return override;
  return true;
}

export function disconnectServerConnector(userId: string, connectorId: string): void {
  const safeUser = (userId || '').trim();
  const safeId = connectorId.trim().toLowerCase();
  if (!safeUser || !safeId) return;
  userConnectorEnabledOverrides.set(`${safeUser}:${safeId}`, false);
  revokeUserToken(safeUser, safeId);
}

/**
 * Evaluates real backend/database connector state for the current user.
 * Never returns hardcoded/demo/unconfigured connectors as active.
 */
export async function resolveBackendActiveConnectors(params: {
  userId: string;
  googleAuthorizationHeader?: string;
  userEmailHeader?: string;
  disabledConnectorIds?: string[];
}): Promise<ActiveConnectorsResponse> {
  const checkedAt = new Date().toISOString();
  const safeUserId = (params.userId || '').trim();
  const disabledSet = new Set(
    (params.disabledConnectorIds || []).map((id) => String(id || '').trim().toLowerCase()).filter(Boolean)
  );

  const records: BackendConnectorRecord[] = [];

  // 1. Evaluate Google Workspace connectors strictly via real Google token verification
  const googleResult = await resolveBackendGoogleIntegrations({
    authorizationHeader: params.googleAuthorizationHeader,
    userEmailHeader: params.userEmailHeader,
    disabledAppIds: Array.from(disabledSet),
  });

  for (const item of googleResult.integrations) {
    const enabled = getServerConnectorEnabledState(safeUserId, item.id, disabledSet);
    const isConnected = googleResult.authenticated && item.status === 'connected' && item.scopeGranted && item.isLinked;
    let status: ActiveConnectorStatus = 'disconnected';
    if (!enabled) {
      status = 'disabled';
    } else if (isConnected) {
      status = 'active';
    } else if (item.status === 'needs_reconnect') {
      status = 'expired';
    } else {
      status = 'disconnected';
    }

    records.push({
      id: item.id,
      name: item.name,
      category: 'workspace',
      description: item.description,
      enabled,
      connected: isConnected,
      status,
      supportsStudySources: item.id === 'drive' || item.id === 'sheets',
      accountEmail: isConnected ? item.accountEmail : null,
      accountName: isConnected ? item.accountEmail : null,
      lastVerifiedAt: item.lastVerifiedAt || checkedAt,
      isDemo: false,
      isPlaceholder: false,
      errorMessage: status === 'expired' ? 'Authorization expired or missing required scope. Reconnect required.' : null,
    });
  }

  // Include Google Docs when Google Drive/Docs scope is genuinely authorized
  const driveRecord = records.find((r) => r.id === 'drive');
  for (const extra of EXTRA_GOOGLE_STUDY_CONNECTORS) {
    const enabled = getServerConnectorEnabledState(safeUserId, extra.id, disabledSet);
    const isConnected = Boolean(driveRecord?.connected);
    const status: ActiveConnectorStatus = !enabled
      ? 'disabled'
      : isConnected
        ? 'active'
        : driveRecord?.status === 'expired'
          ? 'expired'
          : 'disconnected';

    records.push({
      id: extra.id,
      name: extra.name,
      category: 'workspace',
      description: extra.description,
      enabled,
      connected: isConnected,
      status,
      supportsStudySources: extra.supportsStudySources,
      accountEmail: isConnected ? driveRecord?.accountEmail || null : null,
      accountName: isConnected ? driveRecord?.accountName || null : null,
      lastVerifiedAt: checkedAt,
      isDemo: false,
      isPlaceholder: false,
      errorMessage: status === 'expired' ? 'Authorization expired. Reconnect Google Workspace.' : null,
    });
  }

  // 2. Evaluate server-vaulted third-party connectors strictly (never mark demo/unconfigured as active)
  for (const spec of THIRD_PARTY_CONNECTOR_SPECS) {
    const enabled = getServerConnectorEnabledState(safeUserId, spec.id, disabledSet);
    const tokenRecord = safeUserId ? getUserToken(safeUserId, spec.id) : null;
    const isMockOrPlaceholderToken = Boolean(
      tokenRecord?.accessToken &&
      (tokenRecord.accessToken.startsWith('mock_') ||
        tokenRecord.user?.email?.endsWith(`@${spec.id}.com`) && tokenRecord.user?.name === `${spec.id} Account`)
    );
    const isExpired = Boolean(tokenRecord?.expiresAt && tokenRecord.expiresAt <= Date.now());
    const hasRealToken = Boolean(tokenRecord?.accessToken && !isMockOrPlaceholderToken && !isExpired);

    let status: ActiveConnectorStatus = 'disconnected';
    if (!enabled) {
      status = 'disabled';
    } else if (isExpired) {
      status = 'expired';
    } else if (hasRealToken) {
      status = 'active';
    } else {
      status = 'disconnected';
    }

    records.push({
      id: spec.id,
      name: spec.name,
      category: spec.category,
      description: spec.description,
      enabled,
      connected: hasRealToken,
      status,
      supportsStudySources: spec.supportsStudySources,
      accountEmail: hasRealToken ? tokenRecord?.user?.email || null : null,
      accountName: hasRealToken ? tokenRecord?.user?.name || tokenRecord?.user?.login || null : null,
      expiresAt: tokenRecord?.expiresAt ? new Date(tokenRecord.expiresAt).toISOString() : null,
      lastVerifiedAt: checkedAt,
      isDemo: isMockOrPlaceholderToken,
      isPlaceholder: false,
      errorMessage: isExpired ? `${spec.name} authorization expired. Please reconnect.` : null,
    });
  }

  const activeConnectors = records.filter(isConnectorEligibleForHome);

  return {
    checkedAt,
    source: 'backend',
    connectors: records,
    activeConnectors,
  };
}
