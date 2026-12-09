import type { RobotPhase } from './types';

export type RobotLanguage = 'en' | 'hi' | 'hinglish';

export interface UserIdentityInput {
  firebaseDisplayName?: string | null;
  blinkDisplayName?: string | null;
  /** User-defined personalization name from settings. */
  preferredName?: string | null;
  email?: string | null;
  appLanguage?: string | null;
}

export interface WelcomeProfile {
  /** Sanitized real profile name, or null when no reliable name is available. */
  name: string | null;
  language: RobotLanguage;
  /** Short deterministic seed so the same session keeps one greeting style. */
  seed: number;
}

export interface WelcomeGreeting {
  greeting: string;
  question: string;
  suggestion: string;
  lines: string[];
  language: RobotLanguage;
  name: string | null;
}

const WELCOME_SESSION_KEY = 'deku.robot.welcome.v1';
const LANGUAGE_STORAGE_KEY = 'deku.robot.language.v1';

const GENERIC_NAMES = new Set([
  'user',
  'deku user',
  'deku ai',
  'anonymous',
  'guest',
  'there',
  'unknown',
  'null',
  'undefined',
]);

const UNUSABLE_EMAIL_LOCALS = new Set([
  'info',
  'admin',
  'support',
  'contact',
  'hello',
  'team',
  'sales',
  'billing',
  'noreply',
  'no-reply',
  'mail',
  'test',
]);

