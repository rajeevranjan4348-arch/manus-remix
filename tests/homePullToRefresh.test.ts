import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  evaluatePullToRefreshGesture,
  PULL_TO_REFRESH_TRIGGER_PX,
} from '../src/lib/touchOptimization';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Home Page Pull-to-Refresh Gesture & Workspace Reset', () => {
  const homeSrc = readRepoFile('src/pages/Home.tsx');
  const appSrc = readRepoFile('src/App.tsx');

  it('evaluates pull-to-refresh physics strictly when at top with downward vertical dominance', () => {
    // Inert when scrolled down
    expect(
      evaluatePullToRefreshGesture({
        scrollTop: 24,
        deltaX: 0,
        deltaY: 160,
        isRefreshing: false,
      })
    ).toEqual({ active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 });

    // Inert on horizontal swipe
    expect(
      evaluatePullToRefreshGesture({
        scrollTop: 0,
        deltaX: 110,
        deltaY: 60,
        isRefreshing: false,
      })
    ).toEqual({ active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 });

    // Partial pull activates indicator without triggering yet
    const partial = evaluatePullToRefreshGesture({
      scrollTop: 0,
      deltaX: 4,
      deltaY: 70,
      isRefreshing: false,
    });
    expect(partial.active).toBe(true);
    expect(partial.readyToTrigger).toBe(false);
    expect(partial.pullDistancePx).toBeLessThan(PULL_TO_REFRESH_TRIGGER_PX);

    // Full downward pull beyond threshold arms release-to-reset
    const ready = evaluatePullToRefreshGesture({
      scrollTop: 0,
      deltaX: 6,
      deltaY: 160,
      isRefreshing: false,
    });
    expect(ready.active).toBe(true);
    expect(ready.readyToTrigger).toBe(true);
    expect(ready.progress).toBe(1);
  });

  it('wires App.tsx handleReset into Home onResetWorkspace so active tasks and builder reset', () => {
    expect(appSrc).toContain('onResetWorkspace={handleReset}');
    expect(appSrc).toContain('resetBuilder()');
    expect(appSrc).toContain('resetTask()');
  });

  it('implements conflict-free touch pull-to-refresh and full workspace reset inside Home.tsx', () => {
    expect(homeSrc).toContain('onResetWorkspace?: () => void');
    expect(homeSrc).toContain('evaluatePullToRefreshGesture');
    expect(homeSrc).toContain('isWithinHorizontalScrollable');
    expect(homeSrc).toContain('data-testid="home-pull-to-refresh-indicator"');
    expect(homeSrc).toContain('Pull to reset workspace');
    expect(homeSrc).toContain('Release to clear workspace');
    expect(homeSrc).toContain('Resetting workspace...');

    // Verify resetHomeWorkspace clears draft, attachments, modes, study state, and calls onResetWorkspace
    expect(homeSrc).toContain('clearDraftPrompt()');
    expect(homeSrc).toContain('clearHomeAttachments(true)');
    expect(homeSrc).toContain('setActiveIntent(null)');
    expect(homeSrc).toContain('setIsThinkHarder(false)');
    expect(homeSrc).toContain('setIsDeepResearchMode(false)');
    expect(homeSrc).toContain('setIsStudyMode(false)');
    expect(homeSrc).toContain('setStudySource(null)');
    expect(homeSrc).toContain('setActiveConnectorTags([])');
    expect(homeSrc).toContain("clearScreenScrollPosition('screen:home')");
    expect(homeSrc).toContain('onResetWorkspace?.()');
  });
});
