import { beforeEach, describe, expect, it } from 'vitest';
import {
  composeProjectAgentBrief,
  composeProjectRefineBrief,
  deriveProjectTitle,
  isWorkModeBuildRequest,
  planProjectRequest,
  projectStepLabels,
} from '../src/lib/projectPlanning';
import { analyzeBuildFailure } from '../src/lib/buildErrorAnalysis';
import { prepareDeployment } from '../server/workProjects/deploymentManager';
import { planCloudResources } from '../server/workProjects/cloudResourceManager';
import { getWorkCapabilities, getSandboxProvider } from '../server/workProjects/capabilities';
import { resolveProviderRoute } from '../server/workProjects/aiProviderRouter';

const originalEnv = { ...process.env };

function clearSandboxEnv() {
  delete process.env.E2B_API_KEY;
  delete process.env.DAYTONA_API_KEY;
  delete process.env.SANDBOX_RUNTIME_URL;
  delete process.env.SANDBOX_RUNTIME_API_KEY;
  delete process.env.NETLIFY_AUTH_TOKEN;
  delete process.env.VERCEL_TOKEN;
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.AWS_REGION;
}

beforeEach(() => {
  process.env = { ...originalEnv };
  clearSandboxEnv();
});

describe('Universal Work Mode project planner', () => {
  it('classifies a website request with the existing Vite React stack', () => {
    const plan = planProjectRequest('Build me a professional business website');
    expect(plan.isBuildRequest).toBe(true);
    expect(plan.kind).toBe('website');
    expect(plan.stack.runtime).toBe('vite');
    expect(plan.stack.devCommand).toContain('0.0.0.0');
    expect(plan.stack.previewPort).toBe(3000);
    expect(plan.steps.length).toBeGreaterThanOrEqual(8);
  });

  it('builds a complete e-commerce plan with cart, checkout and secret safety', () => {
    const plan = planProjectRequest('Build a professional e-commerce website with cart and checkout');
    expect(plan.kind).toBe('ecommerce');
    expect(plan.stack.runtime).toBe('nextjs');
    expect(plan.requirements.join(' ')).toMatch(/cart/i);
    expect(plan.requirements.join(' ')).toMatch(/checkout/i);
    expect(plan.securityNotes.join(' ')).toMatch(/never hardcode/i);
    expect(plan.securityNotes.join(' ')).not.toMatch(/sk_live_/);
  });

  it('selects a Canvas game stack and requires real game features', () => {
    const plan = planProjectRequest('Make a small 2D racing game for mobile and desktop');
    expect(plan.kind).toBe('game-2d');
    expect(plan.game?.genre).toBe('Racing');
    expect(plan.stack.label).toMatch(/Canvas/i);
    expect(plan.game?.features.join(' ')).toMatch(/restart/i);
    expect(plan.game?.features.join(' ')).toMatch(/touch/i);
    expect(plan.game?.features.join(' ')).toMatch(/score/i);
    expect(plan.acceptanceChecks.join(' ')).toMatch(/builds with zero errors/i);
  });

  it('supports Phaser and Three.js choices without forcing one template', () => {
    expect(planProjectRequest('Build a snake game with Phaser').stack.label).toMatch(/Phaser/);
    const three = planProjectRequest('Build a simple 3D game with three.js');
    expect(three.kind).toBe('game-3d');
    expect(three.stack.installCommand).toContain('three');
  });

  it('plans a dashboard connected to Firebase as a full-stack project', () => {
    const plan = planProjectRequest('Build an admin dashboard connected to Firebase');
    expect(plan.kind).toBe('dashboard');
    expect(plan.stack.runtime).toBe('nextjs');
    expect(plan.services).toContain('Firebase');
    expect(plan.deploymentTargets).toContain('Netlify');
  });

  it('creates a Node API plan for REST API requests', () => {
    const plan = planProjectRequest('Build a REST API for a task manager with validation');
    expect(plan.kind).toBe('api');
    expect(plan.stack.runtime).toBe('node');
    expect(plan.requirements.join(' ')).toMatch(/validation/i);
  });

  it('marks AWS-backed requests as prepared-only, never provisioned', () => {
    const plan = planProjectRequest('Create an AWS-backed application with S3 uploads and Lambda');
    expect(plan.cloudRequested).toBe(true);
    expect(plan.services).toContain('AWS');
    expect(plan.unsupported.join(' ')).toMatch(/nothing is provisioned|planned and prepared/i);
  });

  it('does not hijack questions or report-writing requests', () => {
    expect(isWorkModeBuildRequest('Explain how to build a website')).toBe(false);
    expect(isWorkModeBuildRequest('Write a report about building a website')).toBe(false);
    expect(isWorkModeBuildRequest('What is a SaaS application?')).toBe(false);
    expect(planProjectRequest('Explain how to build a website').isBuildRequest).toBe(false);
  });

  it('understands Hindi build requests', () => {
    const plan = planProjectRequest('एक वेबसाइट बनाओ जिसमें मेरा portfolio हो');
    expect(plan.isBuildRequest).toBe(true);
    expect(plan.kind).toBe('portfolio');
  });

  it('derives a title from the request instead of a hardcoded person', () => {
    expect(deriveProjectTitle('Build a coffee shop website', 'website')).toMatch(/Coffee Shop/i);
    expect(deriveProjectTitle('Build a website', 'website')).toBe('New Website');
    expect(deriveProjectTitle('Make a snake game', 'game-2d')).not.toMatch(/Rajeev/);
  });

  it('composes a real autonomous build brief with verification and guardrails', () => {
    const plan = planProjectRequest('Build a full-stack SaaS with authentication and PostgreSQL');
    const brief = composeProjectAgentBrief(plan, plan.prompt);
    expect(brief).toContain(plan.stack.devCommand);
    expect(brief).toMatch(/verify/i);
    expect(brief).toMatch(/curl/i);
    expect(brief).toMatch(/never hardcode|never print/i);
    expect(brief).toMatch(/do not fabricate success|do not claim success/i);
    expect(brief).toContain('0.0.0.0:3000');
    expect(brief).not.toMatch(/API_KEY\s*=\s*[A-Za-z0-9]{10,}/);

    const refine = composeProjectRefineBrief(plan, 'Add a pricing page');
    expect(refine).toMatch(/existing project/i);
    expect(refine).toContain('Add a pricing page');
    expect(projectStepLabels(plan).length).toBe(plan.steps.length);
  });
});

