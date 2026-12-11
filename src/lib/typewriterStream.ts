/**
 * Adaptive Typewriter Stream Engine
 *
 * Pure, framework-agnostic utilities that drive Deku AI's character-by-character
 * typewriter stream animation with:
 *  - Delta-time normalized pacing (consistent feel on 60Hz, 90Hz, and 120Hz displays)
 *  - Natural punctuation micro-pauses when caught up, automatically accelerating
 *    when SSE chunks arrive faster than base typing speed
 *  - Unicode surrogate-pair / ZWJ emoji safety (never splits emojis mid-codepoint)
 *  - Markdown & data-URI boundary safety (never flashes partial data:image URIs,
 *    HTML entities, or stray emphasis markers mid-reveal)
 *  - Stream-aware completion lifecycle (never fires completion while SSE streaming
 *    is still active)
 */

export interface TypewriterStepInput {
  /** Number of buffered characters not yet revealed */
  remaining: number;
  /** Milliseconds elapsed since the last animation frame */
  elapsedMs: number;
  /** True while the server SSE stream is still open and delivering tokens */
  isStreaming: boolean;
  /** Character most recently revealed (used for subtle punctuation cadence) */
  lastChar?: string;
  /** Character immediately following `lastChar`, if available */
  nextChar?: string;
  /** Accumulated fractional character budget carried from prior frames */
  carry?: number;
  /** Accumulated pause budget in milliseconds remaining from punctuation cadence */
  pauseRemainingMs?: number;
}

export interface TypewriterStepResult {
  /** Whole characters to advance on this frame (0 if currently in a micro-pause or sub-char frame) */
  charsToAdvance: number;
  /** Updated fractional character carry for the next animation frame */
  nextCarry: number;
  /** Updated punctuation pause budget in milliseconds */
  nextPauseRemainingMs: number;
}

export interface TypewriterCompletionInput {
  animateTypewriter: boolean;
  isStreaming: boolean;
  displayedLength: number;
  totalLength: number;
  prefersReducedMotion?: boolean;
}

/** Minimum base speed in characters per second when caught up (crisp, responsive feel) */
const BASE_CHARS_PER_SEC_STREAMING = 78;
const BASE_CHARS_PER_SEC_SETTLED = 92;

/** Maximum frame delta clamped to prevent huge jumps after background tab sleep */
const MAX_FRAME_DELTA_MS = 64;

/** Maximum characters revealed in a single animation frame to keep transitions silky */
const MAX_CHARS_PER_FRAME = 32;

/**
 * Returns a natural micro-pause duration (ms) for punctuation so streamed sentences
 * breathe like live typing, scaling down to 0ms whenever a backlog builds up.
 */
export function getPunctuationPauseMs(
  lastChar: string | undefined,
  nextChar: string | undefined,
  remaining: number
): number {
  if (!lastChar || remaining > 42) {
    return 0;
  }

  // Only pause on sentence-ending punctuation when followed by whitespace/end,
  // so decimal numbers (3.14) and URLs (example.com) glide uninterrupted.
  const followedByBreak = !nextChar || /\s/.test(nextChar);

  let basePause = 0;
  if ((lastChar === '.' || lastChar === '!' || lastChar === '?') && followedByBreak) {
    basePause = 88;
  } else if (lastChar === '\n') {
    basePause = 68;
  } else if ((lastChar === ',' || lastChar === ';' || lastChar === ':') && followedByBreak) {
    basePause = 42;
  }

  if (basePause === 0) return 0;

  // Smoothly taper off pauses as remaining buffer approaches threshold
  const taper = Math.max(0, 1 - remaining / 42);
  return Math.round(basePause * (0.45 + 0.55 * taper));
}

/**
 * Computes how many characters to advance on the current animation frame using
 * delta-time normalization, adaptive backlog catch-up, and subtle punctuation cadence.
 */
export function computeTypewriterFrameStep(input: TypewriterStepInput): TypewriterStepResult {
  const {
    remaining,
    elapsedMs,
    isStreaming,
    lastChar,
    nextChar,
    carry = 0,
    pauseRemainingMs = 0,
  } = input;

  if (remaining <= 0) {
    return { charsToAdvance: 0, nextCarry: 0, nextPauseRemainingMs: 0 };
  }

  const clampedElapsed = Math.max(0, Math.min(elapsedMs, MAX_FRAME_DELTA_MS));
  if (clampedElapsed === 0) {
    return { charsToAdvance: 0, nextCarry: carry, nextPauseRemainingMs: pauseRemainingMs };
  }

  // If a big burst of tokens arrives during a micro-pause, cancel the pause immediately
  let activePause = remaining > 42 ? 0 : Math.max(0, pauseRemainingMs);
  let effectiveElapsed = clampedElapsed;

  if (activePause > 0) {
    if (effectiveElapsed < activePause) {
      return {
        charsToAdvance: 0,
        nextCarry: carry,
        nextPauseRemainingMs: activePause - effectiveElapsed,
      };
    }
    effectiveElapsed -= activePause;
    activePause = 0;
  }

  // Adaptive velocity: crisp readable typewriter pace when caught up, smoothly
  // ramping up proportionally when backlog increases so long answers never lag.
  const baseSpeed = isStreaming ? BASE_CHARS_PER_SEC_STREAMING : BASE_CHARS_PER_SEC_SETTLED;
  const catchupBoost =
    remaining > 24
      ? Math.min(1650, Math.pow(remaining - 24, 1.08) * (isStreaming ? 4.8 : 6.2))
      : 0;
  const charsPerSec = baseSpeed + catchupBoost;

  const exactAdvance = carry + (charsPerSec * effectiveElapsed) / 1000;
  const wholeAdvance = Math.min(remaining, MAX_CHARS_PER_FRAME, Math.floor(exactAdvance));
  const nextCarry = wholeAdvance >= remaining ? 0 : Math.max(0, exactAdvance - wholeAdvance);

  // Schedule a subtle punctuation pause if we landed on sentence/clause punctuation
  // while near the live frontier of the stream.
  const nextPause =
    wholeAdvance > 0 && remaining - wholeAdvance > 0
      ? getPunctuationPauseMs(lastChar, nextChar, remaining - wholeAdvance)
      : 0;

  return {
    charsToAdvance: wholeAdvance,
    nextCarry,
    nextPauseRemainingMs: nextPause,
  };
}

