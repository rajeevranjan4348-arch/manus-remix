import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type SupportWorkflowType = 'booking' | 'troubleshooting' | 'general_support';

export interface SupportChatTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: number;
}

export interface SupportWorkflowState {
  workflow: SupportWorkflowType;
  turnCount: number;
  bookingSlots: {
    service?: string;
    date?: string;
    time?: string;
    partySize?: string;
    location?: string;
    customerName?: string;
    contact?: string;
    status: 'collecting' | 'ready_to_confirm' | 'confirmed';
  };
  troubleshootingSlots: {
    productOrDevice?: string;
    issueSummary?: string;
    errorCode?: string;
    stepsTried: string[];
    status: 'diagnosing' | 'guiding' | 'resolved';
  };
  missingFields: string[];
  rememberedFacts: string[];
}

export interface SupportSessionRecord {
  sessionId: string;
  userId: string;
  history: SupportChatTurn[];
  state: SupportWorkflowState;
  updatedAt: number;
}

export interface SupportChatResponse {
  sessionId: string;
  reply: string;
  model: string;
  workflowState: SupportWorkflowState;
  sources: Array<{ title: string; url: string }>;
  searchQueries: string[];
  turnCount: number;
}

const MAX_SESSIONS = 250;
const MAX_HISTORY_TURNS = 40;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const supportSessions = new Map<string, SupportSessionRecord>();

const BOOKING_INTENT_RE =
  /\b(book|booking|reserve|reservation|appointment|schedule|reschedule|cancel\s+(?:my\s+)?(?:booking|reservation|appointment)|check[\s-]?in|check[\s-]?out|flight|hotel|table\s+for|party\s+of|passengers?|guests?|seat|ticket|itinerary)\b/i;

const TROUBLESHOOTING_INTENT_RE =
  /\b(troubleshoot|troubleshooting|support|help\s+me\s+fix|not\s+working|doesn't\s+work|won't\s+(?:start|open|connect|load|charge|turn\s+on)|error\s*(?:code)?|crash(?:es|ing|ed)?|freeze|frozen|stuck|broken|failed|unable\s+to|cannot\s+(?:login|sign\s+in|connect)|wifi|wi-fi|bluetooth|printer|router|billing\s+issue|refund|account\s+locked)\b/i;

function pruneExpiredSessions(now = Date.now()): void {
  for (const [id, session] of supportSessions.entries()) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      supportSessions.delete(id);
    }
  }
  while (supportSessions.size > MAX_SESSIONS) {
    const oldestKey = supportSessions.keys().next().value;
    if (!oldestKey) break;
    supportSessions.delete(oldestKey);
  }
}

/**
 * Detects whether a conversation is an active multi-step booking or troubleshooting support workflow
 * and extracts every remembered slot across all user turns so the agent never asks twice.
 */
