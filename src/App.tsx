import React, { useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useParams, useLocation } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { toast } from 'sonner';
import { Sidebar } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { useAgentTask } from './hooks/useAgentTask';
import { useRobotEventBridge } from './hooks/useRobotLifecycle';
import { useWebsiteBuilder } from './hooks/useWebsiteBuilder';
import { isWorkModeBuildRequest, planProjectRequest } from './lib/projectPlanning';
import { BlinkProvider, BlinkAuthProvider, useBlinkAuth } from '@blinkdotnew/react';
import { FirebaseProvider } from './context/FirebaseContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import {
  SIDEBAR_SEARCH_OPEN_EVENT,
  useVoiceCommandInterface,
} from './hooks/useVoiceCommandInterface';
import { Toaster } from './components/ui/sonner';
import { configureHighQualityTTS } from './lib/audioPipeline';
import {
  startPerformanceMonitoring,
  getActivePerformanceProfile,
  applyPerformanceProfileToDOM,
} from './lib/performanceEngine';
import { startRecoveryMonitoring } from './lib/recoveryController';
import { getSettings } from './lib/settingsStore';
import { emitRobotLifecycleEvent } from './lib/robotStateMachine';
import { applyViewDensityToDocument } from './lib/viewDensity';
import {
  evaluateEdgeSwipeGesture,
  initMobileViewportSync,
  isWithinHorizontalScrollable,
  triggerLightHaptic,
} from './lib/touchOptimization';

import { ErrorBoundary } from './components/common/ErrorBoundary';
import {
  ActiveWorkspacePanel,
  buildSearchWithPanel,
  isConnectorsPanelActive,
  parsePanelFromSearch,
  resolveConnectorsSection,
  shouldExitBeforeEnterPanel,
} from './lib/panelNavigation';
import { WORKSPACE_PANEL_EXIT_BEFORE_ENTER_MS } from './lib/panelMotion';

import { Home } from './pages/Home';
import {
  dismissBootLoader,
  loadAndroidConnectorsSettings,
  loadAndroidVoiceSettings,
  loadChatView,
  loadConnectorsStorePanel,
  loadGalaxyCollectionPage,
  loadHistoryPanel,
  loadImageStudioPage,
  loadMyAIChat,
  loadScheduledTasksPage,
  loadSettingsModal,
  loadTagAnalyticsModal,
  loadWebsiteBuilderView,
  preloadChatView,
  scheduleWorkspaceWarmup,
} from './lib/instantPreload';

const ChatView = lazy(loadChatView);
// Lazy-load Work Mode, Image Studio, Scheduled Tasks, E2B sandbox preview, editors, and heavy secondary panels (cached & pre-warmed)
const WebsiteBuilderView = lazy(loadWebsiteBuilderView);
const ImageStudioPage = lazy(loadImageStudioPage);
const ScheduledTasksPage = lazy(loadScheduledTasksPage);
const HistoryPanel = lazy(loadHistoryPanel);
const SettingsModal = lazy(loadSettingsModal);
const ConnectorsStorePanel = lazy(loadConnectorsStorePanel);
const TagAnalyticsModal = lazy(loadTagAnalyticsModal);
const AndroidVoiceSettings = lazy(loadAndroidVoiceSettings);
const AndroidConnectorsSettings = lazy(loadAndroidConnectorsSettings);
const MyAIChat = lazy(loadMyAIChat);
const GalaxyCollectionPage = lazy(loadGalaxyCollectionPage);

function RouteLoadingFallback() {
  return (
    <div
      className="relative h-full w-full overflow-hidden"
      role="status"
      aria-label="Loading view"
    >
      <div className="deku-route-progress-track">
        <div className="deku-route-progress-bar" />
      </div>
    </div>
  );
}

const PROJECT_ID = (import.meta as any).env?.VITE_BLINK_PROJECT_ID || 'manus-agent-clone-tkzhogvs';
const PUBLISHABLE_KEY = (import.meta as any).env?.VITE_BLINK_PUBLISHABLE_KEY || '';

