import {
  measurePerformanceSnapshot,
  trimAllManagedCaches,
  type PerformanceMeasurementSnapshot,
} from './performanceEngine';
import { observability } from './observability';

export const DEFAULT_HEALTH_CHECK_INTERVAL_MS = 60_000;
export const DEFAULT_PERFORMANCE_CHECK_INTERVAL_MS = 30_000;
const HEALTH_CHECK_TIMEOUT_MS = 6_000;
const HEALTH_FAILURES_BEFORE_DEGRADED = 3;
const HEALTH_ENDPOINTS = ['/api/health', '/.netlify/functions/health'] as const;

type RecoveryMonitorOptions = {
  healthIntervalMs?: number;
  performanceIntervalMs?: number;
  fetchHealth?: (signal: AbortSignal) => Promise<Response>;
  onPerformanceDegraded?: (degraded: boolean) => void;
};

/**
 * A conservative trigger: estimated heap values are not used to force a profile change.
 * Long-task degradation is based on new tasks since the previous sample, not historical maxima.
 */
export function isPerformancePressureDetected(
  current: PerformanceMeasurementSnapshot,
  previous?: PerformanceMeasurementSnapshot,
): boolean {
  const measuredHeapPressure =
    !current.memory.isEstimatedHeap && current.memory.heapUtilizationPercent >= 85;
  const newLongTasks = Math.max(0, current.longTasks.count - (previous?.longTasks.count ?? current.longTasks.count));
  const severeNewLongTask =
    newLongTasks > 0 && current.longTasks.lastTaskDurationMs >= 250;
  const burstOfLongTasks = newLongTasks >= 5;
  return measuredHeapPressure || severeNewLongTask || burstOfLongTasks;
}

async function parseHealthResponse(
  response: Response,
): Promise<{ healthy: boolean; isHtmlFallback: boolean; status: number }> {
  const status = response.status || 0;
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
  const isHtmlContentType = contentType.includes('text/html');

  let payload: { ok?: boolean } | null = null;
  if (!isHtmlContentType) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (response.ok && payload?.ok === true) {
    return { healthy: true, isHtmlFallback: false, status };
  }

  return {
    healthy: false,
    isHtmlFallback: response.ok && isHtmlContentType,
    status,
  };
}

