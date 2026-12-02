import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  INITIAL_COMPOSER_MENU_NAV_STATE,
  openPlusMenuState,
  setPlusMenuOpenState,
  openConnectorsMenuState,
  setConnectorsMenuOpenState,
  openConnectorsStoreState,
  setConnectorsStoreOpenState,
  goBackComposerMenuState,
  closeAllComposerMenusState,
  hasPreviousComposerMenu,
} from '../src/lib/composerMenuNavigation';
import { PLUS_MENU_FEATURES } from '../src/lib/plusMenuPlugins';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Composer Plus (+) Menu & Connectors Navigation State Machine', () => {
  it('opens Plus (+) Features menu exclusively with no overlapping menus', () => {
    const state = openPlusMenuState();
    expect(state.current).toBe('plus_menu');
    expect(state.history).toEqual([]);
    expect(hasPreviousComposerMenu(state)).toBe(false);
  });

  it('transitions Plus -> Connectors -> ConnectorsStore and unwinds cleanly with Back', () => {
    let state = openPlusMenuState();

    // Plus -> Connectors
    state = openConnectorsMenuState(state);
    expect(state.current).toBe('connectors_menu');
    expect(state.history).toEqual(['plus_menu']);
    expect(hasPreviousComposerMenu(state)).toBe(true);

    // Connectors -> ConnectorsStore
    state = openConnectorsStoreState(state);
    expect(state.current).toBe('connectors_store');
    expect(state.history).toEqual(['plus_menu', 'connectors_menu']);
    expect(hasPreviousComposerMenu(state)).toBe(true);

    // Back -> Connectors
    state = goBackComposerMenuState(state);
    expect(state.current).toBe('connectors_menu');
    expect(state.history).toEqual(['plus_menu']);

    // Back -> Plus
    state = goBackComposerMenuState(state);
    expect(state.current).toBe('plus_menu');
    expect(state.history).toEqual([]);
    expect(hasPreviousComposerMenu(state)).toBe(false);

    // Back from root -> closed
    state = goBackComposerMenuState(state);
    expect(state).toEqual(INITIAL_COMPOSER_MENU_NAV_STATE);
  });

  it('closes active menu on outside tap without letting stale close events disrupt newly opened menus', () => {
    // Opening Connectors from Plus should not be closed by a late PlusMenu onOpenChange(false)
    let state = openPlusMenuState();
    state = openConnectorsMenuState(state);
    state = setPlusMenuOpenState(state, false);
    expect(state.current).toBe('connectors_menu');
    expect(state.history).toEqual(['plus_menu']);

    // Outside tap on Connectors closes everything cleanly
    state = setConnectorsMenuOpenState(state, false);
    expect(state).toEqual(INITIAL_COMPOSER_MENU_NAV_STATE);

    // Opening Store from Connectors should not be closed by a late ConnectorsMenu onOpenChange(false)
    state = openConnectorsStoreState(openConnectorsMenuState(openPlusMenuState()));
    state = setConnectorsMenuOpenState(state, false);
    expect(state.current).toBe('connectors_store');

    // Explicit outside tap / Escape on Store closes everything
    state = setConnectorsStoreOpenState(state, false);
    expect(state).toEqual(INITIAL_COMPOSER_MENU_NAV_STATE);

    // closeAllComposerMenusState always resets to initial
    state = closeAllComposerMenusState();
    expect(state).toEqual(INITIAL_COMPOSER_MENU_NAV_STATE);
  });
});

