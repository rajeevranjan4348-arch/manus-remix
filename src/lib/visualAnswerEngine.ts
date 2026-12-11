import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';

export type VisualSubjectCategory =
  | 'person'
  | 'character'
  | 'media'
  | 'brand_product'
  | 'animal_nature'
  | 'landmark_location'
  | 'historical_object'
  | 'comparison'
  | 'none';

export type EntityVerificationConfidence = 'high' | 'medium' | 'ambiguous' | 'unverified';

export interface VerifiedEntityProfile {
  canonicalName: string;
  displayName: string;
  category: VisualSubjectCategory;
  isFictionalCharacter: boolean;
  franchise?: string;
  franchiseTokens?: string[];
  portrayedBy?: string;
  aliases: string[];
  searchQueries: string[];
  requiredTokens: string[];
  disallowedTokens: string[];
  verificationConfidence: EntityVerificationConfidence;
  needsClarification: boolean;
  isRelationalLookup?: boolean;
}

export interface VisualSubjectDetection {
  shouldDisplayImages: boolean;
  category: VisualSubjectCategory;
  primarySubject: string;
  canonicalEntity?: string;
  franchise?: string;
  portrayedBy?: string;
  isFictionalCharacter?: boolean;
  explicitPhotoRequest?: boolean;
  needsClarification?: boolean;
  verificationConfidence?: EntityVerificationConfidence;
  subjects: string[];
  searchQueries: string[];
  isComparison: boolean;
  isRelationalQuery?: boolean;
  reason: string;
  entityProfile?: VerifiedEntityProfile;
}

export interface VerifiedSourceAttribution {
  sourceName: string;
  sourceUrl: string;
  sourceVerified: boolean;
}

export interface VisualAnswerImage {
  id: string;
  url: string;
  thumbnailUrl: string;
  title: string;
  caption?: string;
  sourceUrl: string;
  sourceName: string;
  sourceVerified?: boolean;
  relevanceScore?: number;
  subject: string;
  franchise?: string;
  width?: number;
  height?: number;
}

export interface VisualAnswerResult {
  detection: VisualSubjectDetection;
  images: VisualAnswerImage[];
}

// Minimum semantic relevance score (0–100) required before any candidate image can be displayed
export const MIN_IMAGE_RELEVANCE_SCORE = 55;

// In-memory LRU caches to keep repeated renders instant and avoid redundant network calls
const visualResultCache = new Map<string, VisualAnswerImage[]>();
const verifiedEntityCache = new Map<string, VerifiedEntityProfile>();
const MAX_VISUAL_CACHE_ENTRIES = 100;

interface StaticEntityDefinition {
  canonicalName: string;
  displayName: string;
  category: VisualSubjectCategory;
  isFictionalCharacter: boolean;
  franchise?: string;
  franchiseTokens?: string[];
  portrayedBy?: string;
  aliases: string[];
  searchQueries: string[];
  requiredTokens: string[];
  disallowedTokens?: string[];
}

const TMKOC_OTHER_CAST_TOKENS = [
  'disha vakani',
  'munmun dutta',
  'shailesh lodha',
  'amit bhatt',
  'mandar chandwadkar',
  'shyam pathak',
  'asit kumarr modi',
  'asit modi',
  'tanuj mahashabde',
  'ambika ranjankar',
  'kavi kumar azad',
  'bhavya gandhi',
  'raj anadkat',
  'nitish bhaluni',
  'sunayana fozdar',
  'sachin shroff',
  'palak sindhwani',
  'sonalika joshi',
  'jennifer mistry',
  'neha mehta',
  'gurucharan singh',
  'sharad sankla',
  'ghanashyam nayak',
  'salman khan',
  'shah rukh khan',
  'amitabh bachchan',
  'akshay kumar',
  'ajay devgn',
  'ranveer singh',
  'deepika padukone',
  'varun dhawan',
  'alia bhatt',
];

