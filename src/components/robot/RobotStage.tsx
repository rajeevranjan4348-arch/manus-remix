import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { RobotHead } from 'robot-heads';
import type { RobotPhase, RobotVisualState } from '@/lib/robot/types';
import { cn } from '@/lib/utils';
import '@/robot-stage.css';

type RobotHeadProps = React.ComponentProps<typeof RobotHead>;

export interface RobotStageProps {
  phase: RobotPhase;
  visual: RobotVisualState;
  /** Props forwarded to the unchanged robot-heads renderer. */
  robotProps: Omit<RobotHeadProps, 'state'>;
  statusText?: string | null;
  statusTone?: 'neutral' | 'success' | 'error';
  showStatus?: boolean;
  entrance?: boolean;
  className?: string;
}

function FxLayer({ phase }: { phase: RobotPhase }) {
  switch (phase) {
    case 'THINKING':
      return (
        <div className="deku-robot-stage__fx deku-robot-stage__fx--thinking" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} style={{ ['--i' as any]: i }} />
          ))}
        </div>
      );
    case 'SEARCHING':
      return (
        <div className="deku-robot-stage__fx deku-robot-stage__fx--searching" aria-hidden="true">
          <div className="deku-robot-radar" />
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} style={{ ['--i' as any]: i }} />
          ))}
        </div>
      );
    case 'GENERATING':
      return (
        <div className="deku-robot-stage__fx deku-robot-stage__fx--generating" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span key={i} style={{ ['--i' as any]: i }} />
          ))}
        </div>
      );
    case 'SUCCESS':
      return (
        <div className="deku-robot-stage__fx deku-robot-stage__fx--success" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <span key={i} style={{ ['--i' as any]: i }} />
          ))}
        </div>
      );
    case 'ERROR':
      return (
        <div className="deku-robot-stage__fx deku-robot-stage__fx--error" aria-hidden="true">
          <span style={{ ['--i' as any]: 0 }} />
          <span style={{ ['--i' as any]: 1 }} />
        </div>
      );
    case 'LISTENING':
    case 'SPEAKING':
      return (
        <div
          className={cn(
            'deku-robot-stage__fx',
            phase === 'LISTENING' ? 'deku-robot-stage__fx--listening' : 'deku-robot-stage__fx--speaking',
          )}
          aria-hidden="true"
        >
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <span key={i} style={{ ['--i' as any]: i }} />
          ))}
        </div>
      );
    default:
      return null;
  }
}

/**
 * Presentation shell around the existing Deku robot. The renderer, shape,
 * theme and animation behaviour stay untouched; this only adds contextual
 * particles, glow and an accessible status line.
 */
export const RobotStage = React.memo(function RobotStage({
  phase,
  visual,
  robotProps,
  statusText,
  statusTone = 'neutral',
  showStatus = true,
  entrance = true,
  className,
}: RobotStageProps) {
  const reducedMotion = useReducedMotion();
  const animatedEntrance = entrance && !reducedMotion;

  return (
    <div className={cn('deku-robot-stage flex-col', className)} data-robot-phase={phase} data-robot-state={visual}>
      <motion.div
        className="deku-robot-stage relative items-center justify-center"
        initial={animatedEntrance ? { opacity: 0, y: 14, scale: 0.92 } : false}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={
          animatedEntrance
            ? { type: 'spring', stiffness: 140, damping: 18, mass: 0.9 }
            : { duration: 0 }
        }
      >
        <div className="deku-robot-stage__glow" aria-hidden="true" />
        <FxLayer phase={phase} />
        <RobotHead {...robotProps} state={visual} className={cn('deku-robot-stage__canvas', robotProps.className)} />
      </motion.div>
      {showStatus && statusText ? (
        <p
          className="deku-robot-stage__status"
          data-tone={statusTone}
          role="status"
          aria-live="polite"
        >
          {statusText}
        </p>
      ) : null}
    </div>
  );
});
