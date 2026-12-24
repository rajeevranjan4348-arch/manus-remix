import crypto from 'crypto';
import { validateBrowserNavigationUrl } from './sandbox/security';

export interface OAuthSessionState {
  stateToken: string;
  connectorId: string;
  userId?: string;
  createdAt: number;
}

export interface EncryptedTokenData {
  iv: string;
  encryptedData: string;
  authTag: string;
  refreshIv?: string;
  encryptedRefreshToken?: string;
  refreshAuthTag?: string;
  expiresAt?: number;
  refreshCount?: number;
  lastRefreshedAt?: string;
  autoRefresh?: boolean;
  user?: any;
}

export const DEFAULT_CONNECTOR_TOKEN_TTL_MS = 55 * 60 * 1000; // 55 minutes
export const CONNECTOR_TOKEN_REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 minutes buffer

const GOOGLE_CONNECTOR_IDS = new Set([
  'google_workspace',
  'google',
  'drive',
  'sheets',
  'gmail',
  'calendar',
  'docs',
  'slides',
  'chat',
  'tasks',
  'forms',
  'contacts',
  'meet',
  'keep',
]);

// AES-256-GCM key is derived from a deployment secret. Never encrypt with a public fallback.
const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
function getMasterKey(): Buffer {
  const secret = process.env.TOKEN_ENCRYPTION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('TOKEN_ENCRYPTION_SECRET must be configured with at least 32 characters before storing connector tokens.');
  }
  return crypto.scryptSync(secret, 'connector-token-v1', 32);
}

/**
 * Encrypt token string at rest using AES-256-GCM
 */
export function encryptToken(plainText: string): { iv: string; encryptedData: string; authTag: string } {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, getMasterKey(), iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return { iv: iv.toString('hex'), encryptedData: encrypted, authTag };
}

/**
 * Decrypt token string from encrypted data structure
 */
