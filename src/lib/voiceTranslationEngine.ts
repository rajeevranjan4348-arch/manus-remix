/**
 * Real-Time Spoken Conversation Translation Engine (70+ Languages)
 *
 * Provides:
 * - Comprehensive catalog of 75+ spoken languages (BCP-47 codes, names, native labels, flags)
 * - Automatic detection of spoken translation requests across 70+ target languages
 * - Script & lexical language detection for natural translated TTS audio playback
 * - Live caption formatting for real-time bilingual / translated conversation captions
 */

export interface VoiceLanguageOption {
  code: string;
  name: string;
  nativeName: string;
  flag: string;
  aliases?: string[];
}

export const SUPPORTED_VOICE_LANGUAGES: VoiceLanguageOption[] = [
  { code: 'auto', name: 'Browser Auto-Detect', nativeName: 'Auto', flag: '🌐', aliases: ['auto', 'detect'] },
  { code: 'en-US', name: 'English (United States)', nativeName: 'English (US)', flag: '🇺🇸', aliases: ['english', 'american english'] },
  { code: 'en-GB', name: 'English (United Kingdom)', nativeName: 'English (UK)', flag: '🇬🇧', aliases: ['british english', 'uk english'] },
  { code: 'en-IN', name: 'English (India)', nativeName: 'English (India)', flag: '🇮🇳', aliases: ['indian english'] },
  { code: 'en-AU', name: 'English (Australia)', nativeName: 'English (AU)', flag: '🇦🇺', aliases: ['australian english'] },
  { code: 'es-ES', name: 'Spanish (Español - España)', nativeName: 'Español', flag: '🇪🇸', aliases: ['spanish', 'español', 'espanol', 'castilian'] },
  { code: 'es-MX', name: 'Spanish (Español - México)', nativeName: 'Español (México)', flag: '🇲🇽', aliases: ['mexican spanish', 'latin american spanish'] },
  { code: 'fr-FR', name: 'French (Français)', nativeName: 'Français', flag: '🇫🇷', aliases: ['french', 'français', 'francais'] },
  { code: 'fr-CA', name: 'French (Français - Canada)', nativeName: 'Français (Canada)', flag: '🇨🇦', aliases: ['canadian french'] },
  { code: 'de-DE', name: 'German (Deutsch)', nativeName: 'Deutsch', flag: '🇩🇪', aliases: ['german', 'deutsch'] },
  { code: 'it-IT', name: 'Italian (Italiano)', nativeName: 'Italiano', flag: '🇮🇹', aliases: ['italian', 'italiano'] },
  { code: 'pt-BR', name: 'Portuguese (Português - Brasil)', nativeName: 'Português (Brasil)', flag: '🇧🇷', aliases: ['portuguese', 'português', 'portugues', 'brazilian portuguese'] },
  { code: 'pt-PT', name: 'Portuguese (Português - Portugal)', nativeName: 'Português (Portugal)', flag: '🇵🇹', aliases: ['european portuguese'] },
  { code: 'hi-IN', name: 'Hindi (हिंदी - भारत)', nativeName: 'हिन्दी', flag: '🇮🇳', aliases: ['hindi', 'हिन्दी', 'हिंदी'] },
  { code: 'ja-JP', name: 'Japanese (日本語)', nativeName: '日本語', flag: '🇯🇵', aliases: ['japanese', '日本語', 'nihongo'] },
  { code: 'zh-CN', name: 'Chinese Mandarin (中文 - 简体)', nativeName: '中文 (简体)', flag: '🇨🇳', aliases: ['chinese', 'mandarin', 'simplified chinese', '中文', '普通话'] },
  { code: 'zh-TW', name: 'Chinese Traditional (中文 - 繁體)', nativeName: '中文 (繁體)', flag: '🇹🇼', aliases: ['traditional chinese', 'taiwanese mandarin', '繁體中文'] },
  { code: 'zh-HK', name: 'Chinese Cantonese (粵語 - 香港)', nativeName: '粵語', flag: '🇭🇰', aliases: ['cantonese', '粵語', '广东话'] },
  { code: 'ko-KR', name: 'Korean (한국어)', nativeName: '한국어', flag: '🇰🇷', aliases: ['korean', '한국어', 'hangul'] },
  { code: 'ar-SA', name: 'Arabic (العربية)', nativeName: 'العربية', flag: '🇸🇦', aliases: ['arabic', 'العربية'] },
  { code: 'ar-EG', name: 'Arabic (العربية - مصر)', nativeName: 'العربية (مصر)', flag: '🇪🇬', aliases: ['egyptian arabic'] },
  { code: 'ru-RU', name: 'Russian (Русский)', nativeName: 'Русский', flag: '🇷🇺', aliases: ['russian', 'русский'] },
  { code: 'nl-NL', name: 'Dutch (Nederlands)', nativeName: 'Nederlands', flag: '🇳🇱', aliases: ['dutch', 'nederlands', 'flemish'] },
  { code: 'tr-TR', name: 'Turkish (Türkçe)', nativeName: 'Türkçe', flag: '🇹🇷', aliases: ['turkish', 'türkçe', 'turkce'] },
  { code: 'vi-VN', name: 'Vietnamese (Tiếng Việt)', nativeName: 'Tiếng Việt', flag: '🇻🇳', aliases: ['vietnamese', 'tiếng việt', 'tieng viet'] },
  { code: 'pl-PL', name: 'Polish (Polski)', nativeName: 'Polski', flag: '🇵🇱', aliases: ['polish', 'polski'] },
  { code: 'uk-UA', name: 'Ukrainian (Українська)', nativeName: 'Українська', flag: '🇺🇦', aliases: ['ukrainian', 'українська'] },
  { code: 'th-TH', name: 'Thai (ไทย)', nativeName: 'ไทย', flag: '🇹🇭', aliases: ['thai', 'ภาษาไทย', 'ไทย'] },
  { code: 'id-ID', name: 'Indonesian (Bahasa Indonesia)', nativeName: 'Bahasa Indonesia', flag: '🇮🇩', aliases: ['indonesian', 'bahasa indonesia'] },
  { code: 'ms-MY', name: 'Malay (Bahasa Melayu)', nativeName: 'Bahasa Melayu', flag: '🇲🇾', aliases: ['malay', 'bahasa melayu'] },
  { code: 'fil-PH', name: 'Filipino / Tagalog (Filipino)', nativeName: 'Filipino', flag: '🇵🇭', aliases: ['filipino', 'tagalog'] },
  { code: 'bn-IN', name: 'Bengali (বাংলা)', nativeName: 'বাংলা', flag: '🇮🇳', aliases: ['bengali', 'bangla', 'বাংলা'] },
  { code: 'ta-IN', name: 'Tamil (தமிழ்)', nativeName: 'தமிழ்', flag: '🇮🇳', aliases: ['tamil', 'தமிழ்'] },
  { code: 'te-IN', name: 'Telugu (తెలుగు)', nativeName: 'తెలుగు', flag: '🇮🇳', aliases: ['telugu', 'తెలుగు'] },
  { code: 'mr-IN', name: 'Marathi (मराठी)', nativeName: 'मराठी', flag: '🇮🇳', aliases: ['marathi', 'मराठी'] },
  { code: 'gu-IN', name: 'Gujarati (ગુજરાતી)', nativeName: 'ગુજરાતી', flag: '🇮🇳', aliases: ['gujarati', 'ગુજરાતી'] },
  { code: 'kn-IN', name: 'Kannada (ಕನ್ನಡ)', nativeName: 'ಕನ್ನಡ', flag: '🇮🇳', aliases: ['kannada', 'ಕನ್ನಡ'] },
  { code: 'ml-IN', name: 'Malayalam (മലയാളം)', nativeName: 'മലയാളം', flag: '🇮🇳', aliases: ['malayalam', 'മലയാളം'] },
  { code: 'pa-IN', name: 'Punjabi (ਪੰਜਾਬੀ)', nativeName: 'ਪੰਜਾਬੀ', flag: '🇮🇳', aliases: ['punjabi', 'ਪੰਜਾਬੀ'] },
  { code: 'ur-PK', name: 'Urdu (اردو)', nativeName: 'اردو', flag: '🇵🇰', aliases: ['urdu', 'اردو'] },
  { code: 'fa-IR', name: 'Persian / Farsi (فارسی)', nativeName: 'فارسی', flag: '🇮🇷', aliases: ['persian', 'farsi', 'فارسی'] },
  { code: 'he-IL', name: 'Hebrew (עברית)', nativeName: 'עברית', flag: '🇮🇱', aliases: ['hebrew', 'עברית'] },
  { code: 'el-GR', name: 'Greek (Ελληνικά)', nativeName: 'Ελληνικά', flag: '🇬🇷', aliases: ['greek', 'ελληνικά'] },
  { code: 'sv-SE', name: 'Swedish (Svenska)', nativeName: 'Svenska', flag: '🇸🇪', aliases: ['swedish', 'svenska'] },
  { code: 'no-NO', name: 'Norwegian (Norsk)', nativeName: 'Norsk', flag: '🇳🇴', aliases: ['norwegian', 'norsk'] },
  { code: 'da-DK', name: 'Danish (Dansk)', nativeName: 'Dansk', flag: '🇩🇰', aliases: ['danish', 'dansk'] },
  { code: 'fi-FI', name: 'Finnish (Suomi)', nativeName: 'Suomi', flag: '🇫🇮', aliases: ['finnish', 'suomi'] },
  { code: 'cs-CZ', name: 'Czech (Čeština)', nativeName: 'Čeština', flag: '🇨🇿', aliases: ['czech', 'čeština', 'cestina'] },
  { code: 'sk-SK', name: 'Slovak (Slovenčina)', nativeName: 'Slovenčina', flag: '🇸🇰', aliases: ['slovak', 'slovenčina'] },
  { code: 'hu-HU', name: 'Hungarian (Magyar)', nativeName: 'Magyar', flag: '🇭🇺', aliases: ['hungarian', 'magyar'] },
  { code: 'ro-RO', name: 'Romanian (Română)', nativeName: 'Română', flag: '🇷🇴', aliases: ['romanian', 'română', 'romana'] },
  { code: 'bg-BG', name: 'Bulgarian (Български)', nativeName: 'Български', flag: '🇧🇬', aliases: ['bulgarian', 'български'] },
  { code: 'hr-HR', name: 'Croatian (Hrvatski)', nativeName: 'Hrvatski', flag: '🇭🇷', aliases: ['croatian', 'hrvatski'] },
  { code: 'sr-RS', name: 'Serbian (Српски)', nativeName: 'Српски', flag: '🇷🇸', aliases: ['serbian', 'српски', 'srpski'] },
  { code: 'sl-SI', name: 'Slovenian (Slovenščina)', nativeName: 'Slovenščina', flag: '🇸🇮', aliases: ['slovenian', 'slovenščina'] },
  { code: 'lt-LT', name: 'Lithuanian (Lietuvių)', nativeName: 'Lietuvių', flag: '🇱🇹', aliases: ['lithuanian', 'lietuvių'] },
  { code: 'lv-LV', name: 'Latvian (Latviešu)', nativeName: 'Latviešu', flag: '🇱🇻', aliases: ['latvian', 'latviešu'] },
  { code: 'et-EE', name: 'Estonian (Eesti)', nativeName: 'Eesti', flag: '🇪🇪', aliases: ['estonian', 'eesti'] },
  { code: 'is-IS', name: 'Icelandic (Íslenska)', nativeName: 'Íslenska', flag: '🇮🇸', aliases: ['icelandic', 'íslenska'] },
  { code: 'ga-IE', name: 'Irish (Gaeilge)', nativeName: 'Gaeilge', flag: '🇮🇪', aliases: ['irish', 'gaeilge'] },
  { code: 'cy-GB', name: 'Welsh (Cymraeg)', nativeName: 'Cymraeg', flag: '🏴󠁧󠁢󠁷󠁬󠁳󠁿', aliases: ['welsh', 'cymraeg'] },
  { code: 'ca-ES', name: 'Catalan (Català)', nativeName: 'Català', flag: '🇪🇸', aliases: ['catalan', 'català'] },
  { code: 'eu-ES', name: 'Basque (Euskara)', nativeName: 'Euskara', flag: '🇪🇸', aliases: ['basque', 'euskara'] },
  { code: 'gl-ES', name: 'Galician (Galego)', nativeName: 'Galego', flag: '🇪🇸', aliases: ['galician', 'galego'] },
  { code: 'af-ZA', name: 'Afrikaans (Afrikaans)', nativeName: 'Afrikaans', flag: '🇿🇦', aliases: ['afrikaans'] },
  { code: 'sw-KE', name: 'Swahili (Kiswahili)', nativeName: 'Kiswahili', flag: '🇰🇪', aliases: ['swahili', 'kiswahili'] },
  { code: 'zu-ZA', name: 'Zulu (isiZulu)', nativeName: 'isiZulu', flag: '🇿🇦', aliases: ['zulu', 'isizulu'] },
  { code: 'am-ET', name: 'Amharic (አማርኛ)', nativeName: 'አማርኛ', flag: '🇪🇹', aliases: ['amharic', 'አማርኛ'] },
  { code: 'ha-NG', name: 'Hausa (Hausa)', nativeName: 'Hausa', flag: '🇳🇬', aliases: ['hausa'] },
  { code: 'yo-NG', name: 'Yoruba (Yorùbá)', nativeName: 'Yorùbá', flag: '🇳🇬', aliases: ['yoruba', 'yorùbá'] },
  { code: 'ig-NG', name: 'Igbo (Ásụ̀sụ́ Ìgbò)', nativeName: 'Igbo', flag: '🇳🇬', aliases: ['igbo'] },
  { code: 'ne-NP', name: 'Nepali (नेपाली)', nativeName: 'नेपाली', flag: '🇳🇵', aliases: ['nepali', 'नेपाली'] },
  { code: 'si-LK', name: 'Sinhala (සිංහල)', nativeName: 'සිංහල', flag: '🇱🇰', aliases: ['sinhala', 'සිංහල'] },
  { code: 'my-MM', name: 'Burmese (မြန်မာ)', nativeName: 'မြန်မာ', flag: '🇲🇲', aliases: ['burmese', 'myanmar', 'မြန်မာ'] },
  { code: 'km-KH', name: 'Khmer (ខ្មែរ)', nativeName: 'ខ្មែរ', flag: '🇰🇭', aliases: ['khmer', 'cambodian', 'ខ្មែរ'] },
  { code: 'lo-LA', name: 'Lao (ລາວ)', nativeName: 'ລາວ', flag: '🇱🇦', aliases: ['lao', 'laotian', 'ລາວ'] },
  { code: 'ka-GE', name: 'Georgian (ქართული)', nativeName: 'ქართული', flag: '🇬🇪', aliases: ['georgian', 'ქართული'] },
  { code: 'hy-AM', name: 'Armenian (Հայերեն)', nativeName: 'Հայերեն', flag: '🇦🇲', aliases: ['armenian', 'հայերեն'] },
  { code: 'az-AZ', name: 'Azerbaijani (Azərbaycan)', nativeName: 'Azərbaycan', flag: '🇦🇿', aliases: ['azerbaijani', 'azeri'] },
  { code: 'kk-KZ', name: 'Kazakh (Қазақ)', nativeName: 'Қазақ', flag: '🇰🇿', aliases: ['kazakh', 'қазақ'] },
  { code: 'uz-UZ', name: 'Uzbek (Oʻzbek)', nativeName: 'Oʻzbek', flag: '🇺🇿', aliases: ['uzbek'] },
  { code: 'mn-MN', name: 'Mongolian (Монгол)', nativeName: 'Монгол', flag: '🇲🇳', aliases: ['mongolian', 'монгол'] },
];