export function extractSupportWorkflowState(
  turns: Array<{ role: string; content: string }>
): SupportWorkflowState {
  const userTurns = turns
    .filter((t) => t && t.role === 'user' && typeof t.content === 'string')
    .map((t) => t.content.trim())
    .filter(Boolean);

  const combinedUserText = userTurns.join('\n');
  const isBooking = BOOKING_INTENT_RE.test(combinedUserText);
  const isTroubleshooting = TROUBLESHOOTING_INTENT_RE.test(combinedUserText);

  const workflow: SupportWorkflowType = isBooking
    ? 'booking'
    : isTroubleshooting
      ? 'troubleshooting'
      : 'general_support';

  const bookingSlots: SupportWorkflowState['bookingSlots'] = {
    status: 'collecting',
  };

  const troubleshootingSlots: SupportWorkflowState['troubleshootingSlots'] = {
    stepsTried: [],
    status: 'diagnosing',
  };

  const rememberedFacts: string[] = [];

  if (workflow === 'booking') {
    const serviceMatch = combinedUserText.match(
      /\b(?:book|reserve|schedule)\s+(?:a|an|the)?\s*([a-z0-9\s-]{3,40}?)(?:\s+(?:for|on|at|in|tomorrow|next|this)|[.,!?]|$)/i
    );
    if (serviceMatch?.[1]) {
      bookingSlots.service = serviceMatch[1].trim();
      rememberedFacts.push(`Service: ${bookingSlots.service}`);
    }

    const dateMatch = combinedUserText.match(
      /\b((?:today|tomorrow|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?))\b/i
    );
    if (dateMatch?.[1]) {
      bookingSlots.date = dateMatch[1].trim();
      rememberedFacts.push(`Date: ${bookingSlots.date}`);
    }

    const timeMatch = combinedUserText.match(
      /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)|(?:[01]?\d|2[0-3]):[0-5]\d)\b/i
    );
    if (timeMatch?.[1]) {
      bookingSlots.time = timeMatch[1].trim();
      rememberedFacts.push(`Time: ${bookingSlots.time}`);
    }

    const partyMatch = combinedUserText.match(
      /\b(?:for|party\s+of|table\s+for)\s+(\d{1,2})(?:\s+(?:people|persons|guests|adults|passengers))?\b/i
    );
    if (partyMatch?.[1]) {
      bookingSlots.partySize = partyMatch[1].trim();
      rememberedFacts.push(`Party size: ${bookingSlots.partySize}`);
    }

    const locationMatch = combinedUserText.match(
      /\b(?:in|at|to)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})\b/
    );
    if (locationMatch?.[1] && !/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)$/i.test(locationMatch[1])) {
      bookingSlots.location = locationMatch[1].trim();
      rememberedFacts.push(`Location: ${bookingSlots.location}`);
    }

    const nameMatch = combinedUserText.match(
      /\b(?:my\s+name\s+is\s+|under\s+the\s+name\s+|name:\s*|i'm\s+|i\s+am\s+)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/
    );
    if (nameMatch?.[1]) {
      bookingSlots.customerName = nameMatch[1].trim();
      rememberedFacts.push(`Name: ${bookingSlots.customerName}`);
    }

    const contactMatch = combinedUserText.match(
      /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\+?\d[\d\s\-()]{7,15}\d)\b/
    );
    if (contactMatch?.[1]) {
      bookingSlots.contact = contactMatch[1].trim();
      rememberedFacts.push(`Contact: ${bookingSlots.contact}`);
    }

    if (/\b(confirm|confirmed|yes,?\s*go\s+ahead|book\s+it|finalize|looks\s+good)\b/i.test(userTurns[userTurns.length - 1] || '')) {
      bookingSlots.status = 'confirmed';
    } else if (bookingSlots.date && bookingSlots.time) {
      bookingSlots.status = 'ready_to_confirm';
    }
  } else if (workflow === 'troubleshooting') {
    const deviceMatch = combinedUserText.match(
      /\b(iphone|ipad|macbook|mac|windows\s*\d*|laptop|desktop|android|pixel|samsung|router|wi-fi|wifi|printer|bluetooth|chrome|safari|firefox|slack|outlook|gmail|docker|npm|node(?:\.js)?|app|account|subscription|payment)\b/i
    );
    if (deviceMatch?.[1]) {
      troubleshootingSlots.productOrDevice = deviceMatch[1].trim();
      rememberedFacts.push(`Product/Device: ${troubleshootingSlots.productOrDevice}`);
    }

    const errorMatch = combinedUserText.match(
      /\b(?:error(?:\s+code)?|status(?:\s+code)?|code)\s*[:#-]?\s*([A-Z0-9_-]{2,24})\b/i
    );
    if (errorMatch?.[1]) {
      troubleshootingSlots.errorCode = errorMatch[1].trim();
      rememberedFacts.push(`Error code: ${troubleshootingSlots.errorCode}`);
    }

    const triedMatches = combinedUserText.match(
      /\b(?:already\s+tried|i\s+tried|restarted|rebooted|reinstalled|cleared\s+cache|reset|updated)\b[^.!?\n]{0,80}/gi
    );
    if (triedMatches) {
      troubleshootingSlots.stepsTried = Array.from(new Set(triedMatches.map((m) => m.trim()))).slice(0, 6);
      for (const tried of troubleshootingSlots.stepsTried) {
        rememberedFacts.push(`Tried: ${tried}`);
      }
    }

    if (userTurns[0]) {
      troubleshootingSlots.issueSummary = userTurns[0].slice(0, 140);
    }

    if (/\b(that\s+fixed\s+it|it\s+works\s+now|working\s+now|resolved|solved|thank\s+you.*fixed)\b/i.test(userTurns[userTurns.length - 1] || '')) {
      troubleshootingSlots.status = 'resolved';
    } else if (troubleshootingSlots.stepsTried.length > 0 || userTurns.length > 1) {
      troubleshootingSlots.status = 'guiding';
    }
  }

  const missingFields: string[] = [];
  if (workflow === 'booking') {
    if (!bookingSlots.service) missingFields.push('service or item to book');
    if (!bookingSlots.date) missingFields.push('preferred date');
    if (!bookingSlots.time) missingFields.push('preferred time');
    if (!bookingSlots.customerName && !bookingSlots.contact) missingFields.push('guest name or contact');
  } else if (workflow === 'troubleshooting') {
    if (!troubleshootingSlots.productOrDevice) missingFields.push('device, OS, or app');
    if (!troubleshootingSlots.errorCode && troubleshootingSlots.stepsTried.length === 0) {
      missingFields.push('exact error message or steps already tried');
    }
  }

  return {
    workflow,
    turnCount: userTurns.length,
    bookingSlots,
    troubleshootingSlots,
    missingFields,
    rememberedFacts,
  };
}

