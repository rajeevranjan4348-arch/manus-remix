import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  composeStudioPrompt,
  CREATIVE_TEMPLATES,
  INSPIRATION_EXAMPLES,
  STUDIO_ASPECT_RATIOS,
} from '../src/lib/imageStudioCatalog';
import {
  clearUserGeneratedImages,
  deleteUserGeneratedImage,
  listUserGeneratedImages,
  saveUserGeneratedImage,
  type StudioGeneratedImage,
} from '../src/lib/imageStudioStore';
import {
  generateImageWithGemini,
  getImageGenerationBackendStatus,
  ImageGenerationBackendError,
} from '../server/imageGenerationService';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Image Studio Creative Catalog (src/lib/imageStudioCatalog.ts)', () => {
  it('provides all 15 creative template categories with bundled artwork and valid prompts', () => {
    expect(CREATIVE_TEMPLATES).toHaveLength(15);

    const requiredCategories = [
      'Traditional Indian Outfit',
      'Anime Portrait',
      'Underwater Photography',
      'Summer Aesthetic',
      'Sticker Collection',
      'Good Morning',
      'Cinematic Photography',
      'Digital Art',
      'Fantasy World',
      '3D Characters',
      'Festival Posters',
      'Nature Photography',
      'Product Photography',
      'Social Media Posters',
      'Custom Illustrations',
    ];

    const titles = CREATIVE_TEMPLATES.map((t) => t.title);
    for (const category of requiredCategories) {
      expect(titles).toContain(category);
    }

    const ids = new Set<string>();
    for (const tpl of CREATIVE_TEMPLATES) {
      expect(ids.has(tpl.id)).toBe(false);
      ids.add(tpl.id);
      expect(typeof tpl.image).toBe('string');
      expect(tpl.image.length).toBeGreaterThan(0);
      expect(tpl.stylePrompt.length).toBeGreaterThan(30);
      expect(tpl.starterPrompt.length).toBeGreaterThan(20);
      expect(STUDIO_ASPECT_RATIOS.some((r) => r.value === tpl.defaultAspectRatio)).toBe(true);
    }
  });

  it('provides 8 creative inspiration examples matching the Studio reference screen', () => {
    expect(INSPIRATION_EXAMPLES).toHaveLength(8);
    const titles = INSPIRATION_EXAMPLES.map((ex) => ex.title);
    expect(titles).toContain('Stickers');
    expect(titles).toContain('Independence Day');
    expect(titles).toContain('Photosynthesis as a diagram');
    expect(titles).toContain('Map of ancient Rome');
    expect(titles).toContain('Civil War timeline');
    expect(titles).toContain('Plant cell diagram');

    for (const ex of INSPIRATION_EXAMPLES) {
      expect(ex.prompt.length).toBeGreaterThan(40);
      expect(typeof ex.image).toBe('string');
      expect(ex.image.length).toBeGreaterThan(0);
    }
  });

  it('composes studio prompts cleanly with template style and reference-image awareness', () => {
    const animeTemplate = CREATIVE_TEMPLATES.find((t) => t.id === 'anime-portrait')!;
    const fromEmpty = composeStudioPrompt('', animeTemplate, false);
    expect(fromEmpty).toContain(animeTemplate.starterPrompt);
    expect(fromEmpty).toContain(animeTemplate.stylePrompt);

    const withRef = composeStudioPrompt('Add neon cyber glasses', animeTemplate, true);
    expect(withRef).toContain('Add neon cyber glasses');
    expect(withRef).toContain('reference image');
    expect(withRef).toContain('Anime Portrait');

    const plain = composeStudioPrompt('A snowy alpine cabin at twilight', null, false);
    expect(plain).toBe('A snowy alpine cabin at twilight');
  });
});

describe('Image Studio Separate User-Scoped Persistence (src/lib/imageStudioStore.ts)', () => {
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    storageMap.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
      setItem: (key: string, val: string) => {
        storageMap.set(key, String(val));
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => storageMap.clear(),
    });
  });

  afterEach(async () => {
    await clearUserGeneratedImages('user-alpha');
    await clearUserGeneratedImages('user-beta');
    vi.unstubAllGlobals();
  });

  it('isolates generated images per user account and supports save, list, and owner-checked delete', async () => {
    const imgA: StudioGeneratedImage = {
      id: 'img-a-1',
      ownerId: 'user-alpha',
      prompt: 'Anime portrait of a guitarist',
      displayPrompt: 'Anime portrait of a guitarist',
      templateId: 'anime-portrait',
      templateTitle: 'Anime Portrait',
      aspectRatio: '3:4',
      imageSize: '1K',
      model: 'gemini-3.1-flash-lite-image',
      provider: 'Google Gemini',
      mimeType: 'image/png',
      imageDataUrl: 'data:image/png;base64,AAAA',
      isEdited: false,
      referenceCount: 0,
      createdAt: '2026-11-30T10:00:00.000Z',
    };

    const imgB: StudioGeneratedImage = {
      ...imgA,
      id: 'img-b-1',
      ownerId: 'user-beta',
      displayPrompt: 'Map of ancient Rome',
      createdAt: '2026-11-30T11:00:00.000Z',
    };

    await saveUserGeneratedImage(imgA);
    await saveUserGeneratedImage(imgB);

    const alphaList = await listUserGeneratedImages('user-alpha');
    const betaList = await listUserGeneratedImages('user-beta');

    expect(alphaList.map((i) => i.id)).toEqual(['img-a-1']);
    expect(betaList.map((i) => i.id)).toEqual(['img-b-1']);

    // Cross-user delete must not affect user-alpha
    const crossDelete = await deleteUserGeneratedImage('user-beta', 'img-a-1');
    expect(crossDelete).toBe(false);
    expect((await listUserGeneratedImages('user-alpha')).map((i) => i.id)).toEqual(['img-a-1']);

    // Owner delete succeeds
    const ownerDelete = await deleteUserGeneratedImage('user-alpha', 'img-a-1');
    expect(ownerDelete).toBe(true);
    expect(await listUserGeneratedImages('user-alpha')).toEqual([]);
  });
});