/**
 * Returns the initial visible length when starting a typewriter animation.
 * Starts at 1 grapheme (instead of jumping past the entire first word) so even
 * short opening phrases visibly type out from the very first character.
 */
export function getInitialTypewriterLength(text: string, animateTypewriter: boolean): number {
  if (!text) return 0;
  if (!animateTypewriter) return text.length;
  return advanceTypewriterIndex(text, 0, 1);
}

/**
 * Checks whether a UTF-16 code unit at `index` is a high surrogate (0xD800–0xDBFF).
 */
function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * Checks whether a UTF-16 code unit at `index` is a low surrogate (0xDC00–0xDFFF).
 */
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * Advances `currentIndex` forward by `step` characters while respecting:
 *  - UTF-16 surrogate pairs & ZWJ / variation-selector emoji clusters
 *  - Inline `data:image/...` base64 markdown image spans
 *  - HTML entities (`&amp;`, `&#39;`, etc.)
 *  - Tiny paired markdown delimiters (`**`, `__`, `~~`) so raw markers don't flash
 */
export function advanceTypewriterIndex(
  text: string,
  currentIndex: number,
  step: number
): number {
  const len = text.length;
  if (len === 0) return 0;
  const safeCurrent = Math.max(0, Math.min(currentIndex, len));
  if (step <= 0) return safeCurrent;

  let next = Math.min(len, safeCurrent + step);

  // 1. Never split a UTF-16 surrogate pair (e.g. emojis, mathematical symbols)
  if (next > 0 && next < len) {
    const prevCode = text.charCodeAt(next - 1);
    const currCode = text.charCodeAt(next);
    if (isHighSurrogate(prevCode) && isLowSurrogate(currCode)) {
      next += 1;
    }
  }

  // 2. Include trailing variation selector (FE0F), skin-tone modifiers, or ZWJ sequences
  while (next < len) {
    const code = text.charCodeAt(next);
    if (code === 0xfe0f || code === 0xfe0e || code === 0x200d) {
      next += 1;
      if (code === 0x200d && next < len) {
        const joinedCode = text.charCodeAt(next);
        next += 1;
        if (isHighSurrogate(joinedCode) && next < len && isLowSurrogate(text.charCodeAt(next))) {
          next += 1;
        }
      }
      continue;
    }
    // Fitzpatrick skin-tone modifiers (U+1F3FB - U+1F3FF)
    if (
      next + 1 < len &&
      code === 0xd83c &&
      text.charCodeAt(next + 1) >= 0xdffb &&
      text.charCodeAt(next + 1) <= 0xdfff
    ) {
      next += 2;
      continue;
    }
    break;
  }

  // 3. Never slice mid-way through a `data:image/...` markdown image span
  const dataImgPattern = /!\[[^\]]*\]\(data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+\)/g;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = dataImgPattern.exec(text)) !== null) {
    const start = imgMatch.index;
    const end = start + imgMatch[0].length;
    if (next > start && next < end) {
      next = end;
      break;
    }
  }

  // 4. Avoid stopping in the middle of a short HTML entity like `&amp;` or `&#8217;`
  const entityLookbackStart = Math.max(0, next - 10);
  const recentWindow = text.slice(entityLookbackStart, next);
  const lastAmp = recentWindow.lastIndexOf('&');
  if (lastAmp !== -1 && !recentWindow.slice(lastAmp).includes(';') && !/\s/.test(recentWindow.slice(lastAmp))) {
    const entityTail = text.slice(entityLookbackStart + lastAmp, Math.min(len, entityLookbackStart + lastAmp + 12));
    const entityMatch = entityTail.match(/^&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]{2,8});/);
    if (entityMatch) {
      const entityEnd = entityLookbackStart + lastAmp + entityMatch[0].length;
      if (entityEnd > next) {
        next = entityEnd;
      }
    }
  }

  // 5. Avoid pausing on a dangling half of a 2-char markdown emphasis token (`**`, `__`, `~~`)
  if (next > 0 && next < len) {
    const prevCh = text[next - 1];
    const nextCh = text[next];
    if ((prevCh === '*' && nextCh === '*') || (prevCh === '_' && nextCh === '_') || (prevCh === '~' && nextCh === '~')) {
      next += 1;
    }
  }

  return Math.min(len, next);
}

/**
 * Determines whether the typewriter animation has genuinely finished and should
 * invoke `onTypewriterComplete`.
 *
 * CRITICAL: Never returns `true` while `isStreaming` is `true` — otherwise SSE
 * streaming responses prematurely terminate their typewriter animation as soon
 * as the first chunk finishes typing, causing subsequent chunks to snap in.
 */
export function shouldCompleteTypewriter(input: TypewriterCompletionInput): boolean {
  const {
    animateTypewriter,
    isStreaming,
    displayedLength,
    totalLength,
    prefersReducedMotion = false,
  } = input;

  if (prefersReducedMotion) {
    return !isStreaming;
  }

  if (!animateTypewriter) {
    return false;
  }

  if (isStreaming) {
    return false;
  }

  return totalLength > 0 && displayedLength >= totalLength;
}
