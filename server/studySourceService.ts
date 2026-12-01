import { unzipSync, strFromU8 } from 'fflate';
import { getUserToken } from './connectorsService';
import { resolveBackendGoogleIntegrations } from './workspaceIntegrationsHandler';

export type StudyConnectorId = 'local' | 'drive' | 'docs' | 'onedrive' | 'dropbox' | 'notion';

export interface StudySourceDescriptor {
  id: string;
  name: string;
  connectorId: StudyConnectorId;
  connectorName: string;
  mimeType: string;
  sizeBytes?: number;
  modifiedTime?: string;
  webViewLink?: string;
  accountEmail?: string | null;
}

export interface StudyDocumentReadResult {
  ok: boolean;
  code?:
    | 'UNAUTHENTICATED'
    | 'CONNECTOR_NOT_CONNECTED'
    | 'AUTH_EXPIRED'
    | 'PERMISSION_DENIED'
    | 'SOURCE_NOT_FOUND'
    | 'SOURCE_UNREADABLE'
    | 'UNSUPPORTED_CONNECTOR'
    | 'INVALID_REQUEST';
  error?: string;
  requiresReconnect?: boolean;
  source?: StudySourceDescriptor;
  extractedText?: string;
  pageCount?: number;
  pdfBase64?: string;
  imageBase64?: string;
  characterCount?: number;
  readAt: string;
}

export interface StudySourcesListResult {
  ok: boolean;
  connectorId: StudyConnectorId;
  connectorName: string;
  accountEmail?: string | null;
  sources: StudySourceDescriptor[];
  code?: StudyDocumentReadResult['code'];
  error?: string;
  requiresReconnect?: boolean;
}

const CONNECTOR_DISPLAY_NAMES: Record<StudyConnectorId, string> = {
  local: 'Local Upload',
  drive: 'Google Drive',
  docs: 'Google Docs',
  onedrive: 'OneDrive',
  dropbox: 'Dropbox',
  notion: 'Notion',
};

const MAX_STUDY_TEXT_CHARS = 48_000;
const MAX_STUDY_BINARY_BYTES = 12 * 1024 * 1024; // 12 MB ceiling for safe serverless memory

function extractBearerToken(header?: string): string {
  const raw = String(header || '').trim();
  return raw.toLowerCase().startsWith('bearer ') ? raw.slice(7).trim() : '';
}

/**
 * Extracts readable text from a DOCX binary buffer using fflate (unzip word/document.xml).
 */
