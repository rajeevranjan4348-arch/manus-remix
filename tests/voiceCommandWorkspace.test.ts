import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  WORKSPACE_VOICE_COMMAND_EVENT,
  executeAndLogVoiceCommand,
  matchVoiceCommand,
  stripVoiceWakePrefix,
} from '../src/lib/voiceCommands';
import {
  dispatchWorkspaceVoiceCommandAction,
  resolveHandsFreeVoiceTranscript,
  type WorkspaceVoiceCommandHandlers,
} from '../src/hooks/useVoiceCommandInterface';
import { getVoiceCommandHistory, resetSettings } from '../src/lib/settingsStore';

const ROOT = path.resolve(__dirname, '..');

function createMockStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

function createMockHandlers(): WorkspaceVoiceCommandHandlers {
  return {
    onStartTask: vi.fn(),
    onNewTask: vi.fn(),
    onStopTask: vi.fn(),
    onExportChat: vi.fn(),
    onNavigate: vi.fn(),
    onGoBack: vi.fn(),
    onOpenPanel: vi.fn(),
    onClosePanel: vi.fn(),
    onSetHistoryTab: vi.fn(),
    onSetSettingsTab: vi.fn(),
    onOpenSidebar: vi.fn(),
    onCloseSidebar: vi.fn(),
    onToggleSidebar: vi.fn(),
    onSetTheme: vi.fn(),
    onToggleTheme: vi.fn(),
    onOpenSearch: vi.fn(),
    onStopListening: vi.fn(),
  };
}

