import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  getPinnedConversationIds,
  isConversationPinned,
  PINNED_CONVERSATIONS_EVENT,
  PINNED_CONVERSATIONS_STORAGE_KEY,
  removePinnedConversation,
  setConversationPinned,
  togglePinnedConversation,
} from '../src/lib/pinnedConversations';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Pinned Conversations Persistence (src/lib/pinnedConversations.ts)', () => {
  const storageMap = new Map<string, string>();
  const dispatchedEvents: Array<{ type: string; detail: any }> = [];

  beforeEach(() => {
    storageMap.clear();
    dispatchedEvents.length = 0;

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
      setItem: (key: string, val: string) => {
        storageMap.set(key, String(val));
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => storageMap.clear(),
    });

    vi.stubGlobal('window', {
      dispatchEvent: (evt: any) => {
        dispatchedEvents.push({ type: evt.type, detail: evt.detail });
        return true;
      },
    });
  });

  it('pins, deduplicates, persists, and unpins conversations with event dispatch', () => {
    expect(getPinnedConversationIds()).toEqual([]);

    const afterFirst = setConversationPinned('chat-1', true);
    expect(afterFirst).toEqual(['chat-1']);
    expect(isConversationPinned('chat-1')).toBe(true);

    const afterSecond = setConversationPinned('chat-2', true);
    expect(afterSecond).toEqual(['chat-2', 'chat-1']);

    // Re-pinning moves it cleanly to top without duplicates
    const afterRePin = setConversationPinned('chat-1', true);
    expect(afterRePin).toEqual(['chat-1', 'chat-2']);

    // Verify localStorage persistence
    const stored = JSON.parse(storageMap.get(PINNED_CONVERSATIONS_STORAGE_KEY) || '[]');
    expect(stored).toEqual(['chat-1', 'chat-2']);

    // Toggle off
    const toggled = togglePinnedConversation('chat-1');
    expect(toggled.pinned).toBe(false);
    expect(toggled.ids).toEqual(['chat-2']);
    expect(isConversationPinned('chat-1')).toBe(false);

    // Remove on delete
    removePinnedConversation('chat-2');
    expect(getPinnedConversationIds()).toEqual([]);

    // Dispatched pin update events
    const pinEvents = dispatchedEvents.filter((e) => e.type === PINNED_CONVERSATIONS_EVENT);
    expect(pinEvents.length).toBeGreaterThanOrEqual(4);
  });

  it('migrates legacy bookmarked sessions on first read if pinned key is absent', () => {
    storageMap.set('manus_bookmarked_sessions', JSON.stringify(['legacy-1', 'legacy-2']));
    const migrated = getPinnedConversationIds();
    expect(migrated).toEqual(['legacy-1', 'legacy-2']);
    expect(JSON.parse(storageMap.get(PINNED_CONVERSATIONS_STORAGE_KEY) || '[]')).toEqual([
      'legacy-1',
      'legacy-2',
    ]);
  });
});

