import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const HOME = readFileSync(resolve(ROOT, 'src/pages/Home.tsx'), 'utf-8');
const TOPBAR = readFileSync(resolve(ROOT, 'src/components/layout/Topbar.tsx'), 'utf-8');
const STORE = readFileSync(resolve(ROOT, 'src/lib/settingsStore.ts'), 'utf-8');
const AGENT_TASK = readFileSync(resolve(ROOT, 'src/hooks/useAgentTask.ts'), 'utf-8');

describe('Chat / Work mode switch', () => {
  it('broadcasts manus_mode_changed from the one switch that actually exists', () => {
    const handler = HOME.match(/const handleChatWorkMode[\s\S]*?\n  \};/);
    expect(handler).not.toBeNull();
    expect(handler![0]).toContain('manus_mode_changed');
    expect(handler![0]).toContain("localStorage.setItem('manus_chat_work_mode'");
  });

  it('broadcasts manus_mode_changed when the default mode changes', () => {
    const block = STORE.match(/if \(updates\.defaultMode\)[\s\S]*?\n    \}/);
    expect(block).not.toBeNull();
    expect(block![0]).toContain('manus_mode_changed');
  });

  it('has a live listener for manus_mode_changed', () => {
    expect(AGENT_TASK).toContain("addEventListener('manus_mode_changed'");
  });

  it('keeps a single source of truth for the mode via localStorage and manus_mode_changed event bus', () => {
    expect(HOME).toContain("localStorage.getItem('manus_chat_work_mode')");
    expect(HOME).toContain("window.dispatchEvent(new CustomEvent('manus_mode_changed', { detail: mode }))");
    expect(TOPBAR).toContain('useSelectedModel');
  });

  it('centers the home composition cleanly with responsive spacing', () => {
    expect(HOME).toContain('relative w-full max-w-4xl space-y-5 sm:space-y-7 will-change-transform');
  });

  it('uses homeTopOffset and homeCompositionRef to anchor the Chat/Work composition layout', () => {
    expect(HOME).toContain('homeTopOffset');
    expect(HOME).toContain('homeCompositionRef');
    expect(HOME).toContain('homeComposerBlockRef');
  });
});
