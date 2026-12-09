/**
 * Universal project planning for Deku AI Work Mode.
 *
 * This module is intentionally pure (no React, DOM, network or Node APIs) so
 * the exact same planner runs in the browser, in Netlify Functions and in unit
 * tests. It classifies a natural-language request, chooses an appropriate
 * stack, and produces the autonomous build brief used by the existing Work
 * Mode sandbox agent.
 */

export type ProjectKind =
  | 'website'
  | 'landing-page'
  | 'portfolio'
  | 'ecommerce'
  | 'saas'
  | 'dashboard'
  | 'social'
  | 'education'
  | 'productivity'
  | 'ai-app'
  | 'api'
  | 'backend'
  | 'database-app'
  | 'auth-app'
  | 'mobile-web'
  | 'game-2d'
  | 'game-3d'
  | 'tool'
  | 'fullstack'
  | 'unknown';

export type ProjectRuntime =
  | 'vite'
  | 'nextjs'
  | 'node'
  | 'typescript'
  | 'javascript'
  | 'react'
  | 'html';

export interface ProjectStack {
  id: string;
  label: string;
  runtime: ProjectRuntime;
  framework: string;
  language: 'TypeScript' | 'JavaScript';
  styling: string;
  packageManager: 'npm' | 'bun';
  scaffoldCommand: string | null;
  installCommand: string;
  devCommand: string;
  previewPort: number;
  buildCommand: string;
  notes: string[];
}

export interface ProjectStepSpec {
  id: string;
  label: string;
  description: string;
}

export interface ProjectGameSpec {
  genre: string;
  engine: 'canvas-2d' | 'phaser' | 'three';
  features: string[];
  controls: string[];
}

export interface ProjectPlan {
  id: string;
  title: string;
  prompt: string;
  kind: ProjectKind;
  kindLabel: string;
  isBuildRequest: boolean;
  confidence: number;
  summary: string;
  stack: ProjectStack;
  game: ProjectGameSpec | null;
  services: string[];
  cloudRequested: boolean;
  requirements: string[];
  steps: ProjectStepSpec[];
  acceptanceChecks: string[];
  securityNotes: string[];
  deploymentTargets: string[];
  unsupported: string[];
}

export interface PlanOptions {
  format?: string;
  mode?: 'chat' | 'work';
  websiteName?: string;
}

const BUILD_VERBS =
  /\b(build|create|make|develop|design|generate|code|implement|scaffold|banao|banado|bana\s*do|बनाओ|बनाओं|बनाएं|बनाइए|डिज़ाइन|डेवलप)\b/i;

const PRODUCT_NOUNS =
  /\b(website|web\s*site|landing\s*page|portfolio|blog|e-?commerce|store|shop|saas|application|app|dashboard|admin\s*panel|social\s*(media|network)|platform|api|backend|service|game|snake|tetris|puzzle|platformer|runner|racing|shooter|arcade|chess|memory\s*game|quiz|tool|utility|converter|calculator|editor|portal|crm|erp|learning|education|productivity|firebase|supabase|aws|cloud|वेबसाइट|ऐप|गेम|डैशबोर्ड)\b/i;

const QUESTION_PREFIX =
  /^\s*(how\s+(do|can|should|would|to)\b|what\s+(is|are|does)\b|why\b|explain\b|describe\b|tell\s+me\s+about\b|write\s+(a|an|about)\b|compare\b|research\b|क्या\b|कैसे\b|क्यों\b|समझाओ\b)/i;

const STRONG_BUILD_PREFIX =
  /^\s*(build|create|make|develop|design|generate|code|implement|scaffold|banao|banado|बनाओ|बनाएं)\b/i;

const GAME_WORDS =
  /\b(game|snake|tetris|puzzle|platformer|endless\s*runner|runner|racing|race|shooter|arcade|chess|checkers|card\s*game|memory\s*game|quiz\s*game|breakout|flappy|pong|मज़ा|गेम|खेल)\b/i;

const FULLSTACK_WORDS =
  /\b(full[\s-]?stack|saas|dashboard|admin\s*panel|crud|database|auth|authentication|login|signup|sign[\s-]?up|user\s*management|backend|api|payments?|stripe|firebase|supabase|postgres|postgresql|mongodb|mongo|prisma|drizzle|realtime|real[\s-]?time|social\s*(media|network)|multi[\s-]?tenant)\b/i;

