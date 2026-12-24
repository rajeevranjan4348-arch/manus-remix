import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  createExecutionId,
  extractPublicResponseText,
  generateContentWithModelFallback,
  getCapabilityGeminiClient,
  recordCapabilityExecution,
  throwIfAborted,
} from './capabilityCore';

export type GameStudioAction = 'generate' | 'iterate' | 'debug' | 'verify';

export interface GameProjectFile {
  path: string;
  language: 'html' | 'css' | 'javascript';
  content: string;
}

export interface GameStudioCapabilityRequest {
  action?: GameStudioAction;
  prompt?: string;
  currentHtml?: string;
  files?: GameProjectFile[];
  engine?: 'html5-canvas' | 'dom-puzzle';
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface GameSyntaxDiagnostic {
  valid: boolean;
  warnings: string[];
  errors: string[];
  scriptLength: number;
  hasCanvas: boolean;
  hasGameLoop: boolean;
  hasControls: boolean;
}

export interface GameStudioCapabilityResult {
  ok: true;
  executionId: string;
  capabilityId: 'game_studio';
  action: GameStudioAction;
  title: string;
  conceptSummary: string;
  controlsGuide: string;
  previewHtml: string;
  files: GameProjectFile[];
  diagnostics: GameSyntaxDiagnostic;
  model: string;
  durationMs: number;
}

/**
 * Splits a single-file HTML5 game into structured editable files (`index.html`, `styles.css`, `game.js`)
 * so users can inspect and edit clean modular tabs while previewing the assembled game instantaneously.
 */
export function decomposeHtmlIntoGameFiles(html: string): GameProjectFile[] {
  const raw = String(html || '');
  const styleBlocks: string[] = [];
  let replacedFirstStyle = false;
  let htmlShell = raw.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_match, css: string) => {
    styleBlocks.push((css || '').trim());
    if (!replacedFirstStyle) {
      replacedFirstStyle = true;
      return '<link rel="stylesheet" href="styles.css" />';
    }
    return '';
  });

  const scriptBlocks: string[] = [];
  let replacedFirstScript = false;
  htmlShell = htmlShell.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (fullMatch, attrs: string, js: string) => {
    if (/\bsrc\s*=/i.test(attrs || '')) {
      return fullMatch;
    }
    scriptBlocks.push((js || '').trim());
    if (!replacedFirstScript) {
      replacedFirstScript = true;
      return '<script src="game.js"></script>';
    }
    return '';
  });

  const cssContent = styleBlocks.filter(Boolean).join('\n\n');
  const jsContent = scriptBlocks.filter(Boolean).join('\n\n');

  return [
    { path: 'index.html', language: 'html', content: htmlShell.trim() || raw },
    { path: 'styles.css', language: 'css', content: cssContent },
    { path: 'game.js', language: 'javascript', content: jsContent },
  ];
}

/**
 * Reassembles modular game project files into a single runnable HTML document
 * for the sandboxed `<iframe sandbox="allow-scripts">` preview.
 */
