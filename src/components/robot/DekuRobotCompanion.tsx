import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RobotHead } from 'robot-heads';
import type { RobotHeadState } from '@/lib/robotAnimationEngine';
import {
  resolveExpressionForState,
  type RobotExpressionName,
  type RobotLifecycleState,
} from '@/lib/robotStateMachine';
import { robotVoiceSync } from '@/lib/robotVoiceSync';
import type { WelcomeGreetingResult } from '@/lib/robotPersonality';
import { cn } from '@/lib/utils';

export interface DekuRobotCompanionProps {
  variant: 'hero' | 'topbar';
  lifecycleState: RobotLifecycleState;
  expression: RobotExpressionName;
  headState: RobotHeadState;
  shape: any;
  size: number;
  color?: string;
  trimColor?: string;
  screenColor?: string;
  speed?: number;
  paused?: boolean;
  interactive?: boolean;
  antenna?: boolean;
  floorShadow?: boolean;
  seed?: number;
  ariaLabel?: string;
  dataHeroRobotShape?: string;
  dataRobotState?: string;
  robotClassName?: string;
  /** Optional welcome greeting shown smoothly beneath the hero robot */
  welcomeGreeting?: WelcomeGreetingResult;
  /** Optional contextual status text synchronized to active lifecycle states */
  statusText?: string | null;
  /** True when the welcome entrance typing sequence should animate */
  animateWelcomeTyping?: boolean;
  /** Suppress greeting/status overlay (e.g. while India clock easter egg is shown) */
  hideCaption?: boolean;
  /** Unique key per completed task so celebration sparkles fire only once */
  celebrationKey?: string | number | null;
}

function prefersReducedMotionOrLite(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  const perf = document.documentElement.getAttribute('data-perf-mode');
  return perf === 'ultra-lite' || perf === 'saver';
}

/**
 * Pure renderer for the enhanced Deku AI animated robot companion.
 * Wraps the existing `<RobotHead />` verbatim to preserve 100% visual identity
 * while layering GPU-composited emotional animations, particles, scan beam,
 * audio-synced voice waves, smooth pointer tracking, and personalized greeting.
 */