describe('Premium ChatGPT-Style Sidebar Architecture & UX Specification', () => {
  const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');

  it('implements dark charcoal (#202020), ~96vw mobile width, rounded right edge, and smooth slide animations', () => {
    expect(sidebarSrc).toContain('bg-[#202020]');
    expect(sidebarSrc).toContain('w-[96vw]');
    expect(sidebarSrc).toContain('rounded-r-[22px]');
    expect(sidebarSrc).toContain('duration-[260ms]');
    expect(sidebarSrc).toContain('workspace-drawer-spring-left');
    expect(sidebarSrc).toContain('data-spring-transition="true"');
    expect(sidebarSrc).toContain('bg-black/60');
    expect(sidebarSrc).toContain('data-mobile-expanded=');
    expect(sidebarSrc).toContain('data-testid="sidebar-mobile-expanded-indicator"');
    expect(sidebarSrc).toContain('data-testid="sidebar-mobile-backdrop"');
    expect(sidebarSrc).toContain('border-white/[0.16]');
    expect(sidebarSrc).toContain('shadow-[12px_0_36px_rgba(0,0,0,0.58),2px_0_12px_rgba(0,0,0,0.32)]');
    expect(sidebarSrc).toContain('isQuickLeftFlick');
    expect(sidebarSrc).toContain('isPastCloseThreshold');
  });

  it('renders Deku AI top title on left and circular Search button on right', () => {
    expect(sidebarSrc).toContain('Deku AI');
    expect(sidebarSrc).toContain('data-testid="sidebar-search-button"');
    expect(sidebarSrc).toContain('placeholder="Search chats..."');
  });

  it('renders the 6 main navigation items in exact order with large outlined icons and real handlers', () => {
    const imagesIdx = sidebarSrc.indexOf("label: 'Images'");
    const libraryIdx = sidebarSrc.indexOf("label: 'Library'");
    const customizeIdx = sidebarSrc.indexOf("label: 'Customize'");
    const projectsIdx = sidebarSrc.indexOf("label: 'Projects'");
    const remoteIdx = sidebarSrc.indexOf("label: 'Remote'");
    const exploreIdx = sidebarSrc.indexOf("label: 'Explore'");

    expect(imagesIdx).toBeGreaterThan(-1);
    expect(libraryIdx).toBeGreaterThan(imagesIdx);
    expect(customizeIdx).toBeGreaterThan(libraryIdx);
    expect(projectsIdx).toBeGreaterThan(customizeIdx);
    expect(remoteIdx).toBeGreaterThan(projectsIdx);
    expect(exploreIdx).toBeGreaterThan(remoteIdx);

    // Icon & typography sizing
    expect(sidebarSrc).toContain('size={28}');
    expect(sidebarSrc).toContain('text-[19px] font-semibold');
    expect(sidebarSrc).toContain('min-h-[54px]');

    // Real functional wiring
    expect(sidebarSrc).toContain("detail: { tab: 'photos' }");
    expect(sidebarSrc).toContain("detail: { tab: 'all' }");
    expect(sidebarSrc).toContain("detail: { tab: 'personalization' }");
    expect(sidebarSrc).toContain('LiveScreenShareModal');
    expect(sidebarSrc).toContain('handleOpenConnectorsNavigation');
  });

  it('renders Pinned and Chats sections with long-press, three-dot menu, persistence, and load-more pagination', () => {
    expect(sidebarSrc).toMatch(/>\s*Pinned\s*</);
    expect(sidebarSrc).toMatch(/>\s*Chats\s*</);
    expect(sidebarSrc).toContain('LONG_PRESS_DURATION_MS');
    expect(sidebarSrc).toContain('handleChatItemTouchStart');
    expect(sidebarSrc).toContain('handleTogglePinConversation');
    expect(sidebarSrc).toContain('Pin chat');
    expect(sidebarSrc).toContain('Unpin');
    expect(sidebarSrc).toContain('listConversations');
    expect(sidebarSrc).toContain('getConversationsFromFirestore');
    expect(sidebarSrc).toContain('deleteConversation');
    expect(sidebarSrc).toContain('removePinnedConversation');
    expect(sidebarSrc).toContain('CHAT_PAGE_SIZE');
    expect(sidebarSrc).toContain('handleHistoryScroll');
    expect(sidebarSrc).toContain('Load more chats');
  });

  it('renders fixed bottom navigation with blue Chat pill button on left and circular profile button on right', () => {
    expect(sidebarSrc).toContain('data-testid="sidebar-bottom-nav"');
    expect(sidebarSrc).toContain('data-testid="sidebar-new-chat-button"');
    expect(sidebarSrc).toContain('bg-[#3366F5]');
    expect(sidebarSrc).toContain('<span>Chat</span>');
    expect(sidebarSrc).toContain('data-testid="sidebar-profile-button"');
    expect(sidebarSrc).toContain('data-testid="sidebar-settings-button"');
    expect(sidebarSrc).toContain('env(safe-area-inset-bottom)');
    // No logout button reintroduced
    expect(sidebarSrc).not.toContain('LogOut');
    expect(sidebarSrc).not.toContain('fbSignOut');
  });

  it('preserves mobile touch optimization, swipe-left close, and desktop collapsed rail', () => {
    expect(sidebarSrc).toContain('data-testid="sidebar-collapsed-rail"');
    expect(sidebarSrc).toContain('data-testid="sidebar-collapsed-settings-button"');
    expect(sidebarSrc).toContain('attachTapScrollDisambiguation');
    expect(sidebarSrc).toContain('createActionTapGuard(300)');
    expect(sidebarSrc).toContain('evaluateEdgeSwipeGesture');
    expect(sidebarSrc).toContain('triggerLightHaptic');
    expect(sidebarSrc).toContain('handleSidebarTouchMove');
  });
});
