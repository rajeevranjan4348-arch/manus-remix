/**
 * Universal Builder capability service for Deku AI Work Mode.
 *
 * Turns a natural-language project request into a working project by
 * orchestrating: classification → planning → AI generation (strict JSON
 * multi-file output) → static verification → bounded automatic self-repair →
 * sandboxed preview assembly. Follows the exact conventions of the existing
 * capability services (capabilityCore, gameStudioService).
 *
 * Honesty rules enforced here:
 *  - No file is ever reported as created unless it exists in the result.
 *  - Projects that fail verification are returned with verified:false and
 *    the real diagnostic errors, never a fake success.
 *  - No secrets, paid infrastructure calls, or untrusted code execution
 *    happen in this service; static verification only.
 */

import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  createExecutionId,
  generateContentWithModelFallback,
  getCapabilityGeminiClient,
  recordCapabilityExecution,
  throwIfAborted,
} from './capabilityCore';
import {
  assembleProjectPreviewHtml,
  buildRepairInstruction,
  buildUniversalPlan,
  inspectProjectDiagnostics,
  PROJECT_LIMITS,
  selectStack,
  type ProjectDiagnostics,
  type ProjectFileInput,
  type UniversalBuildPlan,
  type UniversalProjectCategory,
} from './projectPlanner';

export type UniversalBuilderAction = 'plan' | 'generate' | 'iterate' | 'debug';

export interface UniversalBuilderFile {
  path: string;
  language: string;
  content: string;
}

export interface UniversalBuilderRequest {
  action?: UniversalBuilderAction;
  prompt?: string;
  category?: string;
  files?: UniversalBuilderFile[];
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface UniversalBuilderResult {
  ok: true;
  executionId: string;
  capabilityId: 'universal_builder';
  action: UniversalBuilderAction;
  title: string;
  category: UniversalProjectCategory;
  stack: string;
  summary: string;
  plan: UniversalBuildPlan;
  files: UniversalBuilderFile[];
  previewHtml: string;
  diagnostics: ProjectDiagnostics;
  verified: boolean;
  repairAttempts: number;
  deployNotes: string[];
  model: string;
  durationMs: number;
}

const MAX_REPAIR_ATTEMPTS = 1;

function emitProgress(
  request: UniversalBuilderRequest,
  executionId: string,
  stage: string,
  label: string,
  detail?: string,
  progress?: number,
): void {
  request.onProgress?.({
    capabilityId: 'universal_builder',
    stage,
    label,
    detail,
    progress,
    timestamp: new Date().toISOString(),
  });
  void executionId;
}

function sanitizeCategory(raw: unknown): UniversalProjectCategory | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const allowed: UniversalProjectCategory[] = [
    'landing_page', 'business_website', 'portfolio_website', 'ecommerce_storefront',
    'saas_web_app', 'admin_dashboard', 'social_app', 'education_platform',
    'productivity_tool', 'ai_powered_app', 'rest_api', 'utility_tool',
    'game_arcade_2d', 'game_runner', 'game_puzzle', 'game_board_card', 'game_3d_lite',
  ];
  const found = allowed.find((c) => c === raw.trim());
  return found;
}

function sanitizeFiles(raw: unknown): UniversalBuilderFile[] {
  if (!Array.isArray(raw)) return [];
  const files: UniversalBuilderFile[] = [];
  for (const item of raw.slice(0, PROJECT_LIMITS.maxFiles)) {
    if (!item || typeof item !== 'object') continue;
    const path = typeof (item as any).path === 'string' ? (item as any).path.trim() : '';
    const content = typeof (item as any).content === 'string' ? (item as any).content : '';
    if (!path || !content) continue;
    const language =
      typeof (item as any).language === 'string' && (item as any).language.trim()
        ? (item as any).language.trim()
        : path.split('.').pop()?.toLowerCase() || 'txt';
    files.push({ path, language, content });
  }
  return files;
}

/**
 * Extracts a JSON object from a model response that may wrap it in code fences.
 */
function extractJsonObject(raw: string): any | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function buildSystemInstruction(stack: string): string {
  return [
    'You are the Deku AI Universal Project Builder, an expert full-stack engineer.',
    'You generate COMPLETE, production-quality, self-contained projects from a plan.',
    '',
    'HARD REQUIREMENTS:',
    '- Respond with a single strict JSON object, no prose, no markdown fences:',
    '  {"title": string, "summary": string, "files": [{"path": string, "language": string, "content": string}]}',
    `- Include every file needed for a working ${stack} project. Never emit placeholders like "TODO" or "..." inside code.`,
    '- Browser projects MUST include index.html and use only vanilla HTML/CSS/JS (no build step, no external packages).',
    '- Every browser project must include <meta name="viewport"> and work on a 360px-wide phone screen.',
    '- Games MUST have: menu/start screen, restart after game over, visible score, keyboard AND touch controls, a requestAnimationFrame or setInterval update loop, and collision or win/lose logic where relevant.',
    '- NEVER hardcode API keys, tokens, secrets, or credentials. Read them from configuration only.',
    '- Do not call paid cloud APIs. Do not include real credentials or real user data.',
    '- Keep each file focused and under 120KB. Prefer clear modular code with comments.',
    '- Deployment: static projects are Netlify-ready as-is; API projects must run with plain "node server.js" and no native modules.',
  ].join('\n');
}

