/**
 * Controlled Self-Healing & Automatic Recovery Engine
 *
 * Provides deterministic, safe automated recovery for transient backend failures:
 * - Failure classification (transient/recoverable vs. auth/validation/critical non-recoverable)
 * - Bounded retries with exponential backoff + jitter
 * - Coordinated circuit-breaker tracking across AI and external service dependencies
 * - Automatic stale in-memory state cleanup
 * - Structured incident logging via securityMonitor & recoveryTelemetry
 *
 * Hard safety invariants:
 * - NEVER disables authentication, authorization, rate limiting, or security checks.
 * - NEVER modifies security rules or deletes user data to recover from errors.
 * - Fails fast on 400/401/403/404/422 validation or security rejections without retry amplification.
 */

import {
  geminiCircuitBreaker,
  globalStreamingCircuitBreaker,
  openRouterCircuitBreaker,
  StreamingCircuitBreaker,
  type CircuitBreakerMetrics,
} from '../circuitBreaker';
import { recoveryTelemetry } from '../recoveryTelemetry';
import { redactSecurityText, securityMonitor } from './securityMonitor';

export type FailureClass =
  | 'transient_network'
  | 'rate_limited'
  | 'upstream_outage'
  | 'timeout'
  | 'auth_or_permission'
  | 'client_validation'
  | 'critical_internal';

export interface FailureClassification {
  failureClass: FailureClass;
  retryable: boolean;
  tripsCircuitBreaker: boolean;
  statusCode?: number;
}

export interface SelfHealingRetryOptions<T> {
  service: string;
  operation: string;
  correlationId?: string;
  circuitBreaker?: StreamingCircuitBreaker;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  fallback?: (lastError: unknown) => Promise<T> | T;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface SelfHealingExecutionResult<T> {
  value: T;
  attempts: number;
  recovered: boolean;
  usedFallback: boolean;
}

export interface ServiceHealthSummary {
  status: 'healthy' | 'degraded' | 'unhealthy';
  checkedAt: string;
  circuitBreakers: CircuitBreakerMetrics[];
  recentRecoveryEvents: ReturnType<typeof recoveryTelemetry.getRecent>;
  securitySummary: {
    totalEventsRecorded: number;
    highOrCriticalEvents: number;
    activeAlertCount: number;
  };
}

/**
 * Classifies an error to decide whether automatic retry / circuit tripping is safe.
 */
export function classifyFailure(err: unknown): FailureClassification {
  const anyErr = err as any;
  const status = Number(anyErr?.status || anyErr?.statusCode || anyErr?.response?.status || 0) || undefined;
  const code = String(anyErr?.code || '').toUpperCase();
  const message = String(anyErr?.message || err || '').toLowerCase();

  // Never retry authentication, authorization, or client input errors
  if (status === 401 || status === 403 || code === 'UNAUTHENTICATED' || code === 'FORBIDDEN' || code === 'PERMISSION_DENIED') {
    return { failureClass: 'auth_or_permission', retryable: false, tripsCircuitBreaker: false, statusCode: status };
  }
  if (
    status === 400 ||
    status === 404 ||
    status === 405 ||
    status === 409 ||
    status === 413 ||
    status === 422 ||
    code === 'BAD_REQUEST' ||
    code === 'INVALID_PAYLOAD' ||
    code === 'PAYLOAD_TOO_LARGE'
  ) {
    return { failureClass: 'client_validation', retryable: false, tripsCircuitBreaker: false, statusCode: status };
  }

  // Rate limits are retryable with backoff and can degrade upstream availability
  if (status === 429 || message.includes('429') || message.includes('rate limit') || message.includes('resource_exhausted')) {
    return { failureClass: 'rate_limited', retryable: true, tripsCircuitBreaker: true, statusCode: 429 };
  }

  // Timeouts
  if (
    status === 408 ||
    status === 504 ||
    code === 'ETIMEDOUT' ||
    code === 'ABORT_ERR' ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    message.includes('deadline exceeded')
  ) {
    return { failureClass: 'timeout', retryable: true, tripsCircuitBreaker: true, statusCode: status || 504 };
  }

  // Transient network failures
  if (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EPIPE' ||
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('socket hang up')
  ) {
    return { failureClass: 'transient_network', retryable: true, tripsCircuitBreaker: true, statusCode: status || 503 };
  }

  // Upstream 5xx server outages
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    message.includes('503') ||
    message.includes('unavailable') ||
    message.includes('overloaded')
  ) {
    return { failureClass: 'upstream_outage', retryable: true, tripsCircuitBreaker: true, statusCode: status || 503 };
  }

