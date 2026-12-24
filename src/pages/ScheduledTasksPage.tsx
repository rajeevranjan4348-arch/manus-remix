import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  Edit3,
  Menu,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  AlertTriangle,
  Zap,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { useFirebase } from '@/context/FirebaseContext';
import {
  scheduledAgents,
  formatScheduleFrequencyLabel,
  matchesScheduleFilter,
  type ScheduleFrequency,
  type ScheduledAgentTask,
  type ScheduledTaskFilterCategory,
} from '@/lib/scheduledAgents';

interface ScheduledTasksPageProps {
  onOpenSidebar?: () => void;
  onRunPromptInChat?: (prompt: string) => void;
}

const FILTER_TABS: Array<{ id: ScheduledTaskFilterCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
  { id: 'paused', label: 'Paused' },
];

const QUICK_TEMPLATES: Array<{
  title: string;
  prompt: string;
  mode: 'once' | 'recurring';
  frequency: ScheduleFrequency;
  timeOfDay: string;
}> = [
  {
    title: 'Daily Morning Briefing',
    prompt: 'Summarize top tech, AI, and global headlines in a concise 5-bullet briefing.',
    mode: 'recurring',
    frequency: 'daily',
    timeOfDay: '08:30',
  },
  {
    title: 'Weekly Progress Digest',
    prompt: 'Compile my key completed milestones, open tasks, and priorities for next week.',
    mode: 'recurring',
    frequency: 'weekly',
    timeOfDay: '09:00',
  },
  {
    title: 'One-Time Follow-Up Reminder',
    prompt: 'Remind me to review the project deliverables and send status updates.',
    mode: 'once',
    frequency: 'once',
    timeOfDay: '14:00',
  },
];

function toLocalDateTimeInputValue(iso?: string): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) {
    return toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000).toISOString());
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatExecutionTimestamp(iso?: string, timeZone?: string): string {
  if (!iso) return 'Not scheduled';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Invalid time';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timeZone || undefined,
    }).format(parsed);
  } catch {
    return parsed.toLocaleString();
  }
}

function getStatusMeta(task: ScheduledAgentTask): {
  label: string;
  badgeClass: string;
  dotClass: string;
} {
  if (task.status === 'executing') {
    return {
      label: 'Running',
      badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
      dotClass: 'bg-sky-400 animate-pulse',
    };
  }
  if (task.status === 'error' || task.lastRunStatus === 'failed') {
    return {
      label: 'Failed',
      badgeClass: 'bg-red-500/15 text-red-400 border-red-500/30',
      dotClass: 'bg-red-400',
    };
  }
  if (task.status === 'completed') {
    return {
      label: 'Completed',
      badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
      dotClass: 'bg-emerald-400',
    };
  }
  if (task.status === 'paused') {
    return {
      label: 'Paused',
      badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
      dotClass: 'bg-amber-400',
    };
  }
  return {
    label: 'Active',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    dotClass: 'bg-emerald-400',
  };
}