function buildUserMessage(params: {
  prompt: string;
  plan: UniversalBuildPlan;
  mode: 'generate' | 'iterate' | 'debug';
  existingFiles: UniversalBuilderFile[];
  repairInstruction?: string;
}): string {
  const { prompt, plan, mode, existingFiles, repairInstruction } = params;
  const fileManifest = plan.files.map((f) => `- ${f.path}: ${f.purpose}`).join('\n');

  if (mode === 'debug' && existingFiles.length > 0) {
    return [
      `Fix the existing project titled "${plan.title}".`,
      `User request: "${prompt.slice(0, 2000)}"`,
      '',
      repairInstruction || 'Fix the reported verification errors.',
      '',
      'Existing project files (JSON):',
      JSON.stringify(
        existingFiles.map((f) => ({ path: f.path, language: f.language, content: f.content.slice(0, 60_000) })),
      ),
    ].join('\n');
  }

  if (mode === 'iterate' && existingFiles.length > 0) {
    return [
      `Iterate on the existing project titled "${plan.title}".`,
      `User change request: "${prompt.slice(0, 2000)}"`,
      'Preserve everything that already works and apply the requested change.',
      '',
      'Existing project files (JSON):',
      JSON.stringify(
        existingFiles.map((f) => ({ path: f.path, language: f.language, content: f.content.slice(0, 60_000) })),
      ),
    ].join('\n');
  }

  return [
    `Build a complete project: "${prompt.slice(0, 4000)}"`,
    '',
    `Project title: ${plan.title}`,
    `Category: ${plan.category}`,
    `Stack: ${plan.stack} — ${plan.summary}`,
    '',
    'Required file manifest:',
    fileManifest,
    '',
    'Verification criteria the result must satisfy:',
    plan.verificationCriteria.map((c) => `- ${c}`).join('\n'),
    '',
    plan.executionNote,
  ].join('\n');
}

/**
 * Executes the Universal Builder capability.
 */
