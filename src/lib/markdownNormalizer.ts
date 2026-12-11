/**
 * Deku AI — Markdown Normalization & Streaming Token Stabilization Engine
 *
 * Ensures Markdown (bold, italic, headings, lists, tables, links, inline code, and
 * fenced code blocks) renders cleanly both during live SSE streaming and after completion:
 * - Never displays raw Markdown markers when they should be formatted.
 * - Repairs malformed cross-paragraph emphasis markers (e.g. `**"line1\n\nline2"**`).
 * - Safely stabilizes incomplete trailing inline tokens during streaming until closing tokens arrive.
 * - Never corrupts code blocks, inline code spans, URLs, or valid GFM tables.
 * - Defense-in-depth sanitization of any leaked internal context markers.
 */

import { sanitizeAssistantResponse } from './responseSanitizer';

export interface NormalizeMarkdownOptions {
  /** True while SSE stream or typewriter reveal is still actively arriving */
  isStreaming?: boolean;
}

/**
 * Normalizes a non-code text segment to fix malformed emphasis/headings/links
 * that otherwise cause raw Markdown markers to appear in ReactMarkdown.
 */
function normalizeProseSegment(segment: string): string {
  if (!segment) return segment;

  let text = segment;

  // 1. Repair broken cross-paragraph bold markers: `**line1\n\nline2**`
  //    In CommonMark, `**...**` cannot cross a blank line, causing literal `**` to render.
  //    Convert each non-empty paragraph inside the broken bold span into properly balanced bold.
  text = text.replace(
    /\*\*([^\n*][^*\n]*(?:\n{2,}[^*\n]+)+)\*\*/g,
    (_full, inner: string) => {
      const paragraphs = inner.split(/\n{2,}/);
      return paragraphs
        .map((p) => {
          const trimmed = p.trim();
          return trimmed ? `**${trimmed}**` : '';
        })
        .filter(Boolean)
        .join('\n\n');
    }
  );

  // 2. Fix bold markers with accidental inner padding spaces (`** text **` -> `**text**`)
  //    while leaving list bullets (`* item`) and horizontal rules (`***`) untouched.
  text = text.replace(
    /(^|[\s(>\[—–-])\*\*[ \t]+([^\s*\n](?:[^*\n]*?[^\s*\n])?)[ \t]+\*\*(?=[\s.,;:!?)\]"'—–-]|$)/gm,
    '$1**$2**'
  );

  // 3. Fix CommonMark flanking edge case where quoted/punctuated text is wrapped in `**"..."**`
  //    adjacent to punctuation without whitespace (e.g., `**"Title":**` or `**"Title"**:`),
  //    converting `**"text"**` into `**“text”**` ONLY when flanking would otherwise fail,
  //    or fixing `word**"text"**` -> `word **"text"**`.
  text = text.replace(/([A-Za-z0-9])\*\*("[^"\n]+")\*\*/g, '$1 **$2**');

  // 4. Ensure headings with 2-6 hashes have a space after hashes (`##Heading` -> `## Heading`)
  text = text.replace(/^(#{2,6})([^\s#\n])/gm, '$1 $2');

  return text;
}

/**
 * Stabilizes incomplete trailing inline Markdown tokens on the active tail while streaming
 * so raw `**`, `*`, `~~`, `` ` ``, or `[label](partial-url` never flash or corrupt rendering.
 */
function stabilizeStreamingTail(prose: string): string {
  if (!prose) return prose;

  // Work only on the last paragraph (after the final blank line) so completed paragraphs stay immutable
  const lastBreakIdx = prose.lastIndexOf('\n\n');
  const stablePrefix = lastBreakIdx === -1 ? '' : prose.slice(0, lastBreakIdx + 2);
  let tail = lastBreakIdx === -1 ? prose : prose.slice(lastBreakIdx + 2);

  // 1. Suppress an incomplete Markdown table separator line at the very end of the stream
  //    e.g. "| A | B |\n| ---" before the row finishes
  const tailLines = tail.split('\n');
  if (tailLines.length >= 2) {
    const lastLine = tailLines[tailLines.length - 1];
    const prevLine = tailLines[tailLines.length - 2];
    if (
      prevLine.trim().startsWith('|') &&
      /^\s*\|?[\s:-]+$/.test(lastLine) &&
      !lastLine.trim().endsWith('|')
    ) {
      tailLines.pop();
      tail = tailLines.join('\n');
    }
  }

  // 2. Stabilize incomplete trailing inline link: `[Link Text](https://partial...` or `[Link Text](`
  tail = tail.replace(/\[([^\]\n]+)\]\([^)\n]*$/, '$1');
  //    Also hide a dangling `[` right at the end with no closing `]` only if it looks like a link start
  //    (keep normal bracketed prose if short text has arrived, only trim bare trailing `](` already handled above).

  // 3. Stabilize unclosed inline code backtick (single backtick, not triple fence)
  const singleBackticks = (tail.match(/(?<!`)`(?!`)/g) || []).length;
  if (singleBackticks % 2 === 1) {
    if (tail.endsWith('`')) {
      // Bare trailing backtick with no code yet -> hide until next token arrives
      tail = tail.slice(0, -1);
    } else {
      // Temporarily close the inline code span
      tail = `${tail}\``;
    }
  }

  // Protect completed inline code spans while counting emphasis markers
  const codeSpans: string[] = [];
  let work = tail.replace(/`[^`\n]+`/g, (m) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(m);
    return token;
  });

  // 4. Trim bare dangling bold/strikethrough/italic markers at the very end of the stream
  //    so `Hello **` doesn't render literal `**` while waiting for the next word.
  if (/\*{1,3}$/.test(work) && !/(?:^|\n)\s*\*{3,}\s*$/.test(work)) {
    const trailingStars = work.match(/(\*{1,3})$/)?.[1] || '';
    const beforeStars = work.slice(0, -trailingStars.length);
    // Count existing `**` before trailing stars
    const existingBoldCount = (beforeStars.match(/\*\*/g) || []).length;
    if (trailingStars === '**' && existingBoldCount % 2 === 0) {
      // Opening `**` with no text yet -> hide temporarily
      work = beforeStars;
    } else if (trailingStars === '*' && existingBoldCount % 2 === 1) {
      // Half of a closing `**` (`**bold*`) -> complete to `**`
      work = `${beforeStars}**`;
    } else if (trailingStars === '*' && (beforeStars.match(/(?<!\*)\*(?!\*)/g) || []).length % 2 === 0) {
      // Bare opening `*` with no text yet -> hide temporarily
      work = beforeStars;
    }
  }

  // 5. Auto-close unclosed `**bold` in the active trailing line/paragraph
  const boldMatches = work.match(/\*\*/g) || [];
  if (boldMatches.length % 2 === 1) {
    const lastBoldIdx = work.lastIndexOf('**');
    const afterBold = work.slice(lastBoldIdx + 2);
    if (afterBold.trim().length === 0) {
      work = work.slice(0, lastBoldIdx);
    } else {
      work = `${work}**`;
    }
  }

  // 6. Auto-close unclosed `~~strikethrough` in the active trailing paragraph
  const strikeMatches = work.match(/~~/g) || [];
  if (strikeMatches.length % 2 === 1) {
    const lastStrikeIdx = work.lastIndexOf('~~');
    const afterStrike = work.slice(lastStrikeIdx + 2);
    if (afterStrike.trim().length === 0) {
      work = work.slice(0, lastStrikeIdx);
    } else {
      work = `${work}~~`;
    }
  }

  // 7. Auto-close unclosed single `*italic` (ignoring list bullets at line start and `**`)
  const withoutBulletsAndBold = work
    .replace(/\*\*/g, '')
    .replace(/(^|\n)[ \t]*\*[ \t]+/g, '$1  ');
  const italicCount = (withoutBulletsAndBold.match(/\*/g) || []).length;
  if (italicCount % 2 === 1) {
    const lastStarIdx = work.lastIndexOf('*');
    const afterStar = work.slice(lastStarIdx + 1);
    if (afterStar.trim().length > 0 && !afterStar.startsWith(' ')) {
      work = `${work}*`;
    }
  }

  // Restore protected inline code spans
  const restored = work.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr) => {
    return codeSpans[Number(idxStr)] ?? '';
  });

  return stablePrefix + restored;
}

/**
 * Deduplicates accidental consecutive identical paragraphs (e.g. if a stream recovery
 * re-emitted an already-rendered block), while never touching code blocks or short lines.
 */
function deduplicateAdjacentParagraphs(markdown: string): string {
  const blocks = markdown.split(/\n{2,}/);
  if (blocks.length < 2) return markdown;

  const result: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    const prev = result.length > 0 ? result[result.length - 1].trim() : '';
    if (
      trimmed.length >= 40 &&
      !trimmed.startsWith('```') &&
      !trimmed.startsWith('|') &&
      trimmed === prev
    ) {
      continue;
    }
    result.push(block);
  }
  return result.join('\n\n');
}

/**
 * Normalizes Markdown text for safe, accurate rendering in ReactMarkdown both during
 * SSE streaming (`isStreaming: true`) and once complete (`isStreaming: false`).
 */
export function normalizeMarkdownForRender(
  rawMarkdown: string,
  options: NormalizeMarkdownOptions = {}
): string {
  const isStreaming = Boolean(options.isStreaming);
  if (!rawMarkdown) return '';

  // Defense-in-depth: never let leaked internal context markers reach the Markdown renderer
  let text = sanitizeAssistantResponse(rawMarkdown);
  if (!text) return '';

  // Split by complete fenced code blocks (` ```...``` `) so code blocks are never altered
  const fenceRegex = /(```[\s\S]*?```)/g;
  const parts = text.split(fenceRegex);

  const normalizedParts = parts.map((part, idx) => {
    const isCompleteCodeFence = idx % 2 === 1;
    if (isCompleteCodeFence) {
      return part;
    }

    // Check if this trailing prose segment actually contains an UNCLOSED code fence (` ```lang\n... `)
    const isLastSegment = idx === parts.length - 1;
    const openFenceIdx = part.search(/(?:^|\n)[ \t]*```/);
    if (isLastSegment && openFenceIdx !== -1) {
      const beforeFence = part.slice(0, openFenceIdx);
      const fromFence = part.slice(openFenceIdx);
      // Normalize only the prose BEFORE the open code fence; leave the streaming code fence untouched
      return normalizeProseSegment(beforeFence) + fromFence;
    }

    // Protect inline code spans inside prose segments before normalizing prose
    const inlineCodeSpans: string[] = [];
    const masked = part.replace(/`[^`\n]+`/g, (m) => {
      const token = `\u0000ICODE${inlineCodeSpans.length}\u0000`;
      inlineCodeSpans.push(m);
      return token;
    });

    let normalized = normalizeProseSegment(masked);

    // Restore inline code spans
    normalized = normalized.replace(/\u0000ICODE(\d+)\u0000/g, (_m, idxStr) => {
      return inlineCodeSpans[Number(idxStr)] ?? '';
    });

    // If actively streaming, stabilize incomplete trailing inline tokens on the last segment
    if (isStreaming && isLastSegment) {
      normalized = stabilizeStreamingTail(normalized);
    }

    return normalized;
  });

  const combined = normalizedParts.join('');
  return isStreaming ? combined : deduplicateAdjacentParagraphs(combined);
}