export function decryptToken(encrypted: { iv: string; encryptedData: string; authTag: string }): string {
  const decipher = crypto.createDecipheriv(
    ENCRYPTION_ALGORITHM,
    getMasterKey(),
    Buffer.from(encrypted.iv, 'hex')
  );
  decipher.setAuthTag(Buffer.from(encrypted.authTag, 'hex'));
  let decrypted = decipher.update(encrypted.encryptedData, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

// Per-User Secure Encrypted Token Store (at rest in server memory vault)
// Key: `${userId}:${connectorId}` -> EncryptedTokenData
const userTokenVault = new Map<string, EncryptedTokenData>();
const oauthStateStore = new Map<string, OAuthSessionState>();
const inFlightServerRefreshes = new Map<string, Promise<{
  success: boolean;
  connectorId: string;
  accessToken: string | null;
  expiresAt?: number;
  refreshed: boolean;
  refreshCount?: number;
  user?: any;
  error?: string;
}>>();

const MAX_OAUTH_STATES = 500;
const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;

function pruneExpiredOAuthStates(now = Date.now()): void {
  for (const [token, session] of oauthStateStore.entries()) {
    if (now - session.createdAt > OAUTH_STATE_TTL_MS) {
      oauthStateStore.delete(token);
    }
  }
  while (oauthStateStore.size > MAX_OAUTH_STATES) {
    const oldestKey = oauthStateStore.keys().next().value;
    if (!oldestKey) break;
    oauthStateStore.delete(oldestKey);
  }
}

/**
 * Store provider token securely encrypted at rest for a user
 */
export function storeUserToken(
  userId: string,
  connectorId: string,
  token: string,
  extra?: {
    refreshToken?: string;
    expiresAt?: number;
    refreshCount?: number;
    lastRefreshedAt?: string;
    autoRefresh?: boolean;
    user?: any;
  }
): void {
  const safeUser = (userId || '').trim();
  const safeConnector = (connectorId || '').trim().toLowerCase();
  if (!safeUser || !safeConnector) {
    throw new Error('Explicit userId and connectorId are required to store connector tokens.');
  }
  const key = `${safeUser}:${safeConnector}`;
  const previous = userTokenVault.get(key);
  const enc = encryptToken(token);

  let refreshFields: {
    refreshIv?: string;
    encryptedRefreshToken?: string;
    refreshAuthTag?: string;
  } = {};

  if (extra?.refreshToken) {
    const encRefresh = encryptToken(extra.refreshToken);
    refreshFields = {
      refreshIv: encRefresh.iv,
      encryptedRefreshToken: encRefresh.encryptedData,
      refreshAuthTag: encRefresh.authTag,
    };
  } else if (previous?.encryptedRefreshToken && previous.refreshIv && previous.refreshAuthTag) {
    refreshFields = {
      refreshIv: previous.refreshIv,
      encryptedRefreshToken: previous.encryptedRefreshToken,
      refreshAuthTag: previous.refreshAuthTag,
    };
  }

  userTokenVault.set(key, {
    ...enc,
    ...refreshFields,
    expiresAt: extra?.expiresAt ?? Date.now() + DEFAULT_CONNECTOR_TOKEN_TTL_MS,
    refreshCount: extra?.refreshCount ?? previous?.refreshCount ?? 0,
    lastRefreshedAt: extra?.lastRefreshedAt ?? previous?.lastRefreshedAt,
    autoRefresh: extra?.autoRefresh ?? previous?.autoRefresh ?? true,
    user: extra?.user ?? previous?.user,
  });
}

/**
 * Checks whether a stored user token is expired or approaching expiration within bufferMs.
 */
export function isUserTokenExpiringSoon(
  userId: string,
  connectorId: string,
  bufferMs: number = CONNECTOR_TOKEN_REFRESH_BUFFER_MS
): boolean {
  const safeUser = (userId || '').trim();
  const safeConnector = (connectorId || '').trim().toLowerCase();
  if (!safeUser || !safeConnector) return true;
  const stored = userTokenVault.get(`${safeUser}:${safeConnector}`);
  if (!stored) return true;
  if (!stored.expiresAt) return false;
  return Date.now() + Math.max(0, bufferMs) >= stored.expiresAt;
}

/**
 * Retrieve and decrypt user's provider token. Returns null when missing or expired.
 */
export function getUserToken(
  userId: string,
  connectorId: string
): { accessToken: string; expiresAt?: number; refreshCount?: number; lastRefreshedAt?: string; user?: any } | null {
  const safeUser = (userId || '').trim();
  const safeConnector = (connectorId || '').trim().toLowerCase();
  if (!safeUser || !safeConnector) return null;

  const key = `${safeUser}:${safeConnector}`;
  const stored = userTokenVault.get(key);
  if (!stored) return null;

  if (stored.expiresAt && Date.now() > stored.expiresAt) {
    userTokenVault.delete(key);
    return null;
  }

  try {
    const accessToken = decryptToken(stored);
    return {
      accessToken,
      expiresAt: stored.expiresAt,
      refreshCount: stored.refreshCount,
      lastRefreshedAt: stored.lastRefreshedAt,
      user: stored.user,
    };
  } catch (err) {
    console.warn('[Token Vault Decryption Failed]', err);
    return null;
  }
}

/**
 * Revoke and delete a user's stored provider token from the encrypted server vault.
 */
export function revokeUserToken(userId: string, connectorId: string): boolean {
  const safeUser = (userId || '').trim();
  const safeConnector = (connectorId || '').trim().toLowerCase();
  if (!safeUser || !safeConnector) return false;
  return userTokenVault.delete(`${safeUser}:${safeConnector}`);
}

/**
 * Refreshes a user's connector token via real OAuth2 refresh_token exchange or explicit client-provided token.
 * Deduplicates concurrent refresh calls per user + connector.
 */
export async function refreshUserConnectorToken(
  userId: string,
  connectorId: string,
  options?: {
    force?: boolean;
    clientAccessToken?: string;
    refreshToken?: string;
    expiresInMs?: number;
    user?: any;
  }
): Promise<{
  success: boolean;
  connectorId: string;
  accessToken: string | null;
  expiresAt?: number;
  refreshed: boolean;
  refreshCount?: number;
  user?: any;
  error?: string;
}> {
  const activeUserId = (userId || '').trim();
  const safeConnectorId = (connectorId || '').trim().toLowerCase();
  if (!activeUserId || !safeConnectorId) {
    return {
      success: false,
      connectorId: safeConnectorId,
      accessToken: null,
      refreshed: false,
      error: 'Explicit authenticated userId and connectorId are required.',
    };
  }
  const lockKey = `${activeUserId}:${safeConnectorId}`;

  const existingInFlight = inFlightServerRefreshes.get(lockKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const refreshPromise = (async () => {
    const hasEncryptionSecret = Boolean(
      process.env.TOKEN_ENCRYPTION_SECRET && process.env.TOKEN_ENCRYPTION_SECRET.length >= 32
    );
    const ttlMs = options?.expiresInMs ?? DEFAULT_CONNECTOR_TOKEN_TTL_MS;

    let stored = userTokenVault.get(lockKey);

    // If not forced and token in vault is still fresh, return it without unnecessary rotation
    if (
      !options?.force &&
      stored &&
      !isUserTokenExpiringSoon(activeUserId, safeConnectorId) &&
      hasEncryptionSecret
    ) {
      const current = getUserToken(activeUserId, safeConnectorId);
      if (current?.accessToken) {
        return {
          success: true,
          connectorId: safeConnectorId,
          accessToken: current.accessToken,
          expiresAt: current.expiresAt,
          refreshed: false,
          refreshCount: current.refreshCount ?? 0,
          user: current.user,
        };
      }
    }

    // Attempt decrypting stored refresh token if present
    let decryptedRefreshToken = options?.refreshToken || '';
    if (
      !decryptedRefreshToken &&
      stored?.encryptedRefreshToken &&
      stored.refreshIv &&
      stored.refreshAuthTag &&
      hasEncryptionSecret
    ) {
      try {
        decryptedRefreshToken = decryptToken({
          iv: stored.refreshIv,
          encryptedData: stored.encryptedRefreshToken,
          authTag: stored.refreshAuthTag,
        });
      } catch {
        decryptedRefreshToken = '';
      }
    }

    let nextAccessToken = options?.clientAccessToken?.trim() || '';
    let nextExpiresAt = Date.now() + ttlMs;

    // If Google OAuth2 refresh_token credentials are available, exchange with Google OAuth2 token endpoint
    if (
      GOOGLE_CONNECTOR_IDS.has(safeConnectorId) &&
      decryptedRefreshToken &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      try {
        const res = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_CLIENT_SECRET,
            refresh_token: decryptedRefreshToken,
            grant_type: 'refresh_token',
          }).toString(),
        });
        if (res.ok) {
          const data: any = await res.json();
          if (typeof data.access_token === 'string' && data.access_token.trim()) {
            nextAccessToken = data.access_token.trim();
            const expiresInSec = Number(data.expires_in) || 3300;
            nextExpiresAt = Date.now() + expiresInSec * 1000;
          }
        }
      } catch (err) {
        console.warn('[Connectors Service] Google OAuth2 refresh exchange notice:', err);
      }
    }

    if (!nextAccessToken) {
      return {
        success: false,
        connectorId: safeConnectorId,
        accessToken: null,
        refreshed: false,
        error: 'No active or refreshable token found for connector. Please reconnect your account.',
      };
    }

    const nextRefreshCount = (stored?.refreshCount ?? 0) + 1;
    const nowIso = new Date().toISOString();

    if (hasEncryptionSecret) {
      storeUserToken(activeUserId, safeConnectorId, nextAccessToken, {
        refreshToken: decryptedRefreshToken || undefined,
        expiresAt: nextExpiresAt,
        refreshCount: nextRefreshCount,
        lastRefreshedAt: nowIso,
        user: options?.user ?? stored?.user,
      });
    }

    return {
      success: true,
      connectorId: safeConnectorId,
      accessToken: nextAccessToken,
      expiresAt: nextExpiresAt,
      refreshed: true,
      refreshCount: nextRefreshCount,
      user: options?.user ?? stored?.user,
    };
  })().finally(() => {
    inFlightServerRefreshes.delete(lockKey);
  });

  inFlightServerRefreshes.set(lockKey, refreshPromise);
  return refreshPromise;
}