export function ScheduledTasksPage({ onOpenSidebar, onRunPromptInChat }: ScheduledTasksPageProps) {
  const navigate = useNavigate();
  const { user } = useFirebase();
  const activeUserId = user?.uid;
  const localTimeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    [],
  );

  const [schedules, setSchedules] = useState<ScheduledAgentTask[]>(() =>
    scheduledAgents.getSchedules(activeUserId),
  );
  const [activeFilter, setActiveFilter] = useState<ScheduledTaskFilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Create / Edit modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'once' | 'recurring'>('recurring');
  const [frequency, setFrequency] = useState<ScheduleFrequency>('daily');
  const [runAtLocal, setRunAtLocal] = useState<string>(() => toLocalDateTimeInputValue());
  const [timeOfDay, setTimeOfDay] = useState<string>('09:00');
  const [intervalMinutes, setIntervalMinutes] = useState<string>('30');
  const [timezone, setTimezone] = useState<string>(localTimeZone);
  const [isSaving, setIsSaving] = useState(false);

  const reloadLocal = useCallback(() => {
    setSchedules(scheduledAgents.getSchedules(activeUserId));
  }, [activeUserId]);

  const syncWithBackend = useCallback(async (showToast = false) => {
    setIsSyncing(true);
    try {
      const merged = await scheduledAgents.syncFromServer(activeUserId);
      setSchedules(merged);
      if (showToast) {
        toast.success('Schedules synced');
      }
    } finally {
      setIsSyncing(false);
    }
  }, [activeUserId]);

  useEffect(() => {
    void syncWithBackend(false);
    const onUpdated = () => reloadLocal();
    window.addEventListener('manus_schedules_updated', onUpdated);
    return () => window.removeEventListener('manus_schedules_updated', onUpdated);
  }, [reloadLocal, syncWithBackend]);

  const filterCounts = useMemo(() => {
    const now = Date.now();
    const counts: Record<ScheduledTaskFilterCategory, number> = {
      all: schedules.length,
      upcoming: 0,
      active: 0,
      completed: 0,
      failed: 0,
      paused: 0,
    };
    for (const task of schedules) {
      if (matchesScheduleFilter(task, 'upcoming', now)) counts.upcoming += 1;
      if (matchesScheduleFilter(task, 'active', now)) counts.active += 1;
      if (matchesScheduleFilter(task, 'completed', now)) counts.completed += 1;
      if (matchesScheduleFilter(task, 'failed', now)) counts.failed += 1;
      if (matchesScheduleFilter(task, 'paused', now)) counts.paused += 1;
    }
    return counts;
  }, [schedules]);

  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    return schedules.filter((task) => {
      if (!matchesScheduleFilter(task, activeFilter, now)) return false;
      if (!q) return true;
      return (
        task.title.toLowerCase().includes(q) ||
        task.prompt.toLowerCase().includes(q) ||
        formatScheduleFrequencyLabel(task).toLowerCase().includes(q)
      );
    });
  }, [schedules, activeFilter, searchQuery]);

  const openCreateModal = (preset?: (typeof QUICK_TEMPLATES)[number]) => {
    setEditingTaskId(null);
    setTitle(preset?.title || '');
    setPrompt(preset?.prompt || '');
    setScheduleMode(preset?.mode || 'recurring');
    setFrequency(preset?.frequency || 'daily');
    setRunAtLocal(toLocalDateTimeInputValue());
    setTimeOfDay(preset?.timeOfDay || '09:00');
    setIntervalMinutes('30');
    setTimezone(localTimeZone);
    setIsEditorOpen(true);
  };

  const openEditModal = (task: ScheduledAgentTask) => {
    setEditingTaskId(task.id);
    setTitle(task.title);
    setPrompt(task.prompt);
    setScheduleMode(task.frequency === 'once' ? 'once' : 'recurring');
    setFrequency(task.frequency);
    setRunAtLocal(toLocalDateTimeInputValue(task.runAt || task.nextRunAt));
    setTimeOfDay(task.timeOfDay || '09:00');
    setIntervalMinutes(String(task.intervalMinutes || 30));
    setTimezone(task.timezone || localTimeZone);
    setIsEditorOpen(true);
  };

  const clampIntervalMinutes = (raw: string): number => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return 30;
    return Math.min(1440, Math.max(5, parsed));
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedPrompt = prompt.trim();
    if (!trimmedTitle) {
      toast.error('Please enter a title for your scheduled task');
      return;
    }
    if (!trimmedPrompt) {
      toast.error('Please describe what Deku AI should run');
      return;
    }

    const effectiveFrequency: ScheduleFrequency =
      scheduleMode === 'once' ? 'once' : frequency === 'once' ? 'daily' : frequency;
    const clampedInterval = clampIntervalMinutes(intervalMinutes);
    if (effectiveFrequency === 'custom_minutes') {
      setIntervalMinutes(String(clampedInterval));
    }

    let isoRunAt: string | undefined;
    if (effectiveFrequency === 'once') {
      const parsed = new Date(runAtLocal);
      if (Number.isNaN(parsed.getTime())) {
        toast.error('Please choose a valid date and time');
        return;
      }
      isoRunAt = parsed.toISOString();
    }

    setIsSaving(true);
    try {
      if (editingTaskId) {
        const updated = await scheduledAgents.updateSchedule(editingTaskId, {
          title: trimmedTitle,
          prompt: trimmedPrompt,
          frequency: effectiveFrequency,
          runAt: isoRunAt,
          timeOfDay: effectiveFrequency !== 'once' ? timeOfDay : undefined,
          intervalMinutes: effectiveFrequency === 'custom_minutes' ? clampedInterval : undefined,
          timezone,
        });
        if (updated) {
          toast.success(`Updated "${updated.title}"`);
        }
      } else {
        const created = await scheduledAgents.createSchedule({
          userId: activeUserId || 'usr_manus_default',
          title: trimmedTitle,
          prompt: trimmedPrompt,
          frequency: effectiveFrequency,
          runAt: isoRunAt,
          timeOfDay: effectiveFrequency !== 'once' ? timeOfDay : undefined,
          intervalMinutes: effectiveFrequency === 'custom_minutes' ? clampedInterval : undefined,
          timezone,
        });
        toast.success(`Scheduled "${created.title}"`);
      }
      reloadLocal();
      setIsEditorOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to save schedule');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTogglePause = async (task: ScheduledAgentTask) => {
    const nextStatus = task.status === 'paused' ? 'active' : 'paused';
    const ok = await scheduledAgents.toggleSchedule(task.id, nextStatus);
    if (ok) {
      reloadLocal();
      toast.info(nextStatus === 'paused' ? `Paused "${task.title}"` : `Resumed "${task.title}"`);
    }
  };

  const handleDelete = async (task: ScheduledAgentTask) => {
    const ok = await scheduledAgents.deleteSchedule(task.id);
    if (ok) {
      setConfirmDeleteId(null);
      reloadLocal();
      toast.success(`Deleted "${task.title}"`);
    }
  };

  const handleRunNow = async (task: ScheduledAgentTask) => {
    setRunningId(task.id);
    try {
      const res = await scheduledAgents.executeScheduleNow(task.id);
      reloadLocal();
      if (res.success) {
        toast.success(res.summary);
      } else {
        toast.error(res.summary);
      }
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div
      data-testid="scheduled-tasks-page"
      className="h-full w-full flex flex-col bg-[#FFFFFF] dark:bg-[#0D0D0D] text-[#111111] dark:text-[#F5F5F5] overflow-hidden"
    >
      {/* Top Header */}
      <header
        className="shrink-0 border-b border-[#E6E6E6] dark:border-white/[0.08] bg-[#FFFFFF]/90 dark:bg-[#141414]/90 backdrop-blur-md px-4 sm:px-6 py-3.5"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))' }}
      >
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {onOpenSidebar && (
              <button
                type="button"
                onClick={onOpenSidebar}
                aria-label="Open sidebar"
                className="lg:hidden manus-touch-target min-w-[40px] min-h-[40px] rounded-full border border-[#E0E0E0] dark:border-white/[0.1] bg-[#F5F5F5] dark:bg-[#202020] text-[#111111] dark:text-white flex items-center justify-center hover:bg-[#EAEAEA] dark:hover:bg-[#2A2A2A] transition-colors cursor-pointer"
              >
                <Menu size={18} />
              </button>
            )}
            <button
              type="button"
              data-testid="scheduled-back-btn"
              onClick={() => navigate('/')}
              aria-label="Back to chat"
              className="manus-touch-target min-w-[40px] min-h-[40px] rounded-full border border-[#E0E0E0] dark:border-white/[0.10] bg-[#F5F5F5] dark:bg-[#202020] text-[#111111] dark:text-white flex items-center justify-center hover:bg-[#EAEAEA] dark:hover:bg-[#2A2A2A] active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft size={18} />
            </button>

            <div className="flex items-center gap-2.5 min-w-0 ml-1">
              <div className="w-9 h-9 rounded-2xl bg-[#111111] dark:bg-white/[0.10] dark:ring-1 dark:ring-white/10 text-white flex items-center justify-center shrink-0 shadow-sm">
                <Clock size={20} />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight truncate">Scheduled</h1>
                <p className="text-xs text-[#666666] dark:text-[#9AA0A6] truncate">
                  Automated one-time &amp; recurring AI tasks
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void syncWithBackend(true)}
              disabled={isSyncing}
              title="Refresh schedules"
              aria-label="Refresh schedules"
              className="manus-touch-target min-w-[40px] min-h-[40px] rounded-full border border-[#E0E0E0] dark:border-white/[0.10] bg-[#F5F5F5] dark:bg-[#202020] text-[#111111] dark:text-white flex items-center justify-center hover:bg-[#EAEAEA] dark:hover:bg-[#2A2A2A] active:scale-95 transition-all cursor-pointer"
            >
              <RefreshCw size={16} className={cn(isSyncing && 'animate-spin')} />
            </button>

            <button
              type="button"
              data-testid="create-schedule-btn"
              onClick={() => openCreateModal()}
              className="manus-touch-target inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white dark:bg-white dark:text-[#111111] px-4 py-2 text-xs sm:text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer shadow-sm"
            >
              <Plus size={16} />
              <span>New Schedule</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Scrollable Workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-4 sm:px-6 py-5 pb-[calc(2rem+env(safe-area-inset-bottom,0px))] custom-scrollbar">
        <div className="max-w-4xl mx-auto space-y-5">
          {/* Search + Status Filter Strip */}
          <div className="flex flex-col gap-3">
            <div className="relative">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#777777] dark:text-[#8E8E8E]"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search scheduled tasks by title, prompt, or frequency..."
                aria-label="Search scheduled tasks"
                className="w-full rounded-2xl border border-[#E2E2E2] dark:border-white/[0.10] bg-[#F7F7F7] dark:bg-[#181818] pl-10 pr-4 py-2.5 text-sm text-[#111111] dark:text-white placeholder:text-[#777777] dark:placeholder:text-[#8E8E8E] focus:outline-none focus:border-[#111111] dark:focus:border-white/30 focus:ring-2 focus:ring-black/[0.05] dark:focus:ring-white/[0.08] transition-all"
              />
            </div>

            <div
              role="tablist"
              aria-label="Scheduled task status filters"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            >
              {FILTER_TABS.map((tab) => {
                const isSelected = activeFilter === tab.id;
                const count = filterCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`schedule-filter-${tab.id}`}
                    onClick={() => setActiveFilter(tab.id)}
                    className={cn(
                      'shrink-0 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all cursor-pointer border',
                      isSelected
                        ? 'bg-[#111111] text-white border-[#111111] dark:bg-white dark:text-[#111111] dark:border-white'
                        : 'bg-[#F5F5F5] text-[#444444] border-[#E5E5E5] hover:bg-[#EAEAEA] dark:bg-[#1C1C1C] dark:text-[#BDBDBD] dark:border-white/[0.08] dark:hover:bg-[#262626] dark:hover:text-white',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        'text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded-full',
                        isSelected
                          ? 'bg-white/20 text-white dark:bg-black/15 dark:text-[#111111]'
                          : 'bg-black/[0.06] dark:bg-white/[0.08]',
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Task List or Empty State */}
          {filteredSchedules.length > 0 ? (
            <div data-testid="scheduled-tasks-list" className="grid grid-cols-1 gap-3">
              {filteredSchedules.map((task) => {
                const statusMeta = getStatusMeta(task);
                const isPaused = task.status === 'paused';
                const isRunning = runningId === task.id || task.status === 'executing';
                const isConfirmingDelete = confirmDeleteId === task.id;

                return (
                  <article
                    key={task.id}
                    data-testid={`scheduled-task-card-${task.id}`}
                    className="rounded-2xl border border-[#E5E5E5] dark:border-white/[0.09] bg-[#FAFAFA] dark:bg-[#171717] p-4 sm:p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.04)] transition-all duration-200 hover:border-[#CCCCCC] dark:hover:border-white/[0.16]"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-[15.5px] font-semibold tracking-tight text-[#111111] dark:text-white truncate">
                            {task.title}
                          </h2>
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                              statusMeta.badgeClass,
                            )}
                          >
                            <span className={cn('h-1.5 w-1.5 rounded-full', statusMeta.dotClass)} />
                            {statusMeta.label}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#EFEFEF] dark:bg-white/[0.07] px-2.5 py-0.5 text-[11px] font-medium text-[#444444] dark:text-[#CFCFCF]">
                            {task.frequency === 'once' ? (
                              <CalendarClock size={12} />
                            ) : (
                              <Repeat size={12} />
                            )}
                            {formatScheduleFrequencyLabel(task)}
                          </span>
                        </div>

                        <p className="text-xs sm:text-[13px] text-[#555555] dark:text-[#A8A8A8] leading-relaxed line-clamp-2">
                          {task.prompt}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11.5px] text-[#666666] dark:text-[#909090] tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={12} />
                            {task.status === 'completed'
                              ? `Completed: ${formatExecutionTimestamp(task.lastRunAt || task.nextRunAt, task.timezone)}`
                              : `Next run: ${formatExecutionTimestamp(task.nextRunAt, task.timezone)}`}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <CheckCircle2 size={12} />
                            Runs: {task.executionCount}
                          </span>
                          <span className="truncate max-w-[200px]">{task.timezone}</span>
                        </div>

                        {task.lastResultSummary && (
                          <div
                            className={cn(
                              'mt-2 rounded-xl px-3 py-2 text-[11.5px] flex items-center gap-2',
                              task.status === 'error'
                                ? 'bg-red-500/10 text-red-400 border border-red-500/20'
                                : 'bg-black/[0.04] dark:bg-white/[0.04] text-[#555555] dark:text-[#BDBDBD]',
                            )}
                          >
                            {task.status === 'error' ? (
                              <AlertTriangle size={14} className="shrink-0" />
                            ) : (
                              <Sparkles size={14} className="shrink-0" />
                            )}
                            <span className="truncate">{task.lastResultSummary}</span>
                          </div>
                        )}
                      </div>

                      {/* Action Controls */}
                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => void handleRunNow(task)}
                          className="manus-touch-target inline-flex items-center gap-1.5 rounded-xl border border-[#DFDFDF] dark:border-white/[0.12] bg-white dark:bg-[#222222] px-3 py-1.5 text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2B2B2B] transition-colors cursor-pointer disabled:opacity-50"
                          title="Run schedule now"
                        >
                          <Zap size={14} className={cn(isRunning && 'animate-pulse')} />
                          <span>{isRunning ? 'Running…' : 'Run'}</span>
                        </button>

                        {task.status !== 'completed' && (
                          <button
                            type="button"
                            onClick={() => void handleTogglePause(task)}
                            className="manus-touch-target inline-flex items-center gap-1.5 rounded-xl border border-[#DFDFDF] dark:border-white/[0.12] bg-white dark:bg-[#222222] px-3 py-1.5 text-xs font-semibold text-[#111111] dark:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2B2B2B] transition-colors cursor-pointer"
                            title={isPaused ? 'Resume schedule' : 'Pause schedule'}
                          >
                            {isPaused ? <Play size={14} /> : <Pause size={14} />}
                            <span>{isPaused ? 'Resume' : 'Pause'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => openEditModal(task)}
                          className="manus-touch-target p-2 rounded-xl border border-[#DFDFDF] dark:border-white/[0.12] bg-white dark:bg-[#222222] text-[#444444] dark:text-[#D4D4D4] hover:text-[#111111] dark:hover:text-white hover:bg-[#F2F2F2] dark:hover:bg-[#2B2B2B] transition-colors cursor-pointer"
                          title="Edit schedule"
                          aria-label={`Edit ${task.title}`}
                        >
                          <Edit3 size={14} />
                        </button>

                        {isConfirmingDelete ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(task)}
                            className="manus-touch-target inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 transition-colors cursor-pointer"
                          >
                            Confirm Delete
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(task.id)}
                            className="manus-touch-target p-2 rounded-xl border border-[#DFDFDF] dark:border-white/[0.12] bg-white dark:bg-[#222222] text-[#666666] dark:text-[#AAAAAA] hover:text-red-500 dark:hover:text-red-400 hover:border-red-500/30 transition-colors cursor-pointer"
                            title="Delete schedule"
                            aria-label={`Delete ${task.title}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}

                        {onRunPromptInChat && (
                          <button
                            type="button"
                            onClick={() => onRunPromptInChat(task.prompt)}
                            className="manus-touch-target inline-flex items-center gap-1 rounded-xl bg-[#111111] dark:bg-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 transition-opacity cursor-pointer"
                            title="Open task prompt in chat"
                          >
                            Open in Chat
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div
              data-testid="scheduled-tasks-empty"
              className="rounded-3xl border border-dashed border-[#DADADA] dark:border-white/[0.12] bg-[#FAFAFA] dark:bg-[#151515] px-6 py-10 text-center space-y-4"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#EFEFEF] dark:bg-white/[0.08] mx-auto flex items-center justify-center text-[#111111] dark:text-white">
                <CalendarClock size={24} />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h2 className="text-base font-semibold text-[#111111] dark:text-white">
                  {schedules.length === 0 ? 'No scheduled tasks yet' : `No ${activeFilter} scheduled tasks`}
                </h2>
                <p className="text-xs sm:text-sm text-[#666666] dark:text-[#9AA0A6]">
                  Create one-time reminders or recurring briefings that run automatically on your schedule.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openCreateModal()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] text-white dark:bg-white dark:text-[#111111] px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <Plus size={14} />
                  <span>Create Schedule</span>
                </button>
              </div>

              {schedules.length === 0 && (
                <div className="pt-4 border-t border-[#E6E6E6] dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-left">
                  {QUICK_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() => openCreateModal(tpl)}
                      className="rounded-2xl border border-[#E5E5E5] dark:border-white/[0.08] bg-white dark:bg-[#1D1D1D] p-3.5 hover:border-[#BBBBBB] dark:hover:border-white/20 transition-all text-left cursor-pointer group"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-semibold text-[#111111] dark:text-white truncate">
                          {tpl.title}
                        </span>
                        <Plus
                          size={14}
                          className="text-[#777777] group-hover:text-[#111111] dark:group-hover:text-white shrink-0"
                        />
                      </div>
                      <p className="text-[11px] text-[#666666] dark:text-[#9AA0A6] line-clamp-2">
                        {tpl.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Scheduled Task Dialog */}
      <Dialog open={isEditorOpen} onOpenChange={setIsEditorOpen}>
        <DialogContent
          data-testid="schedule-editor-dialog"
          className="w-[calc(100vw-1.5rem)] max-w-lg rounded-3xl border border-[#E2E2E2] dark:border-white/[0.12] bg-[#FFFFFF] dark:bg-[#1B1B1B] text-[#111111] dark:text-white p-5 sm:p-6 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.35)] dark:shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85)] ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
        >
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold flex items-center gap-2">
              <Clock size={20} />
              <span>{editingTaskId ? 'Edit Scheduled Task' : 'New Scheduled Task'}</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-[#666666] dark:text-[#9AA0A6]">
              Configure a one-time or recurring task backed by Deku AI&apos;s scheduler.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveSchedule} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                Task Title
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Daily AI News Digest"
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#111111] dark:focus:border-white/30"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                AI Task Prompt
              </label>
              <textarea
                required
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="What should Deku AI execute when this schedule triggers?"
                className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#111111] dark:focus:border-white/30 resize-none"
              />
            </div>

            {/* One-time vs Recurring toggle */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                Schedule Type
              </label>
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F2F2F2] dark:bg-[#252525]">
                <button
                  type="button"
                  data-testid="schedule-type-once"
                  onClick={() => {
                    setScheduleMode('once');
                    setFrequency('once');
                  }}
                  className={cn(
                    'py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                    scheduleMode === 'once'
                      ? 'bg-[#111111] text-white dark:bg-white dark:text-[#111111] shadow-xs'
                      : 'text-[#555555] dark:text-[#B0B0B0] hover:text-[#111111] dark:hover:text-white',
                  )}
                >
                  One-time
                </button>
                <button
                  type="button"
                  data-testid="schedule-type-recurring"
                  onClick={() => {
                    setScheduleMode('recurring');
                    if (frequency === 'once') setFrequency('daily');
                  }}
                  className={cn(
                    'py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer',
                    scheduleMode === 'recurring'
                      ? 'bg-[#111111] text-white dark:bg-white dark:text-[#111111] shadow-xs'
                      : 'text-[#555555] dark:text-[#B0B0B0] hover:text-[#111111] dark:hover:text-white',
                  )}
                >
                  Recurring
                </button>
              </div>
            </div>

            {scheduleMode === 'once' ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                  Run Date &amp; Time
                </label>
                <input
                  type="datetime-local"
                  required
                  value={runAtLocal}
                  onChange={(e) => setRunAtLocal(e.target.value)}
                  className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none focus:border-[#111111] dark:focus:border-white/30"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                    Frequency
                  </label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as ScheduleFrequency)}
                    className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none"
                  >
                    <option value="hourly">Hourly</option>
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                    <option value="custom_minutes">Custom interval</option>
                  </select>
                </div>

                {frequency === 'custom_minutes' ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                      Every (minutes)
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={intervalMinutes}
                      onChange={(e) => setIntervalMinutes(e.target.value)}
                      className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none"
                    />
                  </div>
                ) : frequency !== 'hourly' ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                      Execution Time
                    </label>
                    <input
                      type="time"
                      value={timeOfDay}
                      onChange={(e) => setTimeOfDay(e.target.value)}
                      className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-[#444444] dark:text-[#CFCFCF]">
                      Timezone
                    </label>
                    <input
                      type="text"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] bg-[#F8F8F8] dark:bg-[#262626] px-3.5 py-2.5 text-sm text-[#111111] dark:text-white focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsEditorOpen(false)}
                className="rounded-xl border border-[#DCDCDC] dark:border-white/[0.12] px-4 py-2 text-xs font-semibold text-[#444444] dark:text-[#CFCFCF] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                data-testid="save-schedule-submit-btn"
                className="rounded-xl bg-[#111111] text-white dark:bg-white dark:text-[#111111] px-4 py-2 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
              >
                {isSaving
                  ? 'Saving…'
                  : editingTaskId
                    ? 'Save Changes'
                    : 'Create Schedule'}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ScheduledTasksPage;
