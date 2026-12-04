/**
 * Centralized Security Self-Monitoring & Threat Telemetry Engine
 *
 * Continuously records, redacts, and analyzes backend security events across
 * authentication, authorization, rate limiting, payload validation, SSRF/sandbox
 * defenses, prompt-injection detection, and self-healing recovery actions.
 *
 * Security invariants:
 * - Never stores or logs raw credentials, Bearer tokens, API keys, or PII secrets.
 * - Bounded ring-buffer memory so telemetry can never cause unbounded heap growth.
 * - Emits structured anomaly alerts when burst thresholds (e.g., auth brute-force or
 *   repeated SSRF/injection attempts) are crossed within a sliding window.
 */

import crypto from 'node:crypto';
import { redactSensitiveExecutionText } from '../sandbox/security';

export type SecurityEventSeverity = 'low' | 'medium' | 'high' | 'critical';

export type SecurityEventType =
  | 'auth_failure'
  | 'authz_denied'
  | 'rate_limit_exceeded'
  | 'payload_rejected'
  | 'ssrf_blocked'
  | 'prompt_injection_detected'
  | 'sandbox_violation'
  | 'provider_failure'
  | 'circuit_breaker_trip'
  | 'self_healing_action'
  | 'anomaly_detected';

export type RemediationStatus = 'blocked' | 'mitigated' | 'recovered' | 'degraded' | 'observed';