  return { failureClass: 'critical_internal', retryable: false, tripsCircuitBreaker: false, statusCode: status || 500 };
}

/**
 * Computes bounded exponential backoff delay with +/- 25% jitter to prevent thundering herds.
 */
export function computeJitteredBackoffMs(attempt: number, baseDelayMs = 200, maxDelayMs = 4000): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitterFactor = 0.75 + Math.random() * 0.5;
  return Math.max(10, Math.round(exp * jitterFactor));
}

class SelfHealingEngine {
  private customBreakers = new Map<string, StreamingCircuitBreaker>();
  private cleanupHooks = new Map<string, () => number | void>();

  public getOrCreateBreaker(
    serviceName: string,
    options?: { failureThreshold?: number; resetTimeoutMs?: number; halfOpenSuccessThreshold?: number },
  ): StreamingCircuitBreaker {
    const key = serviceName.trim().toLowerCase();
    const existing = this.customBreakers.get(key);
    if (existing) return existing;
    const created = new StreamingCircuitBreaker({
      serviceName,
      failureThreshold: options?.failureThreshold ?? 3,
      resetTimeoutMs: options?.resetTimeoutMs ?? 30_000,
      halfOpenSuccessThreshold: options?.halfOpenSuccessThreshold ?? 2,
    });
    this.customBreakers.set(key, created);
    return created;
  }

  public registerCleanupHook(name: string, fn: () => number | void): void {
    this.cleanupHooks.set(name, fn);
  }

  /**
   * Runs registered stale-state cleanup tasks (cache eviction, expired window pruning).
   */
  public runMaintenanceSweep(): { hooksExecuted: number; itemsPruned: number } {
    let itemsPruned = securityMonitor.pruneStaleWindows();
    let hooksExecuted = 1;
    for (const [, hook] of this.cleanupHooks) {
      try {
        const res = hook();
        if (typeof res === 'number' && Number.isFinite(res)) {
          itemsPruned += res;
        }
        hooksExecuted++;
      } catch {
        // Non-fatal maintenance error
      }
    }
    return { hooksExecuted, itemsPruned };
  }

  /**
   * Executes an async operation with circuit-breaker gating, bounded jittered retry on
   * recoverable errors, optional controlled fallback, and full self-monitoring telemetry.
   */
  public async executeWithSelfHealing<T>(
    fn: (attempt: number) => Promise<T>,
    options: SelfHealingRetryOptions<T>,
  ): Promise<SelfHealingExecutionResult<T>> {
    const maxAttempts = Math.min(5, Math.max(1, options.maxAttempts ?? 3));
    const baseDelayMs = Math.max(10, options.baseDelayMs ?? 150);
    const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 3000);
    const sleep = options.sleepImpl ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const breaker = options.circuitBreaker;

