import type { ChatToolId } from './toolRegistry';
import { isConnectorVisibleOnHome, type ActiveConnector } from './activeConnectors';

export interface PlusMenuFeatureItem {
  id: ChatToolId;
  label: string;
  highlighted: boolean;
}

/**
 * Built-in features displayed at the TOP of the Plus (+) menu in exact required order.
 * Built-in features are strictly separated from connected third-party/workspace plugins.
 */
export const PLUS_MENU_FEATURES: readonly PlusMenuFeatureItem[] = [
  { id: 'create_image', label: 'Create Image', highlighted: true },
  { id: 'sketch', label: 'Sketch', highlighted: false },
  { id: 'thinking', label: 'Thinking', highlighted: false },
  { id: 'deep_research', label: 'Deep Research', highlighted: false },
  { id: 'study', label: 'Study', highlighted: false },
  { id: 'game_studio', label: 'Game Studio', highlighted: false },
] as const;

export type PluginIconKey =
  | 'gmail'
  | 'calendar'
  | 'drive'
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'tasks'
  | 'forms'
  | 'contacts'
  | 'chat'
  | 'meet'
  | 'keep'
  | 'web_search'
  | 'code_sandbox'
  | 'charts'
  | 'figma'
  | 'github'
  | 'notion'
  | 'slack'
  | 'voice'
  | '3d'
  | 'plug';

export interface ConnectedPluginEntry {
  id: string;
  normalizedId: string;
  name: string;
  description: string;
  category: string;
  accountEmail?: string | null;
  status: ActiveConnector['status'];
  iconKey: PluginIconKey;
  connector: ActiveConnector;
}

const BUILTIN_FEATURE_IDS = new Set<string>(PLUS_MENU_FEATURES.map((f) => f.id));

/**
 * Normalizes a plugin/connector identifier for deduplication and icon resolution.
 */
export function normalizePluginId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (cleaned.startsWith('google_') && cleaned.length > 7) {
    return cleaned.slice(7);
  }
  return cleaned;
}

/**
 * Resolves the icon key for any connected plugin, supporting both known integrations
 * and newly installed third-party plugins via safe keyword fallback.
 */
export function resolvePluginIconKey(id: string, name = ''): PluginIconKey {
  const normalized = normalizePluginId(id);
  const combined = `${normalized} ${name.toLowerCase()}`;

  if (normalized === 'gmail' || normalized === 'mail') return 'gmail';
  if (normalized === 'calendar') return 'calendar';
  if (normalized === 'drive') return 'drive';
  if (normalized === 'docs') return 'docs';
  if (normalized === 'sheets') return 'sheets';
  if (normalized === 'slides') return 'slides';
  if (normalized === 'tasks') return 'tasks';
  if (normalized === 'forms') return 'forms';
  if (normalized === 'contacts') return 'contacts';
  if (normalized === 'chat') return 'chat';
  if (normalized === 'meet') return 'meet';
  if (normalized === 'keep') return 'keep';
  if (normalized === 'web_search') return 'web_search';
  if (normalized === 'code_sandbox') return 'code_sandbox';
  if (normalized === 'charts') return 'charts';
  if (combined.includes('figma')) return 'figma';
  if (combined.includes('github')) return 'github';
  if (combined.includes('notion')) return 'notion';
  if (combined.includes('slack')) return 'slack';
  if (combined.includes('voice') || combined.includes('audio')) return 'voice';
  if (combined.includes('3d') || combined.includes('tripo')) return '3d';

  return 'plug';
}

function formatFallbackPluginName(id: string): string {
  return String(id || '')
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Resolves ONLY real connected, enabled, active plugins from the user's backend connector/plugin registry.
 * - Excludes disconnected, disabled, expired, unconfigured, demo, and placeholder records.
 * - Never injects hardcoded example plugins.
 * - Never mixes built-in feature IDs into the Plugins section.
 * - Deduplicates by normalized ID while supporting newly installed plugins automatically.
 */
export function resolveConnectedPlugins(
  records: ReadonlyArray<ActiveConnector> | null | undefined,
  catalog?: ReadonlyArray<{ id: string; name: string; desc?: string }>
): ConnectedPluginEntry[] {
  if (!Array.isArray(records) || records.length === 0) {
    return [];
  }

  const catalogByNormalizedId = new Map<string, { id: string; name: string; desc?: string }>();
  if (Array.isArray(catalog)) {
    for (const item of catalog) {
      if (!item?.id) continue;
      catalogByNormalizedId.set(normalizePluginId(item.id), item);
    }
  }

  const seen = new Set<string>();
  const resolved: ConnectedPluginEntry[] = [];

  for (const record of records) {
    if (!isConnectorVisibleOnHome(record)) continue;
    if (!record.id || typeof record.id !== 'string') continue;

    const normalizedId = normalizePluginId(record.id);
    if (!normalizedId || BUILTIN_FEATURE_IDS.has(normalizedId)) continue;
    if (seen.has(normalizedId)) continue;
    seen.add(normalizedId);

    const catalogMatch = catalogByNormalizedId.get(normalizedId);
    const displayName =
      (record.name && record.name.trim()) ||
      (catalogMatch?.name && catalogMatch.name.trim()) ||
      formatFallbackPluginName(record.id);

    const description =
      (record.description && record.description.trim()) ||
      (catalogMatch?.desc && catalogMatch.desc.trim()) ||
      'Connected plugin integration';

    resolved.push({
      id: record.id,
      normalizedId,
      name: displayName,
      description,
      category: record.category || 'workspace',
      accountEmail: record.accountEmail ?? null,
      status: record.status,
      iconKey: resolvePluginIconKey(record.id, displayName),
      connector: record,
    });
  }

  return resolved;
}