/**
 * Builds a concise system-instruction memory block for active booking or troubleshooting flows
 * so the model retains all prior context across multi-turn conversations and never re-asks
 * questions the user already answered.
 */
export function buildSupportConversationMemoryBlock(
  messages: Array<{ role: string; content: string }>
): string {
  const state = extractSupportWorkflowState(messages);
  if (state.workflow === 'general_support' && state.rememberedFacts.length === 0) {
    return '';
  }

  const lines: string[] = [
    '',
    '[CONTEXT-AWARE SUPPORT AGENT MEMORY]',
    `Active workflow: ${state.workflow === 'booking' ? 'Multi-step Booking Assistant' : 'Multi-step Troubleshooting Support'} (turn ${state.turnCount}).`,
  ];

  if (state.rememberedFacts.length > 0) {
    lines.push('Confirmed details remembered from earlier turns (DO NOT ask for these again):');
    for (const fact of state.rememberedFacts) {
      lines.push(`- ${fact}`);
    }
  }

  if (state.missingFields.length > 0) {
    lines.push(`Still needed to complete this step: ${state.missingFields.join(', ')}.`);
  }

  if (state.workflow === 'booking') {
    lines.push(
      'Behavior rules: Remember every booking detail provided across turns, ask only for the next missing detail(s) cleanly, summarize all collected details before confirming, and confirm clearly once the user approves.'
    );
  } else {
    lines.push(
      'Behavior rules: Remember the user\'s device, error code, and every step already tried so you never repeat failed steps. Give one clear next diagnostic action at a time and track resolution progress.'
    );
  }

  return lines.join('\n');
}

function makeSessionKey(userId: string, sessionId: string): string {
  return `${userId}:${sessionId}`;
}

export function getSupportSession(sessionId: string, userId: string): SupportSessionRecord | null {
  pruneExpiredSessions();
  const safeUser = (userId || '').trim();
  const safeSession = (sessionId || '').trim();
  if (!safeUser || !safeSession) return null;
  const record = supportSessions.get(makeSessionKey(safeUser, safeSession));
  if (!record || record.userId !== safeUser) return null;
  return record;
}

