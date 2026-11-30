import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOscilloscopeWavePoints,
  computeVocalEnergyLevel,
  DEFAULT_WAVEFORM_HISTORY_LENGTH,
  pushWaveformHistorySample,
  smoothWaveformBars,
} from '../src/lib/voiceWaveformEngine';

describe('voiceWaveformEngine — real-time signal processing', () => {
  it('applies faster attack than release smoothing and clamps output to [0, 1]', () => {
    const rising = smoothWaveformBars([0, 0.2], [1, 0.8], {
      attack: 0.6,
      release: 0.2,
    });
    expect(rising[0]).toBeCloseTo(0.6, 3);
    expect(rising[1]).toBeCloseTo(0.56, 3);

    const falling = smoothWaveformBars([1, 0.8], [0, 0.2], {
      attack: 0.6,
      release: 0.2,
    });
    // Release drops slower than attack rises (1 -> 0.8 instead of 0.4)
    expect(falling[0]).toBeCloseTo(0.8, 3);
    expect(falling[1]).toBeCloseTo(0.68, 3);
    expect(rising[0]).toBeGreaterThan(1 - falling[0]);

    // Clamping & empty array handling
    expect(smoothWaveformBars([], [])).toEqual([]);
    const clamped = smoothWaveformBars([-2, NaN], [5, -1], {
      attack: 1,
      release: 1,
    });
    expect(clamped).toEqual([1, 0]);
  });

  it('maintains a fixed-length rolling waveform history ring buffer', () => {
    const seeded = pushWaveformHistorySample([], 0.72, 12);
    expect(seeded).toHaveLength(12);
    expect(seeded[11]).toBeCloseTo(0.72, 3);
    expect(seeded[0]).toBe(0);

    const rolled = pushWaveformHistorySample(seeded, 0.35, 12);
    expect(rolled).toHaveLength(12);
    expect(rolled[10]).toBeCloseTo(0.72, 3);
    expect(rolled[11]).toBeCloseTo(0.35, 3);

    const defaultLen = pushWaveformHistorySample([0.1, 0.2], 0.9);
    expect(defaultLen).toHaveLength(DEFAULT_WAVEFORM_HISTORY_LENGTH);
    expect(defaultLen[DEFAULT_WAVEFORM_HISTORY_LENGTH - 1]).toBeCloseTo(0.9, 3);
  });

  it('distinguishes silence, subtle live signal, and active speaking energy', () => {
    const silent = computeVocalEnergyLevel([0, 0, 0, 0], 0);
    expect(silent.isSpeaking).toBe(false);
    expect(silent.hasLiveSignal).toBe(false);
    expect(silent.energy).toBe(0);

    const subtle = computeVocalEnergyLevel([0.04, 0.03, 0.02, 0.01], 0.045);
    expect(subtle.hasLiveSignal).toBe(true);
    expect(subtle.isSpeaking).toBe(false);

    const speaking = computeVocalEnergyLevel([0.22, 0.48, 0.65, 0.31], 0.42);
    expect(speaking.hasLiveSignal).toBe(true);
    expect(speaking.isSpeaking).toBe(true);
    expect(speaking.peak).toBeCloseTo(0.65, 3);
    expect(speaking.energy).toBeGreaterThanOrEqual(0.42);
  });

  it('generates Hann-tapered oscilloscope wave points bounded within canvas dimensions', () => {
    const width = 280;
    const height = 28;
    const midY = height / 2;
    const bars = Array.from({ length: 24 }, (_, idx) => (idx % 3 === 0 ? 0.85 : 0.45));

    const activeWave = buildOscilloscopeWavePoints(bars, width, height, 0.75, 0.85);
    expect(activeWave.length).toBe(48);
    expect(activeWave[0].x).toBe(0);
    expect(activeWave[activeWave.length - 1].x).toBe(width);

    // Hann window tapers left and right edges to the center axis
    expect(activeWave[0].y).toBeCloseTo(midY, 2);
    expect(activeWave[activeWave.length - 1].y).toBeCloseTo(midY, 2);

    // Every point stays inside canvas vertical bounds
    for (const pt of activeWave) {
      expect(pt.x).toBeGreaterThanOrEqual(0);
      expect(pt.x).toBeLessThanOrEqual(width);
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(height);
    }

    // Higher speaking energy yields greater mid-canvas vertical displacement
    const quietWave = buildOscilloscopeWavePoints(bars, width, height, 0.75, 0.15);
    const maxActiveDisp = Math.max(...activeWave.map((p) => Math.abs(p.y - midY)));
    const maxQuietDisp = Math.max(...quietWave.map((p) => Math.abs(p.y - midY)));
    expect(maxActiveDisp).toBeGreaterThan(maxQuietDisp);
  });
});

describe('Composer real-time voice waveform wiring & monochrome preservation', () => {
  const root = process.cwd();

  it('wires high-DPI real-time canvas waveform and accessible states inside DynamicVoiceWaveform', () => {
    const source = fs.readFileSync(
      path.join(root, 'src/components/voice/DynamicVoiceWaveform.tsx'),
      'utf8'
    );
    expect(source).toContain('data-testid="manus-waveform-canvas"');
    expect(source).toContain('data-waveform-mode="realtime-canvas"');
    expect(source).toContain('data-speaking={isSpeaking ? \'true\' : \'false\'}');
    expect(source).toContain('data-testid="manus-waveform-state-label"');
    expect(source).toContain('data-testid="manus-waveform-level"');
    expect(source).toContain('prefers-reduced-motion: reduce');
    expect(source).toContain('buildOscilloscopeWavePoints');
    expect(source).toContain('pushWaveformHistorySample');
    expect(source).toContain('manus-input-waveform__bar');
  });

  it('uses high-resolution 256-point FFT and 24-bar voice telemetry in VoiceInputButton and MyAIChat', () => {
    const voiceBtn = fs.readFileSync(
      path.join(root, 'src/components/voice/VoiceInputButton.tsx'),
      'utf8'
    );
    const myAiChat = fs.readFileSync(
      path.join(root, 'src/components/chat/MyAIChat.tsx'),
      'utf8'
    );

    expect(voiceBtn).toContain('analyser.fftSize = 256');
    expect(voiceBtn).toMatch(/computeDynamicWaveformBars\([^)]*,\s*24\)/);
    expect(myAiChat).toContain('analyser.fftSize = 256');
    expect(myAiChat).toMatch(/computeDynamicWaveformBars\([^)]*,\s*24\)/);
  });

  it('mounts DynamicVoiceWaveform inside all composer views and defines monochrome canvas CSS', () => {
    const home = fs.readFileSync(path.join(root, 'src/pages/Home.tsx'), 'utf8');
    const chatView = fs.readFileSync(
      path.join(root, 'src/components/agent/ChatView.tsx'),
      'utf8'
    );
    const myAiChat = fs.readFileSync(
      path.join(root, 'src/components/chat/MyAIChat.tsx'),
      'utf8'
    );
    const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');

    expect(home).toContain('<DynamicVoiceWaveform');
    expect(chatView).toContain('<DynamicVoiceWaveform');
    expect(myAiChat).toContain('<DynamicVoiceWaveform');
    expect(css).toContain('.manus-input-waveform[data-speaking="true"]');
    expect(css).toContain('.manus-input-waveform__canvas');
  });
});
