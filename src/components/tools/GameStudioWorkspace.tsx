import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bug,
  Code2,
  Gamepad2,
  Loader2,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';
import {
  cancelActiveCapability,
  executeCapability,
  type CapabilityProgressUpdate,
} from '@/lib/capabilityRuntime';

interface GameStudioWorkspaceProps {
  open: boolean;
  onClose: () => void;
  latestAssistantHtml?: string | null;
  onSendGamePrompt: (prompt: string) => void;
}

interface GameFileTab {
  path: string;
  language: 'html' | 'css' | 'javascript';
  content: string;
}

const DEFAULT_STARTER_GAME = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0f172a;
      color: #f8fafc;
      font-family: system-ui, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      min-height: 100dvh;
      overflow: hidden;
    }
    .hud { margin-bottom: 10px; font-weight: 700; letter-spacing: 0.03em; color: #38bdf8; }
    canvas {
      border-radius: 16px;
      border: 1px solid rgba(255,255,255,0.14);
      background: radial-gradient(circle at top, #1e293b, #020617);
      max-width: 96vw;
    }
  </style>
</head>
<body>
  <div class="hud">NEON CATCHER • SCORE: <span id="score">0</span></div>
  <canvas id="game" width="520" height="320"></canvas>
  <script>
    const c = document.getElementById('game');
    const ctx = c.getContext('2d');
    const scoreEl = document.getElementById('score');
    let px = 220, score = 0;
    const orbs = Array.from({ length: 4 }, (_, i) => ({ x: 60 + i * 120, y: -i * 80, vy: 2.1 + i * 0.35 }));
    window.addEventListener('pointermove', (e) => {
      const r = c.getBoundingClientRect();
      px = Math.max(0, Math.min(c.width - 80, ((e.clientX - r.left) / r.width) * c.width - 40));
    });
    function loop() {
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.roundRect(px, c.height - 24, 80, 12, 6);
      ctx.fill();
      for (const o of orbs) {
        o.y += o.vy;
        ctx.fillStyle = '#a78bfa';
        ctx.beginPath();
        ctx.arc(o.x, o.y, 9, 0, Math.PI * 2);
        ctx.fill();
        if (o.y >= c.height - 28 && o.x >= px && o.x <= px + 80) {
          score += 10;
          scoreEl.textContent = String(score);
          o.y = -12;
          o.x = 24 + Math.random() * (c.width - 48);
        } else if (o.y > c.height + 12) {
          o.y = -12;
          o.x = 24 + Math.random() * (c.width - 48);
        }
      }
      requestAnimationFrame(loop);
    }
    loop();
  </script>
</body>
</html>`;

const GAME_TEMPLATES = [
  {
    id: 'arcade_runner',
    label: 'Cyber Runner',
    prompt: 'Create a neon cyberpunk endless runner game with double-jump physics, obstacles, speed ramp, particle trail, score HUD, and restart button.',
  },
  {
    id: 'space_shooter',
    label: 'Star Defender',
    prompt: 'Create a retro arcade space shooter with touch and keyboard controls, enemy waves, shield power-ups, particle explosions, and high score.',
  },
  {
    id: 'puzzle_2048',
    label: 'Neon Puzzle',
    prompt: 'Create a polished neon tile-merging puzzle game with smooth color tiers, keyboard and swipe controls, score counter, and restart.',
  },
];

function splitHtmlToFiles(html: string): GameFileTab[] {
  const styleRegex = /<style[^>]*>([\s\S]*?)<\/style>/i;
  const scriptRegex = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/i;
  const styleMatches = html.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || [];
  const inlineScriptMatches = html.match(/<script(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi) || [];
  const styleMatch = html.match(styleRegex);
  const scriptMatch = html.match(scriptRegex);
  if (styleMatches.length > 1 || inlineScriptMatches.length > 1) {
    console.warn(
      `[GameStudio] Preserving additional inline tags in index.html (${styleMatches.length} <style>, ${inlineScriptMatches.length} inline <script>).`
    );
  }
  let shell = html;
  if (styleMatch) {
    shell = shell.replace(styleRegex, () => '<link rel="stylesheet" href="styles.css" />');
  }
  if (scriptMatch) {
    shell = shell.replace(scriptRegex, () => '<script src="game.js"></script>');
  }
  shell = shell.trim();
  return [
    { path: 'index.html', language: 'html', content: shell || html },
    { path: 'styles.css', language: 'css', content: (styleMatch?.[1] || '').trim() },
    { path: 'game.js', language: 'javascript', content: (scriptMatch?.[1] || '').trim() },
  ];
}

function mergeFilesToHtml(files: GameFileTab[]): string {
  const html = files.find((f) => f.path === 'index.html')?.content || '';
  const css = files.find((f) => f.path === 'styles.css')?.content || '';
  const js = files.find((f) => f.path === 'game.js')?.content || '';
  let out = html;
  if (css) {
    out = /<link[^>]*href=["']styles\.css["'][^>]*>/i.test(out)
      ? out.replace(/<link[^>]*href=["']styles\.css["'][^>]*>/i, () => `<style>\n${css}\n</style>`)
      : out.replace(/<\/head>/i, () => `<style>\n${css}\n</style>\n</head>`);
  }
  if (js) {
    out = /<script[^>]*src=["']game\.js["'][^>]*><\/script>/i.test(out)
      ? out.replace(/<script[^>]*src=["']game\.js["'][^>]*><\/script>/i, () => `<script>\n${js}\n</script>`)
      : out.replace(/<\/body>/i, () => `<script>\n${js}\n</script>\n</body>`);
  }
  return out;
}

export default function GameStudioWorkspace({
  open,
  onClose,
  latestAssistantHtml,
  onSendGamePrompt,
}: GameStudioWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  const [activeFileTab, setActiveFileTab] = useState<'all' | 'index.html' | 'styles.css' | 'game.js'>('all');
  const [customCode, setCustomCode] = useState<string>('');
  const [projectFiles, setProjectFiles] = useState<GameFileTab[]>(() => splitHtmlToFiles(DEFAULT_STARTER_GAME));
  const [gameMeta, setGameMeta] = useState<{ title: string; concept: string; controls: string } | null>(null);
  const [ideaPrompt, setIdeaPrompt] = useState('');
  const [sandboxOutput, setSandboxOutput] = useState<string | null>(null);
  const [runningSandbox, setRunningSandbox] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStatus, setProgressStatus] = useState<CapabilityProgressUpdate | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastActionPayload, setLastActionPayload] = useState<{ action: 'generate' | 'iterate' | 'debug'; prompt: string } | null>(null);
  const skipNextSplitForHtmlRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      cancelActiveCapability('game_studio');
      setIsGenerating(false);
    }
  }, [open]);

  const effectiveHtml = useMemo(() => {
    if (customCode.trim()) return customCode;
    if (latestAssistantHtml && latestAssistantHtml.trim()) return latestAssistantHtml;
    return DEFAULT_STARTER_GAME;
  }, [customCode, latestAssistantHtml]);

  useEffect(() => {
    if (skipNextSplitForHtmlRef.current !== null && skipNextSplitForHtmlRef.current === effectiveHtml) {
      skipNextSplitForHtmlRef.current = null;
      return;
    }
    setProjectFiles(splitHtmlToFiles(effectiveHtml));
  }, [effectiveHtml]);

  const runGameStudioBackend = async (action: 'generate' | 'iterate' | 'debug', promptText: string) => {
    if (isGenerating) return;
    setIsGenerating(true);
    setErrorMessage(null);
    setSandboxOutput(null);
    setLastActionPayload({ action, prompt: promptText });
    setProgressStatus({
      capabilityId: 'game_studio',
      stage: 'starting',
      label:
        action === 'generate'
          ? 'Building playable HTML5 game...'
          : action === 'debug'
            ? 'Debugging game code...'
            : 'Iterating game mechanics...',
      detail: 'Connected to Deku AI Game Studio backend',
      progress: 15,
      timestamp: new Date().toISOString(),
    });

    try {
      const result = await executeCapability<any>({
        capabilityId: 'game_studio',
        stream: true,
        payload: {
          action,
          prompt: promptText,
          currentHtml: action === 'generate' ? undefined : effectiveHtml,
          engine: 'html5-canvas',
        },
        onProgress: (ev) => setProgressStatus(ev),
      });

      if (result?.previewHtml) {
        if (Array.isArray(result.files) && result.files.length > 0) {
          skipNextSplitForHtmlRef.current = result.previewHtml;
          setProjectFiles(result.files);
        }
        setCustomCode(result.previewHtml);
        setGameMeta({
          title: result.title || 'Generated Game',
          concept: result.conceptSummary || '',
          controls: result.controlsGuide || '',
        });
        setActiveTab('preview');
        if (result.diagnostics) {
          setSandboxOutput(
            result.diagnostics.valid
              ? `Verified ${result.title || 'game'} (${result.diagnostics.scriptLength} chars JS • ${result.model || 'Gemini'})`
              : `Syntax notice: ${(result.diagnostics.errors || []).join(' ')}`
          );
        }
      } else {
        setErrorMessage('Game Studio did not return runnable HTML. Please retry.');
      }
    } catch (err: any) {
      if (err?.code !== 'CANCELLED') {
        setErrorMessage(err?.message || 'Game Studio request failed. Please retry.');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateInStudio = () => {
    const idea = ideaPrompt.trim();
    if (!idea) return;
    setIdeaPrompt('');
    void runGameStudioBackend('generate', idea);
  };

  const handleSendToChat = () => {
    const idea = ideaPrompt.trim();
    if (idea) {
      onSendGamePrompt(
        `[GAME STUDIO] Build a complete, playable single-file HTML5/Canvas/JS game for: "${idea}". Output the full runnable HTML file inside a single \`\`\`html code block with responsive mouse/touch/keyboard controls, HUD score, and restart button.`
      );
      setIdeaPrompt('');
      return;
    }
    onSendGamePrompt(
      `[GAME STUDIO] Continue iterating on "${gameMeta?.title || 'my current game'}". Here is the current code:\n\n\`\`\`html\n${effectiveHtml.slice(0, 14_000)}\n\`\`\``
    );
  };

  const handleDebugIterate = () => {
    void runGameStudioBackend(
      'debug',
      ideaPrompt.trim() || 'Fix any collision, physics, or input bugs and enhance gameplay polish.'
    );
  };

  const handleFileContentChange = (nextVal: string) => {
    if (activeFileTab === 'all') {
      setCustomCode(nextVal);
      return;
    }
    const updatedFiles = projectFiles.map((f) =>
      f.path === activeFileTab ? { ...f, content: nextVal } : f
    );
    setProjectFiles(updatedFiles);
    const merged = mergeFilesToHtml(updatedFiles);
    if (merged.trim()) {
      setCustomCode(merged);
    }
  };

  const handleSandboxCheck = async () => {
    setRunningSandbox(true);
    setSandboxOutput(null);
    try {
      const verifyResult = await executeCapability<any>({
        capabilityId: 'game_studio',
        payload: {
          action: 'verify',
          currentHtml: effectiveHtml,
        },
      });
      if (verifyResult?.diagnostics) {
        const d = verifyResult.diagnostics;
        if (!d.valid) {
          setSandboxOutput(`Syntax check failed: ${d.errors.join(' ')}`);
          return;
        }
        // Also run isolated sandbox JS verification when available
        const scriptMatch = effectiveHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
        const jsSnippet = scriptMatch?.[1]?.trim() || '';
        if (jsSnippet) {
          const authHeader = await getFirebaseAuthorizationHeader();
          const res = await fetch('/api/sandbox/execute', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authHeader ? { Authorization: authHeader } : {}),
            },
            body: JSON.stringify({
              language: 'javascript',
              code: `try { new Function(${JSON.stringify(jsSnippet)}); console.log('Game script syntax verified OK (' + ${jsSnippet.length} + ' chars)'); } catch (e) { console.error('Syntax error:', e.message); }`,
            }),
          });
          const data = await res.json().catch(() => null);
          const output = data?.stdout || data?.output || data?.stderr || data?.error;
          if (output) {
            setSandboxOutput(String(output).trim());
            return;
          }
        }
        setSandboxOutput(
          `Verified OK (${d.scriptLength} chars${d.warnings?.length ? ` • ${d.warnings.join(' ')}` : ''})`
        );
      }
    } catch (err: any) {
      setSandboxOutput(err?.message || 'Sandbox verification unavailable.');
    } finally {
      setRunningSandbox(false);
    }
  };

  if (!open) return null;

  const activeEditorValue =
    activeFileTab === 'all'
      ? effectiveHtml
      : projectFiles.find((f) => f.path === activeFileTab)?.content || '';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Game Studio Workspace"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[24px] border border-zinc-200 bg-white text-zinc-900 shadow-2xl dark:border-white/10 dark:bg-[#18191D] dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400">
              <Gamepad2 className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold">
                {gameMeta?.title ? `Game Studio • ${gameMeta.title}` : 'Game Studio'}
              </h2>
              <p className="truncate text-[11.5px] text-zinc-500 dark:text-zinc-400">
                {gameMeta?.controls || 'Generate, edit, live-preview & iterate playable HTML5 games'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold ${
                activeTab === 'preview'
                  ? 'bg-teal-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-200'
              }`}
            >
              <Play className="h-3.5 w-3.5 shrink-0" />
              <span>Live Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold ${
                activeTab === 'code'
                  ? 'bg-teal-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-200'
              }`}
            ><span>
              <Code2 className="h-3.5 w-3.5 shrink-0" />
              Code
            </span></button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Game Studio"
              className="shrink-0 rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Starter Templates & Action Bar */}
        <div className="no-scrollbar flex items-center justify-between gap-2 overflow-x-auto border-b border-zinc-200 bg-zinc-50 px-4 py-2 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex shrink-0 items-center gap-1.5">
            {GAME_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                disabled={isGenerating}
                onClick={() => void runGameStudioBackend('generate', tpl.prompt)}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-[12px] font-medium text-zinc-700 hover:border-teal-400 hover:text-teal-700 disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:border-teal-400/50 dark:hover:text-teal-300"
              ><span>
                <Sparkles className="h-3 w-3 shrink-0 text-teal-500" />
                {tpl.label}
              </span></button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleSandboxCheck()}
              disabled={runningSandbox || isGenerating}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-45 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            ><span>
              <Terminal className="h-3.5 w-3.5 shrink-0 text-sky-500" />
              {runningSandbox ? 'Checking...' : 'Check Syntax'}
            </span></button>
            <button
              type="button"
              onClick={handleDebugIterate}
              disabled={isGenerating}
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-45 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            ><span>
              <Bug className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              Debug / Iterate
            </span></button>
          </div>
        </div>

        {/* Generation Progress / Error Banner */}
        {(isGenerating || errorMessage) && (
          <div className="border-b border-white/10 bg-zinc-900 px-4 py-2.5">
            {isGenerating ? (
              <div className="flex items-center justify-between gap-3 text-[12.5px] text-teal-200">
                <div className="flex min-w-0 items-center gap-2">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-teal-400" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold">
                      {progressStatus?.label || 'Generating playable game...'}
                    </div>
                    {progressStatus?.detail && (
                      <div className="truncate text-[11.5px] text-zinc-400">{progressStatus.detail}</div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => cancelActiveCapability('game_studio')}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg border border-teal-400/40 px-2.5 py-1 text-[11.5px] font-semibold text-teal-200 hover:bg-teal-500/15"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Cancel</span>
                </button>
              </div>
            ) : errorMessage ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-rose-200">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span>{errorMessage}</span>
                </div>
                {lastActionPayload && (
                  <button
                    type="button"
                    onClick={() => void runGameStudioBackend(lastActionPayload.action, lastActionPayload.prompt)}
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-rose-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* Sandboxed Preview or Multi-File Code Editor */}
        <div className="flex-1 overflow-hidden bg-zinc-950 p-3">
          {activeTab === 'preview' ? (
            <iframe
              title="Game Studio Sandboxed Preview"
              sandbox="allow-scripts"
              srcDoc={effectiveHtml}
              className="h-[340px] w-full rounded-2xl border border-white/10 bg-[#0f172a] sm:h-[400px]"
            />
          ) : (
            <div className="flex flex-col gap-2">
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                {(['all', 'index.html', 'styles.css', 'game.js'] as const).map((tabKey) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setActiveFileTab(tabKey)}
                    className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 font-mono text-[11.5px] font-semibold transition-colors ${
                      activeFileTab === tabKey
                        ? 'bg-teal-600 text-white'
                        : 'bg-white/10 text-zinc-300 hover:bg-white/15'
                    }`}
                  >
                    {tabKey === 'all' ? 'bundle.html' : tabKey}
                  </button>
                ))}
              </div>
              <textarea
                value={activeEditorValue}
                onChange={(e) => handleFileContentChange(e.target.value)}
                spellCheck={false}
                className="h-[305px] w-full resize-none rounded-2xl border border-white/10 bg-[#0d1117] p-3.5 font-mono text-[12.5px] leading-relaxed text-emerald-200 outline-none sm:h-[365px]"
              />
            </div>
          )}
          {sandboxOutput && (
            <div className="mt-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 font-mono text-[12px] text-sky-200">
              {sandboxOutput}
            </div>
          )}
        </div>

        {/* Prompt Bar to generate / iterate game with Deku AI */}
        <div className="flex flex-col gap-2 border-t border-zinc-200 p-3.5 dark:border-white/10 sm:flex-row sm:items-center">
          <input
            type="text"
            value={ideaPrompt}
            onChange={(e) => setIdeaPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && ideaPrompt.trim() && !isGenerating) handleGenerateInStudio();
            }}
            placeholder="Describe a game or feature to build (e.g., '2D neon brick breaker with power-ups')..."
            className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[13.5px] outline-none focus:border-teal-500 dark:border-white/10 dark:bg-white/[0.06]"
          />
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={!ideaPrompt.trim() || isGenerating}
              onClick={handleGenerateInStudio}
              data-testid="game-studio-build-btn"
              className="inline-flex flex-1 shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" />
              )}
              {isGenerating ? 'Building...' : 'Build Game'}
            </button>
            <button
              type="button"
              disabled={isGenerating}
              onClick={handleSendToChat}
              className="inline-flex shrink-0 whitespace-nowrap items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-100 px-3.5 py-2.5 text-[13px] font-semibold text-zinc-800 transition-colors hover:bg-zinc-200 disabled:opacity-45 dark:border-white/10 dark:bg-white/10 dark:text-zinc-100 dark:hover:bg-white/15"
            >
              <Send className="h-3.5 w-3.5 shrink-0" />
              <span>Chat</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