const VALID_CONNECTOR_ID_RE = /^[a-z0-9_-]{1,32}$/;
const VALID_GITHUB_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const ALLOWED_GITHUB_VISIBILITY = new Set(['all', 'public', 'private']);
const ALLOWED_GITHUB_SORT = new Set(['created', 'updated', 'pushed', 'full_name']);
const ALLOWED_GITHUB_STATE = new Set(['open', 'closed', 'all']);

function parseGitHubOwnerAndRepo(repoInput: unknown): { owner: string; repoName: string } | null {
  const raw = typeof repoInput === 'string' ? repoInput.trim() : '';
  if (!raw) return null;
  const segments = raw.split('/');
  if (segments.length !== 2) return null;
  const [owner, repoName] = segments;
  if (
    !VALID_GITHUB_SEGMENT_RE.test(owner) ||
    !VALID_GITHUB_SEGMENT_RE.test(repoName) ||
    owner === '.' ||
    owner === '..' ||
    repoName === '.' ||
    repoName === '..'
  ) {
    return null;
  }
  return { owner, repoName };
}

function clampGitHubLimit(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(100, Math.max(1, Math.floor(num)));
}

/**
 * Generate CSRF protected OAuth Auth URL bound to an explicit authenticated userId
 */
export function generateOAuthUrl(connectorId: string, redirectUri: string, userId?: string): { url: string; stateToken: string } {
  const safeUser = (userId || '').trim();
  const safeConnector = (connectorId || '').trim().toLowerCase();
  if (!safeUser) {
    throw new Error('Authenticated userId is required to initiate OAuth.');
  }
  if (!VALID_CONNECTOR_ID_RE.test(safeConnector)) {
    throw new Error('Invalid connectorId.');
  }

  pruneExpiredOAuthStates();
  const stateToken = crypto.randomBytes(24).toString('hex');
  oauthStateStore.set(stateToken, {
    stateToken,
    connectorId: safeConnector,
    userId: safeUser,
    createdAt: Date.now()
  });

  const appUrl = process.env.APP_URL || 'https://deku.ai';
  const finalRedirect = redirectUri || `${appUrl}/api/connectors/oauth/callback`;

  let authUrl = '';
  switch (safeConnector) {
    case 'github':
      authUrl = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(process.env.GITHUB_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&state=${stateToken}&scope=repo,user,read:org,notifications`;
      break;
    case 'slack':
      authUrl = `https://slack.com/oauth/v2/authorize?client_id=${encodeURIComponent(process.env.SLACK_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&state=${stateToken}&scope=channels:read,chat:write,search:read`;
      break;
    case 'notion':
      authUrl = `https://api.notion.com/v1/oauth/authorize?client_id=${encodeURIComponent(process.env.NOTION_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&response_type=code&owner=user&state=${stateToken}`;
      break;
    case 'linear':
      authUrl = `https://linear.app/oauth/authorize?client_id=${encodeURIComponent(process.env.LINEAR_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&response_type=code&state=${stateToken}&scope=read,write`;
      break;
    case 'dropbox':
      authUrl = `https://www.dropbox.com/oauth2/authorize?client_id=${encodeURIComponent(process.env.DROPBOX_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&response_type=code&state=${stateToken}`;
      break;
    case 'onedrive':
    case 'outlook':
      authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${encodeURIComponent(process.env.MICROSOFT_CLIENT_ID || '')}&redirect_uri=${encodeURIComponent(finalRedirect)}&response_type=code&state=${stateToken}&scope=files.read.all,mail.read,calendars.read`;
      break;
    default:
      throw new Error(`OAuth authorization is not configured for connector "${safeConnector}".`);
  }

  return { url: authUrl, stateToken };
}

/**
 * Verify OAuth Callback Code and CSRF State Token (strictly bound to userId), then encrypt & store access token
 */
export async function handleOAuthCallback(
  code: string,
  stateToken: string,
  userId?: string
): Promise<{ success: boolean; connectorId?: string; error?: string }> {
  pruneExpiredOAuthStates();
  const safeState = (stateToken || '').trim();
  const session = safeState ? oauthStateStore.get(safeState) : undefined;
  if (!session) {
    return { success: false, error: 'Invalid or expired CSRF state token' };
  }

  // State token valid for 15 minutes
  if (Date.now() - session.createdAt > OAUTH_STATE_TTL_MS) {
    oauthStateStore.delete(safeState);
    return { success: false, error: 'OAuth authorization request expired' };
  }

  const callerUserId = (userId || '').trim();
  if (session.userId && (!callerUserId || callerUserId !== session.userId)) {
    return { success: false, error: 'OAuth state token is not bound to the authenticated user.' };
  }
  const activeUserId = session.userId || callerUserId;
  if (!activeUserId) {
    return { success: false, error: 'Authenticated user identity is required to complete OAuth.' };
  }

  const connectorId = session.connectorId;
  oauthStateStore.delete(safeState);

  if (!code || !code.trim()) {
    return { success: false, connectorId, error: 'Authorization code is required.' };
  }

  let realAccessToken = '';
  let userInfo: any = undefined;

  // Exchange authorization code with real GitHub OAuth secrets only — never mint mock tokens
  if (connectorId === 'github') {
    if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
      return { success: false, connectorId, error: 'GitHub OAuth credentials are not configured on the server.' };
    }
    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          client_id: process.env.GITHUB_CLIENT_ID,
          client_secret: process.env.GITHUB_CLIENT_SECRET,
          code
        })
      });

      if (!tokenRes.ok) {
        return { success: false, connectorId, error: `GitHub OAuth exchange failed (HTTP ${tokenRes.status}).` };
      }
      const tokenData: any = await tokenRes.json();
      if (typeof tokenData?.access_token === 'string' && tokenData.access_token.trim()) {
        realAccessToken = tokenData.access_token.trim();

        const userRes = await fetch('https://api.github.com/user', {
          headers: {
            'Authorization': `Bearer ${realAccessToken}`,
            'User-Agent': 'Deku-App-Connector',
            'Accept': 'application/vnd.github.v3+json'
          }
        });
        if (userRes.ok) {
          const githubProfile: any = await userRes.json();
          userInfo = {
            id: githubProfile.id,
            name: githubProfile.name || githubProfile.login,
            login: githubProfile.login,
            email: githubProfile.email || `${githubProfile.login}@github.user`,
            avatarUrl: githubProfile.avatar_url
          };
        }
      }
    } catch {
      return { success: false, connectorId, error: 'GitHub OAuth token exchange failed.' };
    }
  } else {
    return { success: false, connectorId, error: `OAuth token exchange is not configured for "${connectorId}".` };
  }

  if (!realAccessToken) {
    return { success: false, connectorId, error: 'OAuth provider did not return an access token.' };
  }

  storeUserToken(activeUserId, connectorId, realAccessToken, {
    expiresAt: Date.now() + 30 * 86400 * 1000,
    user: userInfo
  });

  return { success: true, connectorId };
}

/**
 * SSRF Validation Helper (delegates to hardened IPv4/IPv6/obfuscated-IP security policy)
 */
export function isSafeUrl(targetUrl: string): boolean {
  return validateBrowserNavigationUrl(targetUrl).valid;
}

/**
 * GitHub API execution engine (strictly scoped to the authenticated user's OAuth token)
 */
async function executeGitHubApiTool(
  toolName: string,
  args: Record<string, any>,
  token: string | null
): Promise<{ success: boolean; data?: any; error?: string; message?: string }> {
  if (!token || !token.trim()) {
    return {
      success: false,
      error: 'GITHUB_NOT_CONNECTED',
      message: 'Connect your GitHub account before running GitHub actions.',
    };
  }

  const headers: Record<string, string> = {
    'User-Agent': 'Deku-App-Connector',
    'Accept': 'application/vnd.github.v3+json',
    'Authorization': `Bearer ${token.trim()}`,
  };

  try {
    // 1. github_list_repos / listRepositories
    if (toolName === 'github_list_repos' || toolName === 'listRepositories') {
      const visibilityRaw = typeof args.visibility === 'string' ? args.visibility.trim().toLowerCase() : 'all';
      const sortRaw = typeof args.sort === 'string' ? args.sort.trim().toLowerCase() : 'updated';
      const visibility = ALLOWED_GITHUB_VISIBILITY.has(visibilityRaw) ? visibilityRaw : 'all';
      const sort = ALLOWED_GITHUB_SORT.has(sortRaw) ? sortRaw : 'updated';
      const perPage = clampGitHubLimit(args.perPage, 10);

      const queryParams = new URLSearchParams({
        visibility,
        sort,
        per_page: String(perPage),
      });
      const url = `https://api.github.com/user/repos?${queryParams.toString()}`;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        return {
          success: false,
          error: 'GITHUB_API_ERROR',
          message: `GitHub API returned HTTP ${res.status}.`,
        };
      }
      const repos = await res.json();
      const mapped = (Array.isArray(repos) ? repos : []).map((r: any) => ({
        id: r.id,
        name: r.name,
        fullName: r.full_name,
        description: r.description || 'No description provided',
        url: r.html_url,
        stars: r.stargazers_count,
        forks: r.forks_count,
        language: r.language || 'Code',
        openIssuesCount: r.open_issues_count,
        defaultBranch: r.default_branch,
        isPrivate: r.private,
        updatedAt: r.updated_at
      }));
      return {
        success: true,
        data: mapped,
        message: `Retrieved ${mapped.length} repository/repositories from GitHub`
      };
    }

    // 2. github_create_issue
    if (toolName === 'github_create_issue') {
      const parsedRepo = parseGitHubOwnerAndRepo(args.repo);
      if (!parsedRepo) {
        return {
          success: false,
          error: 'INVALID_REPO',
          message: 'A valid "owner/repo" repository identifier is required.',
        };
      }
      const { owner, repoName } = parsedRepo;
      const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 256) : '';
      if (!title) {
        return {
          success: false,
          error: 'INVALID_TITLE',
          message: 'An issue title is required.',
        };
      }
      const body = typeof args.body === 'string' ? args.body.slice(0, 65_000) : '';
      const labels = typeof args.labels === 'string'
        ? args.labels.split(',').map((l: string) => l.trim()).filter(Boolean).slice(0, 10)
        : ['deku-agent'];

      const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/issues`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body, labels })
      });
      if (!res.ok) {
        return {
          success: false,
          error: 'GITHUB_API_ERROR',
          message: `GitHub API returned HTTP ${res.status}.`,
        };
      }
      const issue = await res.json();
      return {
        success: true,
        data: {
          issueNumber: issue.number,
          title: issue.title,
          state: issue.state,
          url: issue.html_url,
          createdAt: issue.created_at,
          author: issue.user?.login || 'authorized-user'
        },
        message: `Created GitHub Issue #${issue.number} "${issue.title}" in ${owner}/${repoName}`
      };
    }

    // 3. github_summarize_prs
    if (toolName === 'github_summarize_prs' || toolName === 'github_list_prs') {
      const parsedRepo = parseGitHubOwnerAndRepo(args.repo);
      if (!parsedRepo) {
        return {
          success: false,
          error: 'INVALID_REPO',
          message: 'A valid "owner/repo" repository identifier is required.',
        };
      }
      const { owner, repoName } = parsedRepo;
      const stateRaw = typeof args.state === 'string' ? args.state.trim().toLowerCase() : 'open';
      const state = ALLOWED_GITHUB_STATE.has(stateRaw) ? stateRaw : 'open';
      const limit = clampGitHubLimit(args.limit, 5);

      const queryParams = new URLSearchParams({
        state,
        per_page: String(limit),
      });
      const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/pulls?${queryParams.toString()}`;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        return {
          success: false,
          error: 'GITHUB_API_ERROR',
          message: `GitHub API returned HTTP ${res.status}.`,
        };
      }
      const prs = await res.json();
      const mappedPrs = (Array.isArray(prs) ? prs : []).map((p: any) => ({
        number: p.number,
        title: p.title,
        author: p.user?.login || 'unknown',
        state: p.state,
        draft: p.draft,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        head: p.head?.ref,
        base: p.base?.ref,
        url: p.html_url,
        summary: p.body ? (p.body.length > 200 ? p.body.slice(0, 200) + '...' : p.body) : 'No description provided'
      }));

      const prSummaryText = mappedPrs.length > 0
        ? mappedPrs.map((p: any) => `- PR #${p.number}: "${p.title}" by @${p.author} (${p.state}${p.draft ? ', Draft' : ''}) - Head: ${p.head} -> Base: ${p.base}`).join('\n')
        : `No ${state} pull requests found for ${owner}/${repoName}.`;

      return {
        success: true,
        data: {
          repository: `${owner}/${repoName}`,
          total: mappedPrs.length,
          pullRequests: mappedPrs,
          formattedSummary: prSummaryText
        },
        message: `Summarized ${mappedPrs.length} pull request(s) for ${owner}/${repoName}`
      };
    }

    // 4. github_search_repositories
    if (toolName === 'github_search_repositories') {
      const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim().slice(0, 256) : '';
      if (!query) {
        return {
          success: false,
          error: 'INVALID_QUERY',
          message: 'A repository search query is required.',
        };
      }
      const queryParams = new URLSearchParams({
        q: query,
        per_page: String(clampGitHubLimit(args.limit ?? args.perPage, 5)),
      });
      const url = `https://api.github.com/search/repositories?${queryParams.toString()}`;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        return {
          success: false,
          error: 'GITHUB_API_ERROR',
          message: `GitHub API returned HTTP ${res.status}.`,
        };
      }
      const searchRes = await res.json();
      const repos = (Array.isArray(searchRes?.items) ? searchRes.items : []).map((r: any) => ({
        name: r.name,
        fullName: r.full_name,
        url: r.html_url,
        stars: r.stargazers_count,
        description: r.description,
        language: r.language
      }));
      return {
        success: true,
        data: repos,
        message: `Found ${repos.length} repository search results for "${query}"`
      };
    }

    return {
      success: false,
      error: 'UNSUPPORTED_TOOL',
      message: `GitHub tool "${toolName}" is not supported.`,
    };
  } catch {
    return {
      success: false,
      error: 'GITHUB_API_ERROR',
      message: 'Failed to communicate with GitHub API.',
    };
  }
}

