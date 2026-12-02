import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AI_RESPONSE_PART_MAX_STAGGER_STEPS,
  AI_RESPONSE_PART_STAGGER_STEP_MS,
  getAiResponsePartStaggerDelayMs,
  getAiResponsePartStaggerProps,
} from '../src/components/agent/ChatView';

describe('Multi-part AI response staggered entry animation in ChatView', () => {
  it('computes bounded progressive stagger delays for multi-part AI response sections', () => {
    expect(getAiResponsePartStaggerDelayMs(0)).toBe(0);
    expect(getAiResponsePartStaggerDelayMs(-2)).toBe(0);
    expect(getAiResponsePartStaggerDelayMs(Number.NaN)).toBe(0);
    expect(getAiResponsePartStaggerDelayMs(1)).toBe(AI_RESPONSE_PART_STAGGER_STEP_MS);
    expect(getAiResponsePartStaggerDelayMs(3)).toBe(3 * AI_RESPONSE_PART_STAGGER_STEP_MS);
    expect(getAiResponsePartStaggerDelayMs(20)).toBe(
      AI_RESPONSE_PART_MAX_STAGGER_STEPS * AI_RESPONSE_PART_STAGGER_STEP_MS
    );
  });

  it('applies stagger class and CSS custom properties only when enabled and stays settled otherwise', () => {
    const active = getAiResponsePartStaggerProps(2, { enabled: true, partType: 'markdown-body' });
    expect(active.className).toBe('chat-ai-part-stagger-enter');
    expect(active['data-ai-response-part']).toBe('markdown-body');
    expect(active['data-ai-part-index']).toBe(2);
    expect(active['data-ai-part-stagger-ms']).toBe(2 * AI_RESPONSE_PART_STAGGER_STEP_MS);
    expect(active.style).toEqual({
      '--ai-part-stagger-delay': `${2 * AI_RESPONSE_PART_STAGGER_STEP_MS}ms`,
      '--ai-part-index': 2,
    });

    const settled = getAiResponsePartStaggerProps(2, { enabled: false, partType: 'sources' });
    expect(settled.className).toBeUndefined();
    expect(settled.style).toBeUndefined();
    expect(settled['data-ai-response-part']).toBe('sources');
    expect(settled['data-ai-part-index']).toBe(2);
    expect(settled['data-ai-part-stagger-ms']).toBe(0);
  });

  it('wires staggered entry classes across multi-part assistant sections in ChatView.tsx', () => {
    const chatViewSrc = readFileSync(resolve(__dirname, '../src/components/agent/ChatView.tsx'), 'utf-8');
    expect(chatViewSrc).toContain("partStagger('header'");
    expect(chatViewSrc).toContain("partStagger('markdown-body', 'chat-ai-stream-stagger')");
    expect(chatViewSrc).toContain("partStagger('writing-block')");
    expect(chatViewSrc).toContain("partStagger('sources')");
    expect(chatViewSrc).toContain("partStagger('action-bar'");
    expect(chatViewSrc).toContain("partType: 'result-chart'");
    expect(chatViewSrc).toContain("partType: 'result-files'");
  });

  it('defines GPU-composited staggered keyframes and reduced-motion/ultra-lite guards in manus-motion.css', () => {
    const motionCss = readFileSync(resolve(__dirname, '../src/manus-motion.css'), 'utf-8');
    expect(motionCss).toContain('.chat-ai-part-stagger-enter');
    expect(motionCss).toContain('animation-delay: var(--ai-part-stagger-delay, 0ms);');
    expect(motionCss).toContain('@keyframes chat-ai-part-enter');
    expect(motionCss).toContain('@keyframes chat-ai-stream-block-enter');
    expect(motionCss).toContain('.chat-ai-stream-stagger .manus-markdown-typing');
    expect(motionCss).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.chat-ai-part-stagger-enter/);
    expect(motionCss).toContain('[data-perf-mode="ultra-lite"] .chat-ai-part-stagger-enter');
  });
});
