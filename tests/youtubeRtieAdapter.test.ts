import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectVideoRequest,
  expandVideoSearchQuery,
  routeQueryIntent,
} from '../server/rtie/intelligenceRouter';
import {
  searchYouTubeLatest,
  youtubeResultsToRaw,
} from '../server/rtie/youtubeAdapter';
import { generateResilientResponse } from '../server/geminiService';

describe('RTIE YouTube Video Search Adapter & Honest Fallback', () => {
  const originalApiKey = process.env.YOUTUBE_API_KEY;
  const originalFetch = global.fetch;

  beforeEach(() => {
    delete process.env.YOUTUBE_API_KEY;
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.YOUTUBE_API_KEY;
    } else {
      process.env.YOUTUBE_API_KEY = originalApiKey;
    }
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('expands natural-language video queries and detects video intent', () => {
    expect(expandVideoSearchQuery('Latest MrBeast video')).toBe('Latest MrBeast video youtube');
    expect(expandVideoSearchQuery('Techno gamer current video')).toBe('Techno gamer current video youtube');
    expect(detectVideoRequest('What is the latest MKBHD upload?')).toEqual({
      topic: 'latest MKBHD upload video youtube',
    });
    expect(detectVideoRequest('What is the capital of France?')).toBeUndefined();
  });

  it('routes current video requests to current_information with videoRequest entity', () => {
    const decision = routeQueryIntent('Latest MrBeast video');
    expect(decision.category).toBe('current_information');
    expect(decision.requiresLiveResearch).toBe(true);
    expect(decision.extractedEntities.videoRequest).toEqual({
      topic: 'Latest MrBeast video youtube',
    });
    expect(decision.searchQueries[0]).toBe('Latest MrBeast video youtube');
  });

  it('reports unconfigured status honestly when YOUTUBE_API_KEY is missing', async () => {
    const outcome = await searchYouTubeLatest('MrBeast latest video youtube');
    expect(outcome.status).toBe('unconfigured');
    expect(outcome.results).toEqual([]);
    expect(youtubeResultsToRaw(outcome)).toEqual([]);
  });

  it('parses YouTube Data API v3 search responses and converts them to RawSearchResult items', async () => {
    process.env.YOUTUBE_API_KEY = 'test-youtube-key';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        items: [
          {
            id: { videoId: 'abc123XYZ' },
            snippet: {
              title: 'Surviving 7 Days &amp; Winning $100,000',
              channelTitle: 'MrBeast',
              publishedAt: '2026-11-20T16:00:00Z',
              description: 'Official upload &quot;challenge&quot;',
              thumbnails: {
                high: { url: 'https://i.ytimg.com/vi/abc123XYZ/hqdefault.jpg' },
              },
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const outcome = await searchYouTubeLatest('MrBeast latest video youtube', { maxResults: 3 });
    expect(outcome.status).toBe('ok');
    expect(outcome.results).toHaveLength(1);
    expect(outcome.results[0]).toMatchObject({
      videoId: 'abc123XYZ',
      title: 'Surviving 7 Days & Winning $100,000',
      channelTitle: 'MrBeast',
      publishedAt: '2026-11-20T16:00:00Z',
      description: 'Official upload "challenge"',
      url: 'https://www.youtube.com/watch?v=abc123XYZ',
    });

    const raw = youtubeResultsToRaw(outcome);
    expect(raw).toHaveLength(1);
    expect(raw[0].provider).toBe('youtube-data-api');
    expect(raw[0].url).toBe('https://www.youtube.com/watch?v=abc123XYZ');
    expect(raw[0].publishedAt).toBe('2026-11-20T16:00:00Z');
  });

  it('returns an honest fallback instead of a canned template in generateResilientResponse', () => {
    const reply = generateResilientResponse('Latest MrBeast video');
    expect(reply).toContain("I couldn't retrieve live results for **Latest MrBeast video**");
    expect(reply).toContain("won't guess at titles, dates, or links");
    expect(reply).not.toContain('Here is a direct answer regarding');
  });
});
