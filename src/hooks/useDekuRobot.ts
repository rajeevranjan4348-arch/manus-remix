import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useFirebase } from '@/context/FirebaseContext';
import { getSettings } from '@/lib/settingsStore';
import {
  INITIAL_ROBOT_MACHINE_SNAPSHOT,
  emitRobotLifecycleEvent,
  resolveExpressionForState,
  robotEventBridge,
  type RobotExpressionConfig,
  type RobotLifecycleEventPayload,
  type RobotMachineSnapshot,
} from '@/lib/robotStateMachine';
import {
  buildPersonalizedWelcomeGreeting,
  detectRobotLanguageMode,
  getRobotStateStatusText,
  hasPlayedWelcomeInSession,
  markWelcomePlayedInSession,
  resolveAuthenticatedUserFirstName,
  type RobotLanguageMode,
  type WelcomeGreetingResult,
} from '@/lib/robotPersonality';

export interface UseDekuRobotOptions {
  /** Override recent user text for language detection (e.g. current prompt draft) */
  recentTextOverride?: string;
}

export interface UseDekuRobotReturn {
  snapshot: RobotMachineSnapshot;
  expressionConfig: RobotExpressionConfig;
  userFirstName: string | null;
  languageMode: RobotLanguageMode;
  welcomeGreeting: WelcomeGreetingResult;
  statusText: string | null;
  welcomeAlreadyPlayed: boolean;
  triggerWelcomeIfEligible: () => boolean;
  dispatchRobotEvent: (payload: RobotLifecycleEventPayload) => RobotMachineSnapshot;
}

const subscribeBridge = (onStoreChange: () => void) => robotEventBridge.subscribe(onStoreChange);
const getClientSnapshot = () => robotEventBridge.getSnapshot();
const getServerSnapshot = () => INITIAL_ROBOT_MACHINE_SNAPSHOT;

/**
 * React controller hook for the centralized Deku AI Robot Companion.
 * Uses useSyncExternalStore for tear-free, low-overhead subscription to the
 * single-source-of-truth RobotEventBridge without unnecessary re-renders.
 */
export function useDekuRobot(options: UseDekuRobotOptions = {}): UseDekuRobotReturn {
  const { recentTextOverride } = options;
  const firebase = useFirebase();
  const user = firebase?.user ?? null;

  const snapshot = useSyncExternalStore(subscribeBridge, getClientSnapshot, getServerSnapshot);

  const [settingsVersion, setSettingsVersion] = useState(0);
  const [welcomeAlreadyPlayed, setWelcomeAlreadyPlayed] = useState<boolean>(() =>
    hasPlayedWelcomeInSession()
  );

  // Pick a stable greeting variation per session mount so text never flickers on re-render
  const sessionSeedRef = useRef<number>(Math.floor(Date.now() / 60000) % 7);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSettingsChanged = () => setSettingsVersion((v) => v + 1);
    window.addEventListener('manus_settings_changed', onSettingsChanged);
    return () => window.removeEventListener('manus_settings_changed', onSettingsChanged);
  }, []);

  const settingsSnapshot = useMemo(() => {
    // Re-read settings only when settings change
    void settingsVersion;
    return getSettings();
  }, [settingsVersion]);

  const userFirstName = useMemo(
    () =>
      resolveAuthenticatedUserFirstName({
        displayName: user?.displayName,
        settingsUserName: settingsSnapshot.userName,
        isAnonymous: user?.isAnonymous,
      }),
    [user?.displayName, user?.isAnonymous, settingsSnapshot.userName]
  );

  const languageMode = useMemo<RobotLanguageMode>(
    () =>
      detectRobotLanguageMode({
        settingsLanguage: settingsSnapshot.language,
        voiceInputLanguage: settingsSnapshot.voiceInputLanguage,
        recentUserText: recentTextOverride || snapshot.lastUserText,
      }),
    [
      settingsSnapshot.language,
      settingsSnapshot.voiceInputLanguage,
      recentTextOverride,
      snapshot.lastUserText,
    ]
  );

  const welcomeGreeting = useMemo<WelcomeGreetingResult>(
    () =>
      buildPersonalizedWelcomeGreeting({
        firstName: userFirstName,
        language: languageMode,
        variantSeed: sessionSeedRef.current,
      }),
    [userFirstName, languageMode]
  );

  const expressionConfig = useMemo<RobotExpressionConfig>(
    () => resolveExpressionForState(snapshot.state, snapshot.expression),
    [snapshot.state, snapshot.expression]
  );

  const statusText = useMemo<string | null>(
    () => getRobotStateStatusText(snapshot.state, languageMode, snapshot.statusDetail),
    [snapshot.state, languageMode, snapshot.statusDetail]
  );

  const triggerWelcomeIfEligible = useCallback((): boolean => {
    if (hasPlayedWelcomeInSession()) {
      setWelcomeAlreadyPlayed(true);
      return false;
    }
    const current = robotEventBridge.getSnapshot();
    // Never interrupt an active AI or voice turn
    if (
      current.state === 'THINKING' ||
      current.state === 'SEARCHING' ||
      current.state === 'GENERATING' ||
      current.state === 'LISTENING' ||
      current.state === 'SPEAKING'
    ) {
      return false;
    }
    markWelcomePlayedInSession();
    setWelcomeAlreadyPlayed(true);
    emitRobotLifecycleEvent({ type: 'APP_OPENED', expression: 'wakeup' });
    return true;
  }, []);

  const dispatchRobotEvent = useCallback((payload: RobotLifecycleEventPayload) => {
    return emitRobotLifecycleEvent(payload);
  }, []);

  return {
    snapshot,
    expressionConfig,
    userFirstName,
    languageMode,
    welcomeGreeting,
    statusText,
    welcomeAlreadyPlayed,
    triggerWelcomeIfEligible,
    dispatchRobotEvent,
  };
}
