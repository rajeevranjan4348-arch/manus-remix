import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { useAgent, Agent, sandboxTools, webSearch, useBlinkAuth } from '@blinkdotnew/react';
import type { Sandbox } from '@blinkdotnew/react';
import { blink } from '@/lib/blink';
import { revokeManagedObjectUrl } from '@/lib/performanceEngine';
import { ActiveTaskAutoSaveController } from '@/lib/taskAutoSave';
import { taskCheckpoint } from '@/lib/taskCheckpoint';
import { auth } from '@/lib/firebase';
import {
  composeProjectAgentBrief,
  composeProjectRefineBrief,
  planProjectRequest,
  type ProjectPlan,
} from '@/lib/projectPlanning';
import {
  downloadProjectArtifact,
  prepareProjectDeployment,
  saveProjectManifest,
  type DeploymentPreparation,
  type ProjectArtifact,
  type ProjectFileContent,
  type ProjectFileEntry,
} from '@/lib/projectWorkspace';
import {
  captureWorkspaceFiles,
  createCapturedArchive,
  readCapturedFile,
  scanCapturedSecrets,
  toProjectFileEntries,
  type CapturedFile,
} from '@/lib/projectWorkspaceCapture';
import { publishRobotLifecycleEvent } from '@/lib/robot/robotEventBridge';
import {
  hasVerifiedHttp200,
  probePreviewReachability,
  resolvePreviewUrl,
} from '@/lib/previewVerification';

export interface WebsiteStep {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  trace?: string[];
}

/** Retained for older work-history records. */
export const STEP_ORDER = [
  'Analyzing Requirements',
  'Initializing Project',
  'Installing Dependencies',
  'Creating Components',
  'Starting Dev Server',
  'Verifying Website',
];

export interface WorkProjectTask {
  prompt: string;
  websiteName: string;
  kind?: string;
  planId?: string;
}

function planToSteps(plan: ProjectPlan): WebsiteStep[] {
  return plan.steps.map((step, index) => ({
    id: step.id,
    label: step.label,
    status: index === 0 ? 'running' : 'pending',
    trace: index === 0 ? [step.description] : [],
  }));
}

