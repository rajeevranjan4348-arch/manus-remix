import { WRITING_ASSISTANT_GUIDANCE } from './writingAssistant';

export interface TitleSourceMessage {
  role?: string;
  content?: string;
}

const SYSTEM_PROMPT_PATTERNS: RegExp[] = [
  /^You are a concise,\s*practical writing assistant\b/i,
  /^You are (?:a |an )?(?:helpful|concise|practical|expert|senior|professional|autonomous|intelligent|AI)\s+(?:writing\s+)?(?:assistant|agent|model|bot|engineer|designer|developer|tutor|advisor)\b/i,
  /^System(?:\s+prompt|\s+instruction)?\s*:/i,
  /^\[SYSTEM(?:_PROMPT|_INSTRUCTION)?[^\]]*\]/i,
  /^Act as (?:a |an )?(?:helpful|concise|expert|senior|professional)\b/i,
  /^Create a ready-to-copy draft based on the user['’]s notes\b/i,
];

const LEADING_INTERNAL_TAG_RE =
  /^\[(?:Attached(?:\s+(?:File|Image|Document|PDF))?|Think Harder|MODE|STUDY_MODE_ISOLATED_SOURCE|IMAGE_DATA_URL|PDF_DATA_URL|VOICE_VIDEO_SEARCH|SYSTEM)[^\]]*\]\s*/i;

const TRAILING_CONTEXT_BLOCK_RE =
  /\n*\[(?:SILENT USER MEMORY CONTEXT|USER SAVED MEMORIES|USER SAVED PREFERENCES & FACTUAL MEMORY|WORKSPACE KNOWLEDGE BASE PASSAGES|VERIFIED RESEARCH CACHE|FRESH VERIFIED KNOWLEDGE CACHE|REAL-TIME KNOWLEDGE CONTEXT|CONNECTED WORKSPACE CONTEXT|STUDY_MODE_ISOLATED_SOURCE)[^\]]*\][\s\S]*$/i;

/**
 * Returns true if the text looks like an internal system prompt or instruction preamble
 * rather than a user's actual message.
 */
export function isLeakedSystemPrompt(text?: string | null): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith(WRITING_ASSISTANT_GUIDANCE.slice(0, 32))) {
    return true;
  }
  return SYSTEM_PROMPT_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Strips Markdown formatting tokens — including unclosed/truncated tokens such as
 * `"Who is **Zahir-ud-din Muhammad Babur*..."` — so titles render as clean plain text.
 */
