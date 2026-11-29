import React from 'react';
import { cn } from '@/lib/utils';

export interface DynamicVoiceWaveformProps {
  isListening: boolean;
  waveformBars?: number[];
  audioLevel?: number;
  isVideoSearchTriggerActive?: boolean;
  silenceTimeoutSeconds?: number;
  className?: string;
}

const DEFAULT_BAR_COUNT = 16;
const IDLE_BAR_WEIGHTS = [
  0.22, 0.3, 0.42, 0.56, 0.68, 0.82, 0.94, 1.0,
  1.0, 0.94, 0.82, 0.68, 0.56, 0.42, 0.3, 0.22,
];

/**
 * Dynamic Web Audio API waveform animation rendered inside `.manus-input-container`
 * while voice listening is active to visualize real-time microphone input levels.
 */
export function DynamicVoiceWaveform({
  isListening,
  waveformBars,
  audioLevel = 0,
  isVideoSearchTriggerActive = false,
  silenceTimeoutSeconds,
  className,
}: DynamicVoiceWaveformProps) {
  if (!isListening) return null;

  const bars =
    waveformBars && waveformBars.length > 0
      ? waveformBars
      : Array.from({ length: DEFAULT_BAR_COUNT }, (_, idx) => {
          const weight = IDLE_BAR_WEIGHTS[idx % IDLE_BAR_WEIGHTS.length];
          return audioLevel > 0.02 ? Math.min(1, audioLevel * weight) : 0;
        });

  const hasLiveSignal = bars.some((b) => b > 0.03) || audioLevel > 0.04;
  const isSpeaking = audioLevel > 0.06 || bars.some((b) => b > 0.14);

  return (
    <div
      data-testid="manus-input-waveform"
      data-live-signal={hasLiveSignal ? 'true' : 'false'}
      data-speaking={isSpeaking ? 'true' : 'false'}
      data-video-search-trigger={isVideoSearchTriggerActive ? 'true' : 'false'}
      role="status"
      aria-live="off"
      aria-label={
        isVideoSearchTriggerActive
          ? 'Video search voice waveform active'
          : 'Live microphone input waveform'
      }
      className={cn(
        'manus-input-waveform flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-xl border border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#141414] text-[#000000] dark:text-[#FFFFFF] select-none w-full',
        className
      )}
    >
      <div className="manus-input-waveform__bars flex items-center justify-center gap-[3px] h-5 flex-1 min-w-0" aria-hidden="true">
        {bars.map((level, idx) => {
          const clamped = Math.min(1, Math.max(0, Number(level) || 0));
          const scaleY = hasLiveSignal
            ? Number((0.18 + clamped * 0.82).toFixed(3))
            : Number((0.2 + IDLE_BAR_WEIGHTS[idx % IDLE_BAR_WEIGHTS.length] * 0.25).toFixed(3));
          const opacity = hasLiveSignal
            ? Number((0.38 + clamped * 0.62).toFixed(2))
            : 0.45;
          return (
            <span
              key={idx}
              data-waveform-bar={idx}
              className="manus-input-waveform__bar"
              style={
                hasLiveSignal
                  ? {
                      transform: `scaleY(${scaleY})`,
                      opacity,
                    }
                  : {
                      animationDelay: `${(idx % 8) * -110}ms`,
                    }
              }
            />
          );
        })}
      </div>

      {isVideoSearchTriggerActive && (
        <span
          data-testid="manus-waveform-video-badge"
          className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] shrink-0"
        >
          Video Search{silenceTimeoutSeconds ? ` · ${silenceTimeoutSeconds}s` : ''}
        </span>
      )}
    </div>
  );
}