export const DekuRobotCompanion: React.FC<DekuRobotCompanionProps> = React.memo(
  ({
    variant,
    lifecycleState,
    expression,
    headState,
    shape,
    size,
    color,
    trimColor,
    screenColor,
    speed = 1,
    paused = false,
    interactive = true,
    antenna = true,
    floorShadow = true,
    seed = 0.3,
    ariaLabel,
    dataHeroRobotShape,
    dataRobotState,
    robotClassName,
    welcomeGreeting,
    statusText,
    animateWelcomeTyping = false,
    hideCaption = false,
    celebrationKey,
  }) => {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const rafEyeRef = useRef<number | null>(null);

    const exprCfg = useMemo(
      () => resolveExpressionForState(lifecycleState, expression),
      [lifecycleState, expression]
    );

    // Smooth typewriter reveal for the personalized welcome headline (hero only)
    const targetHeadline = welcomeGreeting?.headline || '';
    const [typedHeadline, setTypedHeadline] = useState<string>(() =>
      animateWelcomeTyping ? '' : targetHeadline
    );
    const [typingComplete, setTypingComplete] = useState<boolean>(!animateWelcomeTyping);

    useEffect(() => {
      if (variant !== 'hero' || !targetHeadline) {
        setTypedHeadline(targetHeadline);
        setTypingComplete(true);
        return;
      }

      if (!animateWelcomeTyping || prefersReducedMotionOrLite() || paused) {
        setTypedHeadline(targetHeadline);
        setTypingComplete(true);
        return;
      }

      let index = 0;
      let cancelled = false;
      setTypedHeadline('');
      setTypingComplete(false);

      const step = () => {
        if (cancelled) return;
        index += 1;
        setTypedHeadline(targetHeadline.slice(0, index));
        if (index >= targetHeadline.length) {
          setTypingComplete(true);
          return;
        }
        timerId = window.setTimeout(step, 26);
      };

      let timerId = window.setTimeout(step, 280);
      return () => {
        cancelled = true;
        window.clearTimeout(timerId);
      };
    }, [variant, targetHeadline, animateWelcomeTyping, paused]);

    // Real-time audio amplitude sync via CSS custom property (0 React re-renders per frame)
    useEffect(() => {
      if (typeof window === 'undefined') return;
      const el = stageRef.current;
      if (!el) return;

      if (lifecycleState !== 'LISTENING' && lifecycleState !== 'SPEAKING') {
        el.style.setProperty('--deku-voice-level', '0');
        return;
      }

      const unsubscribe = robotVoiceSync.subscribeVoiceLevel((detail) => {
        const node = stageRef.current;
        if (!node) return;
        if (detail.source === 'idle') {
          node.style.setProperty('--deku-voice-level', '0');
        } else {
          node.style.setProperty('--deku-voice-level', detail.level.toFixed(3));
        }
      });

      return () => {
        unsubscribe();
        if (stageRef.current) {
          stageRef.current.style.setProperty('--deku-voice-level', '0');
        }
      };
    }, [lifecycleState]);

    // Subtle pointer eye-tracking parallax on desktop hero (GPU CSS vars, zero React re-renders)
    useEffect(() => {
      if (
        variant !== 'hero' ||
        paused ||
        !interactive ||
        typeof window === 'undefined' ||
        prefersReducedMotionOrLite()
      ) {
        return;
      }

      if (window.matchMedia?.('(pointer: coarse)').matches) {
        return;
      }

      const handlePointerMove = (event: PointerEvent) => {
        if (document.hidden || !stageRef.current) return;
        if (rafEyeRef.current !== null) return;

        const clientX = event.clientX;
        const clientY = event.clientY;

        rafEyeRef.current = window.requestAnimationFrame(() => {
          rafEyeRef.current = null;
          const node = stageRef.current;
          if (!node) return;
          const rect = node.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const dx = Math.max(-1, Math.min(1, (clientX - cx) / 360));
          const dy = Math.max(-1, Math.min(1, (clientY - cy) / 280));
          node.style.setProperty('--deku-eye-x', `${(dx * 3.5).toFixed(2)}px`);
          node.style.setProperty('--deku-eye-y', `${(dy * 2.5).toFixed(2)}px`);
          node.style.setProperty('--deku-head-rot', `${(dx * 2.2).toFixed(2)}deg`);
        });
      };

      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        if (rafEyeRef.current !== null) {
          window.cancelAnimationFrame(rafEyeRef.current);
          rafEyeRef.current = null;
        }
      };
    }, [variant, paused, interactive]);

    const isHero = variant === 'hero';
    const isActiveVoiceListening = lifecycleState === 'LISTENING';
    const isActiveVoiceSpeaking = lifecycleState === 'SPEAKING';
    const showThinkingParticles = !paused && exprCfg.hasParticles === 'thinking';
    const showSearchingFx = !paused && (exprCfg.hasScanBeam || exprCfg.hasParticles === 'searching');
    const showCelebrationBurst = !paused && exprCfg.hasParticles === 'celebration';
    const showWarningHalo = !paused && Boolean(exprCfg.hasWarningGlow);

    const activeStateClass = `manus-robot-state-${headState}`;

    const showHeroStatus = isHero && !hideCaption && Boolean(statusText);
    const showHeroWelcome =
      isHero &&
      !hideCaption &&
      !statusText &&
      Boolean(welcomeGreeting?.headline) &&
      (lifecycleState === 'WELCOME' || lifecycleState === 'IDLE');

    const showTopbarStatus =
      !isHero &&
      !hideCaption &&
      Boolean(statusText) &&
      lifecycleState !== 'IDLE' &&
      lifecycleState !== 'WELCOME';

    return (
      <div
        className={cn(
          'relative inline-flex items-center justify-center',
          isHero ? 'flex-col' : 'flex-row gap-2'
        )}
      >
        <div
          ref={stageRef}
          data-deku-robot-stage={variant}
          data-deku-lifecycle-state={lifecycleState}
          data-deku-expression={exprCfg.name}
          className={cn(
            'deku-robot-stage relative inline-flex items-center justify-center',
            isHero ? 'deku-robot-stage-hero' : 'deku-robot-stage-topbar',
            !paused && exprCfg.cssClass,
            !paused && activeStateClass
          )}
        >
          {/* Ambient state-reactive halo */}
          <span
            aria-hidden="true"
            className={cn(
              'deku-robot-ambient-glow pointer-events-none',
              showWarningHalo && 'deku-robot-ambient-glow-error',
              showCelebrationBurst && 'deku-robot-ambient-glow-success',
              showSearchingFx && 'deku-robot-ambient-glow-searching',
              isActiveVoiceListening && 'deku-robot-ambient-glow-listening',
              isActiveVoiceSpeaking && 'deku-robot-ambient-glow-speaking'
            )}
          />

          {/* Listening audio-reactive pulse rings */}
          {isActiveVoiceListening && !paused && (
            <span aria-hidden="true" className="deku-robot-listening-waves pointer-events-none">
              <span className="deku-robot-wave-ring deku-robot-wave-ring-1" />
              <span className="deku-robot-wave-ring deku-robot-wave-ring-2" />
            </span>
          )}

          {/* Subtle warning halo on real errors or offline */}
          {showWarningHalo && (
            <span aria-hidden="true" className="deku-robot-warning-halo pointer-events-none" />
          )}

          {/* Existing RobotHead preserved 100% */}
          <div className="deku-robot-head-motion relative z-[2] flex items-center justify-center">
            <RobotHead
              state={headState}
              shape={shape}
              size={size}
              {...(color ? { color } : {})}
              {...(trimColor ? { trimColor } : {})}
              {...(screenColor ? { screenColor } : {})}
              {...(isHero ? { speed, interactive, antenna, floorShadow, seed } : {})}
              paused={paused}
              aria-label={ariaLabel || `Deku AI robot assistant, ${headState}`}
              {...(dataHeroRobotShape ? { 'data-hero-robot-shape': dataHeroRobotShape } : {})}
              data-robot-state={dataRobotState ?? headState}
              className={robotClassName}
            />

            {/* Visor horizontal scan beam during searching / research */}
            {showSearchingFx && (
              <span aria-hidden="true" className="deku-robot-scan-beam pointer-events-none" />
            )}

            {/* Audio-synchronized speaking mouth/equalizer bars — unmounts immediately when speaking stops */}
            {isActiveVoiceSpeaking && !paused && (
              <span
                aria-hidden="true"
                data-testid="deku-robot-speaking-bars"
                className="deku-robot-speaking-bars pointer-events-none"
              >
                <span className="deku-robot-eq-bar deku-robot-eq-bar-1" />
                <span className="deku-robot-eq-bar deku-robot-eq-bar-2" />
                <span className="deku-robot-eq-bar deku-robot-eq-bar-3" />
                <span className="deku-robot-eq-bar deku-robot-eq-bar-4" />
                <span className="deku-robot-eq-bar deku-robot-eq-bar-5" />
              </span>
            )}
          </div>

          {/* Thinking floating particles */}
          {showThinkingParticles && (
            <span
              aria-hidden="true"
              data-testid="deku-robot-thinking-particles"
              className="deku-robot-thinking-particles pointer-events-none"
            >
              <span className="deku-robot-thought-dot deku-robot-thought-dot-1" />
              <span className="deku-robot-thought-dot deku-robot-thought-dot-2" />
              <span className="deku-robot-thought-dot deku-robot-thought-dot-3" />
            </span>
          )}

          {/* Searching orbiting research nodes */}
          {showSearchingFx && (
            <span
              aria-hidden="true"
              data-testid="deku-robot-search-particles"
              className="deku-robot-search-particles pointer-events-none"
            >
              <span className="deku-robot-search-dot deku-robot-search-dot-1" />
              <span className="deku-robot-search-dot deku-robot-search-dot-2" />
              <span className="deku-robot-search-dot deku-robot-search-dot-3" />
            </span>
          )}

          {/* One-shot celebration sparkle burst keyed by request completion */}
          {showCelebrationBurst && (
            <span
              key={`celebrate-${celebrationKey ?? 'once'}`}
              aria-hidden="true"
              data-testid="deku-robot-celebration-burst"
              className="deku-robot-celebration-burst pointer-events-none"
            >
              <span className="deku-robot-spark deku-robot-spark-1" />
              <span className="deku-robot-spark deku-robot-spark-2" />
              <span className="deku-robot-spark deku-robot-spark-3" />
              <span className="deku-robot-spark deku-robot-spark-4" />
              <span className="deku-robot-spark deku-robot-spark-5" />
              <span className="deku-robot-spark deku-robot-spark-6" />
            </span>
          )}
        </div>

        {/* Hero personalized greeting & contextual status caption (fixed compact height to prevent layout shift) */}
        {isHero && !hideCaption && (
          <div
            className="mt-2 min-h-[38px] max-w-md px-3 text-center flex flex-col items-center justify-center pointer-events-none select-none"
            aria-live="polite"
            aria-atomic="true"
          >
            {showHeroStatus ? (
              <p
                data-testid="deku-robot-status"
                className="deku-robot-caption-enter text-xs sm:text-[13px] font-medium tracking-[-0.01em] text-muted-foreground"
              >
                {statusText}
              </p>
            ) : showHeroWelcome ? (
              <div data-testid="deku-robot-greeting" className="deku-robot-caption-enter space-y-0.5">
                <p className="text-[13px] sm:text-sm font-medium tracking-[-0.015em] text-foreground/90 leading-snug">
                  {typedHeadline}
                </p>
                {welcomeGreeting?.subline && (
                  <p
                    className={cn(
                      'text-[11px] sm:text-xs text-muted-foreground/85 leading-snug transition-opacity duration-300',
                      typingComplete ? 'opacity-100' : 'opacity-0'
                    )}
                  >
                    {welcomeGreeting.subline}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Topbar compact synchronized state status (appears beside centered robot on sm+ without altering topbar height) */}
        {showTopbarStatus && (
          <span
            data-testid="deku-robot-topbar-status"
            aria-live="polite"
            className="deku-robot-caption-enter hidden sm:inline-block max-w-[170px] truncate text-[11px] font-medium tracking-[-0.01em] text-muted-foreground pointer-events-none select-none"
          >
            {statusText}
          </span>
        )}
      </div>
    );
  }
);

DekuRobotCompanion.displayName = 'DekuRobotCompanion';