export interface SecurityEvent {
  eventId: string;
  timestamp: string;
  type: SecurityEventType;
  severity: SecurityEventSeverity;
  service: string;
  detectionSource: string;
  correlationId?: string;
  actorHash?: string;
  endpoint?: string;
  remediationStatus: RemediationStatus;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface SecurityAnomalyAlert {
  alertId: string;
  timestamp: string;
  rule: string;
  severity: SecurityEventSeverity;
  actorHash?: string;
  eventCount: number;
  windowMs: number;
  summary: string;
}

export interface SecurityMonitorSnapshot {
  generatedAt: string;
  totalEventsRecorded: number;
  bufferedEvents: number;
  countsByType: Record<string, number>;
  countsBySeverity: Record<SecurityEventSeverity, number>;
  activeAlerts: SecurityAnomalyAlert[];
  recentEvents: SecurityEvent[];
}

const MAX_BUFFERED_EVENTS = 400;
const MAX_BUFFERED_ALERTS = 100;
const ANOMALY_WINDOW_MS = 60_000;
const AUTH_FAILURE_BURST_THRESHOLD = 8;
const RATE_LIMIT_BURST_THRESHOLD = 10;
const INJECTION_BURST_THRESHOLD = 4;

/**
 * Redacts credentials, tokens, emails, and secret-shaped strings from any log/error text.
 */
export function redactSecurityText(input: unknown, maxLength = 320): string {
  const raw = typeof input === 'string' ? input : input instanceof Error ? input.message : String(input ?? '');
  const baseRedacted = redactSensitiveExecutionText(raw)
    .replace(/guest_v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, 'guest_v1.[REDACTED]')
    .replace(/appr_[A-Za-z0-9_-]{8,}/g, 'appr_[REDACTED]')
    .replace(/whsec_[A-Za-z0-9_-]{8,}/g, 'whsec_[REDACTED]')
    .replace(/whout_[A-Za-z0-9_-]{8,}/g, 'whout_[REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_JWT]')
    .replace(/(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+(@)/gi, '$1[REDACTED]$2')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]')
    .replace(/\s+/g, ' ')
    .trim();

  if (baseRedacted.length <= maxLength) {
    return baseRedacted;
  }
  return `${baseRedacted.slice(0, maxLength - 3)}...`;
}

/**
 * One-way pseudonymous actor hash for correlating abuse bursts without storing raw IPs or UIDs in telemetry.
 */
export function hashSecurityActor(actor?: string): string | undefined {
  const clean = (actor || '').trim();
  if (!clean) return undefined;
  return crypto.createHash('sha256').update(`deku-sec-actor:${clean}`).digest('hex').slice(0, 16);
}

function sanitizeMetadata(
  raw?: Record<string, unknown>,
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 12) break;
    if (/token|secret|password|authorization|cookie|api[-_]?key|credential/i.test(k)) {
      out[k] = '[REDACTED]';
      count++;
      continue;
    }
    if (typeof v === 'string') {
      out[k] = redactSecurityText(v, 140);
      count++;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
      count++;
    } else if (typeof v === 'boolean') {
      out[k] = v;
      count++;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

class SecurityMonitorEngine {
  private events: SecurityEvent[] = [];
  private alerts: SecurityAnomalyAlert[] = [];
  private totalRecorded = 0;
  private countsByType: Record<string, number> = {};
  private countsBySeverity: Record<SecurityEventSeverity, number> = {
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };
  /** Sliding window buckets keyed by `${type}:${actorHash || 'global'}` -> epoch ms timestamps */
  private burstWindows = new Map<string, number[]>();

  public record(input: {
    type: SecurityEventType;
    severity: SecurityEventSeverity;
    service: string;
    detectionSource: string;
    remediationStatus: RemediationStatus;
    summary: string;
    correlationId?: string;
    actor?: string;
    endpoint?: string;
    metadata?: Record<string, unknown>;
  }): SecurityEvent {
    const now = Date.now();
    const actorHash = hashSecurityActor(input.actor);
    const event: SecurityEvent = {
      eventId: `sec_${now}_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date(now).toISOString(),
      type: input.type,
      severity: input.severity,
      service: input.service.slice(0, 80),
      detectionSource: input.detectionSource.slice(0, 80),
      ...(input.correlationId ? { correlationId: input.correlationId.slice(0, 120) } : {}),
      ...(actorHash ? { actorHash } : {}),
      ...(input.endpoint ? { endpoint: input.endpoint.slice(0, 140) } : {}),
      remediationStatus: input.remediationStatus,
      summary: redactSecurityText(input.summary, 260),
      metadata: sanitizeMetadata(input.metadata),
    };

    this.events.unshift(event);
    if (this.events.length > MAX_BUFFERED_EVENTS) {
      this.events.length = MAX_BUFFERED_EVENTS;
    }

    this.totalRecorded += 1;
    this.countsByType[event.type] = (this.countsByType[event.type] || 0) + 1;
    this.countsBySeverity[event.severity] += 1;

    if (event.severity === 'high' || event.severity === 'critical') {
      console.warn('[security-monitor]', JSON.stringify({
        eventId: event.eventId,
        type: event.type,
        severity: event.severity,
        service: event.service,
        endpoint: event.endpoint,
        correlationId: event.correlationId,
        remediationStatus: event.remediationStatus,
        summary: event.summary,
      }));
    }

    this.evaluateBurstAnomaly(event, now);
    return event;
  }

  private evaluateBurstAnomaly(event: SecurityEvent, now: number): void {
    const threshold =
      event.type === 'auth_failure' || event.type === 'authz_denied'
        ? AUTH_FAILURE_BURST_THRESHOLD
        : event.type === 'rate_limit_exceeded'
          ? RATE_LIMIT_BURST_THRESHOLD
          : event.type === 'prompt_injection_detected' ||
              event.type === 'ssrf_blocked' ||
              event.type === 'sandbox_violation'
            ? INJECTION_BURST_THRESHOLD
            : 0;

    if (threshold <= 0) return;

    const bucketKey = `${event.type}:${event.actorHash || 'global'}`;
    const existing = (this.burstWindows.get(bucketKey) || []).filter(
      (ts) => now - ts <= ANOMALY_WINDOW_MS,
    );
    existing.push(now);
    this.burstWindows.set(bucketKey, existing);

    // Bounded window map cleanup to prevent unbounded growth under distributed attacks
    if (this.burstWindows.size > 500) {
      this.pruneStaleWindows(now);
    }

    if (existing.length === threshold) {
      const alert: SecurityAnomalyAlert = {
        alertId: `alrt_${now}_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date(now).toISOString(),
        rule: `${event.type}_burst`,
        severity: event.type === 'ssrf_blocked' || event.type === 'sandbox_violation' ? 'critical' : 'high',
        actorHash: event.actorHash,
        eventCount: existing.length,
        windowMs: ANOMALY_WINDOW_MS,
        summary: `Burst anomaly detected: ${existing.length} '${event.type}' events within ${Math.round(ANOMALY_WINDOW_MS / 1000)}s.`,
      };
      this.alerts.unshift(alert);
      if (this.alerts.length > MAX_BUFFERED_ALERTS) {
        this.alerts.length = MAX_BUFFERED_ALERTS;
      }
      console.warn('[security-anomaly]', JSON.stringify(alert));
    }
  }

  public pruneStaleWindows(now = Date.now()): number {
    let pruned = 0;
    for (const [key, timestamps] of this.burstWindows.entries()) {
      const active = timestamps.filter((ts) => now - ts <= ANOMALY_WINDOW_MS);
      if (active.length === 0) {
        this.burstWindows.delete(key);
        pruned++;
      } else {
        this.burstWindows.set(key, active);
      }
    }
    return pruned;
  }

  public getSnapshot(recentLimit = 25): SecurityMonitorSnapshot {
    const safeLimit = Math.max(0, Math.min(100, recentLimit));
    return {
      generatedAt: new Date().toISOString(),
      totalEventsRecorded: this.totalRecorded,
      bufferedEvents: this.events.length,
      countsByType: { ...this.countsByType },
      countsBySeverity: { ...this.countsBySeverity },
      activeAlerts: this.alerts.slice(0, 20),
      recentEvents: this.events.slice(0, safeLimit),
    };
  }

  public getRecentEvents(limit = 50): SecurityEvent[] {
    return this.events.slice(0, Math.max(0, Math.min(MAX_BUFFERED_EVENTS, limit)));
  }

  public getAlerts(limit = 20): SecurityAnomalyAlert[] {
    return this.alerts.slice(0, Math.max(0, Math.min(MAX_BUFFERED_ALERTS, limit)));
  }

  public reset(): void {
    this.events = [];
    this.alerts = [];
    this.totalRecorded = 0;
    this.countsByType = {};
    this.countsBySeverity = { low: 0, medium: 0, high: 0, critical: 0 };
    this.burstWindows.clear();
  }
}

export const securityMonitor = new SecurityMonitorEngine();
