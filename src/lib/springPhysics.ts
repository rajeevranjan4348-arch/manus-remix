/**
 * Damped Harmonic Oscillator Spring Physics Engine for Chat Transitions
 *
 * Pure, framework-agnostic spring utilities that compute physically accurate
 * underdamped and critically-damped curves for 60Hz/90Hz/120Hz displays,
 * generating smooth CSS `linear(...)` easing strings and organic stagger delays
 * with zero layout-thrashing side effects.
 */

export interface SpringConfig {
  /** Spring stiffness / tension (k) */
  stiffness: number;
  /** Viscous damping coefficient (c) */
  damping: number;
  /** Oscillating mass (m) */
  mass: number;
  /** Initial velocity in normalized units/sec */
  velocity?: number;
}

export interface SpringSamplePoint {
  /** Normalized time in [0, 1] */
  t: number;
  /** Spring displacement where 0 = start and 1 = resting target */
  value: number;
}

export interface ChatSpringPreset {
  name: string;
  config: SpringConfig;
  durationMs: number;
  fallbackBezier: string;
}

export const CHAT_SPRING_PRESETS = {
  /** Crisp, fluid user/assistant bubble arrival with gentle physical rebound */
  messageEnter: {
    name: 'messageEnter',
    config: { stiffness: 320, damping: 24, mass: 0.92, velocity: 0 },
    durationMs: 380,
    fallbackBezier: 'cubic-bezier(0.22, 1.24, 0.34, 1)',
  },
  /** Silky critically-damped glide for newly streamed markdown blocks & list items */
  streamBlock: {
    name: 'streamBlock',
    config: { stiffness: 280, damping: 29, mass: 0.9, velocity: 0 },
    durationMs: 260,
    fallbackBezier: 'cubic-bezier(0.2, 1.04, 0.32, 1)',
  },
  /** Subtle, calm settling motion when SSE streaming completes and actions reveal */
  streamSettle: {
    name: 'streamSettle',
    config: { stiffness: 260, damping: 26, mass: 0.95, velocity: 0 },
    durationMs: 320,
    fallbackBezier: 'cubic-bezier(0.22, 1.08, 0.36, 1)',
  },
  /** Snappy micro-interaction spring for hover lifts, action chips, and typing lead-in */
  microInteraction: {
    name: 'microInteraction',
    config: { stiffness: 420, damping: 28, mass: 0.85, velocity: 0 },
    durationMs: 220,
    fallbackBezier: 'cubic-bezier(0.22, 1.18, 0.36, 1)',
  },
} as const satisfies Record<string, ChatSpringPreset>;

/**
 * Evaluates a damped harmonic oscillator at time `seconds` (from 0 -> target 1).
 * Handles underdamped (zeta < 1), critically damped (zeta === 1), and overdamped (zeta > 1).
 */
export function evaluateSpringAtTime(seconds: number, config: SpringConfig): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;

  const stiffness = Math.max(1, config.stiffness);
  const damping = Math.max(0.1, config.damping);
  const mass = Math.max(0.05, config.mass);
  const v0 = Number.isFinite(config.velocity ?? 0) ? (config.velocity ?? 0) : 0;

  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const x0 = -1; // Start at -1 relative to resting target 0, then map 1 + x(t)

  let displacement: number;
  if (zeta < 0.999) {
    // Underdamped spring: smooth overshoot and decay
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const envelope = Math.exp(-zeta * omega0 * seconds);
    const sinCoeff = (v0 + zeta * omega0 * x0) / omegaD;
    displacement = envelope * (x0 * Math.cos(omegaD * seconds) + sinCoeff * Math.sin(omegaD * seconds));
  } else if (zeta <= 1.001) {
    // Critically damped: fastest settle without overshoot
    const envelope = Math.exp(-omega0 * seconds);
    displacement = envelope * (x0 + (v0 + omega0 * x0) * seconds);
  } else {
    // Overdamped: smooth exponential settle
    const root = omega0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -omega0 * zeta + root;
    const r2 = -omega0 * zeta - root;
    const c2 = (v0 - r1 * x0) / (r2 - r1);
    const c1 = x0 - c2;
    displacement = c1 * Math.exp(r1 * seconds) + c2 * Math.exp(r2 * seconds);
  }

  return 1 + displacement;
}

/**
 * Samples a spring preset over `durationMs` into normalized [0, 1] points.
 */
export function sampleSpringCurve(
  config: SpringConfig,
  durationMs: number,
  steps = 24
): SpringSamplePoint[] {
  const safeSteps = Math.max(4, Math.min(64, Math.floor(steps)));
  const safeDurationSec = Math.max(0.05, durationMs / 1000);
  const points: SpringSamplePoint[] = [];

  for (let i = 0; i <= safeSteps; i++) {
    const t = i / safeSteps;
    const raw = i === 0 ? 0 : i === safeSteps ? 1 : evaluateSpringAtTime(t * safeDurationSec, config);
    points.push({
      t: Number(t.toFixed(4)),
      value: Number(raw.toFixed(4)),
    });
  }

  return points;
}

/**
 * Converts a spring configuration into a CSS `linear(...)` timing function string
 * suitable for modern Chromium/Safari/Firefox compositor-driven animations.
 */
export function generateCssSpringLinear(
  config: SpringConfig,
  durationMs: number,
  steps = 20
): string {
  const samples = sampleSpringCurve(config, durationMs, steps);
  const formatted = samples.map((pt, idx) => {
    if (idx === 0) return '0';
    if (idx === samples.length - 1) return '1';
    return String(Number(pt.value.toFixed(3)));
  });
  return `linear(${formatted.join(', ')})`;
}

/**
 * Classifies active typewriter/SSE stream velocity into a visual micro-interaction cadence
 * so the streaming caret and breathing rhythm adapt naturally to live token flow.
 */
export type StreamCadenceState = 'idle' | 'paused' | 'steady' | 'burst';

export function resolveStreamCadenceState(input: {
  isActivelyStreaming: boolean;
  remainingChars: number;
  isInPunctuationPause: boolean;
}): StreamCadenceState {
  if (!input.isActivelyStreaming) return 'idle';
  if (input.isInPunctuationPause && input.remainingChars <= 42) return 'paused';
  if (input.remainingChars >= 28) return 'burst';
  return 'steady';
}