export interface SpokenTranslationIntent {
  isTranslationRequest: boolean;
  targetLanguageCode: string;
  targetLanguageName: string;
  sourceLanguageCode?: string;
}

/**
 * Finds a supported language option by BCP-47 code, prefix, or human language name.
 */
export function findVoiceLanguage(query: string): VoiceLanguageOption | undefined {
  const normalized = String(query || '').trim().toLowerCase();
  if (!normalized || normalized === 'auto') return undefined;

  const exactCode = SUPPORTED_VOICE_LANGUAGES.find(
    (l) => l.code !== 'auto' && l.code.toLowerCase() === normalized
  );
  if (exactCode) return exactCode;

  const byAlias = SUPPORTED_VOICE_LANGUAGES.find(
    (l) =>
      l.code !== 'auto' &&
      (l.name.toLowerCase() === normalized ||
        l.nativeName.toLowerCase() === normalized ||
        l.aliases?.some((a) => a.toLowerCase() === normalized))
  );
  if (byAlias) return byAlias;

  const prefixCode = SUPPORTED_VOICE_LANGUAGES.find(
    (l) => l.code !== 'auto' && l.code.toLowerCase().startsWith(normalized + '-')
  );
  return prefixCode;
}

/**
 * Detects if a spoken transcript is asking for real-time translation into one of the 70+ languages
 * (e.g., "Translate this to Japanese", "How do you say hello in Spanish?", "Speak in French",
 * "अनुवाद करें", "Traduire en anglais", etc.).
 */
