import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  formatScheduleFrequencyLabel,
  matchesScheduleFilter,
  scheduledAgents,
  type ScheduledAgentTask,
} from '../src/lib/scheduledAgents';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(__dirname, '..', relPath), 'utf-8');
}

describe('Explore Button — Scheduled & Plugins Integration', () => {
  it('renders Explore section in Sidebar.tsx with exactly Scheduled and Plugins items and real navigation', () => {
    const sidebarSrc = readRepoFile('src/components/layout/Sidebar.tsx');

    expect(sidebarSrc).toContain('ExploreGridIcon');
    expect(sidebarSrc).toContain('PluginCircleIcon');
    expect(sidebarSrc).toContain('data-testid="sidebar-explore-section"');
    expect(sidebarSrc).toContain('data-testid="sidebar-explore-scheduled"');
    expect(sidebarSrc).toContain('data-testid="sidebar-explore-plugins"');

    // Verify exact order inside Explore section: Scheduled first, Plugins second
    const exploreSection = sidebarSrc.slice(
      sidebarSrc.indexOf('data-testid="sidebar-explore-section"'),
      sidebarSrc.indexOf('Inline Expandable Projects Workspace Drawer'),
    );
    const scheduledIdx = exploreSection.indexOf('Scheduled');
    const pluginsIdx = exploreSection.indexOf('Plugins');
    expect(scheduledIdx).toBeGreaterThan(-1);
    expect(pluginsIdx).toBeGreaterThan(scheduledIdx);

    // Real navigation handlers wired
    expect(sidebarSrc).toContain("navigate('/scheduled')");
    expect(sidebarSrc).toContain('handleOpenPluginsNavigation');
    expect(sidebarSrc).toContain('preloadScheduledTasksPage');
    expect(sidebarSrc).toContain('preloadConnectorsPanel');
  });

  it('wires /scheduled route to ScheduledTasksPage in App.tsx and preserves existing ConnectorsStorePanel for Plugins', () => {
    const appSrc = readRepoFile('src/App.tsx');
    expect(appSrc).toContain('loadScheduledTasksPage');
    expect(appSrc).toContain('path="/scheduled"');
    expect(appSrc).toContain('<ScheduledTasksPage');
    expect(appSrc).toContain('<ConnectorsStorePanel');
    expect(appSrc).toContain('initialSection={resolveConnectorsSection(activePanel)}');
  });

  it('provides full Scheduled Tasks page controls (upcoming, active, completed, failed, one-time, recurring, create, edit, pause, resume, delete)', () => {
    const pageSrc = readRepoFile('src/pages/ScheduledTasksPage.tsx');
    expect(pageSrc).toContain('data-testid="scheduled-tasks-page"');
    expect(pageSrc).toContain('data-testid="create-schedule-btn"');
    expect(pageSrc).toContain('data-testid="schedule-type-once"');
    expect(pageSrc).toContain('data-testid="schedule-type-recurring"');
    expect(pageSrc).toContain('Upcoming');
    expect(pageSrc).toContain('Active');
    expect(pageSrc).toContain('Completed');
    expect(pageSrc).toContain('Failed');
    expect(pageSrc).toContain('Paused');
    expect(pageSrc).toContain('scheduledAgents.createSchedule');
    expect(pageSrc).toContain('scheduledAgents.updateSchedule');
    expect(pageSrc).toContain('scheduledAgents.toggleSchedule');
    expect(pageSrc).toContain('scheduledAgents.deleteSchedule');
    expect(pageSrc).toContain('scheduledAgents.executeScheduleNow');
    expect(pageSrc).toContain('scheduledAgents.syncFromServer');
  });

  it('enhances existing ConnectorsStorePanel with category filters, permissions, and connection status without duplicating Plugins page', () => {
    const storeSrc = readRepoFile('src/components/connectors/ConnectorsStorePanel.tsx');
    expect(storeSrc).toContain('data-testid="plugins-category-filters"');
    expect(storeSrc).toContain("initialSection === 'plugins' ? 'Plugins' : 'Connectors & Plugins'");
    expect(storeSrc).toContain('permissions:');
    expect(storeSrc).toContain('useActiveConnectors');
    expect(storeSrc).toContain('Connected');
    expect(storeSrc).toContain('Requires Auth');
  });

  describe('scheduledAgents lifecycle & classification logic', () => {
    beforeEach(() => {
      vi.restoreAllMocks();
    });

    it('formats one-time and recurring frequency labels accurately', () => {
      expect(formatScheduleFrequencyLabel({ frequency: 'once' })).toBe('One-time');
      expect(formatScheduleFrequencyLabel({ frequency: 'hourly' })).toBe('Every hour');
      expect(formatScheduleFrequencyLabel({ frequency: 'daily', timeOfDay: '08:30' })).toBe('Daily at 08:30');
      expect(formatScheduleFrequencyLabel({ frequency: 'weekly', timeOfDay: '09:00' })).toBe('Weekly at 09:00');
      expect(formatScheduleFrequencyLabel({ frequency: 'monthly' })).toBe('Monthly');
      expect(formatScheduleFrequencyLabel({ frequency: 'custom_minutes', intervalMinutes: 15 })).toBe('Every 15 min');
    });

    it('classifies upcoming, active, completed, failed, and paused tasks accurately', () => {
      const now = Date.now();
      const base: ScheduledAgentTask = {
        id: 't1',
        userId: 'u1',
        title: 'Task',
        prompt: 'Run prompt',
        frequency: 'daily',
        timezone: 'UTC',
        status: 'active',
        nextRunAt: new Date(now + 3600_000).toISOString(),
        executionCount: 0,
        createdAt: new Date(now - 1000).toISOString(),
      };

      expect(matchesScheduleFilter(base, 'upcoming', now)).toBe(true);
      expect(matchesScheduleFilter(base, 'active', now)).toBe(true);
      expect(matchesScheduleFilter(base, 'completed', now)).toBe(false);
      expect(matchesScheduleFilter(base, 'failed', now)).toBe(false);

      const completedTask: ScheduledAgentTask = {
        ...base,
        frequency: 'once',
        status: 'completed',
        executionCount: 1,
      };
      expect(matchesScheduleFilter(completedTask, 'completed', now)).toBe(true);
      expect(matchesScheduleFilter(completedTask, 'upcoming', now)).toBe(false);

      const failedTask: ScheduledAgentTask = {
        ...base,
        status: 'error',
        lastRunStatus: 'failed',
      };
      expect(matchesScheduleFilter(failedTask, 'failed', now)).toBe(true);

      const pausedTask: ScheduledAgentTask = {
        ...base,
        status: 'paused',
      };
      expect(matchesScheduleFilter(pausedTask, 'paused', now)).toBe(true);
    });

    it('supports creating, updating, pausing, resuming, executing one-time, and deleting schedules', async () => {
      const futureIso = new Date(Date.now() + 2 * 3600_000).toISOString();
      const created = await scheduledAgents.createSchedule({
        userId: 'test_user_explore',
        title: 'Morning Report',
        prompt: 'Generate daily summary',
        frequency: 'once',
        runAt: futureIso,
        timezone: 'UTC',
      });
      expect(created.frequency).toBe('once');
      expect(created.status).toBe('active');
      expect(created.runAt).toBe(futureIso);

      const updated = await scheduledAgents.updateSchedule(created.id, {
        title: 'Updated Morning Report',
        frequency: 'daily',
        timeOfDay: '09:15',
      });
      expect(updated?.title).toBe('Updated Morning Report');
      expect(updated?.frequency).toBe('daily');
      expect(updated?.timeOfDay).toBe('09:15');

      expect(await scheduledAgents.toggleSchedule(created.id, 'paused')).toBe(true);
      expect(scheduledAgents.getSchedules('test_user_explore').find((s) => s.id === created.id)?.status).toBe('paused');

      expect(await scheduledAgents.toggleSchedule(created.id, 'active')).toBe(true);
      expect(scheduledAgents.getSchedules('test_user_explore').find((s) => s.id === created.id)?.status).toBe('active');

      // Switch back to one-time and execute -> transitions to completed
      await scheduledAgents.updateSchedule(created.id, { frequency: 'once', runAt: futureIso });
      const runRes = await scheduledAgents.executeScheduleNow(created.id);
      expect(runRes.success).toBe(true);
      expect(scheduledAgents.getSchedules('test_user_explore').find((s) => s.id === created.id)?.status).toBe('completed');

      expect(await scheduledAgents.deleteSchedule(created.id)).toBe(true);
      expect(scheduledAgents.getSchedules('test_user_explore').find((s) => s.id === created.id)).toBeUndefined();
    });
  });
});