/**
 * Server Tool Execution Dispatcher
 */
export async function executeServerConnectorTool(
  connectorId: string,
  toolName: string,
  args: Record<string, any>,
  userId?: string
): Promise<{ success: boolean; data?: any; error?: string; message?: string }> {
  const activeUserId = (userId || '').trim();
  if (!activeUserId) {
    return {
      success: false,
      error: 'UNAUTHENTICATED',
      message: 'Authentication is required to execute connector tools.',
    };
  }

  if (connectorId.startsWith('mcp:')) {
    const serverId = connectorId.slice(4).trim();
    try {
      const { defaultMcpBridgeService } = await import('./mcp/mcpBridgeService');
      const result = await defaultMcpBridgeService.callServerTool(
        { userId: activeUserId },
        {
          serverId,
          toolName,
          args,
          approvalToken: typeof args?.__approvalToken === 'string' ? args.__approvalToken : undefined,
        },
      );
      return {
        success: result.ok,
        data: result.requiresApproval
          ? { challenge: result.challenge }
          : (result.structuredContent ?? result.content ?? result.textSummary),
        error: result.requiresApproval
          ? 'APPROVAL_REQUIRED'
          : !result.ok || result.isError
            ? result.textSummary || 'MCP_TOOL_ERROR'
            : undefined,
        message: result.ok
          ? `Executed MCP tool '${toolName}' on server '${serverId}'.`
          : result.textSummary || `MCP tool '${toolName}' failed.`,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.code || 'MCP_EXECUTION_ERROR',
        message: `MCP execution failed for '${toolName}'.`,
      };
    }
  }

  if (connectorId === 'github' || toolName.startsWith('github_')) {
    const userTokenObj = getUserToken(activeUserId, 'github');
    const token = userTokenObj?.accessToken || null;
    return executeGitHubApiTool(toolName, args, token);
  }

  return {
    success: false,
    error: 'CONNECTOR_NOT_IMPLEMENTED',
    message: `Live server tool execution is not configured for connector "${connectorId}".`,
  };
}