export async function executeUniversalBuilderCapability(
  request: UniversalBuilderRequest,
): Promise<UniversalBuilderResult> {
  const action: UniversalBuilderAction =
    request.action === 'plan' || request.action === 'iterate' || request.action === 'debug'
      ? request.action
      : 'generate';
  const prompt = String(request.prompt || '').trim();
  const existingFiles = sanitizeFiles(request.files);

  if (!prompt && action !== 'debug') {
    throw new CapabilityError('A project description is required.', 'INVALID_INPUT', 400, false);
  }
  if (action === 'debug' && existingFiles.length === 0) {
    throw new CapabilityError('Debug action requires the existing project files.', 'INVALID_INPUT', 400, false);
  }

  const executionId = createExecutionId('universal_builder');
  const startedAt = Date.now();
  let activeModel = 'static-verifier';

  try {
    // ------------------------------------------------------------------
    // 1. UNDERSTAND + PLAN (deterministic; no network needed)
    // ------------------------------------------------------------------
    const category = sanitizeCategory(request.category);
    const plan = buildUniversalPlan({ prompt: prompt || 'Repair existing project', category });
    const stack = selectStack(plan.category);

    emitProgress(request, executionId, 'planning', 'Planning the build', `${plan.category} • stack: ${stack}`, 15);

    if (action === 'plan') {
      const durationMs = Date.now() - startedAt;
      recordCapabilityExecution({
        executionId,
        capabilityId: 'universal_builder',
        status: 'completed',
        model: 'deterministic-planner',
        durationMs,
        inputChars: prompt.length,
        outputChars: JSON.stringify(plan).length,
      });
      const planDiagnostics = inspectProjectDiagnostics(existingFiles);
      return {
        ok: true,
        executionId,
        capabilityId: 'universal_builder',
        action,
        title: plan.title,
        category: plan.category,
        stack,
        summary: plan.summary,
        plan,
        files: existingFiles,
        previewHtml: assembleProjectPreviewHtml(existingFiles),
        diagnostics: planDiagnostics,
        verified: planDiagnostics.valid,
        repairAttempts: 0,
        deployNotes: [
          'Static projects deploy to Netlify by dragging the project folder into Netlify Drop or connecting the repo.',
          'API projects map to Netlify Functions; keep secrets in environment variables, never in code.',
        ],
        model: 'deterministic-planner',
        durationMs,
      };
    }

    // ------------------------------------------------------------------
    // 2. GENERATE / ITERATE / DEBUG via AI with model fallback
    // ------------------------------------------------------------------
    throwIfAborted(request.signal, 'Universal Builder');
    emitProgress(request, executionId, 'generating_code', 'Writing project source code', `${plan.files.length} files planned`, 40);

    const ai = getCapabilityGeminiClient();
    const userMessage = buildUserMessage({
      prompt: prompt || 'Repair the project so it passes verification.',
      plan,
      mode: action,
      existingFiles,
      repairInstruction: action === 'debug' ? buildRepairInstruction(inspectProjectDiagnostics(existingFiles)) : undefined,
    });

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents: userMessage,
      systemInstruction: buildSystemInstruction(stack),
      thinkingLevel: 'HIGH',
      responseMimeType: 'application/json',
      maxOutputTokens: 32_000,
      signal: request.signal,
      label: 'Universal Builder',
    });
    activeModel = model;

    const rawOutput = typeof response?.text === 'string' ? response.text : String(response?.text ?? '');
    const parsed = extractJsonObject(rawOutput);
    if (!parsed) {
      throw new CapabilityError(
        'Universal Builder could not parse the generated project JSON. Please retry.',
        'UPSTREAM_ERROR',
        502,
        true,
      );
    }

    let files = sanitizeFiles(parsed.files);
    if (files.length === 0) {
      throw new CapabilityError(
        'Universal Builder received no usable project files. Please retry.',
        'UPSTREAM_ERROR',
        502,
        true,
      );
    }

    // ------------------------------------------------------------------
    // 3. STATIC VERIFICATION + BOUNDED SELF-REPAIR
    // ------------------------------------------------------------------
    emitProgress(request, executionId, 'verifying', 'Verifying generated project', 'Static checks (structure, secrets, responsiveness)', 70);
    let diagnostics = inspectProjectDiagnostics(files);
    let repairAttempts = 0;

    if (!diagnostics.valid && action !== 'debug') {
      emitProgress(request, executionId, 'repairing', 'Auto-repairing detected issues', `${diagnostics.errors.length} error(s) found`, 82);
      const repairMessage = [
        `Fix the project "${plan.title}".`,
        `Original request: "${prompt.slice(0, 2000)}"`,
        '',
        buildRepairInstruction(diagnostics),
        '',
        'Current project files (JSON):',
        JSON.stringify(files.map((f) => ({ path: f.path, language: f.language, content: f.content.slice(0, 60_000) }))),
      ].join('\n');

      try {
        throwIfAborted(request.signal, 'Universal Builder');
        const repair = await generateContentWithModelFallback(ai, {
          contents: repairMessage,
          systemInstruction: buildSystemInstruction(stack),
          thinkingLevel: 'HIGH',
          responseMimeType: 'application/json',
          maxOutputTokens: 32_000,
          signal: request.signal,
          label: 'Universal Builder repair',
        });
        activeModel = repair.model;
        const repairRaw = typeof repair.response?.text === 'string' ? repair.response.text : String(repair.response?.text ?? '');
        const repairParsed = extractJsonObject(repairRaw);
        const repairedFiles = sanitizeFiles(repairParsed?.files);
        if (repairedFiles.length > 0) {
          files = repairedFiles;
          repairAttempts = 1;
        }
      } catch (repairErr) {
        // Repair is best-effort: keep the original files and report honestly.
        diagnostics.warnings.push(
          `Automatic repair pass failed: ${repairErr instanceof Error ? repairErr.message : 'unknown error'}.`,
        );
      }
      diagnostics = inspectProjectDiagnostics(files);
    }

    const previewHtml = assembleProjectPreviewHtml(files);
    const durationMs = Date.now() - startedAt;
    const summary =
      parsed.summary && typeof parsed.summary === 'string'
        ? parsed.summary.slice(0, 500)
        : plan.summary;

    recordCapabilityExecution({
      executionId,
      capabilityId: 'universal_builder',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: userMessage.length,
      outputChars: files.reduce((acc, f) => acc + f.content.length, 0),
    });

    emitProgress(
      request,
      executionId,
      diagnostics.valid ? 'completed' : 'completed_with_issues',
      diagnostics.valid ? `${plan.title} is ready` : `${plan.title} generated with ${diagnostics.errors.length} issue(s)`,
      `${files.length} file(s)${repairAttempts ? ` • ${repairAttempts} repair pass` : ''}`,
      100,
    );

    return {
      ok: true,
      executionId,
      capabilityId: 'universal_builder',
      action,
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 80) : plan.title,
      category: plan.category,
      stack,
      summary,
      plan,
      files,
      previewHtml,
      diagnostics,
      verified: diagnostics.valid,
      repairAttempts,
      deployNotes: [
        'Static projects deploy to Netlify as-is; API projects map to Netlify Functions.',
        'Never commit secrets: configure environment variables in the deploy target instead.',
      ],
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Universal Builder request failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'universal_builder',
      status: classified.code === 'CANCELLED' ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: prompt.length,
      outputChars: 0,
      errorCode: classified.code,
    });
    throw classified;
  }
}
