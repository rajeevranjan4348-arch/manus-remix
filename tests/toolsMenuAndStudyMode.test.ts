import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  isConnectorEligibleForHome,
  resolveBackendActiveConnectors,
  setServerConnectorEnabledState,
  disconnectServerConnector,
} from '../server/activeConnectorsService';
import {
  buildStrictStudyModeSystemBlock,
  extractTextFromDocxBuffer,
  extractTextFromPdfBuffer,
  listStudySourcesForConnector,
  readIsolatedStudySource,
} from '../server/studySourceService';
import {
  extractStudyModeIsolationMeta,
  parseMultimodalMessageParts,
} from '../server/geminiService';
import { isConnectorVisibleOnHome } from '../src/lib/activeConnectors';
import {
  CHAT_TOOL_REGISTRY,
  STUDY_QUICK_ACTIONS,
  buildIsolatedStudyMessagePayload,
  type StudySelectedSource,
} from '../src/lib/toolRegistry';
import { cleanUserMessage, extractStudySourceBadge } from '../src/components/agent/ChatView';
import { handler as connectorsNetlifyHandler } from '../netlify/functions/connectors';
import { handler as studyNetlifyHandler } from '../netlify/functions/study';

describe('Home Page Active Connector Visibility', () => {
  it('displays ONLY connectors where enabled === true && connected === true && status === "active"', () => {
    const activeConn = {
      id: 'drive',
      name: 'Google Drive',
      enabled: true,
      connected: true,
      status: 'active' as const,
      isDemo: false,
      isPlaceholder: false,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    expect(isConnectorEligibleForHome(activeConn)).toBe(true);
    expect(isConnectorVisibleOnHome(activeConn)).toBe(true);
  });

  it('hides disconnected, disabled, expired, unconfigured, error, demo, and placeholder connectors', () => {
    const hiddenCases = [
      { id: 'drive', enabled: true, connected: false, status: 'disconnected' as const },
      { id: 'drive', enabled: false, connected: true, status: 'active' as const },
      { id: 'drive', enabled: true, connected: true, status: 'disabled' as const },
      { id: 'drive', enabled: true, connected: true, status: 'expired' as const },
      { id: 'drive', enabled: true, connected: true, status: 'unconfigured' as const },
      { id: 'drive', enabled: true, connected: true, status: 'error' as const },
      {
        id: 'notion',
        enabled: true,
        connected: true,
        status: 'active' as const,
        expiresAt: new Date(Date.now() - 5000).toISOString(),
      },
      { id: 'demo_drive', enabled: true, connected: true, status: 'active' as const, isDemo: true },
      { id: 'placeholder', enabled: true, connected: true, status: 'active' as const, isPlaceholder: true },
    ];

    for (const candidate of hiddenCases) {
      expect(isConnectorEligibleForHome(candidate)).toBe(false);
      expect(isConnectorVisibleOnHome(candidate)).toBe(false);
    }
  });

  it('returns zero active connectors from backend when user has no live tokens', async () => {
    const snapshot = await resolveBackendActiveConnectors({
      userId: 'test-user-no-tokens',
      googleAuthorizationHeader: '',
      disabledConnectorIds: [],
    });
    expect(snapshot.source).toBe('backend');
    expect(snapshot.activeConnectors).toEqual([]);
  });

  it('immediately removes a connector when disabled or disconnected on backend', () => {
    setServerConnectorEnabledState('user-toggle-test', 'drive', false);
    disconnectServerConnector('user-toggle-test', 'notion');
    expect(
      isConnectorEligibleForHome({
        id: 'drive',
        enabled: false,
        connected: true,
        status: 'disabled',
      })
    ).toBe(false);
  });
});

describe('Floating Tools Menu — Unified 6-Tool Registry', () => {
  it('registers the exact 6 tools in the exact required order', () => {
    expect(CHAT_TOOL_REGISTRY.map((t) => t.label)).toEqual([
      'Create image',
      'Sketch',
      'Thinking',
      'Deep research',
      'Study',
      'Game Studio',
    ]);
    expect(CHAT_TOOL_REGISTRY.map((t) => t.id)).toEqual([
      'create_image',
      'sketch',
      'thinking',
      'deep_research',
      'study',
      'game_studio',
    ]);
  });

  it('reports capability metadata, backend support, permissions, and cancellation for all 6 tools', () => {
    for (const tool of CHAT_TOOL_REGISTRY) {
      expect(tool.availability).toBe('available');
      expect(tool.backendSupport.endpoint.startsWith('/api/')).toBe(true);
      expect(tool.backendSupport.serverlessCompatible).toBe(true);
      expect(tool.requiredPermissions.length).toBeGreaterThan(0);
      expect(tool.supportsCancellation).toBe(true);
    }
  });

  it('exposes the 6 Study quick actions', () => {
    expect(STUDY_QUICK_ACTIONS.map((a) => a.label)).toEqual([
      'Generate important questions',
      'Summarize this document',
      'Explain a topic',
      'Generate MCQs',
      'Create revision notes',
      'Test my knowledge',
    ]);
  });
});

describe('Connector-Aware Study Mode & Strict Source Isolation', () => {
  it('reads a local PDF in isolation and encodes native PDF inlineData for Gemini', async () => {
    const samplePdfRaw = '%PDF-1.4\n1 0 obj << /Type /Page >> endobj\nBT (Resistance and Resilience Exam Chapter 1) Tj ET\n%%EOF';
    const samplePdfBase64 = Buffer.from(samplePdfRaw, 'latin1').toString('base64');

    const extracted = extractTextFromPdfBuffer(Buffer.from(samplePdfRaw, 'latin1'));
    expect(extracted.pageCount).toBe(1);
    expect(extracted.text).toContain('Resistance and Resilience Exam Chapter 1');

    const readResult = await readIsolatedStudySource({
      userId: 'usr-study-1',
      connectorId: 'local',
      sourceName: 'Resistance and resilience.pdf',
      mimeType: 'application/pdf',
      localFileBase64: samplePdfBase64,
    });

    expect(readResult.ok).toBe(true);
    expect(readResult.source?.name).toBe('Resistance and resilience.pdf');
    expect(readResult.pdfBase64).toBe(samplePdfBase64);

    const sourceState: StudySelectedSource = {
      id: readResult.source!.id,
      name: readResult.source!.name,
      connectorId: 'local',
      connectorName: 'Local Upload',
      mimeType: 'application/pdf',
      pageCount: readResult.pageCount,
      extractedText: readResult.extractedText,
      pdfBase64: readResult.pdfBase64,
      loadedAt: readResult.readAt,
      readable: true,
    };

    const payload = buildIsolatedStudyMessagePayload(
      'Give me important questions from this for my exam',
      sourceState
    );

    const isolationMeta = extractStudyModeIsolationMeta(payload);
    expect(isolationMeta).toEqual({
      isStudyMode: true,
      sourceName: 'Resistance and resilience.pdf',
      connectorName: 'Local Upload',
      pageCount: 1,
      hasReadableContent: true,
    });

    const multimodal = parseMultimodalMessageParts(payload);
    expect(multimodal.parts.some((p) => p.inlineData?.mimeType === 'application/pdf')).toBe(true);
    expect(extractStudySourceBadge(payload)).toEqual({
      name: 'Resistance and resilience.pdf',
      connector: 'Local Upload',
      isPdf: true,
    });
    expect(cleanUserMessage(payload)).toBe('Give me important questions from this for my exam');
  });

  it('extracts text from real DOCX archives using fflate', () => {
    const docxBytes = zipSync({
      'word/document.xml': strToU8(
        '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>Unit 2: Ecological Resilience</w:t></w:r></w:p></w:body></w:document>'
      ),
    });
    const text = extractTextFromDocxBuffer(docxBytes);
    expect(text).toContain('Unit 2: Ecological Resilience');
  });

  it('rejects unreadable or empty local sources and forbids substituting general knowledge', async () => {
    const unreadable = await readIsolatedStudySource({
      userId: 'usr-study-2',
      connectorId: 'local',
      sourceName: 'empty.txt',
      mimeType: 'text/plain',
      localFileBase64: Buffer.from('   ', 'utf8').toString('base64'),
    });
    expect(unreadable.ok).toBe(false);
    expect(unreadable.code).toBe('SOURCE_UNREADABLE');

    const failSystemBlock = buildStrictStudyModeSystemBlock({
      sourceName: 'empty.txt',
      connectorName: 'Local Upload',
      hasReadableContent: false,
    });
    expect(failSystemBlock).toContain('NEVER claim you read or analyzed the document');
    expect(failSystemBlock).toContain('NEVER silently substitute general knowledge');
  });

  it('enforces connector isolation when Google Drive or Notion is not authorized', async () => {
    const driveList = await listStudySourcesForConnector({
      userId: 'usr-no-drive',
      connectorId: 'drive',
      googleAuthorizationHeader: '',
    });
    expect(driveList.ok).toBe(false);
    expect(driveList.requiresReconnect).toBe(true);

    const notionList = await listStudySourcesForConnector({
      userId: 'usr-no-notion',
      connectorId: 'notion',
    });
    expect(notionList.ok).toBe(false);
    expect(notionList.code).toBe('CONNECTOR_NOT_CONNECTED');
  });

  it('replaces previous Study source completely when switching documents', () => {
    const docA: StudySelectedSource = {
      id: 'a',
      name: 'Physics_Ch1.pdf',
      connectorId: 'drive',
      connectorName: 'Google Drive',
      mimeType: 'application/pdf',
      extractedText: 'Newton laws of motion',
      loadedAt: new Date().toISOString(),
      readable: true,
    };
    const docB: StudySelectedSource = {
      id: 'b',
      name: 'Biology_Notes.docx',
      connectorId: 'notion',
      connectorName: 'Notion',
      mimeType: 'text/markdown',
      extractedText: 'Cellular respiration and ATP synthesis',
      loadedAt: new Date().toISOString(),
      readable: true,
    };

    const payloadA = buildIsolatedStudyMessagePayload('Summarize', docA);
    const payloadB = buildIsolatedStudyMessagePayload('Summarize', docB);
    expect(payloadA).toContain('Physics_Ch1.pdf');
    expect(payloadA).not.toContain('Biology_Notes.docx');
    expect(payloadB).toContain('Biology_Notes.docx');
    expect(payloadB).not.toContain('Physics_Ch1.pdf');
    expect(payloadB).not.toContain('Newton laws');
  });
});

describe('Server-Side Security & Auth Enforcement on New Endpoints', () => {
  it('blocks unauthenticated POST mutations on /api/connectors/toggle with 401', async () => {
    const res = await connectorsNetlifyHandler({
      httpMethod: 'POST',
      path: '/api/connectors/toggle',
      headers: {},
      body: JSON.stringify({ connectorId: 'drive', enabled: false }),
    });
    expect(res.statusCode).toBe(401);
  });

  it('blocks unauthenticated requests on /api/study/read-source with 401', async () => {
    const res = await studyNetlifyHandler({
      httpMethod: 'POST',
      path: '/api/study/read-source',
      headers: {},
      body: JSON.stringify({ connectorId: 'drive', sourceId: 'file_123' }),
    });
    expect(res.statusCode).toBe(401);
  });
});
