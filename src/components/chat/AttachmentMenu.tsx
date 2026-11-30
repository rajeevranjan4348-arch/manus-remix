import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Image,
  Check,
  PhoneCall,
  Plug,
  MonitorUp,
  AudioLines,
  Mail,
  Calendar,
  HardDrive,
  FileText,
  FileSpreadsheet,
  Presentation,
  CheckSquare,
  FileCheck,
  Contact,
  MessageCircle,
  Video,
  StickyNote,
  Globe,
  Terminal,
  ChartBar as BarChart2,
  Figma,
  Github,
  Box,
  Sparkles,
  Plus,
} from 'lucide-react';
import { Paperclip } from 'pulsoicon-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { saveSharedFileToLibrary } from '@/lib/libraryStore';
import { validateFile } from '@/lib/fileValidation';
import { attachTapScrollDisambiguation } from '@/lib/touchOptimization';
import {
  readCurrentAttachmentMenuViewportMetrics,
  type AttachmentMenuViewportMetrics,
} from '@/lib/attachmentMenuLayout';
import { ToolMenuIcon } from './FloatingToolsMenu';
import type { ChatToolId, ChatToolRuntimeState } from '@/lib/toolRegistry';
import { useActiveConnectors, type ActiveConnector } from '@/lib/activeConnectors';
import { CONNECTOR_CATALOG } from '../connectors/ConnectorsStorePanel';
import {
  PLUS_MENU_FEATURES,
  resolveConnectedPlugins,
  type ConnectedPluginEntry,
  type PluginIconKey,
} from '@/lib/plusMenuPlugins';

const VoiceCallModal = React.lazy(() =>
  import('../voice/VoiceCallModal').then((module) => ({ default: module.VoiceCallModal }))
);
const LiveCameraModal = React.lazy(() =>
  import('../camera/LiveCameraModal').then((module) => ({ default: module.LiveCameraModal }))
);
const LiveScreenShareModal = React.lazy(() =>
  import('../screen/LiveScreenShareModal').then((module) => ({ default: module.LiveScreenShareModal }))
);
const LiveAudioTranscribeModal = React.lazy(() =>
  import('../voice/LiveAudioTranscribeModal').then((module) => ({ default: module.LiveAudioTranscribeModal }))
);

function PluginIconBadge({ iconKey }: { iconKey: PluginIconKey }) {
  const iconClass = 'h-[18px] w-[18px] shrink-0';
  switch (iconKey) {
    case 'gmail':
      return <Mail className={iconClass} strokeWidth={2.1} />;
    case 'calendar':
      return <Calendar className={iconClass} strokeWidth={2.1} />;
    case 'drive':
      return <HardDrive className={iconClass} strokeWidth={2.1} />;
    case 'docs':
      return <FileText className={iconClass} strokeWidth={2.1} />;
    case 'sheets':
      return <FileSpreadsheet className={iconClass} strokeWidth={2.1} />;
    case 'slides':
      return <Presentation className={iconClass} strokeWidth={2.1} />;
    case 'tasks':
      return <CheckSquare className={iconClass} strokeWidth={2.1} />;
    case 'forms':
      return <FileCheck className={iconClass} strokeWidth={2.1} />;
    case 'contacts':
      return <Contact className={iconClass} strokeWidth={2.1} />;
    case 'chat':
      return <MessageCircle className={iconClass} strokeWidth={2.1} />;
    case 'meet':
      return <Video className={iconClass} strokeWidth={2.1} />;
    case 'keep':
      return <StickyNote className={iconClass} strokeWidth={2.1} />;
    case 'web_search':
      return <Globe className={iconClass} strokeWidth={2.1} />;
    case 'code_sandbox':
      return <Terminal className={iconClass} strokeWidth={2.1} />;
    case 'charts':
      return <BarChart2 className={iconClass} strokeWidth={2.1} />;
    case 'figma':
      return <Figma className={iconClass} strokeWidth={2.1} />;
    case 'github':
      return <Github className={iconClass} strokeWidth={2.1} />;
    case 'notion':
      return <FileText className={iconClass} strokeWidth={2.1} />;
    case 'slack':
      return <MessageCircle className={iconClass} strokeWidth={2.1} />;
    case 'voice':
      return <AudioLines className={iconClass} strokeWidth={2.1} />;
    case '3d':
      return <Box className={iconClass} strokeWidth={2.1} />;
    default:
      return <Plug className={iconClass} strokeWidth={2.1} />;
  }
}

