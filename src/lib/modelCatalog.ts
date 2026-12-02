import { useCallback, useEffect, useState } from 'react';
import { saveSettings, getSettings } from './settingsStore';

export type ModelIconKey = 'zap' | 'brain' | 'sparkles' | 'cpu' | 'layers';

export interface ModelCatalogItem {
  id: string;
  name: string;
  shortBadge: string;
  badge: string;
  desc: string;
  iconKey: ModelIconKey;
  agentModelId: string;
  backendModelId: string;
}

export const SELECTED_MODEL_STORAGE_KEY = 'selected_manus_model';
export const MODEL_CHANGED_EVENT = 'manus_model_changed';

/**
 * Single shared source of truth for available Deku AI models across:
 * - Topbar model switcher dropdown
 * - Settings -> AI & Models tab
 * - useAgentTask / Blink API request routing
 * - Assistant response model badge rendering
 */
export const MODEL_CATALOG: readonly ModelCatalogItem[] = [
  {
    id: 'manus-1.6-lite',
    name: 'Deku 1.6 Lite',
    shortBadge: 'Lite',
    badge: 'Fast',
    desc: 'Fast execution for quick chats and requests (1M context)',
    iconKey: 'zap',
    agentModelId: 'google/manus-1.6-lite',
    backendModelId: 'gemini-3.1-flash-lite-preview',
  },
  {
    id: 'manus-1.6-max',
    name: 'Deku 1.6 Max',
    shortBadge: 'Max',
    badge: '2M Pro',
    desc: 'Deep reasoning & autonomous workflows (2M context)',
    iconKey: 'brain',
    agentModelId: 'google/manus-1.6-max',
    backendModelId: 'gemini-3.1-pro-preview',
  },
  {
    id: 'gemini-3.1-pro-preview',
    name: 'Gemini 3.1 Pro (2M)',
    shortBadge: '3.1 Pro',
    badge: '2M Context',
    desc: '2,000,000 token context window for huge codebases & docs',
    iconKey: 'layers',
    agentModelId: 'google/gemini-3.1-pro-preview',
    backendModelId: 'gemini-3.1-pro-preview',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    shortBadge: 'Flash',
    badge: 'Multimodal',
    desc: 'Ultra-fast vision & rapid document analysis (1M context)',
    iconKey: 'sparkles',
    agentModelId: 'google/gemini-3.8-flash',
    backendModelId: 'gemini-3-flash-preview',
  },
  {
    id: 'claude-3.5-sonnet',
    name: 'Claude 3.5 Sonnet',
    shortBadge: 'Sonnet',
    badge: 'Code',
    desc: 'High precision code and structured engineering',
    iconKey: 'cpu',
    agentModelId: 'anthropic/claude-3.5-sonnet',
    backendModelId: 'anthropic/claude-3.5-sonnet',
  },
] as const;

const LEGACY_ID_ALIASES: Record<string, string> = {
  'deku-1.6-lite': 'manus-1.6-lite',
  'deku-1.6-max': 'manus-1.6-max',
  'gemini-3.1-flash-lite': 'manus-1.6-lite',
  'gemini-3.1-flash-lite-preview': 'manus-1.6-lite',
  'gemini-3-flash': 'gemini-3.8-flash',
  'gemini-3.0-flash': 'gemini-3.8-flash',
  'gemini-3-flash-preview': 'gemini-3.8-flash',
  'gemini-2.5-flash': 'gemini-3.8-flash',
  'gemini-flash-latest': 'gemini-3.8-flash',
  'anthropic/claude-3.5-sonnet': 'claude-3.5-sonnet',
};

export function normalizeSelectedModelId(rawId?: string | null): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/^google\//i, '');
  if (!cleaned) return MODEL_CATALOG[0].id;
  if (MODEL_CATALOG.some((m) => m.id === cleaned)) return cleaned;
  const aliased = LEGACY_ID_ALIASES[cleaned];
  if (aliased && MODEL_CATALOG.some((m) => m.id === aliased)) return aliased;
  return MODEL_CATALOG[0].id;
}

export function getModelById(id?: string | null): ModelCatalogItem {
  const normalized = normalizeSelectedModelId(id);
  return MODEL_CATALOG.find((m) => m.id === normalized) || MODEL_CATALOG[0];
}

export function getSelectedModelId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const direct = localStorage.getItem(SELECTED_MODEL_STORAGE_KEY);
      if (direct) return normalizeSelectedModelId(direct);
    }
  } catch {
    // ignore storage failures
  }
  try {
    const settingsModel = getSettings().defaultModel;
    if (settingsModel) return normalizeSelectedModelId(settingsModel);
  } catch {
    // ignore
  }
  return MODEL_CATALOG[0].id;
}

