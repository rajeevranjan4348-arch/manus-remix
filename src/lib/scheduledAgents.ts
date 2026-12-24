/**
 * Scheduled Agents Manager for Deku AI
 *
 * Provides persistent background agent schedules (one-time & recurring),
 * intervals, timezones, next-run calculations, editing, pause/resume,
 * backend Feature 05 scheduler synchronization, and execution logging.
 */

import { auth, db } from './firebase';
import { doc, setDoc } from 'firebase/firestore';
import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';
import { observability } from './observability';

export type ScheduleFrequency =
  | 'once'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'custom_minutes';

export type ScheduledTaskStatus =
  | 'active'
  | 'paused'
  | 'executing'
  | 'completed'
  | 'error';

export type ScheduledTaskFilterCategory =
  | 'all'
  | 'upcoming'
  | 'active'
  | 'completed'
  | 'failed'
  | 'paused';

export interface ScheduledAgentTask {
  id: string;
  userId: string;
  title: string;
  prompt: string;
  frequency: ScheduleFrequency;
  intervalMinutes?: number;
  /** ISO date-time string for one-time schedules */
  runAt?: string;
  /** HH:MM wall-clock time for daily/weekly/monthly recurring schedules */
  timeOfDay?: string;
  /** 0=Sun..6=Sat for weekly schedules */
  dayOfWeek?: number;
  /** 1..28 for monthly schedules */
  dayOfMonth?: number;
  timezone: string;
  status: ScheduledTaskStatus;
  lastRunAt?: string;
  nextRunAt: string;
  executionCount: number;
  lastRunStatus?: 'dispatched' | 'skipped_condition' | 'failed';
  lastResultSummary?: string;
  createdAt: string;
  updatedAt?: string;
  serverScheduleId?: string;
}

export interface CreateScheduleParams {
  userId: string;
  title: string;
  prompt: string;
  frequency: ScheduleFrequency;
  intervalMinutes?: number;
  runAt?: string;
  timeOfDay?: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  timezone?: string;
  cronExpression?: string;
}

export interface UpdateScheduleParams {
  title?: string;
  prompt?: string;
  frequency?: ScheduleFrequency;
  intervalMinutes?: number;
  runAt?: string;
  timeOfDay?: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  timezone?: string;
}

const STORAGE_KEY = 'manus_scheduled_agents_v1';

export function isRecurringFrequency(frequency: ScheduleFrequency): boolean {
  return frequency !== 'once';
}

export function formatScheduleFrequencyLabel(task: Pick<ScheduledAgentTask, 'frequency' | 'intervalMinutes' | 'timeOfDay'>): string {
  switch (task.frequency) {
    case 'once':
      return 'One-time';
    case 'hourly':
      return 'Every hour';
    case 'daily':
      return task.timeOfDay ? `Daily at ${task.timeOfDay}` : 'Daily';
    case 'weekly':
      return task.timeOfDay ? `Weekly at ${task.timeOfDay}` : 'Weekly';
    case 'monthly':
      return task.timeOfDay ? `Monthly at ${task.timeOfDay}` : 'Monthly';
    case 'custom_minutes':
      return `Every ${Math.max(5, task.intervalMinutes || 60)} min`;
    default:
      return 'Recurring';
  }
}

export function matchesScheduleFilter(
  task: ScheduledAgentTask,
  filter: ScheduledTaskFilterCategory,
  nowMs = Date.now(),
): boolean {
  if (filter === 'all') return true;
  if (filter === 'failed') {
    return task.status === 'error' || task.lastRunStatus === 'failed';
  }
  if (filter === 'completed') {
    return task.status === 'completed' || (task.executionCount > 0 && task.status !== 'error');
  }
  if (filter === 'paused') {
    return task.status === 'paused';
  }
  if (filter === 'active') {
    return task.status === 'active' || task.status === 'executing';
  }
  if (filter === 'upcoming') {
    if (task.status !== 'active') return false;
    const nextMs = Date.parse(task.nextRunAt);
    return !Number.isNaN(nextMs) && nextMs >= nowMs;
  }
  return true;
}

function mapFrequencyToBackendKind(
  frequency: ScheduleFrequency,
  cronExpression?: string,
): 'once' | 'interval' | 'daily' | 'weekly' | 'monthly' | 'cron' {
  if (cronExpression) return 'cron';
  if (frequency === 'once') return 'once';
  if (frequency === 'daily') return 'daily';
  if (frequency === 'weekly') return 'weekly';
  if (frequency === 'monthly') return 'monthly';
  return 'interval';
}

