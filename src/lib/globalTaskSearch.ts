/**
 * Global Task Search Engine
 *
 * Powers the Topbar global search bar to filter and find past agent tasks
 * by keyword (title, prompt, messages, summary, and markdown notes), date
 * (today, yesterday, 7 days, 30 days, or YYYY-MM-DD), and tags (#tag or tag:name).
 */

import { listConversations, getAllMessages, StoredMessage } from '@/lib/chatDatabase';
import { blink } from '@/lib/blink';
import {
  classifyTaskTags,
  getAvailableTags,
  getStoredSessionTags,
  type TaskTag,
} from '@/lib/taskTaggingService';
import { getStoredSessionSummaries } from '@/lib/sessionSummaryService';
import { getStoredTaskNotes } from '@/lib/taskNotesService';
import { resolveConversationDisplayTitle } from '@/lib/chatTitle';

export type GlobalDateFilter = 'all' | 'today' | 'yesterday' | 'week' | 'month';

export interface SearchableTaskRecord {
  id: string;
  title: string;
  prompt: string;
  created_at: string;
  status?: string;
  mode?: string;
  outputFormat?: string;
  content?: string;
  summary?: string;
  noteContent?: string;
  tags: TaskTag[];
}

export interface ParsedGlobalSearchQuery {
  keywords: string[];
  rawKeywords: string;
  tag: TaskTag | null;
  datePreset: GlobalDateFilter | null;
  exactDate: string | null; // YYYY-MM-DD
}

export interface GlobalTaskSearchOptions {
  query?: string;
  dateFilter?: GlobalDateFilter;
  tagFilter?: TaskTag | 'all';
  now?: Date;
}

export interface GlobalTaskSearchResult {
  task: SearchableTaskRecord;
  matchedFields: Array<'title' | 'prompt' | 'content' | 'summary' | 'note' | 'tag' | 'date'>;
  snippet: string;
  score: number;
}

const VALID_TAGS: TaskTag[] = getAvailableTags();

function normalizeTagToken(raw: string): TaskTag | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  const direct = VALID_TAGS.find((t) => t.toLowerCase() === cleaned);
  if (direct) return direct;
  const prefix = VALID_TAGS.find((t) => t.toLowerCase().startsWith(cleaned) && cleaned.length >= 3);
  return prefix || null;
}

/**
 * Parses natural global search input supporting inline filters:
 * - `tag:coding` or `#coding`
 * - `date:today`, `date:yesterday`, `date:week`, `date:month`, `date:YYYY-MM-DD`
 * - remaining tokens as full-text keywords
 */
