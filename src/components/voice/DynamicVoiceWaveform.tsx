import React, { useEffect, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import {
  buildOscilloscopeWavePoints,
  computeVocalEnergyLevel,
  DEFAULT_WAVEFORM_HISTORY_LENGTH,
  pushWaveformHistorySample,
  smoothWaveformBars,
} from '@/lib/voiceWaveformEngine';

export interface DynamicVoiceWaveformProps {
  isListening: boolean;
  waveformBars?: number[];
  audioLevel?: number;
  isVideoSearchTriggerActive?: boolean;
  silenceTimeoutSeconds?: number;
  className?: string;
}

const DEFAULT_BAR_COUNT = 24;
const IDLE_BAR_WEIGHTS = [
  0.18, 0.24, 0.32, 0.42, 0.52, 0.64, 0.76, 0.86, 0.94, 0.98, 1.0, 1.0,
  1.0, 1.0, 0.98, 0.94, 0.86, 0.76, 0.64, 0.52, 0.42, 0.32, 0.24, 0.18,
];

function drawRoundedBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

/**
 * Real-time Web Audio API waveform visualization rendered inside `.manus-input-container`
 * while voice listening is active. Combines a high-DPI 60/120fps scrolling amplitude +
 * live oscilloscope canvas with lightweight accessible fallback bars.
 */
export function DynamicVoiceWaveform({
  isListening,
  waveformBars,
  audioLevel = 0,
  isVideoSearchTriggerActive = false,
  silenceTimeoutSeconds,
  className,
}: DynamicVoiceWaveformProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const normalizedBars = useMemo(() => {
    if (waveformBars && waveformBars.length > 0) {
      return waveformBars;
    }
    return Array.from({ length: DEFAULT_BAR_COUNT }, (_, idx) => {
      const weight = IDLE_BAR_WEIGHTS[idx % IDLE_BAR_WEIGHTS.length];
      return audioLevel > 0.02 ? Math.min(1, audioLevel * weight) : 0;
    });
  }, [waveformBars, audioLevel]);

  const vocalMetrics = useMemo(
    () => computeVocalEnergyLevel(normalizedBars, audioLevel),
    [normalizedBars, audioLevel]
  );

  // Refs read by the 60/120fps canvas loop without restarting effects on every audio frame
  const targetBarsRef = useRef<number[]>(normalizedBars);
  const smoothBarsRef = useRef<number[]>(normalizedBars);
  const historyRef = useRef<number[]>(
    Array.from({ length: DEFAULT_WAVEFORM_HISTORY_LENGTH }, () => 0)
  );
  const energyRef = useRef(vocalMetrics);
  const phaseRef = useRef(0);
  const lastHistoryPushRef = useRef(0);

  useEffect(() => {
    targetBarsRef.current = normalizedBars;
    energyRef.current = vocalMetrics;
  }, [normalizedBars, vocalMetrics]);

  // Reset rolling history cleanly whenever a new listening session starts
  useEffect(() => {
    if (!isListening) {
      historyRef.current = Array.from({ length: DEFAULT_WAVEFORM_HISTORY_LENGTH }, () => 0);
      smoothBarsRef.current = Array.from({ length: DEFAULT_BAR_COUNT }, () => 0);
      phaseRef.current = 0;
      lastHistoryPushRef.current = 0;
    }
  }, [isListening]);

  // High-DPI real-time canvas rendering loop
  useEffect(() => {
    if (!isListening) return;
    const canvas = canvasRef.current;
    const host = containerRef.current;
    if (!canvas || !host || typeof window === 'undefined') return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let logicalWidth = 240;
    let logicalHeight = 28;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      logicalWidth = Math.max(120, Math.round(rect.width || 240));
      logicalHeight = Math.max(24, Math.round(rect.height || 28));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const nextWidth = Math.round(logicalWidth * dpr);
      const nextHeight = Math.round(logicalHeight * dpr);
      if (canvas.width !== nextWidth || canvas.height !== nextHeight) {
        canvas.width = nextWidth;
        canvas.height = nextHeight;
      }
    };

    resizeCanvas();
    let resizeRafId: number | null = null;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (resizeRafId !== null) cancelAnimationFrame(resizeRafId);
            resizeRafId = requestAnimationFrame(() => {
              resizeRafId = null;
              resizeCanvas();
            });
          })
        : null;
    resizeObserver?.observe(canvas);

    let rafId: number | null = null;
    let cachedInkColor = window.getComputedStyle(host).color || '#000000';
    let lastColorCheck = 0;

    const drawFrame = (timestamp: number) => {
      if (!ctx) return;
      if (document.visibilityState === 'hidden') {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }

      const target = targetBarsRef.current;
      const metrics = energyRef.current;

      // Smooth current bars with fast attack & organic release
      const smoothed = smoothWaveformBars(smoothBarsRef.current, target, {
        attack: metrics.isSpeaking ? 0.58 : 0.32,
        release: 0.2,
      });
      smoothBarsRef.current = smoothed;

      // Push rolling amplitude history sample every ~48ms for fluid horizontal waveform scroll
      if (!prefersReducedMotion && timestamp - lastHistoryPushRef.current >= 48) {
        lastHistoryPushRef.current = timestamp;
        const instantSample = metrics.hasLiveSignal
          ? Math.min(1, metrics.energy * 0.8 + metrics.peak * 0.35)
          : 0.06 + Math.abs(Math.sin(timestamp * 0.0022)) * 0.08;
        historyRef.current = pushWaveformHistorySample(
          historyRef.current,
          instantSample,
          DEFAULT_WAVEFORM_HISTORY_LENGTH
        );
      }

      phaseRef.current += metrics.isSpeaking ? 0.16 : 0.045;

      if (timestamp - lastColorCheck >= 250) {
        lastColorCheck = timestamp;
        cachedInkColor = window.getComputedStyle(host).color || '#000000';
      }
      const inkColor = cachedInkColor;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, logicalWidth, logicalHeight);

      const midY = logicalHeight / 2;
      const history = historyRef.current;
      const totalCols = history.length;
      const colSlot = logicalWidth / totalCols;
      const barWidth = Math.max(2, Math.min(3.2, colSlot * 0.56));

      // Subtle center baseline rail
      ctx.fillStyle = inkColor;
      ctx.globalAlpha = metrics.isSpeaking ? 0.14 : 0.09;
      ctx.fillRect(0, midY - 0.5, logicalWidth, 1);

      // Layer 1: Real-time rolling + frequency-reactive mirrored waveform bars
      for (let i = 0; i < totalCols; i++) {
        const progress = i / Math.max(1, totalCols - 1);
        const edgeTaper = 0.32 + Math.sin(Math.PI * progress) * 0.68;
        const histAmp = history[i] ?? 0;
        const barIdx =
          smoothed.length > 0
            ? Math.min(smoothed.length - 1, Math.floor(progress * smoothed.length))
            : 0;
        const liveBand = smoothed[barIdx] ?? 0;

        // Blend scrolling history trail with live frequency reactivity (newest bars on right react strongest)
        const recencyWeight = 0.35 + progress * 0.65;
        const idleBreath =
          0.14 +
          (prefersReducedMotion
            ? 0.08
            : Math.sin(phaseRef.current + i * 0.32) * 0.06 + 0.06);
        const combined = metrics.hasLiveSignal
          ? Math.min(1, (histAmp * 0.58 + liveBand * 0.52 * recencyWeight) * edgeTaper + 0.1)
          : idleBreath * edgeTaper;

        const barHeight = Math.max(3, combined * (logicalHeight - 3));
        const x = i * colSlot + (colSlot - barWidth) / 2;
        const y = midY - barHeight / 2;

        ctx.globalAlpha = metrics.isSpeaking
          ? Math.min(0.95, 0.28 + combined * 0.72)
          : Math.min(0.55, 0.22 + combined * 0.45);
        ctx.fillStyle = inkColor;
        drawRoundedBar(ctx, x, y, barWidth, barHeight, barWidth / 2);
      }

      // Layer 2: Crisp live oscilloscope wave ribbon when user is actively speaking
      if (metrics.isSpeaking && !prefersReducedMotion) {
        const wavePoints = buildOscilloscopeWavePoints(
          smoothed,
          logicalWidth,
          logicalHeight,
          phaseRef.current,
          metrics.energy
        );
        if (wavePoints.length > 2) {
          ctx.beginPath();
          ctx.moveTo(wavePoints[0].x, wavePoints[0].y);
          for (let i = 1; i < wavePoints.length - 1; i++) {
            const xc = (wavePoints[i].x + wavePoints[i + 1].x) / 2;
            const yc = (wavePoints[i].y + wavePoints[i + 1].y) / 2;
            ctx.quadraticCurveTo(wavePoints[i].x, wavePoints[i].y, xc, yc);
          }
          const last = wavePoints[wavePoints.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.strokeStyle = inkColor;
          ctx.lineWidth = 1.5;
          ctx.lineCap = 'round';
          ctx.globalAlpha = 0.68;
          ctx.stroke();
        }
      }

      ctx.restore();

      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
      }
      resizeObserver?.disconnect();
    };
  }, [isListening]);

  if (!isListening) return null;

  const { hasLiveSignal, isSpeaking, energy } = vocalMetrics;
  const levelPercent = Math.round(energy * 100);

  return (
    <div
      ref={containerRef}
      data-testid="manus-input-waveform"
      data-waveform-mode="realtime-canvas"
      data-live-signal={hasLiveSignal ? 'true' : 'false'}
      data-speaking={isSpeaking ? 'true' : 'false'}
      data-video-search-trigger={isVideoSearchTriggerActive ? 'true' : 'false'}
      role="status"
      aria-live="off"
      aria-label={
        isVideoSearchTriggerActive
          ? 'Video search voice waveform active'
          : isSpeaking
            ? 'Speaking — live microphone waveform active'
            : 'Listening — live microphone input waveform'
      }
      className={cn(
        'manus-input-waveform flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-xl border border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#FAFAFA] dark:bg-[#141414] text-[#000000] dark:text-[#FFFFFF] select-none w-full',
        className
      )}
    >
      {/* Left compact unboxed state label */}
      <div className="flex items-center gap-1.5 shrink-0 text-[11px] leading-none">
        <span
          data-testid="manus-waveform-state-label"
          className={cn(
            'font-medium whitespace-nowrap transition-opacity duration-150',
            isSpeaking
              ? 'text-[#000000] dark:text-[#FFFFFF] opacity-100'
              : 'text-[#666666] dark:text-[#AAAAAA] opacity-85'
          )}
        >
          {isSpeaking ? 'Speaking' : 'Listening'}
        </span>
        <span
          aria-hidden="true"
          className="text-[#CCCCCC] dark:text-[#444444] hidden sm:inline"
        >
          ·
        </span>
        <span
          data-testid="manus-waveform-level"
          className="font-mono text-[10px] tabular-nums text-[#777777] dark:text-[#999999] hidden sm:inline w-7 text-right"
        >
          {levelPercent}%
        </span>
      </div>

      {/* Center real-time high-DPI scrolling waveform canvas + accessible fallback bars */}
      <div className="relative flex-1 min-w-0 h-7 flex items-center">
        <canvas
          ref={canvasRef}
          data-testid="manus-waveform-canvas"
          aria-hidden="true"
          className="manus-input-waveform__canvas w-full h-full block"
        />

        {/* Lightweight semantic fallback bars for non-canvas/test environments & reduced-motion */}
        <div
          className="manus-input-waveform__bars sr-only"
          aria-hidden="true"
        >
          {normalizedBars.slice(0, 16).map((level, idx) => {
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
                    ? { transform: `scaleY(${scaleY})`, opacity }
                    : { animationDelay: `${(idx % 8) * -110}ms` }
                }
              />
            );
          })}
        </div>
      </div>

      {isVideoSearchTriggerActive && (
        <span
          data-testid="manus-waveform-video-badge"
          className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] shrink-0 whitespace-nowrap"
        >
          Video Search{silenceTimeoutSeconds ? ` · ${silenceTimeoutSeconds}s` : ''}
        </span>
      )}
    </div>
  );
}
