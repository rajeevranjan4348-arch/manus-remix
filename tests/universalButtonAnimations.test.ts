import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf-8');

describe('Universal button/feature animation layer', () => {
  it('mounts one delegated animation layer at the app root', () => {
    const app = read('src/App.tsx');
    expect(app).toContain("import { useUniversalButtonAnimations } from './hooks/useUniversalButtonAnimations';");
    expect(app).toContain('useUniversalButtonAnimations();');
  });

  it('covers buttons, role controls, summaries and opt-in feature cards', () => {
    const hook = read('src/hooks/useUniversalButtonAnimations.ts');
    expect(hook).toContain('button, [role="button"]');
    expect(hook).toContain('[role="tab"]');
    expect(hook).toContain('[role="menuitem"]');
    expect(hook).toContain('[role="option"]');
    expect(hook).toContain('summary');
    expect(hook).toContain('[data-deku-tap]');
    expect(hook).toContain('a[href]');
    expect(hook).toContain('CLICKABLE_FALLBACK');
    expect(hook).toContain('[class*="cursor-pointer"]');
    expect(hook).toContain("getAttribute('data-deku-tap') === 'off'");
  });

  it('respects disabled controls, reduced motion and performance modes', () => {
    const hook = read('src/hooks/useUniversalButtonAnimations.ts');
    expect(hook).toContain("hasAttribute('disabled')");
    expect(hook).toContain("aria-disabled') === 'true'");
    expect(hook).toContain('(prefers-reduced-motion: reduce)');
    expect(hook).toContain("dataset.perfMode === 'ultra-lite'");

    const css = read('src/manus-motion.css');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.deku-tap-burst/);
    expect(css).toContain('[data-perf-mode="ultra-lite"] .deku-tap-burst');
    expect(css).toContain('[data-perf-mode="saver"] .deku-tap-burst');
    expect(css).toContain('[data-perf-mode="saver"] :where(button');
  });

  it('uses a compositor-only burst with a bounded number of nodes', () => {
    const hook = read('src/hooks/useUniversalButtonAnimations.ts');
    expect(hook).toContain('MAX_CONCURRENT_BURSTS');
    expect(hook).toContain('BURST_LIFETIME_MS');
    expect(hook).toContain("burst.className = 'deku-tap-burst'");
    expect(hook).toContain("burst.addEventListener('animationend'");
    expect(hook).toContain("addEventListener('pointerdown'");
    expect(hook).toContain('{ passive: true }');
    expect(hook).toContain('event.detail !== 0');

    const css = read('src/manus-motion.css');
    expect(css).toContain('.deku-tap-burst');
    expect(css).toContain('@keyframes deku-tap-burst');
    expect(css).toContain('will-change: transform, opacity;');
    expect(css).toContain('contain: strict;');
  });

  it('adds a spring hover lift without replacing existing transitions', () => {
    const css = read('src/manus-motion.css');
    expect(css).toMatch(/@media \(hover: hover\) and \(pointer: fine\)[\s\S]*?scale: 1\.015/);
    expect(css).toContain('scale 170ms var(--manus-spring-bounce');
    expect(css).toContain('transform var(--manus-motion-fast');
    expect(css).toContain('background-color var(--manus-motion-fast');
    expect(css).toContain('[data-deku-pressed="true"]');
  });
});
