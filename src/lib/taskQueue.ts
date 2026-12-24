/**
 * Durable Background Task Queue for Deku AI
 * 
 * Provides job queueing, state persistence, idempotency checking,
 * exponential backoff retries, cancellation, and execution recovery.
 */

import { observability } from './observability';
import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';
import {
  normalizeClientTaskTags,
  normalizeTaskPriority,
  saveSessionPriority,
  saveSessionTags,
  TASK_CATEGORIES_SUGGESTED_EVENT,
  type TaskPriority,
  type TaskTag,
} from './taskTaggingService';

export type JobStatus = 'queued' | 'claimed' | 'running' | 'completed' | 'failed' | 'cancelled' | 'dead_letter';

export interface BackgroundJob {
  id: string;
  idempotencyKey?: string;
  type: string;
  payload: Record<string, any>;
  status: JobStatus;
  phase?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  priorityLevel?: TaskPriority;
  progress?: number;
  retryCount: number;
  maxRetries: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  result?: any;
  cloudTaskId?: string;
  suggestedCategories?: TaskTag[];
  primaryCategory?: TaskTag;
}

const STORAGE_KEY = 'manus_background_task_queue';

class TaskQueueService {
  private jobs = new Map<string, BackgroundJob>();
  private isProcessing = false;

  constructor() {
    this.loadQueue();
    this.recoverInterruptedJobs();
  }

