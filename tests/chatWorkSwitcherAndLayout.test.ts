import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('Deku AI Chat <-> Work Switcher, Scrolling & Overflow Fixes', () => {
  it('uses an equal-width 2-column switcher with a single persistent GPU sliding pill (no layoutId jump/flicker)', () => {
    const home = readRepoFile('src/pages/Home.tsx');

    // Never use viewport-measured Framer Motion layoutId for the mode pill
    expect(home).not.toContain('layoutId="home-mode-active-pill"');

    // Equal-width grid container for identical Chat & Work button dimensions
    expect(home).toContain('data-testid="home-mode-switcher"');
    expect(home).toContain('inline-grid grid-cols-2 items-center p-1 rounded-full');

    // Single persistent pill using transform translate3d + 220ms ease-in-out
    expect(home).toContain('data-testid="home-mode-active-pill"');
    expect(home).toContain("chatWorkMode === 'work' ? 'translate3d(100%, 0, 0)' : 'translate3d(0%, 0, 0)'");
    expect(home).toContain('transition-transform duration-[220ms] ease-in-out');
    expect(home).toContain('w-[calc(50%-0.25rem)]');

    // Both buttons render with deterministic testids and active state attributes
    expect(home).toContain('data-testid={`home-mode-btn-${mode.id}`}');
    expect(home).toContain("data-active={active ? 'true' : 'false'}");
  });

  it('prevents Work mode action chips horizontal overflow via responsive wrapping', () => {
    const home = readRepoFile('src/pages/Home.tsx');
    const chipsMatch = home.match(/data-testid="home-action-chips"[\s\S]*?>/);
    expect(chipsMatch).not.toBeNull();
    const chipsContainer = chipsMatch![0];

    expect(chipsContainer).toContain('flex-wrap');
    expect(chipsContainer).toContain('justify-center');
    expect(chipsContainer).toContain('max-w-full');
    expect(chipsContainer).not.toContain('whitespace-nowrap');

    // Preserves all 4 quick-action chips and filter behavior
    expect(home).toContain('{ label: "Build website", icon: Globe }');
    expect(home).toContain('{ label: "Data analysis", icon: BarChart3 }');
    expect(home).toContain('{ label: "Research link", icon: LinkIcon }');
    expect(home).toContain('{ label: "Write for me", icon: Mail }');
    expect(home).toContain("ACTION_CHIPS.filter((chip) => chatWorkMode === 'work' || chip.label === 'Write for me')");
  });

  it('keeps vertical scrolling unobstructed while vertically centering the hero stack identically across Light and Dark themes', () => {
    const home = readRepoFile('src/pages/Home.tsx');
    const scrollContainerMatch = home.match(/data-testid="home-scroll-container"[\s\S]*?>/);
    expect(scrollContainerMatch).not.toBeNull();
    const scrollTag = scrollContainerMatch![0];

    expect(scrollTag).toContain('flex flex-col');
    expect(scrollTag).toContain('overflow-x-hidden');
    expect(scrollTag).toContain('overflow-y-auto');
    expect(scrollTag).toContain('overscroll-y-contain');
    expect(scrollTag).toContain('min-h-0');
    expect(scrollTag).toContain('env(safe-area-inset-bottom');
    // Must not restrict nested touch scrolling with touch-pan-y on the outer scroll root
    expect(scrollTag).not.toContain('touch-pan-y');

    // Inner wrapper uses safe Flexbox my-auto centering (centers Chat mode like reference and collapses cleanly to 0 for Work scrolling)
    expect(home).toContain('mx-auto my-auto w-full max-w-4xl min-w-0 space-y-4 sm:space-y-6');
    expect(home).toContain('chatWorkMode === \'work\' ? "pt-5 pb-14 sm:pt-8 sm:pb-16" : "py-6 sm:py-8"');

    // Work mode gallery preserves Choose output format with Preferred charts gallery removed
    expect(home).toContain('data-testid="work-mode-gallery"');
    expect(home).toContain('Choose output format');
    expect(home).not.toContain('Preferred charts gallery');
  });

  it('enforces bounded viewport height and min-h-0 flex scroll chain in App.tsx for Android keyboard & scrolling', () => {
    const app = readRepoFile('src/App.tsx');
    expect(app).toContain("style={{ height: 'var(--app-viewport-height, 100dvh)' }}");
    expect(app).toContain('className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden"');
    expect(app).toContain('className="flex-1 min-h-0 overflow-hidden relative transition-colors duration-150 ease-out"');
  });

  it('synchronizes Chat <-> Work mode state bi-directionally between Home.tsx and Topbar.tsx', () => {
    const home = readRepoFile('src/pages/Home.tsx');
    const topbar = readRepoFile('src/components/layout/Topbar.tsx');

    expect(home).toContain("window.dispatchEvent(new CustomEvent('manus_mode_changed', { detail: mode }))");
    expect(home).toContain("window.addEventListener('manus_mode_changed', handleExternalModeChange)");
    expect(home).toContain('if (chatWorkModeRef.current === mode) return;');

    expect(topbar).toContain("window.addEventListener('manus_mode_changed', handleModeChanged)");
    expect(topbar).toContain("window.dispatchEvent(new CustomEvent('manus_mode_changed', { detail: mode }))");
  });
});
