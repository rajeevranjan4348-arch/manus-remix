import type { ProjectPlan } from '@/lib/projectPlanning';
import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';

export interface ProjectFileEntry {
  path: string;
  name: string;
  type: 'file' | 'directory';
  size: number;
}

export interface ProjectFileContent {
  path: string;
  content: string;
  size: number;
}

export interface ProjectArtifact {
  filename: string;
  data: Uint8Array;
  mimeType: string;
  fileCount: number;
  sizeBytes: number;
}

export interface DeploymentFile {
  path: string;
  description: string;
  content: string;
}

export interface DeploymentPreparation {
  targets: string[];
  blockers: string[];
  files: DeploymentFile[];
  requiredSecrets: string[];
  provisioned: false;
}

export interface ProjectManifestRecord {
  plan: ProjectPlan;
  taskId: string | null;
  sandboxId: string | null;
  previewUrl: string;
  status: 'running' | 'completed' | 'error';
  updatedAt: string;
}

const MANIFEST_STORAGE_KEY = 'deku_work_project_manifests';

export function saveProjectManifest(record: ProjectManifestRecord): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(MANIFEST_STORAGE_KEY);
    const list: ProjectManifestRecord[] = raw ? JSON.parse(raw) : [];
    const filtered = Array.isArray(list)
      ? list.filter((item) => item?.plan?.id !== record.plan.id)
      : [];
    filtered.unshift(record);
    window.localStorage.setItem(MANIFEST_STORAGE_KEY, JSON.stringify(filtered.slice(0, 25)));
  } catch {
    // Ignore restricted storage environments.
  }
}

export function downloadProjectArtifact(artifact: ProjectArtifact): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return artifact.filename;
  }
  const bytes = new Uint8Array(artifact.data.byteLength);
  bytes.set(artifact.data);
  const blob = new Blob([bytes.buffer], { type: artifact.mimeType || 'application/zip' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = artifact.filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
  return artifact.filename;
}

function buildLocalDeploymentPreparation(plan: ProjectPlan): DeploymentPreparation {
  const isNext = plan.stack.runtime === 'nextjs';
  const netlifyToml = isNext
    ? `[build]\n  command = "${plan.stack.buildCommand}"\n  publish = ".next"\n\n[[plugins]]\n  package = "@netlify/plugin-nextjs"\n`
    : `[build]\n  command = "${plan.stack.buildCommand}"\n  publish = "dist"\n\n[[redirects]]\n  from = "/*"\n  to = "/index.html"\n  status = 200\n`;

  const envExample =
    plan.requiredSecrets.length > 0
      ? plan.requiredSecrets.map((name) => `${name}=`).join('\n') + '\n'
      : '# No required environment secrets detected for this project.\n';

  const deploymentMd = [
    `# Deployment Guide — ${plan.title}`,
    '',
    `Stack: ${plan.stack.label}`,
    `Build command: \`${plan.stack.buildCommand}\``,
    '',
    '## Steps',
    '1. Export the project archive and push to a Git repository.',
    '2. Connect the repository to Netlify (or your preferred host).',
    '3. Configure any required environment variables listed in `.env.example`.',
    '4. Trigger a production deploy and verify the live URL.',
    '',
    '> Note: Nothing has been provisioned or deployed automatically.',
  ].join('\n');

  const blockers = [
    'Connect your repository and hosting provider token to deploy live.',
    ...plan.requiredSecrets.map((secret) => `Configure required environment variable: ${secret}`),
  ];

  return {
    targets: plan.deploymentTargets.length > 0 ? plan.deploymentTargets : ['netlify'],
    blockers,
    requiredSecrets: plan.requiredSecrets,
    provisioned: false,
    files: [
      {
        path: 'netlify.toml',
        description: 'Netlify build and routing configuration.',
        content: netlifyToml,
      },
      {
        path: '.env.example',
        description: 'Environment variable template (names only, no secret values).',
        content: envExample,
      },
      {
        path: 'DEPLOYMENT.md',
        description: 'Manual deployment checklist and prerequisites.',
        content: deploymentMd,
      },
    ],
  };
}

export async function prepareProjectDeployment(
  plan: ProjectPlan,
): Promise<DeploymentPreparation> {
  try {
    const authHeader = await getFirebaseAuthorizationHeader().catch(() => null);
    if (authHeader) {
      const response = await fetch('/api/work/deployment/prepare', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({
          prompt: plan.requirements.join('\n') || plan.title,
          title: plan.title,
          targets: plan.deploymentTargets,
        }),
      });
      if (response.ok) {
        const json = await response.json();
        if (json?.preparation) {
          return {
            targets: Array.isArray(json.preparation.targets) ? json.preparation.targets : plan.deploymentTargets,
            blockers: Array.isArray(json.preparation.blockers) ? json.preparation.blockers : [],
            files: Array.isArray(json.preparation.files) ? json.preparation.files : [],
            requiredSecrets: Array.isArray(json.preparation.requiredSecrets) ? json.preparation.requiredSecrets : plan.requiredSecrets,
            provisioned: false,
          };
        }
      }
    }
  } catch {
    // Fall back to deterministic local config preparation when offline/unauthenticated.
  }

  return buildLocalDeploymentPreparation(plan);
}
