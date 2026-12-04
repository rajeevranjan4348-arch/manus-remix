import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  isComplexMultiStepReasoningTask,
  shouldShowChatThinkingIndicator,
  shouldShowAiTypingIndicator,
} from '../src/components/agent/ChatView';

const ROOT = path.resolve(__dirname, '..');

describe('ChatView Thinking Indicator — Complex Multi-Step Reasoning Pulse', () => {
  it('stays inactive for simple short greetings without multi-step plans or deep reasoning', () => {
    expect(
      isComplexMultiStepReasoningTask({
        steps: [],
        activities: [],
        phase: 'text-generation',
        isThinkHarder: false,
        promptText: 'Hello there!',
      })
    ).toBe(false);
  });

  it('activates when multi-step plan has 2 or more steps', () => {
    expect(
      isComplexMultiStepReasoningTask({
        steps: [
          { id: 's1', label: 'Gather sources', status: 'completed' },
          { id: 's2', label: 'Synthesize architecture', status: 'running' },
        ],
        promptText: 'Hi',
      })
    ).toBe(true);
  });

  it('activates when deep reasoning (Think Harder) is toggled or tagged in prompt', () => {
    expect(
      isComplexMultiStepReasoningTask({
        isThinkHarder: true,
        promptText: 'Quick question',
      })
    ).toBe(true);

    expect(
      isComplexMultiStepReasoningTask({
        promptText: '[Think Harder] Explain quantum entanglement',
      })
    ).toBe(true);
  });

  it('activates during planning, research, verification, or multi-activity execution', () => {
    expect(
      isComplexMultiStepReasoningTask({
        phase: 'planning',
        promptText: 'Help me',
      })
    ).toBe(true);

    expect(
      isComplexMultiStepReasoningTask({
        activities: [{ category: 'analysis', status: 'running' }],
        promptText: 'Help me',
      })
    ).toBe(true);
  });

  it('activates for complex reasoning prompts (architecture, compare, step-by-step, long prompts)', () => {
    expect(
      isComplexMultiStepReasoningTask({
        promptText: 'Compare microservices vs modular monolith architecture step-by-step.',
      })
    ).toBe(true);

    expect(
      isComplexMultiStepReasoningTask({
        promptText: 'A'.repeat(150),
      })
    ).toBe(true);
  });

  it('preserves existing thinking indicator visibility contract and reduced-motion CSS guards', () => {
    expect(
      shouldShowChatThinkingIndicator({
        isAssistantWorking: true,
        hasCurrentUserMessage: true,
        hasVisibleAssistantMessage: false,
      })
    ).toBe(true);

    const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
    expect(css).toContain('.chat-thinking-bubble--reasoning');
    expect(css).toContain('@keyframes chat-thinking-reasoning-pulse');
    expect(css).toContain('@keyframes chat-thinking-reasoning-pulse-dark');
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.chat-thinking-bubble--reasoning/);
    expect(css).toContain('[data-perf-mode="ultra-lite"] .chat-thinking-bubble--reasoning');
  });

  it('includes the loader_5191 3x3 square grid thinking animation in CSS and AI thinking UI', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
    expect(css).toContain('@keyframes loader_5191');
    expect(css).toContain('.square {');
    for (let i = 1; i <= 9; i++) {
      expect(css).toContain(`#sq${i} {`);
    }
    expect(css).toContain('animation: loader_5191 675ms ease-in-out 0s infinite alternate;');
    expect(css).toContain('animation: loader_5191 675ms ease-in-out 600ms infinite;');
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.ai-thinking-square-loader \.square/);

    const chatViewSource = fs.readFileSync(path.join(ROOT, 'src/components/agent/ChatView.tsx'), 'utf8');
    expect(chatViewSource).toContain('export const SquareMatrixThinkingLoader');
    expect(chatViewSource).toContain('<SquareMatrixThinkingLoader />');
    for (let i = 1; i <= 9; i++) {
      expect(chatViewSource).toContain(`id="sq${i}"`);
    }

    const workThinkingSource = fs.readFileSync(
      path.join(ROOT, 'src/components/agent/WorkModeThinkingAnimation.tsx'),
      'utf8'
    );
    expect(workThinkingSource).toContain('SquareMatrixThinkingLoader');
  });

  it('groups loader and "AI is typing..." into one compact container without duplicate static thinking dots', () => {
    const chatViewSource = fs.readFileSync(path.join(ROOT, 'src/components/agent/ChatView.tsx'), 'utf8');
    expect(chatViewSource).not.toContain('className="chat-thinking-dots"');
    expect(chatViewSource).toContain('className="chat-typing-status"');
    expect(chatViewSource).toContain('className="chat-typing-streaming-pill"');
    expect(chatViewSource).toContain('<span className="chat-typing-label">AI is typing...</span>');

    const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8');
    expect(css).toContain('.chat-typing-status {');
    expect(css).toContain('.chat-typing-dots {');
    expect(css).toContain('.chat-typing-label {');
    expect(css).toContain('.dark .chat-typing-label {');
    expect(css).toContain('white-space: nowrap;');
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.typing-dot/);
    expect(css).toContain('[data-perf-mode="ultra-lite"] .typing-dot');
  });

  it('dismisses the typing indicator cleanly on completion, error, cancellation, or idle without getting stuck', () => {
    expect(shouldShowAiTypingIndicator({ status: 'running', isLoading: true })).toBe(true);
    expect(shouldShowAiTypingIndicator({ status: 'idle', isLoading: true })).toBe(true);
    expect(
      shouldShowAiTypingIndicator({
        status: '',
        isLoading: false,
        lastMessage: { role: 'assistant', status: 'streaming', isStreaming: true },
      })
    ).toBe(true);

    // Must never remain stuck after finish, error, cancel, stop, abort, or idle
    for (const terminalStatus of ['completed', 'error', 'cancelled', 'canceled', 'aborted', 'stopped', 'failed']) {
      expect(
        shouldShowAiTypingIndicator({
          status: terminalStatus,
          isLoading: true,
          steps: [{ status: 'running' }],
          lastMessage: { role: 'assistant', status: 'streaming', isStreaming: true },
        })
      ).toBe(false);
    }

    expect(
      shouldShowAiTypingIndicator({
        status: 'idle',
        isLoading: false,
        steps: [{ status: 'running' }],
        lastMessage: { role: 'assistant', status: 'streaming', isStreaming: true },
      })
    ).toBe(false);
  });
});