export function startRecoveryMonitoring(options: RecoveryMonitorOptions = {}): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const healthIntervalMs = Math.max(10_000, options.healthIntervalMs ?? DEFAULT_HEALTH_CHECK_INTERVAL_MS);
  const performanceIntervalMs = Math.max(10_000, options.performanceIntervalMs ?? DEFAULT_PERFORMANCE_CHECK_INTERVAL_MS);
  let stopped = false;
  let healthCheckInFlight = false;
  let activeHealthController: AbortController | null = null;
  let consecutiveHealthFailures = 0;
  let backendDegraded = false;
  let staticHtmlFallbackDetected = false;
  let performanceDegraded = false;
  let healthyPerformanceSamples = 0;
  let previousSnapshot: PerformanceMeasurementSnapshot | undefined;

  const log = (level: 'info' | 'warning' | 'error', category: string, message: string, details?: Record<string, unknown>) => {
    observability.log({ level, category, message, details });
  };

  const setPerformanceDegraded = (next: boolean) => {
    if (performanceDegraded === next) return;
    performanceDegraded = next;
    if (next) trimAllManagedCaches(0.5);
    options.onPerformanceDegraded?.(next);
    window.dispatchEvent(new CustomEvent('cue:recovery-performance', { detail: { degraded: next } }));
    log('warning', 'recovery', next ? 'Adaptive performance protection enabled.' : 'Adaptive performance protection cleared.');
  };

  const probeHealthEndpoints = async (
    signal: AbortSignal,
  ): Promise<{ healthy: boolean; isHtmlFallback: boolean; status: number }> => {
    if (options.fetchHealth) {
      const response = await options.fetchHealth(signal);
      return parseHealthResponse(response);
    }

    let lastResult = { healthy: false, isHtmlFallback: false, status: 0 };
    for (const endpoint of HEALTH_ENDPOINTS) {
      const response = await fetch(endpoint, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        signal,
      });
      const result = await parseHealthResponse(response);
      if (result.healthy) return result;
      lastResult = result;
      // Only try fallback endpoint if the primary route returned 404 or SPA HTML fallback
      if (result.status !== 404 && !result.isHtmlFallback) {
        break;
      }
    }
    return lastResult;
  };

  const checkHealth = async () => {
    if (
      stopped ||
      healthCheckInFlight ||
      staticHtmlFallbackDetected ||
      navigator.onLine === false ||
      document.visibilityState === 'hidden'
    ) {
      return;
    }
    healthCheckInFlight = true;
    const controller = new AbortController();
    activeHealthController = controller;
    const timeout = window.setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT_MS);
    try {
      const result = await probeHealthEndpoints(controller.signal);
      if (stopped) return;

      if (result.healthy) {
        consecutiveHealthFailures = 0;
        if (backendDegraded) {
          backendDegraded = false;
          window.dispatchEvent(new CustomEvent('cue:recovery-health', { detail: { degraded: false } }));
          log('info', 'recovery', 'Backend health probe recovered.');
        }
        return;
      }

      // If the host serves SPA HTML for health paths (static preview or proxy interstitial),
      // stop treating it as a runtime error.
      if (result.isHtmlFallback) {
        staticHtmlFallbackDetected = true;
        consecutiveHealthFailures = 0;
        return;
      }

      throw new Error(`Health probe returned ${result.status || 'invalid response'}`);
    } catch (error) {
      if (stopped) return;
      consecutiveHealthFailures++;
      if (!backendDegraded && consecutiveHealthFailures >= HEALTH_FAILURES_BEFORE_DEGRADED) {
        backendDegraded = true;
        window.dispatchEvent(
          new CustomEvent('cue:recovery-health', {
            detail: { degraded: true, failureCount: consecutiveHealthFailures },
          }),
        );
        log('warning', 'recovery', 'Backend health probe temporarily unavailable; waiting for service recovery.', {
          failureCount: consecutiveHealthFailures,
          aborted: controller.signal.aborted,
          errorType: error instanceof Error ? error.name : typeof error,
        });
      }
    } finally {
      window.clearTimeout(timeout);
      if (activeHealthController === controller) activeHealthController = null;
      healthCheckInFlight = false;
    }
  };

  const samplePerformance = () => {
    if (stopped || document.visibilityState === 'hidden') return;
    try {
      const snapshot = measurePerformanceSnapshot();
      if (isPerformancePressureDetected(snapshot, previousSnapshot)) {
        healthyPerformanceSamples = 0;
        setPerformanceDegraded(true);
      } else if (performanceDegraded) {
        healthyPerformanceSamples++;
        if (healthyPerformanceSamples >= 3) {
          healthyPerformanceSamples = 0;
          setPerformanceDegraded(false);
        }
      }
      previousSnapshot = snapshot;
    } catch {
      // Monitoring must never destabilize the application it is protecting.
    }
  };

  const onError = (event?: ErrorEvent) => {
    const msg =
      event?.message ||
      (event?.error instanceof Error ? event.error.message : '') ||
      '';
    if (
      msg.includes('ResizeObserver loop completed with undelivered notifications') ||
      msg.includes('ResizeObserver loop limit exceeded')
    ) {
      event?.preventDefault?.();
      return;
    }
    log('error', 'ui-recovery', 'A browser runtime error was reported.');
  };
  const onUnhandledRejection = (event?: PromiseRejectionEvent) => {
    const reasonMsg =
      event?.reason instanceof Error
        ? event.reason.message
        : typeof event?.reason === 'string'
          ? event.reason
          : '';
    if (
      reasonMsg.includes('controls.start() should only be called after a component has mounted') ||
      reasonMsg.includes('Failed to register a ServiceWorker') ||
      reasonMsg.includes('The script resource is behind a redirect')
    ) {
      event?.preventDefault?.();
      return;
    }
    log('error', 'ui-recovery', 'An unhandled asynchronous error was reported.');
  };
  const onOffline = () => {
    log('warning', 'network', 'The browser reported that the network is offline.');
  };
  const onOnline = () => {
    log('info', 'network', 'The browser reported that the network is online again.');
    staticHtmlFallbackDetected = false;
    void checkHealth();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && backendDegraded) {
      void checkHealth();
    }
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onUnhandledRejection);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisibilityChange);
  const healthTimer = window.setInterval(() => void checkHealth(), healthIntervalMs);
  const performanceTimer = window.setInterval(samplePerformance, performanceIntervalMs);
  void checkHealth();
  samplePerformance();

  return () => {
    stopped = true;
    activeHealthController?.abort();
    window.clearInterval(healthTimer);
    window.clearInterval(performanceTimer);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onUnhandledRejection);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
