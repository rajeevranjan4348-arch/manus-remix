import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  MIN_IMAGE_RELEVANCE_SCORE,
  detectVisualSubjectQuery,
  extractCharacterAndFranchise,
  isImageRelevantToEntity,
  isNonVisualOrReferentialSubject,
  resolveVerifiedEntityProfile,
  resolveVerifiedImageSource,
  scoreImageRelevanceToEntity,
} from '../src/lib/visualAnswerEngine';
import { searchVerifiedEntityImages } from '../server/visualSearchService';
import { buildPremiumResponseSystemInstruction } from '../server/premiumResponseSystem';
import {
  getVerifiedTileSource,
  selectCoherentMosaicImages,
  type EditorialMosaicItem,
} from '../src/components/agent/PremiumResponseVisuals';

describe('Deku AI — Visual Reference & Image Accuracy Regression Suite', () => {
  describe('1. Required Regression Prompts (Ambiguous, Referential, Personal, & Unknown Queries)', () => {
    it('suppresses visual references for "Who is my favorite character?" and "Who\'s my favorite character" (even when assistant replies "Your favorite character is **Leon**.")', () => {
      const bare = detectVisualSubjectQuery('Who is my favorite character?');
      expect(bare.shouldDisplayImages).toBe(false);
      expect(bare.subjects).toHaveLength(0);
      expect(bare.searchQueries).toHaveLength(0);

      const withAssistantMemoryReply = detectVisualSubjectQuery(
        "Who's my favorite character",
        'Your favorite character is **Leon**.'
      );
      expect(withAssistantMemoryReply.shouldDisplayImages).toBe(false);
      expect(withAssistantMemoryReply.subjects).toHaveLength(0);
      expect(withAssistantMemoryReply.searchQueries).toHaveLength(0);
    });

    it('flags "Show me Leon." as ambiguous and suppresses unverified images until franchise is clarified', () => {
      const result = detectVisualSubjectQuery('Show me Leon.');
      expect(result.shouldDisplayImages).toBe(false);
      expect(result.needsClarification).toBe(true);
      expect(result.verificationConfidence).toBe('ambiguous');
      expect(result.searchQueries).toHaveLength(0);
    });

    it('treats "anime" as a medium rather than a franchise in "Show me Leon\'s anime images." and requires clarification', () => {
      const extracted = extractCharacterAndFranchise("Leon's anime images");
      expect(extracted.baseName.toLowerCase()).toBe('leon');
      expect(extracted.franchise).toBeUndefined();
      expect(extracted.mediumHint).toBe('anime');

      const result = detectVisualSubjectQuery("Show me Leon's anime images.");
      expect(result.shouldDisplayImages).toBe(false);
      expect(result.needsClarification).toBe(true);
      expect(result.verificationConfidence).toBe('ambiguous');
      expect(result.searchQueries).toHaveLength(0);
    });

    it('suppresses visual references for deictic question "Who is this character?"', () => {
      const result = detectVisualSubjectQuery('Who is this character?');
      expect(result.shouldDisplayImages).toBe(false);
      expect(result.subjects).toHaveLength(0);
      expect(result.searchQueries).toHaveLength(0);
    });

    it('suppresses visual references for "Show me images of an unknown character."', () => {
      const result = detectVisualSubjectQuery('Show me images of an unknown character.');
      expect(result.shouldDisplayImages).toBe(false);
      expect(result.subjects).toHaveLength(0);
      expect(result.searchQueries).toHaveLength(0);
    });

    it('suppresses visual references whenever the assistant asks for franchise clarification or states identity is unknown', () => {
      const clarificationReply = detectVisualSubjectQuery(
        'Show me Leon S. Kennedy',
        'Could you clarify which character or franchise you mean before I show reference images?'
      );
      expect(clarificationReply.shouldDisplayImages).toBe(false);
      expect(clarificationReply.needsClarification).toBe(true);
    });

    it('identifies referential, possessive, and placeholder phrases as non-visual subjects', () => {
      expect(isNonVisualOrReferentialSubject('my favorite character')).toBe(true);
      expect(isNonVisualOrReferentialSubject('this character')).toBe(true);
      expect(isNonVisualOrReferentialSubject('an unknown character')).toBe(true);
      expect(isNonVisualOrReferentialSubject('Naruto Uzumaki')).toBe(false);
    });
  });

  describe('2. Entity & Franchise Verification + Strict Semantic Relevance Scoring', () => {
    it('verifies franchise-disambiguated character queries such as "Show me Leon from Pokemon" and "Show me Leon S. Kennedy from Resident Evil"', () => {
      const pokemonLeon = detectVisualSubjectQuery('Show me Leon from Pokemon');
      expect(pokemonLeon.shouldDisplayImages).toBe(true);
      expect(pokemonLeon.needsClarification).toBe(false);
      expect(pokemonLeon.franchise).toMatch(/pokemon/i);
      expect(pokemonLeon.category).toBe('character');

      const reLeon = detectVisualSubjectQuery('Show me Leon S. Kennedy from Resident Evil');
      expect(reLeon.shouldDisplayImages).toBe(true);
      expect(reLeon.needsClarification).toBe(false);
      expect(reLeon.franchise).toMatch(/resident evil/i);
    });

    it('rejects unrelated movie posters ("My Favorite Year"), unrelated cities ("León, Spain"), advertisements, and mismatched franchise characters', () => {
      const pokemonLeonProfile = resolveVerifiedEntityProfile('Leon from Pokemon', 'character');
      expect(pokemonLeonProfile.needsClarification).toBe(false);
      expect(pokemonLeonProfile.franchise).toMatch(/pokemon/i);

      // Valid Leon (Pokémon) character artwork -> accepted above MIN_IMAGE_RELEVANCE_SCORE
      const validScore = scoreImageRelevanceToEntity(
        {
          url: 'https://cdn.example.org/characters/leon_pokemon_champion.jpg',
          thumbnailUrl: 'https://cdn.example.org/characters/leon_pokemon_champion.jpg',
          title: 'Leon (Pokémon)',
          caption: 'Leon, Champion of the Galar region in Pokémon Journeys anime',
          subject: 'Leon',
          width: 800,
          height: 600,
        },
        pokemonLeonProfile
      );
      expect(validScore).toBeGreaterThanOrEqual(MIN_IMAGE_RELEVANCE_SCORE);
      expect(
        isImageRelevantToEntity(
          {
            url: 'https://cdn.example.org/characters/leon_pokemon_champion.jpg',
            thumbnailUrl: 'https://cdn.example.org/characters/leon_pokemon_champion.jpg',
            title: 'Leon (Pokémon)',
            caption: 'Leon, Champion of the Galar region in Pokémon Journeys anime',
            subject: 'Leon',
            width: 800,
            height: 600,
          },
          pokemonLeonProfile
        )
      ).toBe(true);

      // Unrelated 1982 film poster ("My Favorite Year") -> rejected
      expect(
        isImageRelevantToEntity(
          {
            url: 'https://upload.wikimedia.org/wikipedia/en/2/2c/My_Favorite_Year_1982_film_poster.jpg',
            thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/en/2/2c/My_Favorite_Year_1982_film_poster.jpg',
            title: 'My Favorite Year',
            caption: 'Theatrical release poster for the 1982 film My Favorite Year',
            subject: 'my favorite character',
            width: 400,
            height: 600,
          },
          pokemonLeonProfile
        )
      ).toBe(false);

      // Unrelated city (León, Spain) -> rejected
      expect(
        isImageRelevantToEntity(
          {
            url: 'https://upload.wikimedia.org/wikipedia/commons/5/51/Leon_Cathedral_Spain.jpg',
            thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/5/51/Leon_Cathedral_Spain.jpg',
            title: 'León, Spain',
            caption: 'Cathedral in León, Castile and León, Spain',
            subject: 'Leon',
            width: 1024,
            height: 768,
          },
          pokemonLeonProfile
        )
      ).toBe(false);

      // Advertisement / promotional banner -> rejected
      expect(
        isImageRelevantToEntity(
          {
            url: 'https://cdn.example.org/ads/pokemon_leon_promo_banner_ad.jpg',
            thumbnailUrl: 'https://cdn.example.org/ads/pokemon_leon_promo_banner_ad.jpg',
            title: 'Leon Pokemon Promo Advertisement',
            caption: 'Sponsored merchandise sale banner',
            subject: 'Leon',
            width: 1200,
            height: 200,
          },
          pokemonLeonProfile
        )
      ).toBe(false);

      // Different franchise character (Leon S. Kennedy from Resident Evil) when querying Leon from Pokemon -> rejected
      expect(
        isImageRelevantToEntity(
          {
            url: 'https://cdn.example.org/characters/leon_s_kennedy_resident_evil.jpg',
            thumbnailUrl: 'https://cdn.example.org/characters/leon_s_kennedy_resident_evil.jpg',
            title: 'Leon S. Kennedy',
            caption: 'Leon S. Kennedy in Resident Evil 4 Remake',
            subject: 'Leon S. Kennedy',
            width: 800,
            height: 600,
          },
          pokemonLeonProfile
        )
      ).toBe(false);
    });

    it('rejects all candidate images when the entity profile itself is ambiguous or unverified', () => {
      const ambiguousLeon = resolveVerifiedEntityProfile('Leon', 'character');
      expect(ambiguousLeon.needsClarification).toBe(true);
      expect(ambiguousLeon.verificationConfidence).toBe('ambiguous');

      expect(
        scoreImageRelevanceToEntity(
          {
            url: 'https://cdn.example.org/leon_portrait.jpg',
            thumbnailUrl: 'https://cdn.example.org/leon_portrait.jpg',
            title: 'Leon',
            caption: 'Portrait of Leon',
            subject: 'Leon',
            width: 640,
            height: 640,
          },
          ambiguousLeon
        )
      ).toBe(0);
    });

    it('returns an empty array immediately from server searchVerifiedEntityImages for ambiguous, personal, or unknown entities', async () => {
      await expect(searchVerifiedEntityImages({ subject: 'my favorite character' })).resolves.toEqual([]);
      await expect(searchVerifiedEntityImages({ subject: 'Leon', category: 'character' })).resolves.toEqual([]);
      await expect(searchVerifiedEntityImages({ subject: 'this character' })).resolves.toEqual([]);
      await expect(searchVerifiedEntityImages({ subject: 'unknown character' })).resolves.toEqual([]);
    });
  });

  describe('3. Verified Per-Image Source Attribution (Never Fabricate or Blanket-Label Wikipedia)', () => {
    it('verifies individual authoritative domains accurately', () => {
      const wiki = resolveVerifiedImageSource('https://en.wikipedia.org/wiki/Naruto_Uzumaki', 'Wikipedia');
      expect(wiki.sourceVerified).toBe(true);
      expect(wiki.sourceName).toBe('Wikipedia');

      const commons = resolveVerifiedImageSource(
        'https://commons.wikimedia.org/wiki/File:Dilip_Joshi_2022.jpg',
        'Wikipedia'
      );
      expect(commons.sourceVerified).toBe(true);
      expect(commons.sourceName).toBe('Wikimedia Commons');

      const tvmaze = resolveVerifiedImageSource('https://www.tvmaze.com/characters/12345/jethalal', 'TVMaze');
      expect(tvmaze.sourceVerified).toBe(true);
      expect(tvmaze.sourceName).toBe('TVMaze');

      const mal = resolveVerifiedImageSource('https://myanimelist.net/character/17/Naruto_Uzumaki', 'MyAnimeList');
      expect(mal.sourceVerified).toBe(true);
      expect(mal.sourceName).toBe('MyAnimeList');
    });

    it('rejects non-Wikipedia URLs falsely claiming Wikipedia and hides unverified sources', () => {
      const spoofedWiki = resolveVerifiedImageSource('https://random-blog.example/anime-sketch.png', 'Wikipedia');
      expect(spoofedWiki.sourceVerified).toBe(false);
      expect(spoofedWiki.sourceName).toBe('');

      const missingUrl = resolveVerifiedImageSource('', 'Wikipedia');
      expect(missingUrl.sourceVerified).toBe(false);
      expect(missingUrl.sourceName).toBe('');

      expect(
        getVerifiedTileSource({
          sourceUrl: '',
          sourceName: 'Wikipedia',
        })
      ).toBeNull();

      expect(
        getVerifiedTileSource({
          sourceUrl: 'https://en.wikipedia.org/wiki/Dilip_Joshi',
          sourceName: 'Wikipedia',
          sourceVerified: false,
        })
      ).toBeNull();

      const validTile = getVerifiedTileSource({
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Dilip_Joshi_2022.jpg',
        sourceName: 'Wikimedia Commons',
        sourceVerified: true,
      });
      expect(validTile).toEqual({
        sourceName: 'Wikimedia Commons',
        sourceUrl: 'https://commons.wikimedia.org/wiki/File:Dilip_Joshi_2022.jpg',
      });
    });
  });

  describe('4. UI Mosaic Coherence & Per-Tile Attribution Rendering Safeguards', () => {
    it('deduplicates thumbnails, prevents mismatched subjects side-by-side, and rejects extreme aspect-ratio clashes', () => {
      const mixedSingleEntity: EditorialMosaicItem[] = [
        {
          id: 'a',
          url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Naruto.jpg/640px-Naruto.jpg',
          title: 'Naruto Uzumaki',
          subject: 'Naruto Uzumaki',
          width: 800,
          height: 600,
        },
        {
          id: 'a-dup',
          url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Naruto.jpg/320px-Naruto.jpg',
          title: 'Naruto Uzumaki duplicate',
          subject: 'Naruto Uzumaki',
          width: 320,
          height: 240,
        },
        {
          id: 'wrong-subject',
          url: 'https://upload.wikimedia.org/wikipedia/en/2/2c/My_Favorite_Year.jpg',
          title: 'My Favorite Year',
          subject: 'My Favorite Year',
          width: 600,
          height: 800,
        },
      ];

      const coherentSingle = selectCoherentMosaicImages(mixedSingleEntity, { isComparison: false, maxImages: 2 });
      expect(coherentSingle).toHaveLength(1);
      expect(coherentSingle[0].id).toBe('a');

      // Extreme aspect ratio clash (panoramic banner next to tall vertical strip) -> keep only lead image
      const aspectClash: EditorialMosaicItem[] = [
        {
          id: 'wide',
          url: 'https://cdn.example.org/subject_wide.jpg',
          subject: 'Virat Kohli',
          width: 1600,
          height: 700,
        },
        {
          id: 'tall',
          url: 'https://cdn.example.org/subject_tall.jpg',
          subject: 'Virat Kohli',
          width: 400,
          height: 900,
        },
      ];
      const coherentAspect = selectCoherentMosaicImages(aspectClash, { isComparison: false, maxImages: 2 });
      expect(coherentAspect).toHaveLength(1);
      expect(coherentAspect[0].id).toBe('wide');

      // Comparison mode allows two distinct subjects with compatible aspect ratios
      const comparisonPair: EditorialMosaicItem[] = [
        {
          id: 'kohli',
          url: 'https://cdn.example.org/virat_kohli.jpg',
          subject: 'Virat Kohli',
          width: 800,
          height: 600,
        },
        {
          id: 'rohit',
          url: 'https://cdn.example.org/rohit_sharma.jpg',
          subject: 'Rohit Sharma',
          width: 780,
          height: 600,
        },
      ];
      const coherentComparison = selectCoherentMosaicImages(comparisonPair, { isComparison: true, maxImages: 2 });
      expect(coherentComparison).toHaveLength(2);
    });

    it('renders per-tile verified sources in PremiumResponseVisuals.tsx instead of stamping displayImages[0].sourceName across a gallery', () => {
      const visualsPath = path.resolve(__dirname, '../src/components/agent/PremiumResponseVisuals.tsx');
      const code = fs.readFileSync(visualsPath, 'utf-8');

      expect(code).toContain('data-testid="editorial-tile-source"');
      expect(code).toContain('data-testid="editorial-single-source"');
      expect(code).toContain('getVerifiedTileSource');
      expect(code).toContain('selectCoherentMosaicImages');
      // Must NOT stamp displayImages[0].sourceName onto a shared multi-image caption bar
      expect(code).not.toContain('displayImages[0].sourceName');
    });

    it('includes entity verification and franchise clarification directives in server/premiumResponseSystem.ts', () => {
      const instruction = buildPremiumResponseSystemInstruction({
        userPrompt: 'Show me Leon.',
      });
      expect(instruction).toContain('ENTITY VERIFICATION');
      expect(instruction).toMatch(/ask which franchise, series, or work they mean/i);
      expect(instruction).toMatch(/automatically claim Wikipedia as a source unless directly verified/i);
    });
  });
});
