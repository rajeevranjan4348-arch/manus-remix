import React, { useMemo, useState } from 'react';
import { Bug, Code2, Gamepad2, Play, Sparkles, Terminal, X } from 'lucide-react';
import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';

interface GameStudioWorkspaceProps {
  open: boolean;
  onClose: () => void;
  latestAssistantHtml?: string | null;
  onSendGamePrompt: (prompt: string) => void;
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
    prompt: 'Create a complete single-file playable HTML5 Canvas endless runner game with neon visuals, jump physics, score counter, and restart button inside an ```html code block.',
  },
  {
    id: 'space_shooter',
    label: 'Star Defender',
    prompt: 'Create a complete single-file playable HTML5 Canvas retro space shooter with touch & keyboard controls, enemy waves, particle explosions, and high score inside an ```html code block.',
  },
  {
    id: 'puzzle_2048',
    label: 'Neon Puzzle',
    prompt: 'Create a complete single-file playable HTML5 tile-merging puzzle game with smooth colors, keyboard/swipe controls, and score tracking inside an ```html code block.',
  },
];

export default function GameStudioWorkspace({
  open,
  onClose,
  latestAssistantHtml,
  onSendGamePrompt,
}: GameStudioWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  const [customCode, setCustomCode] = useState<string>('');
  const [ideaPrompt, setIdeaPrompt] = useState('');
  const [sandboxOutput, setSandboxOutput] = useState<string | null>(null);
  const [runningSandbox, setRunningSandbox] = useState(false);

  const effectiveHtml = useMemo(() => {
    if (customCode.trim()) return customCode;
    if (latestAssistantHtml && latestAssistantHtml.trim()) return latestAssistantHtml;
    return DEFAULT_STARTER_GAME;
  }, [customCode, latestAssistantHtml]);

  const handleGenerateGame = () => {
    const idea = ideaPrompt.trim();
    if (!idea) return;
    onSendGamePrompt(
      `[GAME STUDIO] Build a complete, playable single-file HTML5/Canvas/JS game for: "${idea}". Output the full runnable HTML file inside a single \`\`\`html code block with responsive mouse/touch/keyboard controls, HUD score, and restart button.`
    );
    setIdeaPrompt('');
  };

  const handleDebugIterate = () => {
    onSendGamePrompt(
      `[GAME STUDIO DEBUG & ITERATE] Review the current game code below, fix any physics/input bugs, polish gameplay feel, and return the improved complete runnable \`\`\`html code block:\n\n\`\`\`html\n${effectiveHtml.slice(0, 14_000)}\n\`\`\``
    );
  };

  const handleSandboxCheck = async () => {
    setRunningSandbox(true);
    setSandboxOutput(null);
    try {
      const scriptMatch = effectiveHtml.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
      const jsSnippet = scriptMatch?.[1]?.trim() || '';
      if (!jsSnippet) {
        setSandboxOutput('No <script> block detected in the current HTML.');
        return;
      }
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
      const output = data?.stdout || data?.output || data?.stderr || data?.error || 'Sandbox verification completed.';
      setSandboxOutput(String(output).trim());
    } catch (err: any) {
      setSandboxOutput(err?.message || 'Sandbox verification unavailable.');
    } finally {
      setRunningSandbox(false);
    }
  };

  if (!open) return null;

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
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400">
              <Gamepad2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold">Game Studio</h2>
              <p className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
                Plan, generate, live-preview & iterate HTML5/Canvas games in an isolated sandbox
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold ${
                activeTab === 'preview'
                  ? 'bg-teal-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-200'
              }`}
            >
              <Play className="h-3.5 w-3.5" />
              Live Preview
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold ${
                activeTab === 'code'
                  ? 'bg-teal-600 text-white'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-200'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              Code
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Game Studio"
              className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Starter Templates & Action Bar */}
        <div className="no-scrollbar flex items-center justify-between gap-2 overflow-x-auto border-b border-zinc-200 bg-zinc-50 px-4 py-2 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex items-center gap-1.5">
            {GAME_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onSendGamePrompt(tpl.prompt)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3 py-1 text-[12px] font-medium text-zinc-700 hover:border-teal-400 hover:text-teal-700 dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:border-teal-400/50 dark:hover:text-teal-300"
              >
                <Sparkles className="h-3 w-3 text-teal-500" />
                {tpl.label}
              </button>
            ))}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleSandboxCheck}
              disabled={runningSandbox}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            >
              <Terminal className="h-3.5 w-3.5 text-sky-500" />
              {runningSandbox ? 'Checking...' : 'Check Syntax'}
            </button>
            <button
              type="button"
              onClick={handleDebugIterate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            >
              <Bug className="h-3.5 w-3.5 text-amber-500" />
              Debug / Iterate
            </button>
          </div>
        </div>

        {/* Sandboxed Preview or Code Editor */}
        <div className="flex-1 overflow-hidden bg-zinc-950 p-3">
          {activeTab === 'preview' ? (
            <iframe
              title="Game Studio Sandboxed Preview"
              sandbox="allow-scripts"
              srcDoc={effectiveHtml}
              className="h-[370px] w-full rounded-2xl border border-white/10 bg-[#0f172a] sm:h-[420px]"
            />
          ) : (
            <textarea
              value={effectiveHtml}
              onChange={(e) => setCustomCode(e.target.value)}
              spellCheck={false}
              className="h-[370px] w-full resize-none rounded-2xl border border-white/10 bg-[#0d1117] p-3.5 font-mono text-[12.5px] leading-relaxed text-emerald-200 outline-none sm:h-[420px]"
            />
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
              if (e.key === 'Enter') handleGenerateGame();
            }}
            placeholder="Describe a game or feature to generate (e.g., '2D neon brick breaker with power-ups')..."
            className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[13.5px] outline-none focus:border-teal-500 dark:border-white/10 dark:bg-white/[0.06]"
          />
          <button
            type="button"
            disabled={!ideaPrompt.trim()}
            onClick={handleGenerateGame}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="h-4 w-4" />
            Generate in Chat
          </button>
        </div>
      </div>
    </div>
  );
}
