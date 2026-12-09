/**
 * Provider abstraction for Work Mode planning/execution metadata.
 *
 * The chat/completion path already lives in `server/geminiService.ts`, which
 * supports Gemini plus configured Anthropic/OpenAI fallbacks. This router does
 * not invent availability: a provider is only "available" when its server-side
 * key is present, and model identifiers are only reported when configured.
 */

export type ProviderId = 'gemini' | 'anthropic' | 'openai' | 'openrouter';

export interface ProviderCapability {
  id: ProviderId;
  label: string;
  configured: boolean;
  envKeys: string[];
  modelIds: string[];
  supportsTools: boolean;
  supportsStreaming: boolean;
  contextTokens: number | null;
  strengths: string[];
}

const PROVIDERS: Array<Omit<ProviderCapability, 'configured' | 'modelIds'> & { modelEnv?: string; defaults: string[] }> = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_API_KEY'],
    supportsTools: true,
    supportsStreaming: true,
    contextTokens: 1_000_000,
    strengths: ['Primary engine', 'long context', 'tool use'],
    modelEnv: 'GEMINI_MODEL',
    defaults: ['server default'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    envKeys: ['ANTHROPIC_API_KEY'],
    supportsTools: false,
    supportsStreaming: true,
    contextTokens: 200_000,
    strengths: ['precise code edits', 'structured reasoning'],
    modelEnv: 'ANTHROPIC_MODEL',
    defaults: ['configured model'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envKeys: ['OPENAI_API_KEY'],
    supportsTools: false,
    supportsStreaming: true,
    contextTokens: 128_000,
    strengths: ['general reasoning', 'fallback'],
    modelEnv: 'OPENAI_MODEL',
    defaults: ['configured model'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envKeys: ['OPENROUTER_API_KEY'],
    supportsTools: false,
    supportsStreaming: true,
    contextTokens: null,
    strengths: ['configured fallback models'],
    modelEnv: 'OPENROUTER_MODEL',
    defaults: ['configured model'],
  },
];

function hasEnv(keys: string[]): boolean {
  return keys.some((key) => Boolean((process.env[key] || '').trim()));
}

export function listProviderCapabilities(): ProviderCapability[] {
  return PROVIDERS.map((provider) => {
    const configured = hasEnv(provider.envKeys);
    const configuredModel = provider.modelEnv ? (process.env[provider.modelEnv] || '').trim() : '';
    return {
      id: provider.id,
      label: provider.label,
      configured,
      envKeys: provider.envKeys,
      modelIds: configured && configuredModel ? [configuredModel] : [],
      supportsTools: provider.supportsTools,
      supportsStreaming: provider.supportsStreaming,
      contextTokens: provider.contextTokens,
      strengths: provider.strengths,
    };
  });
}

export interface ProviderRoute {
  available: boolean;
  provider: ProviderId | null;
  model: string | null;
  fallbacks: ProviderId[];
  reason: string;
  capabilities: {
    tools: boolean;
    streaming: boolean;
    contextTokens: number | null;
  };
}

export function resolveProviderRoute(options: {
  requiresTools?: boolean;
  minContextTokens?: number;
  preferred?: ProviderId;
} = {}): ProviderRoute {
  const capabilities = listProviderCapabilities();
  const usable = capabilities.filter((provider) => {
    if (!provider.configured) return false;
    if (options.requiresTools && !provider.supportsTools) return false;
    if (
      typeof options.minContextTokens === 'number' &&
      provider.contextTokens !== null &&
      provider.contextTokens < options.minContextTokens
    ) {
      return false;
    }
    return true;
  });

  if (usable.length === 0) {
    return {
      available: false,
      provider: null,
      model: null,
      fallbacks: [],
      reason: 'No compatible AI provider is configured on the server.',
      capabilities: { tools: false, streaming: false, contextTokens: null },
    };
  }

  const preferred = options.preferred
    ? usable.find((provider) => provider.id === options.preferred)
    : undefined;
  const selected = preferred || usable.find((provider) => provider.id === 'gemini') || usable[0];
  const fallbacks = usable.filter((provider) => provider.id !== selected.id).map((provider) => provider.id);

  return {
    available: true,
    provider: selected.id,
    model: selected.modelIds[0] || null,
    fallbacks,
    reason:
      selected.id === 'gemini'
        ? 'Gemini is the primary configured engine.'
        : `${selected.label} is the best configured compatible provider.`,
    capabilities: {
      tools: selected.supportsTools,
      streaming: selected.supportsStreaming,
      contextTokens: selected.contextTokens,
    },
  };
}