const CLOUD_WORDS = /\b(aws|amazon\s*web\s*services|s3|lambda|api\s*gateway|cloudfront|dynamodb|rds|firebase|supabase|vercel|netlify|cloudflare|cloud)\b/i;

const THREE_D_WORDS = /\b(3d|three\.?js|webgl|threejs|three-dimensional)\b/i;

const PHASER_WORDS = /\bphaser\b/i;

const ECOMMERCE_WORDS = /\b(e-?commerce|store|shop|cart|checkout|product\s*catalog|products?)\b/i;

const API_ONLY_WORDS = /\b(rest\s*api|api\s*server|graphql\s*api|backend\s*api|web\s*service|microservice)\b/i;

const TOOL_WORDS = /\b(tool|utility|converter|calculator|generator|formatter|linter|playground|editor|palette|qr\s*code)\b/i;

const MOBILE_WORDS = /\b(mobile|responsive|pwa|progressive\s*web\s*app|phone|android|ios)\b/i;

const AI_WORDS = /\b(ai|llm|chatbot|gpt|gemini|machine\s*learning|embedding|vector\s*search|agent)\b/i;

const KIND_LABELS: Record<ProjectKind, string> = {
  website: 'Website',
  'landing-page': 'Landing page',
  portfolio: 'Portfolio website',
  ecommerce: 'E-commerce website',
  saas: 'SaaS application',
  dashboard: 'Admin dashboard',
  social: 'Social application',
  education: 'Learning platform',
  productivity: 'Productivity app',
  'ai-app': 'AI-powered application',
  api: 'REST API',
  backend: 'Backend service',
  'database-app': 'Database application',
  'auth-app': 'Authentication system',
  'mobile-web': 'Mobile-friendly web app',
  'game-2d': '2D browser game',
  'game-3d': '3D browser game',
  tool: 'Interactive tool',
  fullstack: 'Full-stack application',
  unknown: 'Web project',
};

const VITE_REACT_TAILWIND: Omit<ProjectStack, 'id' | 'label' | 'runtime'> = {
  framework: 'React + Vite',
  language: 'TypeScript',
  styling: 'Tailwind CSS',
  packageManager: 'npm',
  scaffoldCommand: 'npm create vite@latest app -- --template react-ts',
  installCommand: 'npm install && npm install -D tailwindcss @tailwindcss/vite',
  devCommand: 'npm run dev -- --host 0.0.0.0 --port 3000',
  previewPort: 3000,
  buildCommand: 'npm run build',
  notes: [
    'Configure vite.config.ts with server.host "0.0.0.0", port 3000 and allowedHosts true.',
    'Use Tailwind through the official Vite plugin; no CDN script in production.',
  ],
};

function makeStack(id: string, label: string, runtime: ProjectRuntime, overrides: Partial<ProjectStack> = {}): ProjectStack {
  const base =
    runtime === 'nextjs'
      ? {
          ...VITE_REACT_TAILWIND,
          framework: 'Next.js App Router',
          scaffoldCommand: 'npx create-next-app@latest app --ts --tailwind --eslint --app --src-dir --use-npm --no-turbopack --yes',
          installCommand: 'npm install',
          devCommand: 'npm run dev -- --hostname 0.0.0.0 --port 3000',
          buildCommand: 'npm run build',
          notes: ['Keep all secrets in server-only environment variables and .env.example placeholders.'],
        }
      : runtime === 'node'
        ? {
            ...VITE_REACT_TAILWIND,
            framework: 'Node.js HTTP service',
            scaffoldCommand: null,
            installCommand: 'npm install && npm install -D typescript tsx @types/node',
            devCommand: 'npm run dev',
            buildCommand: 'npm run build',
            notes: [
              'Create package.json with scripts dev/build/start and a TypeScript tsconfig.',
              'Bind the server to 0.0.0.0:3000 and add input validation plus consistent JSON errors.',
            ],
          }
        : VITE_REACT_TAILWIND;
  return {
    id,
    label,
    runtime,
    ...base,
    ...overrides,
  };
}

