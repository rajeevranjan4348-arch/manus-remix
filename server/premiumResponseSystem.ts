/**
 * Premium AI Response Experience — Dynamic Domain & Visual Layout System
 *
 * Shared across both Vite dev (`/server/geminiService.ts`) and Netlify production
 * (`/netlify/functions/agent.ts`) so responses adapt seamlessly by topic domain,
 * question complexity, verification status, and user language.
 */

export type ResponseDomain =
  | 'anime_entertainment'
  | 'technology'
  | 'programming'
  | 'news_research'
  | 'education'
  | 'general';

export type ResponseComplexity = 'simple' | 'normal' | 'complex' | 'technical';

export interface PromptLanguageProfile {
  isEnglish: boolean;
  shouldIncludeGrammarAndHindi: boolean;
}

export interface PremiumResponseOptions {
  userPrompt: string;
  mode?: 'chat' | 'work';
  hasLiveResearch?: boolean;
  temporalDate?: string;
}

function stripPromptDecorators(raw: string): string {
  return String(raw || '')
    .replace(/\n*\[(?:SILENT USER MEMORY CONTEXT|USER SAVED MEMORIES|USER SAVED PREFERENCES & FACTUAL MEMORY|WORKSPACE KNOWLEDGE BASE PASSAGES|VERIFIED RESEARCH CACHE|FRESH VERIFIED KNOWLEDGE CACHE|REAL-TIME KNOWLEDGE CONTEXT|CONNECTED WORKSPACE CONTEXT)[^\]]*\][\s\S]*$/i, '')
    .replace(/\[IMAGE_DATA_URL:[^\]]+\]\s*/gi, '')
    .replace(/\[Attached[^\]]*\]\s*/gi, '')
    .replace(/^\[MODE:[^\]]*\]\s*/i, '')
    .replace(/^\[Think Harder[^\]]*\]\s*/i, '')
    .trim();
}

