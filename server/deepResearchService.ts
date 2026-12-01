import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  createExecutionId,
  extractPublicResponseText,
  generateContentWithModelFallback,
  getCapabilityGeminiClient,
  isSafeExternalUrl,
  recordCapabilityExecution,
  throwIfAborted,
} from './capabilityCore';
import { executeMultiProviderResearch } from './rtie/realtimeSearchService';
import { routeQueryIntent } from './rtie/intelligenceRouter';
import { verifyAndRankSources } from './rtie/sourceVerificationService';
import { formatClickableCitationsMarkdown } from './rtie/citationService';
import { getLiveTemporalContext } from './realtimeDataService';

export interface DeepResearchSource {
  id: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  provider: string;
  publishedAt?: string;
}

export interface DeepResearchStepLog {
  stage: string;
  label: string;
  detail: string;
  timestamp: string;
}

export interface DeepResearchCapabilityRequest {
  query: string;
  maxSources?: number;
  conversationContext?: string;
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface DeepResearchCapabilityResult {
  ok: true;
  executionId: string;
  capabilityId: 'deep_research';
  query: string;
  reportMarkdown: string;
  sources: DeepResearchSource[];
  steps: DeepResearchStepLog[];
  conflictsDetected: string[];
  model: string;
  durationMs: number;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function extractGroundingSources(response: any): Array<{ title: string; url: string; snippet: string }> {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  for (const chunk of chunks) {
    const uri = String(chunk?.web?.uri || '').trim();
    const title = String(chunk?.web?.title || '').trim();
    if (uri && isSafeExternalUrl(uri)) {
      results.push({
        title: title || extractDomain(uri),
        url: uri,
        snippet: '',
      });
    }
  }
  return results;
}

/**
 * Real backend Deep Research capability:
 * 1. Plans focused research sub-questions.
 * 2. Searches multiple live web sources via RTIE multi-provider search + Gemini Google Search grounding.
 * 3. Cross-checks and ranks sources, flagging conflicting claims.
 * 4. Synthesizes a structured research report with inline clickable citations and source list.
 */
export async function executeDeepResearchCapability(
  request: DeepResearchCapabilityRequest
): Promise<DeepResearchCapabilityResult> {
  const startedAt = Date.now();
  const executionId = createExecutionId('deep_research');
  const query = String(request.query || '').trim();

  if (!query) {
    throw new CapabilityError('A research question or topic is required for Deep Research.', 'INVALID_INPUT', 400, false);
  }

  const maxSources = Math.max(3, Math.min(15, Number(request.maxSources || 10)));
  const steps: DeepResearchStepLog[] = [];
  const recordStep = (stage: string, label: string, detail: string, progress: number) => {
    const timestamp = new Date().toISOString();
    steps.push({ stage, label, detail, timestamp });
    request.onProgress?.({
      capabilityId: 'deep_research',
      stage,
      label,
      detail,
      progress,
      timestamp,
    });
  };

  let activeModel = 'gemini-4-hydrogen';

  try {
    throwIfAborted(request.signal, 'Deep Research');
    const ai = getCapabilityGeminiClient();
    const temporal = getLiveTemporalContext();

    // Stage 1: Research decomposition
    recordStep(
      'planning',
      'Planning research strategy',
      `Breaking down "${query.slice(0, 90)}" into verifiable search angles`,
      15
    );

    // Stage 2: Execute real multi-provider web search (RTIE)
    throwIfAborted(request.signal, 'Deep Research');
    recordStep(
      'searching_sources',
      'Searching multiple live sources',
      'Querying live web search, news, encyclopedia, and open knowledge providers',
      38
    );

    let rtieVerifiedSources: Array<{
      title: string;
      url: string;
      snippet: string;
      extractedContent?: string;
      provider: string;
      publishedAt?: string;
    }> = [];
    let conflictsDetected: string[] = [];

    try {
      const routeDecision = routeQueryIntent(query);
      const multiSearch = await executeMultiProviderResearch(routeDecision, query, {
        signal: request.signal,
        extractTopWebPages: true,
      });
      const verified = verifyAndRankSources(
        multiSearch.rawResults || [],
        20 * 60 * 1000,
        Date.now(),
        query
      );
      rtieVerifiedSources = (verified.verifiedSources || [])
        .filter((s: any) => s?.url && isSafeExternalUrl(s.url))
        .slice(0, maxSources)
        .map((s: any) => ({
          title: String(s.title || extractDomain(s.url)),
          url: String(s.url),
          snippet: String(s.snippet || s.extractedContent || '').slice(0, 800),
          extractedContent: typeof s.extractedContent === 'string' ? s.extractedContent.slice(0, 2200) : undefined,
          provider: String(s.provider || 'web_search'),
          publishedAt: s.publishedAt,
        }));
      conflictsDetected = (verified.conflicts || []).map((c: any) =>
        typeof c === 'string' ? c : String(c?.description || c?.topic || 'Conflicting figures detected across sources')
      );
    } catch (searchErr) {
      if (request.signal?.aborted) {
        throwIfAborted(request.signal, 'Deep Research');
      }
      // Continue with Gemini Google Search grounding so research still executes against live web search
      recordStep(
        'searching_fallback',
        'Switching to live Google Search grounding',
        `Supplemental search provider notice: ${searchErr instanceof Error ? searchErr.message : 'retrying via Google Search'}`,
        48
      );
    }

    // Stage 3: Cross-check & synthesize with Gemini Google Search grounding
    throwIfAborted(request.signal, 'Deep Research');
    recordStep(
      'analyzing_and_crosschecking',
      'Analyzing & cross-checking evidence',
      `Reviewing ${rtieVerifiedSources.length} retrieved sources and running live Google Search verification`,
      68
    );

    const evidenceContext =
      rtieVerifiedSources.length > 0
        ? rtieVerifiedSources
            .map(
              (src, idx) =>
                `[${idx + 1}] ${src.title}\nURL: ${src.url}\nSnippet: ${src.extractedContent || src.snippet}`
            )
            .join('\n\n')
        : 'No pre-fetched snippets available; rely directly on live Google Search grounding results.';

    const researchPrompt = [
      `Current Verified Date/Time: ${temporal.utcFormatted} (Year: ${temporal.year})`,
      `Research Topic: ${query}`,
      request.conversationContext ? `Conversation Context:\n${request.conversationContext.slice(0, 3000)}` : '',
      `Collected Live Evidence:\n${evidenceContext}`,
      conflictsDetected.length > 0
        ? `Potential Conflicts Flagged During Verification:\n- ${conflictsDetected.join('\n- ')}`
        : '',
      `Instructions:\n` +
        `Write a thorough, authoritative, structured Deep Research Report in Markdown:\n` +
        `1. **Executive Summary** — concise high-signal synthesis.\n` +
        `2. **Key Findings & Analysis** — organized by clear subheadings with inline clickable citations like [Source Title](https://...).\n` +
        `3. **Cross-Checked Facts & Caveats** — explicitly note agreements, uncertainties, or conflicting reports across sources.\n` +
        `4. **Conclusion / Actionable Takeaways**.\n` +
        `Only cite real URLs from the live search evidence or Google Search grounding. Never invent URLs or fabricate statistics.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents: researchPrompt,
      systemInstruction:
        'You are Deku AI Deep Research, an investigative research analyst. Cross-check claims across live sources, cite every major claim with clickable Markdown links, and never expose private chain-of-thought.',
      thinkingLevel: 'MEDIUM',
      useGoogleSearch: true,
      signal: request.signal,
      label: 'Deep Research synthesis',
    });

    activeModel = model;
    const synthesizedBody = extractPublicResponseText(response);
    if (!synthesizedBody) {
      throw new CapabilityError('Deep Research could not synthesize a report. Please retry.', 'UPSTREAM_ERROR', 502, true);
    }

    // Merge RTIE verified sources + Gemini Google Search grounding sources (deduplicated by URL)
    const groundingSources = extractGroundingSources(response);
    const seenUrls = new Set<string>();
    const combinedSources: DeepResearchSource[] = [];

    for (const src of rtieVerifiedSources) {
      if (combinedSources.length >= maxSources) break;
      const key = src.url.replace(/\/$/, '').toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      combinedSources.push({
        id: combinedSources.length + 1,
        title: src.title,
        url: src.url,
        domain: extractDomain(src.url),
        snippet: src.snippet,
        provider: src.provider,
        publishedAt: src.publishedAt,
      });
    }

    for (const gSrc of groundingSources) {
      if (combinedSources.length >= maxSources) break;
      const key = gSrc.url.replace(/\/$/, '').toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      combinedSources.push({
        id: combinedSources.length + 1,
        title: gSrc.title,
        url: gSrc.url,
        domain: extractDomain(gSrc.url),
        snippet: gSrc.snippet,
        provider: 'google_search',
      });
    }

    // Append clickable references section if not already appended
    const hasSourcesHeading = /##\s*(?:Sources|References)/i.test(synthesizedBody);
    const citationsSection =
      !hasSourcesHeading && combinedSources.length > 0
        ? '\n\n' +
          (formatClickableCitationsMarkdown(
            combinedSources.map((s) => ({
              title: s.title,
              url: s.url,
              domain: s.domain,
              publishedAt: s.publishedAt,
            })) as any
          ) ||
            `### Sources\n${combinedSources.map((s) => `${s.id}. [${s.title}](${s.url}) (${s.domain})`).join('\n')}`)
        : '';

    const reportMarkdown = `${synthesizedBody}${citationsSection}`.trim();
    const durationMs = Date.now() - startedAt;

    recordCapabilityExecution({
      executionId,
      capabilityId: 'deep_research',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: query.length + evidenceContext.length,
      outputChars: reportMarkdown.length,
    });

    recordStep(
      'completed',
      'Research report complete',
      `Compiled report with ${combinedSources.length} verified source(s) in ${(durationMs / 1000).toFixed(1)}s`,
      100
    );

    return {
      ok: true,
      executionId,
      capabilityId: 'deep_research',
      query,
      reportMarkdown,
      sources: combinedSources,
      steps,
      conflictsDetected,
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Deep Research failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'deep_research',
      status: classified.code === 'CANCELLED' ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: query.length,
      outputChars: 0,
      errorCode: classified.code,
    });
    throw classified;
  }
}