  public getJobs(): BackgroundJob[] {
    return Array.from(this.jobs.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  public getJob(id: string): BackgroundJob | undefined {
    return this.jobs.get(id);
  }

  /**
   * Server-backed durable cloud task creation (Feature 01: /api/tasks/create).
   */
  public async enqueueCloudTask(params: {
    title: string;
    prompt: string;
    type?: 'research' | 'coding' | 'automation' | 'multi_agent' | 'scheduled' | 'skill' | 'general';
    priority?: TaskPriority | 'low' | 'normal' | 'high' | 'urgent' | 'medium';
    payload?: Record<string, unknown>;
    idempotencyKey?: string;
    maxAttempts?: number;
  }): Promise<{
    ok: boolean;
    task?: any;
    deduplicated?: boolean;
    suggestedCategories?: TaskTag[];
    primaryCategory?: TaskTag;
    categorySource?: 'gemini' | 'fallback';
    priorityLevel?: TaskPriority;
    error?: string;
  }> {
    const authHeader = await getFirebaseAuthorizationHeader();
    if (!authHeader) {
      return { ok: false, error: 'Authentication required to create cloud background tasks.' };
    }
    const res = await fetch('/api/tasks/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (res.ok && data.task) {
      this.syncCloudTaskIntoLocalCache(data.task);
      const priorityLevel = normalizeTaskPriority(
        data.priorityLevel || data.task?.payload?.priorityLevel || data.task?.priority || params.priority,
      );
      if (data.task.taskId) {
        saveSessionPriority(data.task.taskId, priorityLevel);
      }
      const rawSuggested = Array.isArray(data.suggestedCategories)
        ? data.suggestedCategories
        : Array.isArray(data.task?.payload?.suggestedCategories)
          ? data.task.payload.suggestedCategories
          : null;
      if (rawSuggested && rawSuggested.length > 0 && data.task.taskId) {
        const normalized = normalizeClientTaskTags(rawSuggested, `${params.title} ${params.prompt}`);
        saveSessionTags(data.task.taskId, normalized);
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try {
            window.dispatchEvent(
              new CustomEvent(TASK_CATEGORIES_SUGGESTED_EVENT, {
                detail: {
                  taskId: data.task.taskId,
                  suggestedCategories: normalized,
                  primaryCategory: normalized[0] || 'General',
                  priority: priorityLevel,
                  source: data.categorySource === 'gemini' ? 'gemini' : 'fallback',
                  stage: 'pre_start',
                  suggestedAt: data.task?.payload?.preTaggedAt || new Date().toISOString(),
                },
              }),
            );
          } catch {}
        }
      }
    }
    return data;
  }

  /**
   * Fetch durable cloud tasks from Feature 01 (/api/tasks/list).
   */
  public async fetchCloudTasks(status?: JobStatus): Promise<BackgroundJob[]> {
    const authHeader = await getFirebaseAuthorizationHeader();
    if (!authHeader) return this.getJobs();
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    const res = await fetch(`/api/tasks/list${qs}`, {
      headers: { Accept: 'application/json', Authorization: authHeader },
    });
    if (!res.ok) return this.getJobs();
    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data.tasks)) {
      for (const task of data.tasks) {
        this.syncCloudTaskIntoLocalCache(task);
      }
      this.persistQueue();
    }
    return this.getJobs();
  }

  public async cancelCloudTask(taskId: string, reason?: string): Promise<boolean> {
    const authHeader = await getFirebaseAuthorizationHeader();
    if (!authHeader) return this.cancel(taskId);
    const res = await fetch('/api/tasks/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ taskId, reason }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.task) this.syncCloudTaskIntoLocalCache(data.task);
      return true;
    }
    return false;
  }

  public async retryCloudTask(taskId: string): Promise<boolean> {
    const authHeader = await getFirebaseAuthorizationHeader();
    if (!authHeader) return false;
    const res = await fetch('/api/tasks/retry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ taskId }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.task) this.syncCloudTaskIntoLocalCache(data.task);
      return true;
    }
    return false;
  }

  private syncCloudTaskIntoLocalCache(task: any) {
    if (!task?.taskId) return;
    const rawSuggested = Array.isArray(task.payload?.suggestedCategories)
      ? normalizeClientTaskTags(task.payload.suggestedCategories, `${task.title || ''} ${task.prompt || ''}`)
      : undefined;
    const priorityLevel = normalizeTaskPriority(task.payload?.priorityLevel || task.priority);
    this.jobs.set(task.taskId, {
      id: task.taskId,
      cloudTaskId: task.taskId,
      idempotencyKey: task.idempotencyKey,
      type: task.type || 'general',
      payload: task.payload || { title: task.title, prompt: task.prompt },
      status: task.status || 'queued',
      phase: task.phase,
      priority: task.priority,
      priorityLevel,
      progress: task.progress,
      retryCount: Math.max(0, (task.attempt || 1) - 1),
      maxRetries: task.maxAttempts || 3,
      createdAt: task.createdAt || new Date().toISOString(),
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      error: task.error,
      result: task.result,
      suggestedCategories: rawSuggested,
      primaryCategory: rawSuggested?.[0],
    });
  }

  /**
   * Enqueue a new background job with idempotency protection and background cloud sync.
   */
  public enqueue(params: {
    type: string;
    payload: Record<string, any>;
    idempotencyKey?: string;
    maxRetries?: number;
  }): BackgroundJob {
    if (params.idempotencyKey) {
      for (const [, existing] of this.jobs) {
        if (
          existing.idempotencyKey === params.idempotencyKey &&
          (existing.status === 'queued' || existing.status === 'running' || existing.status === 'completed')
        ) {
          return existing;
        }
      }
    }

    const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const job: BackgroundJob = {
      id,
      idempotencyKey: params.idempotencyKey,
      type: params.type,
      payload: params.payload,
      status: 'queued',
      retryCount: 0,
      maxRetries: params.maxRetries ?? 3,
      createdAt: new Date().toISOString(),
    };

    this.jobs.set(id, job);
    this.persistQueue();

    // Mirror to durable cloud queue in browser sessions when authenticated
    let cloudPending = false;
    if (typeof window !== 'undefined' && typeof fetch === 'function') {
      cloudPending = true;
      void this.enqueueCloudTask({
        title: String(params.payload?.title || params.type || 'Background Task'),
        prompt: String(params.payload?.prompt || JSON.stringify(params.payload || {})),
        type: (['research', 'coding', 'automation', 'multi_agent', 'scheduled', 'skill', 'general'].includes(
          params.type,
        )
          ? params.type
          : 'general') as any,
        payload: params.payload,
        idempotencyKey: params.idempotencyKey || id,
        maxAttempts: params.maxRetries ?? 3,
      })
        .then((cloudTask) => {
          if (!cloudTask) {
            // Not synced to cloud — fall back to local runner cleanly
            const tracked = this.jobs.get(id);
            if (tracked && tracked.status === 'queued' && !tracked.cloudTaskId) {
              this.processNext();
            }
          }
        })
        .catch(() => {
          const tracked = this.jobs.get(id);
          if (tracked && tracked.status === 'queued' && !tracked.cloudTaskId) {
            this.processNext();
          }
        });
    }

    if (!cloudPending) {
      this.processNext();
    }
    return job;
  }

  /**
   * Cancel a pending or running job
   */
  public cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status === 'completed') return false;

    job.status = 'cancelled';
    this.persistQueue();
    if (job.cloudTaskId && typeof window !== 'undefined' && typeof fetch === 'function') {
      void this.cancelCloudTask(job.cloudTaskId).catch(() => {});
    }
    return true;
  }

  private async processNext(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;
    let retryDelayMs: number | null = null;

    try {
      const pending = Array.from(this.jobs.values()).find((j) => j.status === 'queued' && !j.cloudTaskId);
      if (!pending) {
        return;
      }

      pending.status = 'running';
      pending.startedAt = new Date().toISOString();
      this.persistQueue();

      const traceId = observability.startTrace(`job_${pending.type}`, { jobId: pending.id });

      try {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('manus_job_started', { detail: { job: pending } }));
        }
        await new Promise((res) => setTimeout(res, 150));

        pending.status = 'completed';
        pending.completedAt = new Date().toISOString();
        observability.endTrace(traceId);
      } catch (err: any) {
        observability.endTrace(traceId, { error: err.message });
        if (pending.retryCount < pending.maxRetries) {
          pending.retryCount += 1;
          pending.status = 'queued';
          retryDelayMs = Math.pow(2, pending.retryCount) * 1000;
        } else {
          pending.status = 'failed';
          pending.error = err.message;
        }
      }

      this.persistQueue();
    } finally {
      this.isProcessing = false;
      const hasMore = Array.from(this.jobs.values()).some((j) => j.status === 'queued' && !j.cloudTaskId);
      if (hasMore) {
        setTimeout(() => this.processNext(), retryDelayMs ?? 200);
      }
    }
  }

  private recoverInterruptedJobs() {
    for (const [, job] of this.jobs) {
      if (job.status === 'running' && !job.cloudTaskId) {
        job.status = 'queued';
        job.retryCount += 1;
      }
    }
    this.persistQueue();
  }

  private persistQueue() {
    if (typeof window === 'undefined') return;
    try {
      const arr = Array.from(this.jobs.values()).slice(-40);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
      window.dispatchEvent(new CustomEvent('manus_queue_updated'));
    } catch {}
  }

  private loadQueue() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const j of parsed) {
            this.jobs.set(j.id, j);
          }
        }
      }
    } catch {}
  }
}

export const taskQueue = new TaskQueueService();