export interface AttachmentMenuProps {
  onFileSelect: (file: File) => void;
  onFilesSelect?: (files: File[]) => void;
  isThinkHarder: boolean;
  onToggleThinkHarder: () => void;
  activePlugins?: string[];
  onTogglePlugin?: (pluginId: string) => void;
  onSendMessageToChat?: (text: string) => void;
  conversationMessages?: Array<{ id?: string; role: string; content: string }>;
  activeTaskId?: string | null;
  onVoiceExchangeComplete?: (userText: string, aiText: string) => void;
  onOpenGoogleDrivePicker?: () => void;
  onOpenConnectors?: () => void;
  // Built-in Features & Dynamic Connected Plugins wiring
  onSelectTool?: (toolId: ChatToolId) => void;
  activeToolId?: ChatToolId | null;
  isDeepResearchMode?: boolean;
  isStudyMode?: boolean;
  toolStates?: Record<ChatToolId, ChatToolRuntimeState>;
  connectedPlugins?: ActiveConnector[];
  activeConnectorTags?: string[];
  onSelectPlugin?: (plugin: ActiveConnector) => void;
  onOpenPluginStore?: () => void;
  children?: React.ReactNode;
}

export function AttachmentMenu({
  onFileSelect,
  onFilesSelect,
  isThinkHarder,
  onToggleThinkHarder,
  onTogglePlugin,
  onSendMessageToChat,
  conversationMessages,
  activeTaskId,
  onVoiceExchangeComplete,
  onOpenGoogleDrivePicker,
  onOpenConnectors,
  onSelectTool,
  activeToolId = null,
  isDeepResearchMode = false,
  isStudyMode = false,
  toolStates,
  connectedPlugins,
  activeConnectorTags = [],
  onSelectPlugin,
  onOpenPluginStore,
  children,
}: AttachmentMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isVoiceCallOpen, setIsVoiceCallOpen] = useState(false);
  const [isLiveCameraOpen, setIsLiveCameraOpen] = useState(false);
  const [isLiveScreenShareOpen, setIsLiveScreenShareOpen] = useState(false);
  const [isLiveTranscribeOpen, setIsLiveTranscribeOpen] = useState(false);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photosInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [viewportMetrics, setViewportMetrics] = useState<AttachmentMenuViewportMetrics>(() =>
    readCurrentAttachmentMenuViewportMetrics()
  );

  // Subscribe to real backend connected plugins so newly installed/connected plugins appear automatically
  const { activeConnectors: liveActiveConnectors, loading: isLoadingPlugins } = useActiveConnectors();
  const resolvedPlugins = useMemo<ConnectedPluginEntry[]>(() => {
    const sourceRecords = connectedPlugins !== undefined ? connectedPlugins : liveActiveConnectors;
    return resolveConnectedPlugins(sourceRecords, CONNECTOR_CATALOG);
  }, [connectedPlugins, liveActiveConnectors]);

  // Dynamically track viewport height, orientation changes, and virtual keyboard insets while menu is open
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    let rafId: number | null = null;
    const syncViewportMetrics = () => {
      rafId = null;
      setViewportMetrics(readCurrentAttachmentMenuViewportMetrics());
    };
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(syncViewportMetrics);
    };

    syncViewportMetrics();

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleSync, { passive: true });
    vv?.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });
    window.addEventListener('orientationchange', scheduleSync, { passive: true });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      vv?.removeEventListener('resize', scheduleSync);
      vv?.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
    };
  }, [isOpen]);

  // Prevent accidental option activation or dismissal when scrolling inside the Plus menu on touch devices
  useEffect(() => {
    if (!isOpen) return;
    let detachDisambiguation: (() => void) | null = null;
    const rafId = window.requestAnimationFrame(() => {
      const scrollEl = scrollContainerRef.current;
      if (!scrollEl) return;
      scrollEl.scrollTop = 0;
      detachDisambiguation = attachTapScrollDisambiguation(scrollEl);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      detachDisambiguation?.();
    };
  }, [isOpen]);

  const handleCameraClick = () => {
    setIsOpen(false);
    setIsLiveCameraOpen(true);
  };

  const dispatchFiles = (files: File[], sourceLabel: string) => {
    if (files.length === 0) return;
    if (onFilesSelect) {
      onFilesSelect(files);
      return;
    }
    for (const file of files) {
      const val = validateFile(file);
      if (!val.valid) {
        toast.error(val.error);
        continue;
      }
      saveSharedFileToLibrary(file, sourceLabel).catch(console.error);
      onFileSelect(file);
    }
  };

  const handleCameraChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      dispatchFiles(files, 'Camera Capture');
      setIsOpen(false);
    }
    e.target.value = '';
  };

  const handlePhotosChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      dispatchFiles(files, 'Photo Attachment');
      setIsOpen(false);
    }
    e.target.value = '';
  };

  const handleFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    dispatchFiles(files, 'File Attachment');
    setIsOpen(false);
    e.target.value = '';
  };

  const isFeatureSelected = (toolId: ChatToolId): boolean => {
    if (toolId === 'thinking') return isThinkHarder || activeToolId === 'thinking';
    if (toolId === 'deep_research') return isDeepResearchMode || activeToolId === 'deep_research';
    if (toolId === 'study') return isStudyMode || activeToolId === 'study';
    return activeToolId === toolId;
  };

  const handleFeatureSelect = (toolId: ChatToolId) => {
    setIsOpen(false);
    if (onSelectTool) {
      onSelectTool(toolId);
      return;
    }
    if (toolId === 'thinking') {
      onToggleThinkHarder();
      if (!isThinkHarder) {
        toast.success('Thinking mode enabled');
      } else {
        toast.info('Thinking mode disabled');
      }
      return;
    }
    toast.info(`Opening ${PLUS_MENU_FEATURES.find((f) => f.id === toolId)?.label ?? toolId}...`);
  };

  const handlePluginTap = (entry: ConnectedPluginEntry) => {
    setIsOpen(false);
    if (onSelectPlugin) {
      onSelectPlugin(entry.connector);
      return;
    }
    if (entry.normalizedId === 'drive' && onOpenGoogleDrivePicker) {
      onOpenGoogleDrivePicker();
      return;
    }
    if (onTogglePlugin) {
      onTogglePlugin(entry.id);
      toast.success(`${entry.name} activated`);
      return;
    }
    if (onOpenPluginStore) {
      onOpenPluginStore();
    } else if (onOpenConnectors) {
      onOpenConnectors();
    }
  };

  const handleOpenPluginsStore = () => {
    setIsOpen(false);
    if (onOpenPluginStore) {
      onOpenPluginStore();
    } else if (onOpenConnectors) {
      onOpenConnectors();
    } else {
      toast.info('Opening Connectors & Plugins...');
    }
  };

  return (
    <>
      {/* Hidden file inputs for Camera, Photos, and Files (Android & Desktop compatible) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleCameraChange}
        className="hidden"
      />
      <input
        ref={photosInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif,image/*"
        onChange={handlePhotosChange}
        className="hidden"
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.txt,.rtf,.md,.xls,.xlsx,.csv,.ppt,.pptx,.js,.ts,.jsx,.tsx,.py,.java,.html,.css,.json,image/*,audio/*,video/*"
        onChange={handleFilesChange}
        className="hidden"
      />

      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          {children}
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="start"
          sideOffset={10}
          avoidCollisions={true}
          sticky="always"
          collisionPadding={{
            top: viewportMetrics.collisionPaddingTop,
            bottom: viewportMetrics.collisionPaddingBottom,
            left: viewportMetrics.collisionPaddingHorizontal,
            right: viewportMetrics.collisionPaddingHorizontal,
          }}
          data-testid="attachment-menu-content"
          style={{
            maxHeight: `min(var(--radix-popover-content-available-height, ${viewportMetrics.maxHeightPx}px), ${viewportMetrics.maxHeightPx}px, calc(var(--app-viewport-height, 100dvh) - 24px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)))`,
          }}
          className="z-[80] flex flex-col w-[min(18.5rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] p-0 rounded-[28px] border border-[#E0E0E0] dark:border-white/[0.1] bg-[#FFFFFF] dark:bg-[#202124] text-[#000000] dark:text-[#FFFFFF] shadow-2xl overflow-hidden backdrop-blur-xl"
        >
          <div
            ref={scrollContainerRef}
            data-testid="attachment-menu-scroll-container"
            data-no-edge-swipe="true"
            onTouchMove={(e) => e.stopPropagation()}
            className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain touch-pan-y [-webkit-overflow-scrolling:touch] p-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] custom-scrollbar"
          >
            {/* SECTION 1: FEATURES — Exact 6 built-in features always at the TOP */}
            <div data-testid="plus-menu-features-section" className="flex flex-col gap-1">
              <div className="px-2.5 pt-0.5 pb-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#777777] dark:text-[#9AA0A6]">
                  Features
                </span>
              </div>

              {PLUS_MENU_FEATURES.map((feature) => {
                const selected = isFeatureSelected(feature.id);
                const runtimeStatus = toolStates?.[feature.id]?.status;
                const isRunning = runtimeStatus === 'running';
                const isCreateImage = feature.highlighted;

                return (
                  <button
                    key={feature.id}
                    type="button"
                    data-testid={`plus-menu-feature-${feature.id}`}
                    data-highlighted={isCreateImage ? 'true' : 'false'}
                    onClick={() => handleFeatureSelect(feature.id)}
                    className={cn(
                      'w-full shrink-0 touch-manipulation flex items-center justify-between gap-3 px-3 py-2.5 rounded-[16px] text-left transition-all duration-150 cursor-pointer active:scale-[0.985]',
                      isCreateImage
                        ? selected
                          ? 'bg-[#EAEAEA] dark:bg-white/[0.16] ring-1 ring-black/10 dark:ring-white/20'
                          : 'bg-[#F2F2F2] dark:bg-white/[0.11] hover:bg-[#EAEAEA] dark:hover:bg-white/[0.15]'
                        : selected
                          ? 'bg-[#F2F2F2] dark:bg-white/[0.10]'
                          : 'hover:bg-[#F5F5F5] dark:hover:bg-white/[0.06]'
                    )}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ToolMenuIcon toolId={feature.id} />
                      <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-[#111111] dark:text-[#F5F5F5]">
                        {feature.label}
                      </span>
                    </div>

                    {isRunning ? (
                      <span className="inline-flex h-2 w-2 rounded-full bg-sky-400 animate-pulse shrink-0" />
                    ) : selected ? (
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#111111] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#111111] shrink-0">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* Subtle Section Divider */}
            <div className="my-2.5 mx-1.5 border-t border-[#E6E6E6] dark:border-white/[0.08]" role="separator" />

            {/* SECTION 2: PLUGINS — Dynamic connected plugins immediately below built-in features */}
            <div data-testid="plus-menu-plugins-section" className="flex flex-col gap-1">
              <div className="flex items-center justify-between px-2.5 pt-0.5 pb-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#777777] dark:text-[#9AA0A6]">
                  PLUGINS
                </span>
                <button
                  type="button"
                  onClick={handleOpenPluginsStore}
                  className="text-[11px] font-medium text-[#555555] dark:text-[#9AA0A6] hover:text-[#000000] dark:hover:text-[#FFFFFF] transition-colors cursor-pointer"
                >
                  Manage
                </button>
              </div>

              {resolvedPlugins.length > 0 ? (
                resolvedPlugins.map((plugin) => {
                  const isAttached = activeConnectorTags.includes(plugin.id);
                  return (
                    <button
                      key={plugin.id}
                      type="button"
                      data-testid={`plus-menu-plugin-${plugin.id}`}
                      onClick={() => handlePluginTap(plugin)}
                      className={cn(
                        'w-full shrink-0 touch-manipulation flex items-center justify-between gap-3 px-3 py-2.5 rounded-[16px] text-left transition-all duration-150 cursor-pointer active:scale-[0.985]',
                        isAttached
                          ? 'bg-[#F2F2F2] dark:bg-white/[0.11]'
                          : 'hover:bg-[#F5F5F5] dark:hover:bg-white/[0.06]'
                      )}
                      title={
                        plugin.accountEmail
                          ? `${plugin.name} (${plugin.accountEmail})`
                          : plugin.description
                      }
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F2F2F2] dark:bg-white/[0.08] text-[#111111] dark:text-[#F5F5F5]">
                          <PluginIconBadge iconKey={plugin.iconKey} />
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[#111111] dark:text-[#F5F5F5]">
                            {plugin.name}
                          </span>
                          {plugin.accountEmail && (
                            <span className="truncate text-[11px] text-[#777777] dark:text-[#9AA0A6] leading-tight">
                              {plugin.accountEmail}
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {isAttached ? (
                          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#111111] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#111111]">
                            <Check size={12} strokeWidth={3} />
                          </span>
                        ) : (
                          <span
                            className="h-2 w-2 rounded-full bg-emerald-400"
                            aria-label="Connected"
                          />
                        )}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div
                  data-testid="plus-menu-plugins-empty"
                  className="mx-1 rounded-[16px] border border-dashed border-[#DFDFDF] dark:border-white/[0.10] bg-[#FAFAFA] dark:bg-white/[0.03] px-3 py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EFEFEF] dark:bg-white/[0.07] text-[#666666] dark:text-[#9AA0A6]">
                      <Sparkles size={15} strokeWidth={2.1} />
                    </span>
                    <div className="flex flex-col min-w-0">
                      <span className="text-[12.5px] font-medium text-[#333333] dark:text-[#E2E2E2] truncate">
                        {isLoadingPlugins ? 'Checking plugins…' : 'No plugins connected'}
                      </span>
                      <span className="text-[11px] text-[#777777] dark:text-[#9AA0A6] truncate">
                        Connect apps to use them here
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="plus-menu-connect-plugins-btn"
                    onClick={handleOpenPluginsStore}
                    className="shrink-0 inline-flex items-center gap-1 rounded-full bg-[#111111] dark:bg-white/[0.12] px-2.5 py-1 text-[11px] font-semibold text-[#FFFFFF] hover:opacity-90 dark:hover:bg-white/[0.18] transition-colors cursor-pointer"
                  >
                    <Plus size={12} strokeWidth={2.5} />
                    <span>Connect</span>
                  </button>
                </div>
              )}
            </div>

            {/* Subtle Section Divider */}
            <div className="my-2.5 mx-1.5 border-t border-[#E6E6E6] dark:border-white/[0.08]" role="separator" />

            {/* SECTION 3: EXISTING UTILITIES — Camera, Live Screen Share, Live Transcribe, Photos, Files, Voice Call & Connectors */}
            <div data-testid="plus-menu-utilities-section" className="flex flex-col gap-0.5">
              <div className="px-2.5 pt-0.5 pb-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#777777] dark:text-[#9AA0A6]">
                  Media &amp; Tools
                </span>
              </div>

              {/* Voice Call Option */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsVoiceCallOpen(true);
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] text-[#000000] dark:text-[#FFFFFF] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <PhoneCall size={17} strokeWidth={2.2} />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Voice call</span>
                  <span className="text-[11px] text-[#777777] dark:text-[#9AA0A6] leading-tight">Live interactive voice call</span>
                </div>
              </button>

              {/* Camera Option */}
              <button
                type="button"
                onClick={() => {
                  void handleCameraClick();
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                  <Camera size={17} strokeWidth={2.2} />
                </div>
                <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Camera</span>
              </button>

              {/* Live Screen Share Option */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setIsLiveScreenShareOpen(true);
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                  <MonitorUp size={17} strokeWidth={2.2} />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Live screen share</span>
                  <span className="text-[11px] text-[#777777] dark:text-[#9AA0A6] leading-tight">Share your screen live with AI</span>
                </div>
              </button>

              {/* Live Audio Transcribe Option */}
              <button
                type="button"
                data-testid="attachment-live-transcribe-btn"
                onClick={() => {
                  setIsOpen(false);
                  setIsLiveTranscribeOpen(true);
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                  <AudioLines size={17} strokeWidth={2.2} />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Live transcribe</span>
                  <span className="text-[11px] text-[#777777] dark:text-[#9AA0A6] leading-tight">Real-time audio feed transcription</span>
                </div>
              </button>

              {/* Photos Option */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setTimeout(() => photosInputRef.current?.click(), 0);
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                  <Image size={17} strokeWidth={2.2} />
                </div>
                <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Photos</span>
              </button>

              {/* Files Option */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  setTimeout(() => filesInputRef.current?.click(), 0);
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                  <Paperclip size={17} strokeWidth={2.2} />
                </div>
                <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Files</span>
              </button>

              {/* Connectors Option */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  if (onOpenConnectors) {
                    onOpenConnectors();
                  } else if (onOpenGoogleDrivePicker) {
                    onOpenGoogleDrivePicker();
                  } else {
                    toast.info('Opening Connectors...');
                  }
                }}
                className="w-full shrink-0 touch-manipulation flex items-center gap-3 px-3 py-2 rounded-[14px] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.06] transition-colors text-left group cursor-pointer"
              >
                <div className="w-8 h-8 rounded-full bg-[#F2F2F2] dark:bg-white/[0.08] text-[#000000] dark:text-[#FFFFFF] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                  <Plug size={17} strokeWidth={2.2} className="text-[#000000] dark:text-[#FFFFFF]" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-semibold text-[14.5px] text-[#000000] dark:text-[#FFFFFF] tracking-tight">Connectors</span>
                  <span className="text-[11px] text-[#777777] dark:text-[#9AA0A6] leading-tight">Tools, Google Drive &amp; Workspace</span>
                </div>
              </button>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      {/* Fullscreen Futuristic AI Voice Call Mode */}
      {isVoiceCallOpen && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-black text-sm text-white">Opening voice call…</div>}>
          <VoiceCallModal
            isOpen
            onClose={() => setIsVoiceCallOpen(false)}
            onSendMessageToChat={onSendMessageToChat}
            conversationMessages={conversationMessages}
            activeTaskId={activeTaskId}
            onVoiceExchangeComplete={onVoiceExchangeComplete}
          />
        </React.Suspense>
      )}

      {/* Live Camera Modal (Real-time preview, front/rear toggle, photo capture) */}
      {isLiveCameraOpen && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 text-sm text-white">Opening camera…</div>}>
          <LiveCameraModal
            isOpen
            onClose={() => setIsLiveCameraOpen(false)}
            onCapture={(file) => {
              onFileSelect(file);
              setIsOpen(false);
            }}
          />
        </React.Suspense>
      )}

      {/* Live Screen Share Modal (Real-time display capture, AI screen analysis, frame attach) */}
      {isLiveScreenShareOpen && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 text-sm text-white">Opening screen share…</div>}>
          <LiveScreenShareModal
            isOpen
            onClose={() => setIsLiveScreenShareOpen(false)}
            onCapture={(file) => {
              onFileSelect(file);
              setIsOpen(false);
            }}
            conversationMessages={conversationMessages}
            onExchangeComplete={onVoiceExchangeComplete}
          />
        </React.Suspense>
      )}

      {/* Live Audio Transcription Modal (Real-time microphone, tab/system audio, and file transcription) */}
      {isLiveTranscribeOpen && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 text-sm text-white">Opening live transcription…</div>}>
          <LiveAudioTranscribeModal
            isOpen
            onClose={() => setIsLiveTranscribeOpen(false)}
            onSendMessageToChat={onSendMessageToChat}
            onAttachFile={(file) => {
              onFileSelect(file);
              setIsOpen(false);
            }}
          />
        </React.Suspense>
      )}
    </>
  );
}