describe('Autonomous debugging analysis', () => {
  it('identifies missing dependencies and suggests a scoped install', () => {
    const result = analyzeBuildFailure(`Error: Cannot find module 'zod'\n    at /app/src/index.ts:3`);
    expect(result.code).toBe('MISSING_DEPENDENCY');
    expect(result.suggestedCommands).toContain('npm install zod');
    expect(result.fixed).toBe(false);
    expect(result.fixSteps.length).toBeGreaterThan(0);
  });

  it('identifies port conflicts, type errors and broken imports', () => {
    expect(analyzeBuildFailure('Error: listen EADDRINUSE: address already in use :::3000').code).toBe('PORT_CONFLICT');
    expect(analyzeBuildFailure('src/App.tsx(12,4): error TS2322: Type string is not assignable').code).toBe('TYPE_ERROR');
    expect(
      analyzeBuildFailure("Failed to resolve import './components/Nav' from 'src/App.tsx'").code,
    ).toBe('BROKEN_IMPORT');
  });

  it('never exposes secrets from logs and never claims a fix', () => {
    const result = analyzeBuildFailure('Error: invalid api key AIzaSyAAAAbbbbCCCCdddd failed');
    expect(result.code).toBe('AUTH');
    expect(JSON.stringify(result)).not.toContain('AIzaSyAAAA');
    expect(result.fixed).toBe(false);
  });

  it('returns an honest unknown result for empty output', () => {
    expect(analyzeBuildFailure('').code).toBe('UNKNOWN');
    expect(analyzeBuildFailure('').confidence).toBeLessThan(0.5);
  });
});