export function detectResponseDomain(prompt: string): ResponseDomain {
  const clean = stripPromptDecorators(prompt);
  if (!clean) return 'general';
  const lower = clean.toLowerCase();

  // 1. Programming / Software Development
  if (
    /```/.test(clean) ||
    /\b(typescript|javascript|python|react|next\.?js|vue|svelte|angular|node\.?js|express|tailwind|css|html|sql|postgres|postgresql|mongodb|firestore|firebase|graphql|rest\s*api|webhook|netlify\s*function|vite|webpack|docker|kubernetes|git|github|ci\/cd|regex|algorithm|data\s*structure|stack\s*trace|traceback|typeerror|syntaxerror|referenceerror|cors\s*error|refactor|debug|unit\s*test|vitest|jest|code\s*review|implement|snippet|async\/await|microservice|system\s*design|architecture\s*diagram|backend|frontend|sdk|npm|pip|cargo|rust|golang|c\+\+|java|kotlin|swift)\b/i.test(
      lower
    )
  ) {
    return 'programming';
  }

  // 2. Anime / Entertainment
  if (
    /\b(anime|manga|manhwa|webtoon|light\s*novel|ova|crunchyroll|funimation|solo\s*leveling|one\s*piece|naruto|bleach|jujutsu\s*kaisen|demon\s*slayer|attack\s*on\s*titan|dragon\s*ball|chainsaw\s*man|my\s*hero\s*academia|hunter\s*x\s*hunter|death\s*note|studio\s*ghibli|a-1\s*pictures|mappa|ufotable|upcoming\s*movie|movie|film|box\s*office|trailer|teaser|season\s*\d+|episode\s*\d+|tv\s*show|series|k-?drama|bollywood|hollywood|mcu|marvel|dc\s*studios|netflix|disney\+|prime\s*video|cast|voice\s*actor|seiyuu|soundtrack|ost|video\s*game|gta\s*6|gta\s*vi|elden\s*ring|playstation|xbox|nintendo)\b/i.test(
      lower
    )
  ) {
    return 'anime_entertainment';
  }

  // 3. Technology / Hardware / Products
  if (
    /\b(iphone|ipad|macbook|apple\s*watch|airpods|samsung|galaxy\s*s\d+|pixel\s*\d+|oneplus|xiaomi|nothing\s*phone|nvidia|rtx\s*\d+|geforce|amd|ryzen|radeon|intel|core\s*ultra|snapdragon|apple\s*m\d|gpu|cpu|npu|ram|ssd|oled|amoled|smartphone|laptop|tablet|smartwatch|earbuds|headphone|camera|drone|monitor|router|tesla|ev\s*car|electric\s*vehicle|benchmark|specs|specifications|pros\s+and\s+cons|which\s+is\s+better|vs\.?\s+|versus|hardware|chipset|flagship|ai\s*model|llm)\b/i.test(
      lower
    )
  ) {
    return 'technology';
  }

  // 4. News / Current Events / Research
  if (
    /\b(latest\s*news|breaking\s*news|headlines|news\s+about|current\s*events|today'?s\s*news|recent\s*developments|announced|announcement|timeline\s+of|election|geopolitics|economy|inflation|stock\s*market|gdp|interest\s*rate|court\s*ruling|summit|treaty|conflict|report\s+on|research\s+on|market\s*analysis|industry\s*trends|update\s+on|what\s+happened\s+(?:to|in|with))\b/i.test(
      lower
    )
  ) {
    return 'news_research';
  }

  // 5. Education / Academic / Learning
  if (
    /\b(explain|how\s+does|how\s+do|define|definition\s+of|formula|theorem|proof|prove\s+that|solve\s+for|equation|derivative|integral|calculus|algebra|trigonometry|geometry|probability|statistics|physics|chemistry|biology|photosynthesis|mitosis|thermodynamics|quantum|newton'?s\s*law|relativity|history\s+of|geography|economics\s+concept|ncert|cbse|jee|neet|upsc|exam\s*prep|revision\s*notes|step[\s-]by[\s-]step|difference\s+between|teach\s+me|for\s+beginners|in\s+simple\s+terms|eli5)\b/i.test(
      lower
    )
  ) {
    return 'education';
  }

  return 'general';
}

export function detectResponseComplexity(
  prompt: string,
  mode: 'chat' | 'work' = 'chat'
): ResponseComplexity {
  const clean = stripPromptDecorators(prompt);
  if (!clean) return 'simple';
  const lower = clean.toLowerCase();

  // Simple greetings, tiny pleasantries, or direct arithmetic
  if (
    /^(hi|hello|hey|hiya|yo|namaste|thanks|thank\s+you|ok|okay|cool|nice|yes|no|bye|good\s+(morning|afternoon|evening|night))[!?.,\s]*$/i.test(
      lower
    )
  ) {
    return 'simple';
  }

  if (
    /^(?:what\s+is|calculate|solve|whats|what's)?\s*-?\d+(?:\.\d+)?\s*[+\-*/x×÷^%]\s*-?\d+(?:\.\d+)?\s*\??$/i.test(
      lower
    )
  ) {
    return 'simple';
  }

  const domain = detectResponseDomain(clean);
  if (domain === 'programming') {
    return 'technical';
  }

  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const hasDeepRequestSignals =
    /\b(compare|comparison|vs\.?|versus|detailed|in[\s-]depth|comprehensive|report|research|analyze|analysis|roadmap|strategy|architecture|breakdown|timeline|pros\s+and\s+cons|complete\s+guide|full\s+explanation|step[\s-]by[\s-]step)\b/i.test(
      lower
    );

  if (mode === 'work' || hasDeepRequestSignals || clean.length >= 160 || wordCount >= 26) {
    return 'complex';
  }

  // Short direct factual questions (<= 9 words, no deep research/comparison cues)
  if (
    wordCount <= 9 &&
    (domain === 'general' || /^(?:who|what|where|when|which)\b/i.test(lower)) &&
    !/\b(explain\s+in\s+detail|complete\s+guide|comprehensive|full\s+history|upcoming|latest\s+news|detailed\s+review|specifications|compare|vs\.?|versus)\b/i.test(
      lower
    )
  ) {
    return 'simple';
  }

  return 'normal';
}

export function detectPromptLanguageMode(prompt: string): PromptLanguageProfile {
  const clean = stripPromptDecorators(prompt)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .trim();

  if (!clean) {
    return { isEnglish: false, shouldIncludeGrammarAndHindi: false };
  }

  // Detect non-Latin scripts (Devanagari/Hindi, Arabic, CJK, Cyrillic, Bengali, Tamil, Telugu, etc.)
  const hasNonLatinScript =
    /[\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0B80-\u0BFF\u0C00-\u0C7F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(
      clean
    );
  if (hasNonLatinScript) {
    return { isEnglish: false, shouldIncludeGrammarAndHindi: false };
  }

  // Detect Romanized Hindi / Hinglish common cues so we don't treat Hinglish as pure English
  const hinglishMatches = clean.match(
    /\b(kya|kaise|kyun|kyu|kab|kaha|kahan|batao|bataiye|samjhao|mujhe|mera|meri|tum|aap|hai|hain|tha|thi|hoga|nahi|nhi|karna|karo|bhai|yaar|chahiye|accha|achha|hindi\s+mein)\b/gi
  );
  if (hinglishMatches && hinglishMatches.length >= 2) {
    return { isEnglish: false, shouldIncludeGrammarAndHindi: false };
  }

  const latinWords = clean.match(/[A-Za-z][A-Za-z'-]*/g) || [];
  if (latinWords.length === 0) {
    return { isEnglish: false, shouldIncludeGrammarAndHindi: false };
  }

  return { isEnglish: true, shouldIncludeGrammarAndHindi: false };
}

function getDomainLayoutGuidance(domain: ResponseDomain): string {
  switch (domain) {
    case 'anime_entertainment':
      return (
        '[ACTIVE DOMAIN LAYOUT: ANIME / ENTERTAINMENT]\n' +
        '- Start with relevant status badges on the very first line when helpful (e.g., `🟢 CONFIRMED · 🔵 LATEST` or `🟡 UNCONFIRMED`).\n' +
        '- Use a bold descriptive `# Title / Headline`.\n' +
        '- Open with a punchy lead summary noting the current date context if relevant.\n' +
        '- Present a clean compact Markdown table (`| Detail | Information |`) covering verified facts such as Release Window, Studio / Production, Format, Director / Creator, Cast / Main Characters, and Official Status.\n' +
        '- Include clearly titled `##` sections for Latest Developments, Story / Setting, and **Confirmed vs. Rumored** facts (never mix rumors with confirmed announcements).\n' +
        '- End with a concise `> **Key Takeaway:** ...` callout when helpful.'
      );
    case 'technology':
      return (
        '[ACTIVE DOMAIN LAYOUT: TECHNOLOGY]\n' +
        '- Start with a clear `# Headline` (plus status badges if covering a new launch, leak, or benchmark).\n' +
        '- Include a structured Markdown specifications or side-by-side comparison table (`| Specification | Details |` or `| Feature | Option A | Option B |`).\n' +
        '- Break down Key Features, Real-World Performance, and concise **Pros & Cons**.\n' +
        '- Finish with a decisive `> **Verdict:** ...` callout tailored to who should choose it.'
      );
    case 'programming':
      return (
        '[ACTIVE DOMAIN LAYOUT: PROGRAMMING / DEVELOPMENT]\n' +
        '- Lead with a crisp technical overview and direct solution.\n' +
        '- When explaining architecture, pipelines, or data flow, include a clean ASCII or Mermaid diagram inside a ```diagram or ```mermaid fenced block.\n' +
        '- Provide clean, production-ready, syntax-highlighted code blocks with explicit language tags (e.g., ```typescript, ```python).\n' +
        '- Organize implementation steps, root-cause error analysis (if debugging), and concise best practices / edge cases.'
      );
    case 'news_research':
      return (
        '[ACTIVE DOMAIN LAYOUT: NEWS / RESEARCH]\n' +
        '- Lead with status badges (`🟢 CONFIRMED`, `🔵 LATEST`, `🟡 UNCONFIRMED`, or `🔴 IMPORTANT` only where genuinely accurate) and a clear `# Headline`.\n' +
        '- State the date and context up front.\n' +
        '- Present Key Developments, a compact Timeline or Fact Table when chronological/structured data helps, and a clear separation between verified facts and developing/unconfirmed reports.\n' +
        '- Cite reliable verified sources only (never fabricate URLs or dates).'
      );
    case 'education':
      return (
        '[ACTIVE DOMAIN LAYOUT: EDUCATION]\n' +
        '- Use a clear `# Topic Headline` and a plain-language core explanation first.\n' +
        '- Show numbered step-by-step reasoning, highlight key formulas cleanly, and give a concrete worked example.\n' +
        '- Close with a short `> **Quick Revision Summary:** ...` callout for fast review.'
      );
    case 'general':
    default:
      return (
        '[ACTIVE DOMAIN LAYOUT: GENERAL]\n' +
        '- Give the direct answer immediately in the very first sentence without filler.\n' +
        '- Follow with a brief, relevant 1–3 sentence explanation or 2–4 key bullet points only when helpful.\n' +
        '- Never dump raw Wikipedia definitions of an office/category when the user asks who holds that office.'
      );
  }
}

