/**
 * Image Studio - dedicated image generation layer for Deku AI.
 *
 * Fully independent from Chat/Work conversations:
 *  - Talks directly to the real image-generation backend (/api/image-generation).
 *  - Stores generation history in its own IndexedDB database (deku_image_studio),
 *    scoped per authenticated user and separate from chat history.
 *  - Ships the creative template catalog and example inspiration data.
 */
import { saveLibraryItem } from './libraryStore';

export type StudioAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
export type StudioImageSize = '1K' | '2K' | '4K';

export interface ImageTemplate {
  id: string;
  name: string;
  defaultPrompt: string;
  aspectRatio: StudioAspectRatio;
  previewUrl: string;
  /** Fallback gradient (CSS background) while loading or if the preview fails */
  tint: string;
  /** Tailwind aspect class shaping the masonry rhythm */
  aspectClass: string;
}

export interface StudioExample {
  id: string;
  name: string;
  description: string;
  prompt: string;
  aspectRatio: StudioAspectRatio;
  previewUrl: string;
  tint: string;
}

export interface StudioReference {
  id: string;
  mimeType: string;
  /** base64 payload without the data: prefix (backend contract) */
  data: string;
  /** full data URL for local preview */
  dataUrl: string;
  name?: string;
}

export interface StudioDraft {
  prompt?: string;
  aspectRatio?: StudioAspectRatio;
  references?: StudioReference[];
  autoStart?: boolean;
}

/* ------------------------------------------------------------------ */
/* Template catalog (Screen One - creative discovery)                  */
/* ------------------------------------------------------------------ */

function unsplash(photoId: string): string {
  return 'https://images.unsplash.com/' + photoId + '?auto=format&fit=crop&w=640&q=60';
}