function mapBackendKindToFrequency(kind: string, intervalMinutes?: number): ScheduleFrequency {
  if (kind === 'once') return 'once';
  if (kind === 'daily') return 'daily';
  if (kind === 'weekly') return 'weekly';
  if (kind === 'monthly') return 'monthly';
  if (kind === 'interval' && (!intervalMinutes || intervalMinutes === 60)) return 'hourly';
  return 'custom_minutes';
}

function computeNextRunFromTimeOfDay(
  frequency: 'daily' | 'weekly' | 'monthly',
  timeOfDay?: string,
  dayOfWeek?: number,
  dayOfMonth?: number,
): string | null {
  if (!timeOfDay || !/^\d{2}:\d{2}$/.test(timeOfDay)) return null;
  const [hoursStr, minutesStr] = timeOfDay.split(':');
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;

  const now = new Date();
  const candidate = new Date(now.getTime());
  candidate.setSeconds(0, 0);
  candidate.setHours(hours, minutes, 0, 0);

  if (frequency === 'daily') {
    if (candidate.getTime() <= now.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.toISOString();
  }

  if (frequency === 'weekly') {
    const targetDay = typeof dayOfWeek === 'number' && dayOfWeek >= 0 && dayOfWeek <= 6 ? dayOfWeek : now.getDay();
    let delta = (targetDay - candidate.getDay() + 7) % 7;
    if (delta === 0 && candidate.getTime() <= now.getTime()) {
      delta = 7;
    }
    candidate.setDate(candidate.getDate() + delta);
    return candidate.toISOString();
  }

  if (frequency === 'monthly') {
    const targetDate = typeof dayOfMonth === 'number' && dayOfMonth >= 1 && dayOfMonth <= 28 ? dayOfMonth : Math.min(28, now.getDate());
    candidate.setDate(targetDate);
    if (candidate.getTime() <= now.getTime()) {
      candidate.setMonth(candidate.getMonth() + 1);
      candidate.setDate(targetDate);
    }
    return candidate.toISOString();
  }

  return null;
}

class ScheduledAgentsService {
  private schedules = new Map<string, ScheduledAgentTask>();
  private timer: any = null;

  constructor() {
    this.loadFromStorage();
    this.startSchedulerLoop();
  }

  public getSchedules(userId?: string): ScheduledAgentTask[] {
    const list = Array.from(this.schedules.values()).sort((a, b) => {
      const aTime = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const bTime = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return bTime - aTime;
    });
    if (userId) {
      return list.filter((s) => s.userId === userId || s.userId === 'usr_manus_default');
    }
    return list;
  }

  public calculateNextRun(
    frequency: ScheduleFrequency,
    intervalMinutes = 60,
    options?: { runAt?: string; timeOfDay?: string; dayOfWeek?: number; dayOfMonth?: number },
  ): string {
    if (frequency === 'once' && options?.runAt) {
      const parsed = Date.parse(options.runAt);
      if (!Number.isNaN(parsed)) {
        return new Date(parsed).toISOString();
      }
    }

    if (
      (frequency === 'daily' || frequency === 'weekly' || frequency === 'monthly') &&
      options?.timeOfDay
    ) {
      const wallNext = computeNextRunFromTimeOfDay(
        frequency,
        options.timeOfDay,
        options.dayOfWeek,
        options.dayOfMonth,
      );
      if (wallNext) return wallNext;
    }

    const now = Date.now();
    let addMs = 60 * 60 * 1000;

    switch (frequency) {
      case 'once':
        addMs = 60 * 60 * 1000;
        break;
      case 'hourly':
        addMs = 60 * 60 * 1000;
        break;
      case 'daily':
        addMs = 24 * 60 * 60 * 1000;
        break;
      case 'weekly':
        addMs = 7 * 24 * 60 * 60 * 1000;
        break;
      case 'monthly':
        addMs = 30 * 24 * 60 * 60 * 1000;
        break;
      case 'custom_minutes':
        addMs = Math.max(5, intervalMinutes) * 60 * 1000;
        break;
    }

    return new Date(now + addMs).toISOString();
  }

  public async fetchServerSchedules(): Promise<{ ok: boolean; schedules?: any[]; error?: string }> {
    const authHeader = await getFirebaseAuthorizationHeader();
    if (!authHeader) return { ok: false, error: 'Authentication required.' };
    try {
      const res = await fetch('/api/scheduler/list', {
        headers: { Accept: 'application/json', Authorization: authHeader },
      });
      return await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Unable to fetch server schedules.' };
    }
  }

  public async syncFromServer(userId?: string): Promise<ScheduledAgentTask[]> {
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      const res = await this.fetchServerSchedules();
      if (res.ok && Array.isArray(res.schedules)) {
        let changed = false;
        for (const srv of res.schedules) {
          if (!srv?.scheduleId || srv.status === 'cancelled') continue;
          const existing = Array.from(this.schedules.values()).find(
            (item) => item.serverScheduleId === srv.scheduleId || item.id === srv.scheduleId,
          );
          const mappedStatus: ScheduledTaskStatus =
            srv.lastRunStatus === 'failed'
              ? 'error'
              : srv.status === 'paused'
                ? 'paused'
                : srv.status === 'completed'
                  ? 'completed'
                  : 'active';

          const merged: ScheduledAgentTask = {
            id: existing?.id || `sched_srv_${srv.scheduleId}`,
            userId: srv.userId || userId || 'usr_manus_default',
            title: srv.name || srv.taskTemplate?.title || 'Scheduled Task',
            prompt: srv.taskTemplate?.prompt || srv.description || srv.name || '',
            frequency: mapBackendKindToFrequency(srv.kind, srv.intervalMinutes),
            intervalMinutes: srv.intervalMinutes,
            runAt: srv.runAt,
            timeOfDay: srv.timeOfDay,
            dayOfWeek: srv.dayOfWeek,
            dayOfMonth: srv.dayOfMonth,
            timezone: srv.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
            status: mappedStatus,
            lastRunAt: srv.lastRunAt,
            nextRunAt: srv.nextRunAt || srv.runAt || existing?.nextRunAt || new Date().toISOString(),
            executionCount: typeof srv.runCount === 'number' ? srv.runCount : existing?.executionCount || 0,
            lastRunStatus: srv.lastRunStatus,
            lastResultSummary: existing?.lastResultSummary,
            createdAt: srv.createdAt || existing?.createdAt || new Date().toISOString(),
            updatedAt: srv.updatedAt || new Date().toISOString(),
            serverScheduleId: srv.scheduleId,
          };

          this.schedules.set(merged.id, merged);
          changed = true;
        }
        if (changed) {
          await this.persist();
        }
      }
    }
    return this.getSchedules(userId);
  }

  public async createSchedule(params: CreateScheduleParams): Promise<ScheduledAgentTask> {
    const tz = params.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const id = `sched_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();
    const nextRun = this.calculateNextRun(params.frequency, params.intervalMinutes, {
      runAt: params.runAt,
      timeOfDay: params.timeOfDay,
      dayOfWeek: params.dayOfWeek,
      dayOfMonth: params.dayOfMonth,
    });

    const schedule: ScheduledAgentTask = {
      id,
      userId: params.userId,
      title: params.title.trim(),
      prompt: params.prompt.trim(),
      frequency: params.frequency,
      intervalMinutes:
        params.frequency === 'hourly'
          ? 60
          : params.frequency === 'custom_minutes'
            ? Math.max(5, params.intervalMinutes || 30)
            : params.intervalMinutes,
      runAt: params.frequency === 'once' ? nextRun : params.runAt,
      timeOfDay: params.timeOfDay,
      dayOfWeek: params.dayOfWeek,
      dayOfMonth: params.dayOfMonth,
      timezone: tz,
      status: 'active',
      nextRunAt: nextRun,
      executionCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    // Persist to Feature 05 durable server scheduler when authenticated
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const authHeader = await getFirebaseAuthorizationHeader();
        if (authHeader) {
          const kind = mapFrequencyToBackendKind(params.frequency, params.cronExpression);
          const res = await fetch('/api/scheduler/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: authHeader },
            body: JSON.stringify({
              name: schedule.title,
              kind,
              timeZone: tz,
              runAt: kind === 'once' ? nextRun : undefined,
              timeOfDay: params.timeOfDay,
              dayOfWeek: params.dayOfWeek,
              dayOfMonth: params.dayOfMonth,
              intervalMinutes:
                kind === 'interval'
                  ? params.frequency === 'hourly'
                    ? 60
                    : Math.max(5, params.intervalMinutes || 60)
                  : undefined,
              cronExpression: params.cronExpression,
              taskTitle: schedule.title,
              taskPrompt: schedule.prompt,
            }),
          });
          if (res.ok) {
            const payload = await res.json().catch(() => ({}));
            if (payload.schedule?.scheduleId) {
              schedule.serverScheduleId = payload.schedule.scheduleId;
              if (payload.schedule.nextRunAt) schedule.nextRunAt = payload.schedule.nextRunAt;
            }
          }
        }
      } catch {}
    }

    this.schedules.set(id, schedule);
    await this.persist();
    return schedule;
  }

  public async updateSchedule(
    id: string,
    patch: UpdateScheduleParams,
  ): Promise<ScheduledAgentTask | null> {
    const existing = this.schedules.get(id);
    if (!existing) return null;

    const nextFrequency = patch.frequency ?? existing.frequency;
    const nextInterval =
      nextFrequency === 'hourly'
        ? 60
        : patch.intervalMinutes !== undefined
          ? Math.max(5, patch.intervalMinutes)
          : existing.intervalMinutes;
    const nextRunAtParam = patch.runAt !== undefined ? patch.runAt : existing.runAt;
    const nextTimeOfDay = patch.timeOfDay !== undefined ? patch.timeOfDay : existing.timeOfDay;
    const nextDayOfWeek = patch.dayOfWeek !== undefined ? patch.dayOfWeek : existing.dayOfWeek;
    const nextDayOfMonth = patch.dayOfMonth !== undefined ? patch.dayOfMonth : existing.dayOfMonth;
    const nextTimezone = patch.timezone || existing.timezone;

    const recalculatedNextRun = this.calculateNextRun(nextFrequency, nextInterval, {
      runAt: nextRunAtParam,
      timeOfDay: nextTimeOfDay,
      dayOfWeek: nextDayOfWeek,
      dayOfMonth: nextDayOfMonth,
    });

    const updated: ScheduledAgentTask = {
      ...existing,
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      prompt: patch.prompt !== undefined ? patch.prompt.trim() : existing.prompt,
      frequency: nextFrequency,
      intervalMinutes: nextInterval,
      runAt: nextFrequency === 'once' ? recalculatedNextRun : undefined,
      timeOfDay: nextTimeOfDay,
      dayOfWeek: nextDayOfWeek,
      dayOfMonth: nextDayOfMonth,
      timezone: nextTimezone,
      nextRunAt: recalculatedNextRun,
      status: existing.status === 'completed' && nextFrequency !== 'once' ? 'active' : existing.status,
      updatedAt: new Date().toISOString(),
    };

    if (existing.serverScheduleId && typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const authHeader = await getFirebaseAuthorizationHeader();
        if (authHeader) {
          const kind = mapFrequencyToBackendKind(updated.frequency);
          const res = await fetch('/api/scheduler/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: authHeader },
            body: JSON.stringify({
              scheduleId: existing.serverScheduleId,
              name: updated.title,
              kind,
              timeZone: updated.timezone,
              runAt: kind === 'once' ? updated.nextRunAt : undefined,
              timeOfDay: updated.timeOfDay,
              dayOfWeek: updated.dayOfWeek,
              dayOfMonth: updated.dayOfMonth,
              intervalMinutes: kind === 'interval' ? updated.intervalMinutes || 60 : undefined,
              taskTitle: updated.title,
              taskPrompt: updated.prompt,
            }),
          });
          if (res.ok) {
            const payload = await res.json().catch(() => ({}));
            if (payload.schedule?.nextRunAt) {
              updated.nextRunAt = payload.schedule.nextRunAt;
            }
          }
        }
      } catch {}
    }

    this.schedules.set(id, updated);
    await this.persist();
    return updated;
  }

  public async toggleSchedule(id: string, status: 'active' | 'paused'): Promise<boolean> {
    const sched = this.schedules.get(id);
    if (!sched) return false;
    sched.status = status;
    sched.updatedAt = new Date().toISOString();
    if (status === 'active' && sched.frequency !== 'once') {
      const nextMs = Date.parse(sched.nextRunAt);
      if (Number.isNaN(nextMs) || nextMs <= Date.now()) {
        sched.nextRunAt = this.calculateNextRun(sched.frequency, sched.intervalMinutes, {
          timeOfDay: sched.timeOfDay,
          dayOfWeek: sched.dayOfWeek,
          dayOfMonth: sched.dayOfMonth,
        });
      }
    }
    if (sched.serverScheduleId && typeof window !== 'undefined' && typeof fetch === 'function') {
      const authHeader = await getFirebaseAuthorizationHeader();
      if (authHeader) {
        await fetch(`/api/scheduler/${status === 'paused' ? 'pause' : 'resume'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: authHeader },
          body: JSON.stringify({ scheduleId: sched.serverScheduleId }),
        }).catch(() => {});
      }
    }
    await this.persist();
    return true;
  }

  public async deleteSchedule(id: string): Promise<boolean> {
    const sched = this.schedules.get(id);
    const deleted = this.schedules.delete(id);
    if (sched?.serverScheduleId && typeof window !== 'undefined' && typeof fetch === 'function') {
      const authHeader = await getFirebaseAuthorizationHeader();
      if (authHeader) {
        await fetch('/api/scheduler/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: authHeader },
          body: JSON.stringify({ scheduleId: sched.serverScheduleId }),
        }).catch(() => {});
      }
    }
    if (deleted) {
      await this.persist();
    }
    return deleted;
  }

  public async executeScheduleNow(id: string): Promise<{ success: boolean; summary: string }> {
    const sched = this.schedules.get(id);
    if (!sched) return { success: false, summary: 'Schedule not found' };

    sched.status = 'executing';
    sched.updatedAt = new Date().toISOString();
    await this.persist();

    const traceId = observability.startTrace(`scheduled_run_${id}`);
    try {
      let dispatchedTaskId: string | undefined;
      if (sched.serverScheduleId && typeof window !== 'undefined' && typeof fetch === 'function') {
        const authHeader = await getFirebaseAuthorizationHeader();
        if (!authHeader) {
          throw new Error('Authentication required to run server schedule');
        }
        const res = await fetch('/api/scheduler/run-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: authHeader },
          body: JSON.stringify({ scheduleId: sched.serverScheduleId }),
        });
        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload?.error || `Server scheduler returned HTTP ${res.status}`);
        }
        const payload = await res.json().catch(() => ({}));
        dispatchedTaskId = payload.dispatched?.[0]?.taskId;
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('manus_scheduled_task_triggered', {
            detail: { scheduleId: id, taskId: dispatchedTaskId, prompt: sched.prompt, title: sched.title },
          }),
        );
      }

      const now = new Date().toISOString();
      sched.lastRunAt = now;
      sched.executionCount += 1;
      sched.lastRunStatus = 'dispatched';
      if (sched.frequency === 'once') {
        sched.status = 'completed';
      } else {
        sched.nextRunAt = this.calculateNextRun(sched.frequency, sched.intervalMinutes, {
          timeOfDay: sched.timeOfDay,
          dayOfWeek: sched.dayOfWeek,
          dayOfMonth: sched.dayOfMonth,
        });
        sched.status = 'active';
      }
      sched.updatedAt = now;
      sched.lastResultSummary = dispatchedTaskId
        ? `Dispatched durable background task ${dispatchedTaskId} at ${new Date().toLocaleTimeString()}`
        : `Executed scheduled run at ${new Date().toLocaleTimeString()}`;

      observability.endTrace(traceId);
      await this.persist();
      return { success: true, summary: sched.lastResultSummary };
    } catch (e: any) {
      sched.status = 'error';
      sched.lastRunStatus = 'failed';
      sched.updatedAt = new Date().toISOString();
      sched.lastResultSummary = `Execution error: ${e.message}`;
      observability.endTrace(traceId, { error: e.message });
      await this.persist();
      return { success: false, summary: sched.lastResultSummary };
    }
  }

  private startSchedulerLoop() {
    if (typeof window === 'undefined') return;
    if (this.timer) clearInterval(this.timer);

    this.timer = setInterval(() => {
      const now = Date.now();
      for (const [id, sched] of this.schedules) {
        if (sched.status === 'active' && !sched.serverScheduleId && sched.nextRunAt) {
          const runTime = new Date(sched.nextRunAt).getTime();
          if (now >= runTime) {
            void this.executeScheduleNow(id);
          }
        }
      }
    }, 30000);
  }

  private async persist() {
    if (typeof window === 'undefined') return;
    const array = Array.from(this.schedules.values());
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(array));
      window.dispatchEvent(new CustomEvent('manus_schedules_updated'));
    } catch {}

    const currentUser = auth.currentUser;
    if (currentUser && !currentUser.isAnonymous) {
      const userSchedules = array.filter((s) => s.userId === currentUser.uid);
      try {
        await setDoc(
          doc(db, 'users', currentUser.uid, 'settings', 'schedules'),
          { schedules: userSchedules, updatedAt: new Date().toISOString() },
          { merge: true },
        );
      } catch {}
    }
  }

  private loadFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const s of parsed) {
            if (s && typeof s.id === 'string') {
              this.schedules.set(s.id, s);
            }
          }
        }
      }
    } catch {}
  }
}

export const scheduledAgents = new ScheduledAgentsService();