describe('Web Speech API Workspace Voice-Command Interface', () => {
  const originalLocalStorage = (globalThis as any).localStorage;
  const originalWindow = (globalThis as any).window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMockStorage(),
      configurable: true,
      writable: true,
    });
    const listeners = new Map<string, Set<EventListener>>();
    Object.defineProperty(globalThis, 'window', {
      value: {
        open: vi.fn(() => ({ closed: false })),
        dispatchEvent: vi.fn((event: Event) => {
          listeners.get(event.type)?.forEach((fn) => fn(event));
          return true;
        }),
        addEventListener: vi.fn((type: string, fn: EventListener) => {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type)!.add(fn);
        }),
        removeEventListener: vi.fn((type: string, fn: EventListener) => {
          listeners.get(type)?.delete(fn);
        }),
      },
      configurable: true,
      writable: true,
    });
    resetSettings();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('strips wake words and polite prefixes cleanly', () => {
    expect(stripVoiceWakePrefix('Hey Deku, open settings')).toEqual({
      text: 'open settings',
      hasWakeWord: true,
    });
    expect(stripVoiceWakePrefix('OK Deku please start task summarize notes')).toEqual({
      text: 'start task summarize notes',
      hasWakeWord: true,
    });
    expect(stripVoiceWakePrefix('Can you open history')).toEqual({
      text: 'open history',
      hasWakeWord: false,
    });
  });

  it('matches workspace navigation commands instead of falling back to external URLs', () => {
    const settingsCmd = matchVoiceCommand('Hey Deku, open settings');
    expect(settingsCmd?.action).toBe('workspace_navigate');
    expect(settingsCmd?.parameters).toEqual({ target: 'settings', tab: 'general' });

    const voiceSettingsCmd = matchVoiceCommand('open voice settings');
    expect(voiceSettingsCmd?.action).toBe('workspace_navigate');
    expect(voiceSettingsCmd?.parameters).toEqual({ target: 'settings', tab: 'voice' });

    const historyCmd = matchVoiceCommand('show chat history');
    expect(historyCmd?.action).toBe('workspace_navigate');
    expect(historyCmd?.parameters).toEqual({ target: 'history', tab: 'sessions' });

    const libraryCmd = matchVoiceCommand('open library');
    expect(libraryCmd?.action).toBe('workspace_navigate');
    expect(libraryCmd?.parameters).toEqual({ target: 'history', tab: 'all' });

    const scheduledCmd = matchVoiceCommand('go to scheduled tasks');
    expect(scheduledCmd?.action).toBe('workspace_navigate');
    expect(scheduledCmd?.parameters).toEqual({ target: 'scheduled' });

    const imagesCmd = matchVoiceCommand('open image studio');
    expect(imagesCmd?.action).toBe('workspace_navigate');
    expect(imagesCmd?.parameters).toEqual({ target: 'images' });

    const connectorsCmd = matchVoiceCommand('open connectors');
    expect(connectorsCmd?.action).toBe('workspace_navigate');
    expect(connectorsCmd?.parameters).toEqual({ target: 'connectors' });

    const pluginsCmd = matchVoiceCommand('open plugins');
    expect(pluginsCmd?.action).toBe('workspace_navigate');
    expect(pluginsCmd?.parameters).toEqual({ target: 'plugins' });

    const searchCmd = matchVoiceCommand('search chats for quarterly roadmap');
    expect(searchCmd?.action).toBe('workspace_navigate');
    expect(searchCmd?.parameters).toEqual({ target: 'search', query: 'quarterly roadmap' });

    // External URL commands continue to work unchanged
    const googleCmd = matchVoiceCommand('open google');
    expect(googleCmd?.action).toBe('open_url');
    expect(googleCmd?.url).toBe('https://www.google.com');
  });

  it('matches hands-free task initiation and task control commands', () => {
    const startTaskCmd = matchVoiceCommand('Hey Deku, start task summarize Q4 growth metrics');
    expect(startTaskCmd?.action).toBe('workspace_task');
    expect(startTaskCmd?.parameters).toEqual({
      taskAction: 'initiate_task',
      prompt: 'summarize Q4 growth metrics',
    });

    const websiteCmd = matchVoiceCommand('build a website for an artisanal coffee roaster');
    expect(websiteCmd?.action).toBe('workspace_task');
    expect(websiteCmd?.parameters?.taskAction).toBe('initiate_task');
    expect(websiteCmd?.parameters?.options).toEqual({ format: 'website' });

    const deepResearchCmd = matchVoiceCommand('deep research solid state battery manufacturers');
    expect(deepResearchCmd?.action).toBe('workspace_task');
    expect(deepResearchCmd?.parameters).toEqual({
      taskAction: 'initiate_task',
      prompt: 'solid state battery manufacturers',
      options: { mode: 'work', deepResearch: true },
    });

    const newChatCmd = matchVoiceCommand('start a new chat');
    expect(newChatCmd?.action).toBe('workspace_task');
    expect(newChatCmd?.parameters).toEqual({ taskAction: 'new_task' });

    const stopCmd = matchVoiceCommand('stop generating');
    expect(stopCmd?.action).toBe('workspace_task');
    expect(stopCmd?.parameters).toEqual({ taskAction: 'stop_task' });

    const exportJsonCmd = matchVoiceCommand('export conversation as json');
    expect(exportJsonCmd?.action).toBe('workspace_task');
    expect(exportJsonCmd?.parameters).toEqual({ taskAction: 'export_chat', format: 'json' });
  });

  it('dispatches navigation, task initiation, and UI actions to workspace handlers', () => {
    const handlers = createMockHandlers();

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('open voice settings')!, handlers)).toBe(true);
    expect(handlers.onSetSettingsTab).toHaveBeenCalledWith('voice');
    expect(handlers.onOpenPanel).toHaveBeenCalledWith('settings');

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('go to scheduled tasks')!, handlers)).toBe(true);
    expect(handlers.onClosePanel).toHaveBeenCalled();
    expect(handlers.onNavigate).toHaveBeenCalledWith('/scheduled');

    expect(
      dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('start task draft release notes')!, handlers)
    ).toBe(true);
    expect(handlers.onStartTask).toHaveBeenCalledWith('draft release notes', {});

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('export chat as json')!, handlers)).toBe(true);
    expect(handlers.onExportChat).toHaveBeenCalledWith('json');

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('switch to dark mode')!, handlers)).toBe(true);
    expect(handlers.onSetTheme).toHaveBeenCalledWith('dark');

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('open sidebar')!, handlers)).toBe(true);
    expect(handlers.onOpenSidebar).toHaveBeenCalled();

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('search chats for budget')!, handlers)).toBe(true);
    expect(handlers.onOpenSearch).toHaveBeenCalledWith('budget');

    expect(dispatchWorkspaceVoiceCommandAction(matchVoiceCommand('stop listening')!, handlers)).toBe(true);
    expect(handlers.onStopListening).toHaveBeenCalled();
  });

  it('resolves hands-free transcripts into commands, direct task prompts, or ignored noise', () => {
    const navRes = resolveHandsFreeVoiceTranscript('open plugins');
    expect(navRes.kind).toBe('command');

    const taskRes = resolveHandsFreeVoiceTranscript('compare react and svelte performance');
    expect(taskRes).toEqual({
      kind: 'initiate_task',
      prompt: 'compare react and svelte performance',
    });

    const wakeTaskRes = resolveHandsFreeVoiceTranscript('Hey Deku summarize');
    expect(wakeTaskRes).toEqual({
      kind: 'initiate_task',
      prompt: 'summarize',
    });

    const noiseRes = resolveHandsFreeVoiceTranscript('um');
    expect(noiseRes.kind).toBe('ignore');
  });

  it('emits manus_workspace_voice_command and logs history via executeAndLogVoiceCommand', async () => {
    const received: any[] = [];
    window.addEventListener(WORKSPACE_VOICE_COMMAND_EVENT, (e: any) => {
      received.push(e.detail);
    });

    const cmd = matchVoiceCommand('Hey Deku, open connectors')!;
    const res = await executeAndLogVoiceCommand(cmd, { source: 'voice_input' });

    expect(res.success).toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0].command.action).toBe('workspace_navigate');
    expect(received[0].command.parameters.target).toBe('connectors');
    expect(getVoiceCommandHistory()).toHaveLength(1);
    expect(getVoiceCommandHistory()[0].action).toBe('workspace_navigate');
  });

  it('wires useVoiceCommandInterface into App.tsx, Sidebar.tsx, VoiceInputButton.tsx, and useAgentTask.ts', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const sidebarSrc = fs.readFileSync(path.join(ROOT, 'src/components/layout/Sidebar.tsx'), 'utf8');
    const voiceBtnSrc = fs.readFileSync(path.join(ROOT, 'src/components/voice/VoiceInputButton.tsx'), 'utf8');
    const agentTaskSrc = fs.readFileSync(path.join(ROOT, 'src/hooks/useAgentTask.ts'), 'utf8');

    expect(appSrc).toContain('useVoiceCommandInterface');
    expect(sidebarSrc).toContain('manus_open_sidebar_search');
    expect(voiceBtnSrc).toContain("cmd.action === 'workspace_navigate'");
    expect(agentTaskSrc).toContain('isRecursiveTaskInitiation');
  });
});