export function parseGlobalSearchQuery(rawQuery: string): ParsedGlobalSearchQuery {
  const tokens = String(rawQuery || '').trim().split(/\s+/).filter(Boolean);
  const keywords: string[] = [];
  let tag: TaskTag | null = null;
  let datePreset: GlobalDateFilter | null = null;
  let exactDate: string | null = null;

  for (const token of tokens) {
    const tagPrefixMatch = token.match(/^(?:tag:|#)([a-zA-Z]+)$/i);
    if (tagPrefixMatch) {
      const resolved = normalizeTagToken(tagPrefixMatch[1]);
      if (resolved) {
        tag = resolved;
        continue;
      }
    }

    const dateMatch = token.match(/^date:(.+)$/i);
    if (dateMatch) {
      const val = dateMatch[1].toLowerCase().trim();
      if (val === 'today' || val === 'yesterday' || val === 'week' || val === 'month') {
        datePreset = val;
        continue;
      }
      if (val === '7d' || val === '7days') {
        datePreset = 'week';
        continue;
      }
      if (val === '30d' || val === '30days') {
        datePreset = 'month';
        continue;
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
        exactDate = val;
        continue;
      }
    }

    keywords.push(token.toLowerCase());
  }

  return {
    keywords,
    rawKeywords: keywords.join(' '),
    tag,
    datePreset,
    exactDate,
  };
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function matchesTaskDateFilter(
  createdAt: string,
  dateFilter: GlobalDateFilter,
  exactDate?: string | null,
  now: Date = new Date()
): boolean {
  const taskDate = new Date(createdAt);
  if (Number.isNaN(taskDate.getTime())) {
    return dateFilter === 'all' && !exactDate;
  }

  if (exactDate) {
    // Support matching either local calendar day or ISO UTC date prefix
    const isoDay = taskDate.toISOString().slice(0, 10);
    return toLocalDateKey(taskDate) === exactDate || isoDay === exactDate;
  }

  if (dateFilter === 'all') return true;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 7 * 86_400_000;
  const startOfMonth = startOfToday - 30 * 86_400_000;
  const ts = taskDate.getTime();

  switch (dateFilter) {
    case 'today':
      return ts >= startOfToday;
    case 'yesterday':
      return ts >= startOfYesterday && ts < startOfToday;
    case 'week':
      return ts >= startOfWeek;
    case 'month':
      return ts >= startOfMonth;
    default:
      return true;
  }
}

export function extractMatchSnippet(text: string, query: string, maxLength = 110): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!query.trim()) {
    return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
  }

  const lower = clean.toLowerCase();
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  let idx = -1;
  for (const term of terms) {
    const found = lower.indexOf(term);
    if (found !== -1 && (idx === -1 || found < idx)) {
      idx = found;
    }
  }

  if (idx === -1) {
    return clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
  }

  const start = Math.max(0, idx - 32);
  const end = Math.min(clean.length, start + maxLength);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function filterGlobalTasks(
  tasks: SearchableTaskRecord[],
  options: GlobalTaskSearchOptions = {}
): GlobalTaskSearchResult[] {
  const parsed = parseGlobalSearchQuery(options.query || '');
  const effectiveDateFilter: GlobalDateFilter =
    parsed.datePreset || options.dateFilter || 'all';
  const effectiveTag: TaskTag | 'all' =
    parsed.tag || options.tagFilter || 'all';
  const now = options.now || new Date();

  const results: GlobalTaskSearchResult[] = [];

  for (const task of tasks) {
    // 1. Date filter check
    if (!matchesTaskDateFilter(task.created_at, effectiveDateFilter, parsed.exactDate, now)) {
      continue;
    }

    // 2. Tag filter check
    const taskTags = Array.isArray(task.tags) && task.tags.length > 0
      ? task.tags
      : classifyTaskTags(task.prompt || task.title || '');

    if (effectiveTag !== 'all' && !taskTags.includes(effectiveTag)) {
      continue;
    }

    const matchedFields: GlobalTaskSearchResult['matchedFields'] = [];
    if (effectiveDateFilter !== 'all' || parsed.exactDate) {
      matchedFields.push('date');
    }
    if (effectiveTag !== 'all') {
      matchedFields.push('tag');
    }

    // 3. Keyword search across title, prompt, summary, markdown notes, content, and tag names
    const titleLower = (task.title || '').toLowerCase();
    const promptLower = (task.prompt || '').toLowerCase();
    const summaryLower = (task.summary || '').toLowerCase();
    const noteLower = (task.noteContent || '').toLowerCase();
    const contentLower = (task.content || '').toLowerCase();
    const tagsLower = taskTags.join(' ').toLowerCase();

    let score = 0;

    if (parsed.keywords.length > 0) {
      let allMatched = true;
      for (const kw of parsed.keywords) {
        let termMatched = false;
        if (titleLower.includes(kw)) {
          score += 5;
          if (!matchedFields.includes('title')) matchedFields.push('title');
          termMatched = true;
        }
        if (promptLower.includes(kw)) {
          score += 4;
          if (!matchedFields.includes('prompt')) matchedFields.push('prompt');
          termMatched = true;
        }
        if (noteLower.includes(kw)) {
          score += 4;
          if (!matchedFields.includes('note')) matchedFields.push('note');
          termMatched = true;
        }
        if (summaryLower.includes(kw)) {
          score += 3;
          if (!matchedFields.includes('summary')) matchedFields.push('summary');
          termMatched = true;
        }
        if (tagsLower.includes(kw)) {
          score += 3;
          if (!matchedFields.includes('tag')) matchedFields.push('tag');
          termMatched = true;
        }
        if (contentLower.includes(kw)) {
          score += 2;
          if (!matchedFields.includes('content')) matchedFields.push('content');
          termMatched = true;
        }
        if (!termMatched) {
          allMatched = false;
          break;
        }
      }
      if (!allMatched) continue;
    }

    // Build best snippet for display
    let snippetSource = task.summary || task.prompt || task.content || '';
    if (matchedFields.includes('note') && task.noteContent) {
      snippetSource = task.noteContent;
    } else if (matchedFields.includes('content') && !matchedFields.includes('title') && !matchedFields.includes('prompt') && task.content) {
      snippetSource = task.content;
    }

    const snippet = extractMatchSnippet(snippetSource, parsed.rawKeywords);
    results.push({
      task: { ...task, tags: taskTags },
      matchedFields,
      snippet,
      score,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return new Date(b.task.created_at).getTime() - new Date(a.task.created_at).getTime();
  });

  return results;
}

/**
 * Loads and merges all searchable agent tasks from IndexedDB, Blink DB,
 * stored session tags, summaries, and persistent markdown notes.
 */
export async function loadGlobalSearchableTasks(): Promise<SearchableTaskRecord[]> {
  const messagesMap: Record<string, string> = {};
  const rawMessagesByConv: Record<string, StoredMessage[]> = {};
  try {
    const allMsgs = await getAllMessages();
    for (const msg of allMsgs) {
      if (!msg.conversationId) continue;
      if (!rawMessagesByConv[msg.conversationId]) {
        rawMessagesByConv[msg.conversationId] = [];
      }
      rawMessagesByConv[msg.conversationId].push(msg);
      if (msg.role !== 'system') {
        messagesMap[msg.conversationId] = `${messagesMap[msg.conversationId] || ''} ${msg.content || ''}`;
      }
    }
  } catch {
    // Non-fatal fallback
  }

  let blinkTasks: any[] = [];
  try {
    blinkTasks = await (blink.db as any).tasks.list({
      orderBy: { created_at: 'desc' },
      limit: 100,
    });
  } catch {
    blinkTasks = [];
  }

  let idbConversations: any[] = [];
  try {
    idbConversations = await listConversations();
  } catch {
    idbConversations = [];
  }

  const storedTags = getStoredSessionTags();
  const storedSummaries = getStoredSessionSummaries();
  const storedNotes = getStoredTaskNotes();

  const merged = new Map<string, SearchableTaskRecord>();

  const upsertTask = (raw: {
    id: string;
    title?: string;
    prompt?: string;
    created_at?: string;
    status?: string;
    mode?: string;
    outputFormat?: string;
    content?: string;
    tags?: unknown;
  }) => {
    if (!raw?.id) return;
    const existing = merged.get(raw.id);
    const title = resolveConversationDisplayTitle(
      {
        title: raw.title || existing?.title,
        prompt: raw.prompt || existing?.prompt,
        messages: rawMessagesByConv[raw.id],
      },
      { fallback: 'Untitled Task', maxLength: 84 }
    );
    const prompt = (raw.prompt || raw.title || existing?.prompt || '').trim();
    const createdAt = raw.created_at || existing?.created_at || new Date().toISOString();
    const content = [existing?.content, raw.content, messagesMap[raw.id]]
      .filter(Boolean)
      .join(' ')
      .trim();

    let resolvedTags: TaskTag[] = [];
    if (storedTags[raw.id]?.length) {
      resolvedTags = storedTags[raw.id];
    } else if (Array.isArray(raw.tags) && raw.tags.length > 0) {
      resolvedTags = raw.tags as TaskTag[];
    } else if (typeof raw.tags === 'string') {
      try {
        const parsedTags = JSON.parse(raw.tags);
        if (Array.isArray(parsedTags)) resolvedTags = parsedTags as TaskTag[];
      } catch {
        // ignore invalid JSON tag string
      }
    }
    if (resolvedTags.length === 0) {
      resolvedTags = classifyTaskTags(prompt || title, content);
    }

    const noteRecord = storedNotes[raw.id];
    merged.set(raw.id, {
      id: raw.id,
      title,
      prompt,
      created_at: createdAt,
      status: raw.status || existing?.status,
      mode: raw.mode || existing?.mode,
      outputFormat: raw.outputFormat || existing?.outputFormat,
      content,
      summary: storedSummaries[raw.id] || existing?.summary,
      noteContent: noteRecord?.content || existing?.noteContent,
      tags: resolvedTags,
    });
  };

  for (const t of blinkTasks || []) {
    upsertTask({
      id: t.id,
      title: t.title || t.websiteName || t.prompt,
      prompt: t.prompt,
      created_at: t.created_at,
      status: t.status,
      mode: t.mode,
      outputFormat: t.outputFormat,
      content: t.content,
      tags: t.tags,
    });
  }

  for (const conv of idbConversations || []) {
    upsertTask({
      id: conv.id,
      title: conv.title,
      prompt: conv.title,
      created_at: conv.createdAt,
      status: conv.status,
      mode: conv.mode,
      outputFormat: conv.outputFormat,
      content: messagesMap[conv.id],
      tags: conv.metadata?.tags,
    });
  }

  return Array.from(merged.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}
