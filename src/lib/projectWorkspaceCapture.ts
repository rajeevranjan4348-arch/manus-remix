import { strToU8, zipSync } from 'fflate';
import type { ProjectArtifact, ProjectFileEntry } from '@/lib/projectWorkspace';

/**
 * Work Mode runs on the managed Blink sandbox, whose filesystem is only
 * reachable through agent tool calls. Rather than pretending the separate
 * server sandbox owns those files, we reconstruct the real workspace from
 * successful `write_file` / `search_replace` tool invocations. Every captured
 * byte came from the agent; nothing is synthesized.
 */
export interface CapturedFile {
  path: string;
  content: string;
  updatedAt: string;
}

const MAX_FILES = 400;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

function normalizePath(raw: unknown): string {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .trim();
}

function invocationOutput(invocation: any): string {
  const output = invocation?.output ?? invocation?.result;
  if (typeof output === 'string') return output;
  try {
    return JSON.stringify(output ?? '');
  } catch {
    return '';
  }
}

function isSuccessful(invocation: any): boolean {
  const state = String(invocation?.state || '');
  if (state && !/^(result|output-available|completed|success)$/i.test(state)) return false;
  const output = invocationOutput(invocation);
  if (/\b(error|failed|exception|denied|forbidden|not found|no such file)\b/i.test(output) && !/\b0 errors?\b/i.test(output)) return false;
  return true;
}

function toolInput(invocation: any): Record<string, any> {
  return invocation?.input || invocation?.args || {};
}

/**
 * Applies the agent's real file mutations in order. Later writes win; failed
 * operations are ignored so the snapshot never contains a phantom file.
 */
