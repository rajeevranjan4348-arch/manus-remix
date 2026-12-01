import { describe, expect, it } from 'vitest';
import {
  normalizeQueryContractions,
  resolveCanonicalOfficeholderSearchQueries,
  resolveFollowUpContextSubject,
  routeQueryIntent,
} from '../../server/rtie/intelligenceRouter';
import {
  computeSourceTopicalRelevance,
  extractQueryKeywords,
  verifyAndRankSources,
} from '../../server/rtie/sourceVerificationService';
import {
  generateResilientResponse,
  hasDirectCuratedResilientAnswer,
  type ChatMessage,
} from '../../server/geminiService';
import { detectResponseComplexity } from '../../server/premiumResponseSystem';
import {
  resolveVerifiedEntityProfile,
  scoreImageRelevanceToEntity,
  type VisualAnswerImage,
} from '../lib/visualAnswerEngine';
import { selectCoherentMosaicImages } from '../components/agent/PremiumResponseVisuals';
import { evaluateAutoScrollState } from '../components/agent/ChatView';

describe('Deku AI — Complete AI Response Accuracy, Image Relevance & Scroll Fix', () => {
  describe('1. Query Intent Routing & Contraction Normalization', () => {
    it('normalizes contractions such as "Who\'s" and resolves canonical officeholder queries', () => {
      const normalized = normalizeQueryContractions("Who's prime minister of India");
      expect(normalized.toLowerCase()).toContain('who is prime minister of india');

      const canonicalQueries = resolveCanonicalOfficeholderSearchQueries("Who's prime minister of India");
      expect(canonicalQueries).not.toBeNull();
      expect(canonicalQueries?.[0]).toBe('Narendra Modi');

      const route = routeQueryIntent("Who's prime minister of India");
      expect(route.requiresLiveResearch).toBe(true);
      expect(route.searchQueries[0]).toBe('Narendra Modi');
    });

    it('detects simple factual complexity for short direct questions', () => {
      expect(detectResponseComplexity("Who's prime minister of India")).toBe('simple');
      expect(detectResponseComplexity('What is the capital of Japan?')).toBe('simple');
    });

    it('resolves follow-up pronoun context from prior conversation history', () => {
      const history: ChatMessage[] = [
        { role: 'user', content: "Who's prime minister of India" },
        {
          role: 'assistant',
          content:
            '**Narendra Modi** is the current Prime Minister of India, serving since May 26, 2014.',
        },
      ];

      const subject = resolveFollowUpContextSubject('Which political party does he belong to?', history);
      expect(subject).toBe('Narendra Modi');

      const route = routeQueryIntent('Which political party does he belong to?', {
        conversationHistory: history,
      });
      expect(route.searchQueries[0]).toContain('Narendra Modi');
    });
  });

  describe('2. Direct Answer Generation & Follow-Up Continuity', () => {
    it('answers "Who\'s prime minister of India" directly with Narendra Modi first and never dumps "List of prime ministers of India"', () => {
      expect(hasDirectCuratedResilientAnswer("Who's prime minister of India")).toBe(true);

      const answer = generateResilientResponse("Who's prime minister of India");
      expect(answer).toContain('**Narendra Modi** is the current Prime Minister of India');
      expect(answer).not.toContain('List of prime ministers of India');
    });

    it('maintains context across follow-up questions about the current subject', () => {
      const history: ChatMessage[] = [
        { role: 'user', content: "Who's prime minister of India" },
        {
          role: 'assistant',
          content:
            '**Narendra Modi** is the current Prime Minister of India, serving in office since May 26, 2014.',
        },
        { role: 'user', content: 'Which party does he belong to?' },
      ];

      const followUpAnswer = generateResilientResponse('Which party does he belong to?', history);
      expect(followUpAnswer).toContain('Narendra Modi');
      expect(followUpAnswer).toContain('Bharatiya Janata Party (BJP)');
    });

    it('answers simple factual, science, and math questions directly and accurately', () => {
      const capitalAnswer = generateResilientResponse("What's the capital of France?");
      expect(capitalAnswer).toContain('**Paris** is the capital');

      const mathAnswer = generateResilientResponse('What is 25 * 48?');
      expect(mathAnswer).toContain('1200');

      const scienceAnswer = generateResilientResponse('What is photosynthesis?');
      expect(scienceAnswer).toContain('**Photosynthesis**');
      expect(scienceAnswer).toContain('6CO₂ + 6H₂O');
    });
  });

  describe('3. Search Verification & List-Page Deprioritization', () => {
    it('filters out topically unrelated sources and ranks specific entity pages above generic "List of..." pages', () => {
      const nowIso = new Date().toISOString();
      const report = verifyAndRankSources(
        [
          {
            title: 'List of prime ministers of India',
            url: 'https://en.wikipedia.org/wiki/List_of_prime_ministers_of_India',
            snippet: 'The prime minister of India is the chief executive of the Government of India.',
            provider: 'wikipedia',
            retrievedAt: nowIso,
          },
          {
            title: 'Narendra Modi',
            url: 'https://en.wikipedia.org/wiki/Narendra_Modi',
            snippet:
              'Narendra Damodardas Modi is an Indian politician who has served as the Prime Minister of India since 2014.',
            provider: 'wikipedia',
            retrievedAt: nowIso,
          },
          {
            title: 'Unrelated cooking recipe for sourdough bread',
            url: 'https://example.com/sourdough-recipe',
            snippet: 'Bake flour and water at 450 degrees for 35 minutes.',
            provider: 'web',
            retrievedAt: nowIso,
          },
        ],
        20 * 60 * 1000,
        Date.now(),
        "Who's prime minister of India Narendra Modi"
      );

      expect(report.verifiedSources.length).toBe(2);
      expect(report.verifiedSources[0].title).toBe('Narendra Modi');
      expect(report.verifiedSources.some((s) => s.url.includes('sourdough-recipe'))).toBe(false);
    });

    it('computes zero topical relevance for completely unrelated sources', () => {
      const keywords = extractQueryKeywords('Narendra Modi Prime Minister of India');
      const relevance = computeSourceTopicalRelevance(
        'Best Sourdough Bread Recipe',
        'Mix flour, water, salt, and starter.',
        'https://example.com/bread',
        keywords
      );
      expect(relevance).toBe(0);
    });
  });

  describe('4. Image Search & Reference Accuracy (Strict Identity & Mosaic Filtering)', () => {
    it('resolves Narendra Modi entity profile for "Who\'s prime minister of India"', () => {
      const entity = resolveVerifiedEntityProfile(
        "Who's prime minister of India",
        'person',
        '**Narendra Modi** is the current Prime Minister of India.'
      );
      expect(entity).not.toBeNull();
      expect(entity?.canonicalName).toBe('Narendra Modi');
    });

    it('scores genuine Narendra Modi portraits highly while rejecting Jashodaben Narendra Modi, stadiums, sketches, and list pages with 0', () => {
      const entity = resolveVerifiedEntityProfile(
        "Who's prime minister of India",
        'person',
        '**Narendra Modi** is the current Prime Minister of India.'
      );

      const officialPortraitScore = scoreImageRelevanceToEntity(
        {
          title: 'Narendra Modi',
          url: 'https://upload.wikimedia.org/wikipedia/commons/c/c4/Official_Photograph_of_Prime_Minister_Narendra_Modi_Portrait.png',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c4/Official_Photograph_of_Prime_Minister_Narendra_Modi_Portrait.png',
          caption: 'Prime Minister of India since 2014',
          subject: 'Narendra Modi',
        },
        entity
      );
      expect(officialPortraitScore).toBeGreaterThanOrEqual(80);

      const jashodabenScore = scoreImageRelevanceToEntity(
        {
          title: 'Jashodaben Narendra Modi',
          url: 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Jashodaben_Narendra_Modi_portrait.jpg',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Jashodaben_Narendra_Modi_portrait.jpg',
          caption: 'Retired Indian teacher and estranged wife of Narendra Modi',
          subject: 'Narendra Modi',
        },
        entity
      );
      expect(jashodabenScore).toBe(0);

      const alienGivenNamePrefixScore = scoreImageRelevanceToEntity(
        {
          title: 'Rahul Narendra Modi',
          url: 'https://upload.wikimedia.org/wikipedia/commons/2/2b/Rahul_Narendra_Modi.jpg',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/2/2b/Rahul_Narendra_Modi.jpg',
          caption: 'Relative profile photo',
          subject: 'Narendra Modi',
        },
        entity
      );
      expect(alienGivenNamePrefixScore).toBe(0);

      const stadiumScore = scoreImageRelevanceToEntity(
        {
          title: 'Narendra Modi Stadium',
          url: 'https://upload.wikimedia.org/wikipedia/commons/3/3c/Narendra_Modi_Stadium_Ahmedabad.jpg',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/3/3c/Narendra_Modi_Stadium_Ahmedabad.jpg',
          caption: 'Cricket stadium in Ahmedabad, India',
          subject: 'Narendra Modi',
        },
        entity
      );
      expect(stadiumScore).toBe(0);

      const listPageScore = scoreImageRelevanceToEntity(
        {
          title: 'List of prime ministers of India',
          url: 'https://upload.wikimedia.org/wikipedia/commons/4/4d/PM_Narendra_Modi.jpg',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/4/4d/PM_Narendra_Modi.jpg',
          caption: 'List of prime ministers of India',
          subject: 'Narendra Modi',
        },
        entity
      );
      expect(listPageScore).toBe(0);
    });

    it('never combines an unrelated person image alongside the primary entity in single-entity mosaic mode', () => {
      const validModiImage: VisualAnswerImage = {
        id: 'modi-1',
        title: 'Narendra Modi',
        url: 'https://upload.wikimedia.org/wikipedia/commons/c/c4/Official_Photograph_of_Prime_Minister_Narendra_Modi_Portrait.png',
        thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/c/c4/Official_Photograph_of_Prime_Minister_Narendra_Modi_Portrait.png',
        sourceName: 'Wikipedia',
        sourceUrl: 'https://en.wikipedia.org/wiki/Narendra_Modi',
        caption: 'Official portrait of Narendra Modi, Prime Minister of India',
        subject: 'Narendra Modi',
        relevanceScore: 98,
        sourceVerified: true,
      };

      const mismatchedSpouseImage: VisualAnswerImage = {
        id: 'jashodaben-2',
        title: 'Jashodaben Narendra Modi',
        url: 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Jashodaben_Narendra_Modi.jpg',
        thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Jashodaben_Narendra_Modi.jpg',
        sourceName: 'Wikipedia',
        sourceUrl: 'https://en.wikipedia.org/wiki/Jashodaben_Narendra_Modi',
        caption: 'Portrait of Jashodaben Narendra Modi',
        subject: 'Narendra Modi',
        relevanceScore: 82,
        sourceVerified: true,
      };

      const selected = selectCoherentMosaicImages(
        [validModiImage, mismatchedSpouseImage],
        { isComparison: false, maxImages: 2 }
      );

      expect(selected).toHaveLength(1);
      expect(selected[0].title).toBe('Narendra Modi');
    });
  });

  describe('5. Floating Scroll-to-Bottom State Accuracy', () => {
    it('reports isAtBottom=true when within threshold and false when user scrolls away from latest message', () => {
      const atBottom = evaluateAutoScrollState({
        scrollTop: 960,
        scrollHeight: 1500,
        clientHeight: 500,
        previousScrollTop: 950,
        userScrolledUp: false,
        resumeThreshold: 64,
      });
      expect(atBottom.isAtBottom).toBe(true);
      expect(atBottom.shouldAutoScroll).toBe(true);

      const scrolledUp = evaluateAutoScrollState({
        scrollTop: 650,
        scrollHeight: 1500,
        clientHeight: 500,
        previousScrollTop: 950,
        userScrolledUp: false,
        resumeThreshold: 64,
      });
      expect(scrolledUp.isAtBottom).toBe(false);
      expect(scrolledUp.userScrolledUp).toBe(true);
      expect(scrolledUp.distanceFromBottom).toBe(350);
    });
  });
});
