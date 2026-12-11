export interface ProjectPlanStep {
  id: string;
  label: string;
  description: string;
}

export interface ProjectStack {
  runtime: 'vite' | 'nextjs' | 'node';
  label: string;
  previewPort: number;
  devCommand: string;
  buildCommand: string;
}

export interface ProjectPlan {
  id: string;
  title: string;
  kind: string;
  kindLabel: string;
  isBuildRequest: boolean;
  stack: ProjectStack;
  steps: ProjectPlanStep[];
  requirements: string[];
  deploymentTargets: string[];
  requiredSecrets: string[];
}

export interface ProjectPlanOptions {
  format?: string;
  websiteName?: string;
  mode?: string;
}

const NON_BUILD_PATTERN =
  /^\s*(explain|describe|what is|how does|how to|why|compare|summarize|write a report|write an essay|write documentation|draft an email|list)\b/i;

const BUILD_VERB_PATTERN =
  /\b(build|create|make|develop|generate|design|scaffold|code|implement|launch)\b/i;

const BUILD_NOUN_PATTERN =
  /\b(website|web app|webapp|landing page|portfolio|store|ecommerce|e-commerce|saas|dashboard|admin panel|blog|app|application|game|api|backend|server|tool|calculator|tracker|clone|platform)\b/i;

export function isWorkModeBuildRequest(
  prompt: string,
  options?: Record<string, unknown>,
): boolean {
  if (options?.format === 'website') return true;
  const trimmed = String(prompt || '').trim();
  if (!trimmed) return false;
  if (NON_BUILD_PATTERN.test(trimmed)) return false;
  return BUILD_VERB_PATTERN.test(trimmed) && BUILD_NOUN_PATTERN.test(trimmed);
}

