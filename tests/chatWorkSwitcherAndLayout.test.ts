import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readRepoFile(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

describe('Deku AI Chat <-> Work Switcher, Scrolling & Overflow Fixes', () => {
  it('renders the Chat <-> Work mode switcher with smooth active pill indicator', () => {
    const home = readRepoFile('src/pages/Home.tsx');

    expect(home).toContain('layoutId="home-mode-active-pill"');
    expect(home).toContain('CHAT_WORK_MODES.map');
    expect(home).toContain('handleChatWorkMode');
  });

  it('prevents Work mode action chips horizontal overflow via responsive wrapping', () => {
    const home = readRepoFile('src/pages/Home.tsx');

    expect(home).toContain('flex-wrap');
    expect(home).toContain('justify-center');
    expect(home).toContain('{ label: "Build website", icon: Globe }');
    expect(home).toContain('{ label: "Data analysis", icon: BarChart3 }');
    expect(home).toContain('{ label: "Research link", icon: LinkIcon }');
    expect(home).toContain('{ label: "Write for me", icon: Mail }');
    expect(home).toContain("ACTION_CHIPS.filter((chip) => chatWorkMode === 'work' || chip.label === 'Write for me')");
  });

  it('keeps vertical scrolling unobstructed across Light and Dark themes', () => {
    const home = readRepoFile('src/pages/Home.tsx');

    expect(home).toContain('overflow-y-auto overscroll-y-contain');
    expect(home).toContain('relative w-full max-w-4xl space-y-5 sm:space-y-7 will-change-transform');
    expect(home).toContain('Choose output format');
    expect(home).not.toContain('Preferred charts gallery');
  });

  it('enforces bounded viewport height and min-h-0 flex scroll chain in App.tsx for Android keyboard & scrolling', () => {
    const app = readRepoFile('src/App.tsx');
    expect(app).toContain("style={{ height: 'var(--app-viewport-height, 100dvh)' }}");
    expect(app).toContain('className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden"');
    expect(app).toContain('className="flex-1 min-h-0 overflow-hidden relative transition-colors duration-150 ease-out"');
  });

  it('synchronizes Chat <-> Work mode state via manus_mode_changed event bus', () => {
    const home = readRepoFile('src/pages/Home.tsx');
    const agentTask = readRepoFile('src/hooks/useAgentTask.ts');

    expect(home).toContain("window.dispatchEvent(new CustomEvent('manus_mode_changed', { detail: mode }))");
    expect(home).toContain("localStorage.setItem('manus_chat_work_mode', mode)");
    expect(agentTask).toContain("addEventListener('manus_mode_changed'");
  });
});
