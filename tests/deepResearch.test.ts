import { describe, expect, it } from 'vitest';
import {
  buildFallbackSubQuestions,
  countVerifiedInlineCitations,
  executeDeepResearchCapability,
  extractGroundingSources,
  normalizeSourceUrlKey,
  parsePlannedSubQuestions,
} from '../server/deepResearchService';

describe('Deep Research assistant service', () => {
  it('parses JSON array sub-questions and deduplicates primary query', () => {
    const primary = 'How do solid-state batteries compare to lithium-ion?';
    const raw = `\`\`\`json
[
  "How do solid-state batteries compare to lithium-ion?",
  "Solid-state battery energy density and cycle life benchmarks 2026",
  "Manufacturing cost barriers for commercial solid-state EV cells",
  "Solid-state battery energy density and cycle life benchmarks 2026",
  "Safety and thermal runaway testing of sulfide vs oxide solid electrolytes"
]
\`\`\``;

    const parsed = parsePlannedSubQuestions(raw, primary);
    expect(parsed).toEqual([
      'Solid-state battery energy density and cycle life benchmarks 2026',
      'Manufacturing cost barriers for commercial solid-state EV cells',
      'Safety and thermal runaway testing of sulfide vs oxide solid electrolytes',
    ]);
  });

  it('falls back to bullet-list extraction when planner returns plain text', () => {
    const raw = `1. Global grid storage deployment growth statistics
2. LFP vs sodium-ion cost per kWh comparison`;
    const parsed = parsePlannedSubQuestions(raw, 'Grid battery storage outlook');
    expect(parsed).toEqual([
      'Global grid storage deployment growth statistics',
      'LFP vs sodium-ion cost per kWh comparison',
    ]);
  });

  it('builds deterministic fallback sub-questions when planner output is empty', () => {
    const fallback = buildFallbackSubQuestions('Nuclear fusion commercialization timeline?', 2026);
    expect(fallback).toHaveLength(2);
    expect(fallback[0]).toContain('2026');
    expect(fallback[1]).toContain('analysis');
  });

  it('normalizes URLs and strips fragments, trailing slashes, and www prefix', () => {
    expect(normalizeSourceUrlKey('https://www.Example.org/report/2026/#section-2')).toBe(
      'https://example.org/report/2026'
    );
    expect(normalizeSourceUrlKey('https://example.org/report/2026')).toBe(
      'https://example.org/report/2026'
    );
  });

  it('filters out unsafe URLs when extracting grounding sources', () => {
    const sources = extractGroundingSources({
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: 'https://nature.com/articles/s41586', title: 'Nature Study' } },
              { web: { uri: 'javascript:alert(1)', title: 'Unsafe JS' } },
              { web: { uri: 'http://127.0.0.1/internal', title: 'Localhost SSRF' } },
            ],
          },
        },
      ],
    });
    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe('https://nature.com/articles/s41586');
  });

  it('counts unique verified external inline markdown citations', () => {
    const md = `
## Executive Summary
Adoption increased rapidly [IEA Report](https://www.iea.org/reports/energy-2026/) and
was confirmed by [IEA Follow-up](https://iea.org/reports/energy-2026#summary) alongside
[Nature Review](https://nature.com/articles/123) and [Unsafe](javascript:void(0)).
`;
    expect(countVerifiedInlineCitations(md)).toBe(2);
  });

  it('rejects empty and overly long queries before calling upstream providers', async () => {
    await expect(executeDeepResearchCapability({ query: '   ' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });

    await expect(executeDeepResearchCapability({ query: 'a'.repeat(2600) })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      httpStatus: 400,
    });
  });
});