export const IMAGE_TEMPLATES: ImageTemplate[] = [
  {
    id: 'traditional-indian-outfit',
    name: 'Traditional Indian Outfit',
    defaultPrompt: 'Portrait of a person wearing a festive tiranga inspired traditional Indian outfit, marigold garlands and warm evening lights in the background',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1524492412937-b28074a5d7da'),
    tint: 'linear-gradient(160deg, #f59e0b55, #16a34a44)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'anime-portrait',
    name: 'Anime Portrait',
    defaultPrompt: 'Anime style portrait of a cheerful young person pointing at the camera, clean linework, vibrant colors, studio background',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1578632767115-351597cf2477'),
    tint: 'linear-gradient(160deg, #3b82f655, #a855f744)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'underwater-photography',
    name: 'Underwater Photography',
    defaultPrompt: 'Cinematic underwater portrait with sunlight caustics dancing on skin, deep blue water, bubbles and dreamy reflections',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1544551763-46a013bb70d5'),
    tint: 'linear-gradient(160deg, #0ea5e955, #1e3a8a44)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'good-morning',
    name: 'Good Morning',
    defaultPrompt: 'Cozy good morning scene with a steaming cup of coffee, wildflowers and golden sunrise light over misty mountains',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1509042239860-f550ce710b93'),
    tint: 'linear-gradient(160deg, #fbbf2455, #f9731644)',
    aspectClass: 'aspect-square',
  },
  {
    id: 'cinematic-photography',
    name: 'Cinematic Photography',
    defaultPrompt: 'Cinematic film still with dramatic rim lighting, shallow depth of field and moody teal and orange color grade',
    aspectRatio: '16:9',
    previewUrl: unsplash('photo-1485846234645-a62644f84728'),
    tint: 'linear-gradient(160deg, #f9731655, #0f172a66)',
    aspectClass: 'aspect-video',
  },
  {
    id: 'summer-aesthetic',
    name: 'Summer Aesthetic',
    defaultPrompt: 'Bright summer aesthetic flat lay with pastel colors, beach vibes, citrus fruit and soft sunlight',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1507525428034-b723cf961d3e'),
    tint: 'linear-gradient(160deg, #fde04755, #38bdf844)',
    aspectClass: 'aspect-square',
  },
  {
    id: 'sticker-collection',
    name: 'Sticker Collection',
    defaultPrompt: 'A playful sticker sheet with cute bold-outlined icons, flat colors, die-cut white borders on a warm background',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1513364776144-60967b0f800f'),
    tint: 'linear-gradient(160deg, #f9731655, #facc1544)',
    aspectClass: 'aspect-square',
  },
  {
    id: 'fantasy-world',
    name: 'Fantasy World',
    defaultPrompt: 'Epic fantasy landscape with floating islands, waterfalls falling into clouds and a glowing twilight sky',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1462331940025-496dfbfc7564'),
    tint: 'linear-gradient(160deg, #6366f155, #0ea5e944)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: '3d-characters',
    name: '3D Characters',
    defaultPrompt: 'Cute stylized 3D character render, soft studio lighting, pastel palette, smooth clay materials, Pixar style',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1618005182384-a83a8bd57fbe'),
    tint: 'linear-gradient(160deg, #a855f755, #f472b644)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'digital-art',
    name: 'Digital Art',
    defaultPrompt: 'Bold digital artwork with expressive brush strokes, vivid gradients and dynamic composition',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1541961017774-22349e4a1262'),
    tint: 'linear-gradient(160deg, #ec489955, #8b5cf644)',
    aspectClass: 'aspect-square',
  },
  {
    id: 'festival-posters',
    name: 'Festival Posters',
    defaultPrompt: 'Festive Indian festival poster with glowing diyas, rangoli patterns, rich gold and saffron palette and elegant typography space',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1604608672516-f1b9b1d37076'),
    tint: 'linear-gradient(160deg, #f59e0b55, #dc262644)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'nature-photography',
    name: 'Nature Photography',
    defaultPrompt: 'Breathtaking nature photograph of misty forest hills at dawn, soft light rays, ultra detailed',
    aspectRatio: '4:3',
    previewUrl: unsplash('photo-1470071459604-3b5ec3a7fe05'),
    tint: 'linear-gradient(160deg, #22c55e55, #065f4644)',
    aspectClass: 'aspect-[4/3]',
  },
  {
    id: 'product-photography',
    name: 'Product Photography',
    defaultPrompt: 'Premium product photograph on a clean gradient backdrop, soft box lighting, crisp reflections, commercial advertising style',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1523275335684-37898b6baf30'),
    tint: 'linear-gradient(160deg, #e5e5e533, #52525233)',
    aspectClass: 'aspect-square',
  },
  {
    id: 'social-media-posters',
    name: 'Social Media Posters',
    defaultPrompt: 'Eye catching social media poster design with bold typography space, modern gradient shapes and minimal layout',
    aspectRatio: '3:4',
    previewUrl: unsplash('photo-1611162617213-7d7a39e9b1d7'),
    tint: 'linear-gradient(160deg, #06b6d455, #8b5cf644)',
    aspectClass: 'aspect-[3/4]',
  },
  {
    id: 'custom-illustrations',
    name: 'Custom Illustrations',
    defaultPrompt: 'Charming hand drawn illustration with warm textures, gentle colors and storytelling details',
    aspectRatio: '1:1',
    previewUrl: unsplash('photo-1455390582262-044cdead277a'),
    tint: 'linear-gradient(160deg, #fbbf2455, #84cc1644)',
    aspectClass: 'aspect-square',
  },
];

/* ------------------------------------------------------------------ */
/* Example inspiration (Screen Two - Create an image)                  */
/* ------------------------------------------------------------------ */

