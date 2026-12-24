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
  subQuestions: string[];
  reportMarkdown: string;
  sources: DeepResearchSource[];
  citationCount: number;
  steps: DeepResearchStepLog[];
  conflictsDetected: string[];
  model: string;
  durationMs: number;
}

const MAX_RESEARCH_QUERY_CHARS = 2500;
const MAX_PLANNED_SUBQUESTIONS = 3;

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

export function normalizeSourceUrlKey(url: string): string {
  try {
    const parsed = new URL(url.trim());
    parsed.hash = '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.protocol}//${parsed.hostname.replace(/^www\./, '').toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return url.trim().replace(/\/+$/, '').toLowerCase();
  }
}

export function extractGroundingSources(response: any): Array<{ title: string; url: string; snippet: string }> {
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

export function parsePlannedSubQuestions(rawText: string, primaryQuery: string): string[] {
  const cleanedPrimary = primaryQuery.trim().toLowerCase();
  const candidates: string[] = [];

  const fencedJson = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const rawJsonCandidate = fencedJson?.[1] || rawText.match(/(\[[\s\S]*\]|\{[\s\S]*\})/)?.[1];

  if (rawJsonCandidate) {
    try {
      const parsed = JSON.parse(rawJsonCandidate);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.subQuestions)
          ? parsed.subQuestions
          : Array.isArray(parsed?.queries)
            ? parsed.queries
            : [];
      for (const item of list) {
        if (typeof item === 'string') {
          candidates.push(item);
        } else if (item && typeof item.query === 'string') {
          candidates.push(item.query);
        }
      }
    } catch {
      // Fall back to line-based extraction below
    }
  }

  if (candidates.length === 0) {
    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/^["']|["']$/g, '').trim();
      if (trimmed.length >= 10 && trimmed.length <= 200) {
        candidates.push(trimmed);
      }
    }
  }

  const seen = new Set<string>([cleanedPrimary]);
  const unique: string[] = [];
  for (const candidate of candidates) {
    const normalized = candidate.replace(/\s+/g, ' ').trim();
    const key = normalized.toLowerCase();
    if (normalized.length < 8 || normalized.length > 220 || seen.has(key)) continue;
    seen.add(key);
    unique.push(normalized);
    if (unique.length >= MAX_PLANNED_SUBQUESTIONS) break;
  }

  return unique;
}

export function buildFallbackSubQuestions(query: string, year: number): string[] {
  const base = query.replace(/[?!.]+$/, '').trim().slice(0, 140);
  if (!base) return [];
  return [
    `${base} latest data evidence ${year}`,
    `${base} analysis comparison trade-offs`,
  ].slice(0, 2);
}

export function countVerifiedInlineCitations(markdown: string): number {
  const uniqueLinks = new Set<string>();
  const linkStartRegex = /\[[^\]]+\]\((https?:\/\/)/g;
  let match: RegExpExecArray | null;
  while ((match = linkStartRegex.exec(markdown)) !== null) {
    const urlStart = match.index + match[0].length - match[1].length;
    let depth = 0;
    let end = urlStart;
    while (end < markdown.length) {
      const ch = markdown[end];
      if (/\s/.test(ch)) break;
      if (ch === '(') {
        depth += 1;
      } else if (ch === ')') {
        if (depth === 0) break;
        depth -= 1;
      }
      end += 1;
    }
    if (markdown[end] === ')' && depth === 0) {
      const url = markdown.slice(urlStart, end);
      if (url && isSafeExternalUrl(url)) {
        uniqueLinks.add(normalizeSourceUrlKey(url));
      }
    }
  }
  return uniqueLinks.size;
}