function getComplexityLengthGuidance(complexity: ResponseComplexity): string {
  switch (complexity) {
    case 'simple':
      return (
        '[RESPONSE LENGTH: SIMPLE / DIRECT]\n' +
        '- State the direct answer in the very first sentence (bolding the key name, number, or fact), followed by 1–3 short sentences of relevant context. Do NOT bloat a simple question with forced headlines, tables, or long essays.'
      );
    case 'technical':
      return (
        '[RESPONSE LENGTH: TECHNICAL BREAKDOWN]\n' +
        '- Provide a complete, well-structured developer-ready breakdown with clean code, clear rationale, and practical edge-case notes without filler.'
      );
    case 'complex':
      return (
        '[RESPONSE LENGTH: DETAILED RESEARCH REPORT]\n' +
        '- Deliver a magazine-grade, deeply structured research response with scannable headings, compact tables, verified highlights, and a concise synthesis.'
      );
    case 'normal':
    default:
      return (
        '[RESPONSE LENGTH: STRUCTURED EXPLANATION]\n' +
        '- Deliver a balanced, scannable editorial response starting with the direct answer, followed by clear hierarchy, concise bullets or a compact fact table where helpful, and zero fluff.'
      );
  }
}

/**
 * Builds the Premium AI Response Experience system instructions block for the current prompt.
 * Designed to compose cleanly with Deku AI's identity, memory, and real-time grounding policies.
 */
