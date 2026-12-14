/**
 * Voice & Phone Commands Engine
 * Parses natural voice commands for web applications, phone features, and system actions:
 * - "open youtube", "open google", "open github", "open maps"
 * - "search youtube for lofi music"
 * - Phone commands:
 *   - "call [number/name]" (tel:)
 *   - "email [address]" (mailto:)
 *   - "sms [number]" (sms:)
 *   - "open camera" / "take photo"
 *   - "check battery" / "battery percentage"
 *   - "vibrate phone"
 *   - "set timer for 5 minutes"
 *   - "weather in [city]"
 *   - "latest news"
 */

import {
  getVoiceCommandHistory,
  recordVoiceCommandHistory,
} from '@/lib/settingsStore';
import type { VoiceCommandHistoryEntry } from '@/types/settings';
import { launchInstalledAndroidApp } from '@/lib/app-launcher';

export const WORKSPACE_VOICE_COMMAND_EVENT = 'manus_workspace_voice_command';

export type WorkspaceNavigationTarget =
  | 'home'
  | 'history'
  | 'settings'
  | 'connectors'
  | 'plugins'
  | 'scheduled'
  | 'images'
  | 'analytics'
  | 'search';

export type WorkspaceTaskAction =
  | 'initiate_task'
  | 'new_task'
  | 'pause_task'
  | 'resume_task'
  | 'stop_task'
  | 'export_chat';

export type WorkspaceUiAction =
  | 'open_sidebar'
  | 'close_sidebar'
  | 'toggle_sidebar'
  | 'close_panel'
  | 'go_back'
  | 'set_theme'
  | 'toggle_theme'
  | 'stop_listening';

export interface WorkspaceVoiceCommandEventDetail {
  command: VoiceCommandResult;
  transcript: string;
  source?: VoiceCommandHistoryEntry['source'];
}

export interface VoiceCommandResult {
  matched: boolean;
  action:
    | 'open_url'
    | 'open_app'
    | 'search'
    | 'phone_call'
    | 'email'
    | 'sms'
    | 'camera'
    | 'battery'
    | 'vibrate'
    | 'timer'
    | 'weather'
    | 'news'
    | 'workspace_navigate'
    | 'workspace_task'
    | 'workspace_ui';
  url?: string;
  targetName: string;
  feedbackSpeech: string;
  riskLevel: 'safe' | 'moderate' | 'sensitive';
  parameters?: Record<string, any>;
  transcript?: string;
}

/**
 * Strips optional wake phrases ("hey deku", "ok deku", "deku") and polite prefixes
 * while preserving the meaningful command body.
 */
export function stripVoiceWakePrefix(raw: string): { text: string; hasWakeWord: boolean } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { text: '', hasWakeWord: false };

  const wakeRe = /^(?:hey|hi|ok|okay|hello)?\s*deku(?:\s+ai)?(?:[,:!\s]+|$)/i;
  let hasWakeWord = false;
  let cleaned = trimmed;

  if (wakeRe.test(cleaned)) {
    hasWakeWord = true;
    cleaned = cleaned.replace(wakeRe, '').trim();
  }

  cleaned = cleaned
    .replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+)/i, '')
    .trim();

  return { text: cleaned, hasWakeWord };
}

// Known web apps and services
const COMMAND_TARGETS: Record<string, { name: string; url: string; searchUrl?: (q: string) => string }> = {
  youtube: {
    name: 'YouTube',
    url: 'https://www.youtube.com',
    searchUrl: (q) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
  },
  google: {
    name: 'Google',
    url: 'https://www.google.com',
    searchUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  },
  github: {
    name: 'GitHub',
    url: 'https://www.github.com',
    searchUrl: (q) => `https://github.com/search?q=${encodeURIComponent(q)}`,
  },
  twitter: {
    name: 'X (Twitter)',
    url: 'https://x.com',
    searchUrl: (q) => `https://x.com/search?q=${encodeURIComponent(q)}`,
  },
  x: {
    name: 'X',
    url: 'https://x.com',
  },
  reddit: {
    name: 'Reddit',
    url: 'https://www.reddit.com',
    searchUrl: (q) => `https://www.reddit.com/search/?q=${encodeURIComponent(q)}`,
  },
  spotify: {
    name: 'Spotify',
    url: 'https://open.spotify.com',
    searchUrl: (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}`,
  },
  netflix: {
    name: 'Netflix',
    url: 'https://www.netflix.com',
  },
  gmail: {
    name: 'Gmail',
    url: 'https://mail.google.com',
  },
  maps: {
    name: 'Google Maps',
    url: 'https://maps.google.com',
    searchUrl: (q) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}`,
  },
  'google maps': {
    name: 'Google Maps',
    url: 'https://maps.google.com',
    searchUrl: (q) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}`,
  },
  chatgpt: {
    name: 'ChatGPT',
    url: 'https://chatgpt.com',
  },
  wikipedia: {
    name: 'Wikipedia',
    url: 'https://www.wikipedia.org',
    searchUrl: (q) => `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(q)}`,
  },
  amazon: {
    name: 'Amazon',
    url: 'https://www.amazon.com',
    searchUrl: (q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}`,
  },
  whatsapp: {
    name: 'WhatsApp Web',
    url: 'https://web.whatsapp.com',
  },
  linkedin: {
    name: 'LinkedIn',
    url: 'https://www.linkedin.com',
  },
  discord: {
    name: 'Discord',
    url: 'https://discord.com/app',
  },
};

