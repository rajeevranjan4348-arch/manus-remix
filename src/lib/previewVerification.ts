/**
 * Real preview verification for Work Mode.
 *
 * The managed sandbox exposes a per-port preview host, but a host existing is
 * not proof that the app works. We only accept evidence produced by the
 * agent's own `curl` command in the current turn (HTTP 200), and we never turn
 * a reachability probe into a success claim.
 */

export interface PreviewSandboxLike {
  getHost?: (port: number) => string;
}

export function resolvePreviewUrl(sandbox: PreviewSandboxLike | null | undefined, port: number): string {
  if (!sandbox || typeof sandbox.getHost !== 'function') return '';
  try {
    const host = sandbox.getHost(port);
    if (typeof host !== 'string' || !host.trim()) return '';
    const trimmed = host.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  } catch {
    return '';
  }
}

function outputText(invocation: any): string {
  const raw = invocation?.output ?? invocation?.result;
  if (typeof raw === 'string') return raw;
  try {
    return JSON.stringify(raw ?? '');
  } catch {
    return '';
  }
}

/** Scans only the current turn, so a stale success from a previous build cannot verify a broken one. */
export function hasVerifiedHttp200(messages: Array<{ role?: string; parts?: any[] }>, fromIndex = 0): boolean {
  for (const message of (messages || []).slice(Math.max(0, fromIndex))) {
    if (message?.role !== 'assistant' || !Array.isArray(message.parts)) continue;
    for (const part of message.parts) {
      if (part?.type !== 'tool-invocation') continue;
      if (!/terminal|command|bash/i.test(String(part.toolName || ''))) continue;
      const command = String(part.input?.command || part.input?.cmd || '');
      if (!/\bcurl\b/i.test(command)) continue;
      if (/HTTP\/[12](?:\.\d)?\s+200\b/i.test(outputText(part))) return true;
    }
  }
  return false;
}

/** Opaque no-cors responses cannot prove a 200; this only checks reachability. */
export async function probePreviewReachability(url: string): Promise<boolean> {
  if (!url) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