function classifyProject(prompt: string): {
  kind: string;
  kindLabel: string;
  stack: ProjectStack;
  deploymentTargets: string[];
  requiredSecrets: string[];
} {
  const lower = prompt.toLowerCase();

  if (/\b(3d game|three\.?js|webgl)\b/i.test(lower)) {
    return {
      kind: 'game-3d',
      kindLabel: '3D Game',
      stack: {
        runtime: 'vite',
        label: 'Vite + React + Three.js',
        previewPort: 5173,
        devCommand: 'npm run dev -- --host 0.0.0.0 --port 5173',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify'],
      requiredSecrets: [],
    };
  }

  if (/\b(game|arcade|puzzle|platformer|shooter|tetris|snake|chess|canvas)\b/i.test(lower)) {
    return {
      kind: 'game-2d',
      kindLabel: '2D Game',
      stack: {
        runtime: 'vite',
        label: 'Vite + TypeScript + Canvas 2D',
        previewPort: 5173,
        devCommand: 'npm run dev -- --host 0.0.0.0 --port 5173',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify'],
      requiredSecrets: [],
    };
  }

  if (/\b(rest api|api server|backend|microservice|express|fastify)\b/i.test(lower) && !/\b(frontend|ui|website|dashboard)\b/i.test(lower)) {
    return {
      kind: 'api',
      kindLabel: 'Backend API',
      stack: {
        runtime: 'node',
        label: 'Node.js + TypeScript',
        previewPort: 3000,
        devCommand: 'npm run dev',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify', 'docker'],
      requiredSecrets: ['API_SECRET'],
    };
  }

  if (/\b(ecommerce|e-commerce|store|shop|checkout|cart)\b/i.test(lower)) {
    return {
      kind: 'ecommerce',
      kindLabel: 'E-Commerce Store',
      stack: {
        runtime: 'nextjs',
        label: 'Next.js App Router + Tailwind',
        previewPort: 3000,
        devCommand: 'npm run dev -- -H 0.0.0.0 -p 3000',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify', 'vercel'],
      requiredSecrets: ['STRIPE_SECRET_KEY'],
    };
  }

  if (/\b(saas|dashboard|auth|login|database|crm|analytics)\b/i.test(lower)) {
    return {
      kind: 'saas',
      kindLabel: 'Web Application',
      stack: {
        runtime: 'vite',
        label: 'Vite + React + TypeScript + Tailwind',
        previewPort: 5173,
        devCommand: 'npm run dev -- --host 0.0.0.0 --port 5173',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify'],
      requiredSecrets: [],
    };
  }

  if (/\b(portfolio|resume|personal site)\b/i.test(lower)) {
    return {
      kind: 'portfolio',
      kindLabel: 'Portfolio Website',
      stack: {
        runtime: 'vite',
        label: 'Vite + React + TypeScript',
        previewPort: 5173,
        devCommand: 'npm run dev -- --host 0.0.0.0 --port 5173',
        buildCommand: 'npm run build',
      },
      deploymentTargets: ['netlify'],
      requiredSecrets: [],
    };
  }

  return {
    kind: 'website',
    kindLabel: 'Website',
    stack: {
      runtime: 'vite',
      label: 'Vite + React + TypeScript + Tailwind',
      previewPort: 5173,
      devCommand: 'npm run dev -- --host 0.0.0.0 --port 5173',
      buildCommand: 'npm run build',
    },
    deploymentTargets: ['netlify'],
    requiredSecrets: [],
  };
}

function deriveTitle(prompt: string, explicitName?: string): string {
  const cleanExplicit = String(explicitName || '').trim();
  if (cleanExplicit) return cleanExplicit.slice(0, 80);
  const words = String(prompt || '')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  if (words.length === 0) return 'Work Mode Project';
  const joined = words.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function planProjectRequest(
  prompt: string,
  options: ProjectPlanOptions = {},
): ProjectPlan {
  const trimmed = String(prompt || '').trim();
  const isBuildRequest = isWorkModeBuildRequest(trimmed, options as Record<string, unknown>);
  const classification = classifyProject(trimmed);
  const title = deriveTitle(trimmed, options.websiteName);
  const id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const steps: ProjectPlanStep[] = [
    {
      id: 'analyze',
      label: 'Analyzing Requirements',
      description: `Planning ${classification.kindLabel.toLowerCase()} architecture and stack (${classification.stack.label}).`,
    },
    {
      id: 'scaffold',
      label: 'Scaffolding Workspace',
      description: 'Creating project directory structure and core configuration files.',
    },
    {
      id: 'install',
      label: 'Installing Dependencies',
      description: 'Installing required packages and verifying toolchain.',
    },
    {
      id: 'implement',
      label: 'Implementing Features',
      description: 'Building components, styling, and interactive logic.',
    },
    {
      id: 'build',
      label: 'Building & Starting Server',
      description: `Running ${classification.stack.devCommand} on port ${classification.stack.previewPort}.`,
    },
    {
      id: 'verify',
      label: 'Verifying Preview',
      description: `Verifying live HTTP 200 response on port ${classification.stack.previewPort}.`,
    },
  ];

  return {
    id,
    title,
    kind: classification.kind,
    kindLabel: classification.kindLabel,
    isBuildRequest,
    stack: classification.stack,
    steps,
    requirements: trimmed ? [trimmed] : [],
    deploymentTargets: classification.deploymentTargets,
    requiredSecrets: classification.requiredSecrets,
  };
}

export function composeProjectAgentBrief(plan: ProjectPlan, prompt: string): string {
  return [
    `Build a production-quality ${plan.kindLabel} titled "${plan.title}".`,
    `Target stack: ${plan.stack.label}.`,
    `User request: ${prompt}`,
    '',
    'Execution checklist:',
    '1. Create project files inside ./app with clean TypeScript and responsive styling.',
    '2. Install dependencies and run typecheck/build cleanly.',
    `3. Start the dev server with: ${plan.stack.devCommand} (cwd ./app, port ${plan.stack.previewPort}).`,
    `4. Verify with curl -i http://127.0.0.1:${plan.stack.previewPort} that the server returns HTTP 200.`,
    '5. Never hardcode real API keys or credentials in client source files.',
  ].join('\n');
}

export function composeProjectRefineBrief(plan: ProjectPlan, instruction: string): string {
  return [
    `Refine the existing ${plan.kindLabel} "${plan.title}" inside ./app without starting from scratch.`,
    `Requested change: ${instruction}`,
    '',
    'After applying the change:',
    `1. Ensure the dev server is running (${plan.stack.devCommand}) on port ${plan.stack.previewPort}.`,
    `2. Verify with curl -i http://127.0.0.1:${plan.stack.previewPort} that HTTP 200 is returned.`,
  ].join('\n');
}