function svgDataUrl(svg: string): string {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

const STICKERS_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#ead9b8"/>' +
  '<g stroke="#1f2937" stroke-width="10" stroke-linejoin="round">' +
  '<rect x="60" y="70" width="150" height="110" rx="26" fill="#f97316"/>' +
  '<rect x="270" y="60" width="150" height="130" rx="26" fill="#84cc16"/>' +
  '<rect x="50" y="250" width="160" height="150" rx="30" fill="#3b82f6"/>' +
  '<rect x="270" y="240" width="160" height="120" rx="26" fill="#f43f5e"/>' +
  '<rect x="120" y="450" width="230" height="110" rx="26" fill="#fbbf24"/>' +
  '</g>' +
  '<circle cx="110" cy="120" r="10" fill="#1f2937"/><circle cx="160" cy="120" r="10" fill="#1f2937"/>' +
  '<path d="M115 145 Q135 162 155 145" stroke="#1f2937" stroke-width="8" fill="none" stroke-linecap="round"/>' +
  '<circle cx="330" cy="115" r="26" fill="#fde68a"/>' +
  '<path d="M300 300 l30 30 l60 -60" stroke="#ffffff" stroke-width="12" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>'
);

const INDEPENDENCE_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#171412"/>' +
  '<text x="240" y="92" fill="#e7c98a" font-family="serif" font-size="28" text-anchor="middle" letter-spacing="6">CELEBRATING</text>' +
  '<text x="240" y="185" fill="#f5f5f4" font-family="serif" font-size="76" font-weight="bold" text-anchor="middle">80</text>' +
  '<rect x="40" y="230" width="400" height="70" fill="#f97316"/>' +
  '<rect x="40" y="300" width="400" height="70" fill="#f5f5f4"/>' +
  '<rect x="40" y="370" width="400" height="70" fill="#15803d"/>' +
  '<circle cx="240" cy="335" r="26" fill="none" stroke="#1e3a8a" stroke-width="4"/>' +
  '<circle cx="240" cy="335" r="4" fill="#1e3a8a"/>' +
  '<path d="M240 311 L240 359 M216 335 L264 335 M224 319 L256 351 M224 351 L256 319" stroke="#1e3a8a" stroke-width="2.5"/>' +
  '<text x="240" y="510" fill="#d6d3d1" font-family="sans-serif" font-size="22" font-weight="600" text-anchor="middle">Independence Day</text>' +
  '<text x="240" y="545" fill="#78716c" font-family="sans-serif" font-size="14" text-anchor="middle" letter-spacing="4">JAI HIND</text>' +
  '</svg>'
);

const PHOTOSYNTHESIS_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#0f1c12"/>' +
  '<text x="240" y="92" fill="#ecfdf5" font-family="sans-serif" font-size="28" font-weight="bold" text-anchor="middle">PHOTOSYNTHESIS</text>' +
  '<text x="240" y="124" fill="#86efac" font-family="sans-serif" font-size="15" text-anchor="middle">How plants make their own food</text>' +
  '<circle cx="390" cy="190" r="34" fill="#fbbf24"/>' +
  '<path d="M240 510 L240 350" stroke="#65a30d" stroke-width="10" stroke-linecap="round"/>' +
  '<ellipse cx="240" cy="300" rx="64" ry="96" fill="#4ade80"/>' +
  '<path d="M240 300 L240 224 M240 264 Q202 244 196 208 M240 264 Q278 244 284 208" stroke="#166534" stroke-width="6" fill="none" stroke-linecap="round"/>' +
  '<path d="M330 216 L286 256" stroke="#fbbf24" stroke-width="6" stroke-dasharray="2 12" stroke-linecap="round"/>' +
  '<path d="M150 262 L196 292" stroke="#93c5fd" stroke-width="6" stroke-dasharray="2 12" stroke-linecap="round"/>' +
  '<text x="120" y="240" fill="#93c5fd" font-family="sans-serif" font-size="14" text-anchor="middle">Water</text>' +
  '<text x="372" y="196" fill="#fde68a" font-family="sans-serif" font-size="14" text-anchor="middle">Light</text>' +
  '</svg>'
);

