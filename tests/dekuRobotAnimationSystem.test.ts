import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  INITIAL_ROBOT_MACHINE_SNAPSHOT,
  ROBOT_EXPRESSION_LIBRARY,
  emitRobotLifecycleEvent,
  robotEventBridge,
  transitionRobotStateMachine,
  type RobotExpressionName,
  type RobotLifecycleState,
} from '@/lib/robotStateMachine';
import {
  buildPersonalizedWelcomeGreeting,
  detectRobotLanguageMode,
  getRobotStateStatusText,
  hasPlayedWelcomeInSession,
  markWelcomePlayedInSession,
  resetWelcomeSessionFlagForTests,
  resolveAuthenticatedUserFirstName,
} from '@/lib/robotPersonality';
import { robotVoiceSync } from '@/lib/robotVoiceSync';
import { DekuRobotCompanion } from '@/components/robot/DekuRobotCompanion';

describe('Deku AI Interactive Robot Animation & Personality System', () => {
  beforeEach(() => {
    robotEventBridge.resetForTests();
    resetWelcomeSessionFlagForTests();
  });

  describe('1. Personalized Welcome Experience & Zero Hardcoded Names', () => {
    it('extracts actual authenticated user first name and falls back cleanly for generic/missing/email values', () => {
      expect(
        resolveAuthenticatedUserFirstName({ displayName: 'Ananya Sharma', isAnonymous: false })
      ).toBe('Ananya');
      expect(
        resolveAuthenticatedUserFirstName({ displayName: null, settingsUserName: 'Vikram Patel', isAnonymous: false })
      ).toBe('Vikram');
      expect(
        resolveAuthenticatedUserFirstName({ displayName: 'person@example.com', isAnonymous: false })
      ).toBeNull();
      expect(
        resolveAuthenticatedUserFirstName({ displayName: 'Guest', isAnonymous: true })
      ).toBeNull();
      expect(
        resolveAuthenticatedUserFirstName({ displayName: 'User', isAnonymous: false })
      ).toBeNull();
      expect(
        resolveAuthenticatedUserFirstName({ displayName: '', settingsUserName: '', isAnonymous: false })
      ).toBeNull();
    });

    it('generates natural personalized and generic greetings in English, Hindi, and Hinglish without hardcoded names', () => {
      const enPersonalized = buildPersonalizedWelcomeGreeting({
        firstName: 'Priya',
        language: 'en',
        hourOfDay: 10,
        variantSeed: 0,
      });
      expect(enPersonalized.isPersonalized).toBe(true);
      expect(enPersonalized.headline).toContain('Priya');

      const enGeneric = buildPersonalizedWelcomeGreeting({
        firstName: null,
        language: 'en',
        hourOfDay: 10,
        variantSeed: 0,
      });
      expect(enGeneric.isPersonalized).toBe(false);
      expect(enGeneric.headline).not.toMatch(/rajeev/i);

      const hinglishPersonalized = buildPersonalizedWelcomeGreeting({
        firstName: 'Aarav',
        language: 'hinglish',
        variantSeed: 0,
      });
      expect(hinglishPersonalized.headline).toContain('Aarav');
      expect(hinglishPersonalized.headline).toMatch(/कैसे हो|क्या करने|क्या हाल/);

      const hiGeneric = buildPersonalizedWelcomeGreeting({
        firstName: null,
        language: 'hi',
        variantSeed: 0,
      });
      expect(hiGeneric.headline).toContain('नमस्ते');
    });

    it('detects English, Hindi, and Hinglish appropriately from user messages and settings', () => {
      expect(detectRobotLanguageMode({ recentUserText: 'Hello how are you?' })).toBe('en');
      expect(detectRobotLanguageMode({ recentUserText: 'Aaj project par kya kaam karein?' })).toBe('hinglish');
      expect(detectRobotLanguageMode({ recentUserText: 'React project में bug fix कैसे करें?' })).toBe('hinglish');
      expect(detectRobotLanguageMode({ recentUserText: 'आज मौसम कैसा है?' })).toBe('hi');
      expect(detectRobotLanguageMode({ settingsLanguage: 'hinglish' })).toBe('hinglish');
      expect(detectRobotLanguageMode({ settingsLanguage: 'hi' })).toBe('hi');
    });

    it('remembers welcome playback per session and never interrupts an active conversation', () => {
      expect(hasPlayedWelcomeInSession()).toBe(false);
      markWelcomePlayedInSession();
      expect(hasPlayedWelcomeInSession()).toBe(true);

      let snap = transitionRobotStateMachine(INITIAL_ROBOT_MACHINE_SNAPSHOT, {
        type: 'USER_SUBMITTED',
        requestId: 'req-active-1',
        userText: 'Explain WebSockets',
      });
      expect(snap.state).toBe('THINKING');

      const afterWelcomeAttempt = transitionRobotStateMachine(snap, {
        type: 'APP_OPENED',
      });
      expect(afterWelcomeAttempt.state).toBe('THINKING');
    });

    it('contains zero hardcoded Rajeev strings in robot source modules', () => {
      const files = [
        'src/lib/robotPersonality.ts',
        'src/lib/robotStateMachine.ts',
        'src/hooks/useDekuRobot.ts',
        'src/components/robot/DekuRobotCompanion.tsx',
      ];
      for (const relPath of files) {
        const content = readFileSync(resolve(process.cwd(), relPath), 'utf8');
        expect(content.toLowerCase()).not.toContain('rajeev');
      }
    });
  });

  describe('2. 10 Canonical States, 18 Reusable Expressions & Real Lifecycle Synchronization', () => {
    it('registers all 18 reusable expressions in ROBOT_EXPRESSION_LIBRARY and defines CSS classes for each', () => {
      const expectedExpressions: RobotExpressionName[] = [
        'wakeup',
        'greeting',
        'blinking',
        'happy',
        'thinking',
        'confused',
        'curious',
        'listening',
        'speaking',
        'searching',
        'success',
        'error',
        'warning',
        'sleep',
        'celebration',
        'head_tilt',
        'eye_tracking',
        'reaction',
      ];
      expect(Object.keys(ROBOT_EXPRESSION_LIBRARY).sort()).toEqual([...expectedExpressions].sort());

      const css = readFileSync(resolve(process.cwd(), 'src/manus-motion.css'), 'utf8');
      for (const expr of expectedExpressions) {
        expect(css).toContain(ROBOT_EXPRESSION_LIBRARY[expr].cssClass);
      }
      expect(css).toContain('.deku-robot-anim-generating');
    });

    it('follows real chat pipeline (THINKING -> SEARCHING -> GENERATING -> SUCCESS) without celebrating per token or duplicating completion', () => {
      let snap = transitionRobotStateMachine(INITIAL_ROBOT_MACHINE_SNAPSHOT, {
        type: 'USER_SUBMITTED',
        requestId: 'req-101',
        userText: 'Latest Mars rover news',
      });
      expect(snap.state).toBe('THINKING');
      expect(snap.headState).toBe('thinking');

      snap = transitionRobotStateMachine(snap, {
        type: 'SEARCH_STARTED',
        requestId: 'req-101',
        detail: 'Searching NASA updates',
      });
      expect(snap.state).toBe('SEARCHING');
      expect(snap.headState).toBe('searching');

      snap = transitionRobotStateMachine(snap, {
        type: 'GENERATING_STARTED',
        requestId: 'req-101',
      });
      expect(snap.state).toBe('GENERATING');
      expect(snap.headState).toBe('working');
      const countAtGenStart = snap.transitionCount;

      // Streaming tokens must NOT trigger celebration or churn state transitions
      snap = transitionRobotStateMachine(snap, {
        type: 'STREAM_TOKEN_RECEIVED',
        requestId: 'req-101',
      });
      snap = transitionRobotStateMachine(snap, {
        type: 'STREAM_TOKEN_RECEIVED',
        requestId: 'req-101',
      });
      expect(snap.state).toBe('GENERATING');
      expect(snap.transitionCount).toBe(countAtGenStart);

      // Final completion triggers SUCCESS celebration once
      snap = transitionRobotStateMachine(snap, {
        type: 'TASK_SUCCEEDED',
        requestId: 'req-101',
      });
      expect(snap.state).toBe('SUCCESS');
      expect(snap.expression).toBe('celebration');
      const countAfterSuccess = snap.transitionCount;

      // Duplicate completion event for the same requestId is ignored
      const dupSnap = transitionRobotStateMachine(snap, {
        type: 'TASK_SUCCEEDED',
        requestId: 'req-101',
      });
      expect(dupSnap).toBe(snap);
      expect(dupSnap.transitionCount).toBe(countAfterSuccess);
    });

    it('handles real errors, retry recovery, cancellation, offline/online, and Chat<->Work route transitions cleanly', () => {
      let snap = transitionRobotStateMachine(INITIAL_ROBOT_MACHINE_SNAPSHOT, {
        type: 'USER_SUBMITTED',
        requestId: 'req-err',
      });
      snap = transitionRobotStateMachine(snap, {
        type: 'TASK_FAILED',
        requestId: 'req-err',
        detail: '503 Service Unavailable',
      });
      expect(snap.state).toBe('ERROR');
      expect(snap.headState).toBe('error');

      // Retry immediately recovers into THINKING
      snap = transitionRobotStateMachine(snap, {
        type: 'RETRY_REQUESTED',
        requestId: 'req-err-retry',
      });
      expect(snap.state).toBe('THINKING');
      expect(snap.headState).toBe('thinking');

      // User stops / cancels generation
      snap = transitionRobotStateMachine(snap, {
        type: 'TASK_CANCELLED',
        requestId: 'req-err-retry',
      });
      expect(snap.state).toBe('CANCELLED');
      expect(snap.headState).toBe('idle');

      // Offline & Online recovery
      snap = transitionRobotStateMachine(snap, {
        type: 'NETWORK_OFFLINE',
      });
      expect(snap.state).toBe('ERROR');
      expect(snap.isOffline).toBe(true);
      snap = transitionRobotStateMachine(snap, {
        type: 'NETWORK_ONLINE',
      });
      expect(snap.state).toBe('IDLE');
      expect(snap.isOffline).toBe(false);

      // Route change clears transient WELCOME/SUCCESS without breaking active THINKING
      let transientSnap = transitionRobotStateMachine(INITIAL_ROBOT_MACHINE_SNAPSHOT, {
        type: 'TASK_SUCCEEDED',
        requestId: 'req-route',
      });
      expect(transientSnap.state).toBe('SUCCESS');
      transientSnap = transitionRobotStateMachine(transientSnap, {
        type: 'ROUTE_CHANGED',
        route: '/work',
      });
      expect(transientSnap.state).toBe('IDLE');

      let activeSnap = transitionRobotStateMachine(INITIAL_ROBOT_MACHINE_SNAPSHOT, {
        type: 'USER_SUBMITTED',
        requestId: 'req-route-active',
      });
      activeSnap = transitionRobotStateMachine(activeSnap, {
        type: 'ROUTE_CHANGED',
        route: '/task/123',
      });
      expect(activeSnap.state).toBe('THINKING');
    });

    it('provides localized status copy for all active states', () => {
      const statesWithCopy: RobotLifecycleState[] = [
        'THINKING',
        'SEARCHING',
        'GENERATING',
        'SUCCESS',
        'ERROR',
        'LISTENING',
        'SPEAKING',
        'CANCELLED',
      ];
      for (const st of statesWithCopy) {
        expect(getRobotStateStatusText(st, 'en')).toBeTruthy();
        expect(getRobotStateStatusText(st, 'hinglish')).toBeTruthy();
      }
      expect(getRobotStateStatusText('IDLE', 'en')).toBeNull();
    });
  });

  describe('3. Voice Listening & Speaking Synchronization', () => {
    it('synchronizes listening and speaking animations and stops speaking immediately on end', () => {
      robotVoiceSync.startListening();
      expect(robotEventBridge.getSnapshot().state).toBe('LISTENING');
      expect(robotEventBridge.getSnapshot().headState).toBe('listening');

      robotVoiceSync.stopListening();
      expect(robotEventBridge.getSnapshot().state).toBe('IDLE');

      robotVoiceSync.startSpeaking();
      expect(robotEventBridge.getSnapshot().state).toBe('SPEAKING');
      expect(robotEventBridge.getSnapshot().headState).toBe('speaking');

      robotVoiceSync.pulseSpeechBoundary(6);
      expect(robotEventBridge.getSnapshot().state).toBe('SPEAKING');

      robotVoiceSync.stopSpeaking();
      expect(robotEventBridge.getSnapshot().state).toBe('IDLE');
      expect(robotEventBridge.getSnapshot().headState).toBe('idle');
    });
  });

  describe('4. DekuRobotCompanion Rendering & Accessibility Guards', () => {
    it('renders hero companion with personalized greeting, state particles, scan beam, celebration sparkles, and speaking equalizer', () => {
      const welcomeHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'hero',
          lifecycleState: 'WELCOME',
          expression: 'greeting',
          headState: 'happy',
          shape: 'rectangle',
          size: 148,
          welcomeGreeting: {
            headline: 'Hello, Ananya!',
            subline: 'What are you working on today?',
            language: 'en',
            isPersonalized: true,
          },
          animateWelcomeTyping: false,
        })
      );
      expect(welcomeHtml).toContain('Hello, Ananya!');
      expect(welcomeHtml).toContain('deku-robot-anim-greeting');

      const thinkingHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'hero',
          lifecycleState: 'THINKING',
          expression: 'thinking',
          headState: 'thinking',
          shape: 'rectangle',
          size: 148,
          statusText: 'Hmm, let me think...',
        })
      );
      expect(thinkingHtml).toContain('deku-robot-thinking-particles');
      expect(thinkingHtml).toContain('Hmm, let me think...');

      const searchingHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'hero',
          lifecycleState: 'SEARCHING',
          expression: 'searching',
          headState: 'searching',
          shape: 'rectangle',
          size: 148,
          statusText: 'Searching...',
        })
      );
      expect(searchingHtml).toContain('deku-robot-scan-beam');
      expect(searchingHtml).toContain('deku-robot-search-particles');

      const celebrationHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'hero',
          lifecycleState: 'SUCCESS',
          expression: 'celebration',
          headState: 'happy',
          shape: 'rectangle',
          size: 148,
          statusText: 'There you go!',
          celebrationKey: 'req-42',
        })
      );
      expect(celebrationHtml).toContain('deku-robot-celebration-burst');
      expect(celebrationHtml).toContain('There you go!');

      const speakingHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'topbar',
          lifecycleState: 'SPEAKING',
          expression: 'speaking',
          headState: 'speaking',
          shape: 'rectangle',
          size: 50,
          statusText: 'Speaking...',
        })
      );
      expect(speakingHtml).toContain('deku-robot-speaking-bars');
      expect(speakingHtml).toContain('Speaking...');

      const idleTopbarHtml = renderToStaticMarkup(
        React.createElement(DekuRobotCompanion, {
          variant: 'topbar',
          lifecycleState: 'IDLE',
          expression: 'blinking',
          headState: 'idle',
          shape: 'rectangle',
          size: 50,
          statusText: null,
        })
      );
      expect(idleTopbarHtml).not.toContain('deku-robot-speaking-bars');
      expect(idleTopbarHtml).not.toContain('deku-robot-topbar-status');
    });

    it('enforces hidden-tab pause, prefers-reduced-motion, and ultra-lite/saver CSS guards', () => {
      const css = readFileSync(resolve(process.cwd(), 'src/manus-motion.css'), 'utf8');
      expect(css).toContain('html[data-page-hidden="true"] .deku-robot-stage');
      expect(css).toContain('@media (prefers-reduced-motion: reduce)');
      expect(css).toContain('[data-perf-mode="ultra-lite"] .deku-robot-stage');
      expect(css).toContain('[data-perf-mode="saver"] .deku-robot-stage');
    });

    it('bridges robotEventBridge singleton dispatch cleanly across listeners', () => {
      const observed: RobotLifecycleState[] = [];
      const unsub = robotEventBridge.subscribe((snap) => observed.push(snap.state));
      emitRobotLifecycleEvent({ type: 'USER_SUBMITTED', requestId: 'bridge-1' });
      emitRobotLifecycleEvent({ type: 'SEARCH_STARTED', requestId: 'bridge-1' });
      emitRobotLifecycleEvent({ type: 'TASK_SUCCEEDED', requestId: 'bridge-1' });
      unsub();

      expect(observed).toEqual(['THINKING', 'SEARCHING', 'SUCCESS']);
    });
  });
});
