import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRobotSnapshot,
  reduceRobotEvent,
} from '../src/lib/robot/robotStateMachine';
import type { RobotEvent, RobotReducerContext, RobotSnapshot } from '../src/lib/robot/types';
import {
  buildWelcomeGreeting,
  createWelcomeProfile,
  detectConversationLanguage,
  getRobotStatusText,
  hasWelcomePlayedThisSession,
  markWelcomePlayedThisSession,
  resetWelcomeForTests,
  resolveDisplayName,
} from '../src/lib/robot/greeting';

const context: RobotReducerContext = {
  now: 1_000,
  sleepAfterMs: 120_000,
  successHoldMs: 2_000,
  cancelledHoldMs: 1_000,
  errorHoldMs: 5_000,
};

function run(events: Array<RobotEvent & { at?: number }>, start?: RobotSnapshot): RobotSnapshot {
  let state = start || createRobotSnapshot(0, 'chat', context);
  for (const event of events) {
    state = reduceRobotEvent(state, event, { ...context, now: event.at ?? context.now });
  }
  return state;
}

describe('Deku robot lifecycle state machine', () => {
  it('follows submit -> thinking -> searching -> generating -> success', () => {
    let state = run([{ type: 'REQUEST_SUBMITTED', at: 100 }]);
    expect(state.phase).toBe('THINKING');
    expect(state.visual).toBe('thinking');

    state = reduceRobotEvent(state, { type: 'SEARCH_STARTED' }, { ...context, now: 200 });
    expect(state.phase).toBe('SEARCHING');
    expect(state.visual).toBe('searching');

    state = reduceRobotEvent(state, { type: 'SEARCH_ENDED' }, { ...context, now: 300 });
    expect(state.phase).toBe('THINKING');

    state = reduceRobotEvent(state, { type: 'GENERATION_DELTA', requestId: 'r1' }, { ...context, now: 400 });
    expect(state.phase).toBe('GENERATING');
    expect(state.visual).toBe('working');

    state = reduceRobotEvent(state, { type: 'GENERATION_COMPLETED', requestId: 'r1' }, { ...context, now: 500 });
    expect(state.phase).toBe('SUCCESS');
    expect(state.visual).toBe('happy');
  });

  it('does not celebrate from duplicate completion events', () => {
    const success = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'GENERATION_COMPLETED', at: 200 },
    ]);
    expect(success.phase).toBe('SUCCESS');
    const duplicate = reduceRobotEvent(success, { type: 'GENERATION_COMPLETED' }, { ...context, now: 250 });
    expect(duplicate).toBe(success);
  });

  it('does not show a celebration when no request was running', () => {
    const idle = createRobotSnapshot(0, 'chat', context);
    const result = reduceRobotEvent(idle, { type: 'GENERATION_COMPLETED' }, { ...context, now: 100 });
    expect(result.phase).toBe('IDLE');
    expect(result.visual).toBe('idle');
  });

  it('returns to idle after the success hold expires', () => {
    const success = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'GENERATION_COMPLETED', at: 200 },
    ]);
    const after = reduceRobotEvent(success, { type: 'TICK' }, { ...context, now: 2_500 });
    expect(after.phase).toBe('IDLE');
  });

  it('keeps an actual error visible through pointer activity until a new turn', () => {
    const error = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'GENERATION_FAILED', reason: 'Provider unavailable', at: 200 },
    ]);
    expect(error.phase).toBe('ERROR');
    expect(error.visual).toBe('error');

    const afterActivity = reduceRobotEvent(error, { type: 'USER_ACTIVITY' }, { ...context, now: 300 });
    expect(afterActivity.phase).toBe('ERROR');

    const retried = reduceRobotEvent(afterActivity, { type: 'RETRY_STARTED' }, { ...context, now: 400 });
    expect(retried.phase).toBe('THINKING');
    expect(retried.lastError).toBeNull();
  });

  it('expires an error after its hold window without clearing it early', () => {
    const error = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'GENERATION_FAILED', at: 200 },
    ]);
    const expired = reduceRobotEvent(error, { type: 'TICK' }, { ...context, now: 6_000 });
    expect(expired.phase).toBe('IDLE');
    expect(expired.lastError).toBeNull();
  });

  it('does not let a late stream completion overwrite a cancellation', () => {
    const cancelled = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'GENERATION_DELTA', at: 150 },
      { type: 'GENERATION_CANCELLED', at: 200 },
    ]);
    expect(cancelled.phase).toBe('CANCELLED');
    const late = reduceRobotEvent(cancelled, { type: 'GENERATION_COMPLETED' }, { ...context, now: 250 });
    expect(late.phase).toBe('CANCELLED');
  });

  it('prioritises listening and speaking voice states without leaking them', () => {
    let state = run([{ type: 'VOICE_LISTENING_STARTED', at: 100 }]);
    expect(state.phase).toBe('LISTENING');
    expect(state.visual).toBe('listening');

    state = reduceRobotEvent(state, { type: 'SPEECH_STARTED' }, { ...context, now: 150 });
    expect(state.phase).toBe('SPEAKING');
    expect(state.listening).toBe(false);

    state = reduceRobotEvent(state, { type: 'SPEECH_ENDED' }, { ...context, now: 200 });
    expect(state.phase).toBe('IDLE');

    state = reduceRobotEvent(state, { type: 'VOICE_LISTENING_STOPPED' }, { ...context, now: 200 });
    expect(state.phase).toBe('IDLE');
  });

  it('does not get stuck in SEARCHING when a tool-completion event is missed', () => {
    let state = run([
      { type: 'REQUEST_SUBMITTED', at: 100 },
      { type: 'SEARCH_STARTED', at: 150 },
    ]);
    expect(state.phase).toBe('SEARCHING');
    state = reduceRobotEvent(state, { type: 'GENERATION_DELTA' }, { ...context, now: 300 });
    expect(state.phase).toBe('GENERATING');
    expect(state.searchCount).toBe(0);
  });

  it('maps Work Mode tool execution to the working face while still thinking', () => {
    const state = run([
      { type: 'REQUEST_SUBMITTED', mode: 'work', at: 100 },
      { type: 'TOOL_STARTED', mode: 'work', at: 150 },
    ]);
    expect(state.phase).toBe('THINKING');
    expect(state.visual).toBe('working');
  });

  it('plays the welcome greeting once and releases on completion', () => {
    let state = run([{ type: 'WELCOME_STARTED', at: 100 }]);
    expect(state.phase).toBe('WELCOME');
    expect(state.visual).toBe('happy');
    state = reduceRobotEvent(state, { type: 'WELCOME_COMPLETED' }, { ...context, now: 300 });
    expect(state.phase).toBe('IDLE');
    expect(state.welcomePlayed).toBe(true);

    const replay = reduceRobotEvent(state, { type: 'WELCOME_STARTED' }, { ...context, now: 400 });
    expect(replay.phase).toBe('IDLE');
  });

  it('sleeps only after real inactivity and wakes on activity', () => {
    let state = run([{ type: 'INACTIVITY', at: 130_000 }]);
    expect(state.visual).toBe('sleeping');
    state = reduceRobotEvent(state, { type: 'USER_ACTIVITY' }, { ...context, now: 131_000 });
    expect(state.visual).toBe('idle');
  });
});