/**
 * Parses user speech for phone actions, app launches, or search commands
 */
export function matchVoiceCommand(rawQuery: string): VoiceCommandResult | null {
  if (!rawQuery) return null;
  const trimmedQuery = rawQuery.trim();
  if (!trimmedQuery) return null;
  const { text: strippedOriginal } = stripVoiceWakePrefix(trimmedQuery);
  const effectiveOriginal = strippedOriginal || trimmedQuery;
  const matched = matchVoiceCommandInternal(effectiveOriginal.toLowerCase(), effectiveOriginal);
  return matched ? { ...matched, transcript: trimmedQuery } : null;
}

function matchWorkspaceVoiceCommand(q: string, originalCase: string): VoiceCommandResult | null {
  const normalized = q.replace(/[.!?]+$/g, '').trim();
  const originalCleaned = originalCase.replace(/[.!?]+$/g, '').trim();
  if (!normalized) return null;

  // A. Stop listening / cancel voice command mode
  if (
    /^(?:stop\s+listening|cancel\s+voice|turn\s+off\s+(?:voice|mic|microphone)|mute\s+(?:mic|microphone)|exit\s+voice\s+(?:mode|commands?))$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Voice Control',
      feedbackSpeech: 'Stopped listening.',
      riskLevel: 'safe',
      parameters: { uiAction: 'stop_listening' as WorkspaceUiAction },
    };
  }

  // B. Hands-free task initiation with a spoken prompt
  // e.g. "start task summarize quarterly revenue", "new task draft an email", "build website for a bakery", "deep research quantum batteries"
  const websiteTaskMatch = originalCleaned.match(
    /^(?:start\s+(?:a\s+)?)?(?:build|create|make|generate)\s+(?:a\s+|an\s+)?website\s+(?:for\s+|about\s+|called\s+)?(.+)$/i
  );
  if (websiteTaskMatch && websiteTaskMatch[1].trim().length >= 2) {
    const prompt = originalCleaned;
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'Website Task',
      feedbackSpeech: 'Starting website task.',
      riskLevel: 'safe',
      parameters: {
        taskAction: 'initiate_task' as WorkspaceTaskAction,
        prompt,
        options: { format: 'website' },
      },
    };
  }

  const deepResearchMatch = originalCleaned.match(
    /^(?:start\s+|run\s+|do\s+)?deep\s+research(?:\s+(?:on|about|for))?\s+(.+)$/i
  );
  if (deepResearchMatch && deepResearchMatch[1].trim().length >= 2) {
    const prompt = deepResearchMatch[1].trim();
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'Deep Research Task',
      feedbackSpeech: `Starting deep research on ${prompt}.`,
      riskLevel: 'safe',
      parameters: {
        taskAction: 'initiate_task' as WorkspaceTaskAction,
        prompt,
        options: { mode: 'work', deepResearch: true },
      },
    };
  }

  const startTaskMatch = originalCleaned.match(
    /^(?:(?:start|create|run|initiate|launch|begin)\s+(?:a\s+)?(?:new\s+)?(?:agent\s+)?task|new\s+task|ask\s+deku)(?:\s+(?:to|for|about))?[:\s]+(.+)$/i
  );
  if (startTaskMatch && startTaskMatch[1].trim().length >= 2) {
    const prompt = startTaskMatch[1].trim();
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'New Task',
      feedbackSpeech: 'Starting task.',
      riskLevel: 'safe',
      parameters: {
        taskAction: 'initiate_task' as WorkspaceTaskAction,
        prompt,
      },
    };
  }

  // C. New blank chat / reset workspace
  if (
    /^(?:(?:start|open|create)\s+(?:a\s+)?)?new\s+(?:chat|task|conversation|session)$|^reset\s+(?:workspace|chat)$|^clear\s+chat$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'New Chat',
      feedbackSpeech: 'Starting a new chat.',
      riskLevel: 'safe',
      parameters: { taskAction: 'new_task' as WorkspaceTaskAction },
    };
  }

  // D. Pause, resume, or stop active task / response generation
  if (
    /^(?:pause\s+(?:the\s+|current\s+|active\s+)?(?:task|agent|generation|generating|response|responding|working)|hold\s+(?:the\s+)?task)$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'Pause Task',
      feedbackSpeech: 'Pausing current task.',
      riskLevel: 'safe',
      parameters: { taskAction: 'pause_task' as WorkspaceTaskAction },
    };
  }

  if (
    /^(?:(?:resume|continue|unpause)\s+(?:the\s+|current\s+|paused\s+)?(?:task|agent|generation|generating|response|responding|working))$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'Resume Task',
      feedbackSpeech: 'Resuming task.',
      riskLevel: 'safe',
      parameters: { taskAction: 'resume_task' as WorkspaceTaskAction },
    };
  }

  if (
    /^(?:stop\s+(?:generating|generation|task|agent|response|responding|working)|cancel\s+(?:task|generation|response))$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_task',
      targetName: 'Stop Task',
      feedbackSpeech: 'Stopping current task.',
      riskLevel: 'safe',
      parameters: { taskAction: 'stop_task' as WorkspaceTaskAction },
    };
  }

  // E. Export active conversation (JSON / PDF / Markdown / DOCX)
  const exportMatch = normalized.match(
    /^(?:export|save|back\s*up|backup|download)\s+(?:(?:this|the|current)\s+)?(?:chat|task|conversation|session)?\s*(?:as\s+|to\s+)?(json|pdf|markdown|md|docx)$/i
  );
  if (exportMatch) {
    const rawFmt = exportMatch[1].toLowerCase();
    const format = rawFmt === 'md' ? 'markdown' : rawFmt;
    const label = format === 'markdown' ? 'Markdown' : format.toUpperCase();
    return {
      matched: true,
      action: 'workspace_task',
      targetName: `Export as ${label}`,
      feedbackSpeech: `Exporting conversation as ${label}.`,
      riskLevel: 'safe',
      parameters: {
        taskAction: 'export_chat' as WorkspaceTaskAction,
        format,
      },
    };
  }

  // F. Workspace Navigation (Routes & Panels)
  if (
    /^(?:go\s+(?:to\s+)?|open\s+|navigate\s+to\s+|back\s+to\s+|show\s+)?(?:the\s+)?(?:home|home\s+page|home\s+screen|workspace\s+home|main\s+screen)$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Home',
      feedbackSpeech: 'Navigating to home.',
      riskLevel: 'safe',
      parameters: { target: 'home' as WorkspaceNavigationTarget },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+|my\s+)?(?:chat\s+|task\s+|conversation\s+)?(?:history|activity)$|^(?:chat|task)\s+history$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'History',
      feedbackSpeech: 'Opening history.',
      riskLevel: 'safe',
      parameters: { target: 'history' as WorkspaceNavigationTarget, tab: 'sessions' },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+|my\s+)?(?:library|files|media\s+library)$|^my\s+library$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Library',
      feedbackSpeech: 'Opening library.',
      riskLevel: 'safe',
      parameters: { target: 'history' as WorkspaceNavigationTarget, tab: 'all' },
    };
  }

  const settingsTabMatch = normalized.match(
    /^(?:(?:open|show|go\s+to|navigate\s+to)\s+(?:the\s+)?)?(voice|audio|robot|privacy|data|personalization|ai|general)?\s*(?:workspace\s+)?settings$/i
  );
  if (settingsTabMatch) {
    const rawTab = (settingsTabMatch[1] || 'general').toLowerCase();
    const tabMap: Record<string, string> = {
      voice: 'voice',
      audio: 'voice',
      robot: 'robot',
      privacy: 'data',
      data: 'data',
      personalization: 'personalization',
      ai: 'ai',
      general: 'general',
    };
    const tab = tabMap[rawTab] || 'general';
    const targetName = tab === 'general' ? 'Settings' : `${tab.charAt(0).toUpperCase() + tab.slice(1)} Settings`;
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName,
      feedbackSpeech: `Opening ${targetName.toLowerCase()}.`,
      riskLevel: 'safe',
      parameters: { target: 'settings' as WorkspaceNavigationTarget, tab },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+)?(?:connectors?|integrations?)$|^connectors$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Connectors',
      feedbackSpeech: 'Opening connectors.',
      riskLevel: 'safe',
      parameters: { target: 'connectors' as WorkspaceNavigationTarget },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+)?(?:plugins?|plugin\s+store)$|^plugins$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Plugins',
      feedbackSpeech: 'Opening plugins.',
      riskLevel: 'safe',
      parameters: { target: 'plugins' as WorkspaceNavigationTarget },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+|my\s+)?(?:scheduled(?:\s+tasks?)?|schedules?|automations?)$|^scheduled\s+tasks$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Scheduled Tasks',
      feedbackSpeech: 'Opening scheduled tasks.',
      riskLevel: 'safe',
      parameters: { target: 'scheduled' as WorkspaceNavigationTarget },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+)?(?:image\s+studio|images|image\s+generator)$|^image\s+studio$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Image Studio',
      feedbackSpeech: 'Opening Image Studio.',
      riskLevel: 'safe',
      parameters: { target: 'images' as WorkspaceNavigationTarget },
    };
  }

  if (
    /^(?:open|show|go\s+to|navigate\s+to|view)\s+(?:the\s+)?(?:tag\s+)?analytics$|^(?:tag\s+)?analytics$/i.test(
      normalized
    )
  ) {
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Tag Analytics',
      feedbackSpeech: 'Opening analytics.',
      riskLevel: 'safe',
      parameters: { target: 'analytics' as WorkspaceNavigationTarget },
    };
  }

  const workspaceSearchMatch = originalCleaned.match(
    /^(?:open\s+search|search\s+(?:my\s+)?(?:chats?|tasks?|conversations?)(?:\s+(?:for\s+)?(.+))?)$/i
  );
  if (workspaceSearchMatch) {
    const query = workspaceSearchMatch[1]?.trim() || '';
    return {
      matched: true,
      action: 'workspace_navigate',
      targetName: 'Search Chats',
      feedbackSpeech: query ? `Searching chats for ${query}.` : 'Opening chat search.',
      riskLevel: 'safe',
      parameters: { target: 'search' as WorkspaceNavigationTarget, query },
    };
  }

  // G. Workspace UI Controls (Sidebar, Panels, Theme)
  if (/^(?:open|show|expand)\s+(?:the\s+)?(?:sidebar|menu|navigation)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Sidebar',
      feedbackSpeech: 'Opening sidebar.',
      riskLevel: 'safe',
      parameters: { uiAction: 'open_sidebar' as WorkspaceUiAction },
    };
  }

  if (/^(?:close|hide|collapse)\s+(?:the\s+)?(?:sidebar|menu|navigation)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Sidebar',
      feedbackSpeech: 'Closing sidebar.',
      riskLevel: 'safe',
      parameters: { uiAction: 'close_sidebar' as WorkspaceUiAction },
    };
  }

  if (/^toggle\s+(?:the\s+)?sidebar$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Sidebar',
      feedbackSpeech: 'Toggling sidebar.',
      riskLevel: 'safe',
      parameters: { uiAction: 'toggle_sidebar' as WorkspaceUiAction },
    };
  }

  if (/^(?:close|dismiss)\s+(?:the\s+)?(?:panel|modal|settings|history|connectors|plugins|analytics)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Close Panel',
      feedbackSpeech: 'Closing panel.',
      riskLevel: 'safe',
      parameters: { uiAction: 'close_panel' as WorkspaceUiAction },
    };
  }

  if (/^(?:go\s+back|navigate\s+back|previous\s+page)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Go Back',
      feedbackSpeech: 'Going back.',
      riskLevel: 'safe',
      parameters: { uiAction: 'go_back' as WorkspaceUiAction },
    };
  }

  if (/^(?:(?:switch\s+to|enable|turn\s+on|use)\s+)?dark\s+(?:mode|theme)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Dark Mode',
      feedbackSpeech: 'Switched to dark mode.',
      riskLevel: 'safe',
      parameters: { uiAction: 'set_theme' as WorkspaceUiAction, theme: 'dark' },
    };
  }

  if (/^(?:(?:switch\s+to|enable|turn\s+on|use)\s+)?light\s+(?:mode|theme)$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Light Mode',
      feedbackSpeech: 'Switched to light mode.',
      riskLevel: 'safe',
      parameters: { uiAction: 'set_theme' as WorkspaceUiAction, theme: 'light' },
    };
  }

  if (/^(?:toggle|switch)\s+(?:the\s+)?theme$/i.test(normalized)) {
    return {
      matched: true,
      action: 'workspace_ui',
      targetName: 'Toggle Theme',
      feedbackSpeech: 'Toggled theme.',
      riskLevel: 'safe',
      parameters: { uiAction: 'toggle_theme' as WorkspaceUiAction },
    };
  }

  return null;
}