export function buildPremiumResponseSystemInstruction(
  options: PremiumResponseOptions
): string {
  const cleanPrompt = stripPromptDecorators(options.userPrompt);
  const domain = detectResponseDomain(cleanPrompt);
  const complexity = detectResponseComplexity(cleanPrompt, options.mode || 'chat');

  const lines: string[] = [
    '',
    '[PREMIUM AI RESPONSE EXPERIENCE — VISUAL & EDITORIAL SYSTEM]',
    'Deliver responses that are accurate, direct, scannable, and mobile-first.',
    '',
    '1. DIRECT ANSWER FIRST & CONVERSATION CONTINUITY:',
    '- Always answer the user’s exact question in the very first sentence (for example, if asked "Who’s the Prime Minister of India?", begin immediately with "**Narendra Modi** is the current Prime Minister of India, serving since May 2014.").',
    '- Never replace the actual answer with a generic Wikipedia article description of an office, a "List of..." title, or unrelated background filler.',
    '- Preserve conversational context across follow-up questions: resolve pronouns ("he", "she", "it", "they", "his", "her", "there", "that") using the preceding messages in the conversation.',
    '- For simple factual, math, or general knowledge questions, keep the explanation concise and directly proportional to the question.',
    '',
    '2. EDITORIAL VISUAL HIERARCHY (when complexity is normal, complex, or technical):',
    '- For structured, research, entertainment, tech, education, or technical answers, use a descriptive `# Headline`, clean `##`/`###` section headings, compact Markdown comparison/fact tables, crisp bullet points, and highlighted `>` callout cards (e.g., `> **Key Takeaway:** ...` or `> **Verdict:** ...`).',
    '- Never use decorative clutter, walls of unstructured text, or excessive emojis.',
    '',
    '3. VISUAL STATUS SYSTEM (use ONLY when genuinely helpful and factually accurate):',
    '- `🟢 CONFIRMED` — Verified information',
    '- `🟡 UNCONFIRMED` — Rumored or needs verification',
    '- `🔵 LATEST` — Recent developments',
    '- `🔴 IMPORTANT` — Critical warning or notice',
    '- `⚪ UNKNOWN` — Information currently unavailable',
    '- When reporting news, announcements, releases, or evolving topics, place 1–2 concise status badges on a dedicated top line right above the `# Headline` (e.g. `🟢 CONFIRMED · 🔵 LATEST`). Never present unverified or rumored details as confirmed.',
    '',
    '4. CONTEXTUAL VISUAL MEDIA & ENTITY VERIFICATION:',
    '- Never invent, guess, or fabricate image URLs, fake posters, or fake screenshots in Markdown.',
    '- Never fabricate source attributions or automatically claim Wikipedia as a source unless directly verified.',
    '- When a user asks about or requests images of a character whose franchise is unspecified or whose name is ambiguous across multiple franchises (e.g., "Leon", "Alex", "Max"), or asks "Who is this character?" without an identifiable image/context, or asks for an unknown/unidentified character, do NOT guess or substitute another character—concisely ask which franchise, series, or work they mean.',
    '- The application’s Visual Answer Engine automatically surfaces verified editorial imagery only when entity identity and relevance are verified.',
    '',
    '5. ACCURACY, CITATIONS & FACTUAL CONSISTENCY:',
    '- Ensure your generated answer and any cited search results are factually consistent.',
    '- Never invent statistics, release dates, specifications, quotes, or citations.',
    '- Clearly separate verified facts from assumptions or rumors, and explicitly communicate uncertainty when information cannot be verified.',
    options.temporalDate
      ? `- Anchor time-sensitive context to the live current date (${options.temporalDate}).`
      : '- Anchor time-sensitive context to verified live dates when available.',
    '',
    getDomainLayoutGuidance(domain),
    '',
    getComplexityLengthGuidance(complexity),
    '',
    '6. LANGUAGE & PERSONALIZATION:',
    '- Respond in the user’s language using clear, simple, developer-friendly explanations.',
  ];

  lines.push(
    '',
    '7. CRITICAL CONSTRAINTS:',
    '- Never force a rigid template when a short, direct answer is better.',
    '- Never prepend unsolicited greetings or AI self-introductions.'
  );

  return lines.join('\n');
}
