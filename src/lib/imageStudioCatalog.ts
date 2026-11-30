import tplIndianOutfit from '@/assets/images/studio_tpl_indian_outfit_1796046631774.jpg';
import tplAnimePortrait from '@/assets/images/studio_tpl_anime_portrait_1796046632547.jpg';
import tplUnderwaterPhoto from '@/assets/images/studio_tpl_underwater_1796046633139.jpg';
import tplSummerAesthetic from '@/assets/images/studio_tpl_summer_aesthetic_1796046633904.jpg';
import tplStickerCollection from '@/assets/images/studio_tpl_sticker_collection_1796046633658.jpg';
import tplGoodMorning from '@/assets/images/studio_tpl_good_morning_1796046634649.jpg';
import tplCinematicPhoto from '@/assets/images/studio_tpl_cinematic_photo_1796046655299.jpg';
import tplDigitalArt from '@/assets/images/studio_tpl_digital_art_1796046656190.jpg';
import tplFantasyWorld from '@/assets/images/studio_tpl_fantasy_world_1796046657153.jpg';
import tpl3dCharacters from '@/assets/images/studio_tpl_3d_characters_1796046658536.jpg';
import tplFestivalPosters from '@/assets/images/studio_tpl_festival_posters_1796046658543.jpg';
import tplNaturePhoto from '@/assets/images/studio_tpl_nature_photo_1796046659623.jpg';
import tplProductPhoto from '@/assets/images/studio_tpl_product_photo_1796046694329.jpg';
import tplSocialPoster from '@/assets/images/studio_tpl_social_poster_1796046695647.jpg';
import tplCustomIllustration from '@/assets/images/studio_tpl_custom_illustration_1796046696927.jpg';

import exStickers from '@/assets/images/studio_ex_stickers_1796046697397.jpg';
import exIndependenceDay from '@/assets/images/studio_ex_independence_day_1796046698363.jpg';
import exPhotosynthesis from '@/assets/images/studio_ex_photosynthesis_1796046698953.jpg';
import exAncientRome from '@/assets/images/studio_ex_ancient_rome_1796046719659.jpg';
import exTimeline from '@/assets/images/studio_ex_timeline_1796046720996.jpg';
import exPlantCell from '@/assets/images/studio_ex_plant_cell_1796046720735.jpg';
import exSolarSystem from '@/assets/images/studio_ex_solar_system_1796046720802.jpg';
import exEducationalAnatomy from '@/assets/images/studio_ex_educational_anatomy_1796046722795.jpg';

export type StudioAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';

export interface StudioTemplate {
  id: string;
  title: string;
  category: string;
  image: string;
  /** Subtle masonry aspect variation matching the gallery rhythm */
  cardAspect: 'aspect-[3/3.65]' | 'aspect-[3/3.35]' | 'aspect-[3/3.85]';
  defaultAspectRatio: StudioAspectRatio;
  stylePrompt: string;
  starterPrompt: string;
  promptPlaceholder: string;
}

export interface StudioInspirationExample {
  id: string;
  title: string;
  category: string;
  image: string;
  prompt: string;
  defaultAspectRatio: StudioAspectRatio;
}

export const STUDIO_ASPECT_RATIOS: { value: StudioAspectRatio; label: string }[] = [
  { value: '1:1', label: '1:1' },
  { value: '3:4', label: '3:4' },
  { value: '4:3', label: '4:3' },
  { value: '9:16', label: '9:16' },
  { value: '16:9', label: '16:9' },
];

/**
 * Screen One — 15 Creative Templates in curated visual masonry order.
 */
