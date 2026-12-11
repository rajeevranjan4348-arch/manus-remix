import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  MAX_VOICE_COMMAND_HISTORY,
  getSettings,
  saveSettings,
  resetSettings,
  getVoiceCommandHistory,
  recordVoiceCommandHistory,
  clearVoiceCommandHistory,
  normalizeVoiceCommandHistory,
  exportWorkspaceBackup,
  importWorkspaceBackup,
} from '../src/lib/settingsStore';
import {
  matchVoiceCommand,
  executeAndLogVoiceCommand,
  logSuccessfulVoiceCommand,
} from '../src/lib/voiceCommands';

const ROOT = path.resolve(__dirname, '..');

function createMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

describe('Voice-to-Text Command History Logging (Last 5 Successful Commands)', () => {
  const originalLocalStorage = (globalThis as any).localStorage;
  const originalWindow = (globalThis as any).window;
  const originalNavigator = (globalThis as any).navigator;

  beforeEach(() => {
    const mockStorage = createMockStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockStorage,
      configurable: true,
      writable: true,
    });
    const listeners = new Map<string, Set<EventListener>>();
    const mockWindow = {
      open: vi.fn(() => ({ closed: false })),
      dispatchEvent: vi.fn((event: Event) => {
        const set = listeners.get(event.type);
        set?.forEach((fn) => fn(event));
        return true;
      }),
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      }),
    };
    Object.defineProperty(globalThis, 'window', {
      value: mockWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        vibrate: vi.fn(() => true),
        getBattery: vi.fn(async () => ({ level: 0.84, charging: true })),
      },
      configurable: true,
      writable: true,
    });
    resetSettings();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('defaults voiceCommandHistory to an empty array and caps history at 5 entries', () => {
    expect(MAX_VOICE_COMMAND_HISTORY).toBe(5);
    expect(DEFAULT_SETTINGS.voiceCommandHistory).toEqual([]);
    expect(getSettings().voiceCommandHistory).toEqual([]);

    for (let i = 1; i <= 7; i++) {
      recordVoiceCommandHistory({
        transcript: `open site ${i}`,
        action: 'open_url',
        targetName: `Site ${i}`,
        url: `https://site${i}.example.com`,
        source: 'voice_input',
      });
    }

    const history = getVoiceCommandHistory();
    expect(history).toHaveLength(5);
    // Most recent first: 7, 6, 5, 4, 3
    expect(history.map((h) => h.transcript)).toEqual([
      'open site 7',
      'open site 6',
      'open site 5',
      'open site 4',
      'open site 3',
    ]);

    // Persisted inside manus_user_settings in localStorage
    const rawStored = JSON.parse(localStorage.getItem('manus_user_settings') || '{}');
    expect(rawStored.voiceCommandHistory).toHaveLength(5);
    expect(rawStored.voiceCommandHistory[0].transcript).toBe('open site 7');
  });

  it('records successful voice commands via executeAndLogVoiceCommand and skips failed executions', async () => {
    const loggedEvents: any[] = [];
    window.addEventListener('manus_voice_command_logged', (e: any) => {
      loggedEvents.push(e.detail);
    });

    const openCmd = matchVoiceCommand('  Open YouTube  ');
    expect(openCmd?.matched).toBe(true);
    expect(openCmd?.transcript).toBe('Open YouTube');

    const openRes = await executeAndLogVoiceCommand(openCmd!, { source: 'voice_input' });
    expect(openRes.success).toBe(true);
    expect(openRes.history).toHaveLength(1);
    expect(openRes.history[0].transcript).toBe('Open YouTube');
    expect(openRes.history[0].action).toBe('open_url');
    expect(openRes.history[0].targetName).toBe('YouTube');
    expect(openRes.history[0].source).toBe('voice_input');
    expect(loggedEvents).toHaveLength(1);

    const batteryCmd = matchVoiceCommand('check battery');
    const batteryRes = await executeAndLogVoiceCommand(batteryCmd!, { source: 'voice_call' });
    expect(batteryRes.success).toBe(true);
    expect(batteryRes.history).toHaveLength(2);
    expect(batteryRes.history[0].action).toBe('battery');
    expect(batteryRes.history[0].source).toBe('voice_call');

    // Simulate a failed command (no URL on open_url) -> MUST NOT be logged
    const badRes = await executeAndLogVoiceCommand(
      {
        matched: true,
        action: 'open_url',
        targetName: 'Broken Target',
        feedbackSpeech: 'Broken',
        riskLevel: 'safe',
        transcript: 'open broken',
      },
      { source: 'voice_input' }
    );
    expect(badRes.success).toBe(false);
    expect(getVoiceCommandHistory()).toHaveLength(2);

    // Simulate failed device command (missing vibrate API) -> MUST NOT be logged
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
      writable: true,
    });
    const vibrateCmd = matchVoiceCommand('vibrate phone');
    const vibrateRes = await executeAndLogVoiceCommand(vibrateCmd!, { source: 'voice_input' });
    expect(vibrateRes.success).toBe(false);
    expect(getVoiceCommandHistory()).toHaveLength(2);
  });

  it('normalizes malformed entries, preserves history across workspace export/import, and clears cleanly', () => {
    const normalized = normalizeVoiceCommandHistory([
      null,
      { transcript: '', action: 'open_url', targetName: 'Empty' },
      {
        id: 'ok-1',
        transcript: 'search youtube for lofi',
        action: 'search',
        targetName: 'YouTube',
        url: 'https://www.youtube.com/results?search_query=lofi',
        executedAt: '2026-12-04T12:00:00.000Z',
        source: 'voice_input',
      },
      {
        transcript: 'vibrate phone',
        action: 'vibrate',
        targetName: 'Haptic Feedback',
        executedAt: 'not-a-date',
        source: 'unknown_source',
      },
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0].id).toBe('ok-1');
    expect(normalized[1].source).toBeUndefined();
    expect(Number.isNaN(Date.parse(normalized[1].executedAt))).toBe(false);

    logSuccessfulVoiceCommand(
      { action: 'search', targetName: 'GitHub', url: 'https://github.com/search?q=deku' },
      { transcript: 'search github for deku', source: 'voice_input' }
    );

    const backup = exportWorkspaceBackup();
    clearVoiceCommandHistory();
    expect(getVoiceCommandHistory()).toEqual([]);

    expect(importWorkspaceBackup(backup)).toBe(true);
    expect(getVoiceCommandHistory()).toHaveLength(1);
    expect(getVoiceCommandHistory()[0].transcript).toBe('search github for deku');

    saveSettings({ voiceCommandHistory: normalized });
    expect(getVoiceCommandHistory()).toHaveLength(2);
    resetSettings();
    expect(getVoiceCommandHistory()).toEqual([]);
  });

  it('wires voice command history logging across VoiceInputButton, VoiceCallModal, ChatView, and useAgentTask', () => {
    const files = [
      'src/components/voice/VoiceInputButton.tsx',
      'src/components/voice/VoiceCallModal.tsx',
      'src/components/agent/ChatView.tsx',
      'src/hooks/useAgentTask.ts',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src).toContain('executeAndLogVoiceCommand');
    }
  });
});