export function clearSupportSession(sessionId: string, userId: string): boolean {
  const safeUser = (userId || '').trim();
  const safeSession = (sessionId || '').trim();
  if (!safeUser || !safeSession) return false;
  const key = makeSessionKey(safeUser, safeSession);
  const record = supportSessions.get(key);
  if (!record || record.userId !== safeUser) return false;
  return supportSessions.delete(key);
}

/**
 * Executes a context-aware multi-turn support chat turn via server-side `@google/genai` `ai.chats.create`
 * using `gemini-4-hydrogen` with optional live Google Search grounding.
 */
export async function sendSupportChatMessage(params: {
  sessionId: string;
  userId: string;
  message: string;
  history?: SupportChatTurn[];
  enableGoogleSearch?: boolean;
}): Promise<SupportChatResponse> {
  pruneExpiredSessions();
  const safeUserId = String(params.userId || '').trim();
  const safeSessionId = String(params.sessionId || '').trim();
  if (!safeUserId || !safeSessionId) {
    throw new Error('Authenticated userId and sessionId are required.');
  }
  const cleanMessage = String(params.message || '').trim();
  if (!cleanMessage) {
    throw new Error('A support message is required.');
  }

  const sessionKey = makeSessionKey(safeUserId, safeSessionId);
  const existing = supportSessions.get(sessionKey);
  if (existing && existing.userId !== safeUserId) {
    throw new Error('Support session belongs to another user.');
  }
  const seedHistory: SupportChatTurn[] =
    existing?.history?.length
      ? [...existing.history]
      : Array.isArray(params.history)
        ? params.history
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-MAX_HISTORY_TURNS)
        : [];

  const updatedHistoryPreview: SupportChatTurn[] = [
    ...seedHistory,
    { role: 'user', content: cleanMessage, timestamp: Date.now() },
  ].slice(-MAX_HISTORY_TURNS);

  const workflowState = extractSupportWorkflowState(updatedHistoryPreview);
  const memoryBlock = buildSupportConversationMemoryBlock(updatedHistoryPreview);

  const systemInstruction =
    'You are Deku AI Support, a calm, concise, context-aware support agent specializing in multi-step bookings, scheduling, and step-by-step troubleshooting. ' +
    'Always remember prior details from the conversation, never re-ask for information already provided, and guide the user cleanly to completion.' +
    memoryBlock;

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const model = 'gemini-4-hydrogen';
  const sdkHistory = seedHistory.map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.content }],
  }));

  const chat = ai.chats.create({
    model,
    history: sdkHistory,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      ...(params.enableGoogleSearch ? { tools: [{ googleSearch: {} }] } : {}),
    },
  });

  const response = await chat.sendMessage({ message: cleanMessage });
  const reply = String(response.text || '').trim();
  if (!reply) {
    throw new Error('The support agent returned an empty response. Please try again.');
  }

  const sources: Array<{ title: string; url: string }> = [];
  const seenUrls = new Set<string>();
  const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  for (const chunk of groundingChunks) {
    const uri = chunk?.web?.uri;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
      seenUrls.add(uri);
      sources.push({
        title: typeof chunk?.web?.title === 'string' && chunk.web.title.trim() ? chunk.web.title.trim() : uri,
        url: uri,
      });
    }
  }

  const searchQueries = Array.from(
    new Set(
      (response.candidates?.[0]?.groundingMetadata?.webSearchQueries || [])
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map((q) => q.trim())
    )
  );

  const finalHistory: SupportChatTurn[] = [
    ...updatedHistoryPreview,
    { role: 'assistant', content: reply, timestamp: Date.now() },
  ].slice(-MAX_HISTORY_TURNS);

  const finalState = extractSupportWorkflowState(finalHistory);

  supportSessions.set(sessionKey, {
    sessionId: safeSessionId,
    userId: safeUserId,
    history: finalHistory,
    state: finalState,
    updatedAt: Date.now(),
  });

  return {
    sessionId: safeSessionId,
    reply,
    model,
    workflowState: finalState,
    sources,
    searchQueries,
    turnCount: finalState.turnCount,
  };
}