function matchVoiceCommandInternal(q: string, originalCase: string): VoiceCommandResult | null {
  // Explicit device Settings requests are native Android app launches. Use
  // "workspace settings" when the user means Deku's own settings panel.
  if (/^(?:please\\s+)?(?:open|launch|start)\\s+(?:(?:android|phone|device)\\s+)?settings$/i.test(q) ||
      /^(?:सेटिंग्स|सेटिंग)\\s+खोलो$/i.test(originalCase.trim())) {
    return {
      matched: true,
      action: 'open_app',
      targetName: 'Settings',
      feedbackSpeech: 'Checking whether Android Settings is available.',
      riskLevel: 'safe',
      parameters: { appName: 'Settings' },
    };
  }

  // 0. Workspace navigation, hands-free task initiation, and UI control commands
  // Checked BEFORE external URL fallbacks so "open settings" or "open history" stay inside Deku AI.
  const workspaceCmd = matchWorkspaceVoiceCommand(q, originalCase);
  if (workspaceCmd) {
    return workspaceCmd;
  }

  // 1. Phone Call Command: "call [number or name]", "dial [number]"
  const callMatch = q.match(/^(?:please\s+)?(?:call|dial|phone)\s+(.+)$/i);
  if (callMatch) {
    const target = callMatch[1].trim();
    const cleanNumber = target.replace(/[^0-9+]/g, '');
    const telUrl = `tel:${cleanNumber || target}`;
    return {
      matched: true,
      action: 'phone_call',
      url: telUrl,
      targetName: `Phone Call (${target})`,
      feedbackSpeech: `Calling ${target}.`,
      riskLevel: 'sensitive',
      parameters: { contact: target, telUrl },
    };
  }

  // 2. Email Command: "email [address]", "send email to [address]"
  const emailMatch = q.match(/^(?:please\s+)?(?:send\s+(?:an?\s+)?email\s+(?:to\s+)?|email\s+)(.+)$/i);
  if (emailMatch) {
    const target = emailMatch[1].trim();
    const mailUrl = `mailto:${target}`;
    return {
      matched: true,
      action: 'email',
      url: mailUrl,
      targetName: `Email to ${target}`,
      feedbackSpeech: `Opening mail composer for ${target}.`,
      riskLevel: 'moderate',
      parameters: { recipient: target, mailUrl },
    };
  }

  // 3. SMS / Message Command: "send message to [target]", "text [target]", "sms [target]"
  const smsMatch = q.match(/^(?:please\s+)?(?:send\s+(?:a\s+)?(?:sms|text|message)\s+(?:to\s+)?|sms\s+|text\s+)(.+)$/i);
  if (smsMatch) {
    const target = smsMatch[1].trim();
    const cleanNumber = target.replace(/[^0-9+]/g, '');
    const smsUrl = `sms:${cleanNumber || target}`;
    return {
      matched: true,
      action: 'sms',
      url: smsUrl,
      targetName: `SMS to ${target}`,
      feedbackSpeech: `Drafting SMS to ${target}.`,
      riskLevel: 'moderate',
      parameters: { recipient: target, smsUrl },
    };
  }

  // 4. Camera Command: "open camera", "take photo", "start camera"
  if (/^(?:please\s+)?(?:open|start|launch|access)\s+(?:the\s+)?camera\b/i.test(q) || /take\s+(?:a\s+)?(?:photo|picture|selfie)/i.test(q)) {
    return {
      matched: true,
      action: 'camera',
      targetName: 'Device Camera',
      feedbackSpeech: 'Opening camera viewfinder.',
      riskLevel: 'sensitive',
      parameters: {},
    };
  }

  // 5. Battery Status Command: "check battery", "battery status", "battery percentage", "how much battery"
  if (/\b(?:check\s+battery|battery\s+(?:status|percentage|level)|how\s+much\s+battery)\b/i.test(q)) {
    return {
      matched: true,
      action: 'battery',
      targetName: 'Battery Status',
      feedbackSpeech: 'Checking battery level.',
      riskLevel: 'safe',
      parameters: {},
    };
  }

  // 6. Device Vibrate / Buzz Command: "vibrate phone", "buzz phone", "vibrate"
  if (/^(?:please\s+)?(?:vibrate|buzz)(?:\s+(?:the\s+|my\s+)?(?:phone|device))?$/i.test(q)) {
    return {
      matched: true,
      action: 'vibrate',
      targetName: 'Haptic Feedback',
      feedbackSpeech: 'Vibrating phone.',
      riskLevel: 'safe',
      parameters: {},
    };
  }

  // 7. Timer Command: "set timer for 5 minutes", "timer 10 minutes"
  const timerMatch = q.match(/^(?:please\s+)?(?:set\s+(?:a\s+)?)?timer\s+(?:for\s+)?(\d+)\s*(?:minute|min|seconds?|sec)/i);
  if (timerMatch) {
    const minutes = parseInt(timerMatch[1], 10);
    return {
      matched: true,
      action: 'timer',
      targetName: `Timer (${minutes} min)`,
      feedbackSpeech: `Setting timer for ${minutes} minute${minutes > 1 ? 's' : ''}.`,
      riskLevel: 'safe',
      parameters: { minutes },
    };
  }

  // 8. Search [service] for [query]: "search youtube for jazz", "search jazz on youtube", "play song on youtube"
  const searchPattern1 = /^(?:search|look\s+up|find)\s+([a-z0-9\s]+?)\s+(?:for|about)\s+(.+)$/i;
  const searchMatch1 = q.match(searchPattern1);
  if (searchMatch1) {
    const serviceKey = searchMatch1[1].trim();
    const query = searchMatch1[2].trim();
    const target = COMMAND_TARGETS[serviceKey];
    if (target && target.searchUrl) {
      return {
        matched: true,
        action: 'search',
        url: target.searchUrl(query),
        targetName: target.name,
        feedbackSpeech: `Searching ${target.name} for ${query}. Opening now.`,
        riskLevel: 'safe',
        parameters: { query, service: target.name },
      };
    }
  }

  // 8b. "search [query] on/in [service]", "play [query] on/in [service]", "find [query] on/in [service]"
  const searchPattern2 = /^(?:search|look\s+up|find|play|listen\s+to|watch)\s+(?:for\s+)?(.+?)\s+(?:on|in|using)\s+([a-z0-9\s]+)$/i;
  const searchMatch2 = q.match(searchPattern2);
  if (searchMatch2) {
    const query = searchMatch2[1].trim();
    const serviceKey = searchMatch2[2].trim();
    const target = COMMAND_TARGETS[serviceKey];
    if (target && target.searchUrl) {
      return {
        matched: true,
        action: 'search',
        url: target.searchUrl(query),
        targetName: target.name,
        feedbackSpeech: `Searching ${target.name} for ${query}. Opening now.`,
        riskLevel: 'safe',
        parameters: { query, service: target.name },
      };
    }
  }

  // 9. Open and Search / Play: "open youtube and search [query]", "open youtube and play [query]"
  const openSearchPattern = /^(?:open|launch|go\s+to|start)\s+([a-z0-9\s]+?)\s+(?:and\s+)?(?:search|play|find|look\s+for|listen\s+to)(?:\s+for|\s+a|\s+the)?\s+(.+)$/i;
  const openSearchMatch = q.match(openSearchPattern);
  if (openSearchMatch) {
    const serviceKey = openSearchMatch[1].trim();
    const query = openSearchMatch[2].trim();
    const target = COMMAND_TARGETS[serviceKey];
    if (target && target.searchUrl) {
      return {
        matched: true,
        action: 'search',
        url: target.searchUrl(query),
        targetName: target.name,
        feedbackSpeech: `Searching ${target.name} for ${query}. Opening now.`,
        riskLevel: 'safe',
        parameters: { query, service: target.name },
      };
    }
  }

  // 10. Native Android app launch. This runs before URL fallbacks so app commands
  // never silently become browser redirects. Supports English and Hindi phrasing.
  const nativeAppMatch = originalCase.trim().match(/^(?:(?:please\s+)?(?:open|launch|start|run)\s+(?:the\s+)?|(?:ओपन|लॉन्च)\s+|(?:खोलो|खोल\s+दो|चालू\s+करो|ओपन\s+करो|लॉन्च\s+करो)\s*)(.+)$/i) || originalCase.trim().match(/^(.+?)\s+(?:खोलो|खोल\s+दो|चालू\s+करो)$/i);
  if (nativeAppMatch) {
    let appName = nativeAppMatch[1].trim().replace(/[.!?]+$/, '');
    appName = appName.replace(/\s+(?:app|application)$/i, '').trim();
    if (appName && !appName.includes('.') && !/^https?:/i.test(appName)) {
      return {
        matched: true,
        action: 'open_app',
        targetName: appName,
        feedbackSpeech: `Checking whether ${appName} is installed.`,
        riskLevel: 'safe',
        parameters: { appName },
      };
    }
  }

  // 10. Open [app / url]: "open youtube", "open google", "launch maps"
  const openPattern = /^(?:please\s+)?(?:can\s+you\s+)?(?:open|launch|go\s+to|navigate\s+to|visit|start)\s+(?:the\s+)?(?:real\s+)?(.+)$/i;
  const openMatch = q.match(openPattern);
  if (openMatch) {
    let targetPhrase = openMatch[1].trim().replace(/\.$/, '');
    targetPhrase = targetPhrase.replace(/\s+(?:website|site|app|application|page)$/i, '').trim();

    if (COMMAND_TARGETS[targetPhrase]) {
      const target = COMMAND_TARGETS[targetPhrase];
      return {
        matched: true,
        action: 'open_url',
        url: target.url,
        targetName: target.name,
        feedbackSpeech: `Opening ${target.name} for you.`,
        riskLevel: 'safe',
        parameters: { url: target.url },
      };
    }

    if (targetPhrase.includes('.') && !targetPhrase.includes(' ')) {
      const url = targetPhrase.startsWith('http') ? targetPhrase : `https://${targetPhrase}`;
      return {
        matched: true,
        action: 'open_url',
        url,
        targetName: targetPhrase,
        feedbackSpeech: `Opening ${targetPhrase}.`,
        riskLevel: 'moderate',
        parameters: { url },
      };
    }

    for (const [key, target] of Object.entries(COMMAND_TARGETS)) {
      if (targetPhrase === key || targetPhrase.startsWith(key + ' ') || targetPhrase.endsWith(' ' + key)) {
        return {
          matched: true,
          action: 'open_url',
          url: target.url,
          targetName: target.name,
          feedbackSpeech: `Opening ${target.name} for you.`,
          riskLevel: 'safe',
          parameters: { url: target.url },
        };
      }
    }

    if (/^[a-z0-9-]+$/i.test(targetPhrase)) {
      const url = `https://www.${targetPhrase}.com`;
      return {
        matched: true,
        action: 'open_url',
        url,
        targetName: targetPhrase,
        feedbackSpeech: `Opening ${targetPhrase}.`,
        riskLevel: 'moderate',
        parameters: { url },
      };
    }
  }

  return null;
}

