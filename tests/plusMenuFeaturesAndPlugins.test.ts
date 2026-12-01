import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  PLUS_MENU_FEATURES,
  resolveConnectedPlugins,
  normalizePluginId,
  resolvePluginIconKey,
} from '../src/lib/plusMenuPlugins';
import type { ActiveConnector } from '../src/lib/activeConnectors';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

function makeConnector(overrides: Partial<ActiveConnector>): ActiveConnector {
  return {
    id: 'gmail',
    name: 'Gmail',
    category: 'workspace',
    description: 'Read and send emails',
    enabled: true,
    connected: true,
    status: 'active',
    supportsStudySources: false,
    lastVerifiedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Deku AI Plus (+) Menu — Features + Dynamic Plugins Architecture', () => {
  it('defines the exact 6 built-in features in required order with Create Image highlighted', () => {
    expect(PLUS_MENU_FEATURES.map((f) => f.label)).toEqual([
      'Create Image',
      'Sketch',
      'Thinking',
      'Deep Research',
      'Study',
      'Game Studio',
    ]);
    expect(PLUS_MENU_FEATURES.map((f) => f.id)).toEqual([
      'create_image',
      'sketch',
      'thinking',
      'deep_research',
      'study',
      'game_studio',
    ]);
    expect(PLUS_MENU_FEATURES[0].highlighted).toBe(true);
    expect(PLUS_MENU_FEATURES.slice(1).every((f) => f.highlighted === false)).toBe(true);
  });

  it('never hardcodes example plugins and returns an empty list when no plugins are connected', () => {
    expect(resolveConnectedPlugins([])).toEqual([]);
    expect(resolveConnectedPlugins(null)).toEqual([]);
    expect(resolveConnectedPlugins(undefined)).toEqual([]);
  });

  it('strictly displays only active, enabled, connected, non-expired, non-demo plugins without duplicates', () => {
    const records: ActiveConnector[] = [
      makeConnector({ id: 'drive', name: 'Google Drive', accountEmail: 'user@example.com' }),
      // Duplicate with google_ prefix should be deduplicated
      makeConnector({ id: 'google_drive', name: 'Google Drive' }),
      // Disconnected / disabled / expired / demo / placeholder must be excluded
      makeConnector({ id: 'figma', name: 'Figma', connected: false, status: 'disconnected' }),
      makeConnector({ id: 'slack', name: 'Slack', enabled: false, status: 'disabled' }),
      makeConnector({
        id: 'notion',
        name: 'Notion',
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
      makeConnector({ id: 'tripo_3d', name: 'Tripo 3D', isDemo: true }),
      makeConnector({ id: 'floot', name: 'Floot', isPlaceholder: true }),
      // Built-in feature ID must never leak into Plugins section
      makeConnector({ id: 'create_image', name: 'Create Image' }),
      // Newly installed custom third-party plugin connected by user should appear automatically
      makeConnector({
        id: 'acme_designer_pro',
        name: 'Acme Designer Pro',
        category: 'developer',
        description: 'Custom connected plugin',
      }),
    ];

    const resolved = resolveConnectedPlugins(records);
    expect(resolved.map((p) => p.id)).toEqual(['drive', 'acme_designer_pro']);
    expect(resolved[0].name).toBe('Google Drive');
    expect(resolved[0].iconKey).toBe('drive');
    expect(resolved[1].name).toBe('Acme Designer Pro');
    expect(resolved[1].iconKey).toBe('plug');
  });

  it('normalizes IDs and resolves plugin icon keys cleanly', () => {
    expect(normalizePluginId('Google_Drive')).toBe('drive');
    expect(normalizePluginId('tripo-3d')).toBe('tripo_3d');
    expect(resolvePluginIconKey('figma')).toBe('figma');
    expect(resolvePluginIconKey('ai_voice_generator', 'AI Voice Generator')).toBe('voice');
    expect(resolvePluginIconKey('tripo_3d', 'Tripo 3D')).toBe('3d');
    expect(resolvePluginIconKey('custom_plugin')).toBe('plug');
  });

  it('renders Features strictly before PLUGINS and preserves all existing utilities in AttachmentMenu.tsx', () => {
    const src = readRepoFile('src/components/chat/AttachmentMenu.tsx');

    const featuresIdx = src.indexOf('data-testid="plus-menu-features-section"');
    const pluginsIdx = src.indexOf('data-testid="plus-menu-plugins-section"');
    const utilitiesIdx = src.indexOf('data-testid="plus-menu-utilities-section"');

    expect(featuresIdx).toBeGreaterThan(-1);
    expect(pluginsIdx).toBeGreaterThan(featuresIdx);
    expect(utilitiesIdx).toBeGreaterThan(pluginsIdx);

    // Features section uses PLUS_MENU_FEATURES and highlights Create Image
    expect(src).toContain('PLUS_MENU_FEATURES.map');
    expect(src).toContain('data-highlighted={isCreateImage ? \'true\' : \'false\'}');
    expect(src).toContain('dark:bg-white/[0.11]');

    // Plugins section renders dynamically only when plugins are connected (empty placeholder widget & Media & Tools label removed)
    expect(src).toContain('resolvedPlugins.length > 0');
    expect(src).toContain('PLUGINS');
    expect(src).toContain('resolveConnectedPlugins');
    expect(src).not.toContain('plus-menu-plugins-empty');
    expect(src).not.toContain('No plugins connected');
    expect(src).not.toContain('Media &amp; Tools');
    // Must not hardcode example plugins as JSX labels
    expect(src).not.toContain('AI Voice Generator');
    expect(src).not.toContain('NVIDIA Skills');
    expect(src).not.toContain('Tripo 3D');
    expect(src).not.toContain('Floot');

    // All existing utilities preserved
    const utilitiesSection = src.slice(utilitiesIdx);
    for (const util of [
      'Voice call',
      'Camera',
      'Live screen share',
      'Live transcribe',
      'Photos',
      'Files',
      'Connectors',
    ]) {
      expect(utilitiesSection).toContain(util);
    }
  });

  it('wires built-in feature handlers and dynamic connected plugins from both Home.tsx and ChatView.tsx', () => {
    const homeSrc = readRepoFile('src/pages/Home.tsx');
    const chatSrc = readRepoFile('src/components/agent/ChatView.tsx');

    expect(homeSrc).toContain('onSelectTool={handleSelectHomeTool}');
    expect(homeSrc).toContain('connectedPlugins={backendActiveConnectors}');
    expect(homeSrc).toContain('onSelectPlugin={handleSelectPlusPlugin}');
    expect(homeSrc).toContain('onOpenPluginStore={() => setIsConnectorsStoreOpen(true)}');

    expect(chatSrc).toContain('onSelectTool={handleSelectChatTool}');
    expect(chatSrc).toContain('connectedPlugins={backendActiveConnectors}');
    expect(chatSrc).toContain('onSelectPlugin={handleSelectPlusPlugin}');
    expect(chatSrc).toContain('onOpenPluginStore={() => setIsConnectorsStoreOpen(true)}');
  });
});