describe('Personalized robot welcome and language system', () => {
  beforeEach(() => {
    resetWelcomeForTests();
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, String(value)),
      removeItem: (key: string) => store.delete(key),
    });
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the real profile display name and never hardcodes one', () => {
    expect(resolveDisplayName({ firebaseDisplayName: 'rajeev kumar' })).toBe('Rajeev Kumar');
    expect(resolveDisplayName({ blinkDisplayName: 'Asha' })).toBe('Asha');
    expect(resolveDisplayName({ preferredName: 'अनन्या' })).toBe('अनन्या');
    expect(resolveDisplayName({ firebaseDisplayName: 'User' })).toBeNull();
    expect(resolveDisplayName({ email: 'support@example.com' })).toBeNull();
    expect(resolveDisplayName({ email: 'rajeev.kumar@example.com' })).toBe('Rajeev Kumar');
  });

  it('falls back to a generic greeting without inventing a name', () => {
    const greeting = buildWelcomeGreeting(createWelcomeProfile({}, { storedLanguage: 'en' }));
    expect(greeting.name).toBeNull();
    expect(greeting.lines[0]).toMatch(/Hello/i);
    expect(greeting.lines.join(' ')).not.toMatch(/Rajeev/);
  });

  it('produces English, Hindi and Hinglish greetings with the user name', () => {
    const en = buildWelcomeGreeting(createWelcomeProfile({ firebaseDisplayName: 'Rajeev' }, { storedLanguage: 'en' }));
    expect(en.lines[0]).toContain('Rajeev');
    expect(en.question.length).toBeGreaterThan(0);

    const hi = buildWelcomeGreeting(createWelcomeProfile({ firebaseDisplayName: 'Rajeev', appLanguage: 'hi' }, { storedLanguage: 'hi' }));
    expect(hi.language).toBe('hi');
    expect(hi.lines.join(' ')).toMatch(/नमस्ते|कैसे/);

    const hinglish = buildWelcomeGreeting(
      createWelcomeProfile({ firebaseDisplayName: 'Rajeev' }, { storedLanguage: 'hinglish' }),
    );
    expect(hinglish.language).toBe('hinglish');
    expect(hinglish.lines.join(' ')).toMatch(/project|कैसे/);
  });

  it('detects the user conversation language without forcing a reply', () => {
    expect(detectConversationLanguage('आज मुझे कुछ नया सीखना है।')).toBe('hi');
    expect(detectConversationLanguage('aaj kuch naya seekhna hai')).toBe('hinglish');
    expect(detectConversationLanguage('Explain vector databases')).toBeNull();
  });

  it('remembers the welcome within a session only', () => {
    expect(hasWelcomePlayedThisSession()).toBe(false);
    markWelcomePlayedThisSession();
    expect(hasWelcomePlayedThisSession()).toBe(true);
  });

  it('returns the required status copy in both languages', () => {
    expect(getRobotStatusText('THINKING', 'en')).toBe('Hmm, let me think...');
    expect(getRobotStatusText('THINKING', 'hi')).toBe('एक सेकंड, मैं सोच रहा हूँ।');
    expect(getRobotStatusText('SEARCHING', 'en')).toBe('Searching...');
    expect(getRobotStatusText('SUCCESS', 'en')).toBe('There you go!');
    expect(getRobotStatusText('ERROR', 'hi')).toBe('कोई बात नहीं, चलो इसे ठीक करते हैं।');
    expect(getRobotStatusText('IDLE', 'en')).toBeNull();
  });
});