// Wrapper for ChatView to handle route task params
function TaskView({ 
  useAgentTaskResult, 
  onReset 
}: { 
  useAgentTaskResult: ReturnType<typeof useAgentTask>, 
  onReset: () => void 
}) {
  const { taskId } = useParams();
  const { loadTask, resetTask, stopTask, currentTask, messages, steps, reorderSteps, result, chartData, taskStatus, phase, exportToPDF, sendMessage, editMessage, reactToMessage, messageReactions, appendVoiceExchange, isLoading, activities } = useAgentTaskResult;
  const activeTaskId = taskId || useAgentTaskResult.taskId || '';

  useEffect(() => {
    if (taskId) {
      loadTask(taskId);
    }
  }, [taskId]);

  const effectiveStatus = (isLoading && taskStatus === 'idle' ? 'running' : taskStatus) as
    | 'idle'
    | 'running'
    | 'completed'
    | 'error';

  if (!currentTask && !taskId) return null;

  return (
    <ErrorBoundary
      title="Error loading task view"
      description="We encountered a problem loading this chat session. You can try reloading the view or creating a new task."
      onReset={resetTask}
    >
      <div className="flex h-full w-full min-w-0 relative overflow-hidden">
        <div className="flex-1 min-w-0 h-full relative flex flex-col">
          <div className="flex-1 min-h-0 relative">
            <ChatView
              taskId={activeTaskId}
              activities={activities}
              prompt={currentTask?.prompt || ''}
              messages={messages}
              steps={steps}
              onReorderSteps={reorderSteps}
              result={result}
              chartData={chartData}
              status={effectiveStatus}
              phase={phase}
              onReset={onReset}
              onExport={exportToPDF}
              onSubmit={sendMessage}
              onEditMessage={editMessage}
              messageReactions={messageReactions}
              onReactToMessage={reactToMessage}
              onVoiceExchangeComplete={appendVoiceExchange}
              onStop={stopTask}
              isLoading={isLoading}
            />
          </div>
        </div>
      </div>
    </ErrorBoundary>
  );
}