describe('Deployment preparation and cloud planning are honest', () => {
  it('prepares Netlify + Next.js config without deploying', () => {
    const preparation = prepareDeployment({
      prompt: 'Build a Next.js SaaS dashboard with authentication',
      targets: ['netlify'],
    });
    expect(preparation.provisioned).toBe(false);
    expect(preparation.files.some((file) => file.path === 'netlify.toml')).toBe(true);
    expect(preparation.files.find((file) => file.path === 'netlify.toml')?.content).toContain('@netlify/plugin-nextjs');
    expect(preparation.blockers.join(' ')).toMatch(/NETLIFY_AUTH_TOKEN/);
    expect(preparation.files.find((file) => file.path === '.env.example')?.content).not.toMatch(/=sk_/);
  });

  it('rejects unknown deployment targets', () => {
    const preparation = prepareDeployment({ prompt: 'Build a website', targets: ['evil.example.com'] });
    expect(preparation.targets).not.toContain('evil.example.com');
    expect(preparation.targets).toContain('netlify');
  });

  it('plans AWS resources with least privilege and no provisioning', () => {
    const plan = planCloudResources({ prompt: 'Create an AWS app with S3 and Lambda', title: 'Photos' });
    expect(plan.provider).toBe('aws');
    expect(plan.provisioned).toBe(false);
    expect(plan.requiresConfirmation).toBe(true);
    expect(plan.resources.every((resource) => resource.provisioned === false)).toBe(true);
    expect(plan.resources.every((resource) => resource.requiresConfirmation)).toBe(true);
    expect(plan.blockers.join(' ')).toMatch(/AWS credentials are not configured/);
    expect(plan.estimatedCost).toBeNull();
    expect(JSON.stringify(plan.iamPolicy)).toContain('arn:aws:s3:::photos-assets/app/*');
  });

  it('plans Firebase/Supabase services without claiming they exist', () => {
    const firebase = planCloudResources({ prompt: 'Build a Firebase app with auth', title: 'Chat' });
    expect(firebase.provider).toBe('firebase');
    expect(firebase.provisioned).toBe(false);
    expect(firebase.resources.length).toBeGreaterThan(0);
    expect(firebase.blockers.join(' ')).toMatch(/must be created in your Firebase project/);

    const supabase = planCloudResources({ prompt: 'Build a Supabase dashboard', title: 'Admin' });
    expect(supabase.provider).toBe('supabase');
    expect(supabase.provisioned).toBe(false);
    expect(supabase.blockers.join(' ')).toMatch(/must be created in your Supabase organization/);
  });

  it('does not claim credentials or resources when confirmation is given without credentials', () => {
    const plan = planCloudResources({ prompt: 'Create an AWS S3 app', confirmed: true });
    expect(plan.provisioned).toBe(false);
    expect(plan.blockers.join(' ')).toMatch(/AWS credentials are not configured/);
    expect(plan.blockers.join(' ')).not.toMatch(/Explicit user confirmation is required/);
  });
});

describe('Provider capability reporting', () => {
  it('reports unconfigured providers honestly and never leaks secret values', () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const report = getWorkCapabilities();
    expect(report.aiProviders.every((provider) => provider.configured === false)).toBe(true);
    expect(report.providerRoute.available).toBe(false);
    expect(report.sandbox.configured).toBe(false);
    expect(report.workModeRuntime.configured).toBe(false);
    expect(report.limitations.join(' ')).toMatch(/sandbox provider is configured/i);
    expect(report.limitations.join(' ')).toMatch(/VITE_BLINK_PUBLISHABLE_KEY/);
  });

  it('detects a configured sandbox provider without exposing its key', () => {
    process.env.E2B_API_KEY = 'e2b_super_secret_value';
    const sandbox = getSandboxProvider();
    expect(sandbox.configured).toBe(true);
    expect(sandbox.provider).toBe('e2b');
    expect(JSON.stringify(sandbox)).not.toContain('e2b_super_secret_value');
  });

  it('routes to Gemini only when its key is present', () => {
    process.env.GEMINI_API_KEY = 'gemini_secret_value';
    const route = resolveProviderRoute({ requiresTools: true });
    expect(route.available).toBe(true);
    expect(route.provider).toBe('gemini');
    expect(route.capabilities.tools).toBe(true);
    expect(JSON.stringify(route)).not.toContain('gemini_secret_value');
  });
});
