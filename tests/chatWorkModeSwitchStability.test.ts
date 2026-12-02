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

  it('keeps a single source of truth for the mode in the header', () => {
    // The header used to hold its own copy of the mode, seeded from
    // localStorage and never updated - a second, silently divergent source.
    expect(TOPBAR).not.toContain('setActiveMode');
    expect(TOPBAR).not.toContain('handleToggleMode');
    expect(TOPBAR).not.toContain("localStorage.getItem('manus_chat_work_mode')");
  });

  it('does not centre the home composition with leftover flex space', () => {
    // my-auto absorbed whatever vertical space was left over. The Work-mode
    // gallery is taller, so the leftover space collapsed and the whole
    // composition - including the message composer - snapped upward.
    expect(HOME).not.toMatch(/space-y-5 sm:space-y-7 my-auto/);
    expect(HOME).toContain('homeTopOffset');
    expect(HOME).toContain('homeCompositionRef');
    expect(HOME).toContain('homeComposerBlockRef');
  });

  it('measures the composition offset from the stable part only', () => {
    const recompute = HOME.match(/const recomputeHomeTopOffset[\s\S]*?\n  \}, \[\]\);/);
    expect(recompute).not.toBeNull();
    expect(recompute![0]).toContain('composerBlock.offsetTop + composerBlock.offsetHeight');
    expect(recompute![0]).toContain('composition.offsetHeight');
  });
});
