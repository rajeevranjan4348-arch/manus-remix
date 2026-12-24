import { listProviderCapabilities, resolveProviderRoute } from './aiProviderRouter';

export interface WorkCapabilitiesReport {
  aiProviders: Array<{
    id: string;
    label: string;
    configured: boolean;
    models: string[];
    supportsTools: boolean;
    strengths: string[];
  }>;
  providerRoute: ReturnType<typeof resolveProviderRoute>;
  sandbox: {
    configured: boolean;
    provider: 'e2b' | 'daytona' | 'http-runtime' | 'unconfigured';
    capabilities: string[];
    missingConfiguration: string[];
  };
  workModeRuntime: {
    configured: boolean;
    provider: 'blink-managed' | 'unconfigured';
    missingConfiguration: string[];
    note: string;
  };
  cloud: Array<{ id: string; label: string; configured: boolean; purpose: string }>;
  supportedProjectKinds: string[];
  limitations: string[];
  checkedAt: string;
}

function has(...keys: string[]): boolean {
  return keys.every((key) => Boolean((process.env[key] || '').trim()));
}

function hasAny(...keys: string[]): boolean {
  return keys.some((key) => Boolean((process.env[key] || '').trim()));
}

export function getSandboxProvider(): WorkCapabilitiesReport['sandbox'] {
  if (has('E2B_API_KEY')) {
    return {
      configured: true,
      provider: 'e2b',
      capabilities: ['isolated workspace', 'terminal execution', 'file operations', 'preview URL', 'artifact export'],
      missingConfiguration: [],
    };
  }
  if (has('DAYTONA_API_KEY')) {
    return {
      configured: true,
      provider: 'daytona',
      capabilities: ['isolated workspace', 'terminal execution', 'file operations', 'preview URL', 'artifact export'],
      missingConfiguration: [],
    };
  }
  if (has('SANDBOX_RUNTIME_URL')) {
    return {
      configured: has('SANDBOX_RUNTIME_URL', 'SANDBOX_RUNTIME_API_KEY'),
      provider: 'http-runtime',
      capabilities: ['isolated workspace', 'terminal execution', 'file operations', 'preview URL'],
      missingConfiguration: has('SANDBOX_RUNTIME_API_KEY') ? [] : ['SANDBOX_RUNTIME_API_KEY'],
    };
  }
  return {
    configured: false,
    provider: 'unconfigured',
    capabilities: [],
    missingConfiguration: ['E2B_API_KEY or DAYTONA_API_KEY or SANDBOX_RUNTIME_URL'],
  };
}

export function getWorkCapabilities(): WorkCapabilitiesReport {
  const providers = listProviderCapabilities();
  const route = resolveProviderRoute({ requiresTools: true });
  const sandbox = getSandboxProvider();
  const workModeRuntime: WorkCapabilitiesReport['workModeRuntime'] = hasAny(
    'VITE_BLINK_PUBLISHABLE_KEY',
    'BLINK_PUBLISHABLE_KEY',
  )
    ? {
        configured: true,
        provider: 'blink-managed',
        missingConfiguration: [],
        note: 'Work Mode agent tools run in the managed Blink sandbox; the external sandbox engine is separate.',
      }
    : {
        configured: false,
        provider: 'unconfigured',
        missingConfiguration: ['VITE_BLINK_PUBLISHABLE_KEY'],
        note: 'Work Mode needs a Blink publishable key to create the managed agent sandbox.',
      };

  return {
    aiProviders: providers.map((provider) => ({
      id: provider.id,
      label: provider.label,
      configured: provider.configured,
      models: provider.modelIds,
      supportsTools: provider.supportsTools,
      strengths: provider.strengths,
    })),
    providerRoute: route,
    sandbox,
    workModeRuntime,
    cloud: [
      {
        id: 'aws',
        label: 'AWS',
        configured: has('AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'),
        purpose: 'Prepare S3/Lambda/API Gateway configuration; provisioning requires explicit confirmation.',
      },
      {
        id: 'firebase',
        label: 'Firebase',
        configured: hasAny('FIREBASE_SERVICE_ACCOUNT_KEY', 'FIREBASE_SERVICE_ACCOUNT', 'GOOGLE_APPLICATION_CREDENTIALS', 'VITE_FIREBASE_PROJECT_ID'),
        purpose: 'Auth, Firestore and hosting configuration for generated apps.',
      },
      {
        id: 'supabase',
        label: 'Supabase',
        configured: has('SUPABASE_URL', 'SUPABASE_ANON_KEY'),
        purpose: 'Postgres, auth and storage integration scaffolding.',
      },
      {
        id: 'netlify',
        label: 'Netlify',
        configured: has('NETLIFY_AUTH_TOKEN'),
        purpose: 'Deployment configuration and optional deploy when a token is configured.',
      },
      {
        id: 'vercel',
        label: 'Vercel',
        configured: has('VERCEL_TOKEN'),
        purpose: 'Deployment configuration and optional deploy when a token is configured.',
      },
      {
        id: 'github',
        label: 'GitHub',
        configured: hasAny('GITHUB_TOKEN', 'GH_TOKEN'),
        purpose: 'Repository export/commit flows with explicit approval.',
      },
    ],
    supportedProjectKinds: [
      'websites and landing pages',
      'portfolios and business sites',
      'e-commerce storefronts (payment integration scaffolding)',
      'SaaS and CRUD applications',
      'admin dashboards',
      'social and education platforms',
      'REST APIs and backend services',
      'database-connected apps',
      'authentication systems',
      'AI-powered apps using configured providers',
      '2D browser games (Canvas/Phaser)',
      'simple 3D browser scenes (Three.js)',
      'interactive tools and developer utilities',
    ],
    limitations: [
      ...(route.available ? [] : ['No AI provider key is configured; autonomous planning/chat cannot run.']),
      ...(sandbox.configured
        ? []
        : ['No sandbox provider is configured; real builds and previews cannot run.']),
      ...(workModeRuntime.configured
        ? []
        : ['Work Mode builds need VITE_BLINK_PUBLISHABLE_KEY; file capture and export stay empty without it.']),
      'Native mobile binaries and AAA game production are not supported.',
      'AWS/cloud resources are prepared, not provisioned, unless credentials and explicit confirmation are present.',
      'Long-running builds depend on external sandbox limits; serverless functions do not host persistent builds.',
    ],
    checkedAt: new Date().toISOString(),
  };
}