const ROME_MAP_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#171412"/>' +
  '<rect x="30" y="40" width="420" height="470" fill="#d6c39a" stroke="#8a7448" stroke-width="4"/>' +
  '<path d="M50 150 C150 190 130 290 210 330 C290 370 270 450 350 480" stroke="#7da7c4" stroke-width="18" fill="none" opacity="0.8"/>' +
  '<g fill="#8a7448" opacity="0.55">' +
  '<rect x="80" y="400" width="60" height="40"/><rect x="160" y="420" width="70" height="46"/>' +
  '<rect x="260" y="400" width="56" height="60"/><rect x="340" y="380" width="60" height="42"/>' +
  '<rect x="90" y="210" width="54" height="60"/><rect x="170" y="190" width="46" height="50"/>' +
  '<rect x="300" y="230" width="70" height="54"/>' +
  '</g>' +
  '<circle cx="240" cy="330" r="44" fill="none" stroke="#8a7448" stroke-width="4"/>' +
  '<circle cx="240" cy="330" r="6" fill="#8a7448"/>' +
  '<text x="240" y="556" fill="#d6d3d1" font-family="serif" font-size="20" text-anchor="middle" letter-spacing="4">Map of ancient Rome</text>' +
  '</svg>'
);

const CIVIL_WAR_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#f5efe0"/>' +
  '<text x="240" y="92" fill="#1c1917" font-family="serif" font-size="28" font-weight="bold" text-anchor="middle">THE CIVIL WAR</text>' +
  '<text x="240" y="122" fill="#78716c" font-family="sans-serif" font-size="14" text-anchor="middle" letter-spacing="3">1861 - 1865, A TIMELINE</text>' +
  '<line x1="60" y1="350" x2="420" y2="350" stroke="#1c1917" stroke-width="4"/>' +
  '<circle cx="80" cy="350" r="9" fill="#1c1917"/><circle cx="160" cy="350" r="9" fill="#1c1917"/>' +
  '<circle cx="240" cy="350" r="9" fill="#1c1917"/><circle cx="320" cy="350" r="9" fill="#1c1917"/>' +
  '<circle cx="400" cy="350" r="9" fill="#1c1917"/>' +
  '<text x="80" y="322" fill="#1c1917" font-family="sans-serif" font-size="15" font-weight="600" text-anchor="middle">1861</text>' +
  '<text x="160" y="322" fill="#1c1917" font-family="sans-serif" font-size="15" font-weight="600" text-anchor="middle">1862</text>' +
  '<text x="240" y="322" fill="#1c1917" font-family="sans-serif" font-size="15" font-weight="600" text-anchor="middle">1863</text>' +
  '<text x="320" y="322" fill="#1c1917" font-family="sans-serif" font-size="15" font-weight="600" text-anchor="middle">1864</text>' +
  '<text x="400" y="322" fill="#1c1917" font-family="sans-serif" font-size="15" font-weight="600" text-anchor="middle">1865</text>' +
  '<text x="80" y="386" fill="#57534e" font-family="sans-serif" font-size="12" text-anchor="middle">Fort Sumter</text>' +
  '<text x="160" y="386" fill="#57534e" font-family="sans-serif" font-size="12" text-anchor="middle">Antietam</text>' +
  '<text x="240" y="386" fill="#57534e" font-family="sans-serif" font-size="12" text-anchor="middle">Gettysburg</text>' +
  '<text x="320" y="386" fill="#57534e" font-family="sans-serif" font-size="12" text-anchor="middle">Atlanta</text>' +
  '<text x="400" y="386" fill="#57534e" font-family="sans-serif" font-size="12" text-anchor="middle">Appomattox</text>' +
  '<text x="240" y="520" fill="#78716c" font-family="sans-serif" font-size="15" text-anchor="middle">A timeline of major events</text>' +
  '</svg>'
);

