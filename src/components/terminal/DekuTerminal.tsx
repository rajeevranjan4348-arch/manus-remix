import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SquareTerminal, Trash2 } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription
} from '@/components/ui/sheet';
import { DekuSandbox, reviewProposal, type SandboxStatusContext } from '@/lib/dekuSandbox';
import type { Step } from '@/hooks/useAgentTask';
import { cn } from '@/lib/utils';

/**
 * Deku Computer — hybrid sandbox terminal.
 *
 * Flow (by design):
 *  - The user can only *propose* commands (`you@propose:~$`).
 *  - Deku reviews every proposal (`reviewProposal`) and announces a verdict.
 *  - Only approved commands are executed by Deku (`deku@sandbox:~$`) inside
 *    the virtual sandbox engine — the user never executes anything directly.
 *  - While an agent task runs, Deku's own steps stream into the same session
 *    (`deku@task:~$`), so the terminal always shows Deku's executions.
 *
 * The panel auto-opens when a task starts running (App.tsx) and can be
 * reopened manually from the Topbar / Sidebar. All sandbox output is honest
 * by construction: simulated results are labeled `[simulated]`.
 */

type LineKind =
  | 'system'
  | 'user'
  | 'verdict-ok'
  | 'verdict-no'
  | 'command'
  | 'output'
  | 'output-error'
  | 'agent-command'
  | 'agent-output'
  | 'agent-done'
  | 'agent-fail';

interface TerminalLine {
  id: number;
  kind: LineKind;
  text: string;
}

const LINE_STYLES: Record<LineKind, { body: string; prefix?: string; prefixCls?: string }> = {
  system: { body: 'text-zinc-500' },
  user: { body: 'text-zinc-100', prefix: 'you@propose:~$ ', prefixCls: 'text-cyan-400' },
  'verdict-ok': { body: 'text-emerald-400', prefix: '✓ ' },
  'verdict-no': { body: 'text-red-400', prefix: '✗ ' },
  command: { body: 'text-zinc-100', prefix: 'deku@sandbox:~$ ', prefixCls: 'text-emerald-400' },
  output: { body: 'text-zinc-400 pl-4' },
  'output-error': { body: 'text-red-400 pl-4' },
  'agent-command': { body: 'text-zinc-100', prefix: 'deku@task:~$ ', prefixCls: 'text-violet-400' },
  'agent-output': { body: 'text-violet-300/80 pl-4' },
  'agent-done': { body: 'text-emerald-400', prefix: '✓ ' },
  'agent-fail': { body: 'text-red-400', prefix: '✗ ' },
};

const MAX_LINES = 400;
const REVIEW_DELAY_MS = 400;

interface DekuTerminalProps {
  isOpen: boolean;
  onClose: () => void;
  steps?: Step[];
  taskStatus?: 'idle' | 'running' | 'completed' | 'error';
}

