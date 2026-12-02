import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  EMOJI_REACTION_OPTIONS,
  MAX_EMOJI_REACTIONS_PER_MESSAGE,
  extractMessageEmojiReactions,
  getMessageEmojiReactions,
  getStoredMessageReactions,
  getMessageReaction,
  sanitizeEmojiReaction,
  sanitizeMessageEmojiReactions,
  setMessageEmojiReactions,
  setMessageReaction,
  toggleEmojiInList,
  toggleMessageEmojiReaction,
  toggleMessageReaction,
} from '../src/lib/messageReactions';
import {
  computeActiveTaskFingerprint,
  extractRecoveredTaskState,
} from '../src/lib/taskAutoSave';
import { taskCheckpoint } from '../src/lib/taskCheckpoint';
import fs from 'fs';
import path from 'path';

describe('AI Message Hover Reactions (Thumbs Up/Down)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };
    vi.stubGlobal('localStorage', mockStorage);
    vi.stubGlobal('window', {
      localStorage: mockStorage,
      dispatchEvent: vi.fn(),
    });
    vi.restoreAllMocks();
  });

  it('toggles thumbs up and thumbs down reactions for individual message IDs', () => {
    expect(getMessageReaction('msg-101')).toBeNull();

    const first = toggleMessageReaction('msg-101', 'up');
    expect(first.nextReaction).toBe('up');
    expect(getMessageReaction('msg-101')).toBe('up');

    // Switching from thumbs up to thumbs down updates the reaction
    const switched = toggleMessageReaction('msg-101', 'down');
    expect(switched.nextReaction).toBe('down');
    expect(getMessageReaction('msg-101')).toBe('down');

    // Clicking the active reaction again removes it
    const cleared = toggleMessageReaction('msg-101', 'down');
    expect(cleared.nextReaction).toBeNull();
    expect(getMessageReaction('msg-101')).toBeNull();

    // Toggling heart reaction works and persists
    const hearted = toggleMessageReaction('msg-101', 'heart');
    expect(hearted.nextReaction).toBe('heart');
    expect(getMessageReaction('msg-101')).toBe('heart');
  });

  it('persists multiple independent message reactions in localStorage', () => {
    setMessageReaction('msg-a', 'up');
    setMessageReaction('msg-b', 'down');
    setMessageReaction('msg-c', 'heart');

    const stored = getStoredMessageReactions();
    expect(stored['msg-a']).toBe('up');
    expect(stored['msg-b']).toBe('down');
    expect(stored['msg-c']).toBe('heart');

    setMessageReaction('msg-a', null);
    expect(getStoredMessageReactions()['msg-a']).toBeUndefined();
    expect(getStoredMessageReactions()['msg-b']).toBe('down');
  });

  it('wires ConversationActionBar reaction toolbar (thumbs up, heart, copy, thumbs down) with bounce animation into ChatView.tsx', () => {
    const hoverCompPath = path.resolve(__dirname, '../src/components/agent/MessageHoverReactions.tsx');
    const actionBarPath = path.resolve(__dirname, '../src/components/agent/ConversationActionBar.tsx');
    const chatViewPath = path.resolve(__dirname, '../src/components/agent/ChatView.tsx');
    const myAiChatPath = path.resolve(__dirname, '../src/components/chat/MyAIChat.tsx');
    const cssPath = path.resolve(__dirname, '../src/index.css');

    const hoverSource = fs.readFileSync(hoverCompPath, 'utf-8');
    const actionBarSource = fs.readFileSync(actionBarPath, 'utf-8');
    const chatViewSource = fs.readFileSync(chatViewPath, 'utf-8');
    const myAiChatSource = fs.readFileSync(myAiChatPath, 'utf-8');
    const cssSource = fs.readFileSync(cssPath, 'utf-8');

    expect(hoverSource).toContain('ai-message-hover-reactions');
    expect(hoverSource).toContain('hover-reaction-thumbs-up');
    expect(hoverSource).toContain('hover-reaction-thumbs-down');
    expect(hoverSource).toContain('group-hover/ai-message:opacity-100');

    // Verify spring-based bounce animation and active monochrome icon states
    expect(hoverSource).toContain('animate-reaction-spring-pop');
    expect(hoverSource).toContain('animate-reaction-icon-pop');
    expect(hoverSource).toContain('cubic-bezier(0.34, 1.56, 0.64, 1)');
    expect(hoverSource).toContain('text-[#000000] dark:text-[#FFFFFF] fill-[#000000]/20 dark:fill-[#FFFFFF]/20');

    expect(actionBarSource).toContain('data-testid="action-bar-copy"');
    expect(actionBarSource).toContain('data-testid="action-bar-like"');
    expect(actionBarSource).toContain('data-testid="action-bar-dislike"');
    expect(actionBarSource).toContain('data-testid="action-bar-speaker"');
    expect(actionBarSource).toContain('data-testid="action-bar-share"');
    expect(actionBarSource).toContain('data-testid="action-bar-more"');
    expect(actionBarSource).toContain('animate-reaction-spring-pop');
    expect(actionBarSource).toContain('animate-reaction-icon-pop');
    expect(actionBarSource).toContain("solid={feedback === 'up'}");
    expect(actionBarSource).toContain("solid={feedback === 'down'}");

    expect(cssSource).toContain('@keyframes reaction-spring-pop');
    expect(cssSource).toContain('@keyframes reaction-icon-spring-pop');
    expect(cssSource).toContain('cubic-bezier(0.34, 1.56, 0.64, 1)');

    // Verify ChatView and MyAIChat render a single ConversationActionBar per assistant message only after Deku finishes replying
    expect(chatViewSource).toContain('<ConversationActionBar');
    expect(chatViewSource).toContain('{hasFinishedReplying ? (');
    expect(chatViewSource).not.toContain('<MessageHoverReactions');
    expect(chatViewSource).toContain('group/ai-message');

    expect(myAiChatSource).toContain('<ConversationActionBar');
    expect(myAiChatSource).toContain('!(isGenerating && index === messages.length - 1)');
    expect(myAiChatSource).not.toContain('<MessageHoverReactions');
    expect(myAiChatSource).toContain('group/ai-message');
  });

  it('keeps reactions in the single action bar rather than rendering the removed bubble widget', () => {
    const actionBarPath = path.resolve(__dirname, '../src/components/agent/ConversationActionBar.tsx');
    const chatViewPath = path.resolve(__dirname, '../src/components/agent/ChatView.tsx');
    const myAiChatPath = path.resolve(__dirname, '../src/components/chat/MyAIChat.tsx');

    const actionBarSource = fs.readFileSync(actionBarPath, 'utf-8');
    const chatViewSource = fs.readFileSync(chatViewPath, 'utf-8');
    const myAiChatSource = fs.readFileSync(myAiChatPath, 'utf-8');

    expect(actionBarSource).toContain('data-testid="action-bar-copy"');
    expect(actionBarSource).toContain('data-testid="action-bar-like"');
    expect(actionBarSource).toContain('data-testid="action-bar-dislike"');
    expect(actionBarSource).toContain('data-testid="action-bar-speaker"');
    expect(actionBarSource).toContain('data-testid="action-bar-share"');
    expect(actionBarSource).toContain('data-testid="action-bar-more"');
    expect(chatViewSource).not.toContain('<BubbleReactionButtons');
    expect(myAiChatSource).not.toContain('<BubbleReactionButtons');
    expect(chatViewSource.match(/<ConversationActionBar\b/g) || []).toHaveLength(1);
    expect(myAiChatSource.match(/<ConversationActionBar\b/g) || []).toHaveLength(1);
  });
});

