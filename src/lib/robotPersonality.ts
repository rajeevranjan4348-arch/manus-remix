import type { RobotLifecycleState } from './robotStateMachine';

export type RobotLanguageMode = 'en' | 'hi' | 'hinglish';

const WELCOME_SESSION_STORAGE_KEY = 'deku_robot_welcome_played_v1';

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const HINGLISH_CUES_RE =
  /\b(kaise|kaisa|kaisi|kya|aaj|kal|karna|karein|karenge|karo|batao|bataiye|sikho|sikhna|seekhna|madad|chalo|theek|thik|accha|achha|namaste|bhai|yaar|tum|aap|mera|meri|mujhe|hum|kuch|naya|kaam|project\s+par|shukriya|dhanyavaad)\b/i;

const GENERIC_PLACEHOLDER_NAMES = new Set([
  'user',
  'guest',
  'anonymous',
  'unknown',
  'member',
  'default',
  'admin',
  'test',
]);

let inMemoryWelcomePlayed = false;

/**
 * Extracts a clean, friendly first name from the authenticated user's profile or settings.
 * Never hardcodes any name; returns null if unavailable or generic.
 */
export function resolveAuthenticatedUserFirstName(input: {
  displayName?: string | null;
  settingsUserName?: string | null;
  isAnonymous?: boolean | null;
}): string | null {
  if (input.isAnonymous) {
    // Still allow explicit user-entered settingsUserName if set by guest
    const fromSettings = sanitizeFirstName(input.settingsUserName);
    return fromSettings;
  }

  return sanitizeFirstName(input.displayName) || sanitizeFirstName(input.settingsUserName) || null;
}