export function extractTextFromDocxBuffer(buffer: Uint8Array): string {
  try {
    const entries = unzipSync(buffer);
    const docXmlBytes = entries['word/document.xml'];
    if (!docXmlBytes) return '';
    const xml = strFromU8(docXmlBytes);
    const paragraphs = xml
      .replace(/<w:p[^>]*>/g, '\n')
      .replace(/<w:tab\s*\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return paragraphs.slice(0, MAX_STUDY_TEXT_CHARS);
  } catch {
    return '';
  }
}

/**
 * Extracts readable text and approximate page count from a PDF buffer when uncompressed text operators exist.
 * Note: For compressed/scanned PDFs, we also retain safe bounded pdfBase64 so Gemini reads the real PDF natively.
 */
export function extractTextFromPdfBuffer(buffer: Uint8Array): { text: string; pageCount: number } {
  const latin1 = Buffer.from(buffer).toString('latin1');
  const pageMatches = latin1.match(/\/Type\s*\/Page\b/g);
  const pageCount = Math.max(1, pageMatches ? pageMatches.length : 1);

  const chunks: string[] = [];
  // Extract literal PDF text strings inside Tj / TJ operators
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tjRegex.exec(latin1)) !== null) {
    const decoded = match[1]
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
      .trim();
    if (decoded.length >= 2) {
      chunks.push(decoded);
    }
    if (chunks.join(' ').length > MAX_STUDY_TEXT_CHARS) break;
  }

  let extracted = chunks.join(' ').replace(/\s{2,}/g, ' ').trim();
  if (extracted.length < 40) {
    // Fallback to clean printable ASCII runs excluding PDF structural keywords
    const asciiRuns = latin1
      .replace(/stream[\s\S]*?endstream/g, ' ')
      .match(/[A-Za-z][A-Za-z0-9 ,.;:?!'"()\-/%]{12,}/g);
    if (asciiRuns) {
      extracted = asciiRuns
        .filter((s) => !/^(?:obj|endobj|xref|trailer|startxref|FlateDecode|FontDescriptor|MediaBox|Resources|Catalog)/i.test(s.trim()))
        .join('\n')
        .slice(0, MAX_STUDY_TEXT_CHARS)
        .trim();
    }
  }

  return {
    text: extracted.slice(0, MAX_STUDY_TEXT_CHARS),
    pageCount,
  };
}

/**
 * Verifies Google OAuth access token for Drive/Docs access on the backend.
 */
async function verifyGoogleDriveToken(googleAuthHeader?: string, disabledIds?: string[]): Promise<{
  ok: boolean;
  token: string;
  email: string | null;
  code?: StudyDocumentReadResult['code'];
  error?: string;
}> {
  const token = extractBearerToken(googleAuthHeader);
  if (!token) {
    return {
      ok: false,
      token: '',
      email: null,
      code: 'CONNECTOR_NOT_CONNECTED',
      error: 'Google Drive is not connected. Connect Google Workspace in Settings → Connectors to study Drive documents.',
    };
  }
  const verification = await resolveBackendGoogleIntegrations({
    authorizationHeader: `Bearer ${token}`,
    disabledAppIds: disabledIds,
  });
  const driveItem = verification.integrations.find((i) => i.id === 'drive');
  if (!verification.authenticated || !driveItem || driveItem.status !== 'connected' || !driveItem.scopeGranted) {
    return {
      ok: false,
      token: '',
      email: null,
      code: 'AUTH_EXPIRED',
      error: 'Your Google Drive authorization has expired or is missing file-read permissions. Please reconnect Google Workspace.',
    };
  }
  return {
    ok: true,
    token,
    email: verification.accountEmail,
  };
}

/**
 * Lists documents ONLY from the single explicitly requested authorized connector.
 * Never queries other connectors or merges results across accounts.
 */
export async function listStudySourcesForConnector(params: {
  userId: string;
  connectorId: StudyConnectorId;
  query?: string;
  googleAuthorizationHeader?: string;
  userEmailHeader?: string;
  disabledConnectorIds?: string[];
}): Promise<StudySourcesListResult> {
  const connectorId = params.connectorId;
  const connectorName = CONNECTOR_DISPLAY_NAMES[connectorId] || connectorId;
  const searchQuery = String(params.query || '').trim().slice(0, 120);

  if (connectorId === 'local') {
    return {
      ok: true,
      connectorId: 'local',
      connectorName: 'Local Upload',
      sources: [],
    };
  }

  // 1. Google Drive / Google Docs (strictly isolated to Google Drive API)
  if (connectorId === 'drive' || connectorId === 'docs') {
    const authCheck = await verifyGoogleDriveToken(params.googleAuthorizationHeader, params.disabledConnectorIds);
    if (!authCheck.ok) {
      return {
        ok: false,
        connectorId,
        connectorName,
        sources: [],
        code: authCheck.code,
        error: authCheck.error,
        requiresReconnect: authCheck.code === 'AUTH_EXPIRED' || authCheck.code === 'CONNECTOR_NOT_CONNECTED',
      };
    }

    const qParts = ['trashed = false'];
    if (connectorId === 'docs') {
      qParts.push("mimeType = 'application/vnd.google-apps.document'");
    } else {
      qParts.push(
        "(mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' or mimeType = 'text/plain' or mimeType = 'text/markdown')"
      );
    }
    if (searchQuery) {
      qParts.push(`name contains '${searchQuery.replace(/'/g, "\\'")}'`);
    }

    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('q', qParts.join(' and '));
    url.searchParams.set('pageSize', '25');
    url.searchParams.set('orderBy', 'modifiedTime desc');
    url.searchParams.set('fields', 'files(id,name,mimeType,size,modifiedTime,webViewLink)');

    try {
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${authCheck.token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'AUTH_EXPIRED',
          error: 'Google Drive access expired or lacks read permission. Please reconnect.',
          requiresReconnect: true,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'SOURCE_UNREADABLE',
          error: `Could not list files from ${connectorName} (HTTP ${res.status}).`,
        };
      }
      const data: any = await res.json();
      const files = Array.isArray(data?.files) ? data.files : [];
      return {
        ok: true,
        connectorId,
        connectorName,
        accountEmail: authCheck.email,
        sources: files.map((f: any) => ({
          id: String(f.id),
          name: String(f.name || 'Untitled document'),
          connectorId,
          connectorName,
          mimeType: String(f.mimeType || 'application/octet-stream'),
          sizeBytes: f.size ? Number(f.size) : undefined,
          modifiedTime: f.modifiedTime,
          webViewLink: f.webViewLink,
          accountEmail: authCheck.email,
        })),
      };
    } catch (err: any) {
      return {
        ok: false,
        connectorId,
        connectorName,
        sources: [],
        code: 'SOURCE_UNREADABLE',
        error: err?.message || `Failed to reach ${connectorName}.`,
      };
    }
  }

  // 2. Third-party connectors (OneDrive, Dropbox, Notion) — enforce server-side token & isolation
  const tokenObj = getUserToken(params.userId, connectorId);
  if (!tokenObj?.accessToken) {
    return {
      ok: false,
      connectorId,
      connectorName,
      sources: [],
      code: 'CONNECTOR_NOT_CONNECTED',
      error: `${connectorName} is not connected or authorization has expired. Reconnect ${connectorName} in Settings → Connectors.`,
      requiresReconnect: true,
    };
  }
  if (tokenObj.expiresAt && tokenObj.expiresAt <= Date.now()) {
    return {
      ok: false,
      connectorId,
      connectorName,
      sources: [],
      code: 'AUTH_EXPIRED',
      error: `Your ${connectorName} session has expired. Please reconnect ${connectorName} to continue studying.`,
      requiresReconnect: true,
    };
  }

  try {
    if (connectorId === 'onedrive') {
      const endpoint = searchQuery
        ? `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(searchQuery)}')?$top=25`
        : 'https://graph.microsoft.com/v1.0/me/drive/root/children?$top=25';
      const res = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${tokenObj.accessToken}` },
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'AUTH_EXPIRED',
          error: 'OneDrive authorization expired. Please reconnect OneDrive.',
          requiresReconnect: true,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'SOURCE_UNREADABLE',
          error: `OneDrive returned HTTP ${res.status}.`,
        };
      }
      const data: any = await res.json();
      const items = (Array.isArray(data?.value) ? data.value : []).filter((it: any) => Boolean(it?.file));
      return {
        ok: true,
        connectorId,
        connectorName,
        accountEmail: tokenObj.user?.email || null,
        sources: items.map((it: any) => ({
          id: String(it.id),
          name: String(it.name || 'OneDrive file'),
          connectorId: 'onedrive',
          connectorName: 'OneDrive',
          mimeType: String(it.file?.mimeType || 'application/octet-stream'),
          sizeBytes: typeof it.size === 'number' ? it.size : undefined,
          modifiedTime: it.lastModifiedDateTime,
          webViewLink: it.webUrl,
          accountEmail: tokenObj.user?.email || null,
        })),
      };
    }

    if (connectorId === 'dropbox') {
      const endpoint = searchQuery
        ? 'https://api.dropboxapi.com/2/files/search_v2'
        : 'https://api.dropboxapi.com/2/files/list_folder';
      const payload = searchQuery
        ? { query: searchQuery, options: { max_results: 25 } }
        : { path: '', recursive: false, limit: 25 };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenObj.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'AUTH_EXPIRED',
          error: 'Dropbox authorization expired. Please reconnect Dropbox.',
          requiresReconnect: true,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'SOURCE_UNREADABLE',
          error: `Dropbox returned HTTP ${res.status}.`,
        };
      }
      const data: any = await res.json();
      const rawEntries = searchQuery
        ? (Array.isArray(data?.matches) ? data.matches.map((m: any) => m?.metadata?.metadata) : [])
        : (Array.isArray(data?.entries) ? data.entries : []);
      const files = rawEntries.filter((e: any) => e && e['.tag'] === 'file');
      return {
        ok: true,
        connectorId,
        connectorName,
        accountEmail: tokenObj.user?.email || null,
        sources: files.map((f: any) => ({
          id: String(f.path_lower || f.id),
          name: String(f.name || 'Dropbox file'),
          connectorId: 'dropbox',
          connectorName: 'Dropbox',
          mimeType: String(f.name || '').toLowerCase().endsWith('.pdf')
            ? 'application/pdf'
            : String(f.name || '').toLowerCase().endsWith('.docx')
              ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              : 'text/plain',
          sizeBytes: typeof f.size === 'number' ? f.size : undefined,
          modifiedTime: f.server_modified,
          accountEmail: tokenObj.user?.email || null,
        })),
      };
    }

    if (connectorId === 'notion') {
      const res = await fetch('https://api.notion.com/v1/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenObj.accessToken}`,
          'Notion-Version': '2022-06-28',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: searchQuery || undefined,
          filter: { value: 'page', property: 'object' },
          page_size: 25,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'AUTH_EXPIRED',
          error: 'Notion authorization expired. Please reconnect Notion.',
          requiresReconnect: true,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          connectorId,
          connectorName,
          sources: [],
          code: 'SOURCE_UNREADABLE',
          error: `Notion returned HTTP ${res.status}.`,
        };
      }
      const data: any = await res.json();
      const pages = Array.isArray(data?.results) ? data.results : [];
      return {
        ok: true,
        connectorId,
        connectorName,
        accountEmail: tokenObj.user?.email || null,
        sources: pages.map((p: any) => {
          const titleProp = Object.values(p?.properties || {}).find(
            (prop: any) => prop && prop.type === 'title' && Array.isArray(prop.title)
          ) as any;
          const titleText =
            titleProp?.title?.map((t: any) => t?.plain_text || '').join('').trim() || 'Untitled Notion Page';
          return {
            id: String(p.id),
            name: titleText,
            connectorId: 'notion',
            connectorName: 'Notion',
            mimeType: 'text/markdown',
            modifiedTime: p.last_edited_time,
            webViewLink: p.url,
            accountEmail: tokenObj.user?.email || null,
          };
        }),
      };
    }

    return {
      ok: false,
      connectorId,
      connectorName,
      sources: [],
      code: 'UNSUPPORTED_CONNECTOR',
      error: `Connector "${connectorName}" does not provide readable study documents.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      connectorId,
      connectorName,
      sources: [],
      code: 'SOURCE_UNREADABLE',
      error: err?.message || `Unable to contact ${connectorName}.`,
    };
  }
}

/**
 * Reads ONLY the single explicitly selected source from the specified authorized connector.
 * Enforces strict source isolation: never searches other connectors, never falls back to another file.
 */
export async function readIsolatedStudySource(params: {
  userId: string;
  connectorId: StudyConnectorId;
  sourceId?: string;
  sourceName?: string;
  mimeType?: string;
  googleAuthorizationHeader?: string;
  userEmailHeader?: string;
  disabledConnectorIds?: string[];
  localFileBase64?: string;
  localFileText?: string;
}): Promise<StudyDocumentReadResult> {
  const readAt = new Date().toISOString();
  const connectorId = params.connectorId;
  const connectorName = CONNECTOR_DISPLAY_NAMES[connectorId] || connectorId;
  const sourceId =
    String(params.sourceId || '').trim() ||
    (connectorId === 'local' ? `local_${String(params.sourceName || Date.now()).trim()}` : '');

  if (!sourceId) {
    return {
      ok: false,
      code: 'INVALID_REQUEST',
      error: 'A specific source or document must be selected before reading.',
      readAt,
    };
  }

  // 1. Local file upload (PDF, DOCX, TXT, MD)
  if (connectorId === 'local') {
    const fileName = String(params.sourceName || sourceId).slice(0, 180);
    const mimeType = String(params.mimeType || 'application/octet-stream');
    const lowerName = fileName.toLowerCase();

    if (params.localFileBase64) {
      const rawBase64 = params.localFileBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.byteLength === 0) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `The uploaded file "${fileName}" is empty (0 bytes) and cannot be analyzed.`,
          readAt,
        };
      }
      if (buf.byteLength > MAX_STUDY_BINARY_BYTES) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `The uploaded file "${fileName}" exceeds the 12 MB Study Mode processing limit.`,
          readAt,
        };
      }

      if (
        mimeType === 'image/png' ||
        mimeType === 'image/jpeg' ||
        mimeType === 'image/jpg' ||
        mimeType === 'image/webp' ||
        /\.(png|jpe?g|webp)$/i.test(lowerName)
      ) {
        const resolvedMime =
          mimeType && mimeType.startsWith('image/')
            ? mimeType === 'image/jpg'
              ? 'image/jpeg'
              : mimeType
            : lowerName.endsWith('.png')
              ? 'image/png'
              : lowerName.endsWith('.webp')
                ? 'image/webp'
                : 'image/jpeg';
        return {
          ok: true,
          source: {
            id: sourceId,
            name: fileName,
            connectorId: 'local',
            connectorName: 'Local Upload',
            mimeType: resolvedMime,
            sizeBytes: buf.byteLength,
          },
          extractedText: `[Uploaded study image: ${fileName}]`,
          imageBase64: rawBase64,
          characterCount: buf.byteLength,
          readAt,
        };
      }

      if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
        const parsed = extractTextFromPdfBuffer(buf);
        return {
          ok: true,
          source: {
            id: sourceId,
            name: fileName,
            connectorId: 'local',
            connectorName: 'Local Upload',
            mimeType: 'application/pdf',
            sizeBytes: buf.byteLength,
          },
          extractedText: parsed.text,
          pageCount: parsed.pageCount,
          pdfBase64: rawBase64,
          characterCount: parsed.text.length,
          readAt,
        };
      }

      if (
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        lowerName.endsWith('.docx')
      ) {
        const text = extractTextFromDocxBuffer(buf);
        if (!text.trim()) {
          return {
            ok: false,
            code: 'SOURCE_UNREADABLE',
            error: `Could not extract readable text from "${fileName}". Verify the DOCX file is not corrupted or password-protected.`,
            readAt,
          };
        }
        return {
          ok: true,
          source: {
            id: sourceId,
            name: fileName,
            connectorId: 'local',
            connectorName: 'Local Upload',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            sizeBytes: buf.byteLength,
          },
          extractedText: text,
          characterCount: text.length,
          readAt,
        };
      }

      const decoded = buf.toString('utf8').slice(0, MAX_STUDY_TEXT_CHARS).trim();
      if (!decoded) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `No readable text content was found in "${fileName}".`,
          readAt,
        };
      }
      return {
        ok: true,
        source: {
          id: sourceId,
          name: fileName,
          connectorId: 'local',
          connectorName: 'Local Upload',
          mimeType,
          sizeBytes: buf.byteLength,
        },
        extractedText: decoded,
        characterCount: decoded.length,
        readAt,
      };
    }

    const plainText = String(params.localFileText || '').trim().slice(0, MAX_STUDY_TEXT_CHARS);
    if (!plainText) {
      return {
        ok: false,
        code: 'SOURCE_UNREADABLE',
        error: `No readable content was provided for "${fileName}". Please re-upload the document.`,
        readAt,
      };
    }
    return {
      ok: true,
      source: {
        id: sourceId,
        name: fileName,
        connectorId: 'local',
        connectorName: 'Local Upload',
        mimeType,
      },
      extractedText: plainText,
      characterCount: plainText.length,
      readAt,
    };
  }

  // 2. Google Drive / Google Docs — strictly fetch ONLY the selected fileId
  if (connectorId === 'drive' || connectorId === 'docs') {
    const authCheck = await verifyGoogleDriveToken(params.googleAuthorizationHeader, params.disabledConnectorIds);
    if (!authCheck.ok) {
      return {
        ok: false,
        code: authCheck.code,
        error: authCheck.error,
        requiresReconnect: authCheck.code === 'AUTH_EXPIRED',
        readAt,
      };
    }

    const safeFileId = encodeURIComponent(sourceId);
    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${safeFileId}?fields=id,name,mimeType,size,modifiedTime,webViewLink`,
        {
          headers: { Authorization: `Bearer ${authCheck.token}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (metaRes.status === 401 || metaRes.status === 403) {
        return {
          ok: false,
          code: 'AUTH_EXPIRED',
          error: 'Google Drive authorization expired or access to this file was denied. Please reconnect Google Workspace.',
          requiresReconnect: true,
          readAt,
        };
      }
      if (metaRes.status === 404) {
        return {
          ok: false,
          code: 'SOURCE_NOT_FOUND',
          error: 'The selected Google Drive document could not be found. It may have been moved or deleted.',
          readAt,
        };
      }
      if (!metaRes.ok) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `Google Drive returned HTTP ${metaRes.status} while inspecting the document.`,
          readAt,
        };
      }

      const meta: any = await metaRes.json();
      const mimeType = String(meta?.mimeType || params.mimeType || '');
      const name = String(meta?.name || params.sourceName || 'Drive Document');
      const source: StudySourceDescriptor = {
        id: String(meta.id || sourceId),
        name,
        connectorId,
        connectorName,
        mimeType,
        sizeBytes: meta.size ? Number(meta.size) : undefined,
        modifiedTime: meta.modifiedTime,
        webViewLink: meta.webViewLink,
        accountEmail: authCheck.email,
      };

      // Google Docs / Slides / Sheets -> export to plain text
      if (mimeType === 'application/vnd.google-apps.document') {
        const expRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${safeFileId}/export?mimeType=text/plain`,
          {
            headers: { Authorization: `Bearer ${authCheck.token}` },
            signal: AbortSignal.timeout(10000),
          }
        );
        if (!expRes.ok) {
          return {
            ok: false,
            code: 'SOURCE_UNREADABLE',
            error: `Could not export "${name}" from Google Docs (HTTP ${expRes.status}).`,
            readAt,
          };
        }
        const text = (await expRes.text()).slice(0, MAX_STUDY_TEXT_CHARS).trim();
        return {
          ok: true,
          source,
          extractedText: text,
          characterCount: text.length,
          readAt,
        };
      }

      // Binary media download (PDF, DOCX, TXT, MD)
      const mediaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${safeFileId}?alt=media`,
        {
          headers: { Authorization: `Bearer ${authCheck.token}` },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (mediaRes.status === 401 || mediaRes.status === 403) {
        return {
          ok: false,
          code: 'AUTH_EXPIRED',
          error: `Authorization expired while downloading "${name}" from Google Drive.`,
          requiresReconnect: true,
          readAt,
        };
      }
      if (!mediaRes.ok) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `Could not download "${name}" from Google Drive (HTTP ${mediaRes.status}).`,
          readAt,
        };
      }

      const arrayBuf = await mediaRes.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (buf.byteLength > MAX_STUDY_BINARY_BYTES) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `"${name}" exceeds the 12 MB Study Mode file limit.`,
          readAt,
        };
      }

      if (mimeType === 'application/pdf' || name.toLowerCase().endsWith('.pdf')) {
        const parsed = extractTextFromPdfBuffer(buf);
        return {
          ok: true,
          source,
          extractedText: parsed.text,
          pageCount: parsed.pageCount,
          pdfBase64: buf.toString('base64'),
          characterCount: parsed.text.length,
          readAt,
        };
      }

      if (
        mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        name.toLowerCase().endsWith('.docx')
      ) {
        const text = extractTextFromDocxBuffer(buf);
        if (!text) {
          return {
            ok: false,
            code: 'SOURCE_UNREADABLE',
            error: `Could not extract text from "${name}".`,
            readAt,
          };
        }
        return {
          ok: true,
          source,
          extractedText: text,
          characterCount: text.length,
          readAt,
        };
      }

      const text = buf.toString('utf8').slice(0, MAX_STUDY_TEXT_CHARS).trim();
      return {
        ok: true,
        source,
        extractedText: text,
        characterCount: text.length,
        readAt,
      };
    } catch (err: any) {
      return {
        ok: false,
        code: 'SOURCE_UNREADABLE',
        error: err?.message || 'Network failure while reading Google Drive document.',
        readAt,
      };
    }
  }

  // 3. OneDrive / Dropbox / Notion — strict per-connector backend token check
  const tokenObj = getUserToken(params.userId, connectorId);
  if (!tokenObj?.accessToken) {
    return {
      ok: false,
      code: 'CONNECTOR_NOT_CONNECTED',
      error: `${connectorName} is not connected. Connect ${connectorName} in Settings → Connectors to read this source.`,
      requiresReconnect: true,
      readAt,
    };
  }
  if (tokenObj.expiresAt && tokenObj.expiresAt <= Date.now()) {
    return {
      ok: false,
      code: 'AUTH_EXPIRED',
      error: `${connectorName} authorization expired. Please reconnect ${connectorName}.`,
      requiresReconnect: true,
      readAt,
    };
  }

  try {
    if (connectorId === 'onedrive') {
      const contentRes = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(sourceId)}/content`,
        {
          headers: { Authorization: `Bearer ${tokenObj.accessToken}` },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (contentRes.status === 401 || contentRes.status === 403) {
        return {
          ok: false,
          code: 'AUTH_EXPIRED',
          error: 'OneDrive authorization expired. Please reconnect OneDrive.',
          requiresReconnect: true,
          readAt,
        };
      }
      if (!contentRes.ok) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `Could not read selected OneDrive file (HTTP ${contentRes.status}).`,
          readAt,
        };
      }
      const buf = Buffer.from(await contentRes.arrayBuffer());
      const name = params.sourceName || 'OneDrive Document';
      const mimeType = params.mimeType || contentRes.headers.get('content-type') || 'application/octet-stream';
      const source: StudySourceDescriptor = {
        id: sourceId,
        name,
        connectorId: 'onedrive',
        connectorName: 'OneDrive',
        mimeType,
        sizeBytes: buf.byteLength,
        accountEmail: tokenObj.user?.email || null,
      };
      if (mimeType.includes('pdf') || name.toLowerCase().endsWith('.pdf')) {
        const parsed = extractTextFromPdfBuffer(buf);
        return {
          ok: true,
          source,
          extractedText: parsed.text,
          pageCount: parsed.pageCount,
          pdfBase64: buf.byteLength <= MAX_STUDY_BINARY_BYTES ? buf.toString('base64') : undefined,
          characterCount: parsed.text.length,
          readAt,
        };
      }
      if (name.toLowerCase().endsWith('.docx')) {
        const text = extractTextFromDocxBuffer(buf);
        return { ok: true, source, extractedText: text, characterCount: text.length, readAt };
      }
      const text = buf.toString('utf8').slice(0, MAX_STUDY_TEXT_CHARS).trim();
      return { ok: true, source, extractedText: text, characterCount: text.length, readAt };
    }

    if (connectorId === 'dropbox') {
      const dlRes = await fetch('https://content.dropboxapi.com/2/files/download', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenObj.accessToken}`,
          'Dropbox-API-Arg': JSON.stringify({ path: sourceId }),
        },
        signal: AbortSignal.timeout(12000),
      });
      if (dlRes.status === 401 || dlRes.status === 403) {
        return {
          ok: false,
          code: 'AUTH_EXPIRED',
          error: 'Dropbox authorization expired. Please reconnect Dropbox.',
          requiresReconnect: true,
          readAt,
        };
      }
      if (!dlRes.ok) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `Could not download selected Dropbox file (HTTP ${dlRes.status}).`,
          readAt,
        };
      }
      const buf = Buffer.from(await dlRes.arrayBuffer());
      const name = params.sourceName || sourceId.split('/').pop() || 'Dropbox File';
      const mimeType = name.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : name.toLowerCase().endsWith('.docx')
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'text/plain';
      const source: StudySourceDescriptor = {
        id: sourceId,
        name,
        connectorId: 'dropbox',
        connectorName: 'Dropbox',
        mimeType,
        sizeBytes: buf.byteLength,
        accountEmail: tokenObj.user?.email || null,
      };
      if (mimeType === 'application/pdf') {
        const parsed = extractTextFromPdfBuffer(buf);
        return {
          ok: true,
          source,
          extractedText: parsed.text,
          pageCount: parsed.pageCount,
          pdfBase64: buf.byteLength <= MAX_STUDY_BINARY_BYTES ? buf.toString('base64') : undefined,
          characterCount: parsed.text.length,
          readAt,
        };
      }
      if (name.toLowerCase().endsWith('.docx')) {
        const text = extractTextFromDocxBuffer(buf);
        return { ok: true, source, extractedText: text, characterCount: text.length, readAt };
      }
      const text = buf.toString('utf8').slice(0, MAX_STUDY_TEXT_CHARS).trim();
      return { ok: true, source, extractedText: text, characterCount: text.length, readAt };
    }

    if (connectorId === 'notion') {
      const blocksRes = await fetch(
        `https://api.notion.com/v1/blocks/${encodeURIComponent(sourceId)}/children?page_size=100`,
        {
          headers: {
            Authorization: `Bearer ${tokenObj.accessToken}`,
            'Notion-Version': '2022-06-28',
          },
          signal: AbortSignal.timeout(10000),
        }
      );
      if (blocksRes.status === 401 || blocksRes.status === 403) {
        return {
          ok: false,
          code: 'AUTH_EXPIRED',
          error: 'Notion authorization expired or page access was revoked. Please reconnect Notion.',
          requiresReconnect: true,
          readAt,
        };
      }
      if (!blocksRes.ok) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `Could not read selected Notion page (HTTP ${blocksRes.status}).`,
          readAt,
        };
      }
      const data: any = await blocksRes.json();
      const blocks = Array.isArray(data?.results) ? data.results : [];
      const lines: string[] = [];
      for (const block of blocks) {
        const blockType = block?.type;
        const payload = blockType ? block[blockType] : null;
        if (payload && Array.isArray(payload.rich_text)) {
          const line = payload.rich_text.map((rt: any) => rt?.plain_text || '').join('').trim();
          if (line) lines.push(line);
        }
      }
      const text = lines.join('\n').slice(0, MAX_STUDY_TEXT_CHARS).trim();
      if (!text) {
        return {
          ok: false,
          code: 'SOURCE_UNREADABLE',
          error: `The selected Notion page "${params.sourceName || sourceId}" contains no readable text blocks.`,
          readAt,
        };
      }
      return {
        ok: true,
        source: {
          id: sourceId,
          name: params.sourceName || 'Notion Page',
          connectorId: 'notion',
          connectorName: 'Notion',
          mimeType: 'text/markdown',
          accountEmail: tokenObj.user?.email || null,
        },
        extractedText: text,
        characterCount: text.length,
        readAt,
      };
    }

    return {
      ok: false,
      code: 'UNSUPPORTED_CONNECTOR',
      error: `Connector "${connectorName}" is not supported for Study Mode document reading.`,
      readAt,
    };
  } catch (err: any) {
    return {
      ok: false,
      code: 'SOURCE_UNREADABLE',
      error: err?.message || `Failed to read document from ${connectorName}.`,
      readAt,
    };
  }
}