describe('Image Studio Real Backend Strictness (server/imageGenerationService.ts)', () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  it('refuses fake procedural SVG fallback when strictRealGeneration is true and GEMINI_API_KEY is missing', async () => {
    delete process.env.GEMINI_API_KEY;

    const status = getImageGenerationBackendStatus();
    expect(status.available).toBe(false);
    expect(status.configured).toBe(false);

    await expect(
      generateImageWithGemini({
        prompt: 'Cinematic rainy neon street in Tokyo',
        aspectRatio: '16:9',
        strictRealGeneration: true,
      })
    ).rejects.toThrowError(ImageGenerationBackendError);

    try {
      await generateImageWithGemini({
        prompt: 'Cinematic rainy neon street in Tokyo',
        aspectRatio: '16:9',
        strictRealGeneration: true,
      });
    } catch (err: any) {
      expect(err).toBeInstanceOf(ImageGenerationBackendError);
      expect(err.code).toBe('IMAGE_BACKEND_UNAVAILABLE');
      expect(err.httpStatus).toBe(503);
      expect(err.retryable).toBe(true);
    }
  });

  it('reports configured backend availability truthfully when GEMINI_API_KEY is present', () => {
    process.env.GEMINI_API_KEY = 'test-key-present';
    const status = getImageGenerationBackendStatus();
    expect(status.available).toBe(true);
    expect(status.configured).toBe(true);
    expect(status.provider).toBe('Google Gemini');
  });
});

describe('Dedicated Image Studio Architecture & Routing Integrity', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');
  const pageSrc = readRepoFile('src/components/image-studio/ImageStudioPage.tsx');
  const composerSrc = readRepoFile('src/components/image-studio/ImageStudioComposer.tsx');
  const netlifyFnSrc = readRepoFile('netlify/functions/image-generation.ts');
  const viteCfgSrc = readRepoFile('vite.config.ts');

  it('routes /images independently in App.tsx and hides chat Topbar on Image Studio routes', () => {
    expect(appSrc).toContain('loadImageStudioPage');
    expect(appSrc).toContain("const isImageStudioRoute = location.pathname.startsWith('/images')");
    expect(appSrc).toContain('{!isWebsiteActive && !isImageStudioRoute && (');
    expect(appSrc).toContain('path="/images"');
    expect(appSrc).toContain('<ImageStudioPage />');
  });

  it('navigates directly to /images from Sidebar Images button without mixing chat UI', () => {
    expect(sidebarSrc).toContain('preloadImageStudioPage');
    expect(sidebarSrc).toContain("navigate('/images')");
    expect(sidebarSrc).toContain("location.pathname.startsWith('/images')");
  });

  it('implements pure-black two-screen studio, strict real generation, and floating composer with voice & reference uploads', () => {
    expect(pageSrc).toContain('data-testid="image-studio-page"');
    expect(pageSrc).toContain('data-testid="image-studio-template-gallery"');
    expect(pageSrc).toContain('data-testid="image-studio-creation-screen"');
    expect(pageSrc).toContain('data-testid="image-studio-inspiration-grid"');
    expect(pageSrc).toContain('strictRealGeneration: true');
    expect(pageSrc).toContain('attachTapScrollDisambiguation');
    expect(pageSrc).toContain('Create an image');
    expect(pageSrc).toContain('Download');
    expect(pageSrc).toContain('Regenerate');
    expect(pageSrc).toContain('saveLibraryItem');

    expect(composerSrc).toContain('data-testid="image-studio-composer"');
    expect(composerSrc).toContain('Describe an image');
    expect(composerSrc).toContain('accept="image/*"');
    expect(composerSrc).toContain('multiple');
    expect(composerSrc).toContain('SpeechRecognition');
    expect(composerSrc).toContain('env(safe-area-inset-bottom)');
  });

  it('exposes GET status and strictRealGeneration across both Netlify function and Vite dev server', () => {
    expect(netlifyFnSrc).toContain('getImageGenerationBackendStatus');
    expect(netlifyFnSrc).toContain('strictRealGeneration');
    expect(netlifyFnSrc).toContain('ImageGenerationBackendError');

    expect(viteCfgSrc).toContain('getImageGenerationBackendStatus');
    expect(viteCfgSrc).toContain('strictRealGeneration');
    expect(viteCfgSrc).toContain('ImageGenerationBackendError');
  });
});