const PLANT_CELL_PREVIEW = svgDataUrl(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="600" viewBox="0 0 480 600">' +
  '<rect width="480" height="600" fill="#052e2b"/>' +
  '<text x="240" y="86" fill="#ccfbf1" font-family="sans-serif" font-size="26" font-weight="bold" text-anchor="middle">PLANT CELL</text>' +
  '<text x="240" y="114" fill="#5eead4" font-family="sans-serif" font-size="14" text-anchor="middle">Structure and function</text>' +
  '<rect x="60" y="140" width="360" height="380" rx="40" fill="#0f766e" stroke="#5eead4" stroke-width="6"/>' +
  '<rect x="85" y="165" width="310" height="330" rx="30" fill="#134e4a"/>' +
  '<circle cx="160" cy="240" r="42" fill="#7c3aed"/><circle cx="160" cy="240" r="16" fill="#4c1d95"/>' +
  '<ellipse cx="310" cy="340" rx="70" ry="92" fill="#0ea5e9" opacity="0.75"/>' +
  '<ellipse cx="130" cy="390" rx="34" ry="18" fill="#22c55e" transform="rotate(-20 130 390)"/>' +
  '<ellipse cx="205" cy="450" rx="34" ry="18" fill="#22c55e" transform="rotate(15 205 450)"/>' +
  '<ellipse cx="320" cy="210" rx="30" ry="15" fill="#facc15" transform="rotate(-10 320 210)"/>' +
  '</svg>'
);

export const STUDIO_EXAMPLES: StudioExample[] = [
  {
    id: 'stickers',
    name: 'Stickers',
    description: 'Playful sticker sheets and cute icons',
    prompt: 'A playful sticker sheet with cute bold-outlined icons, flat colors, die-cut white borders, warm beige background',
    aspectRatio: '1:1',
    previewUrl: STICKERS_PREVIEW,
    tint: 'linear-gradient(160deg, #fbbf2455, #f9731644)',
  },
  {
    id: 'independence-day',
    name: 'Independence Day',
    description: 'Festive tricolor poster design',
    prompt: 'A festive Indian Independence Day poster with the number 80, saffron white and green bands, Ashoka chakra, warm heritage tones, elegant serif typography',
    aspectRatio: '3:4',
    previewUrl: INDEPENDENCE_PREVIEW,
    tint: 'linear-gradient(160deg, #f9731655, #15803d44)',
  },
  {
    id: 'photosynthesis',
    name: 'Photosynthesis as a diagram',
    description: 'Educational science illustration',
    prompt: 'A clean educational photosynthesis diagram showing a green plant, sunlight, water and carbon dioxide arrows, flat illustration, labeled, dark green background',
    aspectRatio: '3:4',
    previewUrl: PHOTOSYNTHESIS_PREVIEW,
    tint: 'linear-gradient(160deg, #22c55e55, #052e1644)',
  },
  {
    id: 'map-ancient-rome',
    name: 'Map of ancient Rome',
    description: 'Historical cartography style',
    prompt: 'An antique parchment map of ancient Rome with a winding river, city blocks, a central circus and an aqueduct, sepia tones, vintage cartography style',
    aspectRatio: '3:4',
    previewUrl: ROME_MAP_PREVIEW,
    tint: 'linear-gradient(160deg, #d6c39a44, #8a744844)',
  },
  {
    id: 'civil-war-timeline',
    name: 'Civil War timeline',
    description: 'Timeline infographic',
    prompt: 'A historical timeline infographic of the American Civil War from 1861 to 1865 with milestone events on a horizontal line, vintage paper style, serif headings',
    aspectRatio: '3:4',
    previewUrl: CIVIL_WAR_PREVIEW,
    tint: 'linear-gradient(160deg, #f5efe044, #78716c44)',
  },
  {
    id: 'plant-cell',
    name: 'Plant cell diagram',
    description: 'Labeled biology diagram',
    prompt: 'A labeled plant cell biology diagram with nucleus, large vacuole and chloroplasts, teal color palette, clean textbook illustration',
    aspectRatio: '3:4',
    previewUrl: PLANT_CELL_PREVIEW,
    tint: 'linear-gradient(160deg, #14b8a655, #0f766e44)',
  },
];

