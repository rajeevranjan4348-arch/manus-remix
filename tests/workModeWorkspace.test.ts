import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import {
  hasVerifiedHttp200,
  probePreviewReachability,
  resolvePreviewUrl,
} from '../src/lib/previewVerification';
import {
  captureWorkspaceFiles,
  createCapturedArchive,
  readCapturedFile,
  scanCapturedSecrets,
  toProjectFileEntries,
} from '../src/lib/projectWorkspaceCapture';

function tool(toolName: string, input: Record<string, unknown>, output: unknown, state = 'result') {
  return {
    role: 'assistant',
    parts: [
      {
        type: 'tool-invocation',
        toolCallId: `${toolName}_${Math.random()}`,
        toolName,
        state,
        input,
        output,
      },
    ],
  };
}

describe('Work Mode preview verification', () => {
  it('resolves a real sandbox preview host', () => {
    expect(resolvePreviewUrl({ getHost: (port) => `3000-sandbox.example.com` }, 3000)).toBe(
      'https://3000-sandbox.example.com',
    );
    expect(resolvePreviewUrl({ getHost: () => 'https://preview.example.com' }, 3000)).toBe(
      'https://preview.example.com',
    );
    expect(resolvePreviewUrl({ getHost: () => '' }, 3000)).toBe('');
    expect(resolvePreviewUrl(null, 3000)).toBe('');
  });

  it('accepts only real curl HTTP 200 evidence from the current turn', () => {
    const messages = [
      tool('run_terminal_cmd', { command: 'curl -s -o /dev/null -w "%{http_code}" localhost:3000' }, '200'),
      tool('run_terminal_cmd', { command: 'curl -i http://localhost:3000' }, 'HTTP/1.1 200 OK\n<!DOCTYPE html>'),
      tool('run_terminal_cmd', { command: 'npm install' }, 'added 42 packages'),
    ];
    expect(hasVerifiedHttp200(messages, 0)).toBe(true);
    expect(hasVerifiedHttp200(messages, 4)).toBe(false);
    expect(
      hasVerifiedHttp200([tool('run_terminal_cmd', { command: 'curl localhost:3000' }, 'curl: (7) Failed to connect')], 0),
    ).toBe(false);
  });

  it('does not treat a pending or non-curl tool as verification', () => {
    const pending = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-invocation',
          toolName: 'run_terminal_cmd',
          state: 'pending',
          input: { command: 'curl localhost:3000' },
        },
      ],
    };
    expect(hasVerifiedHttp200([pending], 0)).toBe(false);
    expect(hasVerifiedHttp200([tool('write_file', { path: 'a.ts', content: 'x' }, 'ok')], 0)).toBe(false);
  });

  it('reports reachability false for an invalid URL instead of throwing', async () => {
    await expect(probePreviewReachability('')).resolves.toBe(false);
  });
});

describe('Captured project workspace', () => {
  it('captures real write_file and search_replace operations in order', () => {
    const messages = [
      tool('write_file', { path: './src/App.tsx', content: 'export default function App() { return <h1>Hi</h1>; }' }, 'ok'),
      tool('search_replace', {
        path: 'src/App.tsx',
        old_string: '<h1>Hi</h1>',
        new_string: '<h1>Hello</h1>',
      }, 'ok'),
      tool('write_file', { path: 'src/components/Nav.tsx', content: 'export const Nav = () => null;' }, 'ok'),
    ];
    const files = captureWorkspaceFiles(messages);
    expect(files.map((file) => file.path)).toEqual(['src/App.tsx', 'src/components/Nav.tsx']);
    expect(readCapturedFile(files, './src/App.tsx').content).toContain('<h1>Hello</h1>');
  });

  it('ignores failed writes and never invents a successful file', () => {
    const messages = [
      tool('write_file', { path: 'src/App.tsx', content: 'ok' }, 'Permission denied', 'result'),
      tool('write_file', { path: 'src/broken.ts', content: 'x' }, 'ok', 'pending'),
    ];
    expect(captureWorkspaceFiles(messages)).toHaveLength(0);
  });

  it('captures shell heredocs used by agents', () => {
    const command = `mkdir -p app/src && cat > app/src/main.ts <<'EOF'\nconsole.log('hello');\nEOF\n`;
    const files = captureWorkspaceFiles([tool('run_terminal_cmd', { command }, '')]);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe('app/src/main.ts');
    expect(files[0].content).toContain("console.log('hello')");
  });

  it('creates a real zip and refuses an empty archive', () => {
    const files = captureWorkspaceFiles([
      tool('write_file', { path: 'README.md', content: '# Demo' }, 'ok'),
    ]);
    const artifact = createCapturedArchive(files, { title: 'Demo App' });
    expect(artifact.filename).toBe('demo-app.zip');
    expect(artifact.fileCount).toBe(1);
    expect(artifact.sizeBytes).toBeGreaterThan(0);

    const binary = atob(artifact.contentBase64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const unzipped = unzipSync(bytes);
    expect(strFromU8(unzipped['README.md'])).toBe('# Demo');
    expect(strFromU8(unzipped['CAPTURED_WORKSPACE.md'])).toContain('actually wrote');

    expect(() => createCapturedArchive([])).toThrow(/nothing to export/i);
  });

  it('builds a flat tree with parent directories', () => {
    const entries = toProjectFileEntries([
      { path: 'src/components/Button.tsx', content: 'x', updatedAt: new Date().toISOString() },
    ]);
    expect(entries.map((entry) => `${entry.type}:${entry.path}`)).toEqual([
      'directory:src',
      'directory:src/components',
      'file:src/components/Button.tsx',
    ]);
    expect(() => readCapturedFile([], 'missing.ts')).toThrow(/not in the captured workspace/);
  });
});


describe('Generated-code secret scanner', () => {
  it('flags credential-shaped values and redacts the preview', () => {
    const files = captureWorkspaceFiles([
      tool('write_file', {
        path: 'src/client.ts',
        content: "const key = 'sk_live_abcdefghijklmnop'; const aws = 'AKIAABCDEFGHIJKLMNOP';",
      }, 'ok'),
    ]);
    const findings = scanCapturedSecrets(files);
    expect(findings.map((finding) => finding.rule)).toEqual(['stripe-live-key', 'aws-access-key']);
    expect(JSON.stringify(findings)).not.toContain('abcdefghijklmnop');
  });

  it('does not flag correct environment variable references', () => {
    const files = captureWorkspaceFiles([
      tool('write_file', {
        path: 'src/api.ts',
        content:
          "const key = process.env.STRIPE_SECRET_KEY; const pub = import.meta.env.VITE_SUPABASE_ANON_KEY;",
      }, 'ok'),
    ]);
    expect(scanCapturedSecrets(files)).toHaveLength(0);
  });
});
