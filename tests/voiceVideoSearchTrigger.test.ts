import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildVoiceVideoQueryContext,
  computeDynamicWaveformBars,
  consumePendingVoiceVideoContext,
  DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT,
  isVoiceVideoSearchTriggerActive,
  MAX_VIDEO_SEARCH_SILENCE_TIMEOUT,
  MIN_VIDEO_SEARCH_SILENCE_TIMEOUT,
  normalizeVideoSearchSilenceTimeout,
  parseVoiceVideoSearchTrigger,
  sanitizeVideoSearchQueryContext,
  setPendingVoiceVideoContext,
  toVideoSearchQueryContextPayload,
} from '../src/lib/voiceVideoSearch';
import { getSettings, saveSettings } from '../src/lib/settingsStore';
import {
  detectVideoRequest,
  expandVideoSearchQuery,
  routeQueryIntent,
} from '../server/rtie/intelligenceRouter';
import { detectVoiceSearchIntent } from '../src/lib/voiceCallEngine';

describe('Voice-Activated Video Search Trigger & Query Context for expandVideoSearchQuery', () => {
  it('parses wake-word and direct voice video search triggers cleanly', () => {
    const res1 = parseVoiceVideoSearchTrigger('Hey Deku, video search MrBeast');
    expect(res1.triggered).toBe(true);
    expect(res1.triggerPhrase).toBe('video search');
    expect(res1.rawTopic).toBe('MrBeast');
    expect(res1.queryContext).toBe('MrBeast video');

    const res2 = parseVoiceVideoSearchTrigger('OK Deku, YouTube search GTA 6 trailer');
    expect(res2.triggered).toBe(true);
    expect(res2.triggerPhrase).toBe('youtube search');
    expect(res2.rawTopic).toBe('GTA 6 trailer');
    expect(res2.queryContext).toBe('GTA 6 trailer');
  });

  it('parses natural spoken video search verbs and preserves recency cues', () => {
    const res1 = parseVoiceVideoSearchTrigger('Please find latest videos by MKBHD');
    expect(res1.triggered).toBe(true);
    expect(res1.rawTopic).toBe('MKBHD');
    expect(res1.isCurrentRequest).toBe(true);
    expect(res1.queryContext).toBe('latest MKBHD video');

    const res2 = parseVoiceVideoSearchTrigger('Search videos for SpaceX Starship launch');
    expect(res2.triggered).toBe(true);
    expect(res2.rawTopic).toBe('SpaceX Starship launch');
    expect(res2.queryContext).toBe('SpaceX Starship launch video');

    const res3 = parseVoiceVideoSearchTrigger('Search YouTube for Python crash course');
    expect(res3.triggered).toBe(true);
    expect(res3.rawTopic).toBe('Python crash course');
    expect(res3.queryContext).toBe('Python crash course video');

    const res4 = parseVoiceVideoSearchTrigger('Play lofi hip hop on YouTube');
    expect(res4.triggered).toBe(true);
    expect(res4.rawTopic).toBe('lofi hip hop');
    expect(res4.queryContext).toBe('lofi hip hop video');

    const res5 = parseVoiceVideoSearchTrigger('Open YouTube and search React 19 tutorial');
    expect(res5.triggered).toBe(true);
    expect(res5.rawTopic).toBe('React 19 tutorial');
    expect(res5.queryContext).toBe('React 19 tutorial video');

    const res6 = parseVoiceVideoSearchTrigger('Watch the latest Techno Gamerz video');
    expect(res6.triggered).toBe(true);
    expect(res6.isCurrentRequest).toBe(true);
    expect(res6.queryContext).toBe('latest Techno Gamerz video');
  });

  it('does not false-trigger on bare app navigation, empty topics, or non-video speech', () => {
    expect(parseVoiceVideoSearchTrigger('Open YouTube').triggered).toBe(false);
    expect(parseVoiceVideoSearchTrigger('Launch YouTube app').triggered).toBe(false);
    expect(parseVoiceVideoSearchTrigger('Video search').triggered).toBe(false);
    expect(parseVoiceVideoSearchTrigger('What is the capital of France?').triggered).toBe(false);
    expect(parseVoiceVideoSearchTrigger('Write a TypeScript function').triggered).toBe(false);
    expect(buildVoiceVideoQueryContext('', false)).toBe('');
  });

  it('sets the exact query context for expandVideoSearchQuery and RTIE routeQueryIntent', () => {
    const trigger = parseVoiceVideoSearchTrigger('Hey Deku, find latest videos by MKBHD');
    const payload = sanitizeVideoSearchQueryContext(toVideoSearchQueryContextPayload(trigger));

    expect(payload).toMatchObject({
      source: 'voice',
      rawTopic: 'MKBHD',
      preferLatest: true,
    });

    const expanded = expandVideoSearchQuery(trigger.queryContext, payload);
    expect(expanded).toBe('MKBHD latest video youtube');

    const detected = detectVideoRequest(trigger.queryContext, payload);
    expect(detected).toEqual({ topic: 'MKBHD latest video youtube' });

    const route = routeQueryIntent(trigger.queryContext, { videoSearchContext: payload });
    expect(route.category).toBe('current_information');
    expect(route.requiresLiveResearch).toBe(true);
    expect(route.extractedEntities.videoRequest).toEqual({
      topic: 'MKBHD latest video youtube',
    });
    expect(route.extractedEntities.videoSearchContext).toMatchObject({
      source: 'voice',
      rawTopic: 'MKBHD',
      preferLatest: true,
    });
  });

  it('expands raw spoken voice transcripts directly in expandVideoSearchQuery without wake words or wrapper verbs', () => {
    expect(expandVideoSearchQuery('Hey Deku, video search SpaceX Starship')).toBe(
      'SpaceX Starship video youtube'
    );
    expect(expandVideoSearchQuery('Search YouTube for Python crash course')).toBe(
      'Python crash course video youtube'
    );
  });

  it('routes explicit voice video searches on educational/historical topics instead of short-circuiting to general_knowledge', () => {
    const trigger = parseVoiceVideoSearchTrigger('Video search photosynthesis');
    const payload = toVideoSearchQueryContextPayload(trigger);

    const route = routeQueryIntent(trigger.queryContext, { videoSearchContext: payload });
    expect(route.category).toBe('current_information');
    expect(route.requiresLiveResearch).toBe(true);
    expect(route.extractedEntities.videoRequest).toEqual({
      topic: 'photosynthesis video youtube',
    });

    // Also works when spoken command text is sent directly without sideband metadata
    const directRoute = routeQueryIntent('Search videos about French Revolution');
    expect(directRoute.category).toBe('current_information');
    expect(directRoute.requiresLiveResearch).toBe(true);
    expect(directRoute.extractedEntities.videoRequest).toEqual({
      topic: 'French Revolution video youtube',
    });
  });

  it('handles transient client-side pending voice video context handoff cleanly', () => {
    const trigger = parseVoiceVideoSearchTrigger('Video search Elden Ring boss guide');
    setPendingVoiceVideoContext(trigger);

    // Unrelated prompt does not consume the pending voice video context
    expect(consumePendingVoiceVideoContext('What is 2 + 2?')).toBeUndefined();

    // Matching prompt consumes it once
    const consumed = consumePendingVoiceVideoContext(trigger.queryContext);
    expect(consumed).toMatchObject({
      source: 'voice',
      rawTopic: 'Elden Ring boss guide',
      preferLatest: false,
    });

    // Second consume returns undefined
    expect(consumePendingVoiceVideoContext(trigger.queryContext)).toBeUndefined();
  });

  it('recognizes video queries in detectVoiceSearchIntent and verifies full client + Netlify wiring', () => {
    expect(detectVoiceSearchIntent('Video search MrBeast')).toBe(true);
    expect(detectVoiceSearchIntent('Show me YouTube videos about Rust')).toBe(true);

    const voiceBtn = readFileSync(
      resolve(__dirname, '../src/components/voice/VoiceInputButton.tsx'),
      'utf-8'
    );
    const voiceCall = readFileSync(
      resolve(__dirname, '../src/components/voice/VoiceCallModal.tsx'),
      'utf-8'
    );
    const blinkClient = readFileSync(resolve(__dirname, '../src/lib/blink.ts'), 'utf-8');
    const netlifyAgent = readFileSync(
      resolve(__dirname, '../netlify/functions/agent.ts'),
      'utf-8'
    );

    expect(voiceBtn).toContain('parseVoiceVideoSearchTrigger');
    expect(voiceBtn).toContain('setPendingVoiceVideoContext');
    expect(voiceCall).toContain('parseVoiceVideoSearchTrigger');
    expect(voiceCall).toContain('videoSearchContext');
    expect(blinkClient).toContain('consumePendingVoiceVideoContext');
    expect(netlifyAgent).toContain('sanitizeVideoSearchQueryContext');
    expect(netlifyAgent).toContain('videoSearchContext');
  });

  it('activates live video search trigger visual state on interim and final spoken triggers and defines manus-input-container pulse CSS', () => {
    // Interim trigger prefixes activate feedback immediately while user is still speaking
    expect(isVoiceVideoSearchTriggerActive('Video search')).toBe(true);
    expect(isVoiceVideoSearchTriggerActive('Hey Deku, search YouTube')).toBe(true);
    expect(isVoiceVideoSearchTriggerActive('Find latest videos')).toBe(true);
    expect(isVoiceVideoSearchTriggerActive('Latest MrBeast video')).toBe(true);

    // Non-video speech stays inactive
    expect(isVoiceVideoSearchTriggerActive('Open YouTube')).toBe(false);
    expect(isVoiceVideoSearchTriggerActive('What is the weather today')).toBe(false);
    expect(isVoiceVideoSearchTriggerActive('')).toBe(false);

    const indexCss = readFileSync(resolve(__dirname, '../src/index.css'), 'utf-8');
    const homeSource = readFileSync(resolve(__dirname, '../src/pages/Home.tsx'), 'utf-8');
    const chatViewSource = readFileSync(
      resolve(__dirname, '../src/components/agent/ChatView.tsx'),
      'utf-8'
    );
    const myAiChatSource = readFileSync(
      resolve(__dirname, '../src/components/chat/MyAIChat.tsx'),
      'utf-8'
    );

    expect(indexCss).toContain(
      '.manus-input-container[data-listening="true"][data-video-search-trigger="true"]'
    );
    expect(indexCss).toContain('@keyframes manus-video-search-listening-pulse');
    expect(indexCss).toContain('@keyframes manus-video-search-listening-pulse-dark');
    expect(indexCss).toContain('@keyframes manus-video-search-mic-pulse');
    expect(homeSource).toContain('data-video-search-trigger=');
    expect(chatViewSource).toContain('data-video-search-trigger=');
    expect(myAiChatSource).toContain('data-video-search-trigger=');
  });

  it('normalizes and persists the configurable Silence Timeout voice setting cleanly', () => {
    expect(normalizeVideoSearchSilenceTimeout(undefined)).toBe(DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT);
    expect(normalizeVideoSearchSilenceTimeout(Number.NaN)).toBe(DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT);
    expect(normalizeVideoSearchSilenceTimeout(0)).toBe(MIN_VIDEO_SEARCH_SILENCE_TIMEOUT);
    expect(normalizeVideoSearchSilenceTimeout(1)).toBe(MIN_VIDEO_SEARCH_SILENCE_TIMEOUT);
    expect(normalizeVideoSearchSilenceTimeout(99)).toBe(MAX_VIDEO_SEARCH_SILENCE_TIMEOUT);
    expect(normalizeVideoSearchSilenceTimeout(8.4)).toBe(8);

    const store = new Map<string, string>();
    const originalStorage = (globalThis as Record<string, unknown>).localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    };

    try {
      const initial = getSettings();
      expect(initial.videoSearchSilenceTimeout).toBe(DEFAULT_VIDEO_SEARCH_SILENCE_TIMEOUT);

      const updated = saveSettings({ videoSearchSilenceTimeout: 10 });
      expect(updated.videoSearchSilenceTimeout).toBe(10);
      expect(getSettings().videoSearchSilenceTimeout).toBe(10);

      const clamped = saveSettings({ videoSearchSilenceTimeout: 42 });
      expect(clamped.videoSearchSilenceTimeout).toBe(MAX_VIDEO_SEARCH_SILENCE_TIMEOUT);
      expect(getSettings().videoSearchSilenceTimeout).toBe(MAX_VIDEO_SEARCH_SILENCE_TIMEOUT);
    } finally {
      if (originalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalStorage;
      }
    }

    const androidVoiceSettings = readFileSync(
      resolve(__dirname, '../src/components/settings/AndroidVoiceSettings.tsx'),
      'utf-8'
    );
    const settingsModal = readFileSync(
      resolve(__dirname, '../src/components/settings/SettingsModal.tsx'),
      'utf-8'
    );

    expect(androidVoiceSettings).toContain('Silence Timeout');
    expect(androidVoiceSettings).toContain('videoSearchSilenceTimeout');
    expect(settingsModal).toContain('Silence Timeout');
    expect(settingsModal).toContain('videoSearchSilenceTimeout');
  });

  it('computes normalized Web Audio API dynamic waveform bars and wires DynamicVoiceWaveform into manus-input-container', () => {
    // Silent/empty input produces zeroed bar array of requested length
    expect(computeDynamicWaveformBars(new Uint8Array(0), undefined, 16)).toEqual(
      new Array(16).fill(0)
    );
    const silentFreq = new Uint8Array(64).fill(0);
    const silentTime = new Uint8Array(128).fill(128);
    const silentBars = computeDynamicWaveformBars(silentFreq, silentTime, 16);
    expect(silentBars).toHaveLength(16);
    expect(silentBars.every((bar) => bar === 0)).toBe(true);

    // Active speech spectrum + time-domain oscillation yields bounded [0..1] reactive bars
    const activeFreq = new Uint8Array(64);
    const activeTime = new Uint8Array(128);
    for (let i = 0; i < activeFreq.length; i++) {
      activeFreq[i] = Math.min(255, 60 + ((i * 17) % 140));
    }
    for (let i = 0; i < activeTime.length; i++) {
      activeTime[i] = Math.round(128 + Math.sin(i * 0.45) * 90);
    }
    const activeBars = computeDynamicWaveformBars(activeFreq, activeTime, 16);
    expect(activeBars).toHaveLength(16);
    expect(activeBars.every((bar) => bar >= 0 && bar <= 1)).toBe(true);
    expect(activeBars.some((bar) => bar > 0.25)).toBe(true);

    // Verify Web Audio API + DynamicVoiceWaveform integration across composers & CSS
    const voiceBtn = readFileSync(
      resolve(__dirname, '../src/components/voice/VoiceInputButton.tsx'),
      'utf-8'
    );
    const myAiChat = readFileSync(
      resolve(__dirname, '../src/components/chat/MyAIChat.tsx'),
      'utf-8'
    );
    const homeSource = readFileSync(resolve(__dirname, '../src/pages/Home.tsx'), 'utf-8');
    const chatViewSource = readFileSync(
      resolve(__dirname, '../src/components/agent/ChatView.tsx'),
      'utf-8'
    );
    const waveformSource = readFileSync(
      resolve(__dirname, '../src/components/voice/DynamicVoiceWaveform.tsx'),
      'utf-8'
    );
    const indexCss = readFileSync(resolve(__dirname, '../src/index.css'), 'utf-8');

    expect(voiceBtn).toContain('getByteTimeDomainData');
    expect(voiceBtn).toContain('computeDynamicWaveformBars');
    expect(voiceBtn).toContain('scheduleVideoSearchSilenceTimeout');
    expect(myAiChat).toContain('getByteTimeDomainData');
    expect(myAiChat).toContain('computeDynamicWaveformBars');
    expect(myAiChat).toContain('scheduleVideoSearchSilenceTimeout');
    expect(myAiChat).toContain('<DynamicVoiceWaveform');
    expect(homeSource).toContain('<DynamicVoiceWaveform');
    expect(chatViewSource).toContain('<DynamicVoiceWaveform');
    expect(waveformSource).toContain('manus-input-waveform');
    expect(indexCss).toContain('.manus-input-waveform');
    expect(indexCss).toContain('.manus-input-waveform__bar');
  });
});