export function captureWorkspaceFiles(messages: Array<{ role?: string; parts?: any[] }>): CapturedFile[] {
  const files = new Map<string, CapturedFile>();
  let totalBytes = 0;
  const now = new Date().toISOString();

  const put = (path: string, content: string) => {
    if (!path || files.size >= MAX_FILES) return;
    const previous = files.get(path);
    const delta = BufferByteLength(content) - (previous ? BufferByteLength(previous.content) : 0);
    if (totalBytes + delta > MAX_TOTAL_BYTES) return;
    totalBytes += delta;
    files.set(path, { path, content, updatedAt: now });
  };

  for (const message of messages || []) {
    if (message?.role !== 'assistant' || !Array.isArray(message.parts)) continue;
    for (const part of message.parts) {
      if (part?.type !== 'tool-invocation' || !isSuccessful(part)) continue;
      const input = toolInput(part);
      const name = String(part.toolName || '');

      if (name === 'write_file' || name === 'create_file') {
        const path = normalizePath(input.path || input.file_path || input.filePath);
        const content = input.content ?? input.text ?? input.file_text;
        if (path && typeof content === 'string') put(path, content);
        continue;
      }

      if (name === 'search_replace' || name === 'edit_file') {
        const path = normalizePath(input.path || input.file_path || input.filePath);
        const existing = files.get(path);
        const needle = input.old_string ?? input.old_str ?? input.oldText ?? input.search;
        const replacement = input.new_string ?? input.new_str ?? input.newText ?? input.replace;
        if (existing && typeof needle === 'string' && typeof replacement === 'string') {
          put(path, existing.content.split(needle).join(replacement));
        }
        continue;
      }

      if (/terminal|command|bash/i.test(name)) {
        const command = String(input.command || input.cmd || '');
        // Many agents create files with shell heredocs instead of write_file.
        for (const match of command.matchAll(
          /(?:cat|tee)\s*(?:>>?)\s*['"]?([\w./-]+)['"]?\s*<<-?\s*['"]?(\w+)['"]?\s*\n([\s\S]*?)\n\2(?:\s|$)/g,
        )) {
          put(normalizePath(match[1]), match[3]);
        }
        for (const match of command.matchAll(
          /cat\s*<<-?\s*['"]?(\w+)['"]?\s*>\s*['"]?([\w./-]+)['"]?\s*\n([\s\S]*?)\n\1(?:\s|$)/g,
        )) {
          put(normalizePath(match[2]), match[3]);
        }
        continue;
      }

      if (name === 'list_dir' || name === 'glob_file_search') {
        const output = invocationOutput(part);
        for (const candidate of output.matchAll(/["']?([\w./-]+\.[a-zA-Z0-9]{1,8})["']?/g)) {
          const path = normalizePath(candidate[1]);
          if (!path || path.includes('node_modules') || path.startsWith('.git/')) continue;
          if (!files.has(path)) files.set(path, { path, content: '', updatedAt: now });
        }
      }
    }
  }

  return Array.from(files.values()).sort((a, b) => a.path.localeCompare(b.path));
}

function BufferByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value).length;
  return value.length;
}

/** Converts captured files into a flat tree with real directories. */
export function toProjectFileEntries(files: CapturedFile[]): ProjectFileEntry[] {
  const entries = new Map<string, ProjectFileEntry>();
  for (const file of files) {
    const segments = file.path.split('/').filter(Boolean);
    let directory = '';
    for (let index = 0; index < segments.length - 1; index += 1) {
      directory = directory ? `${directory}/${segments[index]}` : segments[index];
      if (!entries.has(directory)) {
        entries.set(directory, {
          name: segments[index],
          path: directory,
          type: 'directory',
          size: 0,
        });
      }
    }
    entries.set(file.path, {
      name: segments[segments.length - 1],
      path: file.path,
      type: 'file',
      size: BufferByteLength(file.content),
      modifiedAt: file.updatedAt,
    });
  }
  return Array.from(entries.values()).sort((a, b) => a.path.localeCompare(b.path));
}

export function readCapturedFile(files: CapturedFile[], path: string) {
  const normalized = normalizePath(path);
  const match = files.find((file) => file.path === normalized);
  if (!match) throw new Error(`${path} is not in the captured workspace yet.`);
  if (!match.content) {
    throw new Error(
      `${path} exists, but its contents were not captured in this session. Ask the agent to read or rewrite it.`,
    );
  }
  return {
    path: match.path,
    content: match.content,
    byteLength: BufferByteLength(match.content),
  };
}

function base64FromBytes(bytes: Uint8Array): string {
  if (typeof btoa !== 'function') {
    throw new Error('This browser cannot encode the project archive.');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/**
 * Builds a real zip archive from the captured workspace. Returns an honest
 * error when nothing has been captured instead of an empty "success" file.
 */
export function createCapturedArchive(
  files: CapturedFile[],
  options: { title?: string; includeReadme?: boolean } = {},
): ProjectArtifact {
  const writable = files.filter((file) => file.content);
  if (writable.length === 0) {
    throw new Error('No file contents have been captured yet, so there is nothing to export.');
  }
  const archive: Record<string, Uint8Array> = {};
  for (const file of writable) {
    archive[file.path] = strToU8(file.content);
  }
  if (options.includeReadme !== false) {
    archive['CAPTURED_WORKSPACE.md'] = strToU8(
      `# ${options.title || 'Deku Work Mode project'}\n\n` +
        'This archive was generated from the files the coding agent actually wrote during this session.\n' +
        'It is not a filesystem snapshot, so binary assets and untracked generated files may be missing.\n' +
        `\nCaptured at: ${new Date().toISOString()}\n`,
    );
  }
  const zipped = zipSync(archive, { level: 6 });
  return {
    filename: `${String(options.title || 'deku-project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'deku-project'}.zip`,
    mimeType: 'application/zip',
    encoding: 'base64',
    sizeBytes: zipped.byteLength,
    contentBase64: base64FromBytes(zipped),
    fileCount: writable.length,
    createdAt: new Date().toISOString(),
  };
}

export interface CapturedSecretFinding {
  path: string;
  rule: string;
  preview: string;
}

const SECRET_RULES: Array<{ rule: string; pattern: RegExp }> = [
  { rule: 'stripe-live-key', pattern: /\bsk_live_[A-Za-z0-9]{12,}\b/ },
  { rule: 'openai-style-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { rule: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
  { rule: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { rule: 'slack-token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { rule: 'private-key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { rule: 'supabase-service-role', pattern: /\bsbp_[A-Za-z0-9]{20,}\b/ },
];

/**
 * Detects real credential-shaped values in generated client code. It does not
 * flag `process.env.X` / `import.meta.env.X` references, which are the correct
 * pattern. Findings are redacted and used to block a "completed" build.
 */
export function scanCapturedSecrets(files: CapturedFile[]): CapturedSecretFinding[] {
  const findings: CapturedSecretFinding[] = [];
  for (const file of files) {
    if (!file.content) continue;
    if (/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|mp3|wav|zip|md|mdx)$/i.test(file.path)) continue;
    if (/(^|\/)\.env\.example$/i.test(file.path)) continue;
    for (const { rule, pattern } of SECRET_RULES) {
      const match = file.content.match(pattern);
      if (!match) continue;
      const found = match[0];
      if (/your|example|placeholder|xxxx|change[-_]?me|dummy|sample/i.test(found)) continue;
      findings.push({
        path: file.path,
        rule,
        preview: `${found.slice(0, 6)}…[redacted]`,
      });
    }
  }
  return findings;
}