/* ------------------------------------------------------------------ */
/* Real image-generation backend client                                */
/* ------------------------------------------------------------------ */

export type StudioSpeedMode = 'fast' | 'balanced' | 'quality';
export type StudioOperationMode = 'create' | 'edit';

export interface StudioGenerationOptions {
  prompt: string;
  aspectRatio?: StudioAspectRatio;
  imageSize?: StudioImageSize;
  speedMode?: StudioSpeedMode;
  operation?: StudioOperationMode;
  sourceImage?: string | { mimeType: string; data: string };
  referenceImages?: Array<{ mimeType: string; data: string }>;
  signal?: AbortSignal;
}

export interface StudioGenerationResult {
  success: boolean;
  provider?: string;
  model?: string;
  mimeType?: string;
  imageDataUrl: string;
  aspectRatio?: string;
  imageSize?: string;
  caption?: string;
  isEdited?: boolean;
  operation?: StudioOperationMode;
  speedMode?: StudioSpeedMode;
  durationMs?: number;
}

export interface StudioBatchGenerationResult {
  success: boolean;
  totalCount: number;
  succeededCount: number;
  failedCount: number;
  speedMode: StudioSpeedMode;
  concurrency: number;
  totalDurationMs: number;
  results: Array<{
    index: number;
    ok: boolean;
    result?: StudioGenerationResult;
    error?: string;
    code?: string;
  }>;
}

async function postImageEngine(body: Record<string, unknown>, signal?: AbortSignal): Promise<any> {
  const authHeader = await import('./firebaseAuthorization')
    .then((m) => m.getFirebaseAuthorizationHeader())
    .catch(() => null);
  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(authHeader ? { Authorization: authHeader } : {}),
  };

  let response: Response;
  const serializedBody = JSON.stringify(body);
  try {
    response = await fetch('/api/image-generation', {
      method: 'POST',
      headers: requestHeaders,
      body: serializedBody,
      signal,
    });
    const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
    if ((response.status === 404 || contentType.includes('text/html')) && !signal?.aborted) {
      response = await fetch('/.netlify/functions/image-generation', {
        method: 'POST',
        headers: requestHeaders,
        body: serializedBody,
        signal,
      });
    }
  } catch (err: any) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error('Could not reach the image engine. Check your connection and try again.');
  }

  let payload: any = null;
  try {
    const finalContentType = (response.headers?.get?.('content-type') || '').toLowerCase();
    if (finalContentType.includes('application/json')) {
      payload = await response.json();
    }
  } catch {
    payload = null;
  }

  if (!response.ok || !payload) {
    const message = (payload && payload.error) || 'The image engine returned an error. Please try again.';
    throw new Error(message);
  }
  return payload;
}

/**
 * Generates or edits an image through the real Deku AI backend
 * (Netlify function: /api/image-generation), defaulting to fast mode for high-speed throughput.
 */
export async function generateStudioImage(options: StudioGenerationOptions): Promise<StudioGenerationResult> {
  const body: Record<string, unknown> = {
    prompt: options.prompt,
    aspectRatio: options.aspectRatio || '1:1',
    imageSize: options.imageSize || '1K',
    highQuality: options.imageSize === '2K' || options.imageSize === '4K',
    speedMode: options.speedMode || (options.imageSize === '2K' || options.imageSize === '4K' ? 'quality' : 'fast'),
    ...(options.operation ? { operation: options.operation } : {}),
  };
  if (options.sourceImage) {
    body.sourceImage = options.sourceImage;
  }
  if (options.referenceImages && options.referenceImages.length > 0) {
    body.referenceImages = options.referenceImages.map((r) => ({ mimeType: r.mimeType, data: r.data }));
  }

  const payload = await postImageEngine(body, options.signal);
  if (!payload.success || !payload.imageDataUrl) {
    const message = payload.error || 'The image engine returned an error. Please try again.';
    throw new Error(message);
  }

  return payload as StudioGenerationResult;
}

