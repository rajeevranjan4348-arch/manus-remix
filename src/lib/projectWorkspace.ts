import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';
import type { ProjectPlan } from '@/lib/projectPlanning';

export interface ProjectFileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt?: string;
}

export interface ProjectFileContent {
  path: string;
  content: string;
  byteLength: number;
  binaryOrTruncated?: boolean;
}

export interface ProjectArtifact {
  filename: string;
  mimeType: string;
  encoding: 'base64';
  sizeBytes: number;
  contentBase64: string;
  fileCount: number;
  createdAt: string;
}

export interface DeploymentConfigFile {
  path: string;
  content: string;
  description: string;
}

export interface DeploymentPreparation {
  projectTitle: string;
  targets: string[];
  files: DeploymentConfigFile[];
  requiredSecrets: string[];
  blockers: string[];
  requiresConfirmation: boolean;
  provisioned: false;
  notes: string[];
}

function base64ToBlob(contentBase64: string, mimeType: string): Blob {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function safeFilename(name: string): string {
  const clean = String(name || 'deku-project').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120);
  return clean || 'deku-project';
}

/** Downloads an exported workspace artifact as a real file in the browser. */
export function downloadProjectArtifact(artifact: ProjectArtifact): string {
  const filename = safeFilename(artifact.filename || 'deku-project.zip');
  const blob = base64ToBlob(artifact.contentBase64, artifact.mimeType);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4_000);
  return filename;
}

async function workApi<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const authHeader = await getFirebaseAuthorizationHeader().catch(() => null);
  const response = await fetch(`/api/work${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authHeader ? { Authorization: authHeader } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || `Work Mode service returned HTTP ${response.status}.`);
  }
  return payload as T;
}

export async function prepareProjectDeployment(
  plan: ProjectPlan,
  targets: string[] = plan.deploymentTargets,
): Promise<DeploymentPreparation> {
  const response = await workApi<{ preparation: DeploymentPreparation }>('/deployment/prepare', {
    prompt: plan.prompt,
    title: plan.title,
    targets,
  });
  return response.preparation;
}

export interface WorkCapabilities {
  aiProviders: Array<{ id: string; label: string; configured: boolean; models: string[] }>;
  sandbox: { configured: boolean; provider: string; capabilities: string[] };
  workModeRuntime?: { configured: boolean; provider: string; note: string };
  cloud: Array<{ id: string; label: string; configured: boolean }>;
  supportedProjectKinds: string[];
  limitations: string[];
}

export async function getWorkCapabilities(): Promise<WorkCapabilities> {
  const authHeader = await getFirebaseAuthorizationHeader().catch(() => null);
  const response = await fetch('/api/work/capabilities', {
    headers: authHeader ? { Authorization: authHeader } : undefined,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || 'Could not read Work Mode capabilities.');
  }
  return payload.capabilities as WorkCapabilities;
}

/** Persists a lightweight project manifest for cross-session continuity. */
const PROJECT_MANIFEST_PREFIX = 'deku.work.project.';
const LAST_PROJECT_KEY = 'deku.work.lastProject';

export interface StoredProjectManifest {
  plan: ProjectPlan;
  taskId: string | null;
  sandboxId: string | null;
  previewUrl: string;
  status: 'running' | 'completed' | 'error';
  updatedAt: string;
}

export function saveProjectManifest(manifest: StoredProjectManifest): void {
  try {
    const key = `${PROJECT_MANIFEST_PREFIX}${manifest.plan.id}`;
    localStorage.setItem(key, JSON.stringify(manifest));
    localStorage.setItem(LAST_PROJECT_KEY, manifest.plan.id);
  } catch {
    // Storage quota/private mode must never break the build.
  }
}

export function loadProjectManifest(projectId: string): StoredProjectManifest | null {
  try {
    const raw = localStorage.getItem(`${PROJECT_MANIFEST_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.plan?.id) return null;
    return parsed as StoredProjectManifest;
  } catch {
    return null;
  }
}

export function loadLastProjectManifest(): StoredProjectManifest | null {
  try {
    const id = localStorage.getItem(LAST_PROJECT_KEY);
    return id ? loadProjectManifest(id) : null;
  } catch {
    return null;
  }
}