function AppContent() {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    emitRobotLifecycleEvent({ type: 'ROUTE_CHANGED', route: location.pathname });
  }, [location.pathname]);
  const { setTheme, toggleTheme } = useTheme();
  const [isSidebarOpen, setIsSidebarOpen] = React.useState(false);
  const [activePanel, setActivePanel] = React.useState<ActiveWorkspacePanel>(() =>
    parsePanelFromSearch(location.search)
  );
  // `renderedPanel` implements exitBeforeEnter sequencing: when switching directly between
  // two distinct workspace panels, `renderedPanel` first clears to `null` so the outgoing
  // panel's spring-out exit animation completes before the incoming panel mounts/opens.
  const [renderedPanel, setRenderedPanel] = React.useState<ActiveWorkspacePanel>(() =>
    parsePanelFromSearch(location.search)
  );
  const renderedPanelRef = React.useRef<ActiveWorkspacePanel>(renderedPanel);
  const exitBeforeEnterTimerRef = React.useRef<number | null>(null);
  const lastConnectorsSectionRef = React.useRef<'connectors' | 'plugins'>(
    resolveConnectorsSection(parsePanelFromSearch(location.search))
  );
  const [historyInitialTab, setHistoryInitialTab] = React.useState<'sessions' | 'all' | 'photos' | 'videos' | 'docs'>('sessions');
  const [settingsInitialTab, setSettingsInitialTab] = React.useState<'general' | 'robot' | 'ai' | 'personalization' | 'voice' | 'data' | 'about'>('general');
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = React.useState(false);

  if (isConnectorsPanelActive(renderedPanel)) {
    lastConnectorsSectionRef.current = resolveConnectorsSection(renderedPanel);
  } else if (isConnectorsPanelActive(activePanel)) {
    lastConnectorsSectionRef.current = resolveConnectorsSection(activePanel);
  }

  const isHistoryOpen = renderedPanel === 'history';
  const isSettingsOpen = renderedPanel === 'settings';
  const isConnectorsOpen = isConnectorsPanelActive(renderedPanel);
  const isTagAnalyticsOpen = renderedPanel === 'analytics';

  // Latch lazy workspace panels after first open so spring close/exit transitions can complete cleanly
  const [loadedPanels, setLoadedPanels] = React.useState(() => ({
    history: activePanel === 'history',
    settings: activePanel === 'settings',
    connectors: isConnectorsPanelActive(activePanel),
    analytics: activePanel === 'analytics',
  }));

  React.useEffect(() => {
    const panelToLatch = renderedPanel ?? activePanel;
    if (!panelToLatch) return;
    setLoadedPanels((prev) => {
      const nextHistory = prev.history || panelToLatch === 'history';
      const nextSettings = prev.settings || panelToLatch === 'settings';
      const nextConnectors = prev.connectors || isConnectorsPanelActive(panelToLatch);
      const nextAnalytics = prev.analytics || panelToLatch === 'analytics';
      if (
        nextHistory === prev.history &&
        nextSettings === prev.settings &&
        nextConnectors === prev.connectors &&
        nextAnalytics === prev.analytics
      ) {
        return prev;
      }
      return {
        history: nextHistory,
        settings: nextSettings,
        connectors: nextConnectors,
        analytics: nextAnalytics,
      };
    });
  }, [activePanel, renderedPanel]);

  // Orchestrate exitBeforeEnter transition when switching between distinct workspace panels
  React.useEffect(() => {
    const currentRendered = renderedPanelRef.current;
    const isMidExitHandoff = exitBeforeEnterTimerRef.current !== null;

    if (exitBeforeEnterTimerRef.current !== null) {
      window.clearTimeout(exitBeforeEnterTimerRef.current);
      exitBeforeEnterTimerRef.current = null;
    }

    if (currentRendered === activePanel && !isMidExitHandoff) {
      return;
    }

    const requiresExitPhase =
      shouldExitBeforeEnterPanel(currentRendered, activePanel) ||
      (isMidExitHandoff && activePanel !== null);

    if (!requiresExitPhase) {
      renderedPanelRef.current = activePanel;
      setRenderedPanel(activePanel);
      return;
    }

    // Phase 1 (Exit): Close outgoing panel so its spring-out animation completes gracefully
    if (renderedPanelRef.current !== null) {
      renderedPanelRef.current = null;
      setRenderedPanel(null);
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const exitDelayMs = prefersReducedMotion ? 0 : WORKSPACE_PANEL_EXIT_BEFORE_ENTER_MS;

    // Phase 2 (Enter): Open incoming panel after the outgoing spring-out completes
    exitBeforeEnterTimerRef.current = window.setTimeout(() => {
      exitBeforeEnterTimerRef.current = null;
      renderedPanelRef.current = activePanel;
      setRenderedPanel(activePanel);
    }, exitDelayMs);
  }, [activePanel]);

  React.useEffect(() => {
    return () => {
      if (exitBeforeEnterTimerRef.current !== null) {
        window.clearTimeout(exitBeforeEnterTimerRef.current);
        exitBeforeEnterTimerRef.current = null;
      }
    };
  }, []);

  // Keep activePanel synchronized with URL query param on browser navigation/refresh
  React.useEffect(() => {
    const panelFromUrl = parsePanelFromSearch(location.search);
    setActivePanel((prev) => (prev === panelFromUrl ? prev : panelFromUrl));
  }, [location.search]);

  const syncPanelToUrl = useCallback(
    (nextPanel: ActiveWorkspacePanel) => {
      const nextSearch = buildSearchWithPanel(location.search, nextPanel);
      if (nextSearch !== location.search) {
        navigate(
          { pathname: location.pathname, search: nextSearch },
          { replace: true },
        );
      }
    },
    [location.pathname, location.search, navigate],
  );

  const panelHistoryRef = React.useRef<Array<Exclude<ActiveWorkspacePanel, null>>>([]);

  const openWorkspacePanel = useCallback(
    (
      nextPanel: Exclude<ActiveWorkspacePanel, null>,
      options?: { closeSidebar?: boolean },
    ) => {
      if (activePanel && activePanel !== nextPanel) {
        panelHistoryRef.current = [...panelHistoryRef.current.filter((p) => p !== activePanel), activePanel];
      }
      // Synchronously update panel state and preserve current pathname BEFORE dismissing sidebar
      setActivePanel(nextPanel);
      syncPanelToUrl(nextPanel);
      if (options?.closeSidebar !== false) {
        setIsSidebarOpen(false);
      }
    },
    [activePanel, syncPanelToUrl],
  );

  const goBackWorkspacePanel = useCallback(() => {
    const previous = panelHistoryRef.current.pop() ?? null;
    setActivePanel(previous);
    syncPanelToUrl(previous);
  }, [syncPanelToUrl]);

  const closeWorkspacePanel = useCallback(() => {
    panelHistoryRef.current = [];
    setActivePanel(null);
    syncPanelToUrl(null);
  }, [syncPanelToUrl]);

  React.useEffect(() => {
    const handleGmpQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleGmpQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', handleGmpQuotaExceeded);
  }, []);
  useBlinkAuth();
  // Central bridge: real SSE / task / tool / voice / Work Mode events -> robot.
  useRobotEventBridge();

  // Data analysis hook
  const agentTask = useAgentTask();
  const { startTask, resetTask } = agentTask;

  // Dismiss instant boot loading screen on first painted frame & pre-warm workspace chunks
  React.useLayoutEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      dismissBootLoader();
      scheduleWorkspaceWarmup();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Non-blocking initialization of Web Speech API & audio pipeline
  React.useEffect(() => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as any).requestIdleCallback(() => configureHighQualityTTS());
    } else {
      setTimeout(() => configureHighQualityTTS(), 250);
    }
  }, []);

  // Apply persisted View Density CSS variables on startup and settings updates
  React.useEffect(() => {
    applyViewDensityToDocument(getSettings().viewDensity);
    const handleSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail && detail.viewDensity !== undefined) {
        applyViewDensityToDocument(detail.viewDensity);
      } else {
        applyViewDensityToDocument(getSettings().viewDensity);
      }
    };
    window.addEventListener('manus_settings_updated', handleSettingsUpdated);
    return () => window.removeEventListener('manus_settings_updated', handleSettingsUpdated);
  }, []);

  // Synchronize Android/iOS VisualViewport & virtual keyboard height so composers never get covered
  React.useEffect(() => {
    return initMobileViewportSync();
  }, []);

  // Conflict-free left-edge swipe to open mobile sidebar drawer on touchscreen devices
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let tracking = false;

    const onTouchStart = (e: TouchEvent) => {
      if (isSidebarOpen || activePanel || window.innerWidth >= 1024 || e.touches.length !== 1) {
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      if (touch.clientX > 28) {
        tracking = false;
        return;
      }
      if (isWithinHorizontalScrollable(e.target)) {
        tracking = false;
        return;
      }
      // Do not open sidebar while a modal/dialog/context menu is open
      if (document.querySelector('[data-testid="message-context-menu"], [role="dialog"], [role="alertdialog"]')) {
        tracking = false;
        return;
      }
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
      tracking = true;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking || e.changedTouches.length === 0) return;
      tracking = false;
      const touch = e.changedTouches[0];
      if (
        evaluateEdgeSwipeGesture({
          mode: 'open',
          startX,
          startY,
          endX: touch.clientX,
          endY: touch.clientY,
          durationMs: Date.now() - startTime,
        })
      ) {
        triggerLightHaptic(10);
        setIsSidebarOpen(true);
      }
    };

    const onTouchCancel = () => {
      tracking = false;
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchCancel);
    };
  }, [isSidebarOpen, activePanel]);

  // Initialize Ultra-Lite Performance Engine (2GB RAM Android Target) & adaptive battery/visibility hooks
  React.useEffect(() => {
    const stopMonitoring = startPerformanceMonitoring();
    let batteryManager: any = null;
    let disposed = false;
    let adaptivePerformanceDegraded = false;

    const updatePerformanceMode = () => {
      if (disposed) return;
      const activeProfile = getActivePerformanceProfile();
      const batteryLow = Boolean(batteryManager && !batteryManager.charging && batteryManager.level <= 0.2);
      const batteryCritical = Boolean(batteryManager && !batteryManager.charging && batteryManager.level <= 0.1);
      const hidden = document.visibilityState === 'hidden';
      const effectiveMode = adaptivePerformanceDegraded || batteryCritical
        ? 'ultra-lite'
        : activeProfile === 'ultra-lite' ? 'ultra-lite' : batteryLow ? 'saver' : activeProfile;
      applyPerformanceProfileToDOM(effectiveMode);
      document.documentElement.dataset.batteryLow = batteryLow ? 'true' : 'false';
      document.documentElement.dataset.batteryState = batteryCritical
        ? 'critical'
        : batteryLow
          ? 'low'
          : 'normal';
      document.documentElement.dataset.pageHidden = hidden ? 'true' : 'false';
    };

    const stopRecoveryMonitoring = startRecoveryMonitoring({
      onPerformanceDegraded: (degraded) => {
        adaptivePerformanceDegraded = degraded;
        updatePerformanceMode();
      },
    });

    const onVisibilityChange = () => updatePerformanceMode();
    const onMotionPreferenceChange = () => updatePerformanceMode();
    const onPerfProfileChange = () => updatePerformanceMode();
    const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
    motionPreference?.addEventListener?.('change', onMotionPreferenceChange);
    window.addEventListener('manus_performance_profile_changed', onPerfProfileChange);

    const batteryApi = (navigator as any).getBattery;
    if (typeof batteryApi === 'function') {
      batteryApi.call(navigator).then((battery: any) => {
        if (disposed) return;
        batteryManager = battery;
        battery.addEventListener?.('levelchange', updatePerformanceMode);
        battery.addEventListener?.('chargingchange', updatePerformanceMode);
        updatePerformanceMode();
      }).catch(() => updatePerformanceMode());
    } else {
      updatePerformanceMode();
    }

    return () => {
      disposed = true;
      stopMonitoring();
      stopRecoveryMonitoring();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionPreference?.removeEventListener?.('change', onMotionPreferenceChange);
      window.removeEventListener('manus_performance_profile_changed', onPerfProfileChange);
      batteryManager?.removeEventListener?.('levelchange', updatePerformanceMode);
      batteryManager?.removeEventListener?.('chargingchange', updatePerformanceMode);
    };
  }, []);

  // Global keyboard shortcuts (Ctrl+H: History, Ctrl+, : Settings) with mutual exclusion of heavy panels
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setHistoryInitialTab('sessions');
        if (activePanel === 'history') {
          closeWorkspacePanel();
        } else {
          openWorkspacePanel('history');
        }
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === ',' || e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setSettingsInitialTab('general');
        if (activePanel === 'settings') {
          closeWorkspacePanel();
        } else {
          openWorkspacePanel('settings');
        }
      }
    };
    const handleOpenSettings = (e: any) => {
      const tab = e?.detail?.tab || 'general';
      setSettingsInitialTab(tab);
      openWorkspacePanel('settings');
    };
    const handleOpenHistory = (e?: any) => {
      const tab = e?.detail?.tab || 'sessions';
      setHistoryInitialTab(tab);
      openWorkspacePanel('history');
    };
    const handleOpenConnectorsEvent = () => {
      openWorkspacePanel('connectors');
    };
    const handleOpenPluginsEvent = () => {
      openWorkspacePanel('plugins');
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('manus_open_settings', handleOpenSettings);
    window.addEventListener('manus_open_history', handleOpenHistory);
    window.addEventListener('manus_open_connectors', handleOpenConnectorsEvent);
    window.addEventListener('manus_open_plugins', handleOpenPluginsEvent);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('manus_open_settings', handleOpenSettings);
      window.removeEventListener('manus_open_history', handleOpenHistory);
      window.removeEventListener('manus_open_connectors', handleOpenConnectorsEvent);
      window.removeEventListener('manus_open_plugins', handleOpenPluginsEvent);
    };
  }, [activePanel, closeWorkspacePanel, openWorkspacePanel]);

  // Website builder hook
  const {
    startBuilding,
    resetBuilder,
    refineProject,
    exportProject,
    prepareDeployment,
    refreshFiles,
    readFile,
    currentTask: websiteTask,
    plan: websitePlan,
    steps: websiteSteps,
    taskStatus: websiteStatus,
    previewUrl,
    isLoading: isBuilding,
    isInitializing,
    files: projectFiles,
    isFilesLoading,
    fileError,
    isExporting,
    deploymentPrep,
    isPreparingDeployment,
    repairAttempts,
  } = useWebsiteBuilder();

  const handleStartTask = useCallback(async (prompt: string, options: any = {}) => {
    const wantsProjectBuild =
      options?.format === 'website' ||
      (options?.mode === 'work' && isWorkModeBuildRequest(prompt, options));
    if (wantsProjectBuild) {
      const plan = planProjectRequest(prompt, { ...options, format: 'website' });
      const websiteName = options.websiteName || plan.title;
      startBuilding(prompt, websiteName);
    } else {
      preloadChatView();
      let navigated = false;
      const newTaskId = await startTask(prompt, {
        ...options,
        onTaskCreated: (id: string) => {
          if (id && !navigated) {
            navigated = true;
            navigate(`/task/${id}`);
          }
        },
      });
      if (newTaskId && !navigated) {
        navigate(`/task/${newTaskId}`);
      }
    }
  }, [startBuilding, startTask, navigate]);

  const handleSelectTask = useCallback((id: string) => {
    navigate(`/task/${id}`);
  }, [navigate]);

  const handleReset = useCallback(() => {
    setActivePanel(null);
    resetBuilder();
    resetTask();
    navigate('/');
  }, [resetBuilder, resetTask, navigate]);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen(prev => !prev);
  }, []);

  const handleCloseSidebar = useCallback(() => {
    setIsSidebarOpen(false);
  }, []);

  const handleOpenHistory = useCallback(() => {
    setHistoryInitialTab('sessions');
    openWorkspacePanel('history');
  }, [openWorkspacePanel]);

  const handleOpenSettings = useCallback(() => {
    openWorkspacePanel('settings');
  }, [openWorkspacePanel]);

  const handleOpenConnectors = useCallback(() => {
    openWorkspacePanel('connectors');
  }, [openWorkspacePanel]);

  const handleOpenPlugins = useCallback(() => {
    openWorkspacePanel('plugins');
  }, [openWorkspacePanel]);

  const handleOpenTagAnalytics = useCallback(() => {
    openWorkspacePanel('analytics');
  }, [openWorkspacePanel]);

  const handleOpenSidebar = useCallback(() => {
    setIsSidebarOpen(true);
  }, []);

  const handleOpenSidebarSearch = useCallback((query?: string) => {
    window.dispatchEvent(
      new CustomEvent(SIDEBAR_SEARCH_OPEN_EVENT, {
        detail: { query: query || '' },
      })
    );
  }, []);

  useVoiceCommandInterface({
    onStartTask: handleStartTask,
    onNewTask: handleReset,
    onPauseTask: agentTask.pauseTask,
    onResumeTask: agentTask.resumeTask,
    onStopTask: agentTask.stopTask,
    onExportChat: agentTask.exportToPDF,
    onNavigate: (path: string) => navigate(path),
    onGoBack: () => navigate(-1),
    onOpenPanel: openWorkspacePanel,
    onClosePanel: closeWorkspacePanel,
    onSetHistoryTab: setHistoryInitialTab,
    onSetSettingsTab: setSettingsInitialTab,
    onOpenSidebar: handleOpenSidebar,
    onCloseSidebar: handleCloseSidebar,
    onToggleSidebar: handleToggleSidebar,
    onSetTheme: setTheme,
    onToggleTheme: toggleTheme,
    onOpenSearch: handleOpenSidebarSearch,
  });

  const activeTaskInfo = useMemo(() => ({
    taskId: agentTask.taskId,
    prompt: agentTask.currentTask?.prompt,
    taskStatus: agentTask.taskStatus,
    messages: agentTask.messages,
    steps: agentTask.steps,
    result: agentTask.result,
  }), [
    agentTask.taskId,
    agentTask.currentTask?.prompt,
    agentTask.taskStatus,
    agentTask.messages,
    agentTask.steps,
    agentTask.result,
  ]);

  const isWebsiteActive = websiteTask !== null;
  const isImageStudioRoute = location.pathname.startsWith('/images');
  const isScheduledRoute = location.pathname.startsWith('/scheduled');
  const isHomePage = location.pathname === '/';
  const hasSentMessage = !isHomePage || isWebsiteActive || Boolean(agentTask.currentTask) || agentTask.messages.length > 0 || agentTask.isLoading;

  return (
    <div
      style={{ height: 'var(--app-viewport-height, 100dvh)' }}
      className="flex h-[100dvh] w-full max-w-full bg-background overflow-hidden"
    >
      <Sidebar 
        isOpen={isSidebarOpen} 
        onToggle={handleToggleSidebar} 
        onCloseSidebar={handleCloseSidebar}
        onNewTask={handleReset}
        onOpenHistory={handleOpenHistory}
        onOpenSettings={handleOpenSettings}
        onOpenConnectors={handleOpenConnectors}
        onOpenPlugins={handleOpenPlugins}
        onOpenTagAnalytics={handleOpenTagAnalytics}
        activePanel={activePanel}
        isSettingsActive={isSettingsOpen || location.pathname.startsWith('/settings')}
        activeTaskId={location.pathname.startsWith('/task/') ? location.pathname.split('/')[2] : undefined}
      />
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
        {gmpQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        {!isWebsiteActive && !isImageStudioRoute && (
          !isScheduledRoute && (
            <Topbar 
              onToggleSidebar={handleToggleSidebar}
              isSidebarOpen={isSidebarOpen}
              onOpenHistory={handleOpenHistory}
              onSelectTask={handleSelectTask}
              onNewTask={handleReset}
              onOpenSettings={handleOpenSettings}
              onExport={agentTask.exportToPDF}
              showNewTask={hasSentMessage}
            />
          )
        )}
        <main className="flex-1 min-h-0 overflow-hidden relative transition-colors duration-150 ease-out">
          {isWebsiteActive ? (
            <div className="w-full h-full min-h-0 manus-transition-enter">
              <Suspense fallback={<RouteLoadingFallback />}>
                <WebsiteBuilderView
                  websiteName={websiteTask?.websiteName || websitePlan?.title || 'Project'}
                  steps={websiteSteps}
                  status={websiteStatus === 'idle' ? 'running' : websiteStatus as any}
                  onReset={handleReset}
                  previewUrl={previewUrl}
                  isLoading={isBuilding || isInitializing}
                  plan={websitePlan}
                  files={projectFiles}
                  isFilesLoading={isFilesLoading}
                  fileError={fileError}
                  isExporting={isExporting}
                  deploymentPrep={deploymentPrep}
                  isPreparingDeployment={isPreparingDeployment}
                  repairAttempts={repairAttempts}
                  onRefine={refineProject}
                  onExport={exportProject}
                  onPrepareDeployment={prepareDeployment}
                  onRefreshFiles={refreshFiles}
                  onReadFile={readFile}
                />
              </Suspense>
            </div>
          ) : (
            <div
              key={location.pathname.startsWith('/task/') ? '/task' : location.pathname}
              className="w-full h-full min-h-0 manus-transition-enter"
            >
              <ErrorBoundary>
                <Suspense fallback={<RouteLoadingFallback />}>
                  <Routes>
                    <Route path="/" element={<Home onStartTask={handleStartTask} onResetWorkspace={handleReset} />} />
                    <Route 
                      path="/task/:taskId" 
                      element={
                        <TaskView 
                          useAgentTaskResult={agentTask} 
                          onReset={handleReset} 
                        />
                      } 
                    />
                    <Route 
                      path="/settings" 
                      element={
                        <SettingsModal isOpen={true} onClose={() => navigate('/')} onBack={() => navigate('/')} />
                      } 
                    />
                    <Route 
                      path="/settings/voice" 
                      element={
                        <AndroidVoiceSettings onBack={() => navigate('/settings')} />
                      } 
                    />
                    <Route 
                      path="/settings/connectors" 
                      element={
                        <AndroidConnectorsSettings onBack={() => navigate('/settings')} />
                      } 
                    />
                    <Route 
                      path="/chat" 
                      element={
                        <MyAIChat onBack={() => navigate('/')} />
                      } 
                    />
                    <Route 
                      path="/my-ai" 
                      element={
                        <MyAIChat onBack={() => navigate('/')} />
                      } 
                    />
                    <Route
                      path="/images"
                      element={<ImageStudioPage />}
                    />
                    <Route
                      path="/images/*"
                      element={<ImageStudioPage />}
                    />
                    <Route
                      path="/galaxy"
                      element={
                        <GalaxyCollectionPage onOpenSidebar={handleToggleSidebar} />
                      }
                    />
                    <Route
                      path="/scheduled"
                      element={
                        <ScheduledTasksPage
                          onOpenSidebar={handleToggleSidebar}
                          onRunPromptInChat={(prompt) => void handleStartTask(prompt)}
                        />
                      }
                    />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </ErrorBoundary>
            </div>
          )}
        </main>
      </div>

      {/* Lazy Slide-out Activity & History Panel — stays mounted after first open for spring exit transition */}
      {loadedPanels.history && (
        <Suspense fallback={null}>
          <HistoryPanel 
            isOpen={isHistoryOpen} 
            onClose={closeWorkspacePanel}
            initialTab={historyInitialTab}
            onSelectTask={(id) => {
              setActivePanel(null);
              navigate(`/task/${id}`);
            }}
          />
        </Suspense>
      )}

      {/* Lazy Global Settings & Preferences Modal — stays mounted after first open for spring exit transition */}
      {loadedPanels.settings && !location.pathname.startsWith('/settings') && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={closeWorkspacePanel}
            initialTab={settingsInitialTab}
            activeTaskInfo={activeTaskInfo}
          />
        </Suspense>
      )}

      {/* Lazy Connectors & Plugins Store Panel — mounted at top level so closing Sidebar never unmounts it */}
      {loadedPanels.connectors && (
        <Suspense fallback={null}>
          <ConnectorsStorePanel
            isOpen={isConnectorsOpen}
            initialSection={lastConnectorsSectionRef.current}
            onClose={closeWorkspacePanel}
            onBack={goBackWorkspacePanel}
          />
        </Suspense>
      )}

      {/* Lazy Tag Analytics Modal — mounted at top level so closing Sidebar never unmounts it */}
      {loadedPanels.analytics && (
        <Suspense fallback={null}>
          <TagAnalyticsModal
            isOpen={isTagAnalyticsOpen}
            onClose={closeWorkspacePanel}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary
      title="Application Error"
      description="The app could not render this view. Your account and saved conversations have not been reset. Reload to try again."
    >
      <MotionConfig reducedMotion="user">
        <ThemeProvider>
          <FirebaseProvider>
            <BlinkProvider
              projectId={PROJECT_ID}
              publishableKey={PUBLISHABLE_KEY}
            >
              <BlinkAuthProvider>
                <BrowserRouter>
                  <AppContent />
                  <Toaster />
                </BrowserRouter>
              </BlinkAuthProvider>
            </BlinkProvider>
          </FirebaseProvider>
        </ThemeProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
