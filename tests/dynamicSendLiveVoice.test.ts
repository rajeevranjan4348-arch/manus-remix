import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveComposerActionMode,
  claimLiveVoiceSession,
  releaseLiveVoiceSession,
  isLiveVoiceSessionActive,
} from '../src/components/chat/DynamicComposerActionButton';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Dynamic Send Button & Live Voice State Logic', () => {
  afterEach(() => {
    releaseLiveVoiceSession();
  });

  it('shows Live Voice when input is completely empty or whitespace-only', () => {
    expect(resolveComposerActionMode({ text: '' })).toBe('live_voice');
    expect(resolveComposerActionMode({ text: '   ' })).toBe('live_voice');
    expect(resolveComposerActionMode({ text: '\n\t  ' })).toBe('live_voice');
  });

  it('switches immediately to Send when any non-whitespace character is entered', () => {
    expect(resolveComposerActionMode({ text: 'a' })).toBe('send');
    expect(resolveComposerActionMode({ text: '  hello Deku AI  ' })).toBe('send');
    expect(resolveComposerActionMode({ text: '1' })).toBe('send');
  });

  it('shows Send when attachments or active connector tags are present even without typed text', () => {
    expect(resolveComposerActionMode({ text: '', hasAttachments: true })).toBe('send');
    expect(resolveComposerActionMode({ text: '   ', hasAttachments: true })).toBe('send');
  });

  it('prioritizes Stop while assistant is actively streaming a response', () => {
    expect(resolveComposerActionMode({ text: '', isStreaming: true })).toBe('stop');
    expect(resolveComposerActionMode({ text: 'follow up', isStreaming: true })).toBe('stop');
    expect(
      resolveComposerActionMode({ text: '', hasAttachments: true, isStreaming: true })
    ).toBe('stop');
  });

  it('restores Live Voice immediately after input clears back to empty', () => {
    expect(resolveComposerActionMode({ text: 'Draft prompt' })).toBe('send');
    expect(resolveComposerActionMode({ text: '' })).toBe('live_voice');
  });

  it('enforces single-session Live Voice guard and stops active dictation cleanly', () => {
    const dispatchSpy = vi.fn();
    const originalWindow = (globalThis as any).window;
    const originalCustomEvent = (globalThis as any).CustomEvent;

    (globalThis as any).window = { dispatchEvent: dispatchSpy };
    (globalThis as any).CustomEvent = class MockCustomEvent {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    };

    try {
      expect(isLiveVoiceSessionActive()).toBe(false);
      expect(claimLiveVoiceSession()).toBe(true);
      expect(isLiveVoiceSessionActive()).toBe(true);
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      expect(dispatchSpy.mock.calls[0][0].type).toBe('manus_stop_voice_input');

      // Second attempt while active must be rejected to prevent duplicate voice sessions
      expect(claimLiveVoiceSession()).toBe(false);
      expect(dispatchSpy).toHaveBeenCalledTimes(1);

      // Releasing allows starting a new session
      releaseLiveVoiceSession();
      expect(isLiveVoiceSessionActive()).toBe(false);
      expect(claimLiveVoiceSession()).toBe(true);
    } finally {
      (globalThis as any).window = originalWindow;
      (globalThis as any).CustomEvent = originalCustomEvent;
    }
  });
});

describe('ChatGPT-Style Dynamic Send / Live Voice UI & Composer Integration', () => {
  it('renders the circular white Live Voice button with 4-bar black audio waveform icon and smooth 200ms transitions', () => {
    const comp = read('src/components/chat/DynamicComposerActionButton.tsx');

    // Circular white button with black waveform icon in empty state
    expect(comp).toContain('bg-[#FFFFFF] text-[#000000]');
    expect(comp).toContain('LiveVoiceWaveformIcon');
    expect(comp).toContain('duration-200 ease-out');
    expect(comp).toContain('Start Live Voice conversation');
    expect(comp).toContain('Send message');
    expect(comp).toContain('Stop response');

    // Exact 4 vertical rounded waveform bars
    const lineMatches = comp.match(/<line\b/g) || [];
    expect(lineMatches.length).toBe(4);
    expect(comp).toContain('strokeLinecap="round"');

    // Upward arrow send icon
    expect(comp).toContain('<ArrowUp');

    // Empty input launches Live Voice rather than sending an empty message
    expect(comp).toContain('onStartLiveVoice()');
  });

  it('wires DynamicComposerActionButton and real VoiceCallModal across Home, ChatView, MyAIChat, and AttachmentMenu', () => {
    const home = read('src/pages/Home.tsx');
    const chatView = read('src/components/agent/ChatView.tsx');
    const myAi = read('src/components/chat/MyAIChat.tsx');
    const menu = read('src/components/chat/AttachmentMenu.tsx');

    for (const source of [home, chatView, myAi]) {
      expect(source).toContain('DynamicComposerActionButton');
      expect(source).toContain('VoiceCallModal');
      expect(source).toContain('claimLiveVoiceSession');
      expect(source).toContain('releaseLiveVoiceSession');
    }

    // Deduplicated single-session launch shared with AttachmentMenu
    expect(menu).toContain('onOpenVoiceCall?: () => void');
    expect(home).toContain('onOpenVoiceCall={handleOpenLiveVoice}');
    expect(chatView).toContain('onOpenVoiceCall={handleOpenLiveVoice}');

    // Preserves microphone button immediately to the left of the action button
    expect(home).toContain('<VoiceInputButton');
    expect(chatView).toContain('<VoiceInputButton');
    expect(myAi).toContain('data-testid="voice-input-button"');
  });
});