/**
 * Return current connectors registry and connection statuses for a user
 */
export function getConnectorsRegistry(userId: string) {
  const safeUser = (userId || '').trim();
  const supported = [
    { id: 'github', name: 'GitHub', slug: 'github', key: 'github', keywords: ['github', 'repository', 'repos', 'pull request', 'issue'] },
    { id: 'slack', name: 'Slack', slug: 'slack', key: 'slack', keywords: ['slack', 'channel', 'message'] },
    { id: 'notion', name: 'Notion', slug: 'notion', key: 'notion', keywords: ['notion', 'page', 'database'] },
    { id: 'linear', name: 'Linear', slug: 'linear', key: 'linear', keywords: ['linear', 'issue', 'ticket'] },
    { id: 'dropbox', name: 'Dropbox', slug: 'dropbox', key: 'dropbox', keywords: ['dropbox', 'file'] },
    { id: 'outlook', name: 'Outlook', slug: 'outlook', key: 'outlook', keywords: ['outlook', 'email', 'calendar'] },
    { id: 'onedrive', name: 'OneDrive', slug: 'onedrive', key: 'onedrive', keywords: ['onedrive', 'document'] },
  ];
  return supported.map(c => {
    const token = safeUser ? getUserToken(safeUser, c.id) : null;
    return {
      ...c,
      connected: Boolean(token),
      authenticated: Boolean(token),
      status: token ? 'connected' : 'not_connected',
    };
  });
}
