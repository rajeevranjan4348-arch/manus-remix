/**
 * Universal Project Planner for Deku AI Work Mode.
 *
 * Pure, dependency-free planning logic that turns a natural-language project
 * request into a structured build plan, selects an appropriate stack, and
 * statically verifies generated project files (structure, safety, secrets,
 * responsiveness, gameplay checks) WITHOUT executing any untrusted code.
 *
 * This module must stay free of network and Node-only imports so it can be
 * unit-tested directly under vitest and reused by server services.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type UniversalProjectCategory =
  | 'landing_page'
  | 'business_website'
  | 'portfolio_website'
  | 'ecommerce_storefront'
  | 'saas_web_app'
  | 'admin_dashboard'
  | 'social_app'
  | 'education_platform'
  | 'productivity_tool'
  | 'ai_powered_app'
  | 'rest_api'
  | 'utility_tool'
  | 'game_arcade_2d'
  | 'game_runner'
  | 'game_puzzle'
  | 'game_board_card'
  | 'game_3d_lite'
  | 'unknown';

export type UniversalStack =
  | 'static-site'
  | 'static-spa'
  | 'html5-canvas'
  | 'dom-puzzle'
  | 'threejs-lite'
  | 'node-serverless';

export interface UniversalProjectClassification {
  category: UniversalProjectCategory;
  confidence: number;
  matchedSignals: string[];
}

export interface PlanPhase {
  id: string;
  label: string;
  description: string;
  commands: string[];
}

export interface PlanFileSpec {
  path: string;
  purpose: string;
}

export interface UniversalBuildPlan {
  title: string;
  category: UniversalProjectCategory;
  stack: UniversalStack;
  summary: string;
  phases: PlanPhase[];
  files: PlanFileSpec[];
  verificationCriteria: string[];
  estimatedCost: string;
  executionNote: string;
}

export interface ProjectFileInput {
  path: string;
  language?: string;
  content: string;
}

export interface ProjectDiagnostics {
  valid: boolean;
  errors: string[];
  warnings: string[];
  checks: {
    hasEntryFile: boolean;
    pathsSafe: boolean;
    noSecrets: boolean;
    sizeWithinLimits: boolean;
    responsiveViewport: boolean;
    gameLoopPresent: boolean | null;
    gameControlsPresent: boolean | null;
  };
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const PROJECT_LIMITS = {
  maxFiles: 14,
  maxFileBytes: 140 * 1024,
  maxTotalBytes: 600 * 1024,
  maxPathDepth: 5,
} as const;

const ALLOWED_EXTENSIONS = new Set([
  'html', 'css', 'js', 'mjs', 'ts', 'jsx', 'tsx', 'json', 'md', 'txt', 'svg',
]);

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

interface CategorySignal {
  category: UniversalProjectCategory;
  keywords: RegExp;
  weight: number;
}

const CATEGORY_SIGNALS: CategorySignal[] = [
  { category: 'game_arcade_2d', keywords: /\b(snake|tetris|arcade|shooting game|shooter|space invaders|pong|breakout|flappy|racing game|2d game|platformer|endless runner|runner game)\b/i, weight: 3 },
  { category: 'game_runner', keywords: /\b(endless runner|jumping game|dodge game)\b/i, weight: 2 },
  { category: 'game_puzzle', keywords: /\b(puzzle game|memory game|match[- ]?3|sudoku|2048|quiz game|word game)\b/i, weight: 4 },
  { category: 'game_board_card', keywords: /\b(chess|checkers|board game|card game|tic[- ]?tac[- ]?toe|connect four|blackjack|solitaire)\b/i, weight: 3 },
  { category: 'game_3d_lite', keywords: /\b(3d game|three\.?js game|3d scene|first[- ]person|3d racing)\b/i, weight: 4 },
  { category: 'rest_api', keywords: /\b(rest api|backend service|api server|microservice|endpoint|express server|crud api)\b/i, weight: 3 },
  { category: 'admin_dashboard', keywords: /\b(admin (panel|dashboard)|analytics dashboard|metrics dashboard|internal tool|crm|management dashboard)\b/i, weight: 3 },
  { category: 'saas_web_app', keywords: /\b(saas|web app|web application|subscription app|multi[- ]tenant|crud app|client portal)\b/i, weight: 3 },
  { category: 'social_app', keywords: /\b(social (media |network|app)|feed|chat app|messaging app|community platform)\b/i, weight: 3 },
  { category: 'education_platform', keywords: /\b(learning platform|e[- ]?learning|course platform|lms|quiz app|flashcards?|study app)\b/i, weight: 3 },
  { category: 'productivity_tool', keywords: /\b(to[- ]?do|task manager|kanban|notes app|habit tracker|calendar app|timer|pomodoro)\b/i, weight: 3 },
  { category: 'ai_powered_app', keywords: /\b(ai[- ](powered|app|chatbot)|chatbot|assistant app|llm app|ai tool)\b/i, weight: 3 },
  { category: 'ecommerce_storefront', keywords: /\b(e[- ]?commerce|online store|shop|shopping cart|product catalog|storefront|checkout)\b/i, weight: 3 },
  { category: 'portfolio_website', keywords: /\b(portfolio|personal (website|site)|resume site|cv site)\b/i, weight: 3 },
  { category: 'landing_page', keywords: /\b(landing page|one[- ]?pager|product launch page|waitlist page|coming soon)\b/i, weight: 3 },
  { category: 'business_website', keywords: /\b(business website|company website|corporate site|agency website|restaurant website|multi[- ]page website)\b/i, weight: 3 },
  { category: 'utility_tool', keywords: /\b(calculator|converter|developer tool|utility|formatter|generator tool)\b/i, weight: 2 },
];

const GAME_CATEGORIES: ReadonlySet<UniversalProjectCategory> = new Set([
  'game_arcade_2d', 'game_runner', 'game_puzzle', 'game_board_card', 'game_3d_lite',
]);

export function isGameCategory(category: UniversalProjectCategory): boolean {
  return GAME_CATEGORIES.has(category);
}

export function classifyProjectRequest(prompt: string): UniversalProjectClassification {
  const raw = String(prompt || '');
  const matched: { category: UniversalProjectCategory; weight: number; signals: string[] }[] = [];
  const seen = new Map<UniversalProjectCategory, { weight: number; signals: string[] }>();

  for (const signal of CATEGORY_SIGNALS) {
    const match = raw.match(signal.keywords);
    if (match) {
      const existing = seen.get(signal.category) || { weight: 0, signals: [] };
      existing.weight += signal.weight;
      existing.signals.push(match[0].toLowerCase());
      seen.set(signal.category, existing);
    }
  }

  for (const [category, info] of seen) {
    matched.push({ category, weight: info.weight, signals: info.signals });
  }
  matched.sort((a, b) => b.weight - a.weight);

  if (matched.length === 0) {
    return { category: 'unknown', confidence: 0, matchedSignals: [] };
  }

  const top = matched[0];
  const runnerUp = matched[1];
  const totalWeight = matched.reduce((acc, m) => acc + m.weight, 0);
  const confidence = Math.min(0.95, (top.weight / totalWeight) * (runnerUp ? 0.9 : 1) + 0.2);

  return {
    category: top.category,
    confidence: Math.round(confidence * 100) / 100,
    matchedSignals: top.signals,
  };
}

// ---------------------------------------------------------------------------
// Stack selection & plan building
// ---------------------------------------------------------------------------

interface StackBlueprint {
  stack: UniversalStack;
  summary: string;
  files: PlanFileSpec[];
  commands: { install: string[]; build: string[]; run: string[] };
  verification: string[];
  executionNote: string;
}

const STATIC_SITE_FILES: PlanFileSpec[] = [
  { path: 'index.html', purpose: 'Main page with semantic HTML, navigation, and content sections.' },
  { path: 'styles.css', purpose: 'Responsive styling with mobile-first media queries and design tokens.' },
  { path: 'app.js', purpose: 'Interactions, navigation state, and dynamic content rendering.' },
];

const CANVAS_GAME_FILES: PlanFileSpec[] = [
  { path: 'index.html', purpose: 'Game shell with canvas element, HUD, menu, and game-over overlays.' },
  { path: 'styles.css', purpose: 'Fullscreen responsive canvas layout, overlay and HUD styling.' },
  { path: 'game.js', purpose: 'Game loop, input handling (keyboard + touch), scoring, levels, collision, and states.' },
];

const PUZZLE_GAME_FILES: PlanFileSpec[] = [
  { path: 'index.html', purpose: 'Puzzle board markup, HUD, menu, and game-over overlays.' },
  { path: 'styles.css', purpose: 'Responsive grid board styling and overlay theming.' },
  { path: 'game.js', purpose: 'Board state, rules engine, move validation, scoring, and win/lose detection.' },
];

const SPA_APP_FILES: PlanFileSpec[] = [
  { path: 'index.html', purpose: 'App shell with view containers, navigation, and modals.' },
  { path: 'styles.css', purpose: 'Component styling, responsive layout, light/dark theme variables.' },
  { path: 'app.js', purpose: 'View routing, state management, localStorage persistence, and CRUD logic.' },
  { path: 'data.js', purpose: 'Seed data, schema helpers, and storage adapter.' },
];

const NODE_API_FILES: PlanFileSpec[] = [
  { path: 'package.json', purpose: 'Dependencies and npm scripts (start, dev, test).' },
  { path: 'server.js', purpose: 'HTTP server with routes, validation, and error handling.' },
  { path: 'routes.js', purpose: 'CRUD route handlers with input validation.' },
  { path: 'store.js', purpose: 'In-memory or pluggable data store adapter.' },
  { path: 'README.md', purpose: 'API documentation with endpoints, payloads, and setup.' },
];

const BLUEPRINTS: Record<string, StackBlueprint> = {
  'static-site': {
    stack: 'static-site',
    summary: 'Fast, dependency-free multi-section static website; instantly previewable and deployable.',
    files: STATIC_SITE_FILES,
    commands: { install: [], build: [], run: ['npx serve .'] },
    verification: ['index.html loads without console errors', 'Layout is usable at 360px and 1280px widths', 'All navigation links resolve within the project'],
    executionNote: 'Runs entirely in the browser. Previewable in the sandboxed iframe; deployable to Netlify as-is.',
  },
  'static-spa': {
    stack: 'static-spa',
    summary: 'Client-side single-page application with localStorage persistence; serverless preview compatible.',
    files: SPA_APP_FILES,
    commands: { install: [], build: [], run: ['npx serve .'] },
    verification: ['All CRUD flows work end-to-end', 'Data survives a page reload', 'Layout is usable at 360px and 1280px widths'],
    executionNote: 'Client-side only for the live preview. Backend integrations (database, auth) are staged as serverless functions when a sandbox provider is configured.',
  },
  'html5-canvas': {
    stack: 'html5-canvas',
    summary: 'HTML5 Canvas game with fixed-timestep loop, keyboard and touch controls, and score persistence.',
    files: CANVAS_GAME_FILES,
    commands: { install: [], build: [], run: ['npx serve .'] },
    verification: ['Game starts from the menu and restarts after game over', 'Score increases during play', 'Playable with keyboard and touch'],
    executionNote: 'Single-page HTML5 game. Previewable and playable in the sandboxed iframe.',
  },
  'dom-puzzle': {
    stack: 'dom-puzzle',
    summary: 'DOM-based puzzle or board game with deterministic rules and responsive grid layout.',
    files: PUZZLE_GAME_FILES,
    commands: { install: [], build: [], run: ['npx serve .'] },
    verification: ['Win and lose conditions trigger correctly', 'Board re-renders after each move', 'Playable with mouse, touch, and keyboard where applicable'],
    executionNote: 'Single-page HTML5 game. Previewable and playable in the sandboxed iframe.',
  },
  'threejs-lite': {
    stack: 'threejs-lite',
    summary: 'Lightweight browser 3D scene/game using Three.js from a pinned CDN with graceful fallback.',
    files: [
      { path: 'index.html', purpose: '3D canvas shell, HUD, and menu overlays.' },
      { path: 'styles.css', purpose: 'Responsive fullscreen layout and overlay styling.' },
      { path: 'game.js', purpose: 'Three.js scene, camera controls, simple physics, and game states.' },
    ],
    commands: { install: [], build: [], run: ['npx serve .'] },
    verification: ['Scene renders and camera controls respond', 'Interaction works with mouse and touch', 'No WebGL context errors in console'],
    executionNote: 'Requires WebGL in the preview browser. Kept to small scenes suitable for browser play.',
  },
  'node-serverless': {
    stack: 'node-serverless',
    summary: 'Node.js HTTP service structured for serverless deployment (Netlify Functions compatible).',
    files: NODE_API_FILES,
    commands: { install: ['npm install'], build: [], run: ['node server.js'] },
    verification: ['All endpoints return correct status codes', 'Invalid payloads are rejected with 400s', 'No secrets are hardcoded'],
    executionNote: 'Generated for real execution: file creation and commands run through the sandbox engine when a sandbox provider is configured. On Netlify, route handlers map to serverless functions.',
  },
};

const CATEGORY_STACK: Record<UniversalProjectCategory, UniversalStack> = {
  landing_page: 'static-site',
  business_website: 'static-site',
  portfolio_website: 'static-site',
  ecommerce_storefront: 'static-spa',
  saas_web_app: 'static-spa',
  admin_dashboard: 'static-spa',
  social_app: 'static-spa',
  education_platform: 'static-spa',
  productivity_tool: 'static-spa',
  ai_powered_app: 'static-spa',
  utility_tool: 'static-spa',
  rest_api: 'node-serverless',
  game_arcade_2d: 'html5-canvas',
  game_runner: 'html5-canvas',
  game_puzzle: 'dom-puzzle',
  game_board_card: 'dom-puzzle',
  game_3d_lite: 'threejs-lite',
  unknown: 'static-spa',
};

const PLAN_PHASES: PlanPhase[] = [
  { id: 'understand', label: 'Understand', description: 'Parse the request into concrete requirements and constraints.', commands: [] },
  { id: 'plan', label: 'Plan', description: 'Classify the project, select the stack, and define the file manifest.', commands: [] },
  { id: 'architecture', label: 'Architecture', description: 'Decide module boundaries, data flow, and persistence strategy.', commands: [] },
  { id: 'create_files', label: 'Create files', description: 'Write every file in the manifest with complete, working code.', commands: [] },
  { id: 'implement', label: 'Implement', description: 'Wire navigation, state, interactions, and responsive behavior.', commands: [] },
  { id: 'install_dependencies', label: 'Install dependencies', description: 'Install declared dependencies when the stack requires them.', commands: ['stack-dependent'] },
  { id: 'execute', label: 'Execute', description: 'Run the project and confirm it serves or renders.', commands: ['stack-dependent'] },
  { id: 'test', label: 'Test', description: 'Verify the acceptance criteria for the selected category.', commands: [] },
  { id: 'debug', label: 'Debug', description: 'Capture real errors, find root causes, and apply minimal fixes.', commands: [] },
  { id: 'verify', label: 'Verify', description: 'Re-run static verification and confirm the fix resolved the issue.', commands: [] },
  { id: 'prepare_deployment', label: 'Prepare deployment', description: 'Produce deploy configuration and list required environment variables.', commands: [] },
];

function titleFromPrompt(prompt: string): string {
  const cleaned = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Deku Project';
  const stripped = cleaned
    .replace(/^(please\s+)?(build|create|make|generate|design|develop)\s+(me\s+)?(a|an|the)?\s*/i, '')
    .trim();
  const first = (stripped || cleaned).split(/[.!?\n]/)[0].trim();
  const words = first.split(' ').slice(0, 7).join(' ');
  return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 60) || 'Deku Project';
}

