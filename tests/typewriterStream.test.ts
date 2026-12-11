import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  advanceTypewriterIndex,
  computeTypewriterFrameStep,
  getInitialTypewriterLength,
  getPunctuationPauseMs,
  shouldCompleteTypewriter,
} from '@/lib/typewriterStream';
import {
  MarkdownRenderer,
  computeTypingSequenceState,
} from '@/components/agent/MarkdownRenderer';

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Adaptive Typewriter Stream Animation', () => {
  describe('getInitialTypewriterLength', () => {
    it('starts from the first grapheme when typewriter is enabled instead of jumping past short words', () => {
      expect(getInitialTypewriterLength('Hello!', true)).toBe(1);
      expect(getInitialTypewriterLength('🚀 Launching', true)).toBe(2); // full surrogate pair
      expect(getInitialTypewriterLength('', true)).toBe(0);
    });

    it('reveals full length immediately when typewriter animation is disabled', () => {
      const text = 'Complete assistant answer.';
      expect(getInitialTypewriterLength(text, false)).toBe(text.length);
    });
  });

  describe('computeTypewriterFrameStep & punctuation cadence', () => {
    it('normalizes typing cadence across 60Hz and 120Hz frame intervals', () => {
      // Simulate 200ms at 60Hz (~12 frames of 16.67ms) vs 120Hz (~24 frames of 8.33ms)
      const simulate = (frameMs: number, frames: number) => {
        let total = 0;
        let carry = 0;
        let remaining = 200;
        for (let i = 0; i < frames; i++) {
          const step = computeTypewriterFrameStep({
            remaining,
            elapsedMs: frameMs,
            isStreaming: true,
            carry,
          });
          total += step.charsToAdvance;
          remaining -= step.charsToAdvance;
          carry = step.nextCarry;
        }
        return total;
      };

      const revealed60Hz = simulate(16.67, 12);
      const revealed120Hz = simulate(8.335, 24);
      expect(revealed60Hz).toBeGreaterThan(0);
      expect(Math.abs(revealed60Hz - revealed120Hz)).toBeLessThanOrEqual(4);
    });

    it('adds subtle micro-pauses on sentence/clause breaks when caught up, but ignores decimals and URLs', () => {
      expect(getPunctuationPauseMs('.', ' ', 10)).toBeGreaterThan(40);
      expect(getPunctuationPauseMs('!', '\n', 8)).toBeGreaterThan(40);
      expect(getPunctuationPauseMs(',', ' ', 8)).toBeGreaterThan(20);
      expect(getPunctuationPauseMs('\n', 'A', 8)).toBeGreaterThan(30);

      // Should NOT pause mid-number (3.14) or mid-URL (example.com)
      expect(getPunctuationPauseMs('.', '1', 10)).toBe(0);
      expect(getPunctuationPauseMs('.', 'c', 10)).toBe(0);

      // Should disable pauses when a large streaming backlog exists
      expect(getPunctuationPauseMs('.', ' ', 80)).toBe(0);
    });

    it('accelerates smoothly when a large SSE chunk backlog builds up', () => {
      const slowStep = computeTypewriterFrameStep({
        remaining: 10,
        elapsedMs: 16,
        isStreaming: true,
      });
      const fastStep = computeTypewriterFrameStep({
        remaining: 400,
        elapsedMs: 16,
        isStreaming: true,
      });
      expect(fastStep.charsToAdvance).toBeGreaterThan(slowStep.charsToAdvance);
      expect(fastStep.charsToAdvance).toBeLessThanOrEqual(32);
    });

    it('honors active micro-pause and cancels it immediately if a large chunk arrives', () => {
      const paused = computeTypewriterFrameStep({
        remaining: 12,
        elapsedMs: 16,
        isStreaming: true,
        pauseRemainingMs: 60,
      });
      expect(paused.charsToAdvance).toBe(0);
      expect(paused.nextPauseRemainingMs).toBe(44);

      const burstCancelled = computeTypewriterFrameStep({
        remaining: 120,
        elapsedMs: 16,
        isStreaming: true,
        pauseRemainingMs: 60,
      });
      expect(burstCancelled.charsToAdvance).toBeGreaterThan(0);
    });
  });

  describe('advanceTypewriterIndex Unicode & Markdown boundary safety', () => {
    it('never splits UTF-16 surrogate pairs or ZWJ emoji clusters', () => {
      const text = 'Hi 🚀👨‍👩‍👧‍👦 ok';
      // Index 3 is high surrogate of 🚀; advancing by 1 must include the full surrogate pair
      const afterRocket = advanceTypewriterIndex(text, 3, 1);
      expect(text.slice(0, afterRocket)).toBe('Hi 🚀');

      // Advancing by 1 from the start of 👨‍👩‍👧‍👦 must include the entire ZWJ family cluster atomically
      const afterFamily = advanceTypewriterIndex(text, afterRocket, 1);
      expect(text.slice(0, afterFamily)).toBe('Hi 🚀👨‍👩‍👧‍👦');
    });

    it('snaps past inline data:image base64 markdown spans in one atomic step', () => {
      const imgMd = '![chart](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA)';
      const text = `Intro ${imgMd} Outro`;
      const next = advanceTypewriterIndex(text, 6, 5);
      expect(text.slice(0, next)).toBe(`Intro ${imgMd}`);
    });

    it('does not stop mid-HTML entity or mid-paired Markdown delimiter', () => {
      const entityText = 'Fish &amp; Chips';
      const nextEntity = advanceTypewriterIndex(entityText, 5, 3); // would land inside &amp;
      expect(entityText.slice(0, nextEntity)).toBe('Fish &amp;');

      const boldText = 'Hello **world**';
      const nextBold = advanceTypewriterIndex(boldText, 6, 1); // lands on first * of **
      expect(boldText.slice(0, nextBold)).toBe('Hello **');
    });
  });

  describe('Stream-aware completion lifecycle (SSE multi-chunk)', () => {
    it('never completes while isStreaming is true even when caught up to current chunk', () => {
      expect(
        shouldCompleteTypewriter({
          animateTypewriter: true,
          isStreaming: true,
          displayedLength: 24,
          totalLength: 24,
        })
      ).toBe(false);

      const state = computeTypingSequenceState({
        totalLength: 24,
        displayedLength: 24,
        animateTypewriter: true,
        isStreaming: true,
        inLeadIn: false,
      });
      expect(state.phase).toBe('typing');
      expect(state.isComplete).toBe(false);
    });

    it('completes once isStreaming becomes false and all buffered characters are revealed', () => {
      expect(
        shouldCompleteTypewriter({
          animateTypewriter: true,
          isStreaming: false,
          displayedLength: 10,
          totalLength: 24,
        })
      ).toBe(false);

      expect(
        shouldCompleteTypewriter({
          animateTypewriter: true,
          isStreaming: false,
          displayedLength: 24,
          totalLength: 24,
        })
      ).toBe(true);

      const settled = computeTypingSequenceState({
        totalLength: 24,
        displayedLength: 24,
        animateTypewriter: true,
        isStreaming: false,
        inLeadIn: false,
      });
      expect(settled.phase).toBe('settled');
      expect(settled.isComplete).toBe(true);
    });

    it('immediately settles under prefers-reduced-motion when not streaming', () => {
      const state = computeTypingSequenceState({
        totalLength: 120,
        displayedLength: 10,
        animateTypewriter: true,
        isStreaming: false,
        prefersReducedMotion: true,
      });
      expect(state.phase).toBe('settled');
      expect(state.visibleLength).toBe(120);
      expect(state.isComplete).toBe(true);
    });
  });

  describe('Component & CSS wiring', () => {
    it('renders typewriter cursor and active streaming markers during assistant streaming', () => {
      const html = renderToStaticMarkup(
        React.createElement(MarkdownRenderer, {
          content: 'Streaming **answer** cleanly.',
          animateTypewriter: true,
          isStreaming: true,
        })
      );
      expect(html).toContain('data-typewriter-active="true"');
      expect(html).toContain('data-testid="typewriter-cursor"');
      expect(html).toContain('ultra-smooth-caret');
      expect(html).toContain('manus-markdown-typing');
    });

    it('wires stream-aware typewriter across ChatView, WritingBlock, MarkdownRenderer, and index.css', () => {
      const chatView = readRepoFile('src/components/agent/ChatView.tsx');
      const writingBlock = readRepoFile('src/components/agent/WritingBlock.tsx');
      const markdownRenderer = readRepoFile('src/components/agent/MarkdownRenderer.tsx');
      const indexCss = readRepoFile('src/index.css');

      expect(chatView).toContain('shouldAnimate = (!isCompleted && isLatestAssistant) || isStreamingAssistant');
      expect(chatView).toContain('isStreaming={isStreamingAssistant}');
      expect(writingBlock).toContain('isStreaming?: boolean;');
      expect(writingBlock).toContain('isStreaming={isStreaming}');
      expect(markdownRenderer).toContain('shouldCompleteTypewriter');
      expect(markdownRenderer).toContain('computeTypewriterFrameStep');
      expect(markdownRenderer).toContain('advanceTypewriterIndex');
      expect(indexCss).toContain('.ultra-smooth-caret');
      expect(indexCss).toContain('@media (prefers-reduced-motion: reduce)');
    });
  });
});