/**
 * Speed-optimized image editing from a source image (data URL or inlineData) and text edit prompt.
 */
export async function editStudioImage(options: {
  prompt: string;
  sourceImage: string | { mimeType: string; data: string };
  aspectRatio?: StudioAspectRatio;
  speedMode?: StudioSpeedMode;
  signal?: AbortSignal;
}): Promise<StudioGenerationResult> {
  return generateStudioImage({
    prompt: options.prompt,
    sourceImage: options.sourceImage,
    aspectRatio: options.aspectRatio,
    speedMode: options.speedMode ?? 'fast',
    operation: 'edit',
    signal: options.signal,
  });
}

/**
 * High-volume batch image creation and editing through a single concurrent backend call (up to 12 items).
 */
export async function generateStudioImageBatch(
  requests: StudioGenerationOptions[],
  options?: { concurrency?: number; speedMode?: StudioSpeedMode; signal?: AbortSignal }
): Promise<StudioBatchGenerationResult> {
  const body = {
    speedMode: options?.speedMode ?? 'fast',
    concurrency: options?.concurrency ?? 4,
    requests: requests.slice(0, 12).map((req) => ({
      prompt: req.prompt,
      aspectRatio: req.aspectRatio || '1:1',
      imageSize: req.imageSize || '1K',
      speedMode: req.speedMode || options?.speedMode || 'fast',
      operation: req.operation || (req.sourceImage || req.referenceImages?.length ? 'edit' : 'create'),
      ...(req.sourceImage ? { sourceImage: req.sourceImage } : {}),
      ...(req.referenceImages?.length ? { referenceImages: req.referenceImages } : {}),
    })),
  };

  return (await postImageEngine(body, options?.signal)) as StudioBatchGenerationResult;
}

/** Lightweight availability probe for the connection status indicator. */
export async function checkImageEngineHealth(): Promise<boolean> {
  for (const endpoint of ['/api/image-generation', '/.netlify/functions/image-generation']) {
    try {
      const response = await fetch(endpoint, { cache: 'no-store', headers: { Accept: 'application/json' } });
      const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
      if (response.ok && contentType.includes('application/json')) {
        const data = await response.json().catch(() => null);
        if (data && typeof data === 'object' && 'available' in data) {
          return Boolean(data.available);
        }
        return true;
      }
    } catch {
      // Try next endpoint
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Dedicated IndexedDB history (separate from chat history)            */
/* ------------------------------------------------------------------ */

export interface ImageHistoryRecord {
  id: string;
  userId: string;
  prompt: string;
  aspectRatio: string;
  imageSize: string;
  mimeType: string;
  model?: string;
  imageDataUrl: string;
  createdAt: number;
  templateId?: string;
}

const IMAGE_DB_NAME = 'deku_image_studio';
const IMAGE_DB_VERSION = 1;
const IMAGE_STORE = 'generations';

function openImageDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const request = indexedDB.open(IMAGE_DB_NAME, IMAGE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) {
        db.createObjectStore(IMAGE_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open image studio database'));
  });
}

export async function saveImageRecord(record: ImageHistoryRecord): Promise<void> {
  const db = await openImageDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, 'readwrite');
      tx.objectStore(IMAGE_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save image'));
    });
  } finally {
    db.close();
  }
}

export async function listImageHistory(userId: string, limit = 48): Promise<ImageHistoryRecord[]> {
  const db = await openImageDb();
  try {
    const records = await new Promise<ImageHistoryRecord[]>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, 'readonly');
      const store = tx.objectStore(IMAGE_STORE);
      const results: ImageHistoryRecord[] = [];
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve(results);
          return;
        }
        const value = cursor.value as ImageHistoryRecord;
        if (value && value.userId === userId) {
          results.push(value);
        }
        cursor.continue();
      };
      request.onerror = () => reject(request.error || new Error('Failed to read image history'));
    });
    records.sort((a, b) => b.createdAt - a.createdAt);
    return records.slice(0, limit);
  } finally {
    db.close();
  }
}