const VERIFIED_ENTITY_DEFINITIONS: StaticEntityDefinition[] = [
  {
    canonicalName: 'Jethalal Champaklal Gada',
    displayName: 'Jethalal Champaklal Gada',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc', 'gokuldham'],
    portrayedBy: 'Dilip Joshi',
    aliases: ['jethalal', 'jetha', 'jethiya', 'jethalal gada', 'jethalal champaklal gada'],
    searchQueries: ['Jethalal Champaklal Gada', 'Jethalal', 'Dilip Joshi'],
    requiredTokens: ['jethalal', 'dilip joshi'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS,
  },
  {
    canonicalName: 'Daya Jethalal Gada',
    displayName: 'Daya Jethalal Gada (Dayaben)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Disha Vakani',
    aliases: ['daya', 'dayaben', 'daya gada', 'daya jethalal gada', 'daya bhabhi'],
    searchQueries: ['Daya Jethalal Gada', 'Dayaben', 'Disha Vakani'],
    requiredTokens: ['dayaben', 'daya gada', 'disha vakani'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'disha vakani'),
  },
  {
    canonicalName: 'Atmaram Tukaram Bhide',
    displayName: 'Atmaram Tukaram Bhide',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Mandar Chandwadkar',
    aliases: ['bhide', 'atmaram bhide', 'atmaram tukaram bhide', 'master bhide'],
    searchQueries: ['Atmaram Tukaram Bhide', 'Mandar Chandwadkar'],
    requiredTokens: ['bhide', 'atmaram', 'mandar chandwadkar'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'mandar chandwadkar'),
  },
  {
    canonicalName: 'Taarak Mehta',
    displayName: 'Taarak Mehta',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Shailesh Lodha',
    aliases: ['taarak mehta', 'tarak mehta', 'mehta sahab'],
    searchQueries: ['Taarak Mehta', 'Shailesh Lodha'],
    requiredTokens: ['taarak mehta', 'shailesh lodha'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'shailesh lodha'),
  },
  {
    canonicalName: 'Champaklal Jayantilal Gada',
    displayName: 'Champaklal Jayantilal Gada',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Amit Bhatt',
    aliases: ['champaklal', 'champaklal gada', 'champaklal jayantilal gada', 'bapuji'],
    searchQueries: ['Champaklal Jayantilal Gada', 'Amit Bhatt'],
    requiredTokens: ['champaklal', 'amit bhatt'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'amit bhatt'),
  },
  {
    canonicalName: 'Babita Krishnan Iyer',
    displayName: 'Babita Krishnan Iyer',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Munmun Dutta',
    aliases: ['babita', 'babita ji', 'babita iyer', 'babita krishnan iyer'],
    searchQueries: ['Babita Iyer', 'Munmun Dutta'],
    requiredTokens: ['babita', 'munmun dutta'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'munmun dutta'),
  },
  {
    canonicalName: 'Patrakar Popatlal',
    displayName: 'Patrakar Popatlal',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Taarak Mehta Ka Ooltah Chashmah',
    franchiseTokens: ['taarak mehta', 'tmkoc'],
    portrayedBy: 'Shyam Pathak',
    aliases: ['popatlal', 'patrakar popatlal', 'popatlal pandey'],
    searchQueries: ['Patrakar Popatlal', 'Shyam Pathak'],
    requiredTokens: ['popatlal', 'shyam pathak'],
    disallowedTokens: TMKOC_OTHER_CAST_TOKENS.filter((t) => t !== 'shyam pathak'),
  },
  {
    canonicalName: 'Techno Gamerz',
    displayName: 'Techno Gamerz (Ujjwal Chaurasia)',
    category: 'person',
    isFictionalCharacter: false,
    portrayedBy: 'Ujjwal Chaurasia',
    aliases: ['techno gamerz', 'ujjwal chaurasia', 'ujjwal gamer'],
    searchQueries: ['Ujjwal Chaurasia', 'Techno Gamerz'],
    requiredTokens: ['ujjwal chaurasia', 'techno gamerz'],
  },
  {
    canonicalName: 'Iron Man',
    displayName: 'Iron Man (Tony Stark)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Marvel',
    franchiseTokens: ['marvel', 'avengers', 'mcu'],
    portrayedBy: 'Robert Downey Jr.',
    aliases: ['iron man', 'ironman', 'tony stark'],
    searchQueries: ['Iron Man', 'Tony Stark', 'Robert Downey Jr.'],
    requiredTokens: ['iron man', 'tony stark', 'robert downey'],
  },
  {
    canonicalName: 'Spider-Man',
    displayName: 'Spider-Man (Peter Parker)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Marvel',
    franchiseTokens: ['marvel', 'spider-man', 'spiderman'],
    aliases: ['spider-man', 'spiderman', 'spider man', 'peter parker'],
    searchQueries: ['Spider-Man', 'Peter Parker Marvel'],
    requiredTokens: ['spider-man', 'spider man', 'spiderman', 'peter parker'],
  },
  {
    canonicalName: 'Batman',
    displayName: 'Batman (Bruce Wayne)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'DC Comics',
    franchiseTokens: ['dc', 'gotham', 'batman'],
    aliases: ['batman', 'bruce wayne'],
    searchQueries: ['Batman', 'Bruce Wayne DC'],
    requiredTokens: ['batman', 'bruce wayne'],
  },
  {
    canonicalName: 'Superman',
    displayName: 'Superman (Clark Kent)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'DC Comics',
    franchiseTokens: ['dc', 'krypton', 'superman'],
    aliases: ['superman', 'clark kent', 'kal-el'],
    searchQueries: ['Superman', 'Clark Kent DC'],
    requiredTokens: ['superman', 'clark kent'],
  },
  {
    canonicalName: 'Naruto Uzumaki',
    displayName: 'Naruto Uzumaki',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Naruto',
    franchiseTokens: ['naruto', 'shippuden', 'boruto', 'uzumaki'],
    aliases: ['naruto', 'naruto uzumaki'],
    searchQueries: ['Naruto Uzumaki', 'Naruto anime'],
    requiredTokens: ['naruto'],
  },
  {
    canonicalName: 'Son Goku',
    displayName: 'Son Goku',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Dragon Ball',
    franchiseTokens: ['dragon ball', 'saiyan', 'goku'],
    aliases: ['goku', 'son goku', 'kakarot'],
    searchQueries: ['Son Goku', 'Dragon Ball Goku'],
    requiredTokens: ['goku', 'kakarot'],
  },
  {
    canonicalName: 'Monkey D. Luffy',
    displayName: 'Monkey D. Luffy',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'One Piece',
    franchiseTokens: ['one piece', 'straw hat', 'luffy'],
    aliases: ['luffy', 'monkey d luffy', 'monkey d. luffy', 'straw hat luffy'],
    searchQueries: ['Monkey D. Luffy', 'One Piece Luffy'],
    requiredTokens: ['luffy'],
  },
  {
    canonicalName: 'Satoru Gojo',
    displayName: 'Satoru Gojo',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Jujutsu Kaisen',
    franchiseTokens: ['jujutsu kaisen', 'gojo'],
    aliases: ['gojo', 'satoru gojo', 'gojo satoru'],
    searchQueries: ['Satoru Gojo', 'Jujutsu Kaisen Gojo'],
    requiredTokens: ['gojo'],
  },
  {
    canonicalName: 'Pikachu',
    displayName: 'Pikachu',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Pokémon',
    franchiseTokens: ['pokemon', 'pokémon', 'pikachu'],
    aliases: ['pikachu', 'pokemon pikachu'],
    searchQueries: ['Pikachu', 'Pokemon Pikachu'],
    requiredTokens: ['pikachu'],
  },
  {
    canonicalName: 'Izuku Midoriya',
    displayName: 'Izuku Midoriya (Deku)',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'My Hero Academia',
    franchiseTokens: ['my hero academia', 'boku no hero', 'midoriya'],
    aliases: ['izuku midoriya', 'midoriya izuku', 'deku my hero academia'],
    searchQueries: ['Izuku Midoriya', 'My Hero Academia Izuku Midoriya'],
    requiredTokens: ['izuku midoriya', 'midoriya'],
  },
  {
    canonicalName: 'Narendra Modi',
    displayName: 'Narendra Modi',
    category: 'person',
    isFictionalCharacter: false,
    aliases: [
      'narendra modi',
      'narendra damodardas modi',
      'prime minister india',
      'prime minister of india',
      'pm india',
      'pm of india',
      'indian prime minister',
    ],
    searchQueries: ['Narendra Modi'],
    requiredTokens: ['narendra modi', 'narendra damodardas modi'],
    disallowedTokens: [
      'jashodaben',
      'hiraben',
      'lalit modi',
      'nirav modi',
      'asit modi',
      'asit kumarr modi',
      'stadium',
      'premiership',
      'cabinet',
      'caricature',
      'cartoon',
      'sketch',
      'drawing',
      'illustration',
    ],
  },
  {
    canonicalName: 'Iron Man',
    displayName: 'Iron Man',
    category: 'character',
    isFictionalCharacter: true,
    franchise: 'Marvel',
    franchiseTokens: ['marvel', 'avengers', 'mcu', 'tony stark', 'iron man'],
    portrayedBy: 'Robert Downey Jr.',
    aliases: ['iron man', 'ironman', 'tony stark', 'anthony stark'],
    searchQueries: ['Iron Man', 'Tony Stark Iron Man', 'Robert Downey Jr.'],
    requiredTokens: ['iron man', 'tony stark', 'robert downey'],
  },
];

const NON_VISUAL_PATTERNS = [
  /^(hi|hello|hey|hiya|howdy|yo|namaste|greetings|good\s+(morning|afternoon|evening|night)|how are you|how's it going|what's up|whats up|thanks|thank you|ok|okay|bye|goodbye|yes|no|sure|cool|great|nice)[!?.\s]*$/i,
  /\b(which model|what model|what llm|which llm|underlying model|who built you|your architecture|what are you|who are you|what can you do)\b/i,
  /\b(what time is it|current time|time right now|today'?s date|what is the date|what day is today|weather in|temperature in|forecast for)\b/i,
  /\b(write a|write code|implement a|debug|fix this|refactor|create a function|typescript|javascript|python script|sql query|css layout|html page|react component|regex for|compile error|syntax error|stack trace)\b/i,
  /\b(solve|calculate|compute|integrate|differentiate|derivative of|equation|2\s*\+\s*2|\d+\s*[\+\-\*\/]\s*\d+)\b/i,
  /\b(translate|summarize this text|proofread|rewrite this|paraphrase|draft an email|write an essay|write a letter|write a poem)\b/i,
  /^@(gmail|calendar|drive|docs|sheets|slides|tasks|forms|keep|chat|meet|github)\b/i,
  // Personal memory, possessive, deictic, or explicitly unknown entity queries — never fetch generic web images
  /^(?:who|what|which)\s+(?:is|are|was|were|'s)\s+(?:my|your|our|their|his|her)\b/i,
  /^(?:who'?s|what'?s)\s+(?:my|your|our|their|his|her)\b/i,
  /\b(?:my|your)\s+(?:favorite|favourite|best|preferred|own|saved|remembered)\s+(?:character|person|actor|actress|anime|show|movie|hero|villain|game|song|food|color|colour|book|friend|pet)\b/i,
  /^(?:who|what)\s+(?:is|are|was|were)\s+(?:this|that|these|those|he|she|they|it)(?:\s+(?:character|person|guy|girl|boy|man|woman|actor|actress|anime|figure|one))?[?!.\s]*$/i,
  /^(?:who'?s|what'?s)\s+(?:this|that)(?:\s+(?:character|person|guy|girl|boy|man|woman|anime|one))?[?!.\s]*$/i,
  /\b(?:an?\s+)?(?:unknown|unidentified|unnamed|anonymous|random|mystery|unspecified|made[\s-]?up|non[\s-]?existent|fictional|imaginary)\s+(?:character|person|anime\s+character|hero|villain|figure|individual|entity)\b/i,
];

// Detects when the assistant's own response is asking for clarification or stating an entity is unknown/unverified
const ASSISTANT_CLARIFICATION_OR_UNKNOWN_PATTERNS = [
  /\b(which\s+(?:franchise|series|anime|game|show|movie|version|one)|could\s+you\s+clarify|can\s+you\s+specify|please\s+specify|need\s+more\s+(?:context|details|information)|let\s+me\s+know\s+which|depends\s+on\s+which)\b/i,
  /\b(there\s+are\s+(?:several|multiple|many)\s+(?:characters|people|anime\s+characters)\s+named|ambiguous\s+character|don't\s+know\s+which\s+character|cannot\s+identify|can't\s+identify|no\s+image\s+(?:was\s+)?provided|please\s+upload|share\s+(?:an?\s+)?image)\b/i,
  /\b(unknown\s+character|no\s+verified\s+character|do\s+not\s+have\s+enough\s+information|not\s+enough\s+details\s+to\s+identify)\b/i,
];

const UNWANTED_IMAGE_FILENAME_PATTERNS = [
  /\.svg$/i,
  /\.gif$/i,
  /\.ogg$/i,
  /\.oga$/i,
  /\.ogv$/i,
  /\.webm$/i,
  /\.mp3$/i,
  /\.wav$/i,
  /\.pdf$/i,
  /\.djvu$/i,
  /\.tif$/i,
  /\.tiff$/i,
  /commons-logo/i,
  /wiki_letter/i,
  /question_book/i,
  /edit-clear/i,
  /disambig/i,
  /ambox/i,
  /crystal_clear/i,
  /nuvola/i,
  /symbol_/i,
  /folder_hexagonal/i,
  /oojs_ui/i,
  /red_pog/i,
  /blue_pog/i,
  /padlock/i,
  /lock-green/i,
  / lock-/i,
  /increase2/i,
  /decrease2/i,
  /steady2/i,
  /speaker_icon/i,
  /loudspeaker/i,
  / Blank /i,
  /1x1\.png/i,
  /replace_this_image/i,
  /no_free_image/i,
  /default_avatar/i,
  /placeholder/i,
  /icon[-_]?logo/i,
  /flag_of_/i,
  /map_of_/i,
  /locator_map/i,
  /location_map/i,
  /signature\.png/i,
  /_sign\.png/i,
  /autograph/i,
  /wordmark/i,
  /text_logo/i,
  /coat_of_arms/i,
  /emblem_of/i,
  /seal_of/i,
  /advertisement/i,
  /advert[_-]/i,
  /banner[_-]?ad/i,
  /promo[_-]?banner/i,
  /dvd[_-]?cover/i,
  /box[_-]?art/i,
  /merchandise/i,
  /clipart/i,
];

// Promotional posters / ads / non-portrait descriptors rejected when querying a person or character
const IRRELEVANT_POSTER_OR_AD_PATTERNS = [
  /\b(movie\s+poster|film\s+poster|theatrical\s+poster|release\s+poster|promotional\s+poster|advertisement|advert|billboard|flyer|brochure|dvd\s+cover|vhs\s+cover|album\s+cover|book\s+cover|magazine\s+cover)\b/i,
  /\b(19\d\d\s+film|20\d\d\s+film|american\s+comedy\s+film|comedy-drama\s+film|studio\s+album|single\s+by|song\s+by|soundtrack\s+album)\b/i,
  /\b(city\s+in\s+|municipality\s+in\s+|province\s+of\s+|county\s+in\s+|town\s+in\s+|commune\s+in\s+|village\s+in\s+|river\s+in\s+|kingdom\s+of\s+)\b/i,
];

const GENERIC_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'that',
  'this',
  'these',
  'those',
  'who',
  'what',
  'where',
  'when',
  'why',
  'how',
  'my',
  'your',
  'his',
  'her',
  'our',
  'their',
  'its',
  'favorite',
  'favourite',
  'unknown',
  'unidentified',
  'unnamed',
  'anonymous',
  'random',
  'mystery',
  'some',
  'any',
  'best',
  'top',
  'cool',
  'awesome',
  'new',
  'old',
  'actor',
  'actress',
  'character',
  'characters',
  'fictional',
  'person',
  'people',
  'hero',
  'villain',
  'protagonist',
  'anime',
  'manga',
  'cartoon',
  'game',
  'series',
  'show',
  'movie',
  'film',
  'sitcom',
  'television',
  'indian',
  'american',
  'british',
  'japanese',
  'photo',
  'photos',
  'photograph',
  'image',
  'images',
  'picture',
  'pictures',
  'pic',
  'pics',
  'portrait',
  'wallpaper',
  'wallpapers',
  'fanart',
  'artwork',
  'art',
  'drawing',
  'sketch',
  'file',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'year',
  'day',
  'time',
  'life',
  'world',
  'story',
]);

// Non-visual / referential phrases that must NEVER be searched as entity names
const REFERENTIAL_OR_NON_ENTITY_PHRASES = new Set([
  'character',
  'my character',
  'my favorite character',
  'my favourite character',
  'favorite character',
  'favourite character',
  'this character',
  'that character',
  'unknown character',
  'an unknown character',
  'some character',
  'random character',
  'fictional character',
  'anime character',
  'this person',
  'that person',
  'unknown person',
  'someone',
  'somebody',
  'anyone',
  'nobody',
  'nothing',
  'something',
  'thing',
  'person',
  'man',
  'woman',
  'boy',
  'girl',
  'guy',
  'he',
  'she',
  'they',
  'it',
  'me',
  'you',
]);

const MEDIUM_ONLY_MODIFIERS = new Set([
  'anime',
  'manga',
  'cartoon',
  'comic',
  'comics',
  'game',
  'video game',
  'tv',
  'show',
  'series',
  'movie',
  'film',
  'character',
  'characters',
  'fanart',
  'artwork',
  'art',
  'wallpaper',
  'wallpapers',
  'icon',
  'avatar',
  'aesthetic',
]);

export function normalizeSubjectKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/['’`]s\b/g, '')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\b(the|a|an|of|in|on|at|for|to|about|photo|photos|image|images|picture|pictures|pic|pics|wallpaper|wallpapers)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanExtractedSubject(raw: string): string {
  return String(raw || '')
    .replace(/^\[[^\]]+\]\s*/g, '')
    .replace(/^(who|what|where|when|which)\s+(is|are|was|were)\s+/i, '')
    .replace(/^(who'?s|what'?s|where'?s)\s+/i, '')
    .replace(
      /^(tell me about|show me|find me|get me|search for|look up|give me information on|give me info about|give me|explain|describe|biography of|history of|profile of|overview of|details about|facts about|everything about|do you know about|do you know who|do you know)\s+/i,
      ''
    )
    .replace(
      /^(?:some\s+|me\s+)?(?:(?:historical|celebrity|actor|actress|profile|real|latest|recent|rare|vintage|official|hd|high[\s-]resolution)\s+)*(?:images?|photos?|photographs?|pictures?|pics?|portraits?|headshots?|artwork|fanart|wallpapers?)\s+(?:of|for|featuring)\s+/i,
      ''
    )
    .replace(/\s+(is|are|was|were)\??$/i, '')
    .replace(/^(the|a|an)\s+/i, '')
    .replace(
      /\b(in hindi|in english|in detail|briefly|short note|wikipedia|wiki|biography|bio|net worth|age|height|profile\s+pictures?|profile\s+photos?|celebrity\s+photos?|actor\s+images?|historical\s+photographs?|photographs?|portraits?|headshots?|photos|photo|images|image|pictures|picture|pics|pic|wallpapers|wallpaper)\b/gi,
      ''
    )
    .replace(/[?!.,"'“”‘’]+$/g, '')
    .replace(/^["'“”‘’]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const RELATIONAL_ROLE_WORDS =
  '(?:wife|husband|spouse|partner|fiancee?|mother|mom|father|dad|son|daughter|brother|sister|parents?|children|kids?|ceo|founder|co-founder|president|owner|director)';

const RELATIONAL_SUBJECT_PATTERN = new RegExp(
  `(?:^|\\b)(?:.+?['’\`]?s?\\s+${RELATIONAL_ROLE_WORDS}|${RELATIONAL_ROLE_WORDS}\\s+of\\s+.+)(?:\\b|$)`,
  'i'
);

/**
 * Detects whether a subject phrase identifies a person via their relationship to another entity
 * (e.g., "Amitabh Bachchan wife", "Amitabh Bachchan's wife", "wife of Barack Obama").
 */
export function isRelationalEntityQuery(phrase: string): boolean {
  const cleaned = cleanExtractedSubject(phrase);
  if (!cleaned) return false;
  return RELATIONAL_SUBJECT_PATTERN.test(cleaned);
}

/**
 * Extracts the resolved concrete entity name from the assistant's grounded response
 * when the user asked a relational query such as "Amitabh Bachchan wife picture".
 */
export function extractResolvedRelationalEntity(
  rawPrompt: string,
  assistantContent?: string
): string | undefined {
  if (!assistantContent || !isRelationalEntityQuery(rawPrompt)) return undefined;
  const cleaned = assistantContent
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .trim();
  if (!cleaned) return undefined;

  // Pattern 1: Opening statement: "**Jaya Bachchan** (née Bhaduri) is the wife of..."
  const leadSentence = cleaned.split(/\n+/)[0] || cleaned.slice(0, 260);
  const leadMatch = leadSentence.match(
    new RegExp(
      `^(?:the\\s+answer\\s+is\\s+)?(?:\\*\\*|__)?([A-Z][A-Za-z.'-]+(?:\\s+[A-Z][A-Za-z.'-]+){1,3})(?:\\*\\*|__)?(?:\\s*\\([^)]{1,45}\\))?\\s+(?:is|was)\\s+(?:the\\s+|an?\\s+)?(?:current\\s+|former\\s+|late\\s+)?${RELATIONAL_ROLE_WORDS}\\b`,
      'i'
    )
  );
  if (leadMatch?.[1]) {
    const candidate = leadMatch[1].trim();
    if (!isNonVisualOrReferentialSubject(candidate)) return candidate;
  }

  // Pattern 2: "...'s wife is **Jaya Bachchan**" / "The wife of Amitabh Bachchan is **Jaya Bachchan**"
  const reverseMatch = cleaned.slice(0, 360).match(
    new RegExp(
      `\\b${RELATIONAL_ROLE_WORDS}(?:\\s+of\\s+[^.,:]{2,50})?\\s+(?:is|was)\\s+(?:\\*\\*|__)?([A-Z][A-Za-z.'-]+(?:\\s+[A-Z][A-Za-z.'-]+){1,3})(?:\\*\\*|__)?`,
      'i'
    )
  );
  if (reverseMatch?.[1]) {
    const candidate = reverseMatch[1].trim();
    if (!isNonVisualOrReferentialSubject(candidate)) return candidate;
  }

  // Pattern 3: Structured Quick Information bullet: "- **Full Name:** Jaya Bachchan"
  const bulletNameMatch = cleaned.match(
    /-\s*\*\*(?:Full\s+Name|Name|Spouse|Wife|Husband):\*\*\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/
  );
  if (bulletNameMatch?.[1]) {
    const candidate = bulletNameMatch[1].trim();
    if (!isNonVisualOrReferentialSubject(candidate)) return candidate;
  }

  return undefined;
}

/**
 * Returns true when the prompt is an explicit AI image-generation request
 * (e.g. "Generate an image of a futuristic city.") rather than an image search.
 */
export function isExplicitImageGenerationPrompt(rawPrompt: string): boolean {
  const text = String(rawPrompt || '').trim();
  if (!text) return false;
  if (/^\/(?:image|imagine|draw|paint|generate-image)\b/i.test(text)) return true;
  if (/^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:draw|paint|sketch|illustrate)\s+(?:me\s+)?(?:an?\s+|the\s+)?[a-z0-9]/i.test(text)) {
    return true;
  }
  return /\b(?:generate|create|make|draw|paint|sketch|render|illustrate|design|produce)\s+(?:me\s+)?(?:an?\s+|some\s+|the\s+)?(?:(?:realistic|photorealistic|cinematic|4k|2k|hd|high[\s-]resolution|digital|3d|anime|watercolor|oil|minimalist|futuristic|cute|beautiful|stunning|vibrant|dark|neon|custom|new|ai)\s+)*(?:image|picture|photo|photograph|illustration|artwork|drawing|painting|sketch|portrait|wallpaper|poster|logo|icon|avatar|graphic|scene|render|visual)\b/i.test(
    text
  );
}

/**
 * Checks whether a cleaned subject string is purely referential, possessive,
 * placeholder ("unknown character", "this character", "my favorite character"),
 * or contains no concrete searchable proper entity tokens.
 */
export function isNonVisualOrReferentialSubject(rawSubject: string): boolean {
  const cleaned = cleanExtractedSubject(rawSubject);
  const lower = cleaned.toLowerCase().trim();
  if (!lower || lower.length < 2) return true;

  if (REFERENTIAL_OR_NON_ENTITY_PHRASES.has(lower)) return true;

  // Reject leading possessive/deictic pronouns unless part of a known static entity
  if (/^(?:my|your|our|their|his|her|this|that|these|those)\s+/i.test(lower)) {
    return true;
  }

  // Reject explicit unknown/placeholder modifiers paired with generic nouns
  if (
    /\b(?:unknown|unidentified|unnamed|anonymous|random|mystery|unspecified|made[\s-]?up|imaginary)\b/i.test(
      lower
    )
  ) {
    return true;
  }

  // Check if ANY meaningful non-stopword token remains
  const normalized = normalizeSubjectKey(cleaned);
  const meaningfulTokens = normalized
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !GENERIC_STOPWORDS.has(token));

  return meaningfulTokens.length === 0;
}

/**
 * Extracts character name, optional franchise, and optional medium hint (e.g. "anime")
 * from prompts like:
 * - "Show me Leon's anime images" -> { baseName: "Leon", franchise: undefined, mediumHint: "anime" }
 * - "Show me Leon from Pokemon" -> { baseName: "Leon", franchise: "Pokemon" }
 * - "Leon S. Kennedy Resident Evil" -> { baseName: "Leon S. Kennedy", franchise: "Resident Evil" }
 */
export function extractCharacterAndFranchise(rawSubject: string): {
  baseName: string;
  franchise?: string;
  mediumHint?: string;
} {
  let working = cleanExtractedSubject(rawSubject);
  let franchise: string | undefined;
  let mediumHint: string | undefined;

  // 1. Explicit "X from Y" / "X in Y" / "X of Y" (where Y is a real franchise, not a generic medium)
  const fromMatch = working.match(/^(.+?)\s+(?:from|in)\s+(.+)$/i);
  if (fromMatch?.[1] && fromMatch?.[2]) {
    const left = fromMatch[1].trim();
    const right = fromMatch[2].replace(/^(?:the\s+)?(?:anime|manga|game|series|show|movie|film)\s+/i, '').trim();
    if (right && !MEDIUM_ONLY_MODIFIERS.has(right.toLowerCase()) && !isNonVisualOrReferentialSubject(right)) {
      working = left;
      franchise = right;
    } else if (right && MEDIUM_ONLY_MODIFIERS.has(right.toLowerCase())) {
      working = left;
      mediumHint = right.toLowerCase();
    }
  }

  // 2. Parenthetical franchise: "Leon (Resident Evil)" or "Leon (Pokemon)"
  if (!franchise) {
    const parenMatch = working.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch?.[1] && parenMatch?.[2]) {
      const candidateFranchise = parenMatch[2].trim();
      if (!MEDIUM_ONLY_MODIFIERS.has(candidateFranchise.toLowerCase())) {
        working = parenMatch[1].trim();
        franchise = candidateFranchise;
      } else {
        working = parenMatch[1].trim();
        mediumHint = candidateFranchise.toLowerCase();
      }
    }
  }

  // 3. Strip possessive medium phrases like "Leon's anime" or "Leon anime" (anime is a medium, NOT a franchise!)
  const possessiveMediumMatch = working.match(
    /^(.+?)['’`]?s?\s+(anime|manga|cartoon|comic|game|character|fanart|artwork|art|portrait|scene|scenes)$/i
  );
  if (possessiveMediumMatch?.[1] && possessiveMediumMatch?.[2]) {
    working = possessiveMediumMatch[1].replace(/['’`]s$/i, '').trim();
    mediumHint = possessiveMediumMatch[2].toLowerCase();
  }

  // Strip trailing possessive "'s" left over after image-word removal (e.g. "Leon's images" -> "Leon's")
  working = working.replace(/['’`]s$/i, '').trim();

  return {
    baseName: working,
    franchise,
    mediumHint,
  };
}

/**
 * Resolves and strictly validates source attribution for an individual image.
 * Never fabricates citations or defaults arbitrary images to Wikipedia.
 */
export function resolveVerifiedImageSource(
  sourceUrl?: string,
  declaredSourceName?: string
): VerifiedSourceAttribution {
  const trimmedUrl = String(sourceUrl || '').trim();
  if (!trimmedUrl) {
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname || '/';

  // Wikipedia article attribution must point to an actual /wiki/... article page
  if (host.endsWith('.wikipedia.org')) {
    if (pathname.startsWith('/wiki/') && pathname.length > '/wiki/'.length) {
      return { sourceName: 'Wikipedia', sourceUrl: parsed.toString(), sourceVerified: true };
    }
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  // Wikimedia Commons attribution must point to an actual File: or wiki page
  if (host === 'commons.wikimedia.org') {
    if (pathname.startsWith('/wiki/') && pathname.length > '/wiki/'.length) {
      return { sourceName: 'Wikimedia Commons', sourceUrl: parsed.toString(), sourceVerified: true };
    }
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  // TVMaze attribution must point to an actual character/people/show page
  if (host === 'www.tvmaze.com' || host === 'tvmaze.com') {
    if (pathname.length > 1) {
      return { sourceName: 'TVMaze', sourceUrl: parsed.toString(), sourceVerified: true };
    }
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  // Known authoritative domains (never label them as Wikipedia!)
  const KNOWN_HOST_LABELS: Record<string, string> = {
    'myanimelist.net': 'MyAnimeList',
    'anilist.co': 'AniList',
    'imdb.com': 'IMDb',
    'www.imdb.com': 'IMDb',
    'fandom.com': 'Fandom',
    'ign.com': 'IGN',
    'www.ign.com': 'IGN',
  };

  if (KNOWN_HOST_LABELS[host] && pathname.length > 1) {
    return {
      sourceName: KNOWN_HOST_LABELS[host],
      sourceUrl: parsed.toString(),
      sourceVerified: true,
    };
  }

  // Do NOT allow a non-Wikipedia URL to claim "Wikipedia" as its sourceName
  const cleanedDeclared = String(declaredSourceName || '').trim();
  if (/wikipedia|wikimedia/i.test(cleanedDeclared)) {
    return { sourceName: '', sourceUrl: '', sourceVerified: false };
  }

  if (pathname.length > 1 && host.includes('.')) {
    const cleanHost = host.replace(/^www\./, '');
    return {
      sourceName: cleanedDeclared || cleanHost,
      sourceUrl: parsed.toString(),
      sourceVerified: true,
    };
  }

  return { sourceName: '', sourceUrl: '', sourceVerified: false };
}

/**
 * Extracts ONLY the verified portraying actor when the assistant response
 * explicitly states that the queried fictional character is played/portrayed by that actor.
 * Never extracts unrelated proper nouns or co-stars mentioned elsewhere in the text.
 */
export function extractPortrayingActorForSubject(
  subject: string,
  assistantText?: string
): string | undefined {
  if (!assistantText || !subject) return undefined;
  const cleaned = assistantText
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ');

  const bulletActorMatch = cleaned.match(
    /-\s*\*\*Actor:\*\*\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})/
  );
  if (bulletActorMatch?.[1]) {
    return bulletActorMatch[1].trim();
  }

  const inlineActorMatch = cleaned.match(
    /\b(?:played|portrayed)\s+by\s+(?:veteran\s+)?(?:indian\s+|american\s+|british\s+)?(?:actor\s+|actress\s+)?\*?\*?([A-Z][a-z]+(?:\s+[A-Z][a-z.]+){1,2})\*?\*?/i
  );
  if (inlineActorMatch?.[1]) {
    return inlineActorMatch[1].trim();
  }

  return undefined;
}

/**
 * Resolves a raw subject string into a canonical VerifiedEntityProfile.
 * Distinguishes fictional characters from portraying actors, checks franchise
 * disambiguation, flags ambiguous single-word character names, and builds strict
 * relevance validation tokens.
 */
export function resolveVerifiedEntityProfile(
  rawSubject: string,
  inferredCategory: VisualSubjectCategory = 'person',
  assistantContent?: string,
  explicitFranchise?: string
): VerifiedEntityProfile {
  const extracted = extractCharacterAndFranchise(rawSubject);
  const cleanedSubject = extracted.baseName || cleanExtractedSubject(rawSubject);
  const franchise = (explicitFranchise || extracted.franchise || '').trim() || undefined;
  const normalized = normalizeSubjectKey(cleanedSubject);
  const normalizedFranchise = franchise ? normalizeSubjectKey(franchise) : '';
  const cacheKey = `${normalized}::${normalizedFranchise}::${inferredCategory}::${Boolean(assistantContent)}`;

  const cached = verifiedEntityCache.get(cacheKey);
  if (cached) return cached;

  // Reject empty or referential/placeholder subjects immediately
  if (!cleanedSubject || isNonVisualOrReferentialSubject(cleanedSubject)) {
    return {
      canonicalName: '',
      displayName: '',
      category: 'none',
      isFictionalCharacter: false,
      aliases: [],
      searchQueries: [],
      requiredTokens: [],
      disallowedTokens: [],
      verificationConfidence: 'unverified',
      needsClarification: true,
    };
  }

  // 1. Check static verified entity directory by exact alias or normalized canonical name
  for (const def of VERIFIED_ENTITY_DEFINITIONS) {
    const defNormalized = normalizeSubjectKey(def.canonicalName);
    const aliasMatched = def.aliases.some((alias) => normalizeSubjectKey(alias) === normalized);
    if (aliasMatched || defNormalized === normalized) {
      const profile: VerifiedEntityProfile = {
        canonicalName: def.canonicalName,
        displayName: def.displayName,
        category: def.category,
        isFictionalCharacter: def.isFictionalCharacter,
        franchise: franchise || def.franchise,
        franchiseTokens: [
          ...(def.franchiseTokens || []),
          ...(normalizedFranchise ? [normalizedFranchise] : []),
        ]
          .map((t) => normalizeSubjectKey(t))
          .filter(Boolean),
        portrayedBy: def.portrayedBy,
        aliases: [...def.aliases],
        searchQueries: [...def.searchQueries],
        requiredTokens: def.requiredTokens.map((t) => normalizeSubjectKey(t)).filter(Boolean),
        disallowedTokens: (def.disallowedTokens || []).map((t) => normalizeSubjectKey(t)).filter(Boolean),
        verificationConfidence: 'high',
        needsClarification: false,
      };
      verifiedEntityCache.set(cacheKey, profile);
      return profile;
    }
  }

  // 2. Dynamic entity resolution
  let category = inferredCategory;
  const lowerSub = cleanedSubject.toLowerCase();
  const fullContextLower = `${lowerSub} ${(franchise || '').toLowerCase()} ${(extracted.mediumHint || '').toLowerCase()}`;

  if (
    extracted.mediumHint === 'anime' ||
    extracted.mediumHint === 'manga' ||
    extracted.mediumHint === 'cartoon' ||
    extracted.mediumHint === 'character' ||
    Boolean(franchise)
  ) {
    category = 'character';
  } else if (
    /\b(naruto|goku|luffy|gojo|pikachu|iron man|spider-?man|batman|superman|jethalal|dayaben|bhide|shinchan|doraemon|harry potter|walter white|sherlock holmes|mr\.?\s*bean)\b/i.test(
      lowerSub
    )
  ) {
    category = 'character';
  } else if (
    /\b(movie|film|series|show|sitcom|anime|cartoon|season|episode|tmkoc|taarak mehta ka ooltah chashmah|breaking bad|inception|interstellar|one piece|oppenheimer)\b/i.test(
      lowerSub
    )
  ) {
    category = 'media';
  } else if (
    /\b(iphone|samsung|galaxy|pixel|macbook|ipad|playstation|xbox|tesla|cybertruck|ferrari|lamborghini|porsche|nvidia|apple|microsoft|google|sony|rolex)\b/i.test(
      lowerSub
    )
  ) {
    category = 'brand_product';
  } else if (
    /\b(tiger|lion|elephant|leopard|cheetah|peacock|eagle|falcon|whale|dolphin|shark|panda|koala|penguin|dinosaur|t-rex|dog|cat|bird|animal)\b/i.test(
      lowerSub
    )
  ) {
    category = 'animal_nature';
  } else if (
    /\b(taj mahal|eiffel tower|statue of liberty|colosseum|burj khalifa|mount everest|grand canyon|machu picchu|great wall|pyramids|temple|fort|palace|city|island|waterfall)\b/i.test(
      lowerSub
    )
  ) {
    category = 'landmark_location';
  }

  const portrayedBy = extractPortrayingActorForSubject(cleanedSubject, assistantContent);
  const isFictionalCharacter =
    category === 'character' ||
    Boolean(portrayedBy) ||
    Boolean(franchise) ||
    Boolean(extracted.mediumHint && ['anime', 'manga', 'cartoon', 'character'].includes(extracted.mediumHint));

  if (isFictionalCharacter && (category === 'person' || category === 'historical_object')) {
    category = 'character';
  }

  // 3. Ambiguity check:
  // A single-word person/character name (e.g., "Leon", "Alex", "Max", "Kai") without a surname,
  // known static canonical definition, portraying actor, or explicit franchise is ambiguous
  // across multiple franchises, people, films, and places. Require clarification instead of guessing!
  const meaningfulNameTokens = normalized
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !GENERIC_STOPWORDS.has(t));

  const isSingleWordPersonOrCharacter =
    meaningfulNameTokens.length === 1 &&
    (category === 'person' || category === 'character' || category === 'historical_object') &&
    !franchise &&
    !portrayedBy;

  const needsClarification = isSingleWordPersonOrCharacter;
  const verificationConfidence: EntityVerificationConfidence = needsClarification
    ? 'ambiguous'
    : franchise || portrayedBy || meaningfulNameTokens.length >= 2
      ? 'high'
      : 'medium';

  const franchiseTokens = normalizedFranchise ? [normalizedFranchise] : [];
  const searchQueries: string[] = [];
  if (franchise) {
    searchQueries.push(`${cleanedSubject} ${franchise}`);
    if (isFictionalCharacter) {
      searchQueries.push(`${cleanedSubject} ${franchise} character`);
    }
  } else {
    searchQueries.push(cleanedSubject);
  }
  if (portrayedBy && normalizeSubjectKey(portrayedBy) !== normalized) {
    searchQueries.push(portrayedBy);
  }

  const requiredTokens: string[] = [];
  if (franchise) {
    requiredTokens.push(`${normalized} ${normalizedFranchise}`.trim());
  }
  if (normalized) {
    requiredTokens.push(normalized);
  }
  if (portrayedBy) {
    const actorNorm = normalizeSubjectKey(portrayedBy);
    if (actorNorm && !requiredTokens.includes(actorNorm)) {
      requiredTokens.push(actorNorm);
    }
  }

  const displayName = franchise ? `${cleanedSubject} (${franchise})` : cleanedSubject;

  const isRelationalLookup = isRelationalEntityQuery(cleanedSubject);

  const profile: VerifiedEntityProfile = {
    canonicalName: cleanedSubject,
    displayName,
    category,
    isFictionalCharacter,
    franchise,
    franchiseTokens,
    portrayedBy,
    aliases: [cleanedSubject],
    searchQueries,
    requiredTokens: requiredTokens.filter(Boolean),
    disallowedTokens: [],
    verificationConfidence,
    needsClarification,
    ...(isRelationalLookup ? { isRelationalLookup: true } : {}),
  };

  // Preserve unused fullContextLower lint safety
  void fullContextLower;

  if (verifiedEntityCache.size >= MAX_VISUAL_CACHE_ENTRIES) {
    const oldest = verifiedEntityCache.keys().next().value;
    if (oldest) verifiedEntityCache.delete(oldest);
  }
  verifiedEntityCache.set(cacheKey, profile);
  return profile;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  const regex = new RegExp(`(?:^|\\b)${escapeRegExp(phrase)}(?:\\b|$)`, 'i');
  return regex.test(haystack);
}

/**
 * Computes a deterministic 0–100 semantic relevance score for a candidate image
 * against a VerifiedEntityProfile. Rejects unrelated posters, advertisements,
 * disambiguation pages, cities/films when searching characters, and co-stars.
 */
export function scoreImageRelevanceToEntity(
  image: Pick<
    VisualAnswerImage,
    'url' | 'thumbnailUrl' | 'title' | 'caption' | 'subject' | 'width' | 'height'
  >,
  entity: VerifiedEntityProfile | string
): number {
  if (!image || !isValidPhotoUrl(image.url) || !isValidPhotoUrl(image.thumbnailUrl || image.url)) {
    return 0;
  }

  const profile: VerifiedEntityProfile =
    typeof entity === 'string' ? resolveVerifiedEntityProfile(entity) : entity;

  // Never accept images for unverified or ambiguous entities needing clarification
  if (
    !profile.canonicalName ||
    profile.category === 'none' ||
    profile.needsClarification ||
    profile.verificationConfidence === 'ambiguous' ||
    profile.verificationConfidence === 'unverified'
  ) {
    return 0;
  }

  // Reject tiny thumbnails or extreme banner/strip aspect ratios
  if (image.width && image.height) {
    if (image.width < 120 || image.height < 120) return 0;
    const ratio = image.width / image.height;
    if (ratio > 2.6 || ratio < 0.35) return 0;
  }

  const rawTitle = String(image.title || '');
  const rawCaption = String(image.caption || '');
  const rawCombined = `${rawTitle} ${rawCaption}`;

  // Reject Wikipedia disambiguation, list, filmography, awards, template, or category pages
  if (
    /\b(disambiguation|list of|filmography|awards and nominations|category:|template:|portal:|episodes of|bibliography of|discography of|electoral history of)\b/i.test(
      rawTitle
    )
  ) {
    return 0;
  }

  // Reject unrelated movie posters, ads, cities/provinces, relatives of the target, stadiums, or non-photo illustrations when searching a person/character
  if (profile.category === 'person' || profile.category === 'character') {
    if (IRRELEVANT_POSTER_OR_AD_PATTERNS.some((pattern) => pattern.test(rawCombined))) {
      return 0;
    }
    if (
      /\b(premiership of|presidency of|governorship of|cabinet of|ministry of|assassination of|death of|funeral of|statue of|memorial|stadium|airport|bridge|expressway|museum|caricature|cartoon|pencil drawing|sketch of)\b/i.test(
        rawCombined
      )
    ) {
      return 0;
    }
    // Reject images of a relative OF the canonical entity (e.g., "Jashodaben, wife of Narendra Modi" when searching "Narendra Modi"),
    // while ALLOWING biographies of the target person themselves (e.g., "Jaya Bachchan — Indian actress, wife of Amitabh Bachchan").
    const canonicalEscaped = escapeRegExp(profile.canonicalName);
    const relativeOfTargetRegex = new RegExp(
      `\\b(?:wife|spouse|husband|widow|mother|father|son|daughter|brother|sister|family)\\s+of\\s+(?:the\\s+)?${canonicalEscaped}\\b`,
      'i'
    );
    if (relativeOfTargetRegex.test(rawCombined)) {
      return 0;
    }
    const normalizedTitleForRel = normalizeSubjectKey(rawTitle);
    const normalizedCanonicalForRel = normalizeSubjectKey(profile.canonicalName);
    const titleIsCanonical =
      normalizedTitleForRel === normalizedCanonicalForRel ||
      normalizedTitleForRel.startsWith(`${normalizedCanonicalForRel} `);
    if (
      !titleIsCanonical &&
      /\b(wife of|spouse of|husband of|widow of|mother of|father of|son of|daughter of|brother of|sister of|family of)\b/i.test(
        rawCombined
      )
    ) {
      return 0;
    }
  }

  const decodedFileKey = canonicalImageKey(image.url)
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_-]+/g, ' ');

  const normalizedTitle = normalizeSubjectKey(rawTitle);
  const normalizedCaption = normalizeSubjectKey(rawCaption);
  const normalizedFilename = normalizeSubjectKey(decodedFileKey);
  const normalizedCanonical = normalizeSubjectKey(profile.canonicalName);

  // Strict Person Identity Prefix Guard:
  // Reject titles where another person's given name precedes the canonical name (e.g. "Jashodaben Narendra Modi" for "Narendra Modi")
  if (
    profile.category === 'person' &&
    normalizedCanonical.split(/\s+/).length >= 2 &&
    normalizedTitle.includes(normalizedCanonical) &&
    normalizedTitle !== normalizedCanonical
  ) {
    const idx = normalizedTitle.indexOf(normalizedCanonical);
    if (idx > 0) {
      const prefixWords = normalizedTitle
        .slice(0, idx)
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const ALLOWED_PERSON_TITLE_PREFIX_WORDS = new Set([
        'prime',
        'minister',
        'pm',
        'president',
        'vice',
        'chief',
        'governor',
        'senator',
        'chancellor',
        'secretary',
        'general',
        'king',
        'queen',
        'prince',
        'princess',
        'emperor',
        'dr',
        'doctor',
        'prof',
        'professor',
        'shri',
        'smt',
        'sir',
        'dame',
        'lord',
        'lady',
        'mr',
        'mrs',
        'ms',
        'miss',
        'saint',
        'st',
        'actor',
        'actress',
        'director',
        'captain',
        'coach',
        'official',
        'portrait',
        'photo',
        'photograph',
        'picture',
        'image',
        'file',
        'of',
        'the',
        'indian',
        'american',
        'british',
        'honourable',
        'honorable',
        'he',
        'his',
        'excellency',
      ]);
      // If a single capitalized given-name token immediately precedes the canonical full name and isn't an honorific/photo prefix, reject it
      const hasAlienGivenNamePrefix =
        prefixWords.length <= 2 &&
        prefixWords.some((w) => !ALLOWED_PERSON_TITLE_PREFIX_WORDS.has(w) && !/^\d+$/.test(w));
      if (hasAlienGivenNamePrefix) {
        return 0;
      }
    }
  }

  const primaryMetadata = `${normalizedTitle} | ${normalizedFilename}`;
  const combinedMetadata = `${normalizedTitle} | ${normalizedCaption} | ${normalizedFilename}`;

  // 1. Disallowed tokens (co-stars, relatives, unrelated celebrities, conflicting characters)
  if (profile.disallowedTokens && profile.disallowedTokens.length > 0) {
    const hasDisallowed = profile.disallowedTokens.some(
      (badToken) => badToken.length >= 4 && containsWholePhrase(combinedMetadata, badToken)
    );
    if (hasDisallowed) {
      return 0;
    }
  }

  // Extract meaningful required tokens (filtering out generic stopwords)
  const validRequiredPhrases = profile.requiredTokens
    .map((phrase) =>
      phrase
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !GENERIC_STOPWORDS.has(w))
        .join(' ')
    )
    .filter(Boolean);

  if (validRequiredPhrases.length === 0) {
    return 0;
  }

  let score = 0;
  let hasPrimaryIdentityMatch = false;

  // 2. Exact phrase match in title or filename (strongest signal)
  if (normalizedTitle === normalizedCanonical || normalizedFilename === normalizedCanonical) {
    score = 94;
    hasPrimaryIdentityMatch = true;
  }
  for (const phrase of validRequiredPhrases) {
    if (containsWholePhrase(primaryMetadata, phrase)) {
      score = Math.max(score, 80);
      hasPrimaryIdentityMatch = true;
    } else if (profile.category !== 'person' && containsWholePhrase(normalizedCaption, phrase)) {
      score = Math.max(score, 62);
      hasPrimaryIdentityMatch = true;
    }
  }

  // 3. Token-level validation for multi-word entity names (e.g. "Virat Kohli", "Apollo 11 Moon Landing")
  if (!hasPrimaryIdentityMatch) {
    for (const phrase of validRequiredPhrases) {
      const words = phrase
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !GENERIC_STOPWORDS.has(w));
      if (words.length === 0) continue;

      if (words.length === 1) {
        if (containsWholePhrase(primaryMetadata, words[0])) {
          score = Math.max(score, 60);
          hasPrimaryIdentityMatch = true;
        }
      } else {
        const matchedPrimary = words.filter((w) => containsWholePhrase(primaryMetadata, w));
        const matchedAll = words.filter((w) => containsWholePhrase(combinedMetadata, w));

        if (matchedPrimary.length === words.length) {
          score = Math.max(score, 74);
          hasPrimaryIdentityMatch = true;
        } else if (profile.category !== 'person' && matchedAll.length === words.length) {
          score = Math.max(score, 64);
          hasPrimaryIdentityMatch = true;
        } else if (words.length >= 3 && matchedPrimary.length >= 2) {
          score = Math.max(score, 60);
          hasPrimaryIdentityMatch = true;
        }
      }
    }
  }

  if (!hasPrimaryIdentityMatch) {
    return 0;
  }

  // 4. Franchise corroboration for fictional characters with an explicit franchise
  if (
    profile.isFictionalCharacter &&
    profile.franchiseTokens &&
    profile.franchiseTokens.length > 0
  ) {
    const franchiseMatched = profile.franchiseTokens.some((ft) =>
      containsWholePhrase(combinedMetadata, ft)
    );
    const portrayedByMatched =
      Boolean(profile.portrayedBy) &&
      containsWholePhrase(combinedMetadata, normalizeSubjectKey(profile.portrayedBy || ''));
    const canonicalWords = normalizeSubjectKey(profile.canonicalName)
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !GENERIC_STOPWORDS.has(w));

    if (franchiseMatched || portrayedByMatched) {
      score = Math.min(100, score + 18);
    } else if (canonicalWords.length <= 1) {
      // Single-word character name with an explicit franchise (e.g. "Leon" from "Pokemon"):
      // MUST corroborate the franchise in metadata so we never substitute a different Leon!
      return 0;
    }
  }

  return Math.min(100, Math.max(0, Math.round(score)));
}

/**
 * Validates whether a candidate image actually depicts the requested verified entity
 * with high semantic relevance (>= MIN_IMAGE_RELEVANCE_SCORE).
 */
export function isImageRelevantToEntity(
  image: Pick<
    VisualAnswerImage,
    'url' | 'thumbnailUrl' | 'title' | 'caption' | 'subject' | 'width' | 'height'
  >,
  entity: VerifiedEntityProfile | string
): boolean {
  return scoreImageRelevanceToEntity(image, entity) >= MIN_IMAGE_RELEVANCE_SCORE;
}

export function detectVisualSubjectQuery(
  prompt: string,
  assistantContent?: string,
  previousTurnSubjects: string[] = []
): VisualSubjectDetection {
  const rawPrompt = String(prompt || '')
    .replace(/\[IMAGE_DATA_URL:[^\]]+\]\s*/gi, '')
    .replace(/\[Attached[^\]]*\]\s*/gi, '')
    .replace(/^\[MODE:[^\]]*\]\s*/i, '')
    .replace(/^\[Think Harder[^\]]*\]\s*/i, '')
    .trim();

  if (!rawPrompt || rawPrompt.length < 2 || rawPrompt.length > 260) {
    return {
      shouldDisplayImages: false,
      category: 'none',
      primarySubject: '',
      subjects: [],
      searchQueries: [],
      isComparison: false,
      reason: 'Empty or long complex prompt',
    };
  }

  for (const pattern of NON_VISUAL_PATTERNS) {
    if (pattern.test(rawPrompt)) {
      return {
        shouldDisplayImages: false,
        category: 'none',
        primarySubject: '',
        needsClarification: /\b(this character|that character|unknown character)\b/i.test(rawPrompt),
        verificationConfidence: 'unverified',
        subjects: [],
        searchQueries: [],
        isComparison: false,
        reason: 'Conversational, personal, referential, unknown, or utility prompt',
      };
    }
  }

  // If the assistant response itself is asking for clarification or stating the entity is unknown,
  // suppress visual references immediately so we never display guessed imagery.
  if (
    assistantContent &&
    ASSISTANT_CLARIFICATION_OR_UNKNOWN_PATTERNS.some((p) => p.test(assistantContent))
  ) {
    return {
      shouldDisplayImages: false,
      category: 'none',
      primarySubject: '',
      needsClarification: true,
      verificationConfidence: 'ambiguous',
      subjects: [],
      searchQueries: [],
      isComparison: false,
      reason: 'Assistant response requested clarification or indicated unverified entity',
    };
  }

  // Explicit AI image-generation requests must invoke image generation, never web image search.
  if (isExplicitImageGenerationPrompt(rawPrompt)) {
    return {
      shouldDisplayImages: false,
      category: 'none',
      primarySubject: '',
      explicitPhotoRequest: false,
      needsClarification: false,
      verificationConfidence: 'unverified',
      subjects: [],
      searchQueries: [],
      isComparison: false,
      reason: 'Image generation request routed to generation pipeline instead of image search',
    };
  }

  const explicitPhotoRequest =
    /\b(photo|photos|photograph|photographs|image|images|picture|pictures|pic|pics|portrait|portraits|headshot|headshots|profile\s+picture|profile\s+photo|celebrity\s+photos?|actor\s+images?|historical\s+photographs?|look like|looks like|show me)\b/i.test(
      rawPrompt
    );

  // 1. Check for Comparison Queries ("X vs Y", "Compare X and Y", "Difference between X and Y")
  const vsMatch = rawPrompt.match(
    /^(?:compare\s+|difference\s+between\s+)?(.+?)\s+(?:vs\.?|versus|or|and)\s+(.+?)[?!.]*$/i
  );
  if (vsMatch && /\b(vs\.?|versus|compare|difference between)\b/i.test(rawPrompt)) {
    const left = cleanExtractedSubject(vsMatch[1]);
    const right = cleanExtractedSubject(vsMatch[2]);
    if (
      left.length >= 2 &&
      right.length >= 2 &&
      left.split(/\s+/).length <= 5 &&
      right.split(/\s+/).length <= 5 &&
      !isNonVisualOrReferentialSubject(left) &&
      !isNonVisualOrReferentialSubject(right)
    ) {
      const leftProfile = resolveVerifiedEntityProfile(left);
      const rightProfile = resolveVerifiedEntityProfile(right);
      if (!leftProfile.needsClarification && !rightProfile.needsClarification) {
        const subjects = [leftProfile.canonicalName, rightProfile.canonicalName];
        return {
          shouldDisplayImages: true,
          category: 'comparison',
          primarySubject: `${left} vs ${right}`,
          explicitPhotoRequest,
          verificationConfidence: 'high',
          needsClarification: false,
          subjects,
          searchQueries: subjects,
          isComparison: true,
          reason: 'Comparison between verified visual subjects',
        };
      }
    }
  }

  // 2. Check for "Who is / Who's / What is / Tell me about / Where is / Show me" entity patterns
  const whoMatch = rawPrompt.match(
    /^(?:who\s+(?:is|was|are|were)|who'?s|tell\s+me\s+about|do\s+you\s+know\s+(?:who|about)?|biography\s+of|profile\s+of|information\s+about|info\s+on)\s+(.+?)[?!.]*$/i
  );
  const whatWhereMatch = rawPrompt.match(
    /^(?:what\s+(?:is|was|are|were)|what'?s|where\s+(?:is|are)|show\s+me|find\s+me|describe)\s+(.+?)[?!.]*$/i
  );

  let rawCandidatePhrase = '';
  let inferredCategory: VisualSubjectCategory = 'none';

  if (whoMatch?.[1]) {
    rawCandidatePhrase = whoMatch[1].trim();
    inferredCategory = 'person';
  } else if (whatWhereMatch?.[1]) {
    const candidate = cleanExtractedSubject(whatWhereMatch[1]);
    const isAbstractConcept =
      /\b(meaning|definition|difference|concept|recursion|polymorphism|closure|promises|async|await|inflation|democracy|philosophy|gravity|photosynthesis|mitosis|entropy|algorithm|database|latency|throughput|api|rest|graphql|oauth|jwt|cors|docker|kubernetes)\b/i.test(
        candidate
      );
    if (!isAbstractConcept && candidate.split(/\s+/).length <= 7) {
      rawCandidatePhrase = whatWhereMatch[1].trim();
      inferredCategory = /where\s+/i.test(rawPrompt)
        ? 'landmark_location'
        : /^show\s+me\b/i.test(rawPrompt)
          ? 'person'
          : 'historical_object';
    }
  } else {
    // Short direct entity name query (e.g. "Jethalal", "Virat Kohli", "Taj Mahal", "Naruto Uzumaki", "iPhone 16 Pro")
    const cleanedDirect = cleanExtractedSubject(rawPrompt);
    const wordCount = cleanedDirect.split(/\s+/).filter(Boolean).length;
    const looksLikeQuestionWithoutEntity =
      /^(why|how|when|can|could|should|would|will|did|does|do|is|are)\b/i.test(rawPrompt);
    if (
      !looksLikeQuestionWithoutEntity &&
      wordCount >= 1 &&
      wordCount <= 5 &&
      cleanedDirect.length >= 3
    ) {
      const normalized = normalizeSubjectKey(cleanedDirect);
      const isKnownEntity = VERIFIED_ENTITY_DEFINITIONS.some(
        (d) =>
          normalizeSubjectKey(d.canonicalName) === normalized ||
          d.aliases.some((a) => normalizeSubjectKey(a) === normalized)
      );
      const hasCapitalizedWords = /^[A-Z]/.test(cleanedDirect.trim());
      if (isKnownEntity || hasCapitalizedWords || explicitPhotoRequest) {
        rawCandidatePhrase = rawPrompt;
        inferredCategory = 'person';
      }
    }
  }

  const candidateSubject = cleanExtractedSubject(rawCandidatePhrase);
  if (!candidateSubject || isNonVisualOrReferentialSubject(rawCandidatePhrase) || isNonVisualOrReferentialSubject(candidateSubject)) {
    return {
      shouldDisplayImages: false,
      category: 'none',
      primarySubject: '',
      explicitPhotoRequest,
      needsClarification: false,
      verificationConfidence: 'unverified',
      subjects: [],
      searchQueries: [],
      isComparison: false,
      reason: 'No concrete visual entity detected in prompt',
    };
  }

  // Relational entity queries (e.g., "Who is Amitabh Bachchan's wife?" vs "Amitabh Bachchan wife picture"):
  // - Without an explicit image-search intent, return a normal textual answer (no unsolicited gallery).
  // - With an explicit image-search intent, resolve the target entity from assistantContent (e.g. "Jaya Bachchan")
  //   or search using the relational query so Wikipedia resolves the target person accurately.
  const isRelationalQuery = isRelationalEntityQuery(candidateSubject);
  if (isRelationalQuery && !explicitPhotoRequest) {
    return {
      shouldDisplayImages: false,
      category: 'none',
      primarySubject: '',
      explicitPhotoRequest: false,
      needsClarification: false,
      verificationConfidence: 'high',
      subjects: [],
      searchQueries: [],
      isComparison: false,
      isRelationalQuery: true,
      reason: 'Relational factual question without explicit image request',
    };
  }

  const resolvedRelationalEntity = isRelationalQuery
    ? extractResolvedRelationalEntity(rawPrompt, assistantContent)
    : undefined;

  const entityProfile = resolveVerifiedEntityProfile(
    resolvedRelationalEntity || rawCandidatePhrase,
    inferredCategory,
    assistantContent
  );

  // Ambiguous entity (e.g., single-word name like "Leon" without franchise/surname) -> do NOT display guessed images!
  if (
    entityProfile.needsClarification ||
    entityProfile.verificationConfidence === 'ambiguous' ||
    entityProfile.verificationConfidence === 'unverified' ||
    !entityProfile.canonicalName
  ) {
    return {
      shouldDisplayImages: false,
      category: entityProfile.category,
      primarySubject: entityProfile.canonicalName || candidateSubject,
      canonicalEntity: entityProfile.canonicalName || undefined,
      franchise: entityProfile.franchise,
      portrayedBy: entityProfile.portrayedBy,
      isFictionalCharacter: entityProfile.isFictionalCharacter,
      explicitPhotoRequest,
      needsClarification: true,
      verificationConfidence: entityProfile.verificationConfidence,
      subjects: [],
      searchQueries: [],
      isComparison: false,
      reason: 'Ambiguous or unverified entity identity — clarification required before showing images',
      entityProfile,
    };
  }

  // Follow-up suppression: if this subject was already displayed earlier in the conversation
  // and the user didn't explicitly ask for photos/images, skip repeating the gallery.
  const normalizedPrimary = normalizeSubjectKey(entityProfile.canonicalName);
  const normalizedCanonical = normalizeSubjectKey(entityProfile.canonicalName);
  const normalizedFullPrompt = normalizeSubjectKey(rawPrompt);
  const previousKeys = new Set<string>();
  for (const prevRaw of previousTurnSubjects) {
    const prevNorm = normalizeSubjectKey(prevRaw);
    if (!prevNorm) continue;
    previousKeys.add(prevNorm);
    const prevProfile = resolveVerifiedEntityProfile(prevRaw);
    if (prevProfile.canonicalName) {
      previousKeys.add(normalizeSubjectKey(prevProfile.canonicalName));
    }
    if (prevProfile.portrayedBy) {
      previousKeys.add(normalizeSubjectKey(prevProfile.portrayedBy));
    }
    for (const alias of prevProfile.aliases) {
      const normAlias = normalizeSubjectKey(alias);
      if (normAlias.length >= 4) {
        previousKeys.add(normAlias);
      }
    }
  }
  const previousNormalized = Array.from(previousKeys).filter(Boolean);
  const matchesPreviousSubject = previousNormalized.some((prev) => {
    if (prev === normalizedPrimary || prev === normalizedCanonical) return true;
    if (prev.length < 4) return false;
    const escaped = prev.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tokenRegex = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`);
    return (
      tokenRegex.test(normalizedPrimary) ||
      tokenRegex.test(normalizedCanonical) ||
      tokenRegex.test(normalizedFullPrompt)
    );
  });

  if (!explicitPhotoRequest && normalizedPrimary && matchesPreviousSubject) {
    return {
      shouldDisplayImages: false,
      category: entityProfile.category,
      primarySubject: entityProfile.canonicalName,
      canonicalEntity: entityProfile.canonicalName,
      franchise: entityProfile.franchise,
      portrayedBy: entityProfile.portrayedBy,
      isFictionalCharacter: entityProfile.isFictionalCharacter,
      explicitPhotoRequest,
      needsClarification: false,
      verificationConfidence: entityProfile.verificationConfidence,
      subjects: [entityProfile.canonicalName],
      searchQueries: [],
      isComparison: false,
      reason: 'Follow-up on already displayed subject',
      entityProfile,
    };
  }

  return {
    shouldDisplayImages: true,
    category: entityProfile.category,
    primarySubject: entityProfile.canonicalName,
    canonicalEntity: entityProfile.canonicalName,
    franchise: entityProfile.franchise,
    portrayedBy: entityProfile.portrayedBy,
    isFictionalCharacter: entityProfile.isFictionalCharacter,
    explicitPhotoRequest,
    needsClarification: false,
    verificationConfidence: entityProfile.verificationConfidence,
    subjects: [entityProfile.canonicalName],
    searchQueries: entityProfile.searchQueries.slice(0, 4),
    isComparison: false,
    isRelationalQuery,
    reason: `Detected verified visual entity (${entityProfile.category}): ${entityProfile.displayName}`,
    entityProfile,
  };
}

export function isValidPhotoUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  if (!/^https?:\/\//i.test(url)) return false;
  for (const pattern of UNWANTED_IMAGE_FILENAME_PATTERNS) {
    if (pattern.test(url)) return false;
  }
  return true;
}

export const isValidVisualImageUrl = isValidPhotoUrl;

export function canonicalImageKey(url: string): string {
  try {
    const parsed = new URL(url);
    const pathParts = parsed.pathname.split('/').filter(Boolean);
    const lastPart = decodeURIComponent(pathParts[pathParts.length - 1] || '')
      .replace(/^\d+px-/i, '')
      .toLowerCase();
    return lastPart || parsed.pathname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export function deduplicateVisualImages(
  images: VisualAnswerImage[],
  maxImages = 4,
  entityContext?: VerifiedEntityProfile | string
): VisualAnswerImage[] {
  const unique: VisualAnswerImage[] = [];
  const seenKeys = new Set<string>();
  const seenNormalizedTitles = new Set<string>();

  for (const img of images) {
    if (!img || !isValidPhotoUrl(img.url) || !isValidPhotoUrl(img.thumbnailUrl || img.url)) {
      continue;
    }
    let score = img.relevanceScore;
    if (entityContext) {
      score = scoreImageRelevanceToEntity(img, entityContext);
      if (score < MIN_IMAGE_RELEVANCE_SCORE) {
        continue;
      }
    }
    const key = canonicalImageKey(img.url);
    if (seenKeys.has(key)) continue;

    // Also guard against identical file URLs served from different CDN paths
    const cleanFilename = key.replace(/\.[a-z0-9]+$/i, '');
    if (cleanFilename.length >= 8 && seenNormalizedTitles.has(cleanFilename)) continue;

    seenKeys.add(key);
    if (cleanFilename.length >= 8) {
      seenNormalizedTitles.add(cleanFilename);
    }

    const verifiedSource = resolveVerifiedImageSource(img.sourceUrl, img.sourceName);
    unique.push({
      ...img,
      sourceUrl: verifiedSource.sourceUrl,
      sourceName: verifiedSource.sourceName,
      sourceVerified: verifiedSource.sourceVerified,
      relevanceScore: score,
    });
    if (unique.length >= maxImages) break;
  }
  return unique;
}

function buildWikimediaFileSourceUrl(fullImageUrl: string, itemTitle?: string, fallbackArticleUrl?: string): {
  sourceUrl: string;
  sourceName: string;
} {
  const isCommonsAsset = /upload\.wikimedia\.org\/wikipedia\/commons\//i.test(fullImageUrl);
  if (isCommonsAsset) {
    const rawFile = itemTitle?.replace(/^File:/i, '').trim() || canonicalImageKey(fullImageUrl);
    if (rawFile) {
      return {
        sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(rawFile.replace(/\s+/g, '_'))}`,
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

async function fetchVerifiedWikipediaAndCommonsImages(
  query: string,
  entityProfile: VerifiedEntityProfile,
  subjectLabel: string,
  signal?: AbortSignal
): Promise<VisualAnswerImage[]> {
  if (entityProfile.needsClarification || !entityProfile.canonicalName) {
    return [];
  }

  const results: VisualAnswerImage[] = [];
  const seenKeys = new Set<string>();

  const addVerifiedCandidate = (img: VisualAnswerImage) => {
    if (!isValidPhotoUrl(img.url) || !isValidPhotoUrl(img.thumbnailUrl)) return;
    if (img.width && img.height && (img.width < 120 || img.height < 120)) return;
    const score = scoreImageRelevanceToEntity(img, entityProfile);
    if (score < MIN_IMAGE_RELEVANCE_SCORE) return;
    const key = canonicalImageKey(img.url);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const verifiedSource = resolveVerifiedImageSource(img.sourceUrl, img.sourceName);
    results.push({
      ...img,
      sourceUrl: verifiedSource.sourceUrl,
      sourceName: verifiedSource.sourceName,
      sourceVerified: verifiedSource.sourceVerified,
      relevanceScore: score,
    });
  };

  try {
    // 1. Search Wikipedia pages with PageImages
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(
      query
    )}&gsrlimit=5&prop=pageimages|info|description&inprop=url&pithumbsize=720`;

    const res = await fetch(searchUrl, {
      signal: signal || AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data: any = await res.json();
      const pages = data?.query?.pages ? Object.values(data.query.pages) : [];
      pages.sort((a: any, b: any) => (a?.index ?? 99) - (b?.index ?? 99));

      const verifiedPages: any[] = [];
      const allowedPageTitles = new Set<string>(
        [
          entityProfile.canonicalName,
          entityProfile.displayName,
          entityProfile.portrayedBy || '',
          query,
          ...(entityProfile.searchQueries || []),
          ...(entityProfile.requiredTokens || []),
        ]
          .map((t) => normalizeSubjectKey(t))
          .filter(Boolean)
      );

      let activeProfile = entityProfile;

      // For unresolved relational queries (e.g., "Amitabh Bachchan wife" when assistantContent wasn't available yet),
      // adopt the top concrete Wikipedia person page title (e.g., "Jaya Bachchan") so verified portraits pass scoring.
      if (entityProfile.isRelationalLookup && pages.length > 0) {
        const firstPage: any = pages.find((p: any) => {
          const title = String(p?.title || '').trim();
          const normTitle = normalizeSubjectKey(title);
          return (
            title &&
            !/\b(disambiguation|list of|family|filmography)\b/i.test(title) &&
            normTitle !== normalizeSubjectKey(entityProfile.canonicalName.replace(/\b(wife|husband|spouse|mother|father|son|daughter)\b/gi, ''))
          );
        });
        if (firstPage?.title) {
          const cleanTitle = String(firstPage.title).replace(/\s*\([^)]*\)\s*$/g, '').trim();
          const promoted = resolveVerifiedEntityProfile(cleanTitle, 'person');
          if (!promoted.needsClarification && promoted.canonicalName) {
            activeProfile = promoted;
            allowedPageTitles.add(normalizeSubjectKey(promoted.canonicalName));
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

        // Strip parenthetical qualifiers like "(politician)" or "(character)" when checking Wikipedia article title identity
        const strippedPageTitle = normalizeSubjectKey(
          pageTitle.replace(/\s*\([^)]*\)\s*$/g, '')
        );
        if (
          activeProfile.category === 'person' &&
          strippedPageTitle &&
          !allowedPageTitles.has(strippedPageTitle)
        ) {
          continue;
        }

        // Verify the Wikipedia article itself matches the requested entity (not a random film/city/disambiguation/relative)
        const candidatePageImg: VisualAnswerImage = {
          id: `wiki_pi_${page.pageid || pageTitle}`,
          url: thumbUrl || 'https://upload.wikimedia.org/valid.jpg',
          thumbnailUrl: thumbUrl || 'https://upload.wikimedia.org/valid.jpg',
          title: pageTitle,
          caption: pageDesc ? `${pageTitle} — ${pageDesc}` : pageTitle,
          sourceUrl: pageUrl,
          sourceName: 'Wikipedia',
          sourceVerified: true,
          subject: activeProfile.displayName || subjectLabel,
          franchise: activeProfile.franchise,
          width: page?.thumbnail?.width,
          height: page?.thumbnail?.height,
        };

        if (scoreImageRelevanceToEntity(candidatePageImg, activeProfile) < MIN_IMAGE_RELEVANCE_SCORE) {
          continue;
        }

        verifiedPages.push(page);
        if (thumbUrl && isValidPhotoUrl(thumbUrl)) {
          const score = scoreImageRelevanceToEntity({ ...candidatePageImg, url: thumbUrl, thumbnailUrl: thumbUrl }, activeProfile);
          if (score >= MIN_IMAGE_RELEVANCE_SCORE) {
            const key = canonicalImageKey(thumbUrl);
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              const verifiedSource = resolveVerifiedImageSource(candidatePageImg.sourceUrl, candidatePageImg.sourceName);
              results.push({
                ...candidatePageImg,
                url: thumbUrl,
                thumbnailUrl: thumbUrl,
                sourceUrl: verifiedSource.sourceUrl,
                sourceName: verifiedSource.sourceName,
                sourceVerified: verifiedSource.sourceVerified,
                relevanceScore: score,
              });
            }
          }
        }
      }

      // 2. Only inspect media-list of a verified Wikipedia article about the entity itself
      const topVerifiedPage: any = verifiedPages[0];
      if (topVerifiedPage?.title && results.length < 3) {
        const encodedTitle = encodeURIComponent(String(topVerifiedPage.title).replace(/\s+/g, '_'));
        const articleUrl = String(
          topVerifiedPage.fullurl || `https://en.wikipedia.org/wiki/${encodedTitle}`
        );
        const mediaRes = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/media-list/${encodedTitle}`,
          { signal: signal || AbortSignal.timeout(4000) }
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
            // Do NOT fall back to topVerifiedPage.title — validate the image's own title/caption!
            const captionText = String(item?.caption?.text || '').trim();
            const sourceMeta = buildWikimediaFileSourceUrl(fullUrl, rawFileTitle, articleUrl);

            const mediaCandidate: VisualAnswerImage = {
              id: `wiki_media_${canonicalImageKey(fullUrl)}`,
              url: fullUrl,
              thumbnailUrl: fullUrl,
              title: itemTitle,
              caption: (captionText || itemTitle).slice(0, 140),
              sourceUrl: sourceMeta.sourceUrl,
              sourceName: sourceMeta.sourceName,
              subject: subjectLabel,
              franchise: entityProfile.franchise,
            };

            // For person/character entities, require media-list items to score >= 78 on their own filename/title
            // so we never pull images of other people, maps, or buildings from the article body.
            const minMediaScore =
              entityProfile.category === 'person' || entityProfile.category === 'character'
                ? 78
                : MIN_IMAGE_RELEVANCE_SCORE;
            if (scoreImageRelevanceToEntity(mediaCandidate, entityProfile) < minMediaScore) {
              continue;
            }

            addVerifiedCandidate(mediaCandidate);
            if (results.length >= 3) break;
          }
        }
      }
    }
  } catch {
    // Ignore individual source timeout/errors
  }

  // 3. Query Wikimedia Commons directly for verified photographs of the entity
  if (results.length < 3) {
    try {
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(
        `filetype:bitmap "${query}"`
      )}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|dimensions|extmetadata&iiurlwidth=720`;

      const commonsRes = await fetch(commonsUrl, {
        signal: signal || AbortSignal.timeout(4500),
      });
      if (commonsRes.ok) {
        const commonsData: any = await commonsRes.json();
        const pages = commonsData?.query?.pages ? Object.values(commonsData.query.pages) : [];
        pages.sort((a: any, b: any) => (a?.index ?? 99) - (b?.index ?? 99));

        for (const page of pages as any[]) {
          const info = Array.isArray(page?.imageinfo) ? page.imageinfo[0] : null;
          const thumbUrl = info?.thumburl || info?.url;
          const descUrl = info?.descriptionurl || '';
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

          addVerifiedCandidate({
            id: `commons_${page.pageid || cleanTitle}`,
            url: info?.url && isValidPhotoUrl(info.url) ? info.url : thumbUrl,
            thumbnailUrl: thumbUrl,
            title: cleanTitle,
            caption: (rawDesc || cleanTitle).slice(0, 140),
            sourceUrl: descUrl,
            sourceName: descUrl ? 'Wikimedia Commons' : '',
            subject: subjectLabel,
            franchise: entityProfile.franchise,
            width: info?.thumbwidth || info?.width,
            height: info?.thumbheight || info?.height,
          });
          if (results.length >= 3) break;
        }
      }
    } catch {
      // Ignore Commons fetch errors
    }
  }

  return results.sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0));
}

async function fetchVerifiedCharacterOrActorFallback(
  query: string,
  entityProfile: VerifiedEntityProfile,
  subjectLabel: string,
  signal?: AbortSignal
): Promise<VisualAnswerImage[]> {
  if (entityProfile.needsClarification || !entityProfile.canonicalName) {
    return [];
  }

  const results: VisualAnswerImage[] = [];
  try {
    // 1. TVMaze character search first for fictional characters
    if (entityProfile.isFictionalCharacter) {
      const charRes = await fetch(
        `https://api.tvmaze.com/search/characters?q=${encodeURIComponent(query)}`,
        { signal: signal || AbortSignal.timeout(3500) }
      ).catch(() => null);
      if (charRes && charRes.ok) {
        const charItems: any[] = await charRes.json();
        for (const item of charItems.slice(0, 3)) {
          const charObj = item?.character;
          const imgUrl = charObj?.image?.original || charObj?.image?.medium;
          const thumbUrl = charObj?.image?.medium || imgUrl;
          if (imgUrl && /^https?:\/\//i.test(imgUrl) && charObj?.url) {
            const verifiedSource = resolveVerifiedImageSource(String(charObj.url), 'TVMaze');
            const candidate: VisualAnswerImage = {
              id: `tvmaze_char_${charObj.id}`,
              url: imgUrl.replace(/^http:\/\//i, 'https://'),
              thumbnailUrl: (thumbUrl || imgUrl).replace(/^http:\/\//i, 'https://'),
              title: String(charObj.name || ''),
              caption: String(charObj.name || ''),
              sourceUrl: verifiedSource.sourceUrl,
              sourceName: verifiedSource.sourceName,
              sourceVerified: verifiedSource.sourceVerified,
              subject: subjectLabel,
              franchise: entityProfile.franchise,
            };
            const score = scoreImageRelevanceToEntity(candidate, entityProfile);
            if (score >= MIN_IMAGE_RELEVANCE_SCORE) {
              results.push({ ...candidate, relevanceScore: score });
            }
          }
        }
      }
    }

    // 2. TVMaze person search with strict exact name verification
    const tvRes = await fetch(
      `https://api.tvmaze.com/search/people?q=${encodeURIComponent(query)}`,
      { signal: signal || AbortSignal.timeout(3500) }
    );
    if (tvRes.ok) {
      const items: any[] = await tvRes.json();
      for (const item of items.slice(0, 3)) {
        const personName = String(item?.person?.name || '').trim();
        const imgUrl = item?.person?.image?.original || item?.person?.image?.medium;
        const thumbUrl = item?.person?.image?.medium || imgUrl;
        if (personName && imgUrl && /^https?:\/\//i.test(imgUrl) && item?.person?.url) {
          const verifiedSource = resolveVerifiedImageSource(String(item.person.url), 'TVMaze');
          const candidate: VisualAnswerImage = {
            id: `tvmaze_person_${item.person.id}`,
            url: imgUrl.replace(/^http:\/\//i, 'https://'),
            thumbnailUrl: (thumbUrl || imgUrl).replace(/^http:\/\//i, 'https://'),
            title:
              entityProfile.isFictionalCharacter && entityProfile.portrayedBy
                ? `${entityProfile.canonicalName} (${personName})`
                : personName,
            caption: entityProfile.isFictionalCharacter
              ? `${personName} (${entityProfile.canonicalName})`
              : personName,
            sourceUrl: verifiedSource.sourceUrl,
            sourceName: verifiedSource.sourceName,
            sourceVerified: verifiedSource.sourceVerified,
            subject: subjectLabel,
            franchise: entityProfile.franchise,
          };
          const normPerson = normalizeSubjectKey(personName);
          const matchesEntityOrActor = entityProfile.requiredTokens.some(
            (token) => token === normPerson
          );
          const score = scoreImageRelevanceToEntity(candidate, entityProfile);
          if (matchesEntityOrActor && score >= MIN_IMAGE_RELEVANCE_SCORE) {
            results.push({ ...candidate, relevanceScore: score });
          }
        }
      }
    }
  } catch {
    // Ignore fallback error
  }
  return results;
}

export async function fetchVisualAnswerImages(
  detection: VisualSubjectDetection,
  options?: { signal?: AbortSignal; maxImages?: number }
): Promise<VisualAnswerImage[]> {
  if (
    !detection.shouldDisplayImages ||
    detection.needsClarification ||
    detection.searchQueries.length === 0
  ) {
    return [];
  }

  const maxImages = Math.min(3, Math.max(1, options?.maxImages ?? 3));
  const entityProfile =
    detection.entityProfile ||
    resolveVerifiedEntityProfile(detection.primarySubject, detection.category, undefined, detection.franchise);

  if (
    !detection.isComparison &&
    (entityProfile.needsClarification || !entityProfile.canonicalName)
  ) {
    return [];
  }

  const cacheKey = `${entityProfile.canonicalName.toLowerCase()}::${(entityProfile.franchise || '').toLowerCase()}::${detection.searchQueries.join('|').toLowerCase()}`;
  const cached = visualResultCache.get(cacheKey);
  if (cached) {
    return cached.slice(0, maxImages);
  }

  const collected: VisualAnswerImage[] = [];
  const seenKeys = new Set<string>();

  const pushVerifiedUnique = (img: VisualAnswerImage, targetEntity?: VerifiedEntityProfile) => {
    if (!isValidPhotoUrl(img.url) || !isValidPhotoUrl(img.thumbnailUrl)) return;
    const profileToCheck = targetEntity || entityProfile;
    let score = 0;

    if (!detection.isComparison) {
      score = scoreImageRelevanceToEntity(img, profileToCheck);
      if (score < MIN_IMAGE_RELEVANCE_SCORE) return;
    } else if (img.subject) {
      const subProfile = resolveVerifiedEntityProfile(img.subject);
      score = scoreImageRelevanceToEntity(img, subProfile);
      if (score < MIN_IMAGE_RELEVANCE_SCORE) return;
    } else {
      return;
    }

    const key = canonicalImageKey(img.url);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const verifiedSource = resolveVerifiedImageSource(img.sourceUrl, img.sourceName);
    collected.push({
      ...img,
      sourceUrl: verifiedSource.sourceUrl,
      sourceName: verifiedSource.sourceName,
      sourceVerified: verifiedSource.sourceVerified,
      relevanceScore: score,
    });
  };

  // 1. Try server-side /api/visual-search endpoint first (fast & cached on server / Netlify Function)
  try {
    const authHeader = await getFirebaseAuthorizationHeader().catch(() => null);
    const serverRes = await fetch('/api/visual-search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authHeader ? { Authorization: authHeader } : {}),
      },
      body: JSON.stringify({
        primarySubject: entityProfile.canonicalName,
        franchise: entityProfile.franchise,
        category: entityProfile.category,
        subjects: detection.subjects,
        queries: detection.searchQueries,
        requiredTokens: entityProfile.requiredTokens,
        disallowedTokens: entityProfile.disallowedTokens,
        isComparison: detection.isComparison,
        limit: maxImages,
      }),
      signal: options?.signal || AbortSignal.timeout(4500),
    });

    if (serverRes.ok) {
      const contentType = serverRes.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const payload = await serverRes.json();
        if (Array.isArray(payload?.images)) {
          for (const img of payload.images) {
            pushVerifiedUnique(img);
            if (collected.length >= maxImages) break;
          }
        }
      }
    }
  } catch {
    // Seamlessly continue to client-side CORS-safe Wikipedia/Commons retrieval
  }

  // 2. Client-side CORS-safe retrieval with strict entity relevance validation (only if server returned no images)
  if (collected.length === 0) {
    if (detection.isComparison && detection.subjects.length >= 2) {
      const perSubjectLists = await Promise.all(
        detection.subjects.map((sub) => {
          const subProfile = resolveVerifiedEntityProfile(sub);
          return fetchVerifiedWikipediaAndCommonsImages(sub, subProfile, sub, options?.signal);
        })
      );
      for (let i = 0; i < 2; i++) {
        for (let sIdx = 0; sIdx < perSubjectLists.length; sIdx++) {
          const list = perSubjectLists[sIdx];
          const subProfile = resolveVerifiedEntityProfile(detection.subjects[sIdx]);
          if (list[i]) {
            pushVerifiedUnique(list[i], subProfile);
          }
          if (collected.length >= maxImages) break;
        }
        if (collected.length >= maxImages) break;
      }
    } else {
      for (const query of detection.searchQueries) {
        const imgs = await fetchVerifiedWikipediaAndCommonsImages(
          query,
          entityProfile,
          entityProfile.displayName || entityProfile.canonicalName,
          options?.signal
        );
        for (const img of imgs) {
          pushVerifiedUnique(img);
          if (collected.length >= maxImages) break;
        }
        if (collected.length >= maxImages) break;
      }

      if (collected.length === 0) {
        for (const query of detection.searchQueries) {
          const fallbackImgs = await fetchVerifiedCharacterOrActorFallback(
            query,
            entityProfile,
            entityProfile.displayName || entityProfile.canonicalName,
            options?.signal
          );
          for (const img of fallbackImgs) {
            pushVerifiedUnique(img);
            if (collected.length >= maxImages) break;
          }
          if (collected.length >= maxImages) break;
        }
      }
    }
  }

  const finalImages = collected
    .sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0))
    .slice(0, maxImages);

  if (visualResultCache.size >= MAX_VISUAL_CACHE_ENTRIES) {
    const oldestKey = visualResultCache.keys().next().value;
    if (oldestKey) visualResultCache.delete(oldestKey);
  }
  visualResultCache.set(cacheKey, finalImages);

  return finalImages;
}