export function assembleGameFilesToPreviewHtml(files: GameProjectFile[]): string {
  const htmlFile = files.find((f) => f.path.endsWith('.html'))?.content || '';
  const cssFile = files.find((f) => f.path.endsWith('.css'))?.content || '';
  const jsFile = files.find((f) => f.path.endsWith('.js'))?.content || '';

  if (!htmlFile.trim()) return '';

  let assembled = htmlFile;
  if (cssFile) {
    if (/<link[^>]*href=["']styles\.css["'][^>]*>/i.test(assembled)) {
      assembled = assembled.replace(
        /<link[^>]*href=["']styles\.css["'][^>]*>/i,
        () => `<style>\n${cssFile}\n</style>`
      );
    } else if (/<\/head>/i.test(assembled)) {
      assembled = assembled.replace(/<\/head>/i, () => `<style>\n${cssFile}\n</style>\n</head>`);
    }
  }

  if (jsFile) {
    if (/<script[^>]*src=["']game\.js["'][^>]*><\/script>/i.test(assembled)) {
      assembled = assembled.replace(
        /<script[^>]*src=["']game\.js["'][^>]*><\/script>/i,
        () => `<script>\n${jsFile}\n</script>`
      );
    } else if (/<\/body>/i.test(assembled)) {
      assembled = assembled.replace(/<\/body>/i, () => `<script>\n${jsFile}\n</script>\n</body>`);
    }
  }

  return assembled;
}

function isEscapedByBackslash(source: string, index: number): boolean {
  let backslashes = 0;
  for (let j = index - 1; j >= 0 && source[j] === '\\'; j--) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Performs safe static verification of an HTML5/Canvas game without running untrusted JS on the server.
 */
export function inspectGameHtmlDiagnostics(html: string): GameSyntaxDiagnostic {
  const raw = String(html || '');
  const errors: string[] = [];
  const warnings: string[] = [];

  const scriptMatches = Array.from(raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)).filter(
    (m) => !/\bsrc\s*=/i.test(m[1] || ''),
  );
  const combinedScript = scriptMatches.map((m) => m[2] || '').join('\n').trim();
  const hasCanvas = /<canvas\b/i.test(raw);
  const hasGameLoop = /\b(requestAnimationFrame|setInterval)\b/.test(combinedScript);
  const hasControls = /\b(addEventListener|onkeydown|onpointer|ontouch|onclick)\b/i.test(combinedScript);

  if (!raw.trim()) {
    errors.push('Game HTML document is empty.');
  }
  if (!combinedScript) {
    errors.push('No inline <script> game logic found.');
  }

  // Lightweight lexical brace/paren balance check (ignores strings & comments)
  if (combinedScript) {
    let curly = 0;
    let paren = 0;
    let square = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = 0; i < combinedScript.length; i++) {
      const ch = combinedScript[i];
      const next = combinedScript[i + 1];

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inSingle) {
        if (ch === "'" && !isEscapedByBackslash(combinedScript, i)) inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '"' && !isEscapedByBackslash(combinedScript, i)) inDouble = false;
        continue;
      }
      if (inTemplate) {
        if (ch === '`' && !isEscapedByBackslash(combinedScript, i)) inTemplate = false;
        continue;
      }

      if (ch === '/' && next === '/') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        continue;
      }
      if (ch === '`') {
        inTemplate = true;
        continue;
      }

      if (ch === '{') curly++;
      else if (ch === '}') curly--;
      else if (ch === '(') paren++;
      else if (ch === ')') paren--;
      else if (ch === '[') square++;
      else if (ch === ']') square--;
    }

    if (curly !== 0) errors.push(`Unbalanced curly braces in game script (delta: ${curly}).`);
    if (paren !== 0) errors.push(`Unbalanced parentheses in game script (delta: ${paren}).`);
    if (square !== 0) errors.push(`Unbalanced brackets in game script (delta: ${square}).`);
  }

  if (!hasControls) {
    warnings.push('No keyboard/pointer/touch input listeners detected.');
  }
  if (!hasGameLoop) {
    warnings.push('No requestAnimationFrame/setInterval loop detected.');
  }

  return {
    valid: errors.length === 0,
    warnings,
    errors,
    scriptLength: combinedScript.length,
    hasCanvas,
    hasGameLoop,
    hasControls,
  };
}