export function stripMarkdownFormatting(input: string): string {
  let text = String(input || '');
  if (!text) return '';

  // Remove fenced code blocks (or keep inner text if the whole string is a fenced snippet)
  const withoutFences = text.replace(/```[\s\S]*?```/g, ' ').trim();
  text = withoutFences || text.replace(/```[a-zA-Z0-9_-]*\s*/g, ' ').replace(/```/g, ' ');

  // Convert Markdown images & links to their human-readable labels
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');

  // Strip leading heading, blockquote, and list markers on each line
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '');

  // Unwrap inline code spans and paired emphasis / strikethrough
  text = text.replace(/`+([^`]+)`+/g, '$1');
  text = text.replace(/(\*\*\*|___)(.+?)\1/g, '$2');
  text = text.replace(/(\*\*|__)(.+?)\1/g, '$2');
  text = text.replace(/~~(.+?)~~/g, '$1');
  text = text.replace(/(^|[\s([{"'—–-])\*([^*\n]+?)\*(?=[\s)\]}"'.,!?;:…—–-]|$)/g, '$1$2');
  text = text.replace(/(^|[\s([{"'—–-])_([^_\n]+?)_(?=[\s)\]}"'.,!?;:…—–-]|$)/g, '$1$2');

  // Remove any leftover unclosed/truncated Markdown markers (e.g. "**Babur*..." or leading "**")
  text = text
    .replace(/\*\*\*|\*\*|__|~~|`/g, '')
    .replace(/(^|[\s([{"'])\*+(?=\S)/g, '$1')
    .replace(/(\S)\*+(?=(\.\.\.|…)|[\s)\]}"'.,!?;:]|$)/g, '$1')
    .replace(/(^|[\s([{"'])_+(?=\S)/g, '$1')
    .replace(/(\S)_+(?=(\.\.\.|…)|[\s)\]}"'.,!?;:]|$)/g, '$1');

  // Normalize whitespace & stray leading hashes
  text = text.replace(/^#+\s*/, '').replace(/\s+/g, ' ').trim();

  return text;
}

/**
 * Extracts the clean user-authored text from a raw prompt, removing internal mode tags,
 * injected context blocks, and system prompt wrappers (e.g. Writing Assistant guidance).
 */
export function extractUserPromptText(raw?: string | null): string {
  let text = String(raw || '').trim();
  if (!text) return '';

  // Remove trailing injected context blocks
  text = text.replace(TRAILING_CONTEXT_BLOCK_RE, '').trim();

  // Repeatedly strip leading internal tags like [MODE:...], [Attached File:...], [IMAGE_DATA_URL:...]
  let prev = '';
  while (text && text !== prev) {
    prev = text;
    text = text.replace(LEADING_INTERNAL_TAG_RE, '').trim();
  }

  // Extract the user's actual request if wrapped by buildWritingAssistantPrompt()
  const writingReqMatch = text.match(/Writing request:\s*\n?([\s\S]+)$/i);
  if (writingReqMatch?.[1]?.trim()) {
    text = writingReqMatch[1].trim();
  } else if (text.startsWith(WRITING_ASSISTANT_GUIDANCE)) {
    text = text.slice(WRITING_ASSISTANT_GUIDANCE.length).trim();
  } else if (isLeakedSystemPrompt(text)) {
    // If there is a blank-line separated user section after the system instruction, recover it
    const sections = text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
    const nonSystemSection = sections.find((sec) => !isLeakedSystemPrompt(sec));
    text = nonSystemSection || '';
  }

  return text;
}

/**
 * Sanitizes any chat title string by removing system prompt preambles, internal tags,
 * and Markdown formatting, returning clean single-line plain text.
 */
export function sanitizeChatTitle(
  raw?: string | null,
  options?: { fallback?: string; maxLength?: number }
): string {
  const fallback = options?.fallback ?? 'New Conversation';
  const maxLength = options?.maxLength;
  const rawStr = String(raw || '').trim();
  if (!rawStr) return fallback;

  const extracted = extractUserPromptText(rawStr);
  if (!extracted) {
    if (/writing\s+assistant|ready-to-copy\s+draft/i.test(rawStr)) {
      return 'Writing draft';
    }
    return fallback;
  }

  const firstMeaningfulLine =
    extracted
      .split(/\r?\n/)
      .map((line) => stripMarkdownFormatting(line))
      .find((line) => line.length > 0 && !isLeakedSystemPrompt(line)) || '';

  if (!firstMeaningfulLine) {
    if (/writing\s+assistant|ready-to-copy\s+draft/i.test(rawStr)) {
      return 'Writing draft';
    }
    return fallback;
  }

  if (typeof maxLength === 'number' && maxLength > 3 && firstMeaningfulLine.length > maxLength) {
    return `${firstMeaningfulLine.slice(0, maxLength - 3).trimEnd()}...`;
  }

  return firstMeaningfulLine;
}

/**
 * Strictly derives a chat title from the first `role === 'user'` message,
 * explicitly excluding `role === 'system'` and `role === 'assistant'` messages.
 */
export function deriveChatTitleFromMessages(
  messages?: TitleSourceMessage[] | null,
  options?: { fallback?: string; maxLength?: number }
): string {
  const fallback = options?.fallback ?? 'New Conversation';
  if (!Array.isArray(messages) || messages.length === 0) {
    return fallback;
  }

  const userMessages = messages.filter(
    (msg): msg is TitleSourceMessage =>
      Boolean(msg) && msg.role !== 'system' && msg.role === 'user'
  );

  for (const msg of userMessages) {
    const candidate = sanitizeChatTitle(msg.content, {
      fallback: '',
      maxLength: options?.maxLength,
    });
    if (candidate && !isLeakedSystemPrompt(candidate)) {
      return candidate;
    }
  }

  return fallback;
}

/**
 * Resolves the cleanest possible plain-text display title for a conversation/task,
 * automatically recovering from leaked system prompts and stripping raw Markdown.
 */
export function resolveConversationDisplayTitle(
  source: {
    title?: string | null;
    prompt?: string | null;
    messages?: TitleSourceMessage[] | null;
  },
  options?: { fallback?: string; maxLength?: number }
): string {
  const fallback = options?.fallback ?? 'Untitled chat';
  const maxLength = options?.maxLength;

  // 1. Prefer explicit title if it is NOT a leaked system prompt
  const rawTitle = String(source.title || '').trim();
  if (rawTitle && !isLeakedSystemPrompt(rawTitle)) {
    const cleaned = sanitizeChatTitle(rawTitle, { fallback: '', maxLength });
    if (cleaned) return cleaned;
  }

  // 2. If title was missing or leaked a system prompt, check user messages first (strictly role === 'user')
  if (Array.isArray(source.messages) && source.messages.length > 0) {
    const fromMessages = deriveChatTitleFromMessages(source.messages, {
      fallback: '',
      maxLength,
    });
    if (fromMessages) return fromMessages;
  }

  // 3. Fall back to prompt (which may contain "Writing request:\n<actual user text>")
  const rawPrompt = String(source.prompt || '').trim();
  if (rawPrompt) {
    const fromPrompt = sanitizeChatTitle(rawPrompt, { fallback: '', maxLength });
    if (fromPrompt) return fromPrompt;
  }

  // 4. If title itself was a writing-assistant system prompt and no user prompt was stored
  if (rawTitle && /writing\s+assistant|ready-to-copy\s+draft/i.test(rawTitle)) {
    return 'Writing draft';
  }

  return fallback;
}

const TITLE_FILLER_PREFIX_RE =
  /^(?:please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+|hey\s+(?:deku\s+)?|hi\s+(?:deku\s+)?|hello\s+(?:deku\s+)?|tell\s+me\s+(?:about\s+)?|explain\s+(?:to\s+me\s+)?|help\s+me\s+(?:with\s+|to\s+)?|i\s+want\s+(?:you\s+)?to\s+|give\s+me\s+(?:a\s+|an\s+)?|what\s+is\s+(?:the\s+)?|what\s+are\s+(?:the\s+)?|who\s+is\s+(?:the\s+)?|how\s+do\s+i\s+|how\s+to\s+)+/i;

const TITLE_STOP_END_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'of', 'in', 'on', 'at', 'to', 'with', 'about', 'from', 'by', 'as', 'is', 'are',
]);

/**
 * Generates a clean, concise 3–6 word title from the first user prompt and assistant response.
 * Strictly strips Markdown, internal tags, and system prompt text.
 */
export function generateConciseChatTitle(
  userPrompt?: string | null,
  assistantReply?: string | null,
  options?: { fallback?: string; minWords?: number; maxWords?: number }
): string {
  const fallback = options?.fallback ?? 'New Conversation';
  const maxWords = Math.max(3, Math.min(8, options?.maxWords ?? 6));

  const cleanPrompt = sanitizeChatTitle(userPrompt, { fallback: '' });
  const cleanReply = sanitizeChatTitle(assistantReply, { fallback: '' });

  // Handle multi-part prompts (e.g. "What is 17 * 24, and what is the capital of Japan?") cleanly
  const sourceBase = cleanPrompt || cleanReply;
  if (!sourceBase || isLeakedSystemPrompt(sourceBase)) {
    return fallback;
  }

  // Normalize punctuation and strip conversational filler prefixes
  let candidate = sourceBase
    .replace(/[?!.]+$/g, '')
    .replace(/\s*,\s*and\s+(?:what\s+is\s+(?:the\s+)?|who\s+is\s+(?:the\s+)?|how\s+(?:do\s+i\s+|to\s+)?)/i, ' & ')
    .replace(/\s+and\s+(?:what\s+is\s+(?:the\s+)?|who\s+is\s+(?:the\s+)?)/i, ' & ')
    .trim();

  const stripped = candidate.replace(TITLE_FILLER_PREFIX_RE, '').trim();
  if (stripped.length >= 3) {
    candidate = stripped;
  }

  // Clean stray markdown/punctuation while keeping math operators and ampersands readable
  candidate = stripMarkdownFormatting(candidate)
    .replace(/^["'`(\[]+|["'`)\],;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!candidate || isLeakedSystemPrompt(candidate)) {
    return fallback;
  }

  let words = candidate.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    words = words.slice(0, maxWords);
    while (words.length > 3 && TITLE_STOP_END_WORDS.has(words[words.length - 1].toLowerCase().replace(/[^a-z]/g, ''))) {
      words.pop();
    }
  }

  let title = words.join(' ').replace(/[,:;.\-]+$/g, '').trim();
  if (!title) return fallback;

  // Capitalize first letter cleanly without mangling code/acronyms
  if (/^[a-z]/.test(title)) {
    title = title.charAt(0).toUpperCase() + title.slice(1);
  }

  if (title.length > 52) {
    title = title.slice(0, 49).trimEnd() + '...';
  }

  return title;
}