export async function deleteImageRecord(id: string, userId: string): Promise<void> {
  const db = await openImageDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAGE_STORE, 'readwrite');
      const store = tx.objectStore(IMAGE_STORE);
      const getRequest = store.get(id);
      getRequest.onsuccess = () => {
        const value = getRequest.result as ImageHistoryRecord | undefined;
        // Only the owning user may delete their generation
        if (value && value.userId === userId) {
          store.delete(id);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete image'));
    });
  } finally {
    db.close();
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function resolveStudioUserId(firebaseUid?: string | null, blinkUserId?: string | null): string {
  if (firebaseUid) return 'fb:' + firebaseUid;
  if (blinkUserId) return 'blink:' + blinkUserId;
  return 'local-guest';
}

export function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to the manual generator
  }
  return 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function dataUrlToReference(dataUrl: string): { mimeType: string; data: string } | null {
  const prefix = 'data:';
  if (!dataUrl || dataUrl.slice(0, prefix.length) !== prefix) return null;
  const marker = ';base64,';
  const markerIndex = dataUrl.indexOf(marker);
  if (markerIndex < 0) return null;
  const mimeType = dataUrl.slice(prefix.length, markerIndex);
  const data = dataUrl.slice(markerIndex + marker.length);
  if (!mimeType || mimeType.indexOf('image/') !== 0 || !data) return null;
  return { mimeType, data };
}

export function aspectCss(ratio: string): string {
  return ratio.replace(':', ' / ');
}

export function imageFileName(mimeType: string | undefined, id: string): string {
  const ext =
    mimeType && /svg/i.test(mimeType)
      ? 'svg'
      : mimeType && /png/i.test(mimeType)
        ? 'png'
        : mimeType && /webp/i.test(mimeType)
          ? 'webp'
          : 'jpg';
  return 'deku-ai-' + id.slice(0, 8) + '.' + ext;
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const anchor = document.createElement('a');
  anchor.href = dataUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Reads and downscales an uploaded file into a reference image
 * (max 1024px, JPEG) so payloads stay within the 4MB function limit.
 */
export function fileToReference(
  file: File,
  maxDimension = 1024,
  quality = 0.85
): Promise<{ mimeType: string; data: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('Image processing is not available'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Failed to read file'));
    reader.onload = () => {
      const originalUrl = String(reader.result || '');
      if (!originalUrl) {
        reject(new Error('Failed to read file'));
        return;
      }
      const img = new Image();
      img.decoding = 'async';
      img.onerror = () => reject(new Error('Unsupported image file'));
      img.onload = () => {
        try {
          const naturalW = img.naturalWidth || img.width || maxDimension;
          const naturalH = img.naturalHeight || img.height || maxDimension;
          const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
          const targetW = Math.max(32, Math.round(naturalW * scale));
          const targetH = Math.max(32, Math.round(naturalH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas is not available'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const ref = dataUrlToReference(dataUrl);
          if (!ref) {
            reject(new Error('Failed to encode image'));
            return;
          }
          resolve({ mimeType: ref.mimeType, data: ref.data, dataUrl });
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Failed to process image'));
        }
      };
      img.src = originalUrl;
    };
    reader.readAsDataURL(file);
  });
}

/** Saves a generated image into the existing Deku AI Library. */
export function saveToLibrary(dataUrl: string, prompt: string): void {
  try {
    saveLibraryItem({
      id: newId(),
      name: prompt ? prompt.slice(0, 60) : 'Image Studio creation',
      type: 'photo',
      url: dataUrl,
      thumbnail: dataUrl,
      createdAt: new Date().toISOString(),
      source: 'Image Studio',
      description: prompt,
    });
  } catch {
    // Library save is best-effort
  }
}