    if (breaker && !breaker.canAttempt()) {
      const openErr = Object.assign(
        new Error(`${options.service} circuit breaker is OPEN; failing fast to protect system stability.`),
        { code: 'CIRCUIT_OPEN', statusCode: 503 },
      );
      securityMonitor.record({
        type: 'circuit_breaker_trip',
        severity: 'high',
        service: options.service,
        detectionSource: 'self_healing_engine',
        correlationId: options.correlationId,
        remediationStatus: options.fallback ? 'degraded' : 'blocked',
        summary: `Circuit breaker OPEN for ${options.service}.${options.operation}`,
      });
      if (options.fallback) {
        const fallbackValue = await options.fallback(openErr);
        return { value: fallbackValue, attempts: 0, recovered: true, usedFallback: true };
      }
      throw openErr;
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const value = await fn(attempt);
        const wasDegraded = breaker?.getState() === 'HALF_OPEN' || attempt > 1;
        breaker?.recordSuccess();
        if (wasDegraded) {
          securityMonitor.record({
            type: 'self_healing_action',
            severity: 'low',
            service: options.service,
            detectionSource: 'self_healing_engine',
            correlationId: options.correlationId,
            remediationStatus: 'recovered',
            summary: `Recovered ${options.service}.${options.operation} on attempt ${attempt}/${maxAttempts}.`,
            metadata: { attempts: attempt },
          });
          recoveryTelemetry.record({
            component: options.service.toLowerCase().includes('openrouter') ? 'openrouter' : 'gemini',
            action: 'provider_recovered',
            outcome: 'success',
            requestId: options.correlationId,
          });
        }
        return {
          value,
          attempts: attempt,
          recovered: attempt > 1,
          usedFallback: false,
        };
      } catch (err) {
        lastError = err;
        const classification = classifyFailure(err);

        if (breaker && classification.tripsCircuitBreaker) {
          const prevState = breaker.getState();
          breaker.recordFailure(err);
          const nextState = breaker.getState();
          if (prevState !== 'OPEN' && nextState === 'OPEN') {
            securityMonitor.record({
              type: 'circuit_breaker_trip',
              severity: 'high',
              service: options.service,
              detectionSource: 'self_healing_engine',
              correlationId: options.correlationId,
              remediationStatus: 'mitigated',
              summary: `Circuit breaker tripped to OPEN for ${options.service} after repeated ${classification.failureClass} failures.`,
              metadata: { failureClass: classification.failureClass },
            });
            recoveryTelemetry.record({
              component: options.service.toLowerCase().includes('openrouter') ? 'openrouter' : 'gemini',
              action: 'circuit_open',
              outcome: 'degraded',
              statusCode: classification.statusCode,
              requestId: options.correlationId,
            });
          }
        }

        // Fail fast for non-retryable security, validation, or critical logic errors
        if (!classification.retryable || attempt >= maxAttempts) {
          securityMonitor.record({
            type: 'provider_failure',
            severity: classification.retryable ? 'medium' : 'high',
            service: options.service,
            detectionSource: 'self_healing_engine',
            correlationId: options.correlationId,
            remediationStatus: options.fallback && classification.retryable ? 'degraded' : 'observed',
            summary: `${options.service}.${options.operation} failed (${classification.failureClass}): ${redactSecurityText(err, 160)}`,
            metadata: {
              attempts: attempt,
              retryable: classification.retryable,
              failureClass: classification.failureClass,
            },
          });

          if (options.fallback && classification.retryable) {
            const fallbackValue = await options.fallback(err);
            return { value: fallbackValue, attempts: attempt, recovered: true, usedFallback: true };
          }
          throw err;
        }

        const delayMs = computeJitteredBackoffMs(attempt, baseDelayMs, maxDelayMs);
        await sleep(delayMs);
      }
    }

    throw lastError;
  }

  public getHealthSummary(): ServiceHealthSummary {
    const breakers: CircuitBreakerMetrics[] = [
      geminiCircuitBreaker.getMetrics(),
      openRouterCircuitBreaker.getMetrics(),
      globalStreamingCircuitBreaker.getMetrics(),
      ...Array.from(this.customBreakers.values()).map((b) => b.getMetrics()),
    ];

    const openCount = breakers.filter((b) => b.state === 'OPEN').length;
    const halfOpenCount = breakers.filter((b) => b.state === 'HALF_OPEN').length;
    const secSnap = securityMonitor.getSnapshot(0);
    const highOrCriticalEvents =
      (secSnap.countsBySeverity.high || 0) + (secSnap.countsBySeverity.critical || 0);

    const status: ServiceHealthSummary['status'] =
      openCount >= 2 ? 'unhealthy' : openCount > 0 || halfOpenCount > 0 ? 'degraded' : 'healthy';

    return {
      status,
      checkedAt: new Date().toISOString(),
      circuitBreakers: breakers,
      recentRecoveryEvents: recoveryTelemetry.getRecent(10),
      securitySummary: {
        totalEventsRecorded: secSnap.totalEventsRecorded,
        highOrCriticalEvents,
        activeAlertCount: secSnap.activeAlerts.length,
      },
    };
  }
}

export const selfHealingEngine = new SelfHealingEngine();
