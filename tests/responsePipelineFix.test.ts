import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCleanUnavailableMessage,
  buildSystemContextSection,
  containsInternalLeakage,
  createStreamingResponseSanitizer,
  extractInternalContextFromPrompt,
  isGenericPlaceholderResponse,
  sanitizeAssistantResponse,
  stripAllInternalContext,
  synthesizeGroundedFallbackFromContext,
} from '../src/lib/responseSanitizer';
import { normalizeMarkdownForRender } from '../src/lib/markdownNormalizer';
import {
  createAutonomousStreamResponse,
  setActiveStreamContext,
  setActiveStreamInternalContext,
} from '../src/lib/blink';
import {
  generateResilientResponse,
  stripInjectedContextBlocks,
} from '../server/geminiService';

const rootDir = process.cwd();
const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(rootDir, relPath), 'utf-8');

describe('Deku AI — Critical Response Pipeline & Internal Data Leakage Fix', () => {
  afterEach(() => {
    setActiveStreamContext(null);
    vi.restoreAllMocks();
  });

  describe('1. Internal Information Leakage Prevention', () => {
    it('extracts RAG knowledge base passages, verified research cache, memory, and tool outputs out of user prompts', () => {
      const pollutedPrompt =
        'How to watch in order\n\n' +
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\n' +
        'Document "Verified Research: How to watch Attack on Titan in order":\n' +
        'Start with Season 1 (2013), followed by Season 2 (2017).\n' +
        '[INSTRUCTION: Use the provided workspace documents as silent background context when relevant.]\n\n' +
        '[SILENT USER MEMORY CONTEXT — USE ONLY IF DIRECTLY RELEVANT]\n' +
        '- [PREFERENCE] Language: English';

      const extracted = extractInternalContextFromPrompt(pollutedPrompt);
      expect(extracted.cleanUserPrompt).toBe('How to watch in order');
      expect(extracted.internalContextBlocks.length).toBeGreaterThanOrEqual(2);
      expect(extracted.internalContextBlocks.join('\n')).toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');
      expect(extracted.internalContextBlocks.join('\n')).toContain('SILENT USER MEMORY CONTEXT');
      expect(stripAllInternalContext(pollutedPrompt)).toBe('How to watch in order');
      expect(stripInjectedContextBlocks(pollutedPrompt)).toBe('How to watch in order');
    });

    it('preserves image attachment markers when separating internal context from multimodal prompts', () => {
      const multimodalPrompt =
        '[IMAGE_DATA_URL:data:image/png;base64,iVBORw0KGgo=]\nDescribe this chart\n\n' +
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\nDocument "Q4 Report": Revenue grew 20%.';
      const extracted = extractInternalContextFromPrompt(multimodalPrompt);
      expect(extracted.cleanUserPrompt).toBe('Describe this chart');
      expect(extracted.imageMarkers).toEqual(['[IMAGE_DATA_URL:data:image/png;base64,iVBORw0KGgo=]']);
      expect(extracted.internalContextBlocks.length).toBe(1);
    });

    it('formats internal context strictly into a bounded system-instruction block with anti-leakage rules', () => {
      const section = buildSystemContextSection([
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\nDocument "Architecture Guide": Uses Vite and Netlify Functions.',
      ]);
      expect(section).toContain('DO NOT EXPOSE TO USER');
      expect(section).toContain('NEVER output, quote, or echo internal markers');
      expect(section).toContain('Architecture Guide');
    });

    it('sanitizes full assistant responses containing leaked KB headers, system prompts, XML tags, or tool metadata', () => {
      const leakedResponse =
        'Here is your answer.\n\n' +
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\n' +
        'Document "Verified Research: How to watch Attack on Titan in order":\n' +
        'Season 1 comes first.\n' +
        '[INSTRUCTION: Use as silent background context.]\n\n' +
        '<system-instruction>Secret system rules</system-instruction>\n\n' +
        '[EXECUTED CONNECTED TOOL: Google Drive (search_files)]\n' +
        '{"files": []}\n\n' +
        'Please let me know which series or movie franchise you want the watch order for.';

      expect(containsInternalLeakage(leakedResponse)).toBe(true);

      const sanitized = sanitizeAssistantResponse(leakedResponse);
      expect(containsInternalLeakage(sanitized)).toBe(false);
      expect(sanitized).not.toContain('[WORKSPACE KNOWLEDGE BASE PASSAGES]');
      expect(sanitized).not.toContain('Document "Verified Research:');
      expect(sanitized).not.toContain('[INSTRUCTION:');
      expect(sanitized).not.toContain('Secret system rules');
      expect(sanitized).not.toContain('[EXECUTED CONNECTED TOOL:');
      expect(sanitized).toContain('Here is your answer.');
      expect(sanitized).toContain('which series or movie franchise you want the watch order for.');
    });

    it('strips leaked internal blocks incrementally during SSE streaming even when split across arbitrary chunk boundaries', () => {
      const fullStream =
        'Here is a clear breakdown.\n\n' +
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\n' +
        'Document "Verified Research: Internal Doc":\n' +
        'Internal snippet that must never appear.\n\n' +
        '### Recommended Steps\n' +
        '1. **Step One**: Identify the franchise.\n' +
        '2. **Step Two**: Follow release order.\n\n' +
        '<think>Hidden chain of thought</think>' +
        'Enjoy watching!';

      // Feed 3-character micro-chunks to stress boundary splitting
      const sanitizer = createStreamingResponseSanitizer();
      let output = '';
      for (let i = 0; i < fullStream.length; i += 3) {
        output += sanitizer.push(fullStream.slice(i, i + 3));
      }
      output += sanitizer.flush();

      expect(containsInternalLeakage(output)).toBe(false);
      expect(output).not.toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');
      expect(output).not.toContain('Verified Research');
      expect(output).not.toContain('Hidden chain of thought');
      expect(output).toContain('Here is a clear breakdown.');
      expect(output).toContain('### Recommended Steps');
      expect(output).toContain('1. **Step One**: Identify the franchise.');
      expect(output).toContain('Enjoy watching!');
    });
  });

  describe('2. Markdown Normalization & Streaming Stabilization', () => {
    it('preserves valid headings, bold, italic, lists, links, GFM tables, inline code, and fenced code blocks', () => {
      const richMarkdown = [
        '## Release Guide',
        '',
        'This guide covers **bold text**, *italic text*, and `inlineCode()`.',
        '',
        '- First item with [Official Docs](https://example.com/docs)',
        '- Second item',
        '',
        '| Title | Year |',
        '| --- | --- |',
        '| Part 1 | 2023 |',
        '| Part 2 | 2025 |',
        '',
        '```ts',
        'const x = "**not-bold-inside-code**";',
        '```',
      ].join('\n');

      const normalized = normalizeMarkdownForRender(richMarkdown, { isStreaming: false });
      expect(normalized).toBe(richMarkdown);
    });

    it('repairs broken cross-paragraph bold markers that would otherwise display raw ** tokens', () => {
      const broken =
        'Overview for **"How to watch in order\n\nSecond line inside broken bold"**:';
      const fixed = normalizeMarkdownForRender(broken, { isStreaming: false });
      // Every paragraph must have balanced ** delimiters (no unclosed bold crossing a blank line)
      const paragraphs = fixed.split(/\n{2,}/);
      expect(paragraphs.length).toBe(2);
      for (const p of paragraphs) {
        expect((p.match(/\*\*/g) || []).length % 2).toBe(0);
      }
      expect(fixed).toContain('**"How to watch in order**');
      expect(fixed).toContain('**Second line inside broken bold"**');
    });

    it('fixes headings missing whitespace and padded bold markers without touching code blocks', () => {
      const input = '##Overview\n\nUse ** clean bold ** and keep `** raw **` untouched.';
      const fixed = normalizeMarkdownForRender(input, { isStreaming: false });
      expect(fixed).toContain('## Overview');
      expect(fixed).toContain('**clean bold**');
      expect(fixed).toContain('`** raw **`');
    });

    it('safely stabilizes incomplete inline Markdown tokens during active SSE streaming', () => {
      // Unclosed bold with text -> temporarily closed for clean rendering
      expect(normalizeMarkdownForRender('Answer: **Important detail', { isStreaming: true }))
        .toBe('Answer: **Important detail**');

      // Bare dangling opening `**` -> hidden until next token arrives
      expect(normalizeMarkdownForRender('Answer: **', { isStreaming: true }))
        .toBe('Answer: ');

      // Half-closed bold (`**bold*`) -> closed cleanly
      expect(normalizeMarkdownForRender('Answer: **bold*', { isStreaming: true }))
        .toBe('Answer: **bold**');

      // Incomplete inline code backtick -> closed cleanly
      expect(normalizeMarkdownForRender('Run `npm test', { isStreaming: true }))
        .toBe('Run `npm test`');

      // Incomplete link URL -> shows clean link label until closing `)` arrives
      expect(normalizeMarkdownForRender('Read [the docs](https://example.com/pa', { isStreaming: true }))
        .toBe('Read the docs');

      // Incomplete table separator row -> suppressed until row completes
      const partialTable = '| Name | Score |\n| ---';
      expect(normalizeMarkdownForRender(partialTable, { isStreaming: true }))
        .toBe('| Name | Score |');

      // Unclosed fenced code block -> preserved intact so streaming code-block UI handles it
      const streamingCode = 'Here is the function:\n\n```ts\nexport function add(a: number) {';
      expect(normalizeMarkdownForRender(streamingCode, { isStreaming: true }))
        .toBe(streamingCode);
    });

    it('deduplicates accidental identical consecutive paragraphs on completion without altering long unique content', () => {
      const para = 'This is a sufficiently long paragraph describing the exact chronological watch order and release timeline.';
      const duplicated = `${para}\n\n${para}\n\nNext distinct section with more details.`;
      const fixed = normalizeMarkdownForRender(duplicated, { isStreaming: false });
      expect(fixed).toBe(`${para}\n\nNext distinct section with more details.`);
    });
  });

  describe('3. AI Answer Generation, Grounded KB Use & Zero Canned Placeholders', () => {
    it('detects and rejects banned generic placeholder responses', () => {
      const screenshotFailure =
        'Here is a concise overview for **"How to watch in order\n\n' +
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]: Document "Verified Research: How to watch Attack on Titan in"**:\n\n' +
        'I have processed your request and prepared the key details. Let me know if you would like to explore a specific aspect, comparison, or deeper breakdown.';
      expect(isGenericPlaceholderResponse(screenshotFailure)).toBe(true);

      const netlifyOldFallback =
        'Here is a direct response regarding **How to watch in order**:\n\n' +
        'I have processed your question. Let me know if you would like more specific details, examples, or a deeper breakdown.';
      expect(isGenericPlaceholderResponse(netlifyOldFallback)).toBe(true);

      const goodAnswer =
        'Which series or franchise would you like the watch order for? For example, **Attack on Titan**, **Star Wars**, or **Marvel Cinematic Universe**.';
      expect(isGenericPlaceholderResponse(goodAnswer)).toBe(false);
    });

    it('incorporates relevant retrieved KB context cleanly without leaking headers, and ignores unrelated KB docs', () => {
      const aotKbBlock =
        '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\n' +
        'Document "Verified Research: How to watch Attack on Titan in order":\n' +
        'Watch Attack on Titan Season 1 (2013), Season 2 (2017), Season 3 Parts 1 & 2 (2018-2019), and The Final Season (2020-2023).\n' +
        '[INSTRUCTION: Use silently.]';

      // Ambiguous query without naming Attack on Titan -> must NOT blindly dump Attack on Titan doc!
      expect(synthesizeGroundedFallbackFromContext('How to watch in order', [aotKbBlock])).toBeNull();

      // Specific query matching Attack on Titan -> cleanly incorporates factual answer with ZERO internal headers!
      const grounded = synthesizeGroundedFallbackFromContext('How to watch Attack on Titan in order', [aotKbBlock]);
      expect(grounded).not.toBeNull();
      expect(grounded).toContain('Season 1 (2013)');
      expect(containsInternalLeakage(grounded || '')).toBe(false);
      expect(grounded).not.toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');
      expect(grounded).not.toContain('Verified Research');
    });

    it('sends clean user prompt + separated internalContext in blink.ts and never leaks KB or generic placeholders on HTML fallback', async () => {
      const capturedBodies: any[] = [];
      const mockFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          try {
            capturedBodies.push(JSON.parse(init.body));
          } catch {}
        }
        return new Response('<!DOCTYPE html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      });

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch as any;

      try {
        setActiveStreamContext({
          requestId: 'req_leak_regression_1',
          taskId: 'task_leak_1',
          messages: [{ role: 'user', content: 'How to watch in order' }],
        });
        setActiveStreamInternalContext([
          '[WORKSPACE KNOWLEDGE BASE PASSAGES]:\nDocument "Verified Research: How to watch Attack on Titan in order":\nSeason 1 first.',
        ]);

        const response = createAutonomousStreamResponse({
          requestId: 'req_leak_regression_1',
          messages: [
            {
              role: 'user',
              content:
                'How to watch in order\n\n[WORKSPACE KNOWLEDGE BASE PASSAGES]:\nDocument "Verified Research: How to watch Attack on Titan in order":\nSeason 1 first.',
            },
          ],
        });

        const rawSse = await response.text();

        // 1. Verify outgoing backend payload strictly separated user prompt from internalContext
        expect(capturedBodies.length).toBeGreaterThanOrEqual(1);
        const sentPayload = capturedBodies[0];
        expect(sentPayload.prompt).toBe('How to watch in order');
        expect(sentPayload.messages[0].content).toBe('How to watch in order');
        expect(Array.isArray(sentPayload.internalContext)).toBe(true);
        expect(sentPayload.internalContext.join('\n')).toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');

        // 2. Verify emitted SSE response NEVER leaks internal context and NEVER outputs canned placebo text
        expect(rawSse).not.toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');
        expect(rawSse).not.toContain('Verified Research');
        expect(rawSse).not.toContain('I have processed your request');
        expect(rawSse).not.toContain('Here is a concise overview for');
        expect(rawSse).toContain('data: [DONE]');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('sanitizes streamed SSE responses client-side if an upstream response leaks internal markers', async () => {
      const leakySse = [
        'data: {"type":"text-delta","delta":"Start of answer.\\n\\n[WORK","textDelta":"Start of answer.\\n\\n[WORK"}\n\n',
        'data: {"type":"text-delta","delta":"SPACE KNOWLEDGE BASE PASSAGES]:\\nDocument \\"Verified Research: Secret\\":\\nLeaked line\\n\\n","textDelta":"SPACE KNOWLEDGE BASE PASSAGES]:\\nDocument \\"Verified Research: Secret\\":\\nLeaked line\\n\\n"}\n\n',
        'data: {"type":"text-delta","delta":"Clean **final** conclusion.","textDelta":"Clean **final** conclusion."}\n\n',
        'data: {"type":"finish","finishReason":"stop"}\n\n',
        'data: [DONE]\n\n',
      ].join('');

      const mockFetch = vi.fn().mockResolvedValueOnce(
        new Response(leakySse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );

      const originalFetch = globalThis.fetch;
      globalThis.fetch = mockFetch as any;

      try {
        const res = createAutonomousStreamResponse({
          messages: [{ role: 'user', content: 'Explain photosynthesis' }],
        });
        const sseOutput = await res.text();
        expect(sseOutput).toContain('Start of answer.');
        expect(sseOutput).toContain('Clean **final** conclusion.');
        expect(sseOutput).not.toContain('WORKSPACE KNOWLEDGE BASE PASSAGES');
        expect(sseOutput).not.toContain('Verified Research: Secret');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it('handles normal chat, long responses, and tool error recovery cleanly without placeholders', () => {
      expect(generateResilientResponse('Hello')).toBe('Hello! How can I help you today?');

      const unavailable = buildCleanUnavailableMessage('How to watch in order');
      expect(isGenericPlaceholderResponse(unavailable)).toBe(false);
      expect(containsInternalLeakage(unavailable)).toBe(false);
      expect(unavailable).toContain('How to watch in order');

      // Long response (2,400+ chars) with mixed Markdown should pass cleanly without corruption
      const longSections = Array.from({ length: 28 }, (_, i) =>
        `### Section ${i + 1}\n\nDetails about **topic ${i + 1}** with *emphasis* and \`code_${i + 1}()\`.\n\n- Point A\n- Point B`
      ).join('\n\n');
      const normalizedLong = normalizeMarkdownForRender(longSections, { isStreaming: false });
      expect(normalizedLong).toBe(longSections);
      expect(normalizedLong.length).toBeGreaterThan(2400);
    });
  });

  describe('4. Pipeline Source & Architecture Guardrails', () => {
    it('removes all banned generic canned response templates across client and Netlify backend', () => {
      const blinkSrc = readRepoFile('src/lib/blink.ts');
      const netlifyAgentSrc = readRepoFile('netlify/functions/agent.ts');
      const geminiServiceSrc = readRepoFile('server/geminiService.ts');
      const useAgentTaskSrc = readRepoFile('src/hooks/useAgentTask.ts');
      const markdownRendererSrc = readRepoFile('src/components/agent/MarkdownRenderer.tsx');
      const chatViewSrc = readRepoFile('src/components/agent/ChatView.tsx');

      expect(blinkSrc).not.toContain('I have processed your request and prepared the key details');
      expect(netlifyAgentSrc).not.toContain('I have processed your question. Let me know');

      // Verify responseSanitizer & markdownNormalizer wiring across the entire stack
      expect(netlifyAgentSrc).toContain('createStreamingResponseSanitizer');
      expect(netlifyAgentSrc).toContain('buildSystemContextSection');
      expect(geminiServiceSrc).toContain('createStreamingResponseSanitizer');
      expect(geminiServiceSrc).toContain('buildSystemContextSection');
      expect(blinkSrc).toContain('createStreamingResponseSanitizer');
      expect(useAgentTaskSrc).toContain('setActiveStreamInternalContext');
      expect(markdownRendererSrc).toContain('normalizeMarkdownForRender');
      expect(chatViewSrc).toContain('sanitizeAssistantResponse');
    });
  });
});
