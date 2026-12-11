import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, AlertCircle, Loader2 } from 'lucide-react';
import type { Step } from '@/hooks/useAgentTask';
import { cn } from '@/lib/utils';
import { TaskSuccessCheckmark } from './TaskSuccessCheckmark';

export interface ReasoningProgressMetrics {
  isVisible: boolean;
  isRunning: boolean;
  isCompleted: boolean;
  hasError: boolean;
  isMultiStep: boolean;
  percent: number;
  completedCount: number;
  totalSteps: number;
  activeStepIndex: number;
  activeStepLabel: string;
  stepsSummary: Array<{
    id: string;
    label: string;
    status: Step['status'];
  }>;
}

const PHASE_FALLBACK_PROGRESS: Record<string, { percent: number; label: string }> = {
  sending: { percent: 12, label: 'Submitting task request' },
  thinking: { percent: 30, label: 'Analyzing and planning steps' },
  'tool-calling': { percent: 55, label: 'Running tools and gathering context' },
  'text-generation': { percent: 76, label: 'Synthesizing response' },
  streaming: { percent: 88, label: 'Streaming final output' },
  completed: { percent: 100, label: 'Reasoning complete' },
  error: { percent: 100, label: 'Reasoning interrupted' },
};

const PHASE_STEP_WEIGHT: Record<string, number> = {
  sending: 0.2,
  thinking: 0.4,
  'tool-calling': 0.58,
  'text-generation': 0.78,
  streaming: 0.88,
};

/**
 * Pure selector computing multi-step reasoning progress metrics for the TaskView header.
 */
export function computeReasoningProgress(params: {
  steps: Step[];
  status: 'idle' | 'running' | 'completed' | 'error' | string;
  phase?: string;
  isLoading: boolean;
}): ReasoningProgressMetrics {
  const safeSteps = Array.isArray(params.steps) ? params.steps : [];
  const totalSteps = safeSteps.length;
  const completedCount = safeSteps.filter((s) => s.status === 'completed').length;
  const runningIndex = safeSteps.findIndex((s) => s.status === 'running');
  const errorIndex = safeSteps.findIndex((s) => s.status === 'error');
  const normalizedPhase = String(params.phase || '').toLowerCase();

  const isRunning =
    params.status === 'running' ||
    params.isLoading ||
    runningIndex >= 0 ||
    ['sending', 'thinking', 'tool-calling', 'text-generation', 'streaming'].includes(normalizedPhase);
  const hasError = !isRunning && (params.status === 'error' || errorIndex >= 0);
  const isCompleted =
    !isRunning &&
    !hasError &&
    (params.status === 'completed' || (totalSteps > 0 && completedCount === totalSteps));

  const isMultiStep = totalSteps >= 2;
  // Display in TaskView header for any running/long-running task or any multi-step reasoning trace
  const isVisible = isRunning || isMultiStep || (hasError && totalSteps > 0);

  let percent = 0;
  let activeStepIndex = 0;
  let activeStepLabel = '';

  if (totalSteps > 0) {
    if (isCompleted) {
      percent = 100;
      activeStepIndex = totalSteps;
      activeStepLabel = 'Reasoning complete';
    } else if (runningIndex >= 0) {
      const weight = PHASE_STEP_WEIGHT[normalizedPhase] ?? 0.55;
      percent = Math.round(((completedCount + weight) / totalSteps) * 100);
      activeStepIndex = runningIndex + 1;
      activeStepLabel = safeSteps[runningIndex].label || `Step ${runningIndex + 1}`;
    } else if (hasError) {
      const reachedIndex = errorIndex >= 0 ? errorIndex : Math.max(0, completedCount);
      percent = Math.max(8, Math.round((completedCount / totalSteps) * 100));
      activeStepIndex = Math.min(totalSteps, reachedIndex + 1);
      activeStepLabel = safeSteps[reachedIndex]?.label
        ? `Interrupted at: ${safeSteps[reachedIndex].label}`
        : 'Reasoning interrupted';
    } else if (isRunning) {
      const pendingIndex = safeSteps.findIndex((s) => s.status === 'pending');
      const weight = PHASE_STEP_WEIGHT[normalizedPhase] ?? 0.35;
      percent = Math.round(((completedCount + weight) / totalSteps) * 100);
      activeStepIndex = pendingIndex >= 0 ? pendingIndex + 1 : Math.min(totalSteps, completedCount + 1);
      activeStepLabel =
        (pendingIndex >= 0 ? safeSteps[pendingIndex]?.label : safeSteps[totalSteps - 1]?.label) ||
        PHASE_FALLBACK_PROGRESS[normalizedPhase]?.label ||
        'Processing reasoning steps';
    } else {
      percent = Math.round((completedCount / totalSteps) * 100);
      activeStepIndex = Math.min(totalSteps, Math.max(1, completedCount));
      activeStepLabel = safeSteps[activeStepIndex - 1]?.label || 'Reasoning status';
    }
  } else if (isRunning) {
    const fallback = PHASE_FALLBACK_PROGRESS[normalizedPhase] || {
      percent: 25,
      label: 'Reasoning through task',
    };
    percent = fallback.percent;
    activeStepIndex = 1;
    activeStepLabel = fallback.label;
  } else if (hasError) {
    percent = 100;
    activeStepLabel = 'Reasoning interrupted';
  }

  percent = Math.max(0, Math.min(100, percent));

  return {
    isVisible,
    isRunning,
    isCompleted,
    hasError,
    isMultiStep,
    percent,
    completedCount,
    totalSteps,
    activeStepIndex,
    activeStepLabel,
    stepsSummary: safeSteps.map((s) => ({
      id: s.id,
      label: s.label,
      status: s.status,
    })),
  };
}