/**
 * Builds the strict source-isolation Study Mode system instruction enforced on the backend
 * whenever Study Mode is active with a verified selected source.
 */
export function buildStrictStudyModeSystemBlock(params: {
  sourceName: string;
  connectorName: string;
  pageCount?: number;
  hasReadableContent: boolean;
}): string {
  if (!params.hasReadableContent) {
    return (
      `\n\n[STUDY MODE — STRICT SOURCE ISOLATION (NO READABLE SOURCE)]\n` +
      `- The user selected "${params.sourceName}" (${params.connectorName}), but readable content could NOT be verified.\n` +
      `- NEVER claim you read or analyzed the document.\n` +
      `- NEVER silently substitute general knowledge in place of the missing document.\n` +
      `- Clearly explain that "${params.sourceName}" could not be read and instruct the user to re-upload or reconnect "${params.connectorName}".`
    );
  }

  return (
    `\n\n[STUDY MODE — STRICT SOURCE ISOLATION ACTIVE]\n` +
    `- Active Source: "${params.sourceName}" (Connector: ${params.connectorName}${params.pageCount ? `, Pages: ${params.pageCount}` : ''}).\n` +
    `- MANDATORY RULES:\n` +
    `  1. Base EVERY exam question, answer, summary, definition, MCQ, quiz, revision note, and explanation EXCLUSIVELY on the attached "${params.sourceName}" document.\n` +
    `  2. NEVER pull facts from other connectors, other documents, or outside general knowledge.\n` +
    `  3. Preserve source references, headings, and page/section numbers whenever available in the document.\n` +
    `  4. If the user asks about a topic not covered in "${params.sourceName}", state clearly: "That topic is not covered in ${params.sourceName}."\n` +
    `  5. Organize study outputs cleanly (e.g., Important Exam Questions with Short/Long Answers, Key Definitions, MCQs with answer key, Revision Notes) tailored directly to the user's request.`
  );
}