function extractHtmlDocumentFromResponse(text: string): string {
  const fenced = text.match(/```html\s*([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) {
    return fenced[1].trim();
  }
  const doctypeIdx = text.search(/<!DOCTYPE\s+html/i);
  if (doctypeIdx >= 0) {
    const endIdx = text.lastIndexOf('</html>');
    if (endIdx > doctypeIdx) {
      return text.slice(doctypeIdx, endIdx + 7).trim();
    }
    return text.slice(doctypeIdx).trim();
  }
  const htmlIdx = text.search(/<html[\s>]/i);
  if (htmlIdx >= 0) {
    const endIdx = text.lastIndexOf('</html>');
    if (endIdx > htmlIdx) {
      return text.slice(htmlIdx, endIdx + 7).trim();
    }
  }
  return '';
}

/**
 * Real backend Game Studio AI capability:
 * - Generates complete playable HTML5/Canvas/JS games with structured files, live preview HTML,
 *   concept summary, and controls guide via Gemini.
 * - Iterates and debugs existing game code in place.
 * - Performs static structure verification safely without server-side eval.
 */
export async function executeGameStudioCapability(
  request: GameStudioCapabilityRequest
): Promise<GameStudioCapabilityResult> {
  const startedAt = Date.now();
  const executionId = createExecutionId('game_studio');
  const action: GameStudioAction =
    request.action === 'iterate' || request.action === 'debug' || request.action === 'verify'
      ? request.action
      : 'generate';

  const existingHtml =
    (typeof request.currentHtml === 'string' && request.currentHtml.trim()) ||
    (Array.isArray(request.files) && request.files.length > 0
      ? assembleGameFilesToPreviewHtml(request.files)
      : '');

  const emitProgress = (stage: string, label: string, detail?: string, progress?: number) => {
    request.onProgress?.({
      capabilityId: 'game_studio',
      stage,
      label,
      detail,
      progress,
      timestamp: new Date().toISOString(),
    });
  };

  // Pure verification action — instant static check without spending model tokens
  if (action === 'verify') {
    if (!existingHtml) {
      throw new CapabilityError('Game HTML code is required for verification.', 'INVALID_INPUT', 400, false);
    }
    const diagnostics = inspectGameHtmlDiagnostics(existingHtml);
    const files = decomposeHtmlIntoGameFiles(existingHtml);
    const durationMs = Date.now() - startedAt;
    recordCapabilityExecution({
      executionId,
      capabilityId: 'game_studio',
      status: 'completed',
      model: 'static-verifier',
      durationMs,
      inputChars: existingHtml.length,
      outputChars: 200,
    });
    return {
      ok: true,
      executionId,
      capabilityId: 'game_studio',
      action: 'verify',
      title: 'Game Verification',
      conceptSummary: diagnostics.valid
        ? `Verified game script (${diagnostics.scriptLength} chars). Ready to play.`
        : `Found ${diagnostics.errors.length} issue(s): ${diagnostics.errors.join(' ')}`,
      controlsGuide: diagnostics.hasControls ? 'Interactive controls detected.' : 'Add pointer/keyboard controls.',
      previewHtml: existingHtml,
      files,
      diagnostics,
      model: 'static-verifier',
      durationMs,
    };
  }

  const prompt = String(request.prompt || '').trim();
  if (!prompt && action === 'generate') {
    throw new CapabilityError('Describe the game you want Game Studio to create.', 'INVALID_INPUT', 400, false);
  }
  if (!existingHtml && (action === 'iterate' || action === 'debug')) {
    throw new CapabilityError('Current game code is required to debug or iterate.', 'INVALID_INPUT', 400, false);
  }

  let activeModel = 'gemini-4-hydrogen';

  try {
    throwIfAborted(request.signal, 'Game Studio');
    const ai = getCapabilityGeminiClient();

    emitProgress(
      'designing_game',
      action === 'generate'
        ? 'Designing game architecture & physics'
        : action === 'debug'
          ? 'Inspecting code & diagnosing bugs'
          : 'Applying requested game iteration',
      'Building playable HTML5 Canvas engine, HUD, and controls',
      30
    );

    const systemInstruction = [
      'You are Deku AI Game Studio, an expert HTML5 Canvas and JavaScript game engineer.',
      'Build polished, self-contained, zero-dependency, immediately playable browser games that run reliably inside `<iframe sandbox="allow-scripts">`.',
      'Always include:',
      '- Crisp visual polish (rich palette, smooth animations, particles or feedback, clear HUD with Score & Lives/Status, Start/Restart button).',
      '- Full responsive support for BOTH desktop keyboard/mouse AND mobile touch/pointer controls.',
      '- Clean, bug-free vanilla JS (no external CDN scripts, no broken asset URLs, no alert/confirm calls, no localStorage calls that could fail in sandboxed iframes).',
      'Output format MUST strictly follow:',
      'TITLE: <short catchy game title>',
      'CONCEPT: <1-2 sentence summary of mechanics & gameplay>',
      'CONTROLS: <concise keyboard + mouse/touch controls>',
      '```html',
      '<!DOCTYPE html>',
      '...complete single-file playable game...',
      '</html>',
      '```',
      'Never expose private chain-of-thought.',
    ].join('\n');

    const userMessage =
      action === 'generate'
        ? `Create a complete playable HTML5 game based on this concept:\n"${prompt}"\nEngine preference: ${request.engine || 'html5-canvas'}.`
        : action === 'debug'
          ? `Debug, fix any physics/collision/control/render bugs, and polish gameplay feel for the game below.${prompt ? `\nSpecific focus: ${prompt}` : ''}\n\nCurrent game code:\n\`\`\`html\n${existingHtml.slice(0, 28_000)}\n\`\`\``
          : `Iterate on the existing game below with the following update:\n"${prompt || 'Enhance gameplay polish, juice, visual effects, and difficulty pacing.'}"\n\nCurrent game code:\n\`\`\`html\n${existingHtml.slice(0, 28_000)}\n\`\`\``;

    emitProgress(
      'generating_code',
      'Writing playable game source code',
      'Generating HTML, CSS, and Canvas JS engine',
      62
    );

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents: userMessage,
      systemInstruction,
      thinkingLevel: 'HIGH',
      maxOutputTokens: 12_000,
      signal: request.signal,
      label: 'Game Studio',
    });

    activeModel = model;
    const rawOutput = extractPublicResponseText(response);
    const previewHtml = extractHtmlDocumentFromResponse(rawOutput);

    if (!previewHtml) {
      throw new CapabilityError(
        'Game Studio could not extract a runnable HTML5 game from the AI output. Please retry.',
        'UPSTREAM_ERROR',
        502,
        true
      );
    }

    const titleMatch = rawOutput.match(/TITLE:\s*(.+)/i);
    const conceptMatch = rawOutput.match(/CONCEPT:\s*(.+)/i);
    const controlsMatch = rawOutput.match(/CONTROLS:\s*(.+)/i);

    const title = (titleMatch?.[1] || 'Deku Arcade Game').trim().slice(0, 80);
    const conceptSummary = (conceptMatch?.[1] || `Playable HTML5 game generated for "${prompt.slice(0, 80)}"`).trim();
    const controlsGuide = (controlsMatch?.[1] || 'Use mouse/touch or arrow keys / WASD to play.').trim();

    const files = decomposeHtmlIntoGameFiles(previewHtml);
    const diagnostics = inspectGameHtmlDiagnostics(previewHtml);
    const durationMs = Date.now() - startedAt;

    recordCapabilityExecution({
      executionId,
      capabilityId: 'game_studio',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: userMessage.length,
      outputChars: previewHtml.length,
    });

    emitProgress(
      'completed',
      `${title} ready to play`,
      `Generated ${previewHtml.length} chars in ${(durationMs / 1000).toFixed(1)}s`,
      100
    );

    return {
      ok: true,
      executionId,
      capabilityId: 'game_studio',
      action,
      title,
      conceptSummary,
      controlsGuide,
      previewHtml,
      files,
      diagnostics,
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Game Studio generation failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'game_studio',
      status: classified.code === 'CANCELLED' ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: prompt.length + existingHtml.length,
      outputChars: 0,
      errorCode: classified.code,
    });
    throw classified;
  }
}