export function selectStack(category: UniversalProjectCategory): UniversalStack {
  return CATEGORY_STACK[category] || 'static-spa';
}

export function buildUniversalPlan(params: {
  prompt: string;
  category?: UniversalProjectCategory;
}): UniversalBuildPlan {
  const classification = classifyProjectRequest(params.prompt);
  const category = params.category && params.category !== 'unknown' ? params.category : classification.category;
  const stack = selectStack(category);
  const blueprint = BLUEPRINTS[stack];

  return {
    title: titleFromPrompt(params.prompt),
    category,
    stack,
    summary: blueprint.summary,
    phases: PLAN_PHASES.map((phase) => ({
      ...phase,
      commands: phase.commands.includes('stack-dependent')
        ? [...blueprint.commands.install, ...blueprint.commands.build, ...blueprint.commands.run]
        : phase.commands,
    })),
    files: blueprint.files,
    verificationCriteria: blueprint.verification,
    estimatedCost: 'Estimated infrastructure cost: $0 (static/browser project, free-tier deployable).',
    executionNote: blueprint.executionNote,
  };
}

// ---------------------------------------------------------------------------
// Static verification (no untrusted code is ever executed here)
// ---------------------------------------------------------------------------

function checkPathSafety(path: string): string | null {
  if (!path || typeof path !== 'string') return 'File path is empty.';
  if (path.includes('\\')) return `Path "${path}" contains backslashes; use forward slashes.`;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return `Path "${path}" is absolute; use a project-relative path.`;
  const segments = path.split('/').filter(Boolean);
  if (segments.some((s) => s === '..' || s === '.')) return `Path "${path}" must not contain "." or ".." segments.`;
  if (segments.length > PROJECT_LIMITS.maxPathDepth) return `Path "${path}" exceeds max depth ${PROJECT_LIMITS.maxPathDepth}.`;
  const ext = segments[segments.length - 1]?.split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_EXTENSIONS.has(ext)) return `Path "${path}" has a disallowed file extension "${ext}".`;
  return null;
}

