import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  buildGeminiCapabilityConfig,
  clearCapabilityExecutionHistory,
  extractPublicResponseText,
  getCapabilityStatusSnapshot,
  getCapabilityUsageSummary,
  isSafeExternalUrl,
  parseSafeImageDataUrl,
  recordCapabilityExecution,
} from '../server/capabilityCore';
import { executeImageGenerationCapability, ImageGenerationBackendError } from '../server/imageGenerationService';
import { executeSketchCapability } from '../server/sketchService';
import { executeThinkingCapability } from '../server/thinkingService';
import { executeDeepResearchCapability } from '../server/deepResearchService';
import { executeStudyCapability } from '../server/studyService';
import { readIsolatedStudySource } from '../server/studySourceService';
import {
  assembleGameFilesToPreviewHtml,
  decomposeHtmlIntoGameFiles,
  executeGameStudioCapability,
  inspectGameHtmlDiagnostics,
} from '../server/gameStudioService';
import capabilitiesHandler from '../netlify/functions/capabilities';
import { issueGuestSessionToken } from '../server/guestSessionAuth';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;

describe('Deku AI — Real Backend AI Capabilities Architecture (All 6 Services)', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    clearCapabilityExecutionHistory();
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  it('builds Gemini 4 reasoning configs without deprecated parameters and disables raw thought output', () => {
    const config = buildGeminiCapabilityConfig({
      model: 'gemini-4-hydrogen',
      systemInstruction: 'Test system prompt',
      thinkingLevel: 'HIGH',
      useGoogleSearch: true,
    });

    expect(config.systemInstruction).toBe('Test system prompt');
    expect(config.thinkingConfig?.includeThoughts).toBe(false);
    expect(config.thinkingConfig?.thinkingLevel).toBeDefined();
    expect(config.tools).toEqual([{ googleSearch: {} }]);
    expect(config).not.toHaveProperty('temperature');
    expect(config).not.toHaveProperty('topP');
    expect(config).not.toHaveProperty('topK');
    expect(config).not.toHaveProperty('thinkingBudget');
  });

  it('strictly strips private chain-of-thought parts and thought tags from public responses', () => {
    const mockResponse = {
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'INTERNAL SECRET REASONING DO NOT EXPOSE' },
              { text: '<thought>hidden scratchpad</thought>Here is the clear final answer.' },
            ],
          },
        },
      ],
    };

    const output = extractPublicResponseText(mockResponse);
    expect(output).toBe('Here is the clear final answer.');
    expect(output).not.toContain('INTERNAL SECRET');
    expect(output).not.toContain('hidden scratchpad');
  });

  it('validates external research URLs and blocks loopback, private, metadata, and unsafe schemes', () => {
    expect(isSafeExternalUrl('https://developer.mozilla.org/en-US/')).toBe(true);
    expect(isSafeExternalUrl('http://example.com/article')).toBe(true);
    expect(isSafeExternalUrl('http://127.0.0.1:3000/api')).toBe(false);
    expect(isSafeExternalUrl('http://localhost:8080/secret')).toBe(false);
    expect(isSafeExternalUrl('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isSafeExternalUrl('http://10.0.0.5/internal')).toBe(false);
    expect(isSafeExternalUrl('http://192.168.1.1/admin')).toBe(false);
    expect(isSafeExternalUrl('http://172.16.0.2/internal')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
  });

  it('validates safe image data URLs and rejects invalid payloads', () => {
    const parsed = parseSafeImageDataUrl(SAMPLE_PNG_DATA_URL);
    expect(parsed).toEqual({ mimeType: 'image/png', data: SAMPLE_PNG_BASE64 });
    expect(parseSafeImageDataUrl('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(parseSafeImageDataUrl('javascript:alert(1)')).toBeNull();
  });

  it('returns honest structured backend errors (never fake results) when GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;

    await expect(
      executeImageGenerationCapability({ prompt: 'A serene mountain lake at sunrise' })
    ).rejects.toBeInstanceOf(ImageGenerationBackendError);

    await expect(
      executeSketchCapability({ sketchDataUrl: SAMPLE_PNG_DATA_URL, prompt: 'Turn into oil painting' })
    ).rejects.toMatchObject({ code: 'AI_BACKEND_NOT_CONFIGURED', httpStatus: 503 });

    await expect(
      executeThinkingCapability({ prompt: 'Prove that sqrt(2) is irrational.' })
    ).rejects.toMatchObject({ code: 'AI_BACKEND_NOT_CONFIGURED', httpStatus: 503 });

    await expect(
      executeDeepResearchCapability({ query: 'Latest solid state battery breakthroughs' })
    ).rejects.toMatchObject({ code: 'AI_BACKEND_NOT_CONFIGURED', httpStatus: 503 });

    await expect(
      executeStudyCapability({
        action: 'summarize',
        source: {
          name: 'notes.txt',
          mimeType: 'text/plain',
          extractedText: 'Photosynthesis converts light energy into chemical energy.',
        },
      })
    ).rejects.toMatchObject({ code: 'AI_BACKEND_NOT_CONFIGURED', httpStatus: 503 });

    await expect(
      executeGameStudioCapability({ action: 'generate', prompt: 'Neon brick breaker' })
    ).rejects.toMatchObject({ code: 'AI_BACKEND_NOT_CONFIGURED', httpStatus: 503 });
  });

  it('validates inputs strictly across all 6 capability services', async () => {
    await expect(executeImageGenerationCapability({ prompt: '   ' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
    await expect(executeSketchCapability({ sketchDataUrl: 'not-an-image' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
    await expect(executeThinkingCapability({ prompt: '' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
    await expect(executeDeepResearchCapability({ query: '' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
    await expect(
      executeStudyCapability({
        source: { name: 'empty.pdf', mimeType: 'application/pdf' },
      })
    ).rejects.toMatchObject({
      code: 'NO_SOURCE_CONTENT',
      httpStatus: 400,
    });
    await expect(executeGameStudioCapability({ action: 'generate', prompt: '' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
  });

  it('honors AbortSignal cancellation immediately and tracks execution metrics', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      executeThinkingCapability({ prompt: 'Solve a complex optimization problem', signal: controller.signal })
    ).rejects.toMatchObject({ code: 'CANCELLED', httpStatus: 499 });

    const summary = getCapabilityUsageSummary();
    expect(summary.thinking.cancelledCount).toBe(1);
    expect(summary.thinking.totalExecutions).toBe(1);

    recordCapabilityExecution({
      executionId: 'test_exec_1',
      capabilityId: 'study',
      status: 'completed',
      model: 'gemini-4-hydrogen',
      durationMs: 420,
      inputChars: 200,
      outputChars: 600,
    });
    const status = getCapabilityStatusSnapshot();
    expect(status.capabilities.study.usage.successCount).toBe(1);
    expect(status.capabilities.study.endpoint).toBe('/api/capabilities/study');
  });

  it('supports uploaded study images (PNG/JPEG/WebP) in studySourceService', async () => {
    const result = await readIsolatedStudySource({
      userId: 'user_test_1',
      connectorId: 'local',
      sourceName: 'biology-diagram.png',
      mimeType: 'image/png',
      localFileBase64: SAMPLE_PNG_BASE64,
    });

    expect(result.ok).toBe(true);
    expect(result.source?.mimeType).toBe('image/png');
    expect(result.imageBase64).toBe(SAMPLE_PNG_BASE64);
  });

  it('verifies Game Studio HTML safely without eval and round-trips modular project files', async () => {
    const validGameHtml = `<!DOCTYPE html>
<html>
<head><style>body { background: #000; }</style></head>
<body>
  <canvas id="c"></canvas>
  <script>
    window.addEventListener('keydown', () => {});
    function loop() { requestAnimationFrame(loop); }
    loop();
  </script>
</body>
</html>`;

    const files = decomposeHtmlIntoGameFiles(validGameHtml);
    expect(files.map((f) => f.path)).toEqual(['index.html', 'styles.css', 'game.js']);
    const reassembled = assembleGameFilesToPreviewHtml(files);
    expect(reassembled).toContain('requestAnimationFrame(loop)');
    expect(reassembled).toContain('background: #000');

    const verifyRes = await executeGameStudioCapability({
      action: 'verify',
      currentHtml: validGameHtml,
    });
    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.diagnostics.valid).toBe(true);
    expect(verifyRes.diagnostics.hasCanvas).toBe(true);
    expect(verifyRes.diagnostics.hasGameLoop).toBe(true);
    expect(verifyRes.diagnostics.hasControls).toBe(true);

    const brokenDiagnostics = inspectGameHtmlDiagnostics('<html><body><script>function x() { if (true) {</script></body></html>');
    expect(brokenDiagnostics.valid).toBe(false);
    expect(brokenDiagnostics.errors.some((e) => e.includes('Unbalanced curly braces'))).toBe(true);
  });

  it('routes GET /status, enforces auth on POST, and executes /game-studio verify via Netlify capabilities handler', async () => {
    const statusRes = await capabilitiesHandler(new Request('https://deku.app/api/capabilities/status', { method: 'GET' }));
    expect(statusRes.status).toBe(200);
    const statusJson: any = await statusRes.json();
    expect(statusJson.ok).toBe(true);
    expect(Object.keys(statusJson.capabilities).sort()).toEqual([
      'create_image',
      'deep_research',
      'game_studio',
      'sketch',
      'study',
      'thinking',
    ]);

    // Unauthenticated POST must be rejected
    const unauthRes = await capabilitiesHandler(
      new Request('https://deku.app/api/capabilities/thinking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Hello' }),
      })
    );
    expect(unauthRes.status).toBe(401);

    // Authenticated POST with server-issued guest session token succeeds on verify
    const guestSession = issueGuestSessionToken();
    const verifyRes = await capabilitiesHandler(
      new Request('https://deku.app/api/capabilities/game-studio', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${guestSession.token}`,
        },
        body: JSON.stringify({
          action: 'verify',
          currentHtml: '<!DOCTYPE html><html><body><canvas></canvas><script>requestAnimationFrame(()=>{});</script></body></html>',
        }),
      })
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson: any = await verifyRes.json();
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.diagnostics.valid).toBe(true);
  });

  it('configures Netlify and Vite routing for /api/capabilities/* and preserves non-clipping mobile UI in workspaces', () => {
    const netlifyToml = readRepoFile('netlify.toml');
    const viteConfig = readRepoFile('vite.config.ts');
    const sketchUi = readRepoFile('src/components/tools/SketchWorkspaceModal.tsx');
    const studyPickerUi = readRepoFile('src/components/study/StudySourcePickerModal.tsx');
    const gameStudioUi = readRepoFile('src/components/tools/GameStudioWorkspace.tsx');

    expect(netlifyToml).toContain('from = "/api/capabilities/*"');
    expect(netlifyToml).toContain('to = "/.netlify/functions/capabilities"');
    expect(viteConfig).toContain("import capabilitiesFunctionHandler from './netlify/functions/capabilities'");
    expect(viteConfig).toContain("url.startsWith('/api/capabilities')");

    // Real capability runtime wiring + mobile non-clipping buttons
    expect(sketchUi).toContain("capabilityId: 'sketch'");
    expect(sketchUi).toContain('whitespace-nowrap');
    expect(sketchUi).toContain('Turn into Image');

    expect(studyPickerUi).toContain('image/png,image/jpeg,image/webp');
    expect(studyPickerUi).toContain('whitespace-nowrap');

    expect(gameStudioUi).toContain("capabilityId: 'game_studio'");
    expect(gameStudioUi).toContain('whitespace-nowrap');
    expect(gameStudioUi).toContain('sandbox="allow-scripts"');
  });
});
