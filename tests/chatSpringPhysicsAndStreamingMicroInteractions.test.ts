import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHAT_SPRING_PRESETS,
  evaluateSpringAtTime,
  generateCssSpringLinear,
  resolveStreamCadenceState,
  sampleSpringCurve,
} from '../src/lib/springPhysics';
import { MarkdownRenderer } from '../src/components/agent/MarkdownRenderer';

const root = (...parts: string[]) => resolve(__dirname, '..', ...parts);

describe('Chat Message Spring Physics & Streaming Micro-Interactions', () => {
  describe('1. Damped Harmonic Oscillator Spring Solver', () => {
    it('evaluates underdamped, critically damped, and overdamped curves smoothly from 0 to 1', () => {
      // Underdamped messageEnter has subtle physical overshoot (> 1) then settles near 1
      const samples = sampleSpringCurve(
        CHAT_SPRING_PRESETS.messageEnter.config,
        CHAT_SPRING_PRESETS.messageEnter.durationMs,
        24
      );
      expect(samples[0]).toEqual({ t: 0, value: 0 });
      expect(samples[samples.length - 1]).toEqual({ t: 1, value: 1 });
      const peak = Math.max(...samples.map((p) => p.value));
      expect(peak).toBeGreaterThan(1.0);
      expect(peak).toBeLessThan(1.15);

      // Critically damped & overdamped springs converge monotonically without large oscillation
      const criticallyDamped = evaluateSpringAtTime(0.4, { stiffness: 100, damping: 20, mass: 1 });
      expect(criticallyDamped).toBeGreaterThan(0.8);
      expect(criticallyDamped).toBeLessThanOrEqual(1.001);

      const overdamped = evaluateSpringAtTime(0.4, { stiffness: 100, damping: 32, mass: 1 });
      expect(overdamped).toBeGreaterThan(0.5);
      expect(overdamped).toBeLessThanOrEqual(1);
    });

    it('generates valid CSS linear(...) easing strings for compositor-driven spring animations', () => {
      const cssLinear = generateCssSpringLinear(
        CHAT_SPRING_PRESETS.streamBlock.config,
        CHAT_SPRING_PRESETS.streamBlock.durationMs,
        16
      );
      expect(cssLinear).toMatch(/^linear\(0,[\s\d.,-]+,\s*1\)$/);
    });
  });

  describe('2. Streaming Velocity Cadence Classifier', () => {
    it('classifies idle, paused, steady, and burst streaming states accurately', () => {
      expect(
        resolveStreamCadenceState({
          isActivelyStreaming: false,
          remainingChars: 50,
          isInPunctuationPause: false,
        })
      ).toBe('idle');

      expect(
        resolveStreamCadenceState({
          isActivelyStreaming: true,
          remainingChars: 12,
          isInPunctuationPause: true,
        })
      ).toBe('paused');

      expect(
        resolveStreamCadenceState({
          isActivelyStreaming: true,
          remainingChars: 12,
          isInPunctuationPause: false,
        })
      ).toBe('steady');

      expect(
        resolveStreamCadenceState({
          isActivelyStreaming: true,
          remainingChars: 48,
          isInPunctuationPause: false,
        })
      ).toBe('burst');

      // Large burst overrides punctuation pause
      expect(
        resolveStreamCadenceState({
          isActivelyStreaming: true,
          remainingChars: 64,
          isInPunctuationPause: true,
        })
      ).toBe('burst');
    });
  });

  describe('3. Frame-Continuous MarkdownRenderer & Streaming Caret Micro-Interactions', () => {
    it('exposes cadence attributes and smooth caret group during active streaming and settles cleanly when idle', () => {
      const streamingHtml = renderToStaticMarkup(
        React.createElement(MarkdownRenderer, {
          content: 'Refining spring physics for **smooth** streaming responses with real-time token flow.',
          animateTypewriter: true,
          isStreaming: true,
        })
      );
      expect(streamingHtml).toContain('data-stream-cadence="burst"');
      expect(streamingHtml).toContain('manus-stream-caret-group');
      expect(streamingHtml).toContain('data-testid="typewriter-cursor"');

      const settledHtml = renderToStaticMarkup(
        React.createElement(MarkdownRenderer, {
          content: 'Completed response.',
          animateTypewriter: false,
          isStreaming: false,
        })
      );
      expect(settledHtml).toContain('data-stream-cadence="idle"');
      expect(settledHtml).not.toContain('data-testid="typewriter-cursor"');
    });

    it('keeps RAF loop frame-continuous across SSE chunk updates via processedContentRef', () => {
      const src = readFileSync(root('src/components/agent/MarkdownRenderer.tsx'), 'utf-8');
      expect(src).toContain('processedContentRef.current = processedContent');
      expect(src).toContain('if (animationRef.current !== null)');
      expect(src).toContain('resolveStreamCadenceState');
      expect(src).toContain('data-stream-just-settled');
    });
  });

  describe('4. CSS Spring Physics Curves, Streaming Edge Aura & Accessibility Guards', () => {
    it('defines physical CSS linear() spring curves, multi-point damped keyframes, and reduced-motion/ultra-lite guards', () => {
      const indexCss = readFileSync(root('src/index.css'), 'utf-8');
      const motionCss = readFileSync(root('src/manus-motion.css'), 'utf-8');
      const chatViewSrc = readFileSync(root('src/components/agent/ChatView.tsx'), 'utf-8');

      expect(indexCss).toContain('@supports (animation-timing-function: linear(0, 1))');
      expect(indexCss).toContain('--manus-spring-stream:');
      expect(indexCss).toContain('--manus-spring-settle:');
      expect(indexCss).toContain('--manus-spring-micro:');
      expect(indexCss).toContain('.ultra-smooth-caret[data-stream-cadence="burst"]');
      expect(indexCss).toContain('.ultra-smooth-caret[data-stream-cadence="paused"]');
      expect(indexCss).toContain('.manus-markdown-stream-complete');

      expect(motionCss).toContain('chat-ai-stream-list-item-enter');
      expect(motionCss).toContain('chat-stream-rail-breathe');
      expect(motionCss).toContain('chat-stream-settle-reveal');
      expect(motionCss).toContain('data-streaming-state="streaming"');
      expect(motionCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.chat-stream-settle-reveal/);
      expect(motionCss).toContain('[data-perf-mode="ultra-lite"] .chat-stream-settle-reveal');

      expect(chatViewSrc).toContain('data-streaming-state=');
      expect(chatViewSrc).toContain('chat-stream-settle-reveal');
    });
  });
});