describe('AI Message Emoji Reactions & Active Task State Persistence', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };
    vi.stubGlobal('localStorage', mockStorage);
    vi.stubGlobal('window', {
      localStorage: mockStorage,
      dispatchEvent: vi.fn(),
    });
    vi.restoreAllMocks();
  });

  it('sanitizes emoji inputs, rejects unsafe strings, deduplicates, and enforces bounded list length', () => {
    expect(sanitizeEmojiReaction('🔥')).toBe('🔥');
    expect(sanitizeEmojiReaction('  🎉  ')).toBe('🎉');
    expect(sanitizeEmojiReaction('')).toBeNull();
    expect(sanitizeEmojiReaction('<script>')).toBeNull();
    expect(sanitizeEmojiReaction('a'.repeat(20))).toBeNull();

    const oversized = ['👍', '❤️', '🔥', '💡', '🎉', '😂', '😮', '🤔', '👏', '🚀', '✨', '💯', '🙌', '🔥'];
    const cleaned = sanitizeMessageEmojiReactions(oversized);
    expect(cleaned).toHaveLength(MAX_EMOJI_REACTIONS_PER_MESSAGE);
    expect(new Set(cleaned).size).toBe(MAX_EMOJI_REACTIONS_PER_MESSAGE);
    expect(EMOJI_REACTION_OPTIONS.length).toBeGreaterThanOrEqual(6);
  });

  it('toggles multiple emoji reactions independently per AI message and persists locally', () => {
    const first = toggleMessageEmojiReaction('ai-msg-1', '🔥');
    expect(first.added).toBe(true);
    expect(first.nextEmojis).toEqual(['🔥']);

    const second = toggleMessageEmojiReaction('ai-msg-1', '💡');
    expect(second.added).toBe(true);
    expect(second.nextEmojis).toEqual(['🔥', '💡']);
    expect(getMessageEmojiReactions('ai-msg-1')).toEqual(['🔥', '💡']);

    // Removing an existing emoji preserves the other reactions
    const removed = toggleMessageEmojiReaction('ai-msg-1', '🔥');
    expect(removed.added).toBe(false);
    expect(removed.nextEmojis).toEqual(['💡']);
    expect(getMessageEmojiReactions('ai-msg-1')).toEqual(['💡']);

    // Extracting from message metadata or top-level reactions field
    expect(extractMessageEmojiReactions({ metadata: { reactions: ['🎉', '❤️'] } })).toEqual(['🎉', '❤️']);
    expect(extractMessageEmojiReactions({ reactions: ['👍'] })).toEqual(['👍']);

    // Direct list toggle helper
    const listToggle = toggleEmojiInList(['👍'], '👍');
    expect(listToggle).toEqual({ nextEmojis: [], added: false });

    // Clearing via setMessageEmojiReactions removes the entry
    setMessageEmojiReactions('ai-msg-1', []);
    expect(getMessageEmojiReactions('ai-msg-1')).toEqual([]);
  });

  it('tracks messageReactions in active task auto-save fingerprints and recovers them from checkpoints', () => {
    const baseSnapshot = {
      taskId: 'task-emoji-1',
      steps: [{ id: '1', label: 'Respond', status: 'completed' as const }],
      accumulatedResult: 'Hello from Deku AI',
      messageCount: 2,
    };

    const fpBefore = computeActiveTaskFingerprint(baseSnapshot);
    const fpAfter = computeActiveTaskFingerprint({
      ...baseSnapshot,
      messageReactions: { 'ai-msg-1': ['🔥', '💡'] },
    });
    expect(fpAfter).not.toBe(fpBefore);

    const savedCheckpoint = taskCheckpoint.saveCheckpoint({
      taskId: 'task-emoji-1',
      conversationId: 'task-emoji-1',
      stepIndex: 0,
      totalSteps: 1,
      stepLabel: 'Respond',
      status: 'in_progress',
      completedToolCalls: [],
      accumulatedResult: 'Hello from Deku AI',
      stateSnapshot: {
        title: 'Emoji Reaction Test',
        prompt: 'Test prompt',
        steps: baseSnapshot.steps,
        messageReactions: { 'ai-msg-1': ['🔥', '💡'] },
      },
    });

    const recovered = extractRecoveredTaskState(savedCheckpoint);
    expect(recovered?.messageReactions).toEqual({ 'ai-msg-1': ['🔥', '💡'] });
  });

  it('wires emoji reactions from useAgentTask -> App -> ChatView -> ConversationActionBar and Firestore persistence', () => {
    const hookSource = fs.readFileSync(path.resolve(__dirname, '../src/hooks/useAgentTask.ts'), 'utf-8');
    const appSource = fs.readFileSync(path.resolve(__dirname, '../src/App.tsx'), 'utf-8');
    const chatViewSource = fs.readFileSync(path.resolve(__dirname, '../src/components/agent/ChatView.tsx'), 'utf-8');
    const actionBarSource = fs.readFileSync(path.resolve(__dirname, '../src/components/agent/ConversationActionBar.tsx'), 'utf-8');
    const firestoreSource = fs.readFileSync(path.resolve(__dirname, '../src/lib/firestoreService.ts'), 'utf-8');

    expect(hookSource).toContain('reactToMessage');
    expect(hookSource).toContain('messageReactions');
    expect(hookSource).toContain('updateMessage(messageId');

    expect(appSource).toContain('messageReactions={messageReactions}');
    expect(appSource).toContain('onReactToMessage={reactToMessage}');

    expect(chatViewSource).toContain('emojiReactions={messageReactions?.[msgKey] ?? extractMessageEmojiReactions(msg)}');
    expect(chatViewSource).toContain('onToggleEmojiReaction={');

    expect(actionBarSource).toContain('data-testid="message-emoji-reactions"');
    expect(actionBarSource).toContain('data-testid="emoji-reaction-chip"');

    expect(firestoreSource).toContain('payload.metadata = sanitizedMetadata');
    expect(firestoreSource).toContain('clean.reactions = cleanReactions');
  });
});