function toTitleCase(value: string): string {
  return value
    .split(/([\s-]+)/)
    .map((part) => {
      if (!part || /^[\s-]+$/.test(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('');
}

/**
 * Resolves a display name from real profile fields only. Never hardcodes a
 * person's name. Returns null when the value is missing or looks generic.
 */
export function resolveDisplayName(input: UserIdentityInput): string | null {
  const candidates = [input.firebaseDisplayName, input.blinkDisplayName, input.preferredName];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const clean = candidate
      .replace(/<[^>]*>/g, '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    if (!clean) continue;
    if (GENERIC_NAMES.has(clean.toLowerCase())) continue;
    if (/@/.test(clean)) continue;
    if (!/[\p{L}\p{M}]/u.test(clean)) continue;
    return toTitleCase(clean);
  }

  // Last resort: a plausible personal email local part (never "support", etc.).
  const email = typeof input.email === 'string' ? input.email.split('@')[0]?.trim() : '';
  if (email && !UNUSABLE_EMAIL_LOCALS.has(email.toLowerCase()) && /^[\p{L}][\p{L}._-]{1,30}$/u.test(email)) {
    const name = email.replace(/[._-]+/g, ' ').trim();
    if (name) return toTitleCase(name);
  }

  return null;
}

export function detectLanguagePreference(input: {
  appLanguage?: string | null;
  storedLanguage?: string | null;
  browserLanguages?: readonly string[];
  timeZone?: string | null;
}): RobotLanguage {
  const stored = input.storedLanguage;
  if (stored === 'en' || stored === 'hi' || stored === 'hinglish') return stored;

  const appLanguage = (input.appLanguage || '').toLowerCase();
  if (appLanguage === 'hi') return 'hinglish';

  const browser = (input.browserLanguages || []).map((value) => value.toLowerCase());
  if (browser.some((value) => value.startsWith('hi'))) return 'hinglish';

  // Indian English users commonly switch into Hinglish; keep the greeting
  // friendly without forcing Hindi on everyone else.
  if (input.timeZone === 'Asia/Kolkata') return 'hinglish';

  return 'en';
}

export function readStoredLanguage(): RobotLanguage | null {
  try {
    const value = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return value === 'en' || value === 'hi' || value === 'hinglish' ? value : null;
  } catch {
    return null;
  }
}

export function storeLanguagePreference(language: RobotLanguage): void {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Storage may be disabled; the in-memory preference still applies.
  }
}

export function detectConversationLanguage(text: string): RobotLanguage | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  const romanHindi =
    /\b(kya|kaise|kaisa|hai|hain|nahi|nahin|mujhe|tum|aap|kar|karna|banao|bana|chahiye|acha|accha|theek|thik|yaar|bhai|kal|aaj|abhi|kuch|kaam)\b/i;
  if (romanHindi.test(text)) return 'hinglish';
  return null;
}

/** Remembers the language the user actually writes in, without forcing replies. */
export function rememberConversationLanguage(text: string): RobotLanguage | null {
  const detected = detectConversationLanguage(text);
  if (detected) storeLanguagePreference(detected);
  return detected;
}

export function buildWelcomeGreeting(profile: WelcomeProfile): WelcomeGreeting {
  const { name, language, seed } = profile;
  const variants = {
    en: [
      {
        greeting: name ? `Hello, ${name}!` : 'Hello there!',
        question: 'How are you today?',
        suggestion: 'What are you working on today?',
      },
      {
        greeting: name ? `Hey ${name}, good to see you!` : 'Hey, good to see you!',
        question: 'How is your day going?',
        suggestion: 'So, what shall we explore together?',
      },
      {
        greeting: name ? `Hello again, ${name}!` : 'Hello there!',
        question: 'Ready when you are.',
        suggestion: 'What would you like to build or learn today?',
      },
    ],
    hi: [
      {
        greeting: name ? `नमस्ते, ${name}!` : 'नमस्ते!',
        question: 'आज कैसे हैं आप?',
        suggestion: 'आज क्या करना चाहेंगे?',
      },
      {
        greeting: name ? `नमस्ते ${name}!` : 'नमस्ते!',
        question: 'आज का दिन कैसा जा रहा है?',
        suggestion: 'कुछ नया सीखें या किसी प्रोजेक्ट पर काम करें?',
      },
    ],
    hinglish: [
      {
        greeting: name ? `Hello ${name}! कैसे हो?` : 'Hello! कैसे हो?',
        question: 'आज क्या करने वाले हैं?',
        suggestion: 'कुछ नया सीखें या किसी project पर काम करें?',
      },
      {
        greeting: name ? `Hello ${name}! कैसे हो आज?` : 'Hello! कैसे हो आज?',
        question: 'आज क्या सीखना या बनाना है?',
        suggestion: 'बताओ, आज मैं तुम्हारी क्या मदद करूँ?',
      },
    ],
  } as const;

  const bucket = variants[language] || variants.en;
  const variant = bucket[Math.abs(Math.trunc(seed)) % bucket.length];
  const lines = [variant.greeting, variant.question, variant.suggestion].filter(Boolean);
  return {
    greeting: variant.greeting,
    question: variant.question,
    suggestion: variant.suggestion,
    lines,
    language,
    name,
  };
}

function hashSeed(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function createWelcomeProfile(
  identity: UserIdentityInput,
  options: { storedLanguage?: RobotLanguage | null; now?: Date } = {},
): WelcomeProfile {
  const name = resolveDisplayName(identity);
  const language = detectLanguagePreference({
    appLanguage: identity.appLanguage,
    storedLanguage: options.storedLanguage ?? readStoredLanguage(),
    browserLanguages: typeof navigator !== 'undefined' ? navigator.languages : undefined,
    timeZone:
      typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined,
  });
  const dateKey = (options.now || new Date()).toISOString().slice(0, 10);
  return {
    name,
    language,
    seed: hashSeed(`${dateKey}:${name || 'guest'}:${language}`),
  };
}

export function hasWelcomePlayedThisSession(): boolean {
  try {
    return sessionStorage.getItem(WELCOME_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomePlayedThisSession(): void {
  try {
    sessionStorage.setItem(WELCOME_SESSION_KEY, '1');
  } catch {
    // Session storage can be unavailable in private/embedded contexts.
  }
}

export function resetWelcomeForTests(): void {
  try {
    sessionStorage.removeItem(WELCOME_SESSION_KEY);
    localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  } catch {
    // Ignore storage errors in tests.
  }
}

export interface RobotStatusCopy {
  en: string;
  hi: string;
}

const STATUS_COPY: Partial<Record<RobotPhase, RobotStatusCopy>> = {
  THINKING: { en: 'Hmm, let me think...', hi: 'एक सेकंड, मैं सोच रहा हूँ।' },
  SEARCHING: { en: 'Searching...', hi: 'जानकारी खोज रहा हूँ...' },
  GENERATING: { en: 'Writing your answer...', hi: 'जवाब तैयार कर रहा हूँ...' },
  SUCCESS: { en: 'There you go!', hi: 'तुम्हारा जवाब तैयार है!' },
  ERROR: { en: 'Oops! Something went wrong.', hi: 'कोई बात नहीं, चलो इसे ठीक करते हैं।' },
  LISTENING: { en: 'Listening...', hi: 'सुन रहा हूँ...' },
  SPEAKING: { en: 'Speaking...', hi: 'बोल रहा हूँ...' },
  CANCELLED: { en: 'Stopped. Ready when you are.', hi: 'रुक गया। जब कहो, फिर शुरू करें।' },
  WELCOME: { en: 'Deku is awake!', hi: 'डेकू जाग गया!' },
};

export function getRobotStatusText(phase: RobotPhase, language: RobotLanguage): string | null {
  const copy = STATUS_COPY[phase];
  if (!copy) return null;
  if (language === 'en') return copy.en;
  return copy.hi;
}

/** Short, honest status copy for the topbar chip (English UI chrome). */
export function getTopbarStatusText(phase: RobotPhase): string {
  switch (phase) {
    case 'SEARCHING':
      return 'Searching...';
    case 'GENERATING':
      return 'Writing...';
    case 'THINKING':
      return 'Deku is thinking...';
    case 'LISTENING':
      return 'Listening...';
    case 'SPEAKING':
      return 'Speaking...';
    case 'SUCCESS':
      return 'Done';
    case 'ERROR':
      return 'Something went wrong';
    case 'CANCELLED':
      return 'Stopped';
    default:
      return 'Deku is typing...';
  }
}