/**
 * Real backend Deep Research assistant capability:
 * 1. Decomposes complex questions into focused investigative sub-questions.
 * 2. Executes parallel multi-angle live web searches via RTIE providers + page extraction.
 * 3. Cross-checks and ranks sources, flagging conflicting claims across providers.
 * 4. Synthesizes a structured, cited Markdown report verified with live Google Search grounding.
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

  if (query.length > MAX_RESEARCH_QUERY_CHARS) {
    throw new CapabilityError(
      `Research query is too long (${query.length} characters). Keep queries under ${MAX_RESEARCH_QUERY_CHARS} characters.`,
      'INVALID_INPUT',
      400,
      false
    );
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

    // Stage 1: Research decomposition into targeted investigative sub-questions
    recordStep(
      'planning',
      'Planning research strategy',
      `Decomposing "${query.slice(0, 90)}" into targeted investigative sub-questions`,
      14
    );

    let subQuestions: string[] = [];
    try {
      const planResult = await generateContentWithModelFallback(ai, {
        contents: [
          `Current Date: ${temporal.utcFormatted} (Year: ${temporal.year})`,
          `User Research Question: ${query}`,
          request.conversationContext ? `Conversation Context:\n${request.conversationContext.slice(0, 1200)}` : '',
          `Return ONLY a JSON array of 2 to 3 distinct, specific web search sub-questions that together investigate this complex question thoroughly (facts, data, counterarguments, and recent developments).`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        systemInstruction:
          'You are a research planner. Output strictly a JSON array of 2 to 3 concise web search sub-questions. No markdown prose outside the JSON array.',
        thinkingLevel: 'LOW',
        signal: request.signal,
        label: 'Deep Research sub-question planning',
      });
      const planText = extractPublicResponseText(planResult.response);
      subQuestions = parsePlannedSubQuestions(planText, query);
    } catch (planErr) {
      if (request.signal?.aborted) {
        throwIfAborted(request.signal, 'Deep Research');
      }
      subQuestions = buildFallbackSubQuestions(query, temporal.year);
    }

    if (subQuestions.length === 0) {
      subQuestions = buildFallbackSubQuestions(query, temporal.year);
    }

    recordStep(
      'plan_ready',
      'Research plan ready',
      `Investigating ${subQuestions.length + 1} search angle(s): ${subQuestions.slice(0, 2).join(' • ')}`,
      24
    );

    // Stage 2: Execute real multi-angle web search (RTIE) across primary query + sub-questions
    throwIfAborted(request.signal, 'Deep Research');
    recordStep(
      'searching_sources',
      'Investigating live web sources',
      `Querying live web search, news, and knowledge providers across ${subQuestions.length + 1} angles`,
      40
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
      const searchAngles = [query, ...subQuestions.slice(0, 2)];
      const angleSettled = await Promise.allSettled(
        searchAngles.map((angleQuery, idx) => {
          const routeDecision = routeQueryIntent(angleQuery);
          return executeMultiProviderResearch(routeDecision, angleQuery, {
            signal: request.signal,
            extractTopWebPages: idx === 0,
          });
        })
      );

      if (request.signal?.aborted) {
        throwIfAborted(request.signal, 'Deep Research');
      }

      const aggregatedRawResults: any[] = [];
      for (const outcome of angleSettled) {
        if (outcome.status === 'fulfilled' && Array.isArray(outcome.value?.rawResults)) {
          aggregatedRawResults.push(...outcome.value.rawResults);
        }
      }

      if (aggregatedRawResults.length > 0) {
        const verified = verifyAndRankSources(
          aggregatedRawResults,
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
      }
    } catch (searchErr) {
      if (request.signal?.aborted) {
        throwIfAborted(request.signal, 'Deep Research');
      }
      // Continue with Gemini Google Search grounding so research still executes against live web search
      recordStep(
        'searching_fallback',
        'Switching to live Google Search grounding',
        `Supplemental search provider notice: ${searchErr instanceof Error ? searchErr.message : 'retrying via Google Search'}`,
        52
      );
    }

    // Stage 3: Cross-check & synthesize structured cited report with Gemini Google Search grounding
    throwIfAborted(request.signal, 'Deep Research');
    recordStep(
      'analyzing_and_crosschecking',
      'Cross-checking evidence & compiling report',
      `Synthesizing ${rtieVerifiedSources.length} retrieved source(s) with live Google Search verification`,
      70
    );

    const evidenceContext =
      rtieVerifiedSources.length > 0
        ? rtieVerifiedSources
            .map(
              (src, idx) =>
                `[${idx + 1}] ${src.title}\nDomain: ${extractDomain(src.url)}\nURL: ${src.url}\n${src.publishedAt ? `Published: ${src.publishedAt}\n` : ''}Evidence: ${src.extractedContent || src.snippet}`
            )
            .join('\n\n')
        : 'No pre-fetched snippets available; rely directly on live Google Search grounding results.';

    const researchPrompt = [
      `Current Verified Date/Time: ${temporal.utcFormatted} (Year: ${temporal.year})`,
      `Primary Research Question: ${query}`,
      subQuestions.length > 0
        ? `Investigative Sub-Questions to Address:\n${subQuestions.map((q, idx) => `${idx + 1}. ${q}`).join('\n')}`
        : '',
      request.conversationContext ? `Conversation Context:\n${request.conversationContext.slice(0, 3000)}` : '',
      `Collected Live Web Evidence:\n${evidenceContext}`,
      conflictsDetected.length > 0
        ? `Potential Conflicts Flagged During Verification:\n- ${conflictsDetected.join('\n- ')}`
        : '',
      `Instructions:\n` +
        `Compile an authoritative, structured, well-cited Deep Research Report in Markdown:\n` +
        `1. **Executive Summary** — crisp, direct synthesis answering the core question.\n` +
        `2. **Key Findings & Analysis** — address each investigative sub-question under clear subheadings, embedding inline clickable citations like [Source Title](https://...) immediately after key claims and statistics.\n` +
        `3. **Cross-Checked Evidence & Caveats** — compare independent sources, note consensus vs. conflicting figures, and state data gaps clearly.\n` +
        `4. **Conclusion & Actionable Takeaways** — concrete recommendations or next steps grounded in the evidence.\n` +
        `Rules: Cite ONLY real URLs from the collected evidence or live Google Search grounding. Never fabricate URLs, dates, or statistics.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents: researchPrompt,
      systemInstruction:
        'You are Deku AI Deep Research, an investigative web research assistant that investigates complex questions across live sources and compiles structured, cited reports. Cross-check claims across independent sources, attach inline clickable Markdown citations to substantive claims, and never expose private chain-of-thought.',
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

    // Merge RTIE verified sources + Gemini Google Search grounding sources (deduplicated by normalized URL)
    const groundingSources = extractGroundingSources(response);
    const seenUrls = new Set<string>();
    const combinedSources: DeepResearchSource[] = [];

    for (const src of rtieVerifiedSources) {
      if (combinedSources.length >= maxSources) break;
      const key = normalizeSourceUrlKey(src.url);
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
      const key = normalizeSourceUrlKey(gSrc.url);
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

    // Append clickable references section if not already appended outside fenced code blocks
    const bodyWithoutFences = synthesizedBody.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
    const hasSourcesHeading = /^#{2,3}\s*(?:Sources|References)\s*$/im.test(bodyWithoutFences);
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
    const citationCount = Math.max(countVerifiedInlineCitations(reportMarkdown), combinedSources.length);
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
      `Compiled structured report across ${subQuestions.length + 1} angle(s) with ${combinedSources.length} verified source(s) in ${(durationMs / 1000).toFixed(1)}s`,
      100
    );

    return {
      ok: true,
      executionId,
      capabilityId: 'deep_research',
      query,
      subQuestions,
      reportMarkdown,
      sources: combinedSources,
      citationCount,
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