export const CREATIVE_TEMPLATES: StudioTemplate[] = [
  {
    id: 'traditional-indian-outfit',
    title: 'Traditional Indian Outfit',
    category: 'Traditional Indian Outfit',
    image: tplIndianOutfit,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Editorial portrait in vibrant traditional Indian ethnic attire with intricate handwoven embroidery, warm golden festive lighting, marigolds and soft courtyard bokeh, crisp natural skin tones, photorealistic DSLR photography.',
    starterPrompt:
      'Portrait wearing an ivory silk kurta with saffron and emerald traditional dupatta on a festive rooftop terrace at sunset, marigold garlands and warm lantern glow',
    promptPlaceholder: 'Describe the outfit colors, jewelry, or festive setting...',
  },
  {
    id: 'anime-portrait',
    title: 'Anime Portrait',
    category: 'Anime Portrait',
    image: tplAnimePortrait,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'High-craft modern Japanese anime portrait illustration, crisp expressive linework, luminous cel-shading, dynamic hair highlights, dramatic twilight rim lighting, studio-quality anime key visual.',
    starterPrompt:
      'Expressive anime portrait of a cheerful young artist with tousled dark hair and warm smile, crisp cel-shaded lighting against a deep indigo studio backdrop',
    promptPlaceholder: 'Describe the anime character, expression, pose, or outfit...',
  },
  {
    id: 'underwater-photography',
    title: 'Underwater Photography',
    category: 'Underwater Photography',
    image: tplUnderwaterPhoto,
    cardAspect: 'aspect-[3/3.85]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Fine-art underwater photography, crystal-clear turquoise water, shimmering sunlit caustic patterns dancing across the subject, suspended micro-bubbles, dreamy cinematic depth of field.',
    starterPrompt:
      'Serene underwater portrait bathed in sunlit ocean caustics and floating silver bubbles, emerald-teal water tones, poetic fine-art editorial photography',
    promptPlaceholder: 'Describe the underwater subject, lighting, or ocean mood...',
  },
  {
    id: 'summer-aesthetic',
    title: 'Summer Aesthetic',
    category: 'Summer Aesthetic',
    image: tplSummerAesthetic,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Warm Mediterranean summer editorial gouache illustration, sunlit sand and terracotta palette, charming coastal lifestyle icons, hand-painted tactile brush texture, crisp balanced layout.',
    starterPrompt:
      'Illustrated Mediterranean summer bucket list postcard featuring lavender hills, citrus lemonade, coastal market stalls, and warm sunlit gouache textures',
    promptPlaceholder: 'Describe your summer checklist items or sunlit coastal scene...',
  },
  {
    id: 'sticker-collection',
    title: 'Sticker Collection',
    category: 'Sticker Collection',
    image: tplStickerCollection,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '1:1',
    stylePrompt:
      'Playful die-cut vinyl sticker sheet and enamel pin collection, bold clean outlines, glossy white sticker borders, soft drop shadows on a clean pastel studio backdrop, crisp vector illustration.',
    starterPrompt:
      'Curated die-cut sticker collection featuring a smiling coffee cup, ramen bowl, retro headphones, potted succulent, and starry crescent moon on a soft lavender background',
    promptPlaceholder: 'List the stickers, icons, or characters for your collection...',
  },
  {
    id: 'good-morning',
    title: 'Good Morning',
    category: 'Good Morning',
    image: tplGoodMorning,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Warm golden sunrise photography, peaceful morning atmosphere, soft volumetric sunlight beams, gentle steam rising, cozy natural textures, inspiring tranquil color grading.',
    starterPrompt:
      'Steaming ceramic coffee mug and small white wildflower pot on a rustic wooden balcony table overlooking misty mountain lakes at golden sunrise',
    promptPlaceholder: 'Describe your peaceful morning view, coffee setup, or quote mood...',
  },
  {
    id: 'cinematic-photography',
    title: 'Cinematic Photography',
    category: 'Cinematic Photography',
    image: tplCinematicPhoto,
    cardAspect: 'aspect-[3/3.85]',
    defaultAspectRatio: '16:9',
    stylePrompt:
      '35mm anamorphic cinema still, dramatic teal-and-amber practical lighting, rain-slicked reflections, atmospheric haze, shallow depth of field, movie-grade color palette and composition.',
    starterPrompt:
      'Cinematic film still of a lone traveler standing beneath glowing neon awnings on a rain-slicked midnight Tokyo alley, warm reflections and subtle film grain',
    promptPlaceholder: 'Describe the cinematic scene, lighting, lens mood, or story...',
  },
  {
    id: 'digital-art',
    title: 'Digital Art',
    category: 'Digital Art',
    image: tplDigitalArt,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Masterwork concept digital painting, luminous color harmony, expressive painterly brushwork, intricate atmospheric depth, gallery-grade sci-fi and modern fantasy art direction.',
    starterPrompt:
      'Luminous digital painting of a futuristic skyward library floating above neon-lit clouds at twilight, glowing crystal lanterns and intricate painterly brushwork',
    promptPlaceholder: 'Describe the concept art world, mood, or color palette...',
  },
  {
    id: 'fantasy-world',
    title: 'Fantasy World',
    category: 'Fantasy World',
    image: tplFantasyWorld,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '16:9',
    stylePrompt:
      'Epic enchanted fantasy landscape, towering waterfalls, bioluminescent flora, ancient mossy stone architecture, volumetric twilight god rays, breathtaking matte painting scale.',
    starterPrompt:
      'Breathtaking fantasy realm with floating mossy islands, silver waterfalls pouring into mist, glowing turquoise crystal spires, and warm sunset clouds',
    promptPlaceholder: 'Describe the magical kingdom, creatures, or mythical landmarks...',
  },
  {
    id: '3d-characters',
    title: '3D Characters',
    category: '3D Characters',
    image: tpl3dCharacters,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '1:1',
    stylePrompt:
      'Charming stylized 3D animated film character render, tactile subsurface skin and fabric shaders, expressive glossy eyes, soft rim lighting, clean studio backdrop, cinema-quality CGI.',
    starterPrompt:
      'Adorable stylized 3D animated explorer character wearing oversized round glasses, cozy knitted scarf, and holding a glowing miniature compass in soft studio lighting',
    promptPlaceholder: 'Describe the 3D character, outfit, props, and expression...',
  },
  {
    id: 'festival-posters',
    title: 'Festival Posters',
    category: 'Festival Posters',
    image: tplFestivalPosters,
    cardAspect: 'aspect-[3/3.85]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Richly illustrated celebratory festival poster design, ornate gold and jewel-tone borders, glowing lanterns and festive fireworks, balanced editorial poster typography composition.',
    starterPrompt:
      'Festive Diwali celebration poster with glowing clay diyas, floating sky lanterns over royal arches, golden rangoli accents, and luminous starry night sky',
    promptPlaceholder: 'Describe the festival, colors, visual motifs, or poster title...',
  },
  {
    id: 'nature-photography',
    title: 'Nature Photography',
    category: 'Nature Photography',
    image: tplNaturePhoto,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '4:3',
    stylePrompt:
      'Award-winning National Geographic style landscape and wildlife photography, crisp natural light, dramatic mist and alpine reflections, tack-sharp micro-detail, authentic rich tones.',
    starterPrompt:
      'Mirror-like alpine glacial lake reflecting snow-dusted jagged peaks at golden hour, wildflower meadow foreground, drifting valley mist, crisp nature photography',
    promptPlaceholder: 'Describe the natural landscape, weather, season, or wildlife...',
  },
  {
    id: 'product-photography',
    title: 'Product Photography',
    category: 'Product Photography',
    image: tplProductPhoto,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '1:1',
    stylePrompt:
      'Luxury commercial studio product photography, sculpted directional softbox lighting, subtle specular highlights, minimalist architectural stone podium, crisp macro texture, ultra-clean composition.',
    starterPrompt:
      'Minimalist luxury amber glass perfume bottle resting on a sculpted travertine stone plinth with crisp sunlit palm leaf shadows and warm editorial lighting',
    promptPlaceholder: 'Describe the product, materials, surface, and lighting style...',
  },
  {
    id: 'social-media-posters',
    title: 'Social Media Posters',
    category: 'Social Media Posters',
    image: tplSocialPoster,
    cardAspect: 'aspect-[3/3.35]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Bold modern graphic design social media poster, Swiss editorial layout, striking contemporary color blocking, crisp geometric shapes, clean high-impact visual hierarchy.',
    starterPrompt:
      'Modern minimalist music night social media poster with bold coral and cobalt geometric shapes, abstract vinyl wave graphics, and clean editorial layout',
    promptPlaceholder: 'Describe the announcement, event theme, vibe, or color palette...',
  },
  {
    id: 'custom-illustrations',
    title: 'Custom Illustrations',
    category: 'Custom Illustrations',
    image: tplCustomIllustration,
    cardAspect: 'aspect-[3/3.65]',
    defaultAspectRatio: '3:4',
    stylePrompt:
      'Warm storybook editorial ink-and-watercolor illustration, delicate hand-drawn linework, textured cold-press paper grain, whimsical charming storytelling details, rich cozy palette.',
    starterPrompt:
      'Whimsical watercolor and ink editorial illustration of a cozy sunlit rooftop conservatory filled with towering botanical plants, stacked books, and a sleeping orange tabby cat',
    promptPlaceholder: 'Describe the story scene, characters, or illustration medium...',
  },
];

