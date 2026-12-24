import {
  resolveVerifiedEntityProfile,
  scoreImageRelevanceToEntity,
  resolveVerifiedImageSource,
  isValidPhotoUrl,
  canonicalImageKey,
  MIN_IMAGE_RELEVANCE_SCORE,
  VerifiedEntityProfile,
  VisualSubjectCategory,
} from '../src/lib/visualAnswerEngine';

export interface ServerVisualImage {
  id: string;
  url: string;
  thumbnailUrl: string;
  title: string;
  caption?: string;
  sourceUrl: string;
  sourceName: string;
  sourceVerified: boolean;
  relevanceScore: number;
  subject: string;
  franchise?: string;
  width?: number;
  height?: number;
}

const serverVisualCache = new Map<string, { timestamp: number; images: ServerVisualImage[] }>();
const SERVER_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_SERVER_CACHE_SIZE = 120;

function buildWikimediaFileSource(
  fullImageUrl: string,
  rawFileTitle?: string,
  fallbackArticleUrl?: string
): { sourceUrl: string; sourceName: string } {
  const isCommonsAsset = /upload\.wikimedia\.org\/wikipedia\/commons\//i.test(fullImageUrl);
  if (isCommonsAsset) {
    const cleanFile = rawFileTitle?.replace(/^File:/i, '').trim() || canonicalImageKey(fullImageUrl);
    if (cleanFile) {
      return {
        sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(
          cleanFile.replace(/\s+/g, '_')
        )}`,
        sourceName: 'Wikimedia Commons',
      };
    }
  }
  if (fallbackArticleUrl) {
    return {
      sourceUrl: fallbackArticleUrl,
      sourceName: 'Wikipedia',
    };
  }
  return { sourceUrl: '', sourceName: '' };
}

async function queryWikipediaAndCommonsForVerifiedEntity(
  query: string,
  entityProfile: VerifiedEntityProfile,
  subjectLabel: string
): Promise<ServerVisualImage[]> {
  if (entityProfile.needsClarification || !entityProfile.canonicalName) {
    return [];
  }

  const images: ServerVisualImage[] = [];
  const seen = new Set<string>();
  let activeProfile = entityProfile;

  const addVerified = (
    img: Omit<ServerVisualImage, 'sourceVerified' | 'relevanceScore'>
  ) => {
    if (!isValidPhotoUrl(img.url) || !isValidPhotoUrl(img.thumbnailUrl)) return;
    if (img.width && img.height && (img.width < 120 || img.height < 120)) return;
    const score = scoreImageRelevanceToEntity(img, activeProfile);
    if (score < MIN_IMAGE_RELEVANCE_SCORE) return;
    const key = canonicalImageKey(img.url);
    if (seen.has(key)) return;
    seen.add(key);

    const verifiedSource = resolveVerifiedImageSource(img.sourceUrl, img.sourceName);
    images.push({
      ...img,
      sourceUrl: verifiedSource.sourceUrl,
      sourceName: verifiedSource.sourceName,
      sourceVerified: verifiedSource.sourceVerified,
      relevanceScore: score,
    });
  };

  try {
    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=5&prop=pageimages|info|description&inprop=url&pithumbsize=720`;
    const res = await fetch(wikiUrl, {
      headers: { 'User-Agent': 'DekuAI/2.0 (VisualAnswerEngine)' },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data: any = await res.json();
      const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
      pages.sort((a: any, b: any) => (a?.index ?? 99) - (b?.index ?? 99));

      const verifiedPages: any[] = [];
      const normalizePageKey = (value: string) =>
        String(value || '')
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const allowedPageTitles = new Set<string>(
        [
          entityProfile.canonicalName,
          entityProfile.displayName,
          entityProfile.portrayedBy || '',
          query,
          ...(entityProfile.searchQueries || []),
          ...(entityProfile.requiredTokens || []),
        ]
          .map(normalizePageKey)
          .filter(Boolean)
      );

      if (entityProfile.isRelationalLookup && pages.length > 0) {
        const strippedBase = normalizePageKey(
          entityProfile.canonicalName.replace(/\b(wife|husband|spouse|mother|father|son|daughter)\b/gi, '')
        );
        const firstPage: any = pages.find((p: any) => {
          const title = String(p?.title || '').trim();
          const normTitle = normalizePageKey(title);
          return (
            title &&
            !/\b(disambiguation|list of|family|filmography)\b/i.test(title) &&
            normTitle !== strippedBase
          );
        });
        if (firstPage?.title) {
          const cleanTitle = String(firstPage.title).replace(/\s*\([^)]*\)\s*$/g, '').trim();
          const promoted = resolveVerifiedEntityProfile(cleanTitle, 'person');
          if (!promoted.needsClarification && promoted.canonicalName) {
            activeProfile = promoted;
            allowedPageTitles.add(normalizePageKey(promoted.canonicalName));
          }
        }
      }

      for (const page of pages as any[]) {
        const thumbUrl = page?.thumbnail?.source;
        const pageTitle = String(page?.title || '');
        const pageDesc = String(page?.description || '');
        const pageUrl = String(
          page?.fullurl ||
            `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/\s+/g, '_'))}`
        );

        const strippedPageTitle = normalizePageKey(
          pageTitle.replace(/\s*\([^)]*\)\s*$/g, '')
        );
        if (
          activeProfile.category === 'person' &&
          strippedPageTitle &&
          !allowedPageTitles.has(strippedPageTitle)
        ) {
          continue;
        }

        const probeImg = {
          id: `srv_wiki_${page.pageid || pageTitle}`,
          url: thumbUrl || 'https://upload.wikimedia.org/valid.jpg',
          thumbnailUrl: thumbUrl || 'https://upload.wikimedia.org/valid.jpg',
          title: pageTitle,
          caption: pageDesc ? `${pageTitle} — ${pageDesc}` : pageTitle,
          sourceUrl: pageUrl,
          sourceName: 'Wikipedia',
          subject: activeProfile.displayName || subjectLabel,
          franchise: activeProfile.franchise,
          width: page?.thumbnail?.width,
          height: page?.thumbnail?.height,
        };

        const probeScore = scoreImageRelevanceToEntity(probeImg, activeProfile);
        if (probeScore < MIN_IMAGE_RELEVANCE_SCORE) {
          continue;
        }

        verifiedPages.push(page);
        if (thumbUrl && isValidPhotoUrl(thumbUrl)) {
          const verifiedSource = resolveVerifiedImageSource(probeImg.sourceUrl, probeImg.sourceName);
          const key = canonicalImageKey(thumbUrl);
          if (!seen.has(key)) {
            seen.add(key);
            images.push({
              ...probeImg,
              url: thumbUrl,
              thumbnailUrl: thumbUrl,
              sourceUrl: verifiedSource.sourceUrl,
              sourceName: verifiedSource.sourceName,
              sourceVerified: verifiedSource.sourceVerified,
              relevanceScore: probeScore,
            });
          }
        }
      }

      // Inspect media-list of top verified entity Wikipedia page without inheriting unrelated page titles
      const topVerifiedPage = verifiedPages[0];
      if (topVerifiedPage?.title && images.length < 3) {
        const encodedTitle = encodeURIComponent(String(topVerifiedPage.title).replace(/\s+/g, '_'));
        const articleUrl = String(
          topVerifiedPage.fullurl || `https://en.wikipedia.org/wiki/${encodedTitle}`
        );
        const mediaRes = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/media-list/${encodedTitle}`,
          {
            headers: { 'User-Agent': 'DekuAI/2.0 (VisualAnswerEngine)' },
            signal: AbortSignal.timeout(4000),
          }
        );
        if (mediaRes.ok) {
          const mediaData: any = await mediaRes.json();
          const items = Array.isArray(mediaData?.items) ? mediaData.items : [];
          for (const item of items) {
            if (item?.type !== 'image') continue;
            const srcset = Array.isArray(item?.srcset) ? item.srcset : [];
            const bestSrc = srcset[srcset.length - 1]?.src || srcset[0]?.src;
            if (!bestSrc) continue;
            const fullUrl = bestSrc.startsWith('//') ? `https:${bestSrc}` : bestSrc;
            if (!isValidPhotoUrl(fullUrl)) continue;
            const rawFileTitle = String(item?.title || '');
            const itemTitle = rawFileTitle
              .replace(/^File:/i, '')
              .replace(/\.[a-z0-9]+$/i, '')
              .replace(/[_-]+/g, ' ')
              .trim();
            const captionText = String(item?.caption?.text || '').trim();
            const sourceMeta = buildWikimediaFileSource(fullUrl, rawFileTitle, articleUrl);

            const mediaCandidate = {
              id: `srv_wiki_media_${canonicalImageKey(fullUrl)}`,
              url: fullUrl,
              thumbnailUrl: fullUrl,
              title: itemTitle,
              caption: (captionText || itemTitle).slice(0, 140),
              sourceUrl: sourceMeta.sourceUrl,
              sourceName: sourceMeta.sourceName,
              subject: activeProfile.displayName || subjectLabel,
              franchise: activeProfile.franchise,
            };

            const minMediaScore =
              activeProfile.category === 'person' || activeProfile.category === 'character'
                ? 78
                : MIN_IMAGE_RELEVANCE_SCORE;
            if (scoreImageRelevanceToEntity(mediaCandidate, activeProfile) < minMediaScore) {
              continue;
            }

            addVerified(mediaCandidate);
            if (images.length >= 3) break;
          }
        }
      }
    }
  } catch (err) {
    if ((err as any)?.name !== 'AbortError') {
      console.warn('[VisualSearch] Wikipedia lookup failed:', err instanceof Error ? err.message : err);
    }
  }

  if (images.length < 3) {
    try {
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(
        `filetype:bitmap "${query}"`
      )}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|dimensions|extmetadata&iiurlwidth=720`;
      const commonsRes = await fetch(commonsUrl, {
        headers: { 'User-Agent': 'DekuAI/2.0 (VisualAnswerEngine)' },
        signal: AbortSignal.timeout(4500),
      });
      if (commonsRes.ok) {
        const commonsData: any = await commonsRes.json();
        const pages = commonsData?.query?.pages ? Object.values(commonsData.query.pages) : [];
        pages.sort((a: any, b: any) => (a?.index ?? 99) - (b?.index ?? 99));

        for (const page of pages as any[]) {
          const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
          const thumbUrl = info?.thumburl || info?.url;
          const descUrl = String(info?.descriptionurl || '');
          if (!thumbUrl || !isValidPhotoUrl(thumbUrl)) continue;
          const cleanTitle = String(page?.title || '')
            .replace(/^File:/i, '')
            .replace(/\.[a-z0-9]+$/i, '')
            .replace(/[_-]+/g, ' ')
            .trim();
          const rawDesc = String(
            info?.extmetadata?.ImageDescription?.value ||
              info?.extmetadata?.ObjectName?.value ||
              ''
          )
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

          addVerified({
            id: `srv_commons_${page.pageid || cleanTitle}`,
            url: info?.url && isValidPhotoUrl(info.url) ? info.url : thumbUrl,
            thumbnailUrl: thumbUrl,
            title: cleanTitle,
            caption: (rawDesc || cleanTitle).slice(0, 140),
            sourceUrl: descUrl,
            sourceName: descUrl ? 'Wikimedia Commons' : '',
            subject: activeProfile.displayName || subjectLabel,
            franchise: activeProfile.franchise,
            width: info?.thumbwidth || info?.width,
            height: info?.thumbheight || info?.height,
          });
          if (images.length >= 3) break;
        }
      }
    } catch (err) {
      if ((err as any)?.name !== 'AbortError') {
        console.warn('[VisualSearch] Wikimedia Commons lookup failed:', err instanceof Error ? err.message : err);
      }
    }
  }

  return images.sort((a, b) => b.relevanceScore - a.relevanceScore);
}

export interface SearchVerifiedEntityImagesParams {
  primarySubject?: string;
  franchise?: string;
  category?: VisualSubjectCategory;
  subjects?: string[];
  queries?: string[];
  requiredTokens?: string[];
  disallowedTokens?: string[];
  isComparison?: boolean;
  limit?: number;
}

export async function searchVerifiedEntityImages(
  paramsOrQueries: SearchVerifiedEntityImagesParams | string[],
  legacyLimit?: number,
  legacyIsComparison?: boolean
): Promise<ServerVisualImage[]> {
  const params: SearchVerifiedEntityImagesParams = Array.isArray(paramsOrQueries)
    ? {
        queries: paramsOrQueries,
        primarySubject: paramsOrQueries[0] || '',
        subjects: paramsOrQueries,
        limit: legacyLimit,
        isComparison: legacyIsComparison,
      }
    : paramsOrQueries || {};

  const limit = Math.min(4, Math.max(1, params.limit || 3));
  const primarySubject = String(params.primarySubject || params.queries?.[0] || '').trim();
  const subjects =
    Array.isArray(params.subjects) && params.subjects.length > 0
      ? params.subjects
      : primarySubject
        ? [primarySubject]
        : [];

  const entityProfile = resolveVerifiedEntityProfile(
    primarySubject || subjects[0] || '',
    params.category || 'person',
    undefined,
    params.franchise
  );

  // Immediately reject ambiguous, placeholder, or unverified entities on the server
  if (
    !params.isComparison &&
    (entityProfile.needsClarification || !entityProfile.canonicalName)
  ) {
    return [];
  }

  const queries =
    Array.isArray(params.queries) && params.queries.length > 0
      ? params.queries
      : entityProfile.searchQueries.length > 0
        ? entityProfile.searchQueries
        : subjects;

  if (queries.length === 0) return [];

  const cacheKey = `${entityProfile.canonicalName.toLowerCase()}::${(entityProfile.franchise || '').toLowerCase()}::${(params.category || 'person').toLowerCase()}::${subjects.map((s) => s.toLowerCase()).join('|')}::${queries.join('|').toLowerCase()}::${Boolean(params.isComparison)}::${limit}`;
  const cachedEntry = serverVisualCache.get(cacheKey);
  if (cachedEntry && Date.now() - cachedEntry.timestamp < SERVER_CACHE_TTL_MS) {
    return cachedEntry.images.slice(0, limit);
  }

  const collected: ServerVisualImage[] = [];
  const seen = new Set<string>();
  const pushVerifiedUnique = (img: ServerVisualImage, targetProfile?: VerifiedEntityProfile) => {
    const profileToVerify = targetProfile || entityProfile;
    const score = scoreImageRelevanceToEntity(img, profileToVerify);
    if (score < MIN_IMAGE_RELEVANCE_SCORE) return;
    const key = canonicalImageKey(img.url);
    if (seen.has(key)) return;
    seen.add(key);
    const verifiedSource = resolveVerifiedImageSource(img.sourceUrl, img.sourceName);
    collected.push({
      ...img,
      sourceUrl: verifiedSource.sourceUrl,
      sourceName: verifiedSource.sourceName,
      sourceVerified: verifiedSource.sourceVerified,
      relevanceScore: score,
    });
  };

  if (params.isComparison && subjects.length >= 2) {
    const profiles = subjects.map((sub) => resolveVerifiedEntityProfile(sub));
    if (profiles.some((p) => p.needsClarification || !p.canonicalName)) {
      return [];
    }
    const lists = await Promise.all(
      subjects.map((sub, idx) =>
        queryWikipediaAndCommonsForVerifiedEntity(
          sub,
          profiles[idx],
          profiles[idx].displayName || profiles[idx].canonicalName
        )
      )
    );
    for (let i = 0; i < 2; i++) {
      for (let sIdx = 0; sIdx < lists.length; sIdx++) {
        const list = lists[sIdx];
        if (list[i]) pushVerifiedUnique(list[i], profiles[sIdx]);
        if (collected.length >= limit) break;
      }
      if (collected.length >= limit) break;
    }
  } else {
    for (const q of queries.slice(0, 3)) {
      const list = await queryWikipediaAndCommonsForVerifiedEntity(
        q,
        entityProfile,
        entityProfile.displayName || entityProfile.canonicalName || primarySubject || q
      );
      for (const img of list) {
        pushVerifiedUnique(img, entityProfile);
        if (collected.length >= limit) break;
      }
      if (collected.length >= limit) break;
    }
  }

  const finalImages = collected
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, limit);

  if (serverVisualCache.size >= MAX_SERVER_CACHE_SIZE) {
    const oldestKey = serverVisualCache.keys().next().value;
    if (oldestKey) serverVisualCache.delete(oldestKey);
  }
  serverVisualCache.set(cacheKey, { timestamp: Date.now(), images: finalImages });

  return finalImages;
}