interface TaskReasoningProgressBarProps {
  steps: Step[];
  status: 'idle' | 'running' | 'completed' | 'error';
  phase?: string;
  isLoading: boolean;
  className?: string;
}

export function TaskReasoningProgressBar({
  steps,
  status,
  phase,
  isLoading,
  className,
}: TaskReasoningProgressBarProps) {
  const [isExpanded, setIsExpanded] = useState(false);

  const metrics = useMemo(
    () => computeReasoningProgress({ steps, status, phase, isLoading }),
    [steps, status, phase, isLoading]
  );

  if (!metrics.isVisible) {
    return null;
  }

  const stepMetaText =
    metrics.totalSteps > 0
      ? metrics.isCompleted
        ? `${metrics.totalSteps} of ${metrics.totalSteps} steps`
        : `Step ${metrics.activeStepIndex} of ${metrics.totalSteps}`
      : 'Working';

  const statusText = metrics.hasError
    ? 'Interrupted'
    : metrics.isCompleted
      ? 'Done'
      : `${metrics.percent}%`;

  return (
    <div
      data-testid="task-reasoning-progress-bar"
      className={cn('relative flex-1 min-w-0 max-w-xl', className)}
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-1.5 min-w-0">
          {metrics.hasError ? (
            <AlertCircle
              size={14}
              className="shrink-0 text-[#000000] dark:text-[#FFFFFF]"
              aria-hidden="true"
            />
          ) : metrics.isCompleted ? (
            <TaskSuccessCheckmark
              size="xs"
              showRing={true}
              testId="task-reasoning-success-checkmark"
            />
          ) : (
            <Loader2
              size={14}
              className="shrink-0 text-[#000000] dark:text-[#FFFFFF] animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          )}

          <span
            data-testid="task-reasoning-step-label"
            className="text-xs font-medium text-[#000000] dark:text-[#FFFFFF] truncate"
          >
            {metrics.activeStepLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono tabular-nums text-[#666666] dark:text-[#AAAAAA]">
          <span data-testid="task-reasoning-step-count" className="whitespace-nowrap">
            {stepMetaText}
          </span>
          <span aria-hidden="true">·</span>
          <span
            data-testid="task-reasoning-percent"
            className="font-semibold text-[#000000] dark:text-[#FFFFFF] whitespace-nowrap"
          >
            {statusText}
          </span>

          {metrics.totalSteps >= 2 && (
            <button
              type="button"
              data-testid="task-reasoning-expand-btn"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? 'Hide reasoning steps' : 'Show reasoning steps'}
              className="ml-0.5 p-1 rounded-md text-[#666666] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#1A1A1A] transition-colors cursor-pointer"
            >
              {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>
      </div>

      {/* Visual Progress Track (segmented for multi-step runs, continuous otherwise) */}
      <div
        role="progressbar"
        aria-label="Multi-step reasoning progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={metrics.percent}
        aria-valuetext={`${metrics.activeStepLabel} (${stepMetaText}, ${metrics.percent}%)`}
        className="w-full"
      >
        {metrics.isMultiStep ? (
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${metrics.totalSteps}, minmax(0, 1fr))` }}>
            {metrics.stepsSummary.map((step) => {
              const fillScale =
                step.status === 'completed'
                  ? 1
                  : step.status === 'running'
                    ? 0.62
                    : step.status === 'error'
                      ? 1
                      : 0;
              return (
                <div
                  key={step.id}
                  data-step-segment={step.status}
                  title={`${step.label} (${step.status})`}
                  className="h-1.5 rounded-full bg-[#E6E6E6] dark:bg-[#242424] overflow-hidden"
                >
                  <div
                    className={cn(
                      'h-full w-full origin-left rounded-full transition-transform duration-300 ease-out motion-reduce:transition-none',
                      step.status === 'error'
                        ? 'bg-[#666666] dark:bg-[#888888]'
                        : 'bg-[#000000] dark:bg-[#FFFFFF]'
                    )}
                    style={{ transform: `scaleX(${fillScale})` }}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="h-1.5 w-full rounded-full bg-[#E6E6E6] dark:bg-[#242424] overflow-hidden">
            <div
              className={cn(
                'h-full w-full origin-left rounded-full transition-transform duration-300 ease-out motion-reduce:transition-none',
                metrics.hasError
                  ? 'bg-[#666666] dark:bg-[#888888]'
                  : 'bg-[#000000] dark:bg-[#FFFFFF]'
              )}
              style={{ transform: `scaleX(${metrics.percent / 100})` }}
            />
          </div>
        )}
      </div>

      {/* Optional expandable multi-step detail list */}
      {isExpanded && metrics.totalSteps >= 2 && (
        <div
          data-testid="task-reasoning-steps-dropdown"
          className="absolute left-0 right-0 top-full mt-2 z-40 rounded-xl border border-[#E0E0E0] dark:border-[#262626] bg-[#FFFFFF] dark:bg-[#111111] shadow-lg p-2.5 space-y-1.5"
        >
          {metrics.stepsSummary.map((step, idx) => (
            <div
              key={step.id}
              className="flex items-center justify-between gap-2 text-xs py-0.5"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[11px] tabular-nums text-[#777777] dark:text-[#888888] w-4 shrink-0">
                  {idx + 1}.
                </span>
                <span
                  className={cn(
                    'truncate',
                    step.status === 'running'
                      ? 'font-semibold text-[#000000] dark:text-[#FFFFFF]'
                      : step.status === 'completed'
                        ? 'text-[#333333] dark:text-[#CCCCCC]'
                        : 'text-[#888888] dark:text-[#777777]'
                  )}
                >
                  {step.label}
                </span>
              </div>
              <span className="text-[11px] font-mono text-[#777777] dark:text-[#999999] shrink-0 capitalize">
                {step.status === 'running' ? 'In progress' : step.status}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