/**
 * Safely executes the open url command
 */
export function executeOpenUrl(url: string): { opened: boolean; url: string } {
  if (typeof window === 'undefined') return { opened: false, url };

  try {
    const newWindow = window.open(url, '_blank', 'noopener,noreferrer');
    if (!newWindow || newWindow.closed || typeof newWindow.closed === 'undefined') {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    return { opened: true, url };
  } catch (err) {
    console.error('Failed to open url:', err);
    return { opened: false, url };
  }
}

/**
 * Execute device command (vibrate, battery check, phone dialer)
 */
export async function executeDeviceCommand(cmd: VoiceCommandResult): Promise<{ success: boolean; message: string }> {
  if (typeof window === 'undefined') return { success: false, message: 'Browser environment only' };

  switch (cmd.action) {
    case 'open_app': {
      const appName = typeof cmd.parameters?.appName === 'string' ? cmd.parameters.appName : cmd.targetName;
      try {
        const result = await launchInstalledAndroidApp(appName);
        if (result.status === 'launched') return { success: true, message: `Opened ${result.appName}` };
        if (result.status === 'not_installed') return { success: false, message: 'This app is not installed on your device.' };
        if (result.status === 'ambiguous') return { success: false, message: `Multiple apps match. Please specify: ${(result.matches || []).join(', ')}.` };
        if (result.status === 'no_launch_intent') return { success: false, message: `${result.appName} is installed but cannot be launched.` };
        return { success: false, message: 'App launching is available in the Deku Android app only.' };
      } catch (error) {
        console.error('[AppLauncher] Native launch failed:', error);
        return { success: false, message: 'Unable to launch this app safely.' };
      }
    }
    case 'open_url':
    case 'search':
    case 'phone_call':
    case 'email':
    case 'sms':
      if (cmd.url) {
        executeOpenUrl(cmd.url);
        return { success: true, message: `Opened ${cmd.targetName}` };
      }
      return { success: false, message: 'No target URL provided' };

    case 'vibrate':
      if ('vibrate' in navigator) {
        navigator.vibrate([200, 100, 200]);
        return { success: true, message: 'Phone vibrated successfully' };
      }
      return { success: false, message: 'Vibration not supported on this device' };

    case 'battery':
      if ('getBattery' in navigator) {
        try {
          const battery: any = await (navigator as any).getBattery();
          const pct = Math.round(battery.level * 100);
          const chargingStr = battery.charging ? 'charging' : 'on battery';
          return { success: true, message: `Battery is at ${pct}% (${chargingStr})` };
        } catch {
          return { success: false, message: 'Battery API query failed' };
        }
      }
      return { success: false, message: 'Battery API not supported in this browser' };

    case 'timer':
      if (cmd.parameters?.minutes) {
        const ms = cmd.parameters.minutes * 60 * 1000;
        setTimeout(() => {
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('Deku Timer Completed', {
              body: `Your ${cmd.parameters?.minutes} minute timer is done!`,
            });
          }
          alert(`⏰ Timer Finished: ${cmd.parameters?.minutes} minutes have elapsed.`);
        }, ms);
        return { success: true, message: `Timer set for ${cmd.parameters.minutes} minutes` };
      }
      return { success: false, message: 'Missing timer duration' };

    default:
      return { success: false, message: 'Unknown device command' };
  }
}