export function DekuTerminal({ isOpen, onClose, steps, taskStatus }: DekuTerminalProps) {
  const [lines, setLines] = useState<TerminalLine[]>([]);
  const [input, setInput] = useState('');

  const sandboxRef = useRef<DekuSandbox | null>(null);
  if (!sandboxRef.current) sandboxRef.current = new DekuSandbox();

  const idRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<number[]>([]);
  const bootRef = useRef(false);
  const stepStateRef = useRef(new Map<string, { status: Step['status']; traceCount: number }>());
  const prevStatusRef = useRef(taskStatus);
  const historyRef = useRef<string[]>([]);

  const pushLines = useCallback((items: { kind: LineKind; text: string }[]) => {
    if (items.length === 0) return;
    setLines((prev) => {
      const next = [...prev, ...items.map((it) => ({ id: ++idRef.current, ...it }))];
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  }, []);

  // Boot banner (once per app session)
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    pushLines([
      { kind: 'system', text: 'Deku Computer v1.0 — booting virtual sandbox…' },
      { kind: 'system', text: 'owner: deku (AI agent) · only Deku executes commands here' },
      { kind: 'system', text: 'you may propose commands — Deku reviews each one and decides whether to run it' },
      { kind: 'system', text: 'everything runs isolated in this browser tab; nothing touches your device or real servers' },
      { kind: 'system', text: "type `help` for commands · `exit` closes the terminal" },
    ]);
  }, [pushLines]);

  // Keep the session log pinned to the latest line
  useEffect(() => {
    if (!isOpen) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, isOpen]);

  // Stream the agent's task steps into the terminal as Deku executions
  useEffect(() => {
    const list = steps ?? [];
    const fresh: { kind: LineKind; text: string }[] = [];
    for (const step of list) {
      const prev = stepStateRef.current.get(step.id);
      const trace = step.trace ?? [];
      if (!prev) {
        stepStateRef.current.set(step.id, { status: step.status, traceCount: trace.length });
        if (step.status !== 'pending') {
          fresh.push({ kind: 'agent-command', text: `deku step --run "${step.label}"` });
          for (const t of trace) fresh.push({ kind: 'agent-output', text: t });
          if (step.status === 'completed') fresh.push({ kind: 'agent-done', text: `${step.label} — completed` });
          if (step.status === 'error') fresh.push({ kind: 'agent-fail', text: `${step.label} — failed` });
        }
        continue;
      }
      if (trace.length > prev.traceCount) {
        for (const t of trace.slice(prev.traceCount)) fresh.push({ kind: 'agent-output', text: t });
      }
      if (step.status !== prev.status) {
        if (step.status === 'running' && prev.status === 'pending') {
          fresh.push({ kind: 'agent-command', text: `deku step --run "${step.label}"` });
        }
        if (step.status === 'completed' && prev.status !== 'completed') {
          fresh.push({ kind: 'agent-done', text: `${step.label} — completed` });
        }
        if (step.status === 'error' && prev.status !== 'error') {
          fresh.push({ kind: 'agent-fail', text: `${step.label} — failed` });
        }
      }
      stepStateRef.current.set(step.id, { status: step.status, traceCount: trace.length });
    }
    pushLines(fresh);
  }, [steps, pushLines]);

  // Announce task lifecycle transitions
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = taskStatus;
    if (!taskStatus || taskStatus === prev) return;
    if (taskStatus === 'running') {
      pushLines([{ kind: 'system', text: 'Deku started a task — streaming its steps into this terminal.' }]);
    } else if (taskStatus === 'completed') {
      pushLines([{ kind: 'system', text: 'Task completed — sandbox session preserved.' }]);
    } else if (taskStatus === 'error') {
      pushLines([{ kind: 'output-error', text: 'Task ended with an error.' }]);
    }
  }, [taskStatus, pushLines]);

  // Clear any pending proposal reviews on unmount
  useEffect(() => {
    const timers = pendingRef.current;
    return () => { timers.forEach((t) => window.clearTimeout(t)); };
  }, []);

  const buildCtx = useCallback((): SandboxStatusContext | undefined => {
    const list = steps ?? [];
    if (!taskStatus && list.length === 0) return undefined;
    return {
      taskStatus,
      stepsTotal: list.length,
      stepsRunning: list.filter((s) => s.status === 'running').length,
      stepsCompleted: list.filter((s) => s.status === 'completed').length,
      stepsFailed: list.filter((s) => s.status === 'error').length,
    };
  }, [steps, taskStatus]);

  const clearLog = useCallback(() => {
    setLines([]);
    pushLines([{ kind: 'system', text: 'Session log cleared.' }]);
  }, [pushLines]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = input.trim();
    if (!cmd) return;
    setInput('');

    historyRef.current.push(cmd);
    if (historyRef.current.length > 50) historyRef.current.shift();

    const bin = cmd.split(/\s+/)[0].toLowerCase();
    if (bin === 'exit' || bin === 'quit') { onClose(); return; }
    if (bin === 'clear') { clearLog(); return; }
    if (bin === 'history') {
      pushLines(historyRef.current.map((h) => ({ kind: 'output' as const, text: h })));
      return;
    }

    // Hybrid flow: the user only proposes; Deku reviews and executes.
    pushLines([{ kind: 'user', text: cmd }]);
    const timer = window.setTimeout(() => {
      const decision = reviewProposal(cmd);
      pushLines([{ kind: decision.approved ? 'verdict-ok' : 'verdict-no', text: decision.reason }]);
      if (!decision.approved) return;
      const result = sandboxRef.current!.execute(cmd, buildCtx());
      pushLines([{ kind: 'command', text: cmd }]);
      for (const line of result.lines) {
        pushLines([{ kind: result.ok ? 'output' : 'output-error', text: line }]);
      }
    }, REVIEW_DELAY_MS);
    pendingRef.current.push(timer);
  };

  return (
    <Sheet open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-xl p-0 gap-0 bg-[#0c0f16] border-zinc-800 text-zinc-100 flex flex-col overflow-hidden"
      >
        <SheetHeader className="shrink-0 px-4 sm:px-5 py-3.5 pr-14 border-b border-zinc-800/80 bg-[#0c0f16]">
          <div className="flex items-center gap-3">
            <span className="h-9 w-9 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0">
              <SquareTerminal size={18} strokeWidth={2.2} className="text-emerald-400" />
            </span>
            <div className="min-w-0">
              <SheetTitle className="text-[15px] font-bold text-zinc-50 leading-tight">Deku Computer</SheetTitle>
              <SheetDescription className="text-[11px] text-zinc-500 leading-tight mt-0.5">
                Virtual sandbox · only Deku executes commands
              </SheetDescription>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {taskStatus === 'running' ? (
                <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 text-[10px] font-bold tracking-wide text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  TASK RUNNING
                </span>
              ) : (
                <span className="rounded-full bg-zinc-800/80 border border-zinc-700/60 px-2 py-0.5 text-[10px] font-bold tracking-wide text-zinc-500">
                  SANDBOX READY
                </span>
              )}
              <button
                type="button"
                onClick={clearLog}
                title="Clear session log"
                aria-label="Clear session log"
                className="h-7 w-7 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/5 transition-colors cursor-pointer"
              >
                <Trash2 size={14} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </SheetHeader>

        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-label="Deku Computer session log"
          className="flex-1 overflow-y-auto px-4 sm:px-5 py-3 font-mono text-[12.5px] leading-[1.65] bg-[#0c0f16]"
        >
          {lines.map((line) => {
            const style = LINE_STYLES[line.kind];
            return (
              <div key={line.id} className={cn('whitespace-pre-wrap break-words', style.body)}>
                {style.prefix && (
                  <span className={cn('select-none', style.prefixCls)}>{style.prefix}</span>
                )}
                <span>{line.text}</span>
              </div>
            );
          })}
        </div>

        <form
          onSubmit={handleSubmit}
          className="shrink-0 border-t border-zinc-800/80 px-3 sm:px-4 py-2.5 flex items-center gap-2 bg-[#0e1219]"
        >
          <span className="font-mono text-[12px] text-cyan-400 shrink-0 select-none">you@propose:~$</span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Propose a command — Deku decides whether to run it"
            aria-label="Propose a command to Deku"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 min-w-0 bg-transparent font-mono text-[13px] text-zinc-100 placeholder:text-zinc-600 outline-none"
          />
        </form>
      </SheetContent>
    </Sheet>
  );
}