/**
 * Voice-Activated Video Search Trigger & Query Context Builder
 *
 * Parses voice-to-text transcripts for spoken video search triggers (e.g.,
 * "Hey Deku, video search MrBeast", "search YouTube for SpaceX Starship",
 * "find latest videos by MKBHD", "watch GTA 6 trailer", "latest Techno Gamerz video")
 * and constructs clean, structured query context for RTIE's `expandVideoSearchQuery`.
 */

export interface VoiceVideoSearchContext {
  triggered: boolean;
  triggerPhrase: string;
  rawTopic: string;
  queryContext: string;
  isCurrentRequest: boolean;
  originalTranscript: string;
  source: 'voice';
}

export interface VideoSearchQueryContextPayload {
  source?: 'voice' | 'text';
  rawTopic?: string;
  triggerPhrase?: string;
  preferLatest?: boolean;
  originalTranscript?: string;
}

export const DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT = 5;
export const MIN_VIDEO_SEARCH_SILENCE_TIMEOUT = 2;
export const MAX_VIDEO_SEARCH_SILENCE_TIMEOUT = 15;
export const VIDEO_SEARCH_SILENCE_PRESETS = [3, 5, 8, 10, 15] as const;

/**
 * Clamps and normalizes the configurable video-search Silence Timeout (in seconds).
 */
export function normalizeVideoSearchSilenceTimeout(seconds?: number): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) {
    return DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT;
  }
  return Math.min(
    MAX_VIDEO_SEARCH_SILENCE_TIMEOUT,
    Math.max(MIN_VIDEO_SEARCH_SILENCE_TIMEOUT, Math.round(seconds))
  );
}

/**
 * Transforms Web Audio API AnalyserNode frequency and optional time-domain byte arrays
 * into normalized [0..1] bar amplitudes for the dynamic waveform inside `.manus-input-container`.
 */
export function computeDynamicWaveformBars(
  frequencyData: ArrayLike<number>,
  timeDomainData?: ArrayLike<number>,
  barCount = 16
): number[] {
  const safeCount = Math.max(4, Math.floor(barCount));
  const freqLen = frequencyData?.length ?? 0;
  const timeLen = timeDomainData?.length ?? 0;

  if (freqLen === 0 && timeLen === 0) {
    return Array.from({ length: safeCount }, () => 0);
  }

  // Compute global RMS energy from time-domain waveform when available
  let timeRms = 0;
  if (timeLen > 0) {
    let sqSum = 0;
    for (let i = 0; i < timeLen; i++) {
      const centered = ((Number(timeDomainData![i]) || 128) - 128) / 128;
      sqSum += centered * centered;
    }
    timeRms = Math.min(1, Math.sqrt(sqSum / timeLen) * 2.8);
  }

  const usableFreqBins = freqLen > 0 ? Math.max(1, Math.min(freqLen, Math.ceil(freqLen * 0.72))) : 0;
  const center = (safeCount - 1) / 2;
  const bars: number[] = [];

  for (let b = 0; b < safeCount; b++) {
    // Symmetric center-weighted index so bass/vocal mids sit near the center of the waveform
    const distFromCenter = Math.abs(b - center) / Math.max(1, center);
    const envelope = 1 - distFromCenter * 0.35;

    let freqEnergy = 0;
    if (usableFreqBins > 0) {
      const binIndex = Math.min(
        usableFreqBins - 1,
        Math.floor(distFromCenter * (usableFreqBins - 1))
      );
      const nextIndex = Math.min(usableFreqBins - 1, binIndex + 1);
      const rawBin =
        ((Math.max(0, Math.min(255, Number(frequencyData[binIndex]) || 0)) +
          Math.max(0, Math.min(255, Number(frequencyData[nextIndex]) || 0))) /
          2) /
        255;
      freqEnergy = rawBin;
    }

    let timeSample = timeRms;
    if (timeLen > 0) {
      const tIdx = Math.min(timeLen - 1, Math.floor((b / safeCount) * timeLen));
      const instant = Math.min(1, Math.abs(((Number(timeDomainData![tIdx]) || 128) - 128) / 128) * 2.6);
      timeSample = timeRms * 0.65 + instant * 0.35;
    }

    const blended =
      timeLen > 0 && usableFreqBins > 0
        ? freqEnergy * 0.6 + timeSample * 0.4
        : usableFreqBins > 0
          ? freqEnergy
          : timeSample;

    const shaped = blended <= 0.015 ? 0 : Math.min(1, Math.max(0, Math.pow(blended * 1.45, 0.85) * envelope));
    bars.push(Number(shaped.toFixed(3)));
  }

  return bars;
}

