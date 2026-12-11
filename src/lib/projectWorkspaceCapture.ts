import { zipSync, strToU8 } from 'fflate';
import type { ProjectArtifact, ProjectFileContent, ProjectFileEntry } from '@/lib/projectWorkspace';

export interface CapturedFile {
  path: string;
  content: string;
  size: number;
  sourceTool?: string;
}

export interface SecretFinding {
  path: string;
  rule: string;
}

function normalizePath(rawPath: string): string {
  return String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
    .replace(/^app\//, '')
    .trim();
}

function extractHeredocWrites(command: string): Array<{ path: string; content: string }> {
  const results: Array<{ path: string; content: string }> = [];
  const regex = /cat\s*>\s*["']?([^\s"'<>]+)["']?\s*<<\s*['"]?([A-Za-z0-9_]+)['"]?\n([\s\S]*?)\n\2\b/g;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(command)) !== null) {
    const filePath = normalizePath(match[1]);
    if (filePath) {
      results.push({ path: filePath, content: match[3] });
    }
  }
  return results;
}

export function captureWorkspaceFiles(messages: unknown[]): CapturedFile[] {
  const fileMap = new Map<string, CapturedFile>();
  if (!Array.isArray(messages)) return [];

  for (const msg of messages) {
    const record = msg as any;
    const invocations = [
      ...(Array.isArray(record?.toolInvocations) ? record.toolInvocations : []),
      ...(Array.isArray(record?.parts)
        ? record.parts.filter((part: any) => part?.type === 'tool-invocation')
        : []),
    ];

    for (const invocation of invocations) {
      const toolName = String(invocation?.toolName || '');
      const input = invocation?.input || invocation?.args || {};
      const rawPath = String(input?.path || input?.filePath || input?.file_path || '');
      const cleanPath = normalizePath(rawPath);

      if (/write|create/i.test(toolName) && cleanPath && typeof input?.content === 'string') {
        fileMap.set(cleanPath, {
          path: cleanPath,
          content: input.content,
          size: input.content.length,
          sourceTool: toolName,
        });
      } else if (/edit|replace/i.test(toolName) && cleanPath) {
        const existing = fileMap.get(cleanPath);
        const oldStr = typeof input?.old_string === 'string' ? input.old_string : input?.search;
        const newStr = typeof input?.new_string === 'string' ? input.new_string : input?.replace;
        if (existing && typeof oldStr === 'string' && typeof newStr === 'string') {
          const updated = existing.content.replace(oldStr, newStr);
          fileMap.set(cleanPath, {
            path: cleanPath,
            content: updated,
            size: updated.length,
            sourceTool: toolName,
          });
        } else if (typeof input?.content === 'string') {
          fileMap.set(cleanPath, {
            path: cleanPath,
            content: input.content,
            size: input.content.length,
            sourceTool: toolName,
          });
        }
      } else if (/terminal|command|bash|shell/i.test(toolName) && typeof input?.command === 'string') {
        for (const write of extractHeredocWrites(input.command)) {
          fileMap.set(write.path, {
            path: write.path,
            content: write.content,
            size: write.content.length,
            sourceTool: toolName,
          });
        }
      }
    }
  }

  return Array.from(fileMap.values()).sort((a, b) => a.path.localeCompare(b.path));
}

export function toProjectFileEntries(files: CapturedFile[]): ProjectFileEntry[] {
  const dirs = new Set<string>();
  const entries: ProjectFileEntry[] = [];

  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/'));
    }
    entries.push({
      path: file.path,
      name: parts[parts.length - 1] || file.path,
      type: 'file',
      size: file.size,
    });
  }

  for (const dirPath of Array.from(dirs).sort()) {
    const parts = dirPath.split('/');
    entries.push({
      path: dirPath,
      name: parts[parts.length - 1] || dirPath,
      type: 'directory',
      size: 0,
    });
  }

  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export function readCapturedFile(files: CapturedFile[], path: string): ProjectFileContent {
  const normalized = normalizePath(path);
  const found = files.find((item) => item.path === normalized || item.path === path);
  if (!found) {
    throw new Error(`File "${path}" has not been captured in this session.`);
  }
  return {
    path: found.path,
    content: found.content,
    size: found.size,
  };
}

const SECRET_RULES: Array<{ rule: string; pattern: RegExp }> = [
  { rule: 'OpenAI API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/ },
  { rule: 'Stripe live key', pattern: /\bsk_live_[A-Za-z0-9]{16,}\b/ },
  { rule: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { rule: 'AWS access key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { rule: 'Private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

export function scanCapturedSecrets(files: CapturedFile[]): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const file of files) {
    if (/\.env\.example$/i.test(file.path) || /README/i.test(file.path)) continue;
    for (const { rule, pattern } of SECRET_RULES) {
      if (pattern.test(file.content)) {
        findings.push({ path: file.path, rule });
      }
    }
  }
  return findings;
}

export function createCapturedArchive(
  files: CapturedFile[],
  options: { title?: string } = {},
): ProjectArtifact {
  if (!files || files.length === 0) {
    throw new Error('No captured project files are available to export.');
  }
  const slug = String(options.title || 'deku-project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'deku-project';

  const zipInput: Record<string, Uint8Array> = {};
  for (const file of files) {
    zipInput[file.path] = strToU8(file.content);
  }
  zipInput['CAPTURED_WORKSPACE.md'] = strToU8(
    [
      `# ${options.title || 'Deku AI Project'}`,
      '',
      `Captured ${files.length} source file(s) from Work Mode tool operations.`,
      'Binary assets and files generated exclusively by external scaffolding commands without an explicit write call are not included.',
    ].join('\n'),
  );

  const data = zipSync(zipInput, { level: 6 });
  return {
    filename: `${slug}.zip`,
    data,
    mimeType: 'application/zip',
    fileCount: files.length,
    sizeBytes: data.byteLength,
  };
}
