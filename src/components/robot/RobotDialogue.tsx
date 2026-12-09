import React, { useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTypewriter } from '@/hooks/useTypewriter';
import type { RobotPhase } from '@/lib/robot/types';
import type { WelcomeGreeting } from '@/lib/robot/greeting';
import { cn } from '@/lib/utils';

export interface RobotDialogueProps {
  phase: RobotPhase;
  welcomeActive: boolean;
  greeting: WelcomeGreeting | null;
  statusText: string | null;
  statusTone?: 'neutral' | 'success' | 'error';
  onWelcomeTyped?: () => void;
}

/**
 * One reserved "voice line" beneath the robot. It shows the personalized wake
 * greeting once, then doubles as the honest lifecycle status line so the page
 * never jumps when the greeting retires.
 */
export const RobotDialogue = React.memo(function RobotDialogue({
  phase,
  welcomeActive,
  greeting,
  statusText,
  statusTone = 'neutral',
  onWelcomeTyped,
}: RobotDialogueProps) {
  const reducedMotion = useReducedMotion();
  const targetLines = useMemo(() => greeting?.lines || [], [greeting]);
  const typed = useTypewriter(targetLines, {
    active: welcomeActive && Boolean(greeting),
    reducedMotion: Boolean(reducedMotion),
    onComplete: onWelcomeTyped,
  });

  const showGreeting = welcomeActive && greeting;
  const showStatus = !showGreeting && Boolean(statusText) && phase !== 'IDLE';

  return (
    <div
      className="flex min-h-[58px] w-full items-start justify-center px-2 pt-1"
      data-testid="deku-robot-dialogue"
    >
      <AnimatePresence mode="wait" initial={false}>
        {showGreeting ? (
          <motion.div
            key="welcome"
            initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="max-w-md space-y-0.5 text-center"
            aria-live="polite"
          >
            {typed.lines.map((line, index) => (
              <p
                key={index}
                className={cn(
                  index === 0
                    ? 'text-[15px] font-semibold tracking-tight text-foreground sm:text-base'
                    : 'text-xs leading-5 text-muted-foreground sm:text-[13px]',
                )}
              >
                {line}
                {index === typed.lines.length - 1 && typed.isTyping ? (
                  <span className="ml-0.5 inline-block h-[0.95em] w-[2px] translate-y-[2px] animate-pulse bg-foreground/70" />
                ) : null}
              </p>
            ))}
          </motion.div>
        ) : showStatus ? (
          <motion.p
            key={statusText}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -3 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="max-w-md text-center text-xs leading-5 text-muted-foreground sm:text-[13px]"
            data-tone={statusTone}
            role="status"
            aria-live="polite"
          >
            <span
              className={cn(
                'inline-block h-1.5 w-1.5 rounded-full mr-1.5 align-middle',
                statusTone === 'success'
                  ? 'bg-emerald-500'
                  : statusTone === 'error'
                    ? 'bg-red-500'
                    : 'bg-foreground/50',
              )}
            />
            {statusText}
          </motion.p>
        ) : (
          <span key="empty" aria-hidden="true" />
        )}
      </AnimatePresence>
    </div>
  );
});