const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: 'AWS access key', pattern: /AKIA[0-9A-Z]{16}/ },
  { name: 'private key block', pattern: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'Google API key', pattern: /AIza[0-9A-Za-z\-_]{30,}/ },
  { name: 'OpenAI-style secret key', pattern: /sk-[A-Za-z0-9]{20,}/ },
  { name: 'Slack token', pattern: /xox[baprs]-[A-Za-z0-9\-]{10,}/ },
  { name: 'GitHub token', pattern: /gh[pousr]_[A-Za-z0-9]{30,}/ },
  {
    name: 'hardcoded API key assignment',
    pattern: /\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*['"][A-Za-z0-9\-_]{16,}['"]/i,
  },
];

export function scanForSecrets(content: string): string[] {
  const hits: string[] = [];
  const raw = String(content || '');
  for (const { name, pattern } of SECRET_PATTERNS) {
    if (pattern.test(raw)) hits.push(name);
  }
  return hits;
}

export function inspectProjectDiagnostics(files: ProjectFileInput[]): ProjectDiagnostics {
  const errors: string[] = [];
  const warnings: string[] = [];
  const list = Array.isArray(files) ? files.filter((f) => f && typeof f.path === 'string') : [];

  const pathsSafe = list.every((f) => checkPathSafety(f.path) === null);
  for (const f of list) {
    const pathError = checkPathSafety(f.path);
    if (pathError) errors.push(pathError);
  }

  if (list.length === 0) {
    errors.push('No project files were produced.');
  }
  if (list.length > PROJECT_LIMITS.maxFiles) {
    errors.push(`Too many files (${list.length}); maximum is ${PROJECT_LIMITS.maxFiles}.`);
  }

  let totalBytes = 0;
  for (const f of list) {
    const size = typeof f.content === 'string' ? Buffer.byteLength(f.content, 'utf8') : 0;
    totalBytes += size;
    if (size > PROJECT_LIMITS.maxFileBytes) {
      errors.push(`File "${f.path}" is ${size} bytes; maximum is ${PROJECT_LIMITS.maxFileBytes}.`);
    }
    if (typeof f.content === 'string' && !f.content.trim()) {
      warnings.push(`File "${f.path}" is empty.`);
    }
    for (const secretName of scanForSecrets(f.content || '')) {
      errors.push(`File "${f.path}" appears to contain a hardcoded ${secretName}. Secrets are not allowed in project files.`);
    }
  }
  if (totalBytes > PROJECT_LIMITS.maxTotalBytes) {
    errors.push(`Total project size ${totalBytes} bytes exceeds the ${PROJECT_LIMITS.maxTotalBytes}-byte limit.`);
  }

  const hasIndex = list.some((f) => f.path.toLowerCase() === 'index.html');
  const hasServerEntry = list.some(
    (f) => /^server\.(js|mjs|ts)$/i.test(f.path) || /^src\/index\.(js|ts)$/i.test(f.path) || /^api\//i.test(f.path),
  );
  const hasPackageJson = list.some((f) => f.path.toLowerCase() === 'package.json');
  const hasCodeFile = list.some((f) => /\.(js|mjs|ts|jsx|tsx)$/i.test(f.path));

  const isApiPlan = hasServerEntry || hasPackageJson;
  const hasEntryFile = isApiPlan ? hasCodeFile : hasIndex;
  if (isApiPlan) {
    if (!hasPackageJson) errors.push('API projects must include a package.json.');
    if (!hasCodeFile) errors.push('API projects must include at least one code file (server.js or similar).');
  } else if (!hasIndex) {
    errors.push('Browser projects must include an index.html entry file.');
  }

  const indexContent = list.find((f) => f.path.toLowerCase() === 'index.html')?.content || '';
  const responsiveViewport = isApiPlan ? true : /<meta[^>]+name=["']viewport["']/i.test(indexContent);
  if (!isApiPlan && indexContent && !responsiveViewport) {
    warnings.push('index.html is missing the responsive <meta name="viewport"> tag.');
  }

  const allCode = list.map((f) => f.content || '').join('\n');
  const isGame = /<canvas\b/i.test(allCode) || /\brequestAnimationFrame\b/.test(allCode) || /\bquerySelector\b/.test(allCode) && /game/i.test(allCode);
  let gameLoopPresent: boolean | null = null;
  let gameControlsPresent: boolean | null = null;
  if (isGame && !isApiPlan) {
    gameLoopPresent = /\b(requestAnimationFrame|setInterval)\b/.test(allCode);
    gameControlsPresent = /\b(addEventListener|onkeydown|onpointer|ontouch|onclick)\b/i.test(allCode);
    if (!gameLoopPresent) errors.push('Game logic has no update loop (requestAnimationFrame or setInterval).');
    if (!gameControlsPresent) errors.push('Game has no input handling (keyboard, pointer, or touch listeners).');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    checks: {
      hasEntryFile,
      pathsSafe,
      noSecrets: errors.every((e) => !/hardcoded/i.test(e)),
      sizeWithinLimits: totalBytes <= PROJECT_LIMITS.maxTotalBytes,
      responsiveViewport,
      gameLoopPresent,
      gameControlsPresent,
    },
  };
}

// ---------------------------------------------------------------------------
// Preview assembly (sandboxes like the game studio preview)
// ---------------------------------------------------------------------------

/**
 * Inlines local CSS/JS references into the entry HTML so the multi-file
 * project can be previewed in a single sandboxed iframe document, mirroring
 * the game studio preview approach. External URLs are left untouched.
 */
export function assembleProjectPreviewHtml(files: ProjectFileInput[]): string {
  const entry =
    files.find((f) => f.path.toLowerCase() === 'index.html') ||
    files.find((f) => /\.html$/i.test(f.path));
  if (!entry || !entry.content) return '';

  let html = entry.content;

  for (const file of files) {
    if (file === entry) continue;
    const escapedPath = file.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    if (/\.css$/i.test(file.path) && file.content.trim()) {
      const linkPattern = new RegExp(`<link[^>]*href=["']\\.?/?${escapedPath}["'][^>]*>`, 'i');
      const styleBlock = `<style>\n${file.content}\n</style>`;
      if (linkPattern.test(html)) {
        html = html.replace(linkPattern, styleBlock);
      } else if (/<\/head>/i.test(html)) {
        html = html.replace(/<\/head>/i, `${styleBlock}\n</head>`);
      }
    }

    if (/\.(js|mjs)$/i.test(file.path) && file.content.trim()) {
      const scriptPattern = new RegExp(`<script[^>]*src=["']\\.?/?${escapedPath}["'][^>]*><\\/script>`, 'i');
      const scriptBlock = `<script>\n${file.content}\n</script>`;
      if (scriptPattern.test(html)) {
        html = html.replace(scriptPattern, scriptBlock);
      } else if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `${scriptBlock}\n</body>`);
      }
    }
  }

  return html.trim();
}

// ---------------------------------------------------------------------------
// Self-repair prompt construction
// ---------------------------------------------------------------------------

export function buildRepairInstruction(diagnostics: ProjectDiagnostics): string {
  const errorList = diagnostics.errors.length
    ? diagnostics.errors.map((e) => `- ${e}`).join('\n')
    : '- (no blocking errors)';
  const warningList = diagnostics.warnings.length
    ? diagnostics.warnings.map((w) => `- ${w}`).join('\n')
    : '- (none)';
  return [
    'Automated static verification found the following problems in the generated project:',
    'ERRORS:',
    errorList,
    'WARNINGS:',
    warningList,
    '',
    'Produce the COMPLETE corrected project in the same strict JSON format.',
    'Fix every listed error. Keep all files self-contained, secret-free, and responsive.',
    'Do not omit any file from the manifest.',
  ].join('\n');
}
