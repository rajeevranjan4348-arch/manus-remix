import type { HighlighterCore, ShikiTransformer } from 'shiki/core';

type ThemeName = 'github-light' | 'dark-plus' | 'github-dark';

const THEME_LOADERS: Record<ThemeName, () => Promise<any>> = {
  'github-light': () => import('@shikijs/themes/github-light'),
  'dark-plus': () => import('@shikijs/themes/dark-plus'),
  'github-dark': () => import('@shikijs/themes/github-dark'),
};

// Fine-grained language loaders matching codeBlockEngine.ts LANGUAGE_MAP.
// Avoids bundling all 70+ web languages, 132 themes, and Oniguruma WASM from `shiki/bundle/web`.
const LANG_LOADERS: Record<string, () => Promise<any>> = {
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  html: () => import('@shikijs/langs/html'),
  xml: () => import('@shikijs/langs/xml'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  less: () => import('@shikijs/langs/less'),
  python: () => import('@shikijs/langs/python'),
  java: () => import('@shikijs/langs/java'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  bash: () => import('@shikijs/langs/bash'),
  sql: () => import('@shikijs/langs/sql'),
  cpp: () => import('@shikijs/langs/cpp'),
  c: () => import('@shikijs/langs/c'),
  csharp: () => import('@shikijs/langs/csharp'),
  go: () => import('@shikijs/langs/go'),
  rust: () => import('@shikijs/langs/rust'),
  ruby: () => import('@shikijs/langs/ruby'),
  php: () => import('@shikijs/langs/php'),
  swift: () => import('@shikijs/langs/swift'),
  dart: () => import('@shikijs/langs/dart'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  markdown: () => import('@shikijs/langs/markdown'),
  dockerfile: () => import('@shikijs/langs/dockerfile'),
  graphql: () => import('@shikijs/langs/graphql'),
};

const LANG_ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  htm: 'html',
  svg: 'xml',
  py: 'python',
  kt: 'kotlin',
  kts: 'kotlin',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  'c++': 'cpp',
  cs: 'csharp',
  rs: 'rust',
  rb: 'ruby',
  yml: 'yaml',
  md: 'markdown',
  docker: 'dockerfile',
  gql: 'graphql',
};

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const loadedThemes = new Set<string>();

function resolveSupportedLang(lang: string): string | null {
  const normalized = String(lang || '').trim().toLowerCase();
  if (!normalized || normalized === 'text' || normalized === 'plaintext') return null;
  const canonical = LANG_ALIASES[normalized] || normalized;
  return LANG_LOADERS[canonical] ? canonical : null;
}

function resolveSupportedTheme(theme: string, fallback: ThemeName): ThemeName {
  return theme in THEME_LOADERS ? (theme as ThemeName) : fallback;
}

async function getShikiHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
        import('shiki/core'),
        import('shiki/engine/javascript'),
      ]);
      const highlighter = await createHighlighterCore({
        themes: [THEME_LOADERS['github-light'](), THEME_LOADERS['dark-plus']()],
        langs: [],
        engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
      loadedThemes.add('github-light');
      loadedThemes.add('dark-plus');
      return highlighter;
    })().catch((err) => {
      highlighterPromise = null;
      throw err;
    });
  }
  return highlighterPromise;
}

async function ensureThemeAndLangLoaded(
  highlighter: HighlighterCore,
  lang: string,
  themes: ThemeName[]
): Promise<string | null> {
  const canonicalLang = resolveSupportedLang(lang);
  if (!canonicalLang) return null;

  const loads: Promise<any>[] = [];
  for (const themeName of themes) {
    if (!loadedThemes.has(themeName)) {
      loads.push(
        THEME_LOADERS[themeName]().then(async (mod) => {
          await highlighter.loadTheme(mod.default ?? mod);
          loadedThemes.add(themeName);
        })
      );
    }
  }
  if (!loadedLangs.has(canonicalLang)) {
    loads.push(
      LANG_LOADERS[canonicalLang]().then(async (mod) => {
        await highlighter.loadLanguage(mod.default ?? mod);
        loadedLangs.add(canonicalLang);
      })
    );
  }
  if (loads.length > 0) {
    await Promise.all(loads);
  }
  return canonicalLang;
}

export async function highlightDualThemeCode(
  code: string,
  lang: string
): Promise<string | null> {
  const highlighter = await getShikiHighlighter();
  const canonicalLang = await ensureThemeAndLangLoaded(highlighter, lang, [
    'github-light',
    'dark-plus',
  ]);
  if (!canonicalLang) return null;

  return highlighter.codeToHtml(code, {
    lang: canonicalLang,
    themes: {
      light: 'github-light',
      dark: 'dark-plus',
    },
    defaultColor: false,
  });
}

export async function highlightSingleThemeCode(
  code: string,
  options: {
    lang: string;
    theme: string;
    transformers?: ShikiTransformer[];
  }
): Promise<string> {
  const highlighter = await getShikiHighlighter();
  const resolvedTheme = resolveSupportedTheme(
    options.theme,
    options.theme.includes('light') ? 'github-light' : 'github-dark'
  );
  const canonicalLang = await ensureThemeAndLangLoaded(highlighter, options.lang, [resolvedTheme]);
  return highlighter.codeToHtml(code, {
    lang: canonicalLang || 'text',
    theme: resolvedTheme,
    transformers: options.transformers,
  });
}
