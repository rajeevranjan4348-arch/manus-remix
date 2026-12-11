import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateSafeMathExpression } from '@/lib/safeMathEvaluator';
import {
  buildDekuIdentitySystemInstruction,
  createLeadingIntroStreamFilter,
  stripLeadingUnsolicitedIdentityIntro,
} from '../server/modelIdentity';
import { sanitizeAssistantResponse } from '@/lib/responseSanitizer';
import { validateSafeExternalUrl } from '../server/rtie/contentExtractionService';
import { PersistentSchedulerEngine } from '../server/scheduler/schedulerEngine';

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(__dirname, '..', relPath), 'utf-8');
}

function streamFilter(prompt: string, chunks: string[]): string {
  const filter = createLeadingIntroStreamFilter(prompt);
  let out = '';
  for (const c of chunks) out += filter.push(c);
  out += filter.flush();
  return out;
}

describe('Master Audit — AI Communication Cleanup, Security & Netlify Routing', () => {
  describe('1. Zero-Eval Safe Math Evaluator (Replaces new Function)', () => {
    it('accurately evaluates standard and scientific math expressions', () => {
      expect(evaluateSafeMathExpression('45 * 12 + sqrt(144)')).toBe(552);
      expect(evaluateSafeMathExpression('2 ^ 3 ^ 2')).toBe(512);
      expect(evaluateSafeMathExpression('(10 + 5) / 3 - 2')).toBe(3);
      expect(evaluateSafeMathExpression('round(pi * 100) / 100')).toBe(3.14);
      expect(evaluateSafeMathExpression('max(3, 9, 2) + min(4, 1)')).toBe(10);
      expect(evaluateSafeMathExpression('-5 + 1.5e2')).toBe(145);
    });

    it('rejects arbitrary JS code, globals, and property-access payloads without executing them', () => {
      const payloads = [
        'top.stop()',
        'constructor.constructor("return process")()',
        'window.alert(1)',
        'fetch("https://evil.test")',
        'process.exit(1)',
        '1; alert(1)',
      ];
      for (const payload of payloads) {
        expect(() => evaluateSafeMathExpression(payload)).toThrow();
      }

      const toolFrameworkSrc = readRepoFile('src/lib/toolFramework.ts');
      expect(toolFrameworkSrc).not.toContain('new Function(');
      expect(toolFrameworkSrc).toContain('evaluateSafeMathExpression');
    });
  });

  describe('2. Remove Unnecessary AI Boilerplate & Filler Preambles', () => {
    it('strips sycophantic AI preambles and "As an AI language model" disclaimers in non-streaming and streaming output', () => {
      const prompt = 'How does HTTP/3 improve latency?';
      const directAnswer = 'HTTP/3 runs over QUIC (UDP), eliminating TCP head-of-line blocking and reducing handshake round trips.';

      expect(
        stripLeadingUnsolicitedIdentityIntro(
          `Certainly! I would be more than happy to assist you with this interesting question. ${directAnswer}`,
          prompt,
        ),
      ).toBe(directAnswer);

      expect(
        stripLeadingUnsolicitedIdentityIntro(
          `Of course! I'd be glad to help you with that. ${directAnswer}`,
          prompt,
        ),
      ).toBe(directAnswer);

      expect(
        stripLeadingUnsolicitedIdentityIntro(
          `As an AI language model, ${directAnswer.charAt(0).toLowerCase() + directAnswer.slice(1)}`,
          prompt,
        ),
      ).toBe(directAnswer);

      // Streaming chunks split mid-preamble
      expect(
        streamFilter(prompt, [
          'Cert',
          'ainly! I would be more than happy ',
          'to assist you with this question. ',
          directAnswer,
        ]),
      ).toBe(directAnswer);
    });

    it('strips repetitive trailing AI boilerplate sign-offs while preserving fenced code blocks', () => {
      const answerWithTrailingFiller =
        'Use `Array.prototype.at(-1)` to read the last item.\n\nFeel free to ask if you have any other questions!';
      expect(sanitizeAssistantResponse(answerWithTrailingFiller)).toBe(
        'Use `Array.prototype.at(-1)` to read the last item.',
      );

      const codeAnswer = '```ts\nconst last = arr.at(-1);\n```';
      expect(sanitizeAssistantResponse(codeAnswer)).toBe(codeAnswer);
    });

    it('enforces direct zero-filler communication in server and client system instructions', () => {
      const policy = buildDekuIdentitySystemInstruction(null);
      expect(policy).toMatch(/NEVER open with filler or sycophantic preambles/i);
      expect(policy).toMatch(/NEVER append repetitive closing boilerplate/i);

      const blinkSrc = readRepoFile('src/lib/blink.ts');
      expect(blinkSrc).not.toContain('Feel free to ask me any question, topic, or task.');
    });
  });

  describe('3. SSRF Hardening (IPv4-Mapped IPv6, Redirect Hops, Scheduler Probes)', () => {
    it('blocks IPv4-mapped IPv6, unspecified IPv6, unique-local IPv6, and cloud metadata hosts', () => {
      const blockedTargets = [
        'http://[::ffff:127.0.0.1]/admin',
        'https://[::ffff:169.254.169.254]/latest/meta-data/',
        'http://[::]/',
        'http://[fc01::1]/internal',
        'http://[fe90::1]/link-local',
        'http://metadata.google.internal/computeMetadata/v1/',
        'https://127.0.0.1:3000/api/health',
      ];
      for (const target of blockedTargets) {
        const res = validateSafeExternalUrl(target);
        expect(res.valid, `Expected ${target} to be blocked`).toBe(false);
      }

      expect(validateSafeExternalUrl('https://developer.mozilla.org/en-US/').valid).toBe(true);
    });

    it('blocks private/loopback/metadata HTTPS URLs in PersistentSchedulerEngine url_status conditions', async () => {
      const engine = new PersistentSchedulerEngine();
      const loopback = await engine.evaluateCondition({
        type: 'url_status',
        url: 'https://127.0.0.1:3000/api/health',
      });
      expect(loopback.passed).toBe(false);

      const metadata = await engine.evaluateCondition({
        type: 'url_status',
        url: 'https://169.254.169.254/latest/meta-data/',
      });
      expect(metadata.passed).toBe(false);

      const rtieSrc = readRepoFile('server/rtie/contentExtractionService.ts');
      expect(rtieSrc).toContain("redirect: 'manual'");
      expect(rtieSrc).not.toContain("redirect: 'follow'");

      const sandboxSrc = readRepoFile('server/sandbox/sandboxEngine.ts');
      expect(sandboxSrc).toContain("redirect: 'manual'");
      expect(sandboxSrc).not.toContain("redirect: 'follow'");
    });
  });

  describe('4. CSS Injection Prevention in ChartStyle & Netlify Routing Completeness', () => {
    it('sanitizes CSS identifiers and color values inside ChartStyle', () => {
      const chartSrc = readRepoFile('src/components/ui/chart.tsx');
      expect(chartSrc).toContain('sanitizeCssIdentifier');
      expect(chartSrc).toContain('sanitizeCssColorValue');
    });

    it('routes all existing Netlify functions in netlify.toml before the SPA fallback', () => {
      const netlifyToml = readRepoFile('netlify.toml');
      const requiredRoutes = [
        '/api/agent',
        '/api/agent/status',
        '/api/tag-task',
        '/api/summarize-session',
        '/api/sandbox',
        '/api/browser',
        '/api/scheduler',
        '/api/webhooks',
        '/api/mcp',
      ];
      for (const route of requiredRoutes) {
        expect(netlifyToml).toContain(`from = "${route}"`);
      }
      expect(netlifyToml.indexOf('from = "/api/agent/status"')).toBeLessThan(
        netlifyToml.indexOf('from = "/api/agent"'),
      );
      expect(netlifyToml.indexOf('from = "/api/summarize-session"')).toBeLessThan(
        netlifyToml.indexOf('from = "/*"'),
      );
    });
  });
});