const WAKE_AND_POLITE_PREFIX_RE =
  /^(?:(?:hey|ok|okay|hi|yo)\s+(?:deku|deku\s+ai|assistant|ai)[,\s]+)*(?:(?:please|pls|can\s+you|could\s+you|would\s+you|i\s+want\s+to|i'd\s+like\s+to)\s+)*/i;

const VIDEO_KEYWORD_RE =
  /\b(videos?|vids?|youtube|yt|channel|vlog|upload(?:ed|s)?|clip|stream(?:s|er)?|trailer)\b/i;

const RECENCY_CUE_RE =
  /\b(latest|current|currently|today|recent|recently|newest|new|trending|live|this\s+(?:week|month|year)|202[5-9]|203\d)\b/i;

const LEADING_TOPIC_CONNECTOR_RE =
  /^(?:for|about|of|on|by|from|the|a|an|me|some|any)\s+/i;

const TRAILING_PUNCTUATION_RE = /[?!.,;:]+$/g;

const NO_MATCH = (originalTranscript: string): VoiceVideoSearchContext => ({
  triggered: false,
  triggerPhrase: '',
  rawTopic: '',
  queryContext: '',
  isCurrentRequest: false,
  originalTranscript,
  source: 'voice',
});

function cleanExtractedTopic(raw: string): string {
  let topic = String(raw || '')
    .replace(TRAILING_PUNCTUATION_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip stray leading connectors like "for", "about", "of"
  let prev = '';
  while (topic && topic !== prev) {
    prev = topic;
    topic = topic.replace(LEADING_TOPIC_CONNECTOR_RE, '').trim();
  }

  // Strip trailing "on youtube" / "from youtube" if already captured by the trigger
  topic = topic.replace(/\s+(?:on|in|from)\s+(?:youtube|yt)\s*$/i, '').trim();
  return topic;
}

/**
 * Formats a clean natural-language query context that feeds cleanly into
 * RTIE `routeQueryIntent` and `expandVideoSearchQuery` while remaining
 * readable in chat history.
 */
export function buildVoiceVideoQueryContext(
  rawTopic: string,
  isCurrentRequest: boolean
): string {
  const topic = cleanExtractedTopic(rawTopic);
  if (!topic) return '';

  const parts: string[] = [];
  if (isCurrentRequest && !/\b(latest|current|newest|recent|trending)\b/i.test(topic)) {
    parts.push('latest');
  }
  parts.push(topic);
  if (!/\b(videos?|vids?|vlog|upload(?:ed|s)?|clip|trailer|stream(?:s|er)?)\b/i.test(topic)) {
    parts.push('video');
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Detects whether a voice-to-text transcript contains a voice-activated
 * video search trigger and extracts the query context for `expandVideoSearchQuery`.
 */
export function parseVoiceVideoSearchTrigger(rawTranscript: string): VoiceVideoSearchContext {
  const original = String(rawTranscript || '').trim();
  if (!original) return NO_MATCH(original);

  const stripped = original
    .replace(WAKE_AND_POLITE_PREFIX_RE, '')
    .replace(TRAILING_PUNCTUATION_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return NO_MATCH(original);

  const hasRecencyInOriginal = RECENCY_CUE_RE.test(stripped);

  // Guard: bare "open youtube" / "launch youtube" without a search topic is a navigation command, not a video search.
  if (/^(?:open|launch|go\s+to|visit|start)\s+(?:the\s+)?(?:youtube|yt)(?:\s+(?:app|website|site))?$/i.test(stripped)) {
    return NO_MATCH(original);
  }

  // 1. Direct command prefix: "video search <topic>" / "youtube search <topic>" / "yt search <topic>"
  const directPrefixMatch = stripped.match(
    /^(video\s+search|youtube\s+search|yt\s+search)(?:\s+(?:for|about|of|on))?\s+(.+)$/i
  );
  if (directPrefixMatch) {
    const triggerPhrase = directPrefixMatch[1].trim().toLowerCase();
    const rawTopic = cleanExtractedTopic(directPrefixMatch[2]);
    if (rawTopic) {
      const isCurrentRequest = hasRecencyInOriginal || RECENCY_CUE_RE.test(rawTopic);
      return {
        triggered: true,
        triggerPhrase,
        rawTopic,
        queryContext: buildVoiceVideoQueryContext(rawTopic, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 2. "search/find/show me/look up/pull up [latest/recent] [youtube] videos/clips/trailers [of/for/about/by] <topic>"
  const verbVideoMatch = stripped.match(
    /^((?:search|find|look\s+up|show(?:\s+me)?|get(?:\s+me)?|pull\s+up|bring\s+up|fetch)(?:\s+for)?\s+(?:the\s+)?(?:(latest|newest|recent|current|trending|new|top)\s+)?(?:(?:youtube|yt)\s+)?(?:videos?|vids?|vlogs?|clips?|uploads?|trailers?|streams?))(?:\s+(?:of|about|for|on|by|from))?\s+(.+)$/i
  );
  if (verbVideoMatch) {
    const triggerPhrase = verbVideoMatch[1].trim().toLowerCase();
    const recencyWord = (verbVideoMatch[2] || '').trim();
    const rawTopic = cleanExtractedTopic(verbVideoMatch[3]);
    if (rawTopic) {
      const isCurrentRequest = Boolean(recencyWord && !/^top$/i.test(recencyWord)) || RECENCY_CUE_RE.test(rawTopic);
      const topicWithRecency =
        recencyWord && !/^top$/i.test(recencyWord) && !RECENCY_CUE_RE.test(rawTopic)
          ? `${recencyWord} ${rawTopic}`
          : rawTopic;
      return {
        triggered: true,
        triggerPhrase,
        rawTopic,
        queryContext: buildVoiceVideoQueryContext(topicWithRecency, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 3. "open youtube and search/play/find/watch <topic>"
  const openAndSearchYtMatch = stripped.match(
    /^((?:open|launch|go\s+to|start)\s+(?:youtube|yt)\s+(?:and\s+)?(?:search|find|play|watch|look\s+for))(?:\s+(?:for|a|the))?\s+(.+)$/i
  );
  if (openAndSearchYtMatch) {
    const triggerPhrase = openAndSearchYtMatch[1].trim().toLowerCase();
    const rawTopic = cleanExtractedTopic(openAndSearchYtMatch[2]);
    if (rawTopic) {
      const isCurrentRequest = RECENCY_CUE_RE.test(rawTopic);
      return {
        triggered: true,
        triggerPhrase,
        rawTopic,
        queryContext: buildVoiceVideoQueryContext(rawTopic, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 4. "search/find/look up/play/watch youtube for/about <topic>"
  const searchYoutubeForMatch = stripped.match(
    /^((?:search|find|look\s+up|play|watch)\s+(?:youtube|yt)\s+(?:for|about))\s+(.+)$/i
  );
  if (searchYoutubeForMatch) {
    const triggerPhrase = searchYoutubeForMatch[1].trim().toLowerCase();
    const rawTopic = cleanExtractedTopic(searchYoutubeForMatch[2]);
    if (rawTopic) {
      const isCurrentRequest = RECENCY_CUE_RE.test(rawTopic);
      return {
        triggered: true,
        triggerPhrase,
        rawTopic,
        queryContext: buildVoiceVideoQueryContext(rawTopic, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 5. "search/find/look up/show me/play/watch <topic> on/in youtube"
  const onYoutubeMatch = stripped.match(
    /^((?:search|find|look\s+up|show(?:\s+me)?|play|watch)\s+(?:for\s+)?)(.+?)\s+(?:on|in)\s+(?:youtube|yt)$/i
  );
  if (onYoutubeMatch) {
    const triggerPhrase = `${onYoutubeMatch[1].trim().toLowerCase()} ... on youtube`;
    const rawTopic = cleanExtractedTopic(onYoutubeMatch[2]);
    if (rawTopic) {
      const isCurrentRequest = RECENCY_CUE_RE.test(rawTopic);
      return {
        triggered: true,
        triggerPhrase,
        rawTopic,
        queryContext: buildVoiceVideoQueryContext(rawTopic, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 6. "watch/play/show me/find/get me [the] <topic containing video/trailer/vlog/upload/clip/stream>"
  const mediaActionMatch = stripped.match(
    /^((?:watch|play|show(?:\s+me)?|find|get(?:\s+me)?|search(?:\s+for)?|look\s+up|pull\s+up))\s+(?:the\s+)?(.+)$/i
  );
  if (mediaActionMatch && VIDEO_KEYWORD_RE.test(mediaActionMatch[2])) {
    const triggerPhrase = mediaActionMatch[1].trim().toLowerCase();
    const candidate = cleanExtractedTopic(mediaActionMatch[2]);
    const subjectOnly = candidate
      .replace(/\b(?:videos?|vids?|youtube|yt|vlogs?|clips?|uploads?|trailers?|streams?)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (subjectOnly) {
      const isCurrentRequest = RECENCY_CUE_RE.test(candidate);
      return {
        triggered: true,
        triggerPhrase,
        rawTopic: subjectOnly,
        queryContext: buildVoiceVideoQueryContext(candidate, isCurrentRequest),
        isCurrentRequest,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  // 7. Natural spoken recency + video query: e.g. "latest MrBeast video", "what is the latest MKBHD upload"
  if (VIDEO_KEYWORD_RE.test(stripped) && hasRecencyInOriginal) {
    const cleaned = stripped
      .replace(/^(?:what\s+is|what's|whats|tell\s+me|give\s+me)\s+(?:the\s+)?/i, '')
      .trim();
    const subjectOnly = cleaned
      .replace(/\b(?:videos?|vids?|youtube|yt|vlogs?|clips?|uploads?|trailers?|streams?|latest|current|currently|today|recent|recently|newest|new|trending|live)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (subjectOnly) {
      return {
        triggered: true,
        triggerPhrase: 'latest video',
        rawTopic: subjectOnly,
        queryContext: buildVoiceVideoQueryContext(cleaned, true),
        isCurrentRequest: true,
        originalTranscript: original,
        source: 'voice',
      };
    }
  }

  return NO_MATCH(original);
}

const IN_PROGRESS_VIDEO_TRIGGER_PREFIX_RE =
  /^(?:(?:video|youtube|yt)\s+search\b|(?:search|find|look\s+up|show(?:\s+me)?|get(?:\s+me)?|pull\s+up|bring\s+up|fetch|play|watch)\s+(?:for\s+)?(?:the\s+)?(?:(?:latest|newest|recent|current|trending|new|top)\s+)?(?:(?:youtube|yt)\s+)?(?:videos?|vids?|vlogs?|clips?|uploads?|trailers?|streams?|youtube|yt)\b|(?:open|launch|go\s+to|start)\s+(?:youtube|yt)\s+and\s+(?:search|find|play|watch|look)\b)/i;

/**
 * Returns true while the user's live (interim or final) voice-to-text transcript
 * has activated a video search trigger, enabling immediate visual feedback on
 * `.manus-input-container[data-listening="true"][data-video-search-trigger="true"]`.
 */
export function isVoiceVideoSearchTriggerActive(rawTranscript: string): boolean {
  const original = String(rawTranscript || '').trim();
  if (!original) return false;

  if (parseVoiceVideoSearchTrigger(original).triggered) {
    return true;
  }

  const stripped = original
    .replace(WAKE_AND_POLITE_PREFIX_RE, '')
    .replace(TRAILING_PUNCTUATION_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stripped) return false;
  return IN_PROGRESS_VIDEO_TRIGGER_PREFIX_RE.test(stripped);
}

/**
 * Converts a matched VoiceVideoSearchContext into the sanitized backend payload
 * consumed by `/api/gemini/stream`, `netlify/functions/agent`, and RTIE `routeQueryIntent`.
 */
export function toVideoSearchQueryContextPayload(
  ctx: VoiceVideoSearchContext | null | undefined
): VideoSearchQueryContextPayload | undefined {
  if (!ctx || !ctx.triggered || !ctx.rawTopic.trim()) return undefined;
  return {
    source: ctx.source || 'voice',
    rawTopic: ctx.rawTopic.trim(),
    triggerPhrase: ctx.triggerPhrase || undefined,
    preferLatest: Boolean(ctx.isCurrentRequest),
    originalTranscript: ctx.originalTranscript || undefined,
  };
}

/**
 * Sanitizes untrusted client-supplied videoSearchContext payload on the server / Netlify Function.
 */
export function sanitizeVideoSearchQueryContext(
  raw: unknown
): VideoSearchQueryContextPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const rawTopic = typeof obj.rawTopic === 'string' ? obj.rawTopic.trim().slice(0, 200) : '';
  const triggerPhrase = typeof obj.triggerPhrase === 'string' ? obj.triggerPhrase.trim().slice(0, 80) : undefined;
  const originalTranscript =
    typeof obj.originalTranscript === 'string' ? obj.originalTranscript.trim().slice(0, 300) : undefined;
  const source = obj.source === 'voice' || obj.source === 'text' ? obj.source : undefined;
  const preferLatest = typeof obj.preferLatest === 'boolean' ? obj.preferLatest : undefined;

  if (!rawTopic && !source && !triggerPhrase) return undefined;
  return {
    source,
    rawTopic: rawTopic || undefined,
    triggerPhrase,
    preferLatest,
    originalTranscript,
  };
}

// Transient browser-side handoff store so voice-triggered video searches carry
// structured VoiceVideoSearchContext cleanly into `/api/gemini/stream` requests
// without altering existing UI components or intermediate callback signatures.
interface PendingVoiceVideoEntry {
  context: VoiceVideoSearchContext;
  expiresAt: number;
}

let pendingVoiceVideoEntry: PendingVoiceVideoEntry | null = null;
const PENDING_CONTEXT_TTL_MS = 15_000;

export function setPendingVoiceVideoContext(context: VoiceVideoSearchContext | null): void {
  if (!context || !context.triggered) {
    pendingVoiceVideoEntry = null;
    return;
  }
  pendingVoiceVideoEntry = {
    context,
    expiresAt: Date.now() + PENDING_CONTEXT_TTL_MS,
  };
}

export function peekPendingVoiceVideoContext(): VoiceVideoSearchContext | null {
  if (!pendingVoiceVideoEntry) return null;
  if (Date.now() > pendingVoiceVideoEntry.expiresAt) {
    pendingVoiceVideoEntry = null;
    return null;
  }
  return pendingVoiceVideoEntry.context;
}

export function consumePendingVoiceVideoContext(
  submittedPrompt?: string
): VideoSearchQueryContextPayload | undefined {
  const entry = pendingVoiceVideoEntry;
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    pendingVoiceVideoEntry = null;
    return undefined;
  }

  const normalizedPrompt = String(submittedPrompt || '').trim().toLowerCase();
  const normalizedContext = entry.context.queryContext.trim().toLowerCase();
  const normalizedTopic = entry.context.rawTopic.trim().toLowerCase();

  if (
    !normalizedPrompt ||
    normalizedPrompt.includes(normalizedContext) ||
    normalizedPrompt.includes(normalizedTopic)
  ) {
    pendingVoiceVideoEntry = null;
    return toVideoSearchQueryContextPayload(entry.context);
  }

  return undefined;
}
