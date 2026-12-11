import {
  ROBOT_VOICE_LEVEL_EVENT_NAME,
  emitRobotLifecycleEvent,
  publishRobotVoiceLevel,
  type RobotVoiceLevelDetail,
} from './robotStateMachine';

/**
 * RobotVoiceSync
 *
 * Synchronizes Deku robot mouth/waveform animations with real microphone input
 * (listening) and actual TTS / voice call playback (speaking).
 * Stops speaking animation immediately when audio playback terminates.
 */
class RobotVoiceSyncController {
  private speakingActive = false;
  private listeningActive = false;
  private speechCadenceTimer: ReturnType<typeof setInterval> | null = null;
  private cadencePhase = 0;

  public startListening(): void {
    this.listeningActive = true;
    emitRobotLifecycleEvent({ type: 'VOICE_LISTENING_STARTED' });
    publishRobotVoiceLevel(0.25, 'listening');
  }

  public updateListeningLevel(rawLevel: number): void {
    if (!this.listeningActive) return;
    // Normalize typical 0..100 or 0..1 mic amplitudes into [0.08, 1]
    const normalized = rawLevel > 1 ? rawLevel / 100 : rawLevel;
    publishRobotVoiceLevel(Math.max(0.08, Math.min(1, normalized)), 'listening');
  }

  public stopListening(): void {
    if (!this.listeningActive) return;
    this.listeningActive = false;
    publishRobotVoiceLevel(0, 'idle');
    emitRobotLifecycleEvent({ type: 'VOICE_LISTENING_STOPPED' });
  }

  public startSpeaking(): void {
    this.speakingActive = true;
    this.cadencePhase = 0;
    emitRobotLifecycleEvent({ type: 'VOICE_PLAYBACK_STARTED' });
    publishRobotVoiceLevel(0.45, 'speaking');

    // Subtle organic fallback cadence between speech boundary events (cleared immediately on stop)
    if (this.speechCadenceTimer) {
      clearInterval(this.speechCadenceTimer);
    }
    this.speechCadenceTimer = setInterval(() => {
      if (!this.speakingActive) {
        this.clearSpeakingTimer();
        return;
      }
      this.cadencePhase += 0.72;
      const envelope = 0.32 + Math.abs(Math.sin(this.cadencePhase)) * 0.42;
      publishRobotVoiceLevel(envelope, 'speaking');
    }, 115);
  }

  /**
   * Called on SpeechSynthesis `onboundary` or real Web Audio analyser frames
   * to pulse the robot mouth/wave amplitude accurately with actual speech audio.
   */
  public pulseSpeechBoundary(charLength = 4): void {
    if (!this.speakingActive) return;
    const boost = Math.min(1, 0.52 + Math.min(charLength, 10) * 0.048);
    publishRobotVoiceLevel(boost, 'speaking');
  }

  public updateSpeakingAudioLevel(rawLevel: number): void {
    if (!this.speakingActive) return;
    const normalized = rawLevel > 1 ? rawLevel / 100 : rawLevel;
    publishRobotVoiceLevel(Math.max(0.1, Math.min(1, normalized)), 'speaking');
  }

  public stopSpeaking(): void {
    this.clearSpeakingTimer();
    if (!this.speakingActive) {
      publishRobotVoiceLevel(0, 'idle');
      return;
    }
    this.speakingActive = false;
    publishRobotVoiceLevel(0, 'idle');
    emitRobotLifecycleEvent({ type: 'VOICE_PLAYBACK_ENDED' });
  }

  private clearSpeakingTimer(): void {
    if (this.speechCadenceTimer) {
      clearInterval(this.speechCadenceTimer);
      this.speechCadenceTimer = null;
    }
  }

  public subscribeVoiceLevel(
    listener: (detail: RobotVoiceLevelDetail) => void
  ): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<RobotVoiceLevelDetail>).detail;
      if (detail) listener(detail);
    };
    window.addEventListener(ROBOT_VOICE_LEVEL_EVENT_NAME, handler);
    return () => window.removeEventListener(ROBOT_VOICE_LEVEL_EVENT_NAME, handler);
  }
}

export const robotVoiceSync = new RobotVoiceSyncController();
