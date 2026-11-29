/**
 * YouTube search adapter for RTIE video requests.
 *
 * Uses the YouTube Data API v3 (search.list, order=date) when YOUTUBE_API_KEY is set.
 * Never fabricates results: every field comes from the API response, and any failure
 * is reported through the `status` field so callers can say so honestly.
 */

import type { RawSearchResult } from './types';

export interface YouTubeVideoResult {
  videoId: string;
  title: string;
  channelTitle: string;
  publishedAt: string;
  description: string;
  url: string;
  thumbnailUrl?: string;
}

export type YouTubeSearchStatus = 'ok' | 'empty' | 'unconfigured' | 'error';

export interface YouTubeSearchOutcome {
  status: YouTubeSearchStatus;
  query: string;
  results: YouTubeVideoResult[];
  retrievedAt: string;
  error?: string;
  httpStatus?: number;
}

export interface YouTubeSearchOptions {
  maxResults?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  apiKey?: string;
}

const YOUTUBE_SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const DEFAULT_TIMEOUT_MS = 8000;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

interface YouTubeApiSearchItem {
  id?: {
    kind?: string;
    videoId?: string;
  };
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    description?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
}

interface YouTubeApiSearchResponse {
  items?: YouTubeApiSearchItem[];
  error?: {
    code?: number;
    message?: string;
  };
}

export async function searchYouTubeLatest(
  rawQuery: string,
  options: YouTubeSearchOptions = {}
): Promise<YouTubeSearchOutcome> {
  const retrievedAt = new Date().toISOString();
  const query = String(rawQuery || '').trim();

  if (!query) {
    return { status: 'empty', query: '', results: [], retrievedAt };
  }

  const apiKey = (options.apiKey ?? process.env.YOUTUBE_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      status: 'unconfigured',
      query,
      results: [],
      retrievedAt,
      error: 'YOUTUBE_API_KEY is not configured.',
    };
  }

  const maxResults = Math.min(Math.max(Math.floor(options.maxResults ?? 5), 1), 10);
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    order: 'date',
    maxResults: String(maxResults),
    q: query,
    key: apiKey,
  });

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      return {
        status: 'error',
        query,
        results: [],
        retrievedAt,
        error: 'YouTube search aborted.',
      };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(`${YOUTUBE_SEARCH_ENDPOINT}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) {
      let message = `YouTube API returned HTTP ${response.status}`;
      try {
        const errPayload = (await response.json()) as YouTubeApiSearchResponse;
        if (errPayload?.error?.message) {
          message = errPayload.error.message;
        }
      } catch {
        // Ignore JSON parse errors on error bodies
      }
      return {
        status: 'error',
        query,
        results: [],
        retrievedAt,
        httpStatus: response.status,
        error: message,
      };
    }

    const data = (await response.json()) as YouTubeApiSearchResponse;
    const items = Array.isArray(data?.items) ? data.items : [];
    const results: YouTubeVideoResult[] = [];

    for (const item of items) {
      const videoId = item?.id?.videoId?.trim();
      const rawTitle = item?.snippet?.title?.trim();
      if (!videoId || !rawTitle) continue;

      const title = decodeHtmlEntities(rawTitle);
      const channelTitle = decodeHtmlEntities(item.snippet?.channelTitle?.trim() || 'Unknown channel');
      const publishedAt = item.snippet?.publishedAt?.trim() || '';
      const description = decodeHtmlEntities(item.snippet?.description?.trim() || '');
      const thumbnailUrl =
        item.snippet?.thumbnails?.high?.url ||
        item.snippet?.thumbnails?.medium?.url ||
        item.snippet?.thumbnails?.default?.url;

      results.push({
        videoId,
        title,
        channelTitle,
        publishedAt,
        description,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        thumbnailUrl,
      });
    }

    if (results.length === 0) {
      return { status: 'empty', query, results: [], retrievedAt };
    }

    return { status: 'ok', query, results, retrievedAt };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'YouTube search request failed.';
    return {
      status: 'error',
      query,
      results: [],
      retrievedAt,
      error: message,
    };
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function youtubeResultsToRaw(outcome: YouTubeSearchOutcome): RawSearchResult[] {
  if (outcome.status !== 'ok' || outcome.results.length === 0) {
    return [];
  }

  return outcome.results.map((video) => {
    const parts = [`Channel: ${video.channelTitle}`];
    if (video.publishedAt) parts.push(`Published: ${video.publishedAt}`);
    if (video.description) parts.push(video.description);

    return {
      title: video.title,
      url: video.url,
      snippet: parts.join(' — '),
      provider: 'youtube-data-api',
      publishedAt: video.publishedAt || undefined,
      retrievedAt: outcome.retrievedAt,
      metadata: {
        videoId: video.videoId,
        channelTitle: video.channelTitle,
        thumbnailUrl: video.thumbnailUrl,
      },
    };
  });
}
