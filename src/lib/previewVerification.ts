/**
 * Preview verification helpers for Work Mode sandboxes.
 * Resolves only real sandbox-reported URLs and verifies real HTTP 200 tool output.
 */

export function resolvePreviewUrl(sandbox: unknown, port: number): string {
  if (!sandbox || typeof sandbox !== 'object') return '';
  const sbx = sandbox as Record<string, unknown>;

  if (typeof sbx.getHost === 'function') {
    try {
      const host = (sbx.getHost as (p: number) => unknown)(port);
      if (typeof host === 'string' && host.trim()) {
        return /^https?:\/\//i.test(host) ? host.trim() : `https://${host.trim()}`;
      }
    } catch {
      // Ignore transient host resolution errors while sandbox boots.
    }
  }

  if (typeof sbx.getPreviewUrl === 'function') {
    try {
      const url = (sbx.getPreviewUrl as (p: number) => unknown)(port);
      if (typeof url === 'string' && /^https?:\/\//i.test(url.trim())) {
        return url.trim();
      }
    } catch {
      // Ignore transient errors.
    }
  }

  if (typeof sbx.previewUrl === 'string' && /^https?:\/\//i.test(sbx.previewUrl.trim())) {
    return sbx.previewUrl.trim();
  }

  return '';
}

const HTTP_200_PATTERN = /\bHTTP\/(?:1\.[01]|2(?:\.0)?)\s+200\b|\b200\s+OK\b/i;

export function hasVerifiedHttp200(messages: unknown[], turnStartIndex = 0): boolean {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  const slice = messages.slice(Math.max(0, turnStartIndex));

  for (const msg of slice) {
    const record = msg as any;
    const invocations = [
      ...(Array.isArray(record?.toolInvocations) ? record.toolInvocations : []),
      ...(Array.isArray(record?.parts)
        ? record.parts.filter((part: any) => part?.type === 'tool-invocation')
        : []),
    ];

    for (const invocation of invocations) {
      const output = invocation?.result ?? invocation?.output;
      if (output == null) continue;
      const serialized = typeof output === 'string' ? output : JSON.stringify(output);
      if (HTTP_200_PATTERN.test(serialized)) {
        return true;
      }
    }
  }

  return false;
}

export async function probePreviewReachability(url: string, timeoutMs = 3_500): Promise<boolean> {
  if (!url || !/^https?:\/\//i.test(url) || typeof fetch !== 'function') return false;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, {
      method: 'HEAD',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    globalThis.clearTimeout(timer);
  }
}