/**
 * Screen Two — 8 Creative Inspiration Examples (matching Screenshot 2 & extended educational set).
 */
export const INSPIRATION_EXAMPLES: StudioInspirationExample[] = [
  {
    id: 'stickers',
    title: 'Stickers',
    category: 'Stickers',
    image: exStickers,
    defaultAspectRatio: '1:1',
    prompt:
      'Create a cute die-cut vinyl sticker pack on a clean light gray studio surface featuring a playful black cat, a smiling potted monstera plant, and a cheerful winking character with thick white sticker outlines and bold flat colors.',
  },
  {
    id: 'independence-day',
    title: 'Independence Day',
    category: 'Festival & Celebration',
    image: exIndependenceDay,
    defaultAspectRatio: '3:4',
    prompt:
      'Design a celebratory Indian Independence Day commemorative poster with golden sunrise light over historic riverside arches, soaring birds, subtle saffron-white-green flowing silk accents, and refined serif editorial typography.',
  },
  {
    id: 'photosynthesis-diagram',
    title: 'Photosynthesis as a diagram',
    category: 'Science Diagrams',
    image: exPhotosynthesis,
    defaultAspectRatio: '1:1',
    prompt:
      'Create a clean, accurate educational biology diagram of Photosynthesis showing a vibrant green leafy plant, yellow sunlight rays, carbon dioxide intake arrows, water absorption through roots, oxygen release, and a zoomed-in chloroplast callout with crisp readable labels on a clean white background.',
  },
  {
    id: 'map-of-ancient-rome',
    title: 'Map of ancient Rome',
    category: 'Maps',
    image: exAncientRome,
    defaultAspectRatio: '1:1',
    prompt:
      'Illustrate an authentic vintage cartographic map of Ancient Rome on warm aged parchment showing the winding Tiber River, the Seven Hills, Campus Martius, Colosseum, Roman Forum, defensive walls, and finely inked classical map labels.',
  },
  {
    id: 'civil-war-timeline',
    title: 'Civil War timeline',
    category: 'Historical Timelines',
    image: exTimeline,
    defaultAspectRatio: '4:3',
    prompt:
      'Design a museum-grade illustrated historical timeline poster of the American Civil War (1861-1865) on archival cream paper with chronological date markers, circular sepia historical vignettes, crisp serif headings, and clear milestone annotations.',
  },
  {
    id: 'plant-cell-diagram',
    title: 'Plant cell diagram',
    category: 'Science Diagrams',
    image: exPlantCell,
    defaultAspectRatio: '1:1',
    prompt:
      'Create a detailed textbook-quality botanical cross-section diagram of a Plant Cell showing the cell wall, cell membrane, purple nucleus, green chloroplasts, large central vacuole, mitochondria, and Golgi apparatus with crisp pointer lines and neat scientific labels.',
  },
  {
    id: 'solar-system-infographic',
    title: 'Solar system infographic',
    category: 'Educational Illustrations',
    image: exSolarSystem,
    defaultAspectRatio: '16:9',
    prompt:
      'Create a sleek illustrated educational infographic of the Solar System against a deep cosmic navy starfield showing the radiant Sun and all eight planets in orbital order with crisp geometric orbit arcs and clean minimalist planet labels.',
  },
  {
    id: 'botanical-anatomy-sketch',
    title: 'Botanical anatomy sketch',
    category: 'Educational Illustrations',
    image: exEducationalAnatomy,
    defaultAspectRatio: '3:4',
    prompt:
      'Create a vintage natural-history botanical illustration plate of a flowering hibiscus plant on warm cream archival paper showing cross-section petal, stamen, pistil, leaf vein, and root anatomy with delicate watercolor washes and neat handwritten labels.',
  },
];

/**
 * Combines a user's prompt with an active creative template style cleanly
 * without duplicating the template text if the user kept the starter prompt.
 */
export function composeStudioPrompt(
  rawPrompt: string,
  template: StudioTemplate | null,
  hasReferenceImages: boolean
): string {
  const trimmed = rawPrompt.trim();
  if (!trimmed && template) {
    return `${template.starterPrompt}. Style direction: ${template.stylePrompt}`;
  }
  if (!template) {
    return trimmed;
  }
  const normalizedUser = trimmed.toLowerCase();
  const normalizedStyleSnippet = template.stylePrompt.slice(0, 48).toLowerCase();
  if (normalizedUser.includes(normalizedStyleSnippet)) {
    return trimmed;
  }
  if (hasReferenceImages) {
    return `${trimmed}. Transform and style using the uploaded reference image(s) while preserving key identity and structure. Style direction (${template.title}): ${template.stylePrompt}`;
  }
  return `${trimmed}. Style direction (${template.title}): ${template.stylePrompt}`;
}
