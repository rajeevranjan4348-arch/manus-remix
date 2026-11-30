/**
 * Real-Time Voice Waveform Signal Processing & Canvas Geometry Engine
 *
 * Pure, deterministic helpers that power the 60/90/120fps real-time waveform
 * visualization inside `.manus-input-container` when the user is speaking.
 */

export const DEFAULT_WAVEFORM_HISTORY_LENGTH = 48;
export const DEFAULT_SMOOTHING_ATTACK = 0.54;
export const DEFAULT_SMOOTHING_RELEASE = 0.22;
export const SPEAKING_ENERGY_THRESHOLD = 0.06;
export const LIVE_SIGNAL_THRESHOLD = 0.03;

export interface VocalEnergyMetrics {
  energy: number;
  peak: number;
  isSpeaking: boolean;
  hasLiveSignal: boolean;
}

export interface WavePoint {
  x: number;
  y: number;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Applies asymmetric attack/release exponential smoothing to waveform bar values
 * so vocal transients punch instantly while pauses decay organically.
 */
export function smoothWaveformBars(
  previousBars: readonly number[],
  targetBars: readonly number[],
  options?: { attack?: number; release?: number }
): number[] {
  const attack = clampUnit(options?.attack ?? DEFAULT_SMOOTHING_ATTACK);
  const release = clampUnit(options?.release ?? DEFAULT_SMOOTHING_RELEASE);
  const len = targetBars.length;
  if (len === 0) return [];

  const next: number[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const prev = clampUnit(previousBars[i] ?? 0);
    const target = clampUnit(targetBars[i] ?? 0);
    const factor = target >= prev ? attack : release;
    const blended = prev + (target - prev) * factor;
    next[i] = Number(clampUnit(blended).toFixed(4));
  }
  return next;
}

/**
 * Appends the newest real-time microphone amplitude sample onto a bounded
 * rolling history buffer (oldest on left, newest on right).
 */
export function pushWaveformHistorySample(
  history: readonly number[],
  sampleAmplitude: number,
  maxSamples = DEFAULT_WAVEFORM_HISTORY_LENGTH
): number[] {
  const safeMax = Math.max(8, Math.floor(maxSamples));
  const clamped = Number(clampUnit(sampleAmplitude).toFixed(4));

  if (history.length < safeMax) {
    const padded = Array.from(
      { length: Math.max(0, safeMax - history.length - 1) },
      () => 0
    );
    return [...padded, ...history.map(clampUnit), clamped];
  }

  return [...history.slice(history.length - safeMax + 1).map(clampUnit), clamped];
}

/**
 * Computes aggregate vocal energy, peak level, and speaking/live-signal flags
 * from the latest frequency bars and RMS audio level.
 */
export function computeVocalEnergyLevel(
  waveformBars: readonly number[],
  audioLevel = 0
): VocalEnergyMetrics {
  const safeAudio = clampUnit(audioLevel);
  let sum = 0;
  let peak = 0;

  for (let i = 0; i < waveformBars.length; i++) {
    const val = clampUnit(waveformBars[i] ?? 0);
    sum += val;
    if (val > peak) peak = val;
  }

  const avgBar = waveformBars.length > 0 ? sum / waveformBars.length : 0;
  const energy = Number(
    clampUnit(Math.max(safeAudio, avgBar * 0.72 + peak * 0.38)).toFixed(4)
  );
  const hasLiveSignal = peak > LIVE_SIGNAL_THRESHOLD || safeAudio > 0.04;
  const isSpeaking = energy >= SPEAKING_ENERGY_THRESHOLD || peak >= 0.14;

  return {
    energy,
    peak: Number(peak.toFixed(4)),
    isSpeaking,
    hasLiveSignal,
  };
}

/**
 * Builds smooth center-axis oscilloscope wave coordinates across a canvas
 * surface using real-time frequency bars modulated by vocal speaking energy.
 */
export function buildOscilloscopeWavePoints(
  bars: readonly number[],
  width: number,
  height: number,
  phaseRad: number,
  speakingEnergy: number
): WavePoint[] {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const midY = safeHeight / 2;
  const pointCount = Math.max(16, Math.min(48, bars.length > 0 ? bars.length * 2 : 32));
  const maxAmp = (safeHeight * 0.44) * Math.max(0.14, clampUnit(speakingEnergy));

  const points: WavePoint[] = new Array(pointCount);
  for (let i = 0; i < pointCount; i++) {
    const progress = i / (pointCount - 1);
    const x = progress * safeWidth;
    // Hann window tapers edges gracefully to zero at the left/right edges
    const edgeWindow = Math.sin(Math.PI * progress);
    const barIdx =
      bars.length > 0
        ? Math.min(bars.length - 1, Math.floor(progress * bars.length))
        : 0;
    const barSample = bars.length > 0 ? clampUnit(bars[barIdx] ?? 0) : 0.35;
    const carrier =
      Math.sin(progress * Math.PI * 5 + phaseRad) * 0.65 +
      Math.sin(progress * Math.PI * 11 - phaseRad * 1.45) * 0.35;
    const localAmp = maxAmp * (0.35 + barSample * 0.85) * edgeWindow;
    const y = midY + carrier * localAmp;
    points[i] = {
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
    };
  }
  return points;
}