export function selectProjectStack(kind: ProjectKind, prompt: string): ProjectStack {
  if (kind === 'game-3d') {
    return makeStack('vite-three-ts', 'React + Vite + Three.js', 'vite', {
      installCommand: 'npm install && npm install three @types/three',
      notes: [
        'Configure vite.config.ts with server.host "0.0.0.0", port 3000 and allowedHosts true.',
        'Keep the render loop cheap: instancing, capped pixel ratio, and pause when the tab is hidden.',
      ],
    });
  }
  if (kind === 'game-2d' && PHASER_WORDS.test(prompt)) {
    return makeStack('vite-phaser-ts', 'Phaser 3 + Vite', 'vite', {
      installCommand: 'npm install && npm install phaser',
      notes: [
        'Use Phaser 3 with a responsive Scale Manager and keyboard plus touch controls.',
        'Configure vite.config.ts with server.host "0.0.0.0", port 3000 and allowedHosts true.',
      ],
    });
  }
  if (kind === 'game-2d') {
    return makeStack('vite-canvas-ts', 'HTML5 Canvas + Vite + TypeScript', 'vite', {
      notes: [
        'Use a single responsive canvas with a device-pixel-ratio-aware resize handler.',
        'No game engine dependency is required: implement the loop, collision and score with Canvas 2D.',
        'Configure vite.config.ts with server.host "0.0.0.0", port 3000 and allowedHosts true.',
      ],
    });
  }
  if (kind === 'api' || kind === 'backend') {
    return makeStack('node-ts-api', 'Node.js + TypeScript API', 'node');
  }
  if (
    kind === 'saas' ||
    kind === 'dashboard' ||
    kind === 'ecommerce' ||
    kind === 'social' ||
    kind === 'fullstack' ||
    kind === 'database-app' ||
    kind === 'auth-app'
  ) {
    return makeStack('nextjs-app', 'Next.js App Router + TypeScript + Tailwind', 'nextjs');
  }
  return makeStack('vite-react-ts', 'React + Vite + TypeScript + Tailwind', 'vite');
}

function detectKind(normalized: string): ProjectKind {
  if (GAME_WORDS.test(normalized)) {
    return THREE_D_WORDS.test(normalized) ? 'game-3d' : 'game-2d';
  }
  if (API_ONLY_WORDS.test(normalized)) return 'api';
  if (ECOMMERCE_WORDS.test(normalized) && /\b(e-?commerce|store|shop|checkout|cart)\b/i.test(normalized)) {
    return 'ecommerce';
  }
  if (/\b(admin\s*panel|dashboard|analytics\s*dashboard)\b/i.test(normalized)) return 'dashboard';
  if (/\bsaas\b|\bsubscription\b|\bmulti[\s-]?tenant\b/i.test(normalized)) return 'saas';
  if (/\bsocial\s*(media|network)|feed|followers?|posts?\b/i.test(normalized) && /\b(app|platform|build|create)\b/i.test(normalized)) {
    return 'social';
  }
  if (/\b(learning|education|lms|course|quiz\s*platform|school)\b/i.test(normalized)) return 'education';
  if (/\b(auth|authentication|login|signup|sign[\s-]?up|user\s*management)\b/i.test(normalized)) return 'auth-app';
  if (/\b(database|postgres|postgresql|mongodb|mongo|firebase|supabase|crud|prisma|drizzle)\b/i.test(normalized)) {
    return 'database-app';
  }
  if (FULLSTACK_WORDS.test(normalized)) return 'fullstack';
  if (/\b(api|backend|microservice)\b/i.test(normalized) && /\b(build|create|make|develop)\b/i.test(normalized)) {
    return 'backend';
  }
  if (/\bportfolio\b/i.test(normalized)) return 'portfolio';
  if (/\b(landing\s*page|one[\s-]?page\s*site|coming\s*soon)\b/i.test(normalized)) return 'landing-page';
  if (/\b(website|web\s*site|business\s*site|blog)\b/i.test(normalized)) return 'website';
  if (TOOL_WORDS.test(normalized)) return 'tool';
  if (AI_WORDS.test(normalized)) return 'ai-app';
  if (MOBILE_WORDS.test(normalized)) return 'mobile-web';
  if (/\b(app|application|platform|portal|productivity)\b/i.test(normalized)) return 'productivity';
  return 'unknown';
}