/**
 * Records a successfully executed voice command in user settings (capped to the last 5).
 */
export function logSuccessfulVoiceCommand(
  cmd: Pick<VoiceCommandResult, 'action' | 'targetName' | 'url' | 'transcript'>,
  options?: {
    transcript?: string;
    source?: VoiceCommandHistoryEntry['source'];
    executedAt?: string;
  }
): VoiceCommandHistoryEntry[] {
  const transcript = (options?.transcript || cmd.transcript || cmd.targetName || '').trim();
  if (!transcript) return getVoiceCommandHistory();
  return recordVoiceCommandHistory({
    transcript,
    action: cmd.action,
    targetName: cmd.targetName,
    url: cmd.url,
    source: options?.source,
    executedAt: options?.executedAt,
  });
}

/**
 * Executes a matched voice command and logs it into user settings history ONLY on success.
 */
export async function executeAndLogVoiceCommand(
  cmd: VoiceCommandResult,
  options?: {
    transcript?: string;
    source?: VoiceCommandHistoryEntry['source'];
  }
): Promise<{
  success: boolean;
  message: string;
  url?: string;
  history: VoiceCommandHistoryEntry[];
}> {
  if (
    cmd.action === 'workspace_navigate' ||
    cmd.action === 'workspace_task' ||
    cmd.action === 'workspace_ui'
  ) {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      const detail: WorkspaceVoiceCommandEventDetail = {
        command: cmd,
        transcript: (options?.transcript || cmd.transcript || cmd.targetName || '').trim(),
        source: options?.source,
      };
      window.dispatchEvent(new CustomEvent(WORKSPACE_VOICE_COMMAND_EVENT, { detail }));
    }
    const history = logSuccessfulVoiceCommand(cmd, options);
    return {
      success: true,
      message: cmd.feedbackSpeech || cmd.targetName,
      history,
    };
  }

  if (cmd.action === 'open_app') {
    const deviceResult = await executeDeviceCommand(cmd);
    if (deviceResult.success) {
      const history = logSuccessfulVoiceCommand(cmd, options);
      return { ...deviceResult, history };
    }
    return { ...deviceResult, history: getVoiceCommandHistory() };
  }

  if (cmd.action === 'open_url' || cmd.action === 'search') {
    if (!cmd.url) {
      return {
        success: false,
        message: 'No target URL provided',
        history: getVoiceCommandHistory(),
      };
    }
    const openResult = executeOpenUrl(cmd.url);
    if (openResult.opened) {
      const history = logSuccessfulVoiceCommand(cmd, options);
      return {
        success: true,
        message: `Opened ${cmd.targetName}`,
        url: openResult.url,
        history,
      };
    }
    return {
      success: false,
      message: `Failed to open ${cmd.targetName}`,
      url: openResult.url,
      history: getVoiceCommandHistory(),
    };
  }

  const deviceResult = await executeDeviceCommand(cmd);
  if (deviceResult.success) {
    const history = logSuccessfulVoiceCommand(cmd, options);
    return {
      ...deviceResult,
      url: cmd.url,
      history,
    };
  }

  return {
    ...deviceResult,
    url: cmd.url,
    history: getVoiceCommandHistory(),
  };
}