export function setSelectedModelId(id: string): ModelCatalogItem {
  const model = getModelById(id);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SELECTED_MODEL_STORAGE_KEY, model.id);
    }
  } catch {
    // ignore storage failures
  }
  // Keep Settings -> AI & Models 100% synchronized without recursive loops
  try {
    const currentSettings = getSettings();
    if (currentSettings.defaultModel !== model.id) {
      saveSettings({ defaultModel: model.id });
    }
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(MODEL_CHANGED_EVENT, {
        detail: { modelId: model.id, model },
      })
    );
  }
  return model;
}

export function resolveAgentModelForSelection(id?: string | null): string {
  return getModelById(id).agentModelId;
}

/**
 * Resolves the crisp badge text displayed beside the `deku` assistant header
 * from verified execution metadata (when available) or the selected model ID.
 */
export function resolveResponseModelBadge(
  executionMetadata?: {
    requestedModel?: string | null;
    actualModel?: string | null;
    fallbackUsed?: boolean;
  } | null,
  fallbackSelectedModelId?: string | null
): { label: string; title: string } {
  const requestedRaw = String(executionMetadata?.requestedModel || '').trim();
  const actualRaw = String(executionMetadata?.actualModel || '').trim();

  // If the backend fell back to a different model, reflect the actual executed model accurately
  if (executionMetadata?.fallbackUsed && actualRaw && actualRaw !== 'unavailable') {
    const lowerActual = actualRaw.toLowerCase();
    if (lowerActual.includes('3.1-pro')) {
      return { label: 'Max', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual.includes('4-neon') || lowerActual.includes('4-carbon')) {
      return { label: 'Max', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual.includes('4-hydrogen')) {
      return { label: 'Flash', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual.includes('flash-lite')) {
      return { label: 'Lite', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual.includes('flash')) {
      return { label: 'Flash', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual.includes('claude') || lowerActual.includes('sonnet')) {
      return { label: 'Sonnet', title: `Answered by ${actualRaw}` };
    }
    if (lowerActual === 'deku-resilient-fallback' || lowerActual === 'client-resilient-fallback') {
      const requestedModel = getModelById(requestedRaw || fallbackSelectedModelId);
      return {
        label: requestedModel.shortBadge,
        title: `${requestedModel.name} (offline fallback)`,
      };
    }
  }

  // Prefer the requested model if it matches a catalog item and executed cleanly
  if (requestedRaw) {
    const cleanedReq = requestedRaw.replace(/^google\//i, '').trim();
    const directMatch =
      MODEL_CATALOG.find((m) => m.id === cleanedReq) ||
      (LEGACY_ID_ALIASES[cleanedReq]
        ? MODEL_CATALOG.find((m) => m.id === LEGACY_ID_ALIASES[cleanedReq])
        : undefined);
    if (directMatch) {
      return {
        label: directMatch.shortBadge,
        title: actualRaw ? `${directMatch.name} (${actualRaw})` : directMatch.name,
      };
    }
  }

  if (actualRaw && actualRaw !== 'unavailable') {
    const lowerActual = actualRaw.toLowerCase();
    if (lowerActual.includes('3.1-pro')) return { label: 'Max', title: actualRaw };
    if (lowerActual.includes('flash-lite')) return { label: 'Lite', title: actualRaw };
    if (lowerActual.includes('flash') || lowerActual.includes('4-hydrogen')) {
      return { label: 'Flash', title: actualRaw };
    }
    if (lowerActual.includes('claude') || lowerActual.includes('sonnet')) {
      return { label: 'Sonnet', title: actualRaw };
    }
  }

  const selected = getModelById(fallbackSelectedModelId || getSelectedModelId());
  return {
    label: selected.shortBadge,
    title: selected.name,
  };
}

export function useSelectedModel() {
  const [modelId, setModelIdState] = useState<string>(() => getSelectedModelId());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncFromExternal = (incoming?: string | null) => {
      const next = incoming ? normalizeSelectedModelId(incoming) : getSelectedModelId();
      setModelIdState((prev) => (prev === next ? prev : next));
    };

    const handleModelChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      syncFromExternal(detail?.modelId);
    };

    const handleSettingsUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.defaultModel) {
        syncFromExternal(detail.defaultModel);
      } else {
        syncFromExternal();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === SELECTED_MODEL_STORAGE_KEY || e.key === 'manus_user_settings') {
        syncFromExternal();
      }
    };

    window.addEventListener(MODEL_CHANGED_EVENT, handleModelChanged);
    window.addEventListener('manus_settings_updated', handleSettingsUpdated);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(MODEL_CHANGED_EVENT, handleModelChanged);
      window.removeEventListener('manus_settings_updated', handleSettingsUpdated);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const selectModel = useCallback((id: string) => {
    const model = setSelectedModelId(id);
    setModelIdState(model.id);
    return model;
  }, []);

  const model = getModelById(modelId);

  return {
    modelId: model.id,
    model,
    models: MODEL_CATALOG,
    selectModel,
  };
}