describe('PlusMenu & Connectors Strict Component Separation', () => {
  it('provides a dedicated PlusMenu component separate from ConnectorsPopupMenu', () => {
    const plusMenuSrc = readRepoFile('src/components/chat/PlusMenu.tsx');
    expect(plusMenuSrc).toContain('export function PlusMenu');
    expect(plusMenuSrc).toContain('AttachmentMenu');
    expect(plusMenuSrc).not.toMatch(/import\s+.*ConnectorsPopupMenu/);
    expect(plusMenuSrc).not.toContain('<ConnectorsPopupMenu');
  });

  it('renders the exact 6 built-in features in PlusMenu / AttachmentMenu matching the reference UI', () => {
    expect(PLUS_MENU_FEATURES.map((f) => f.label)).toEqual([
      'Create Image',
      'Sketch',
      'Thinking',
      'Deep Research',
      'Study',
      'Game Studio',
    ]);

    const attachmentSrc = readRepoFile('src/components/chat/AttachmentMenu.tsx');
    expect(attachmentSrc).toContain('FEATURES');
    expect(attachmentSrc).toContain('PLUS_MENU_FEATURES.map');
    expect(attachmentSrc).toContain('bg-[#FFFFFF] dark:bg-[#202124]');
    expect(attachmentSrc).toContain('e.stopPropagation()');
    expect(attachmentSrc).toContain('data-testid="plus-menu-open-connectors-btn"');
    expect(attachmentSrc).not.toContain('Tools, Google Drive & Workspace');
  });

  it('never renders built-in Features inside ConnectorsPopupMenu and supports Back navigation', () => {
    const connectorsSrc = readRepoFile('src/components/chat/ConnectorsPopupMenu.tsx');

    // Must never import or render the 6 built-in Plus features inside Connectors
    expect(connectorsSrc).not.toContain('CHAT_TOOL_REGISTRY');
    expect(connectorsSrc).not.toContain('ToolMenuIcon');
    expect(connectorsSrc).not.toContain('connectors-tools-section');
    expect(connectorsSrc).not.toContain('Tools &amp; Connectors');
    expect(connectorsSrc).not.toContain('Tools & Connectors');
    expect(connectorsSrc).not.toContain('onSelectTool');

    // Explicitly filters out built-in feature IDs defensively using PLUS_MENU_FEATURES
    expect(connectorsSrc).toContain('BUILTIN_FEATURE_IDS');
    expect(connectorsSrc).toContain('PLUS_MENU_FEATURES.map((feature) => feature.id.toLowerCase())');
    expect(connectorsSrc).toContain('!BUILTIN_FEATURE_IDS.has(');

    // Dedicated Back button, PopoverAnchor (no colliding PopoverTrigger), and transition-safe outside-tap guard
    expect(connectorsSrc).toContain('PopoverAnchor');
    expect(connectorsSrc).not.toContain('PopoverTrigger');
    expect(connectorsSrc).toContain('onPointerDownOutside');
    expect(connectorsSrc).toContain('onInteractOutside');
    expect(connectorsSrc).toContain('data-testid="connectors-popup-back-button"');
    expect(connectorsSrc).toContain('e.stopPropagation()');
  });

  it('supports Back navigation inside ConnectorsStorePanel', () => {
    const storeSrc = readRepoFile('src/components/connectors/ConnectorsStorePanel.tsx');
    expect(storeSrc).toContain('onBack?: () => void');
    expect(storeSrc).toContain('data-testid="connectors-store-back-button"');
  });

  it('wires independent PlusMenu and ConnectorsPopupMenu states in both Home.tsx and ChatView.tsx', () => {
    for (const file of ['src/pages/Home.tsx', 'src/components/agent/ChatView.tsx']) {
      const src = readRepoFile(file);

      expect(src).toContain('<PlusMenu');
      expect(src).toContain('<ConnectorsPopupMenu');
      expect(src).toContain('INITIAL_COMPOSER_MENU_NAV_STATE');
      expect(src).toContain('openConnectorsMenuState');
      expect(src).toContain('goBackComposerMenuState');
      expect(src).toContain('closeAllComposerMenusState');

      // No racy setTimeout navigation hacks
      expect(src).not.toContain('setTimeout(() => setIsConnectorsMenuOpen(true)');

      // ConnectorsPopupMenu must NEVER receive tool props and must display full Connectors list
      const connectorsTagMatch = src.match(/<ConnectorsPopupMenu[\s\S]*?<\/ConnectorsPopupMenu>/);
      expect(connectorsTagMatch).not.toBeNull();
      const connectorsTag = connectorsTagMatch![0];
      expect(connectorsTag).not.toContain('onSelectTool');
      expect(connectorsTag).not.toContain('activeToolId');
      expect(connectorsTag).not.toContain('thinkingEnabled');
      expect(connectorsTag).not.toContain('deepResearchEnabled');
      expect(connectorsTag).not.toContain('studyModeEnabled');
      expect(connectorsTag).not.toContain('onlyActive={true}');
      expect(connectorsTag).toContain('onBack=');
    }
  });

  it('keeps Sidebar Connectors, Plugins, and Explore navigation cleanly separated', () => {
    const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');

    // Connectors handler must set activeTab('connectors') and invoke onOpenConnectors
    const connectorsHandlerMatch = sidebarSrc.match(
      /const handleOpenConnectorsNavigation = \(\) => \{[\s\S]*?\n  \};/
    );
    expect(connectorsHandlerMatch).not.toBeNull();
    expect(connectorsHandlerMatch![0]).toContain("setActiveTab('connectors')");
    expect(connectorsHandlerMatch![0]).toContain('if (onOpenConnectors)');
    expect(connectorsHandlerMatch![0]).not.toContain("setActiveTab('explore')");

    // Plugins handler must invoke onOpenPlugins directly
    const pluginsHandlerMatch = sidebarSrc.match(
      /const handleOpenPluginsNavigation = \(\) => \{[\s\S]*?\n  \};/
    );
    expect(pluginsHandlerMatch).not.toBeNull();
    expect(pluginsHandlerMatch![0]).toContain("setActiveTab('plugins')");
    expect(pluginsHandlerMatch![0]).toContain('if (onOpenPlugins)');
    expect(pluginsHandlerMatch![0]).not.toContain('handleOpenConnectorsNavigation');
  });
});