function detectServices(normalized: string): string[] {
  const services: string[] = [];
  if (/\bfirebase\b/i.test(normalized)) services.push('Firebase');
  if (/\bsupabase\b/i.test(normalized)) services.push('Supabase');
  if (/\b(postgres|postgresql|prisma|drizzle)\b/i.test(normalized)) services.push('PostgreSQL');
  if (/\b(mongodb|mongo)\b/i.test(normalized)) services.push('MongoDB');
  if (/\b(stripe|payment|checkout)\b/i.test(normalized)) services.push('Payments');
  if (/\baws\b|\bs3\b|\blambda\b|\bdynamodb\b|\brds\b/i.test(normalized)) services.push('AWS');
  if (/\bvercel\b/i.test(normalized)) services.push('Vercel');
  if (/\bnetlify\b/i.test(normalized)) services.push('Netlify');
  if (/\bgithub\b/i.test(normalized)) services.push('GitHub');
  if (/\b(ai|llm|chatbot|gpt|gemini|openai|claude)\b/i.test(normalized)) services.push('AI provider');
  return Array.from(new Set(services));
}

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length > 2 ? word.charAt(0).toUpperCase() + word.slice(1) : word))
    .join(' ');
}

export function deriveProjectTitle(prompt: string, kind: ProjectKind, explicitName?: string): string {
  const cleanExplicit = (explicitName || '').trim();
  if (cleanExplicit && cleanExplicit.length <= 60 && !/^build\s/i.test(cleanExplicit)) {
    return titleCase(cleanExplicit);
  }

  let text = (prompt || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`"'“”]/g, '')
    .replace(BUILD_VERBS, ' ')
    .replace(/\b(a|an|the|me|my|our|us|complete|full|simple|small|professional|modern|responsive|nice|new)\b/gi, ' ')
    .replace(/\b(please|with|using|for|in|on|that|which|and)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = text.split(' ').filter(Boolean).slice(0, 6);
  text = words.join(' ');
  if (!text || text.length < 3) {
    return KIND_LABELS[kind] || 'New Project';
  }
  const titled = titleCase(text);
  const generic = /^(website|web\s*site|app|application|game|dashboard|api|tool|project|platform)$/i;
  if (generic.test(titled)) return `New ${KIND_LABELS[kind] || 'Project'}`;
  if (/\b(app|website|site|game|dashboard|api|platform|tool)\b/i.test(titled)) return titled;
  return `${titled} ${KIND_LABELS[kind] || 'Project'}`;
}

function buildGameSpec(kind: ProjectKind, normalized: string): ProjectGameSpec | null {
  if (kind !== 'game-2d' && kind !== 'game-3d') return null;
  const genre =
    /\bsnake\b/i.test(normalized)
      ? 'Snake'
      : /\btetris\b/i.test(normalized)
        ? 'Block puzzle'
        : /\bplatformer\b/i.test(normalized)
          ? 'Platformer'
          : /\brunner\b/i.test(normalized)
            ? 'Endless runner'
            : /\brac(e|ing)\b/i.test(normalized)
              ? 'Racing'
              : /\bshoot(er|ing)\b/i.test(normalized)
                ? 'Arcade shooter'
                : /\bchess\b/i.test(normalized)
                  ? 'Chess'
                  : /\bmemory\b/i.test(normalized)
                    ? 'Memory'
                    : /\bquiz\b/i.test(normalized)
                      ? 'Quiz'
                      : 'Arcade';
  return {
    genre,
    engine: kind === 'game-3d' ? 'three' : PHASER_WORDS.test(normalized) ? 'phaser' : 'canvas-2d',
    features: [
      'Main menu with Play and Instructions',
      'Start, pause and restart without a page reload',
      'Score and best-score tracking',
      'Clear game-over screen with retry',
      'Collision detection and fair hit feedback',
      'Responsive canvas that fits desktop and mobile',
      'Keyboard controls and touch controls',
      'Lightweight sound effects through the Web Audio API',
    ],
    controls: ['Arrow keys / WASD', 'Space to start or pause', 'On-screen touch controls'],
  };
}

function requirementsFor(kind: ProjectKind, normalized: string): string[] {
  const shared = [
    'Responsive layout that works from 360px to desktop widths',
    'Accessible labels, focus states and semantic landmarks',
    'Loading, empty, error and success states for every data view',
    'No placeholder lorem ipsum in the finished UI',
  ];
  switch (kind) {
    case 'ecommerce':
      return [
        'Product catalog with search and category filters',
        'Product detail view with images, price and availability',
        'Cart with quantity updates and order summary',
        'Checkout flow scaffolding with server-side validation',
        'Never expose payment secret keys in the frontend',
        ...shared,
      ];
    case 'saas':
    case 'fullstack':
      return [
        'Marketing entry screen plus an authenticated application area',
        'At least one complete CRUD workflow backed by real persistence',
        'Server-side validation and consistent error responses',
        'Role-aware UI states (signed out, signed in, unauthorized)',
        'Environment configuration documented in .env.example',
        ...shared,
      ];
    case 'dashboard':
      return [
        'Sidebar or top navigation with at least three real views',
        'Data table with sorting, filtering and empty states',
        'Summary cards and at least one chart driven by actual data',
        'Create/update/delete flows with confirmation for destructive actions',
        ...shared,
      ];
    case 'api':
    case 'backend':
      return [
        'Versioned REST endpoints with JSON request/response contracts',
        'Input validation and consistent error envelopes',
        'Health endpoint and request logging without leaking secrets',
        'Automated smoke tests for every endpoint',
        'CORS restricted to the documented origin configuration',
      ];
    case 'game-2d':
    case 'game-3d':
      return [
        'Playable loop from menu to game over without dead ends',
        'Score, restart and controls visible in the UI',
        'Collision, scoring and difficulty tuned for a short session',
        'Works with keyboard and touch on a responsive canvas',
      ];
    case 'portfolio':
    case 'landing-page':
      return [
        'Clear hero, proof points, work/features and contact call to action',
        'Fast first paint and no layout shift',
        ...shared,
      ];
    case 'auth-app':
      return [
        'Sign-up, sign-in, sign-out and session restoration',
        'Server-side authorization checks on protected routes',
        'Validation, rate-limit-friendly error copy and no credential leakage',
        ...shared,
      ];
    default:
      return [
        'Complete, navigable pages instead of a single static placeholder',
        'At least one meaningful interactive workflow',
        ...shared,
      ];
  }
}

function stepsFor(plan: Omit<ProjectPlan, 'steps' | 'id' | 'title' | 'kindLabel' | 'isBuildRequest' | 'confidence' | 'summary'>): ProjectStepSpec[] {
  const steps: ProjectStepSpec[] = [
    { id: 'analyze', label: 'Analyzing requirements', description: 'Understand the request and choose the architecture.' },
    { id: 'scaffold', label: 'Scaffolding project', description: plan.stack.scaffoldCommand || 'Create the project files and configuration.' },
    { id: 'install', label: 'Installing dependencies', description: plan.stack.installCommand },
    {
      id: 'implement',
      label: plan.kind.startsWith('game') ? 'Implementing game' : 'Building interface',
      description: plan.kind.startsWith('game') ? `Build the ${plan.game?.genre || 'game'} loop and UI.` : 'Create reusable components and responsive layouts.',
    },
  ];
  if (plan.services.length > 0 || ['saas', 'fullstack', 'ecommerce', 'dashboard', 'database-app', 'auth-app', 'api', 'backend'].includes(plan.kind)) {
    steps.push({
      id: 'backend',
      label: 'Connecting data & auth',
      description: 'Add server-side endpoints, validation and safe environment configuration.',
    });
  }
  steps.push(
    { id: 'build', label: 'Running build checks', description: plan.stack.buildCommand },
    { id: 'test', label: 'Testing key flows', description: 'Exercise the primary user journey and fix failures.' },
    { id: 'preview', label: 'Starting preview', description: `Run ${plan.stack.devCommand} and verify an HTTP response.` },
    { id: 'deploy', label: 'Preparing deployment', description: 'Generate deployment configuration and document required secrets.' },
  );
  return steps;
}

function unsupportedFor(kind: ProjectKind, normalized: string): string[] {
  const items = [
    'Native iOS/Android binaries are not built here; mobile-friendly web apps are supported.',
    'AAA-scale 3D art, physics or multiplayer networking is outside the supported scope.',
  ];
  if (kind === 'game-3d') items.push('3D projects target simple browser scenes, not asset-heavy AAA games.');
  if (/\b(aws|s3|lambda|cloudfront|dynamodb|rds)\b/i.test(normalized)) {
    items.push('AWS resources are planned and prepared only; nothing is provisioned without configured credentials and explicit confirmation.');
  }
  if (/\b(payment|stripe|checkout)\b/i.test(normalized)) {
    items.push('Payment flows are integration scaffolding; live charges require your own provider account and keys.');
  }
  return items;
}

function hashId(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `proj_${(hash >>> 0).toString(36)}`;
}

export function isWorkModeBuildRequest(prompt: string, options: PlanOptions = {}): boolean {
  if (options.format === 'website') return true;
  const text = (prompt || '').trim();
  if (!text) return false;
  const normalized = text.toLowerCase();
  if (QUESTION_PREFIX.test(normalized) && !STRONG_BUILD_PREFIX.test(normalized)) return false;
  if (!BUILD_VERBS.test(normalized) && !PRODUCT_NOUNS.test(normalized)) return false;
  if (BUILD_VERBS.test(normalized) && PRODUCT_NOUNS.test(normalized)) return true;
  // Bare imperative product nouns ("a snake game", "portfolio website").
  return PRODUCT_NOUNS.test(normalized) && normalized.split(/\s+/).length <= 10 && !QUESTION_PREFIX.test(normalized);
}

export function planProjectRequest(prompt: string, options: PlanOptions = {}): ProjectPlan {
  const text = (prompt || '').trim();
  const normalized = text.toLowerCase();
  const isBuildRequest = isWorkModeBuildRequest(text, options);
  const kind = isBuildRequest ? detectKind(normalized) : 'unknown';
  const stack = selectProjectStack(kind, normalized);
  const services = detectServices(normalized);
  const cloudRequested = CLOUD_WORDS.test(normalized);
  const game = buildGameSpec(kind, normalized);
  const title = deriveProjectTitle(text, kind, options.websiteName);

  const requirements = requirementsFor(kind, normalized);
  if (game) requirements.push(...game.features.map((feature) => `Game: ${feature}`));

  const base = {
    prompt: text,
    kind,
    summary: isBuildRequest
      ? `${KIND_LABELS[kind]} built with ${stack.label}, verified in an isolated sandbox before preview.`
      : 'This request does not look like a project build.',
    stack,
    game,
    services,
    cloudRequested,
    requirements,
    acceptanceChecks: [
      'The project builds with zero errors',
      'The primary user flow works end to end',
      'The preview URL responds successfully and renders the requested project',
      'No secret keys appear in client-side source or committed files',
      'Layout remains usable at mobile and desktop widths',
    ],
    securityNotes: [
      'Never hardcode API keys, tokens or database credentials.',
      'Keep privileged calls in server-only code; expose only public configuration to the browser.',
      'Provide .env.example placeholders, never real values.',
      'Do not run destructive commands or deploy from the sandbox without explicit approval.',
      ...(services.includes('AWS')
        ? ['Apply least-privilege IAM and require explicit confirmation before creating billable AWS resources.']
        : []),
    ],
    deploymentTargets:
      stack.runtime === 'node'
        ? ['Docker', ...(services.includes('AWS') ? ['AWS (prepared)'] : [])]
        : [
            'Netlify',
            ...(stack.runtime === 'nextjs' ? ['Vercel'] : []),
            ...(services.includes('AWS') ? ['AWS (prepared)'] : []),
            ...(services.includes('GitHub') ? ['GitHub'] : []),
          ],
    unsupported: unsupportedFor(kind, normalized),
  };

  const steps = stepsFor(base as any);

  return {
    ...base,
    id: hashId(`${title}:${kind}:${text.slice(0, 120)}`),
    title,
    kindLabel: KIND_LABELS[kind],
    isBuildRequest,
    confidence: isBuildRequest ? (STRONG_BUILD_PREFIX.test(normalized) || options.format === 'website' ? 0.95 : 0.8) : 0,
    steps,
  };
}

/** Re-exported for the Work Mode step timeline. */
export function projectStepLabels(plan: ProjectPlan): string[] {
  return plan.steps.map((step) => step.label);
}

export function composeProjectAgentBrief(plan: ProjectPlan, userPrompt: string): string {
  const stack = plan.stack;
  const serviceBlock =
    plan.services.length > 0
      ? `Configured or requested services: ${plan.services.join(', ')}.\n- Use only environment variables or server-side adapters. If credentials are not available, build a clearly labeled local fallback and document the missing configuration; never pretend a remote service is connected.`
      : 'No external service is required. Use local storage or an in-memory/file store for demo data and label it honestly.';

  const gameBlock = plan.game
    ? `\nGAME REQUIREMENTS (${plan.game.genre}, ${plan.game.engine}):\n- ${plan.game.features.join('\n- ')}\n- Controls: ${plan.game.controls.join('; ')}`
    : '';

  const cloudBlock = plan.cloudRequested
    ? `\nCLOUD GUARDRAILS:\n- Prepare AWS/cloud configuration and least-privilege IAM documents only.\n- Do not create billable or destructive cloud resources. Do not invent resource IDs or claim resources exist.\n- Require explicit user confirmation before any provisioning step.`
    : '';

  return `You are Deku Work Mode, an autonomous full-stack coding agent. Build a complete, working project — not a code snippet and not a mockup.

USER REQUEST:
${userPrompt}

PROJECT PLAN
Title: ${plan.title}
Category: ${plan.kindLabel}
Stack: ${stack.label} (${stack.language}, ${stack.styling})
Runtime: ${stack.runtime}
Project directory: ./app (all install/build/dev commands run from inside it)
Install: ${stack.installCommand}
Build: ${stack.buildCommand}
Preview: ${stack.devCommand}
Port: ${stack.previewPort}

REQUIREMENTS
- ${plan.requirements.join('\n- ')}

ACCEPTANCE CHECKS
- ${plan.acceptanceChecks.join('\n- ')}

SECURITY
- ${plan.securityNotes.join('\n- ')}

${serviceBlock}
${gameBlock}
${cloudBlock}

EXECUTION WORKFLOW (do every step, in order):
1. Inspect the workspace. Create ./app with the scaffold command above. If the scaffold is slow or prompts, create the equivalent files manually instead.
2. Install dependencies from inside ./app (cd app first). Do not install global packages.
3. Configure the dev server for 0.0.0.0:${stack.previewPort} with allowedHosts enabled when applicable.
4. Create every source file needed for a complete experience. Write real content and real interactions.
5. From ./app, run the build command and fix every compile/type error. Read the actual error output.
6. From ./app, run the dev server in the background and verify it with curl (HTTP 200). If it fails, inspect logs, fix, and retry up to 3 times.
7. Verify the primary user flow by inspecting the rendered HTML and any available browser tools.
8. Summarize what you actually built, what you verified, and any remaining limitation.

RULES
- Work inside the sandbox workspace only. Never touch host files or credentials.
- Never run git push, deploy to production, or destructive commands.
- Do not fabricate success. If the preview cannot be verified, say exactly what failed.
- Keep the code production-quality: typed, componentized, responsive and accessible.
- Do not ask the user clarifying questions; choose sensible defaults and state assumptions briefly.
- Prefer the planned stack. Deviate only if the sandbox cannot support it, and explain the deviation.`;
}

export function composeProjectRefineBrief(plan: ProjectPlan, instruction: string): string {
  return `Continue working on the EXISTING project in ./app and run its commands from inside that directory. Do not recreate it from scratch and do not change the established design language unless the instruction requires it.

PROJECT: ${plan.title} (${plan.kindLabel})
STACK: ${plan.stack.label}

REQUESTED CHANGE:
${instruction}

STEPS:
1. Inspect the current files and identify the smallest set of changes.
2. Implement the change with real code, preserving existing working features.
3. Run the build and fix any error you introduced.
4. Ensure the dev server is still running on port ${plan.stack.previewPort} and verify it responds.
5. Report exactly what changed and what you verified.

Rules: no secrets in client code, no destructive commands, no fake success, no deployment.`;
}