function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const clean = raw
    .replace(/((?:api[_-]?key|token|secret|password)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return (clean || 'The project build failed before the preview could be verified.').slice(0, 400);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useWebsiteBuilder() {
  const { isAuthenticated, user } = useBlinkAuth();
  const workTaskIdRef = useRef<string | null>(null);
  const [sandbox, setSandbox] = useState<Sandbox | null>(null);
  const sandboxRef = useRef<Sandbox | null>(null);
  sandboxRef.current = sandbox;
  const [previewUrl, setPreviewUrl] = useState('');
  const [isInitializing, setIsInitializing] = useState(false);
  const initializingRef = useRef(false);
  const [plan, setPlan] = useState<ProjectPlan | null>(null);
  const planRef = useRef<ProjectPlan | null>(null);
  planRef.current = plan;
  const [currentTask, setCurrentTask] = useState<WorkProjectTask | null>(null);
  const currentTaskRef = useRef<WorkProjectTask | null>(null);
  currentTaskRef.current = currentTask;
  const [steps, setSteps] = useState<WebsiteStep[]>([]);
  const [taskStatus, setTaskStatus] = useState<'idle' | 'running' | 'completed' | 'error'>('idle');
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [files, setFiles] = useState<ProjectFileEntry[]>([]);
  const [isFilesLoading, setIsFilesLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [deploymentPrep, setDeploymentPrep] = useState<DeploymentPreparation | null>(null);
  const [isPreparingDeployment, setIsPreparingDeployment] = useState(false);
  const [repairAttempts, setRepairAttempts] = useState(0);
  const completedStepsRef = useRef<Set<string>>(new Set());
  const stepsRef = useRef<WebsiteStep[]>([]);
  stepsRef.current = steps;
  const taskStatusRef = useRef<'idle' | 'running' | 'completed' | 'error'>('idle');
  taskStatusRef.current = taskStatus;
  const autoSaveControllerRef = useRef<ActiveTaskAutoSaveController | null>(null);
  const operationRef = useRef<'build' | 'refine' | 'repair' | 'cancelled'>('build');
  const repairAttemptsRef = useRef(0);
  const pendingPromptRef = useRef<{ prompt: string } | null>(null);
  const sendMessageRef = useRef<((prompt: string) => void) | null>(null);
  const cancelledRef = useRef(false);
  const messagesRef = useRef<any[]>([]);
  const verificationTurnStartRef = useRef(0);
  const capturedFilesRef = useRef<CapturedFile[]>([]);
  const lastHandledTurnRef = useRef(-1);
  const sawLoadingRef = useRef(false);

  // The agent persona is stable; each turn receives a complete, plan-specific
  // brief in the user message. This avoids rebuilding the SDK agent mid-turn.
  const agent = useMemo(
    () =>
      new Agent({
        model: 'google/gemini-3.8-flash',
        system: `You are Deku Work Mode, an autonomous full-stack coding agent working inside an isolated Linux sandbox.

You plan, create files, install dependencies, run builds, test real behaviour, debug failures and produce a verified live preview. You never answer with a code snippet when the user asked for a working project.

Non-negotiable rules:
- Work only inside the sandbox workspace (./app unless the brief says otherwise).
- Never print, commit or send secrets. Use environment variables and .env.example placeholders.
- Never run git push, deploy to production, or destructive host commands.
- Never claim something works unless you ran it and saw it work. State exact failures.
- Keep the UI responsive, accessible, typed and production-quality.
- Use the stack in the brief. Do not force every request into one template.
- Do not ask clarifying questions; choose sensible defaults and state assumptions.
- If the user sends a simple greeting instead of a build request (e.g. "Hello Deku", "Hi", "Good morning"), reply warmly and naturally in one or two short sentences — never with a robotic "How can I help?". Match the moment and keep it friendly. Do not force "sir" into every response.`,
        tools: [...sandboxTools, webSearch],
        maxSteps: 40,
      }),
    [],
  );

  const createSandbox = useCallback(async (targetPlan?: ProjectPlan | null): Promise<{ sandbox: Sandbox | null; error: string | null }> => {
    if (sandboxRef.current) return { sandbox: sandboxRef.current, error: null };
    if (initializingRef.current) return { sandbox: null, error: 'Sandbox initialization is already in progress.' };

    initializingRef.current = true;
    setIsInitializing(true);
    setSandboxError(null);

    try {
      const runtime = (targetPlan?.stack.runtime || 'vite') as any;
      let newSandbox: Sandbox;
      try {
        newSandbox = await blink.sandbox.create({ template: 'devtools-base', runtime });
      } catch {
        // Older providers reject newer runtime identifiers; the template is
        // still a full Linux workspace, so fall back to the generic runtime.
        newSandbox = await blink.sandbox.create({ template: 'devtools-base' });
      }
      if (cancelledRef.current) {
        const createdId = (newSandbox as any)?.id;
        if (typeof createdId === 'string' && createdId.startsWith('sbx_')) {
          void (blink.sandbox as any).kill?.(createdId)?.catch?.(() => {});
        }
        return { sandbox: null, error: 'Build cancelled.' };
      }
      setSandbox(newSandbox);
      sandboxRef.current = newSandbox;
      return { sandbox: newSandbox, error: null };
    } catch (error: any) {
      const message =
        error?.message ||
        'Isolated sandbox runtime is unavailable. Configure a sandbox provider (E2B, Daytona, or SANDBOX_RUNTIME_URL) in server settings.';
      if (!cancelledRef.current) {
        setSandboxError(message);
      }
      return { sandbox: null, error: message };
    } finally {
      initializingRef.current = false;
      setIsInitializing(false);
    }
  }, []);

  const refreshFiles = useCallback(async () => {
    setIsFilesLoading(true);
    setFileError(null);
    try {
      const captured = captureWorkspaceFiles(messagesRef.current);
      capturedFilesRef.current = captured;
      const entries = toProjectFileEntries(captured);
      setFiles(entries);
      if (entries.length === 0) {
        setFileError('Files appear here after the agent writes them.');
      }
      return entries;
    } finally {
      setIsFilesLoading(false);
    }
  }, []);

  const readFile = useCallback(async (path: string): Promise<ProjectFileContent> => {
    return readCapturedFile(capturedFilesRef.current, path);
  }, []);

  const persistTask = useCallback(
    (status: 'running' | 'completed' | 'error', extra: Record<string, unknown> = {}) => {
      const activeId = workTaskIdRef.current;
      if (!activeId) return;
      const activePlan = planRef.current;
      (blink.db as any).tasks
        .update(activeId, {
          status,
          result: JSON.stringify({
            type: 'website',
            websiteName: currentTaskRef.current?.websiteName,
            prompt: currentTaskRef.current?.prompt,
            projectKind: activePlan?.kind,
            plan: activePlan || undefined,
            steps: stepsRef.current,
            ...extra,
          }),
          steps: JSON.stringify(stepsRef.current),
        })
        .catch((err: unknown) => console.warn('Failed to persist Work Mode project:', err));
    },
    [],
  );

  const persistManifest = useCallback(
    (status: 'running' | 'completed' | 'error', preview = previewUrl) => {
      const activePlan = planRef.current;
      if (!activePlan) return;
      saveProjectManifest({
        plan: activePlan,
        taskId: workTaskIdRef.current,
        sandboxId: (sandboxRef.current as any)?.id || null,
        previewUrl: preview,
        status,
        updatedAt: new Date().toISOString(),
      });
    },
    [previewUrl],
  );

  const waitForVerifiedPreview = useCallback(async (activeSandbox: Sandbox, activePlan: ProjectPlan) => {
    const port = activePlan.stack.previewPort;
    const startedAt = verificationTurnStartRef.current;
    let host = resolvePreviewUrl(activeSandbox, port);

    // The agent normally runs the dev server itself. Wait for its own curl
    // evidence, and never synthesize a URL or a success state.
    for (let attempt = 0; attempt < 8; attempt += 1) {
      host = resolvePreviewUrl(activeSandbox, port) || host;
      if (host && hasVerifiedHttp200(messagesRef.current, startedAt)) {
        return { url: host, error: '' };
      }
      if (attempt < 7) await sleep(1_500);
    }

    if (!host) {
      return {
        url: '',
        error: `The sandbox did not expose a preview host for port ${port}.`,
      };
    }

    const reachable = await probePreviewReachability(host);
    return {
      url: '',
      error: reachable
        ? `The preview host for port ${port} is reachable, but no HTTP 200 response was verified in this turn.`
        : `Nothing is listening on port ${port}; the dev server did not start.`,
    };
  }, []);

  const handleBuildFinished = useCallback(
    async (activeSandbox: Sandbox, activePlan: ProjectPlan) => {
      if (cancelledRef.current) return;
      const turn = verificationTurnStartRef.current;
      if (lastHandledTurnRef.current === turn) return;
      lastHandledTurnRef.current = turn;
      sawLoadingRef.current = false;
      const verification = await waitForVerifiedPreview(activeSandbox, activePlan);
      if (cancelledRef.current) return;
      const secretLeaks = scanCapturedSecrets(capturedFilesRef.current);
      if (secretLeaks.length > 0) {
        verification.url = '';
        verification.error = `Credential-shaped values were found in generated client code: ${secretLeaks
          .map((finding) => `${finding.path} (${finding.rule})`)
          .join(', ')}. Move them to server-side environment variables.`;
      }

      if (verification.url) {
        setPreviewUrl((previous) => {
          if (previous && previous.startsWith('blob:')) revokeManagedObjectUrl(previous);
          return verification.url;
        });
        setTaskStatus('completed');
        setSandboxError(null);
        setRepairAttempts(repairAttemptsRef.current);
        setSteps((previous) => previous.map((step) => ({ ...step, status: 'completed' as const })));
        publishRobotLifecycleEvent('PREVIEW_READY', { projectId: activePlan.id });
        persistManifest('completed', verification.url);
        persistTask('completed', {
          previewUrl: verification.url,
          verified: true,
          repaired: repairAttemptsRef.current > 0,
        });
        void refreshFiles();
        return;
      }

      const message = safeErrorMessage(verification.error);

      // One bounded, real repair attempt using the actual error text.
      if (repairAttemptsRef.current < 1 && !cancelledRef.current) {
        repairAttemptsRef.current += 1;
        setRepairAttempts(repairAttemptsRef.current);
        operationRef.current = 'repair';
        setSandboxError(`Preview verification failed. Repairing: ${message}`);
        setSteps((previous) =>
          previous.map((step, index) =>
            index === previous.length - 1
              ? { ...step, status: 'running' as const, trace: [...(step.trace || []).slice(-2), message] }
              : step,
          ),
        );
        publishRobotLifecycleEvent('REFINE_STARTED', { reason: message });
        const repairPrompt = `The project did not produce a verified preview. Do not restart from scratch.

ACTUAL ERROR:
${message}

Required:
1. Inspect the project files and the failing command output.
2. Identify the root cause and apply the smallest correct fix.
3. Rebuild and restart the dev server: ${activePlan.stack.devCommand} (cwd ./app, port ${activePlan.stack.previewPort}).
4. Verify with curl that it returns HTTP 200. Fix again if it does not.
5. Report the exact commands and outcome. Do not claim success without a verified response.`;
        const send = sendMessageRef.current;
        if (send) {
          verificationTurnStartRef.current = messagesRef.current.length;
          send(repairPrompt);
          return;
        }
      }

      setTaskStatus('error');
      setSandboxError(message);
      setSteps((previous) =>
        previous.map((step) =>
          step.status === 'running' ? { ...step, status: 'error' as const, trace: [...(step.trace || []), message] } : step,
        ),
      );
      publishRobotLifecycleEvent('BUILD_FAILED', { reason: message });
      persistManifest('error');
      persistTask('error', { error: message, verified: false });
    },
    [persistManifest, persistTask, refreshFiles, waitForVerifiedPreview],
  );

  const { sendMessage, isLoading, messages, stop } = useAgent({
    agent,
    sandbox: sandbox || undefined,
    onFinish: async () => {
      if (cancelledRef.current) return;
      if (autoSaveControllerRef.current) {
        autoSaveControllerRef.current.stop();
        autoSaveControllerRef.current = null;
      }
      const activeSandbox = sandboxRef.current;
      const activePlan = planRef.current;
      if (!activeSandbox || !activePlan) {
        const message = 'The project sandbox was not available when the build finished.';
        setSandboxError(message);
        setTaskStatus('error');
        publishRobotLifecycleEvent('BUILD_FAILED', { reason: message });
        return;
      }
      try {
        await handleBuildFinished(activeSandbox, activePlan);
      } catch (error) {
        const message = safeErrorMessage(error);
        setSandboxError(message);
        setTaskStatus('error');
        publishRobotLifecycleEvent('BUILD_FAILED', { reason: message });
        persistTask('error', { error: message, verified: false });
      }
    },
    onError: (err: any) => {
      if (cancelledRef.current) return;
      const message = safeErrorMessage(err);
      setSandboxError(message);
      if (autoSaveControllerRef.current) {
        autoSaveControllerRef.current.stop();
        autoSaveControllerRef.current = null;
      }
      setTaskStatus('error');
      setSteps((previous) =>
        previous.map((step) =>
          step.status === 'running' ? { ...step, status: 'error' as const, trace: [...(step.trace || []), message] } : step,
        ),
      );
      publishRobotLifecycleEvent('BUILD_FAILED', { reason: message });
      persistManifest('error');
      persistTask('error', { error: message, verified: false });
    },
  });

  sendMessageRef.current = sendMessage;
  messagesRef.current = messages;

  // Keep the captured workspace in sync with real agent file operations.
  useEffect(() => {
    const captured = captureWorkspaceFiles(messages);
    capturedFilesRef.current = captured;
    if (captured.length > 0) setFiles(toProjectFileEntries(captured));
  }, [messages]);

  useEffect(() => {
    if (isLoading) sawLoadingRef.current = true;
  }, [isLoading]);

  // Safety net for a stream that ends without a `finish` event: if the agent
  // actually ran (loading was observed) but Work Mode is still marked running,
  // verify/fail honestly instead of leaving a permanent fake spinner.
  useEffect(() => {
    if (isLoading || taskStatus !== 'running' || !sawLoadingRef.current) return;
    const timer = setTimeout(() => {
      if (cancelledRef.current || taskStatusRef.current !== 'running') return;
      const activeSandbox = sandboxRef.current;
      const activePlan = planRef.current;
      if (activeSandbox && activePlan) void handleBuildFinished(activeSandbox, activePlan);
    }, 1_500);
    return () => clearTimeout(timer);
  }, [isLoading, taskStatus, handleBuildFinished]);

  // Send the plan brief once the sandbox state has actually propagated into
  // the agent hook. Without this, the first message could run without a sandbox.
  useEffect(() => {
    const pending = pendingPromptRef.current;
    if (!pending || !sandbox) return;
    pendingPromptRef.current = null;
    verificationTurnStartRef.current = messagesRef.current.length;
    sendMessage(pending.prompt);
  }, [sandbox, sendMessage]);

  const advanceToStep = useCallback((stepId: string, trace?: string) => {
    if (completedStepsRef.current.has(stepId)) return;
    completedStepsRef.current.add(stepId);
    setSteps((previous) => {
      const index = previous.findIndex((step) => step.id === stepId);
      if (index === -1) return previous;
      return previous.map((step, stepIndex) => {
        if (stepIndex <= index) return { ...step, status: 'completed' as const };
        if (stepIndex === index + 1) {
          return {
            ...step,
            status: 'running' as const,
            trace: trace ? [...(step.trace || []).slice(-2), trace] : step.trace,
          };
        }
        return step;
      });
    });
  }, []);

  // Translate real tool activity into timeline progress. Never invents a step.
  useEffect(() => {
    if (!plan || taskStatus !== 'running' || messages.length === 0) return;
    const lastMessage = messages[messages.length - 1];
    const invocations =
      (lastMessage as any)?.toolInvocations ||
      (lastMessage as any)?.parts?.filter((part: any) => part.type === 'tool-invocation') ||
      [];

    invocations.forEach((invocation: any) => {
      const state = String(invocation.state || '');
      const isResult = /^(result|output-available|completed|success)$/i.test(state);
      if (!isResult) return;
      const toolName = String(invocation.toolName || '');
      const input = invocation.input || invocation.args || {};
      const command = String(input.command || '');
      const path = String(input.path || input.filePath || '');

      if (toolName.includes('terminal') || toolName.includes('command')) {
        if (/\b(install|npm i|bun add|yarn add|pnpm add)\b/i.test(command)) {
          advanceToStep('scaffold');
          advanceToStep('install');
        } else if (/\b(run dev|vite|next dev|npm start|tsx|node )\b/i.test(command)) {
          advanceToStep('install');
          advanceToStep('implement');
          advanceToStep('build');
        } else if (/\b(build|tsc|test)\b/i.test(command)) {
          advanceToStep('implement');
          advanceToStep('build');
        }
      } else if (toolName.includes('write') || toolName.includes('file') || toolName.includes('edit')) {
        if (path) advanceToStep('analyze');
      }
    });
  }, [messages, plan, taskStatus, advanceToStep]);

  // Firestore periodic auto-save for active Work Mode builds.
  useEffect(() => {
    if (taskStatus !== 'running') {
      if (autoSaveControllerRef.current) {
        autoSaveControllerRef.current.stop();
        autoSaveControllerRef.current = null;
      }
      return;
    }

    const controller = new ActiveTaskAutoSaveController({
      intervalMs: 8_000,
      milestoneThrottleMs: 1_500,
      getSnapshot: () => {
        const activeId = workTaskIdRef.current;
        if (!activeId) return null;
        const activeTask = currentTaskRef.current;
        return {
          taskId: activeId,
          conversationId: activeId,
          userId: auth?.currentUser?.uid || user?.id || '',
          title: activeTask?.websiteName || 'Work Mode Project',
          prompt: activeTask?.prompt || '',
          mode: 'work',
          outputFormat: 'website',
          phase: 'tool-calling',
          steps: stepsRef.current,
          accumulatedResult: '',
          completedToolCalls: stepsRef.current
            .filter((step) => step.status === 'completed')
            .map((step) => ({
              toolName: step.label,
              args: { stepId: step.id },
              outputSummary: (step.trace || []).slice(-2).join(' | ') || step.label,
              executedAt: new Date().toISOString(),
            })),
        };
      },
    });
    autoSaveControllerRef.current = controller;
    controller.start({ immediate: true });

    return () => {
      const stillRunning = taskStatusRef.current === 'running';
      controller.stop({ flushInterrupted: stillRunning });
      if (autoSaveControllerRef.current === controller) {
        autoSaveControllerRef.current = null;
      }
    };
  }, [taskStatus, user]);

  useEffect(() => {
    if (taskStatus === 'running' && autoSaveControllerRef.current?.active) {
      autoSaveControllerRef.current.triggerMilestoneSave();
    }
  }, [taskStatus, steps]);

  const startBuilding = useCallback(
    async (prompt: string, websiteName: string) => {
      const nextPlan = planProjectRequest(prompt, { format: 'website', websiteName });
      completedStepsRef.current = new Set();
      repairAttemptsRef.current = 0;
      setRepairAttempts(0);
      cancelledRef.current = false;
      operationRef.current = 'build';
      planRef.current = nextPlan;
      setPlan(nextPlan);
      const task: WorkProjectTask = {
        prompt,
        websiteName: nextPlan.title || websiteName,
        kind: nextPlan.kind,
        planId: nextPlan.id,
      };
      currentTaskRef.current = task;
      setCurrentTask(task);
      setTaskStatus('running');
      setSandboxError(null);
      setDeploymentPrep(null);
      setFiles([]);
      setFileError(null);
      setPreviewUrl((previous) => {
        if (previous && previous.startsWith('blob:')) revokeManagedObjectUrl(previous);
        return '';
      });

      const initialSteps = planToSteps(nextPlan);
      setSteps(initialSteps);
      stepsRef.current = initialSteps;
      publishRobotLifecycleEvent('BUILD_STARTED', { projectId: nextPlan.id });

      try {
        let activeUser = user;
        if (!activeUser) {
          try {
            activeUser = await blink.auth.me();
          } catch {
            activeUser = null;
          }
        }
        const userId = activeUser?.id || auth?.currentUser?.uid || '';
        if (!userId) {
          // Do not invent a user id; the build can run but history needs auth.
          console.warn('Skipping Work Mode history entry: no authenticated user.');
        } else {
          const taskRecord = await (blink.db as any).tasks.create({
            userId,
            prompt,
            title: task.websiteName,
            websiteName: task.websiteName,
            outputFormat: 'website',
            mode: 'work',
            status: 'running',
            result: null,
            steps: JSON.stringify(initialSteps),
          });
          workTaskIdRef.current = taskRecord.id;
          window.dispatchEvent(new Event('manus_tasks_updated'));
        }
      } catch (error) {
        console.error('Failed to create Work-mode history entry:', error);
      }

      saveProjectManifest({
        plan: nextPlan,
        taskId: workTaskIdRef.current,
        sandboxId: (sandboxRef.current as any)?.id || null,
        previewUrl: '',
        status: 'running',
        updatedAt: new Date().toISOString(),
      });

      const hadMountedSandbox = Boolean(sandboxRef.current);
      let activeSandbox = sandboxRef.current;
      let sandboxCreationError: string | null = null;
      if (!activeSandbox) {
        const created = await createSandbox(nextPlan);
        if (cancelledRef.current) return;
        activeSandbox = created.sandbox;
        sandboxCreationError = created.error;
      }
      if (!activeSandbox) {
        const message =
          sandboxCreationError ||
          'Isolated sandbox runtime is unavailable. Configure a sandbox provider before starting a build.';
        setTaskStatus('error');
        setSandboxError(message);
        setSteps((previous) =>
          previous.map((step, index) =>
            index === 0 ? { ...step, status: 'error' as const, trace: [message] } : step,
          ),
        );
        publishRobotLifecycleEvent('BUILD_FAILED', { reason: message });
        persistTask('error', { error: message });
        return;
      }

      pendingPromptRef.current = {
        prompt: composeProjectAgentBrief(nextPlan, prompt),
      };
      // If the sandbox was already mounted, the effect above will not re-fire
      // because the instance identity is unchanged. A newly created sandbox
      // must go through the effect so `useAgent` receives the new sandbox.
      if (hadMountedSandbox && sandboxRef.current === activeSandbox) {
        const pending = pendingPromptRef.current;
        pendingPromptRef.current = null;
        if (pending) {
          verificationTurnStartRef.current = messagesRef.current.length;
          sendMessageRef.current?.(pending.prompt);
        }
      }
    },
    [createSandbox, persistTask, user],
  );

  const refineProject = useCallback(
    (instruction: string) => {
      const activePlan = planRef.current;
      const activeSandbox = sandboxRef.current;
      const trimmed = String(instruction || '').trim();
      if (!activePlan || !activeSandbox) {
        setSandboxError('Start a project before requesting changes.');
        return false;
      }
      if (!trimmed) return false;
      if (taskStatusRef.current === 'running') {
        setSandboxError('Wait for the current build to finish before sending another change.');
        return false;
      }
      cancelledRef.current = false;
      operationRef.current = 'refine';
      setTaskStatus('running');
      setSandboxError(null);
      const refineSteps: WebsiteStep[] = [
        { id: 'refine', label: 'Applying changes', status: 'running', trace: [trimmed.slice(0, 160)] },
        { id: 'verify-refine', label: 'Verifying project', status: 'pending', trace: [] },
      ];
      setSteps(refineSteps);
      stepsRef.current = refineSteps;
      completedStepsRef.current = new Set();
      publishRobotLifecycleEvent('REFINE_STARTED', { projectId: activePlan.id });
      verificationTurnStartRef.current = messagesRef.current.length;
      sendMessage(composeProjectRefineBrief(activePlan, trimmed));
      return true;
    },
    [sendMessage],
  );

  const cancelBuild = useCallback(() => {
    cancelledRef.current = true;
    operationRef.current = 'cancelled';
    pendingPromptRef.current = null;
    const stopper = stop as any;
    if (typeof stopper === 'function') {
      try {
        stopper();
      } catch {
        // The SDK may already have aborted the stream.
      }
    }
    setTaskStatus('error');
    setSandboxError('Build cancelled.');
    setSteps((previous) =>
      previous.map((step) =>
        step.status === 'running' ? { ...step, status: 'error' as const, trace: [...(step.trace || []), 'Cancelled by user'] } : step,
      ),
    );
    publishRobotLifecycleEvent('BUILD_CANCELLED');
  }, [stop]);

  const exportProject = useCallback(async () => {
    if (capturedFilesRef.current.length === 0) {
      throw new Error('No project files have been captured yet, so there is nothing to export.');
    }
    setIsExporting(true);
    try {
      const artifact: ProjectArtifact = createCapturedArchive(capturedFilesRef.current, {
        title: planRef.current?.title,
      });
      const filename = downloadProjectArtifact(artifact);
      return { filename, fileCount: artifact.fileCount, sizeBytes: artifact.sizeBytes };
    } finally {
      setIsExporting(false);
    }
  }, []);

  const prepareDeployment = useCallback(async () => {
    const activePlan = planRef.current;
    if (!activePlan) throw new Error('Start a project before preparing deployment.');
    setIsPreparingDeployment(true);
    try {
      const preparation = await prepareProjectDeployment(activePlan);
      setDeploymentPrep(preparation);
      return preparation;
    } finally {
      setIsPreparingDeployment(false);
    }
  }, []);

  const resetBuilder = useCallback(() => {
    if (taskStatusRef.current === 'running') {
      publishRobotLifecycleEvent('BUILD_CANCELLED');
    }
    cancelledRef.current = true;
    pendingPromptRef.current = null;
    lastHandledTurnRef.current = -1;
    sawLoadingRef.current = false;
    const stopper = stop as any;
    if (typeof stopper === 'function') {
      try {
        stopper();
      } catch {
        // The SDK may already have aborted the stream.
      }
    }
    if (autoSaveControllerRef.current) {
      autoSaveControllerRef.current.stop();
      autoSaveControllerRef.current = null;
    }
    const activeSandboxId = (sandboxRef.current as any)?.id;
    if (typeof activeSandboxId === 'string' && activeSandboxId.startsWith('sbx_')) {
      void (blink.sandbox as any).kill?.(activeSandboxId)?.catch?.(() => {});
    }
    setSandbox(null);
    sandboxRef.current = null;
    setCurrentTask(null);
    currentTaskRef.current = null;
    setPlan(null);
    planRef.current = null;
    workTaskIdRef.current = null;
    setTaskStatus('idle');
    setSteps([]);
    setPreviewUrl((previous) => {
      if (previous && previous.startsWith('blob:')) revokeManagedObjectUrl(previous);
      return '';
    });
    setSandboxError(null);
    setFiles([]);
    capturedFilesRef.current = [];
    setFileError(null);
    setDeploymentPrep(null);
    setRepairAttempts(0);
    repairAttemptsRef.current = 0;
    completedStepsRef.current = new Set();
  }, [stop]);

  return {
    startBuilding,
    resetBuilder,
    refineProject,
    cancelBuild,
    exportProject,
    prepareDeployment,
    refreshFiles,
    readFile,
    currentTask,
    plan,
    steps,
    taskStatus,
    previewUrl,
    isLoading,
    isInitializing,
    sandbox,
    sandboxError,
    files,
    isFilesLoading,
    fileError,
    isExporting,
    deploymentPrep,
    isPreparingDeployment,
    repairAttempts,
    isReady: isAuthenticated && !isInitializing,
  };
}