export function detectSpokenTranslationIntent(
  transcript: string,
  configuredLangCode = 'en-US'
): SpokenTranslationIntent {
  const clean = String(transcript || '').trim();
  const lower = clean.toLowerCase();

  const translationPatterns = [
    /\b(?:translate|interpretation|interpret|say|speak|respond|reply|convert)\b[\s\S]*?\b(?:into|in|to)\s+([a-zA-Z\u00C0-\u024F\u0400-\u04FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+(?:\s+[a-zA-Z]+)?)/i,
    /\b(?:in|into|to)\s+([a-zA-Z\u00C0-\u024F]+)\s+(?:translation|please|language)\b/i,
    /\b([a-zA-Z]+)\s+में\s+(?:अनुवाद|बताओ|बोलो)/i,
    /(?:traducir|traduce|traduire|übersetzen|ترجم|翻訳|翻译|번역)\s*(?:al|au|en|in|into|to|на|إلى)?\s*([a-zA-Z\u00C0-\u024F\u0400-\u04FF\u0900-\u097F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]+)/i,
  ];

  for (const pattern of translationPatterns) {
    const match = clean.match(pattern);
    if (match && match[1]) {
      const candidateTokens = match[1].trim().toLowerCase().split(/\s+/);
      const twoWord = candidateTokens.slice(0, 2).join(' ');
      const oneWord = candidateTokens[0];
      const matched = findVoiceLanguage(twoWord) || findVoiceLanguage(oneWord);
      if (matched) {
        return {
          isTranslationRequest: true,
          targetLanguageCode: matched.code,
          targetLanguageName: matched.name.split(' (')[0],
          sourceLanguageCode: detectTextLanguageCode(clean, configuredLangCode),
        };
      }
    }
  }

  // Also scan if user mentions "translate" + any known language alias anywhere in the utterance
  if (/\b(translate|translation|interpreter|traducir|traduire|übersetzen|अनुवाद|翻訳|翻译|번역|ترجمة)\b/i.test(lower)) {
    for (const lang of SUPPORTED_VOICE_LANGUAGES) {
      if (lang.code === 'auto') continue;
      const namesToCheck = [
        ...(lang.aliases || []),
        lang.name.split(' (')[0].toLowerCase(),
        lang.nativeName.toLowerCase(),
      ];
      for (const alias of namesToCheck) {
        if (alias.length >= 3 && lower.includes(alias)) {
          return {
            isTranslationRequest: true,
            targetLanguageCode: lang.code,
            targetLanguageName: lang.name.split(' (')[0],
            sourceLanguageCode: detectTextLanguageCode(clean, configuredLangCode),
          };
        }
      }
    }
  }

  const detectedCode = detectTextLanguageCode(clean, configuredLangCode);
  const detectedLang = findVoiceLanguage(detectedCode);
  return {
    isTranslationRequest: false,
    targetLanguageCode: detectedCode,
    targetLanguageName: detectedLang ? detectedLang.name.split(' (')[0] : 'English',
    sourceLanguageCode: detectedCode,
  };
}

/**
 * Detects the BCP-47 language tag of arbitrary text across 70+ languages using Unicode script ranges
 * and high-signal lexical stop-words so TTS can pronounce translated output with native voices.
 */
export function detectTextLanguageCode(text: string, fallback = 'en-US'): string {
  const sample = String(text || '').trim();
  if (!sample) return fallback === 'auto' ? 'en-US' : fallback;

  // 1. Non-Latin Unicode script checks
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(sample)) return 'ja-JP'; // Hiragana / Katakana
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(sample)) return 'ko-KR'; // Hangul
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh-CN'; // CJK Unified Ideographs
  if (/[\u0900-\u097F]/.test(sample)) return 'hi-IN'; // Devanagari (Hindi/Marathi/Nepali)
  if (/[\u0980-\u09FF]/.test(sample)) return 'bn-IN'; // Bengali
  if (/[\u0B80-\u0BFF]/.test(sample)) return 'ta-IN'; // Tamil
  if (/[\u0C00-\u0C7F]/.test(sample)) return 'te-IN'; // Telugu
  if (/[\u0A80-\u0AFF]/.test(sample)) return 'gu-IN'; // Gujarati
  if (/[\u0C80-\u0CFF]/.test(sample)) return 'kn-IN'; // Kannada
  if (/[\u0D00-\u0D7F]/.test(sample)) return 'ml-IN'; // Malayalam
  if (/[\u0A00-\u0A7F]/.test(sample)) return 'pa-IN'; // Gurmukhi (Punjabi)
  if (/[\u0E00-\u0E7F]/.test(sample)) return 'th-TH'; // Thai
  if (/[\u0E80-\u0EFF]/.test(sample)) return 'lo-LA'; // Lao
  if (/[\u1780-\u17FF]/.test(sample)) return 'km-KH'; // Khmer
  if (/[\u1000-\u109F]/.test(sample)) return 'my-MM'; // Burmese
  if (/[\u0D80-\u0DFF]/.test(sample)) return 'si-LK'; // Sinhala
  if (/[\u1200-\u137F]/.test(sample)) return 'am-ET'; // Ethiopic (Amharic)
  if (/[\u10A0-\u10FF]/.test(sample)) return 'ka-GE'; // Georgian
  if (/[\u0530-\u058F]/.test(sample)) return 'hy-AM'; // Armenian
  if (/[\u0590-\u05FF]/.test(sample)) return 'he-IL'; // Hebrew
  if (/[\u0370-\u03FF]/.test(sample)) return 'el-GR'; // Greek
  if (/[\u0600-\u06FF]/.test(sample)) {
    // Distinguish Persian/Urdu from Arabic when specific characters appear
    if (/[پچژگک]/.test(sample)) return 'fa-IR';
    if (/[ٹڈڑںے]/.test(sample)) return 'ur-PK';
    return 'ar-SA';
  }
  if (/[\u0400-\u04FF]/.test(sample)) {
    if (/[іїєґІЇЄҐ]/.test(sample)) return 'uk-UA';
    return 'ru-RU';
  }

  // 2. Latin-script language heuristics
  const lower = ` ${sample.toLowerCase()} `;
  if (/[ăâđêôơưĂÂĐÊÔƠƯ]/.test(sample) || /\b(của|và|những|trong|được|không)\b/.test(lower)) return 'vi-VN';
  if (/[ğışçöüĞİŞÇÖÜ]/.test(sample) && /\b(ve|bir|için|olarak|değil|evet|merhaba)\b/.test(lower)) return 'tr-TR';
  if (/[ąćęłńśźżĄĆĘŁŃŚŹŻ]/.test(sample) || /\b(jest|się|oraz|tylko|cześć|dziękuję)\b/.test(lower)) return 'pl-PL';
  if (/[řěščžůťďň]/.test(lower) && /\b(je|že|jsem|nebo|jak|dobrý)\b/.test(lower)) return 'cs-CZ';
  if (/[¿¡ñÑ]/.test(sample) || /\b(el|la|los|las|una|para|está|estás|qué|cómo|hola|gracias|por favor|español)\b/.test(lower)) return 'es-ES';
  if (/\b(le|la|les|des|est|une|dans|pour|avec|bonjour|merci|français|vous|nous)\b/.test(lower)) return 'fr-FR';
  if (/\b(der|die|das|und|ist|nicht|mit|für|auf|hallo|danke|deutsch|sie)\b/.test(lower) || /[ßäöüÄÖÜ]/.test(sample)) return 'de-DE';
  if (/\b(o|os|as|uma|para|com|não|está|olá|obrigado|português|você)\b/.test(lower) || /[ãõçÃÕÇ]/.test(sample)) return 'pt-BR';
  if (/\b(il|lo|gli|una|della|sono|che|con|ciao|grazie|italiano|questo)\b/.test(lower)) return 'it-IT';
  if (/\b(de|het|een|van|en|in|niet|voor|hallo|dank|nederlands)\b/.test(lower)) return 'nl-NL';
  if (/\b(yang|dan|di|ini|untuk|dengan|tidak|apa|halo|terima kasih)\b/.test(lower)) return 'id-ID';
  if (/\b(och|att|det|som|är|på|för|med|hej|tack|svenska)\b/.test(lower)) return 'sv-SE';
  if (/\b(habari|asante|karibu|ndiyo|hapana|kiswahili|kwa)\b/.test(lower)) return 'sw-KE';

  return fallback === 'auto' ? 'en-US' : fallback;
}

/**
 * Formats live captions during real-time spoken translation so users can read
 * the translated speech and language badge clearly in the existing caption bar.
 */
export function formatLiveTranslatedCaption(
  captionText: string,
  intent?: SpokenTranslationIntent | null
): string {
  const clean = String(captionText || '').trim();
  if (!clean) return '';
  if (!intent?.isTranslationRequest) return clean;
  const langOption = findVoiceLanguage(intent.targetLanguageCode);
  const label = langOption ? `${langOption.flag} ${intent.targetLanguageName}` : intent.targetLanguageName;
  if (clean.startsWith(`[${label}]`) || clean.startsWith(label)) {
    return clean;
  }
  return `[${label}] ${clean}`;
}
