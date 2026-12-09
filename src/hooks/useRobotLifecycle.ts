import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useBlinkAuth } from '@blinkdotnew/react';
import { useFirebase } from '@/context/FirebaseContext';
import { getSettings } from '@/lib/settingsStore';
import { getRobotStore } from '@/lib/robot/robotStore';
import { attachRobotEventBridge } from '@/lib/robot/robotEventBridge';
import {
  buildWelcomeGreeting,
  createWelcomeProfile,
  hasWelcomePlayedThisSession,
  markWelcomePlayedThisSession,
  type WelcomeGreeting,
} from '@/lib/robot/greeting';
import type { RobotEvent, RobotSnapshot } from '@/lib/robot/types';

/** Subscribes a component to the single global robot lifecycle store. */
export function useRobotSnapshot(): RobotSnapshot {
  const store = getRobotStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}

/** Mount once at application root. Wires real SSE/task/voice events to the store. */
export function useRobotEventBridge(): void {
  useEffect(() => attachRobotEventBridge(getRobotStore()), []);
}

export function dispatchRobotEvent(event: RobotEvent): void {
  getRobotStore().dispatch(event);
}

export interface RobotWelcomeState {
  active: boolean;
  greeting: WelcomeGreeting | null;
  reducedMotion: boolean;
  complete: () => void;
}

/**
 * Plays the personalized wake-up greeting at most once per browser session.
 * Waits for real auth hydration so the profile name is not a placeholder.
 */
export function useRobotWelcome(enabled = true): RobotWelcomeState {
  const { user: firebaseUser, authReady, loading } = useFirebase();
  const { user: blinkUser } = useBlinkAuth();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [greeting, setGreeting] = useState<WelcomeGreeting | null>(null);
  const [active, setActive] = useState(false);
  const startedRef = useRef(false);
  const completeRef = useRef<() => void>(() => {});

  const complete = useCallback(() => {
    setActive(false);
    getRobotStore().dispatch({ type: 'WELCOME_COMPLETED' });
  }, []);
  completeRef.current = complete;

  useEffect(() => {
    if (!enabled || loading || !authReady) return;
    if (startedRef.current || hasWelcomePlayedThisSession()) return;

    const timer = setTimeout(() => {
      if (startedRef.current || hasWelcomePlayedThisSession()) return;
      startedRef.current = true;

      const settings = getSettings();
      const profile = createWelcomeProfile(
        {
          firebaseDisplayName: firebaseUser?.displayName,
          blinkDisplayName: (blinkUser as any)?.name || (blinkUser as any)?.displayName,
          preferredName: settings.userName,
          email: firebaseUser?.email || (blinkUser as any)?.email,
          appLanguage: settings.language,
        },
        {},
      );
      const nextGreeting = buildWelcomeGreeting(profile);
      markWelcomePlayedThisSession();
      setGreeting(nextGreeting);
      setActive(true);
      getRobotStore().dispatch({ type: 'WELCOME_STARTED', mode: 'chat' });
    }, 320);

    return () => clearTimeout(timer);
  }, [enabled, loading, authReady, firebaseUser?.displayName, firebaseUser?.email, blinkUser]);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => completeRef.current(), 10_500);
    return () => {
      clearTimeout(timer);
      // If Home unmounts mid-greeting, release the WELCOME phase so it cannot
      // leak into the chat view.
      completeRef.current();
    };
  }, [active]);

  return {
    active,
    greeting,
    reducedMotion: prefersReducedMotion,
    complete,
  };
}