function sanitizeFirstName(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;

  // Avoid using raw email addresses as a display name
  if (trimmed.includes('@')) return null;

  const firstToken = trimmed.split(' ')[0]?.replace(/[^a-zA-Z\u0900-\u097F'-]/g, '') || '';
  if (firstToken.length < 2 || firstToken.length > 28) return null;
  if (GENERIC_PLACEHOLDER_NAMES.has(firstToken.toLowerCase())) return null;

  return firstToken;
}

/**
 * Resolves English, Hindi, or Hinglish communication mode from user settings & live conversation text.
 */
export function detectRobotLanguageMode(input: {
  settingsLanguage?: string | null;
  voiceInputLanguage?: string | null;
  recentUserText?: string | null;
}): RobotLanguageMode {
  const text = (input.recentUserText || '').trim();
  if (text) {
    if (DEVANAGARI_RE.test(text)) {
      // Mixed English + Devanagari => Hinglish, pure Devanagari => Hindi
      return /[a-zA-Z]{2,}/.test(text) ? 'hinglish' : 'hi';
    }
    if (HINGLISH_CUES_RE.test(text)) {
      return 'hinglish';
    }
  }

  const langPref = (input.settingsLanguage || '').trim().toLowerCase();
  const voiceLang = (input.voiceInputLanguage || '').trim().toLowerCase();

  if (langPref === 'hinglish' || langPref === 'hi-en') return 'hinglish';
  if (langPref === 'hi' || langPref.startsWith('hi-') || langPref === 'hindi') return 'hi';
  if (voiceLang.startsWith('hi-') || voiceLang === 'hi') return 'hinglish';

  return 'en';
}

/**
 * Session memory so the welcome wake-up experience plays once per session
 * and never replays intrusively during an active conversation.
 */
export function hasPlayedWelcomeInSession(): boolean {
  if (inMemoryWelcomePlayed) return true;
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(WELCOME_SESSION_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markWelcomePlayedInSession(): void {
  inMemoryWelcomePlayed = true;
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(WELCOME_SESSION_STORAGE_KEY, '1');
  } catch {
    // Ignore storage restrictions in private browsing
  }
}

export function resetWelcomeSessionFlagForTests(): void {
  inMemoryWelcomePlayed = false;
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(WELCOME_SESSION_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export interface WelcomeGreetingResult {
  headline: string;
  subline: string;
  language: RobotLanguageMode;
  isPersonalized: boolean;
}

/**
 * Generates a concise, warm, natural greeting using the user's real profile name (or a friendly generic greeting).
 */
export function buildPersonalizedWelcomeGreeting(input: {
  firstName: string | null;
  language: RobotLanguageMode;
  hourOfDay?: number;
  variantSeed?: number;
}): WelcomeGreetingResult {
  const { firstName, language } = input;
  const seed = Math.abs(Math.floor(input.variantSeed ?? 0));
  const isPersonalized = Boolean(firstName);

  if (language === 'hinglish') {
    const headlines = firstName
      ? [
          `Hello ${firstName}! कैसे हो?`,
          `Hello ${firstName}! आज क्या करने वाले हैं?`,
          `Hey ${firstName}! क्या हाल है?`,
        ]
      : [
          'Hello! कैसे हो आज?',
          'Hey! आज क्या करने वाले हैं?',
        ];
    const sublines = [
      'कुछ नया सीखें या किसी project पर काम करें?',
      'बताओ, आज मैं तुम्हारी क्या मदद करूँ?',
      'Coding, AI या कुछ और explore करें?',
    ];
    return {
      headline: headlines[seed % headlines.length],
      subline: sublines[seed % sublines.length],
      language,
      isPersonalized,
    };
  }

  if (language === 'hi') {
    const headlines = firstName
      ? [
          `नमस्ते ${firstName}! कैसे हो आज?`,
          `नमस्ते ${firstName}! आज क्या करने वाले हैं?`,
        ]
      : [
          'नमस्ते! आज कैसे हो?',
          'नमस्ते! आज क्या करने वाले हैं?',
        ];
    const sublines = [
      'बताओ, आज मैं तुम्हारी क्या मदद करूँ?',
      'कुछ नया सीखें या किसी प्रोजेक्ट पर काम करें?',
    ];
    return {
      headline: headlines[seed % headlines.length],
      subline: sublines[seed % sublines.length],
      language,
      isPersonalized,
    };
  }

  // English
  const hour = input.hourOfDay ?? new Date().getHours();
  const timeSalutation =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const headlines = firstName
    ? [
        `Hello, ${firstName}!`,
        `${timeSalutation}, ${firstName}!`,
        `Hey ${firstName}! How are you today?`,
      ]
    : [
        'Hello! How are you today?',
        `${timeSalutation}! Ready to dive in?`,
      ];

  const sublines = [
    'What are you working on today?',
    'So, what shall we explore together?',
    'What would you like to build or learn today?',
  ];

  return {
    headline: headlines[seed % headlines.length],
    subline: sublines[seed % sublines.length],
    language,
    isPersonalized,
  };
}

/**
 * Returns concise, contextual robot status copy synchronized with the active lifecycle state.
 */
export function getRobotStateStatusText(
  state: RobotLifecycleState,
  language: RobotLanguageMode,
  detail?: string | null
): string | null {
  switch (state) {
    case 'THINKING':
      if (language === 'hi' || language === 'hinglish') {
        return 'एक सेकंड, मैं सोच रहा हूँ।';
      }
      return 'Hmm, let me think...';

    case 'SEARCHING':
      if (language === 'hi' || language === 'hinglish') {
        return detail ? 'सही जानकारी खोज रहा हूँ...' : 'Searching... जानकारी ढूँढ रहा हूँ';
      }
      return detail ? 'Finding useful information...' : 'Searching...';

    case 'GENERATING':
      if (language === 'hi' || language === 'hinglish') {
        return 'जवाब लिख रहा हूँ...';
      }
      return 'Writing response...';

    case 'SUCCESS':
      if (language === 'hi' || language === 'hinglish') {
        return 'तुम्हारा जवाब तैयार है!';
      }
      return 'There you go!';

    case 'ERROR':
      if (language === 'hi' || language === 'hinglish') {
        return 'कोई बात नहीं, चलो इसे ठीक करते हैं।';
      }
      return 'Oops! Something went wrong.';

    case 'LISTENING':
      if (language === 'hi' || language === 'hinglish') {
        return 'सुन रहा हूँ...';
      }
      return 'Listening...';

    case 'SPEAKING':
      if (language === 'hi' || language === 'hinglish') {
        return 'बोल रहा हूँ...';
      }
      return 'Speaking...';

    case 'CANCELLED':
      if (language === 'hi' || language === 'hinglish') {
        return 'रुक गया। जब चाहो आगे बढ़ें।';
      }
      return 'Stopped. Ready when you are.';

    case 'WELCOME':
    case 'IDLE':
    default:
      return null;
  }
}
