import React, { useState, useRef } from 'react';
import { RobotHead } from 'robot-heads';
import { 
  Mic, 
  Layout, 
  FileText, 
  ChartBar as BarChart3, 
  Globe, 
  Table as TableIcon,
  Link as LinkIcon,
  X,
  Gauge,
  Brain,
  MessageSquare,
  Mail,
  Briefcase,
  Upload,
  AtSign,
  Plug,
  Settings,
  Maximize2,
  Minimize2,
  BookOpen,
  Image as ImageIcon,
  Telescope,
  RefreshCw
} from 'lucide-react';
import { Plus } from 'pulsoicon-react';
import { cn } from '@/lib/utils';
import { gsap } from 'gsap';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import {
  WORKSPACE_MODE_PILL_SPRING,
  WORKSPACE_SECTION_REVEAL_VARIANTS,
  WORKSPACE_REDUCED_MOTION_VARIANTS,
} from '@/lib/panelMotion';
import { PlusMenu } from '@/components/chat/PlusMenu';
import {
  INITIAL_COMPOSER_MENU_NAV_STATE,
  closeAllComposerMenusState,
  goBackComposerMenuState,
  hasPreviousComposerMenu,
  openConnectorsMenuState,
  setConnectorsMenuOpenState,
  setConnectorsStoreOpenState,
  setPlusMenuOpenState,
} from '@/lib/composerMenuNavigation';
import {
  DynamicComposerActionButton,
  claimLiveVoiceSession,
  releaseLiveVoiceSession,
} from '@/components/chat/DynamicComposerActionButton';
import {
  isMessageNonWhitespace,
  sanitizeComposerMessage,
  validateComposerMessage,
} from '@/lib/messageValidation';
import { VoiceInputButton, formatSpeechAutoFill } from '@/components/voice/VoiceInputButton';
import { VoiceTranscriptionIndicator } from '@/components/voice/VoiceTranscriptionIndicator';
import { DynamicVoiceWaveform } from '@/components/voice/DynamicVoiceWaveform';
import { normalizeVideoSearchSilenceTimeout } from '@/lib/voiceVideoSearch';
import { saveSharedFileToLibrary } from '@/lib/libraryStore';
import { validateFile, formatFileSize, compressImageForAI } from '@/lib/fileValidation';
import { ConnectorsPopupMenu } from '@/components/chat/ConnectorsPopupMenu';
import { ComposerAttachmentPreview } from '@/components/chat/ComposerAttachmentPreview';
import {
  buildAttachmentsMessagePayload,
  useComposerAttachments,
} from '@/hooks/useComposerAttachments';
import { useActiveConnectors, toggleConnectorEnabledOnBackend, type ActiveConnector } from '@/lib/activeConnectors';
import { StudySourcePickerModal } from '@/components/study/StudySourcePickerModal';
import {
  buildIsolatedStudyMessagePayload,
  createInitialToolStates,
  type ChatToolId,
  type ChatToolRuntimeState,
  type StudySelectedSource,
} from '@/lib/toolRegistry';
import { WorkspaceMentionPicker, WORKSPACE_CONNECTOR_OPTIONS, WorkspaceConnectorOption } from '@/components/chat/WorkspaceMentionPicker';
import { GoogleDriveFileItem } from '@/lib/workspaceTools';
import { getSettings } from '@/lib/settingsStore';
import { getDraftPrompt, saveDraftPrompt, clearDraftPrompt } from '@/lib/draftStorage';
import { getActivePerformanceProfile } from '@/lib/performanceEngine';
import { getHomeActionDefaults } from '@/lib/homeActionDefaults';
import {
  AMBIENT_ROBOT_EXPRESSION_SEQUENCE,
  getNextCycledRobotState,
  resolveContextualRobotState,
} from '@/lib/robotAnimationEngine';
import { buildWritingAssistantPrompt } from '@/lib/writingAssistant';
import {
  loadConnectorConfigModal,
  loadConnectorsStorePanel,
  loadGoogleDrivePickerModal,
  preloadChatView,
} from '@/lib/instantPreload';
import {
  clearScreenScrollPosition,
  createActionTapGuard,
  evaluatePullToRefreshGesture,
  getScreenScrollPosition,
  isWithinHorizontalScrollable,
  saveScreenScrollPosition,
  triggerLightHaptic,
} from '@/lib/touchOptimization';

const ConnectorsStorePanel = React.lazy(loadConnectorsStorePanel);
const ConnectorConfigModal = React.lazy(loadConnectorConfigModal);
const GoogleDrivePickerModal = React.lazy(loadGoogleDrivePickerModal);
const SketchWorkspaceModal = React.lazy(() => import('@/components/tools/SketchWorkspaceModal'));
const GameStudioWorkspace = React.lazy(() => import('@/components/tools/GameStudioWorkspace'));
const VoiceCallModal = React.lazy(() =>
  import('@/components/voice/VoiceCallModal').then((module) => ({ default: module.VoiceCallModal }))
);

let hasPlayedHomeEntrance = false;

export type PersonalityMode = 'chat' | 'work';

type RobotHeadState = 'idle' | 'thinking' | 'searching' | 'listening' | 'speaking' | 'working' | 'happy' | 'error' | 'sleeping';
type RobotHeadShape = 'rectangle' | 'square' | 'circle' | 'hexagon';

const ROBOT_STATES: { value: RobotHeadState; label: string }[] = [
  { value: 'idle', label: 'Idle' },
  { value: 'thinking', label: 'Thinking' },
  { value: 'searching', label: 'Searching' },
  { value: 'listening', label: 'Listening' },
  { value: 'speaking', label: 'Speaking' },
  { value: 'working', label: 'Working' },
  { value: 'happy', label: 'Happy' },
  { value: 'error', label: 'Error' },
  { value: 'sleeping', label: 'Sleeping' },
];

const ROBOT_SHAPES: { value: RobotHeadShape; label: string }[] = [
  { value: 'rectangle', label: 'TV / Rectangle' },
  { value: 'square', label: 'Square' },
  { value: 'circle', label: 'Circle' },
  { value: 'hexagon', label: 'Hexagon' },
];

const ROBOT_THEMES = [
  { label: 'Pure Black', shell: '#000000', trim: '#777777', screen: '#FAFAFA' },
  { label: 'Graphite', shell: '#111111', trim: '#777777', screen: '#F2F2F2' },
  { label: 'Slate Gray', shell: '#333333', trim: '#AAAAAA', screen: '#FFFFFF' },
  { label: 'Silver Mono', shell: '#777777', trim: '#E0E0E0', screen: '#FFFFFF' },
];

const CHAT_WORK_MODES = [
  { id: 'chat' as PersonalityMode, label: 'Chat', icon: MessageSquare, desc: 'Normal conversation' },
  { id: 'work' as PersonalityMode, label: 'Work', icon: Briefcase, desc: 'Autonomous task mode' },
];

const ACTION_CHIPS = [
  { label: "Build website", icon: Globe },
  { label: "Data analysis", icon: BarChart3 },
  { label: "Research link", icon: LinkIcon },
  { label: "Write for me", icon: Mail }
];

const WRITING_STARTERS = [
  { label: 'Email', prompt: 'Draft a clear, polite email about:\n' },
  { label: 'Chat message', prompt: 'Draft a natural chat or WhatsApp message about:\n' },
  { label: 'Improve text', prompt: 'Improve this text for clarity and grammar without changing its meaning:\n\n' },
];

const OUTPUT_FORMATS = [
  { id: 'graph', label: 'Graph', icon: BarChart3, desc: 'Interactive charts' },
  { id: 'report', label: 'Report', icon: FileText, desc: 'Detailed analysis' },
  { id: 'slides', label: 'Slides', icon: Layout, desc: 'Presentation deck' },
  { id: 'website', label: 'Website', icon: Globe, desc: 'Single page site' },
  { id: 'spreadsheet', label: 'Spreadsheet', icon: TableIcon, desc: 'Tabular data' },
];

interface HomeProps {
  onStartTask: (prompt: string, options: any) => void;
  onResetWorkspace?: () => void;
  personality?: PersonalityMode;
  onPersonalityChange?: (mode: PersonalityMode) => void;
}

function HomeComponent({ onStartTask, onResetWorkspace, personality, onPersonalityChange }: HomeProps) {
  const prefersReducedMotion = useReducedMotion();
  const initialSettings = getSettings();
  const [prompt, setPrompt] = useState<string>(() => getDraftPrompt());
  const [robotState, setRobotState] = useState<RobotHeadState>(() => (initialSettings.robotState as RobotHeadState) || 'idle');
  const [robotShape, setRobotShape] = useState<RobotHeadShape>(() => (initialSettings.robotShape as RobotHeadShape) || 'rectangle');
  const [robotTheme, setRobotTheme] = useState(() => initialSettings.robotTheme ?? 0);
  const [robotSpeed, setRobotSpeed] = useState(() => initialSettings.robotSpeed ?? 1);
  const [robotPaused, setRobotPaused] = useState(() => initialSettings.robotPaused ?? false);
  const [robotInteractive, setRobotInteractive] = useState(() => initialSettings.robotInteractive ?? true);
  const [robotAntenna, setRobotAntenna] = useState(() => initialSettings.robotAntenna ?? true);
  const [robotFloorShadow, setRobotFloorShadow] = useState(() => initialSettings.robotFloorShadow ?? true);
  const [robotSeed, setRobotSeed] = useState(() => initialSettings.robotSeed ?? 0.3);
  const [isHappyExpression, setIsHappyExpression] = useState(false);
  const [ambientRobotState, setAmbientRobotState] = useState<RobotHeadState>('idle');
  const [manualOverrideState, setManualOverrideState] = useState<RobotHeadState | null>(null);
  const [isTypingPrompt, setIsTypingPrompt] = useState(false);
  const [showIndiaClock, setShowIndiaClock] = useState(false);
  const [indiaClockTime, setIndiaClockTime] = useState('');
  const [indiaClockDate, setIndiaClockDate] = useState('');
  const robotTapCountRef = useRef(0);
  const manualOverrideTimerRef = useRef<number | null>(null);

  // Timers must not outlive the component.
  React.useEffect(() => {
    return () => {
      if (manualOverrideTimerRef.current) window.clearTimeout(manualOverrideTimerRef.current);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    };
  }, []);
  const typingTimerRef = useRef<number | null>(null);

  // Ambient multi-expression cycle (normal/idle -> thinking 🤔 -> happy 😊 -> searching -> working)
  React.useEffect(() => {
    if (robotPaused || robotState !== 'idle') return;
    let stepIndex = 0;
    let timerId: number;

    const scheduleNextExpression = () => {
      const currentStep = AMBIENT_ROBOT_EXPRESSION_SEQUENCE[stepIndex];
      setAmbientRobotState(currentStep.state);
      timerId = window.setTimeout(() => {
        stepIndex = (stepIndex + 1) % AMBIENT_ROBOT_EXPRESSION_SEQUENCE.length;
        scheduleNextExpression();
      }, currentStep.durationMs);
    };

    scheduleNextExpression();
    return () => window.clearTimeout(timerId);
  }, [robotPaused, robotState]);

  // Trigger typing animation state when user types in the prompt
  React.useEffect(() => {
    if (!prompt.trim()) {
      setIsTypingPrompt(false);
      return;
    }
    setIsTypingPrompt(true);
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
    }
    typingTimerRef.current = window.setTimeout(() => {
      setIsTypingPrompt(false);
    }, 2400);
    return () => {
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
      }
    };
  }, [prompt]);

  React.useEffect(() => {
    if (!showIndiaClock) return;
    const timeFormatter = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const dateFormatter = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const updateIndiaClock = () => {
      const now = new Date();
      setIndiaClockTime(timeFormatter.format(now));
      setIndiaClockDate(dateFormatter.format(now));
    };
    updateIndiaClock();
    const intervalId = window.setInterval(updateIndiaClock, 1000);
    return () => window.clearInterval(intervalId);
  }, [showIndiaClock]);

  const handleRobotTap = () => {
    robotTapCountRef.current += 1;
    if (robotTapCountRef.current >= 3) {
      robotTapCountRef.current = 0;
      setShowIndiaClock((visible) => !visible);
      setIsHappyExpression(false);
      setManualOverrideState(null);
      return;
    }

    const nextState = getNextCycledRobotState(
      manualOverrideState || (isHappyExpression ? 'happy' : ambientRobotState)
    );
    setManualOverrideState(nextState);
    if (manualOverrideTimerRef.current) {
      window.clearTimeout(manualOverrideTimerRef.current);
    }
    manualOverrideTimerRef.current = window.setTimeout(() => {
      setManualOverrideState(null);
      robotTapCountRef.current = 0;
    }, 4500);
  };

  React.useEffect(() => {
    const handleSettingsUpdated = (e: any) => {
      const s = e.detail || getSettings();
      if (s.robotState) setRobotState(s.robotState as RobotHeadState);
      if (s.robotShape) setRobotShape(s.robotShape as RobotHeadShape);
      if (s.robotTheme !== undefined) setRobotTheme(s.robotTheme);
      if (s.robotSpeed !== undefined) setRobotSpeed(s.robotSpeed);
      if (s.robotPaused !== undefined) setRobotPaused(s.robotPaused);
      if (s.robotInteractive !== undefined) setRobotInteractive(s.robotInteractive);
      if (s.robotAntenna !== undefined) setRobotAntenna(s.robotAntenna);
      if (s.robotFloorShadow !== undefined) setRobotFloorShadow(s.robotFloorShadow);
      if (s.robotSeed !== undefined) setRobotSeed(s.robotSeed);
    };
    const handleRobotStateChange = (e: any) => {
      if (e.detail) {
        setRobotState(e.detail as RobotHeadState);
      }
    };
    window.addEventListener('manus_settings_updated', handleSettingsUpdated);
    window.addEventListener('manus_robot_state_change', handleRobotStateChange);
    return () => {
      window.removeEventListener('manus_settings_updated', handleSettingsUpdated);
      window.removeEventListener('manus_robot_state_change', handleRobotStateChange);
    };
  }, []);

  const [activeIntent, setActiveIntent] = useState<{ label: string, icon: any, placeholder?: string } | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<string | null>(null);
  const [selectedChart, setSelectedChart] = useState<string | null>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [fileData, setFileData] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const {
    attachments: homeAttachments,
    hasAttachments: hasHomeAttachments,
    hasUploading: hasHomeUploading,
    hasErrors: hasHomeAttachmentErrors,
    addFiles: addHomeFiles,
    removeAttachment: removeHomeAttachment,
    retryAttachment: retryHomeAttachment,
    clearAttachments: clearHomeAttachments,
  } = useComposerAttachments();
  const [isThinkHarder, setIsThinkHarder] = useState(false);
  const [activeComposerTool, setActiveComposerTool] = useState<'create_image' | null>(null);
  const [isDeepResearchMode, setIsDeepResearchMode] = useState(false);
  const [isStudyMode, setIsStudyMode] = useState(false);
  const [studySource, setStudySource] = useState<StudySelectedSource | null>(null);
  const [isStudySourcePickerOpen, setIsStudySourcePickerOpen] = useState(false);
  const [isSketchModalOpen, setIsSketchModalOpen] = useState(false);
  const [isGameStudioOpen, setIsGameStudioOpen] = useState(false);
  const [isLiveVoiceOpen, setIsLiveVoiceOpen] = useState(false);

  const handleOpenLiveVoice = React.useCallback(() => {
    if (!claimLiveVoiceSession()) return;
    setIsLiveVoiceOpen(true);
  }, []);

  const handleCloseLiveVoice = React.useCallback(() => {
    setIsLiveVoiceOpen(false);
    releaseLiveVoiceSession();
  }, []);

  React.useEffect(() => {
    return () => {
      if (isLiveVoiceOpen) {
        releaseLiveVoiceSession();
      }
    };
  }, [isLiveVoiceOpen]);
  const [toolStates, setToolStates] = useState<Record<ChatToolId, ChatToolRuntimeState>>(() =>
    createInitialToolStates()
  );
  const {
    activeConnectors: backendActiveConnectors,
    activeStudyConnectors,
  } = useActiveConnectors();
  const [activePlugins, setActivePlugins] = useState<string[]>([]);

  React.useEffect(() => {
    setActivePlugins(backendActiveConnectors.map((c) => c.id));
  }, [backendActiveConnectors]);

  const handleSelectHomeTool = React.useCallback((toolId: ChatToolId) => {
    setToolStates((prev) => ({
      ...prev,
      [toolId]: { ...prev[toolId], status: 'ready', error: null },
    }));

    switch (toolId) {
      case 'create_image':
        setActiveComposerTool((prev) => (prev === 'create_image' ? null : 'create_image'));
        setIsStudyMode(false);
        setIsDeepResearchMode(false);
        if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = window.setTimeout(() => {
          focusTimerRef.current = null;
          textareaRef.current?.focus();
        }, 40);
        break;
      case 'sketch':
        setIsSketchModalOpen(true);
        break;
      case 'thinking':
        setIsThinkHarder((prev) => {
          const next = !prev;
          toast.info(next ? 'Thinking mode enabled' : 'Thinking mode disabled');
          return next;
        });
        break;
      case 'deep_research':
        setIsDeepResearchMode((prev) => {
          const next = !prev;
          if (next) {
            setIsStudyMode(false);
            setActiveComposerTool(null);
            toast.info('Deep research mode enabled');
          } else {
            toast.info('Deep research mode disabled');
          }
          return next;
        });
        break;
      case 'study':
        setIsStudyMode(true);
        setActiveComposerTool(null);
        setIsDeepResearchMode(false);
        if (!studySource) {
          setIsStudySourcePickerOpen(true);
        }
        break;
      case 'game_studio':
        setIsGameStudioOpen(true);
        break;
    }
  }, [studySource]);

  const [isDrivePickerOpen, setIsDrivePickerOpen] = useState(false);
  const [composerMenuNav, setComposerMenuNav] = useState(INITIAL_COMPOSER_MENU_NAV_STATE);
  const isPlusMenuOpen = composerMenuNav.current === 'plus_menu';
  const isConnectorsMenuOpen = composerMenuNav.current === 'connectors_menu';
  const isConnectorsStoreOpen = composerMenuNav.current === 'connectors_store';
  const setIsConnectorsStoreOpen = React.useCallback((open: boolean) => {
    setComposerMenuNav((prev) => setConnectorsStoreOpenState(prev, open));
  }, []);
  const [selectedConfigConnectorId, setSelectedConfigConnectorId] = useState<string | null>(null);
  const [activeConnectorTags, setActiveConnectorTags] = useState<string[]>([]);

  const handleSelectPlusPlugin = React.useCallback((plugin: ActiveConnector) => {
    const normalizedId = plugin.id.toLowerCase().replace(/^google_/, '');
    if (normalizedId === 'drive') {
      setActiveConnectorTags((prev) => (prev.includes(plugin.id) ? prev : [...prev, plugin.id]));
      setIsDrivePickerOpen(true);
      return;
    }
    setActiveConnectorTags((prev) => {
      if (prev.includes(plugin.id)) {
        setSelectedConfigConnectorId(plugin.id);
        return prev;
      }
      toast.success(`${plugin.name} attached to prompt`);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = window.setTimeout(() => {
        focusTimerRef.current = null;
        textareaRef.current?.focus();
      }, 40);
      return [...prev, plugin.id];
    });
  }, []);

  const handleSubmitSketchFromHome = React.useCallback(
    (payload: { dataUrl: string; prompt: string }) => {
      const sketchMessage = `[Attached Image: sketch.png]\n[IMAGE_DATA_URL:${payload.dataUrl}]\n${payload.prompt}`;
      setToolStates((prev) => ({
        ...prev,
        sketch: { status: 'completed', completedAt: Date.now(), error: null },
      }));
      onStartTask(sketchMessage, {
        format: 'chat',
        mode: 'chat',
        thinkHarder: isThinkHarder,
        plugins: activePlugins,
        connectorTags: activeConnectorTags,
        fileData: payload.dataUrl,
        fileName: 'sketch.png',
        isImage: true,
      });
      toast.success('Sketch submitted');
    },
    [onStartTask, isThinkHarder, activePlugins, activeConnectorTags]
  );
  const [showMentionPicker, setShowMentionPicker] = useState<boolean>(false);
  const [mentionQuery, setMentionQuery] = useState<string>('');
  const [mentionIndex, setMentionIndex] = useState<number>(0);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isVideoSearchTriggerActive, setIsVideoSearchTriggerActive] = useState<boolean>(false);
  const [interimSpeech, setInterimSpeech] = useState<string>('');
  const [voiceAudioLevel, setVoiceAudioLevel] = useState<number>(0);
  const [voiceFrequencyBands, setVoiceFrequencyBands] = useState<number[]>([0, 0, 0, 0, 0]);
  const [voiceWaveformBars, setVoiceWaveformBars] = useState<number[]>([]);

  const [chatWorkMode, setChatWorkMode] = useState<PersonalityMode>(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        return (localStorage.getItem('manus_chat_work_mode') as PersonalityMode) || personality || 'chat';
      }
    } catch {}
    return personality || 'chat';
  });
  const [isDragging, setIsDragging] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const focusTimerRef = useRef<number | null>(null);
  const dragCounterRef = useRef(0);
  const speechBasePromptRef = useRef<string>('');

  const containerRef = React.useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Stable vertical centring for the home composition (hero + composer +
  // Chat/Work switch + action chips). The Work-mode gallery is rendered inside
  // the same block but is mode-dependent, so it must not take part in the
  // centring calculation - otherwise adding it collapses the leftover flex
  // space and snaps the whole composition (and the message composer) upward.
  const homeCompositionRef = React.useRef<HTMLDivElement>(null);
  const homeComposerBlockRef = React.useRef<HTMLDivElement>(null);
  const [homeTopOffset, setHomeTopOffset] = React.useState(0);

  // Height of the home composition (hero + composer card + Chat/Work switch +
  // action chips) in Chat mode. It is the reference for the vertical centring:
  // the Work-mode action chips wrap onto a second row, which makes the block
  // taller. Measuring against the Chat-mode reference keeps the offset - and
  // therefore the composer card - pinned while the rest of the block grows.
  const chatContentHeightRef = React.useRef<number | null>(null);

  const recomputeHomeTopOffset = React.useCallback(() => {
    const container = containerRef.current;
    const composition = homeCompositionRef.current;
    if (!container || !composition) return;
    const containerStyle = window.getComputedStyle(container);
    const padTop = parseFloat(containerStyle.paddingTop) || 0;
    const padBottom = parseFloat(containerStyle.paddingBottom) || 0;
    const stageHeight = Math.max(0, container.clientHeight - padTop - padBottom);
    const wrapperStyle = window.getComputedStyle(composition);
    const wrapperPadTop = parseFloat(wrapperStyle.paddingTop) || 0;
    const composerBlock = homeComposerBlockRef.current;
    const blockOffsetTop = composerBlock ? composerBlock.offsetTop : 0;
    const blockHeight = composerBlock ? composerBlock.offsetHeight : composition.offsetHeight;
    // Everything from the top of the composition down to the end of the
    // composer block, without the block's own padding.
    const contentHeight = (blockOffsetTop - wrapperPadTop) + blockHeight;
    if (chatWorkMode === 'chat' && contentHeight > 0) {
      chatContentHeightRef.current = contentHeight;
    }
    const baseContentHeight = chatContentHeightRef.current ?? contentHeight;
    const next = Math.max(
      0,
      Math.round((stageHeight - baseContentHeight) / 2 - wrapperPadTop),
    );
    setHomeTopOffset((prev) => (prev === next ? prev : next));
  }, [chatWorkMode]);

  React.useLayoutEffect(() => {
    recomputeHomeTopOffset();
    const container = containerRef.current;
    const composition = homeCompositionRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => recomputeHomeTopOffset());
    observer.observe(container);
    if (composition) observer.observe(composition);
    return () => observer.disconnect();
  }, [recomputeHomeTopOffset, chatWorkMode]);

  const wordCount = React.useMemo(() => {
    const trimmed = prompt.trim();
    return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  }, [prompt]);

  // Measure every prompt: even short text can wrap on a narrow screen.
  React.useEffect(() => {
    if (wordCount < 50 && isExpanded) {
      setIsExpanded(false);
    }
    const el = textareaRef.current;
    if (!el) return;
    const rafId = window.requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.style.height = 'auto';
      const scrollHeight = node.scrollHeight;
      const maxHeight = isExpanded ? 460 : 280;
      const targetHeight = Math.max(Math.min(scrollHeight, maxHeight), 28);
      node.style.height = `${targetHeight}px`;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [prompt, wordCount, isExpanded]);

  // Local storage persistence: save draft prompt so navigating away or refreshing restores it
  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      saveDraftPrompt(prompt);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [prompt]);

  const handlePromptChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    if (val.length === 1) {
      preloadChatView();
    }
    setPrompt(val);

    const lastAt = val.lastIndexOf('@');
    if (lastAt !== -1 && (lastAt === 0 || val[lastAt - 1] === ' ')) {
      const queryAfterAt = val.slice(lastAt);
      if (queryAfterAt.includes(' ')) {
        const potentialTag = queryAfterAt.trim().toLowerCase();
        const matchedOpt = WORKSPACE_CONNECTOR_OPTIONS.find(o => o.tag.toLowerCase() === potentialTag);
        if (matchedOpt) {
          const prefix = val.slice(0, lastAt);
          const suffix = val.slice(lastAt + queryAfterAt.length);
          setPrompt((prefix + suffix).trimStart());
          setShowMentionPicker(false);
          if (!activeConnectorTags.includes(matchedOpt.id)) {
            setActiveConnectorTags(prev => [...prev, matchedOpt.id]);
            toast.success(`Attached ${matchedOpt.label} context`);
          }
          return;
        }
      } else {
        setShowMentionPicker(true);
        setMentionQuery(queryAfterAt);
        setMentionIndex(0);
        return;
      }
    }
    setShowMentionPicker(false);
  };

  const handleSelectConnectorOption = (option: WorkspaceConnectorOption) => {
    const lastAt = prompt.lastIndexOf('@');
    let newPrompt = prompt;
    if (lastAt !== -1) {
      newPrompt = prompt.slice(0, lastAt);
    }
    setPrompt(newPrompt.trimStart());
    setShowMentionPicker(false);

    if (!activeConnectorTags.includes(option.id)) {
      setActiveConnectorTags(prev => [...prev, option.id]);
      toast.success(`Attached ${option.label} context`);
    }
  };

  const removeConnectorTag = (tagId: string) => {
    setActiveConnectorTags(prev => prev.filter(t => t !== tagId));
  };

  const handleDriveFileSelect = (driveFile: GoogleDriveFileItem, contextString?: string) => {
    const textToInsert = contextString || `[Selected Google Drive File: ${driveFile.name}]\nLink: ${driveFile.webViewLink || 'N/A'}\nType: ${driveFile.mimeType}`;
    setPrompt(prev => prev ? `${prev}\n\n${textToInsert}` : textToInsert);
    toast.success(`Attached "${driveFile.name}" from Google Drive as AI context`);
  };

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer && e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDragging(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    dragCounterRef.current = 0;
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      addHomeFiles(files);
    }
  };

  const handleTogglePlugin = (pluginId: string) => {
    setActivePlugins(prev => {
      const isPresent = prev.includes(pluginId);
      if (isPresent) {
        setActiveConnectorTags(tags => tags.filter(t => t !== pluginId));
        return prev.filter(p => p !== pluginId);
      } else {
        setActiveConnectorTags(tags => tags.includes(pluginId) ? tags : [...tags, pluginId]);
        return [...prev, pluginId];
      }
    });
  };

  React.useEffect(() => {
    if (hasPlayedHomeEntrance || getActivePerformanceProfile() === 'ultra-lite' || prefersReducedMotion) {
      hasPlayedHomeEntrance = true;
      return;
    }
    if (containerRef.current) {
      hasPlayedHomeEntrance = true;
      const ctx = gsap.context(() => {
        gsap.fromTo(
          '.animate-on-load',
          { opacity: 0, y: 6 },
          {
            opacity: 1,
            y: 0,
            stagger: 0.018,
            duration: 0.14,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          }
        );
      }, containerRef);
      return () => ctx.revert();
    }
  }, [prefersReducedMotion]);

  const handleProcessFile = async (file: File) => {
    const val = validateFile(file);
    if (!val.valid) {
      toast.error(val.error);
      return;
    }

    setUploadedFile(file);
    setIsExtracting(true);
    
    // Automatically preserve every file shared with AI in the Library
    saveSharedFileToLibrary(file, 'Shared with AI Chat').catch(err => console.error(err));
    
    try {
      const fileName = file.name.toLowerCase();
      
      // Handle images (from Camera or Photos) — compress to keep payload fast and responsive
      if (file.type.startsWith('image/')) {
        try {
          const dataUrl = await compressImageForAI(file);
          setFileData(dataUrl);
          toast.success(`Attached photo: ${file.name}`);
          if (!prompt.trim()) {
            setPrompt('Examine and analyze this image in detail');
          }
        } catch {
          toast.error('Failed to read image');
        } finally {
          setIsExtracting(false);
        }
        return;
      }

      // Handle CSV files
      if (fileName.endsWith('.csv')) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const text = event.target?.result as string;
          setFileData(text);
          toast.success(`Loaded ${file.name}`);
          if (!prompt.trim()) {
            setPrompt('Analyze this CSV data and provide insights');
          }
          setIsExtracting(false);
        };
        reader.onerror = () => {
          toast.error('Failed to read file');
          setIsExtracting(false);
        };
        reader.readAsText(file);
        return;
      }
      
      // Handle JSON files
      if (fileName.endsWith('.json')) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const text = event.target?.result as string;
          try {
            JSON.parse(text);
            setFileData(text);
            toast.success(`Loaded ${file.name}`);
            if (!prompt.trim()) {
              setPrompt('Analyze this JSON data and provide insights');
            }
          } catch {
            toast.error('Invalid JSON file');
          }
          setIsExtracting(false);
        };
        reader.onerror = () => {
          toast.error('Failed to read file');
          setIsExtracting(false);
        };
        reader.readAsText(file);
        return;
      }
      
      // Handle plain text files
      if (fileName.endsWith('.txt') || fileName.endsWith('.md')) {
        const reader = new FileReader();
        reader.onload = (event) => {
          const text = event.target?.result as string;
          setFileData(text);
          toast.success(`Loaded ${file.name}`);
          if (!prompt.trim()) {
            setPrompt(`Analyze the content of ${file.name} and provide insights`);
          }
          setIsExtracting(false);
        };
        reader.onerror = () => {
          toast.error('Failed to read file');
          setIsExtracting(false);
        };
        reader.readAsText(file);
        return;
      }

      // Handle PDF and other documents
      const reader = new FileReader();
      reader.onload = (event) => {
        const text = event.target?.result as string;
        setFileData(text || file.name);
        toast.success(`Loaded ${file.name}`);
        if (!prompt.trim()) {
          setPrompt(`Summarize and extract key insights from ${file.name}`);
        }
        setIsExtracting(false);
      };
      reader.onerror = () => {
        toast.error('Failed to read file');
        setIsExtracting(false);
      };
      reader.readAsText(file);
    } catch (error) {
      console.error('File extraction error:', error);
      toast.error('Failed to process file');
      setIsExtracting(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleProcessFile(file);
  };

  const handleRemoveFile = () => {
    setUploadedFile(null);
    setFileData(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleChatWorkMode = (mode: PersonalityMode) => {
    setChatWorkMode(mode);
    localStorage.setItem('manus_chat_work_mode', mode);
    // Broadcast the switch so every listener converges on the same mode.
    // The only other dispatcher lived in an unreachable header handler, so
    // subscribers (agent hook, header status chip) never fired and went stale.
    window.dispatchEvent(new CustomEvent('manus_mode_changed', { detail: mode }));
    if (mode === 'chat') {
      setActiveIntent(null);
      setSelectedFormat(null);
      setSelectedChart(null);
    }
    onPersonalityChange?.(mode);
  };

  // Two-way mode sync: another surface (the header) can change the mode, and
  // this screen follows it. The ref guard keeps the event from bouncing back.
  const chatWorkModeRef = React.useRef<PersonalityMode>(chatWorkMode);
  React.useEffect(() => {
    chatWorkModeRef.current = chatWorkMode;
  }, [chatWorkMode]);

  React.useEffect(() => {
    const handleExternalModeChange = (event: Event) => {
      const detail = (event as CustomEvent).detail as PersonalityMode | undefined;
      const mode: PersonalityMode = detail === 'work' ? 'work' : 'chat';
      if (chatWorkModeRef.current === mode) return;
      chatWorkModeRef.current = mode;
      setChatWorkMode(mode);
      try {
        localStorage.setItem('manus_chat_work_mode', mode);
      } catch {}
    };
    window.addEventListener('manus_mode_changed', handleExternalModeChange);
    return () => window.removeEventListener('manus_mode_changed', handleExternalModeChange);
  }, []);

  const startTapGuardRef = useRef(createActionTapGuard(450));

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const saved = getScreenScrollPosition('screen:home');
    if (typeof saved === 'number' && saved > 0) {
      el.scrollTop = saved;
    }
    const onScroll = () => {
      saveScreenScrollPosition('screen:home', el.scrollTop);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      saveScreenScrollPosition('screen:home', el.scrollTop);
      el.removeEventListener('scroll', onScroll);
    };
  }, []);

  const [pullToRefresh, setPullToRefresh] = useState({
    active: false,
    pullDistancePx: 0,
    readyToTrigger: false,
    progress: 0,
  });
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const pullRefreshingRef = useRef(false);
  const pullTimerRef = useRef<number | null>(null);

  const resetHomeWorkspace = React.useCallback(() => {
    if (isListening) {
      window.dispatchEvent(new CustomEvent('manus_stop_voice_input'));
    }
    clearDraftPrompt();
    setPrompt('');
    speechBasePromptRef.current = '';
    setInterimSpeech('');
    setIsListening(false);
    setIsVideoSearchTriggerActive(false);
    setIsExpanded(false);
    setUploadedFile(null);
    setFileData(null);
    clearHomeAttachments(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setActiveIntent(null);
    setSelectedFormat(null);
    setSelectedChart(null);
    setIsThinkHarder(false);
    setActiveComposerTool(null);
    setIsDeepResearchMode(false);
    setIsStudyMode(false);
    setStudySource(null);
    setActiveConnectorTags([]);
    setShowMentionPicker(false);
    setMentionQuery('');
    setMentionIndex(0);
    setToolStates(createInitialToolStates());
    setShowIndiaClock(false);
    setManualOverrideState(null);
    setIsHappyExpression(false);
    clearScreenScrollPosition('screen:home');
    containerRef.current?.scrollTo({ top: 0, behavior: 'auto' });
    onResetWorkspace?.();
    triggerLightHaptic(14);
    toast.success('Workspace refreshed');
  }, [clearHomeAttachments, isListening, onResetWorkspace]);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let tracking = false;
    let startX = 0;
    let startY = 0;
    let readyToTrigger = false;
    let didTriggerThresholdHaptic = false;

    const resetPullVisuals = () => {
      tracking = false;
      readyToTrigger = false;
      didTriggerThresholdHaptic = false;
      setPullToRefresh((prev) =>
        prev.active || prev.pullDistancePx !== 0 || prev.readyToTrigger
          ? { active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 }
          : prev
      );
    };

    const onTouchStart = (e: TouchEvent) => {
      if (pullRefreshingRef.current || e.touches.length !== 1 || el.scrollTop > 1) {
        tracking = false;
        return;
      }
      if (isWithinHorizontalScrollable(e.target)) {
        tracking = false;
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [data-testid="message-context-menu"]'
        )
      ) {
        tracking = false;
        return;
      }
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      readyToTrigger = false;
      didTriggerThresholdHaptic = false;
      tracking = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || pullRefreshingRef.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const evaluation = evaluatePullToRefreshGesture({
        scrollTop: el.scrollTop,
        deltaX: touch.clientX - startX,
        deltaY: touch.clientY - startY,
        isRefreshing: pullRefreshingRef.current,
      });

      if (!evaluation.active) {
        if (readyToTrigger || el.scrollTop > 1) {
          resetPullVisuals();
        }
        return;
      }

      if (evaluation.readyToTrigger && !didTriggerThresholdHaptic) {
        didTriggerThresholdHaptic = true;
        triggerLightHaptic(8);
      } else if (!evaluation.readyToTrigger) {
        didTriggerThresholdHaptic = false;
      }

      readyToTrigger = evaluation.readyToTrigger;
      setPullToRefresh(evaluation);
    };

    const onTouchEnd = () => {
      if (!tracking) return;
      const shouldTrigger = readyToTrigger && !pullRefreshingRef.current;
      tracking = false;
      readyToTrigger = false;
      didTriggerThresholdHaptic = false;

      if (!shouldTrigger) {
        setPullToRefresh({ active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 });
        return;
      }

      pullRefreshingRef.current = true;
      setIsPullRefreshing(true);
      setPullToRefresh({ active: true, pullDistancePx: 52, readyToTrigger: true, progress: 1 });
      resetHomeWorkspace();

      if (pullTimerRef.current) {
        window.clearTimeout(pullTimerRef.current);
      }
      pullTimerRef.current = window.setTimeout(() => {
        pullRefreshingRef.current = false;
        setIsPullRefreshing(false);
        setPullToRefresh({ active: false, pullDistancePx: 0, readyToTrigger: false, progress: 0 });
      }, 360);
    };

    const onTouchCancel = () => {
      resetPullVisuals();
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchCancel, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchCancel);
      if (pullTimerRef.current) {
        window.clearTimeout(pullTimerRef.current);
      }
    };
  }, [resetHomeWorkspace]);

  const handleStart = (overridePrompt?: string | React.MouseEvent) => {
    if (!startTapGuardRef.current.canFire()) return;
    if (hasHomeUploading) {
      toast.info('Please wait for attachments to finish uploading.');
      return;
    }
    if (hasHomeAttachmentErrors) {
      toast.error('Remove or retry failed attachments before sending.');
      return;
    }
    if (isListening) {
      window.dispatchEvent(new CustomEvent('manus_stop_voice_input'));
    }
    const rawPrompt = typeof overridePrompt === 'string' ? overridePrompt : prompt;
    const sanitizedPrompt = sanitizeComposerMessage(rawPrompt);
    const primaryAttachmentName = homeAttachments[0]?.name || uploadedFile?.name;
    const effectivePrompt =
      sanitizedPrompt ||
      (primaryAttachmentName
        ? homeAttachments.length > 1
          ? `Examine and analyze these ${homeAttachments.length} attached files in detail`
          : `Examine and analyze ${primaryAttachmentName} in detail`
        : '');
    if (!effectivePrompt) {
      toast.error('Please enter a prompt');
      return;
    }

    const isWritingAssistant = activeIntent?.label === 'Writing assistant';
    let taskPrompt = isWritingAssistant ? buildWritingAssistantPrompt(effectivePrompt) : effectivePrompt;

    const options: any = { 
      format: isWritingAssistant ? 'chat' : selectedFormat || 'report',
      chartType: selectedChart || 'auto',
      intent: activeIntent?.label,
      thinkHarder: isThinkHarder,
      plugins: activePlugins,
      connectorTags: activeConnectorTags,
      mode: isWritingAssistant ? 'chat' : chatWorkMode,
    };

    if (homeAttachments.length > 0) {
      taskPrompt = buildAttachmentsMessagePayload(taskPrompt, homeAttachments);
      const firstReady = homeAttachments.find((a) => a.status === 'ready');
      if (firstReady?.imageDataUrl) {
        options.fileData = firstReady.imageDataUrl;
        options.fileName = firstReady.name;
        options.isImage = true;
      } else if (firstReady?.extractedText) {
        options.fileData = firstReady.extractedText;
        options.fileName = firstReady.name;
        options.isImage = false;
      }
    } else if (fileData) {
      options.fileData = fileData;
      options.fileName = uploadedFile?.name;
      options.isImage = Boolean(uploadedFile?.type.startsWith('image/') || fileData.startsWith('data:image/'));
    }

    // If intent is website, the prompt IS the website name
    if (activeIntent?.label === 'Website') {
      options.websiteName = effectivePrompt;
    }

    // If intent is research, the prompt IS the URL
    if (activeIntent?.label === 'Research') {
      options.url = effectivePrompt;
    }

    // Apply active tool modes from Connectors menu
    if (isStudyMode) {
      if (!studySource) {
        toast.info('Select a PDF or connected document to study first.');
        setIsStudySourcePickerOpen(true);
        return;
      }
      if (!studySource.readable) {
        toast.error(
          studySource.errorMessage ||
            `Cannot study "${studySource.name}" because the document could not be read.`
        );
        return;
      }
      taskPrompt = buildIsolatedStudyMessagePayload(taskPrompt, studySource);
    } else if (activeComposerTool === 'create_image') {
      if (!/\b(generate|create|draw|render|make)\b.*\b(image|picture|photo|art|illustration)\b/i.test(taskPrompt)) {
        taskPrompt = `Generate an image (aspect ratio 1:1): ${taskPrompt}`;
      }
      setActiveComposerTool(null);
    } else if (isDeepResearchMode) {
      taskPrompt = `[MODE:DEEP_RESEARCH]\n${taskPrompt}`;
    }

    clearDraftPrompt();
    setPrompt('');
    speechBasePromptRef.current = '';
    setInterimSpeech('');
    setUploadedFile(null);
    setFileData(null);
    clearHomeAttachments(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    onStartTask(taskPrompt, options);
    setIsExpanded(false);
  };

  const effectiveRobotState = resolveContextualRobotState({
    baseState: robotState,
    manualOverrideState,
    ambientState: ambientRobotState,
    isHappyExpression,
    isExtracting,
    isListening,
    isThinkHarder,
    isTypingPrompt,
    promptText: prompt,
    activeIntentLabel: activeIntent?.label ?? null,
    chatWorkMode,
  });

  const showPullIndicator = pullToRefresh.active || isPullRefreshing;
  const contentPullOffsetPx =
    !prefersReducedMotion && showPullIndicator
      ? isPullRefreshing
        ? 44
        : Math.round(pullToRefresh.pullDistancePx * 0.65)
      : 0;

  return (
    <div
      ref={containerRef}
      data-testid="home-scroll-container"
      data-pull-refreshing={isPullRefreshing ? 'true' : 'false'}
      style={{ paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
      className="relative w-full h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain flex flex-col items-center px-4 sm:px-6 bg-manus-cream dark:bg-background"
    >
      {showPullIndicator && (
        <div
          data-testid="home-pull-to-refresh-indicator"
          role="status"
          aria-live="polite"
          style={{
            transform: `translate3d(-50%, ${Math.max(8, Math.min(28, Math.round(pullToRefresh.pullDistancePx * 0.35)))}px, 0)`,
            opacity: isPullRefreshing ? 1 : Math.min(1, Math.max(0.25, pullToRefresh.progress)),
          }}
          className="pointer-events-none fixed left-1/2 top-14 z-30 inline-flex items-center gap-2 rounded-full border border-[#E0E0E0] dark:border-[#333333] bg-[#FFFFFF]/95 dark:bg-[#171717]/95 px-3.5 py-1.5 text-xs font-medium text-[#000000] dark:text-[#FFFFFF] shadow-md backdrop-blur-md will-change-transform"
        >
          <RefreshCw
            className={cn('h-3.5 w-3.5 shrink-0', isPullRefreshing && 'animate-spin')}
            style={
              isPullRefreshing
                ? undefined
                : { transform: `rotate(${Math.round(pullToRefresh.progress * 180)}deg)` }
            }
          />
          <span>
            {isPullRefreshing
              ? 'Resetting workspace...'
              : pullToRefresh.readyToTrigger
                ? 'Release to clear workspace'
                : 'Pull to reset workspace'}
          </span>
        </div>
      )}

      <div
        ref={homeCompositionRef}
        style={{
          // The vertical offset is measured from the stable composition only
          // (hero + composer + mode switch + chips). It deliberately ignores
          // the Work-mode gallery below, which is mode-dependent: deriving it
          // from leftover flex space made the whole composition - and with it
          // the message composer - jump ~165px on every Chat/Work switch.
          marginTop: homeTopOffset,
          ...(contentPullOffsetPx > 0
            ? { transform: `translate3d(0, ${contentPullOffsetPx}px, 0)` }
            : {}),
        }}
        className={cn(
          'mx-auto my-auto w-full max-w-4xl min-w-0 space-y-4 sm:space-y-6 relative will-change-transform pt-6 md:pt-10',
          !pullToRefresh.active && 'transition-transform duration-200 ease-out motion-reduce:transition-none'
        )}
      >
        <div className="flex flex-col items-center animate-on-load" aria-label="Deku AI robot assistant">
          <div
            className="relative shrink-0 cursor-pointer select-none manus-hero-float"
            onClick={handleRobotTap}
            role="button"
            tabIndex={0}
            aria-label="Deku robot. Tap three times to toggle India time."
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                handleRobotTap();
              }
            }}
          >
            <RobotHead
              state={effectiveRobotState}
              shape={robotShape}
              size={148}
              color={ROBOT_THEMES[robotTheme]?.shell || ROBOT_THEMES[0].shell}
              trimColor={ROBOT_THEMES[robotTheme]?.trim || ROBOT_THEMES[0].trim}
              screenColor={ROBOT_THEMES[robotTheme]?.screen || ROBOT_THEMES[0].screen}
              speed={robotSpeed}
              paused={robotPaused}
              interactive={robotInteractive}
              antenna={robotAntenna}
              floorShadow={robotFloorShadow}
              seed={robotSeed}
              aria-label={`Deku AI robot assistant, ${effectiveRobotState}`}
              data-hero-robot-shape={robotShape}
              data-robot-state={effectiveRobotState}
              className={`shrink-0 transform transition-transform manus-hero-robot-gloss ${robotPaused ? '' : 'manus-hero-robot-breathe'} ${showIndiaClock ? 'opacity-20' : ''}`}
            />
            {showIndiaClock && (
              <div
                className="manus-dropdown-spring absolute inset-x-3 top-1/2 -translate-y-1/2 z-10 rounded-xl border border-white/[0.15] bg-[#0A0A0A]/95 backdrop-blur-md text-[#FFFFFF] px-2 py-3 text-center shadow-xl pointer-events-none"
                aria-live="off"
              >
                <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#AAAAAA]">INDIA · IST</div>
                <div className="font-mono text-[17px] font-bold leading-6 tabular-nums">{indiaClockTime}</div>
                <div className="text-[9px] leading-3 text-[#E0E0E0]">{indiaClockDate}</div>
                <div className="mt-1 text-[8px] tracking-wide text-[#777777]">UTC+05:30</div>
              </div>
            )}
          </div>
        </div>

        <div ref={homeComposerBlockRef} className="w-full max-w-3xl mx-auto space-y-5 sm:space-y-6 animate-on-load">
          <div 
            data-testid="manus-input-container"
            data-listening={isListening ? "true" : "false"}
            data-video-search-trigger={isListening && isVideoSearchTriggerActive ? "true" : "false"}
            onDragEnter={handleDragEnter}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={cn(
              "manus-input-container w-full bg-[#FFFFFF] dark:bg-[#111111] border border-[#E4E4E4] dark:border-white/[0.12] px-3.5 py-2.5 sm:px-4.5 sm:py-3 flex flex-col gap-1.5 sm:gap-2 transition-[box-shadow,border-color,background-color,transform] duration-200 ease-out focus-within:ring-2 focus-within:ring-[#000000]/15 dark:focus-within:ring-[#FFFFFF]/15 relative z-[2] gpu-accelerated ultra-smooth-composer",
              isDragging && "ring-2 ring-foreground border-foreground bg-[#FAFAFA] dark:bg-[#171717]",
              isListening && "ring-2 ring-[#000000]/30 dark:ring-[#FFFFFF]/30 border-[#000000] dark:border-[#FFFFFF] shadow-lg"
            )}
          >
            {showMentionPicker && (
              <WorkspaceMentionPicker
                query={mentionQuery}
                selectedIndex={mentionIndex}
                onSelect={handleSelectConnectorOption}
                activeConnectors={activePlugins}
              />
            )}

            {isDragging && (
              <div className="absolute inset-0 bg-slate-100/95 dark:bg-slate-900/95 border-2 border-dashed border-foreground rounded-[1.75rem] flex items-center justify-center gap-3 z-30 backdrop-blur-xs transition-all animate-in fade-in zoom-in duration-200 pointer-events-none">
                <Upload className="w-6 h-6 text-foreground animate-bounce" />
                <span className="font-semibold text-sm text-foreground">Drop files, images or datasets here</span>
              </div>
            )}

            {/* Visual Indicator for Speech Recognition Listening State */}
            <VoiceTranscriptionIndicator
              isListening={isListening}
              interimSpeech={interimSpeech}
              currentText={prompt}
              audioLevel={voiceAudioLevel}
              frequencyBands={voiceFrequencyBands}
              canSendNow={isMessageNonWhitespace(prompt)}
              onClear={() => {
                setPrompt('');
                speechBasePromptRef.current = '';
                setInterimSpeech('');
              }}
              onStop={() => window.dispatchEvent(new CustomEvent('manus_stop_voice_input'))}
              onSendNow={() => {
                window.dispatchEvent(new CustomEvent('manus_stop_voice_input'));
                handleStart(prompt);
              }}
              className="mb-1"
            />
            <DynamicVoiceWaveform
              isListening={isListening}
              waveformBars={voiceWaveformBars}
              audioLevel={voiceAudioLevel}
              isVideoSearchTriggerActive={isVideoSearchTriggerActive}
              silenceTimeoutSeconds={normalizeVideoSearchSilenceTimeout(getSettings().videoSearchSilenceTimeout)}
              className="mb-1"
            />

            {/* ChatGPT-Style File & Image Attachment Preview inside Composer above Textarea */}
            <ComposerAttachmentPreview
              attachments={homeAttachments}
              onRemove={removeHomeAttachment}
              onRetry={retryHomeAttachment}
            />

            {/* Top Row: Textarea */}
            <div className="w-full flex flex-col min-h-[28px]">
              <textarea 
                ref={textareaRef}
                value={prompt}
                onChange={handlePromptChange}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (showMentionPicker) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setMentionIndex(prev => prev + 1);
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setMentionIndex(prev => Math.max(0, prev - 1));
                      return;
                    }
                    if (e.key === 'Tab' || e.key === 'Enter') {
                      e.preventDefault();
                      const searchTerm = mentionQuery.toLowerCase().replace('@', '');
                      const filteredOptions = WORKSPACE_CONNECTOR_OPTIONS.filter(opt => 
                        opt.tag.toLowerCase().includes(searchTerm) || 
                        opt.label.toLowerCase().includes(searchTerm) ||
                        opt.id.toLowerCase().includes(searchTerm)
                      );
                      if (filteredOptions.length > 0) {
                        const selected = filteredOptions[mentionIndex % filteredOptions.length];
                        handleSelectConnectorOption(selected);
                      }
                      return;
                    }
                    if (e.key === 'Escape') {
                      setShowMentionPicker(false);
                      return;
                    }
                  }

                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    const validation = validateComposerMessage({
                      text: prompt,
                      hasAttachments: Boolean(uploadedFile || hasHomeAttachments),
                      isUploading: hasHomeUploading,
                      hasAttachmentErrors: hasHomeAttachmentErrors,
                    });
                    if (validation.canSend) {
                      handleStart();
                    }
                  }
                }}
                className={cn(
                  "w-full bg-transparent border-none outline-none resize-none text-[#000000] dark:text-[#FFFFFF] placeholder:text-[#777777] dark:placeholder:text-[#AAAAAA] text-base leading-snug sm:leading-relaxed p-0 focus:ring-0 focus:outline-none min-h-[28px] custom-scrollbar",
                  isExpanded ? "max-h-[460px]" : "max-h-[280px]"
                )}
                rows={1}
                placeholder={
                  isListening
                    ? "Listening... speak now to auto-fill prompt..."
                    : activeIntent?.placeholder || (chatWorkMode === 'chat' ? "Type a message or ask anything..." : (isThinkHarder ? "Assign a deep reasoning task or question..." : "Assign a building task or ask anything..."))
                } 
              />
            </div>

            {/* Bottom Row: Actions */}
            <div className="flex items-center justify-between gap-2 sm:gap-3 pt-1 border-t border-transparent min-w-0 w-full">
              {/* Left Side: Circular + Button & Connector Tags / Badges */}
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-x-auto no-scrollbar py-0.5">
                <div className="relative inline-flex items-center shrink-0">
                  <PlusMenu
                    open={isPlusMenuOpen}
                    onOpenChange={(open) =>
                      setComposerMenuNav((prev) => setPlusMenuOpenState(prev, open))
                    }
                    onFileSelect={(file) => addHomeFiles([file])}
                    onFilesSelect={(files) => addHomeFiles(files)}
                    isThinkHarder={isThinkHarder}
                    onToggleThinkHarder={() => setIsThinkHarder(prev => !prev)}
                    activePlugins={activePlugins}
                    onTogglePlugin={handleTogglePlugin}
                    onSendMessageToChat={(text) => setPrompt(text)}
                    onOpenGoogleDrivePicker={() => setIsDrivePickerOpen(true)}
                    onOpenConnectors={() => {
                      setComposerMenuNav((prev) => openConnectorsMenuState(prev));
                    }}
                    onSelectTool={handleSelectHomeTool}
                    activeToolId={
                      activeComposerTool
                        ? activeComposerTool
                        : isGameStudioOpen
                          ? 'game_studio'
                          : isSketchModalOpen
                            ? 'sketch'
                            : isStudyMode
                              ? 'study'
                              : isDeepResearchMode
                                ? 'deep_research'
                                : isThinkHarder
                                  ? 'thinking'
                                  : null
                    }
                    isDeepResearchMode={isDeepResearchMode}
                    isStudyMode={isStudyMode}
                    toolStates={toolStates}
                    connectedPlugins={backendActiveConnectors}
                    activeConnectorTags={activeConnectorTags}
                    onSelectPlugin={handleSelectPlusPlugin}
                    onOpenPluginStore={() => setIsConnectorsStoreOpen(true)}
                    onOpenVoiceCall={handleOpenLiveVoice}
                  >
                    <button 
                      type="button"
                      disabled={isExtracting}
                      data-testid="composer-plus-button"
                      className="manus-touch-target group w-11 h-11 sm:w-9 sm:h-9 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-full border border-[#E0E0E0] dark:border-[#333333] bg-[#F2F2F2] dark:bg-[#171717] hover:bg-[#E0E0E0] dark:hover:bg-[#333333] transition-colors flex items-center justify-center text-[#000000] dark:text-[#FFFFFF] shadow-2xs cursor-pointer active:scale-95 shrink-0"
                      title="Open features and options"
                      aria-label="Open features and options"
                    >
                      <Plus animated={false} size={18} strokeWidth={2.5} className="manus-plus-rotate text-[#000000] dark:text-[#FFFFFF] shrink-0"/>
                    </button>
                  </PlusMenu>

                  {/* Dedicated Connectors Popup Menu — strictly separated from PlusMenu features */}
                  <ConnectorsPopupMenu
                    isOpen={isConnectorsMenuOpen}
                    onOpenChange={(open) =>
                      setComposerMenuNav((prev) => setConnectorsMenuOpenState(prev, open))
                    }
                    activeConnectors={activePlugins}
                    activeConnectorRecords={backendActiveConnectors}
                      onToggleConnector={(id) => {
                      handleTogglePlugin(id);
                      const currentlyEnabled = activePlugins.includes(id);
                      void toggleConnectorEnabledOnBackend(id, !currentlyEnabled);
                    }}
                    onOpenStore={() => setIsConnectorsStoreOpen(true)}
                    onOpenConfigModal={(id) => setSelectedConfigConnectorId(id)}
                    onBack={
                      hasPreviousComposerMenu(composerMenuNav)
                        ? () => setComposerMenuNav((prev) => goBackComposerMenuState(prev))
                        : undefined
                    }
                  >
                    <span
                      className="pointer-events-none absolute inset-0 opacity-0"
                      aria-hidden="true"
                    />
                  </ConnectorsPopupMenu>
                </div>

                {/* Selected Connector Tags */}
                {activeConnectorTags.length > 0 && (
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap">
                    {activeConnectorTags.map((tagId) => {
                      const opt = WORKSPACE_CONNECTOR_OPTIONS.find(o => o.id === tagId) || { id: tagId, label: tagId.replace(/_/g, ' '), icon: Plug };
                      const IconComp = opt.icon;
                      const rawName = opt.label || tagId;
                      const cleanName = rawName.replace(/^Google\s+/, '').replace(/^@/, '');
                      const displayName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);

                      return (
                        <div 
                          key={tagId} 
                          onClick={() => setSelectedConfigConnectorId(tagId)}
                          className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#F2F2F2] dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#333333] text-[#000000] dark:text-[#FFFFFF] font-semibold text-xs rounded-full cursor-pointer hover:opacity-80 transition-opacity select-none shrink-0 whitespace-nowrap"
                          title="Click to view connector parameters or details"
                        >
                          <IconComp strokeWidth={2.4} className="w-3.5 h-3.5 shrink-0" />
                          <span className="shrink-0">{displayName}</span>
                          <button 
                            type="button" 
                            onClick={(e) => {
                              e.stopPropagation();
                              removeConnectorTag(tagId);
                            }}
                            className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-black/10 dark:hover:bg-white/10 rounded-full opacity-70 hover:opacity-100 ml-0.5 shrink-0 inline-flex items-center justify-center"
                            title="Remove connector"
                            aria-label={`Remove ${displayName} connector`}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Badges for active intent or deep reasoning */}
                {activeIntent && (
                  <div className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-[#000000] dark:border-[#FFFFFF] rounded-full text-xs font-medium shrink-0 max-w-full select-none whitespace-nowrap shadow-2xs">
                    <activeIntent.icon size={14} strokeWidth={2.4} className="shrink-0 text-current" />
                    <span className="shrink-0 truncate">{activeIntent.label}</span>
                    <button 
                      type="button"
                      onClick={() => {
                        if (activeIntent.label === "Data analysis") {
                          setSelectedFormat(null);
                          setSelectedChart(null);
                        }
                        if (activeIntent.label === "Website") {
                          setSelectedFormat(null);
                        }
                        setActiveIntent(null);
                        setPrompt('');
                      }} 
                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-white/15 dark:hover:bg-black/15 rounded-full transition-colors ml-0.5 shrink-0 inline-flex items-center justify-center"
                      title="Clear intent"
                      aria-label="Clear intent"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {isThinkHarder && (
                  <div className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-[#000000] dark:border-[#FFFFFF] rounded-full text-xs font-semibold shrink-0 max-w-full select-none whitespace-nowrap">
                    <Brain size={14} className="text-current shrink-0" />
                    <span className="shrink-0">Deep reasoning</span>
                    <button 
                      type="button"
                      onClick={() => setIsThinkHarder(false)} 
                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-white/15 dark:hover:bg-black/15 rounded-full transition-colors ml-0.5 shrink-0 inline-flex items-center justify-center"
                      title="Remove deep reasoning"
                      aria-label="Remove deep reasoning"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {activeComposerTool === 'create_image' && (
                  <div className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-[#000000] dark:border-[#FFFFFF] rounded-full text-xs font-semibold shrink-0 max-w-full select-none whitespace-nowrap">
                    <ImageIcon size={14} className="text-current shrink-0" />
                    <span className="shrink-0">Create image</span>
                    <button
                      type="button"
                      onClick={() => setActiveComposerTool(null)}
                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-white/15 dark:hover:bg-black/15 rounded-full transition-colors ml-0.5 shrink-0 inline-flex items-center justify-center"
                      title="Exit Create image mode"
                      aria-label="Exit Create image mode"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {isDeepResearchMode && (
                  <div className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-[#000000] dark:border-[#FFFFFF] rounded-full text-xs font-semibold shrink-0 max-w-full select-none whitespace-nowrap">
                    <Telescope size={14} className="text-current shrink-0" />
                    <span className="shrink-0">Deep research</span>
                    <button
                      type="button"
                      onClick={() => setIsDeepResearchMode(false)}
                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-white/15 dark:hover:bg-black/15 rounded-full transition-colors ml-0.5 shrink-0 inline-flex items-center justify-center"
                      title="Disable Deep research mode"
                      aria-label="Disable Deep research mode"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                {isStudyMode && (
                  <div
                    onClick={() => setIsStudySourcePickerOpen(true)}
                    className="manus-tag-pop inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-[#000000] dark:border-[#FFFFFF] rounded-full text-xs font-semibold shrink-0 max-w-full select-none whitespace-nowrap cursor-pointer"
                    title="Click to select or change Study source"
                  >
                    <BookOpen size={14} className="text-current shrink-0" />
                    <span className="shrink-0 truncate max-w-[140px]">
                      {studySource ? `Study: ${studySource.name}` : 'Study Mode'}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsStudyMode(false);
                        setStudySource(null);
                      }}
                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 -m-2 sm:m-0 p-0.5 hover:bg-white/15 dark:hover:bg-black/15 rounded-full transition-colors ml-0.5 shrink-0 inline-flex items-center justify-center"
                      title="Exit Study mode"
                      aria-label="Exit Study mode"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>

              {/* Right Side: Expand (only when question has >= 50 words), Mic & Circular Send Button */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 ml-auto">
                {wordCount >= 50 && (
                  <button
                    type="button"
                    onClick={() => setIsExpanded(prev => !prev)}
                    className="manus-touch-target w-11 h-11 sm:w-9 sm:h-9 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-full hover:bg-slate-100 dark:hover:bg-accent transition-colors flex items-center justify-center text-slate-700 dark:text-slate-200 cursor-pointer animate-in fade-in zoom-in-95 duration-150 shrink-0"
                    title={isExpanded ? "Collapse typing area" : "Expand typing area"}
                    aria-label={isExpanded ? "Collapse typing area" : "Expand typing area"}
                  >
                    {isExpanded ? <Minimize2 size={18} className="shrink-0" /> : <Maximize2 size={18} className="shrink-0" />}
                  </button>
                )}
                <VoiceInputButton 
                  onListeningStateChange={(listening) => {
                    setIsListening(listening);
                    if (listening) {
                      speechBasePromptRef.current = prompt.trim();
                    } else {
                      setIsVideoSearchTriggerActive(false);
                      setInterimSpeech('');
                      setVoiceAudioLevel(0);
                      setVoiceFrequencyBands([0, 0, 0, 0, 0]);
                      setVoiceWaveformBars([]);
                    }
                  }}
                  onVideoSearchTriggerActiveChange={setIsVideoSearchTriggerActive}
                  onInterimChange={(interim) => {
                    setInterimSpeech(interim);
                  }}
                  onAudioLevelChange={setVoiceAudioLevel}
                  onFrequencyDataChange={setVoiceFrequencyBands}
                  onWaveformBarsChange={setVoiceWaveformBars}
                  onTranscript={(dictatedText) => {
                    const base = speechBasePromptRef.current;
                    setPrompt(formatSpeechAutoFill(base, dictatedText));
                  }}
                  onAutoSubmit={(dictatedText) => {
                    const finalPrompt = formatSpeechAutoFill(speechBasePromptRef.current, dictatedText).trim();
                    if (finalPrompt) {
                      handleStart(finalPrompt);
                    }
                  }}
                  className="manus-touch-target w-11 h-11 sm:w-9 sm:h-9 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-full hover:bg-[#F2F2F2] dark:hover:bg-[#171717] transition-colors flex items-center justify-center text-[#000000] dark:text-[#FFFFFF] cursor-pointer shrink-0"
                  size={18}
                />
                <DynamicComposerActionButton
                  text={prompt}
                  hasAttachments={Boolean(uploadedFile || hasHomeAttachments)}
                  disabled={hasHomeUploading || hasHomeAttachmentErrors}
                  onSend={() => handleStart()}
                  onStartLiveVoice={handleOpenLiveVoice}
                  testId="home-dynamic-action-btn"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center gap-3.5 sm:gap-4 w-full">
            {/* Active Connected Integrations Strip — strictly hidden unless enabled && connected && status === 'active' */}
            {backendActiveConnectors.length > 0 && (
              <div
                data-testid="home-active-connectors-strip"
                className="flex flex-wrap items-center justify-center gap-1.5 px-2 max-w-2xl"
              >
                {backendActiveConnectors.map((conn) => (
                  <button
                    key={conn.id}
                    type="button"
                    data-testid={`home-active-connector-${conn.id}`}
                    onClick={() => setSelectedConfigConnectorId(conn.id)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#FFFFFF] dark:bg-[#141414] px-3 py-1 text-[11.5px] font-medium text-[#000000] dark:text-[#FFFFFF] shadow-2xs transition-colors hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E]"
                    title={`${conn.name} active${conn.accountEmail ? ` (${conn.accountEmail})` : ''}`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                    <span>{conn.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Chat / Work mode switch - one persistent pill slides with a transform.
                A Framer Motion layoutId used to remount the pill on every switch,
                which flashed and made the whole home layout jump. */}
            <div className="flex justify-center w-full px-2">
              <div
                data-testid="home-mode-switcher"
                className="relative inline-grid grid-cols-2 items-center p-1 rounded-full border border-[#E4E4E4] dark:border-white/[0.12] bg-[#FFFFFF] dark:bg-[#141414] shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] select-none max-w-full"
                role="radiogroup"
                aria-label="Agent personality mode"
              >
                <span
                  data-testid="home-mode-active-pill"
                  aria-hidden="true"
                  // The slide is driven by an inline transform: Tailwind has no
                  // translate3d() utility, so a class-only version would never
                  // be emitted and the pill would stay on the first tab.
                  style={{
                    transform: chatWorkMode === 'work' ? 'translate3d(100%, 0, 0)' : 'translate3d(0%, 0, 0)',
                  }}
                  className="absolute left-1 top-1 bottom-1 w-[calc(50%-0.25rem)] rounded-full bg-[#000000] dark:bg-[#FFFFFF] shadow-sm transition-transform duration-[220ms] ease-in-out motion-reduce:transition-none will-change-transform"
                />
                {CHAT_WORK_MODES.map((mode) => {
                  const Icon = mode.icon;
                  const active = chatWorkMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="radio"
                      data-testid={`home-mode-btn-${mode.id}`}
                      data-active={active ? 'true' : 'false'}
                      onClick={() => handleChatWorkMode(mode.id)}
                      title={mode.desc}
                      aria-checked={active}
                      className={cn(
                        "group relative z-10 inline-flex items-center justify-center gap-2 px-4 py-2 sm:px-5 sm:py-2 rounded-full text-xs sm:text-sm font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-[#000000] dark:focus-visible:ring-[#FFFFFF]",
                        active
                          ? "text-[#FFFFFF] dark:text-[#000000]"
                          : "text-[#000000]/80 dark:text-[#FFFFFF]/80 hover:text-[#000000] dark:hover:text-[#FFFFFF]"
                      )}
                    >
                      <Icon size={16} strokeWidth={2.2} className="manus-icon-spring shrink-0" />
                      <span className="shrink-0 leading-none">{mode.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Work actions plus the writing shortcut in Chat mode */}
            <>
              <div data-testid="home-action-chips" className="flex min-w-0 w-full box-border flex-wrap items-center justify-center gap-2 sm:gap-2.5 max-w-full px-2 sm:px-4 py-1.5">
                {ACTION_CHIPS.filter((chip) => chatWorkMode === 'work' || chip.label === 'Write for me').map((chip, chipIdx) => (
                  <button
                    key={chip.label}
                    style={{ animationDelay: `${chipIdx * 40}ms` }}
                    onClick={() => {
                      const defaults = getHomeActionDefaults(chip.label);
                      setSelectedFormat(defaults.format);
                      setSelectedChart(defaults.chartType);
                      if (chip.label === "Research link") {
                        setActiveIntent({ 
                          label: "Research", 
                          icon: chip.icon,
                          placeholder: "Enter URL to research (e.g., https://example.com)"
                        });
                        setPrompt('');
                      } else if (chip.label === "Build website") {
                        setActiveIntent({ 
                          label: "Website", 
                          icon: chip.icon,
                          placeholder: "Enter website name (e.g., My Portfolio, Coffee Shop)"
                        });
                        setPrompt('');
                      } else if (chip.label === "Data analysis") {
                        setActiveIntent({ 
                          label: "Data analysis", 
                          icon: chip.icon,
                          placeholder: "Describe the data you want to analyze or upload a file"
                        });
                        setPrompt('');
                      } else if (chip.label === "Write for me") {
                        setActiveIntent({
                          label: "Writing assistant",
                          icon: chip.icon,
                          placeholder: "What do you need to write? Share the key points, recipient, and tone..."
                        });
                        setPrompt('');
                      } else {
                        const shortLabel = chip.label.replace('Create ', '').replace('Build ', '').replace('Develop ', '');
                        setActiveIntent({ 
                          label: shortLabel.charAt(0).toUpperCase() + shortLabel.slice(1), 
                          icon: chip.icon,
                          placeholder: `Describe the ${shortLabel} you want to build`
                        });
                        setPrompt('');
                      }
                    }}
                    className="manus-chip-stagger group shrink-0 inline-flex items-center justify-center gap-2 px-3.5 py-1.5 sm:px-4 sm:py-2 rounded-full text-xs sm:text-sm font-medium border border-[#E4E4E4] dark:border-white/[0.12] bg-[#FFFFFF] dark:bg-[#141414] text-muted-foreground hover:text-foreground hover:border-black/25 dark:hover:border-white/25 hover:bg-white dark:hover:bg-[#1D1D1F] hover:-translate-y-0.5 transition-[transform,background-color,border-color,color,box-shadow] duration-150 ease-out cursor-pointer whitespace-nowrap shadow-xs dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] hover:shadow-sm active:scale-95 select-none"
                  >
                    <chip.icon size={16} strokeWidth={2.2} className="shrink-0 w-4 h-4 text-primary/80 transition-transform duration-150 ease-out group-hover:scale-105" />
                    <span className="shrink-0 leading-none">{chip.label}</span>
                  </button>
                ))}
              </div>
              <AnimatePresence initial={false}>
                {activeIntent?.label === 'Writing assistant' && (
                  <motion.div
                    key="writing-starters-bar"
                    variants={prefersReducedMotion ? WORKSPACE_REDUCED_MOTION_VARIANTS : WORKSPACE_SECTION_REVEAL_VARIANTS}
                    initial="hidden"
                    animate="visible"
                    exit="exit"
                    className="flex min-w-0 w-full items-center justify-center gap-2 overflow-x-auto overscroll-x-contain no-scrollbar px-2 py-1"
                    role="group"
                    aria-label="Writing starters"
                  >
                    {WRITING_STARTERS.map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        onClick={() => {
                          setPrompt(starter.prompt);
                          window.requestAnimationFrame(() => {
                            textareaRef.current?.focus();
                            const cursor = starter.prompt.length;
                            textareaRef.current?.setSelectionRange(cursor, cursor);
                          });
                        }}
                        className="shrink-0 rounded-full border border-border bg-white px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-[transform,background-color,border-color,color] duration-150 hover:border-foreground/30 hover:bg-white hover:text-foreground hover:-translate-y-0.5 active:scale-95 dark:bg-card dark:hover:bg-accent cursor-pointer"
                      >
                        {starter.label}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          </div>
        </div>

        {/* Building agent features (Output formats and Chart gallery) shown ONLY in Work mode.
            The Work block gets extra breathing room at the bottom so the last
            card is never flush against the safe area. */}
        <div
          data-testid="work-mode-gallery-wrap"
          className={cn(
            'w-full max-w-4xl mx-auto empty:hidden',
            chatWorkMode === 'work' ? "pt-5 pb-14 sm:pt-8 sm:pb-16" : "py-6 sm:py-8"
          )}
        >
        <AnimatePresence initial={false}>
          {chatWorkMode === 'work' && activeIntent?.label !== 'Writing assistant' && (
            <motion.div
              key="work-mode-gallery"
              data-testid="work-mode-gallery"
              variants={prefersReducedMotion ? WORKSPACE_REDUCED_MOTION_VARIANTS : WORKSPACE_SECTION_REVEAL_VARIANTS}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8 will-change-transform"
            >
              <div className="space-y-3.5">
                <h3 className="font-sans text-xs font-bold text-muted-foreground uppercase tracking-widest px-1">Choose output format</h3>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5 sm:gap-3">
                  {OUTPUT_FORMATS.map((format, formatIdx) => (
                    <button
                      key={format.id}
                      style={{ animationDelay: `${formatIdx * 45}ms` }}
                      onClick={() => setSelectedFormat(format.id)}
                      aria-pressed={selectedFormat === format.id}
                      className={cn(
                        "manus-card-stagger manus-hover-lift flex min-w-0 items-start gap-2.5 sm:gap-3.5 p-3 sm:p-4 rounded-2xl border text-left group cursor-pointer",
                        selectedFormat === format.id 
                          ? "bg-white dark:bg-card border-primary shadow-md ring-1 ring-primary/15 -translate-y-0.5" 
                          : "bg-white dark:bg-card border-border hover:border-foreground/35 shadow-xs"
                      )}
                    >
                      <div className={cn(
                        "shrink-0 p-2 sm:p-2.5 rounded-xl transition-colors duration-150",
                        selectedFormat === format.id 
                          ? "bg-primary text-primary-foreground" 
                          : "bg-muted text-foreground/80 group-hover:bg-accent"
                      )}>
                        <format.icon size={22} strokeWidth={2.3} className="manus-icon-spring" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm tracking-tight text-foreground break-words">{format.label}</div>
                        <div className="text-xs text-muted-foreground leading-relaxed mt-0.5">{format.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        </div>
      </div>

      {/* Google Drive Picker Modal */}
      {isDrivePickerOpen && (
        <React.Suspense fallback={null}>
          <GoogleDrivePickerModal
            isOpen={isDrivePickerOpen}
            onClose={() => setIsDrivePickerOpen(false)}
            onSelectFile={handleDriveFileSelect}
          />
        </React.Suspense>
      )}

      {/* Connectors & Plugins Store Panel */}
      {isConnectorsStoreOpen && (
        <React.Suspense fallback={null}>
          <ConnectorsStorePanel
            isOpen={isConnectorsStoreOpen}
            onClose={() => setComposerMenuNav(closeAllComposerMenusState())}
            onBack={() => setComposerMenuNav((prev) => goBackComposerMenuState(prev))}
            activeConnectors={activePlugins}
            onToggleConnector={handleTogglePlugin}
          />
        </React.Suspense>
      )}

      {/* Interactive Connector Details & Configuration Modal */}
      {selectedConfigConnectorId && (
        <React.Suspense fallback={null}>
          <ConnectorConfigModal
            connectorId={selectedConfigConnectorId}
            isOpen={!!selectedConfigConnectorId}
            onClose={() => setSelectedConfigConnectorId(null)}
            onRemoveConnector={(id) => {
              removeConnectorTag(id);
              if (activePlugins.includes(id)) {
                handleTogglePlugin(id);
              }
            }}
            onInsertPrompt={(promptText) => {
              setPrompt(prev => prev ? `${prev} ${promptText}` : promptText);
            }}
          />
        </React.Suspense>
      )}

      {/* Study Mode Source Picker */}
      <StudySourcePickerModal
        open={isStudySourcePickerOpen}
        onClose={() => setIsStudySourcePickerOpen(false)}
        activeStudyConnectors={activeStudyConnectors}
        selectedSource={studySource}
        onSourceLoaded={(loadedSource) => {
          setStudySource(loadedSource);
          setIsStudyMode(true);
          toast.success(`Study Mode isolated to "${loadedSource.name}" (${loadedSource.connectorName})`);
        }}
        onOpenSettingsConnectors={() => setIsConnectorsStoreOpen(true)}
      />

      {/* Lazy-Loaded Interactive Sketch Workspace */}
      {isSketchModalOpen && (
        <React.Suspense fallback={null}>
          <SketchWorkspaceModal
            open={isSketchModalOpen}
            onClose={() => setIsSketchModalOpen(false)}
            onSubmitSketch={handleSubmitSketchFromHome}
          />
        </React.Suspense>
      )}

      {/* Lazy-Loaded Game Studio Workspace */}
      {isGameStudioOpen && (
        <React.Suspense fallback={null}>
          <GameStudioWorkspace
            open={isGameStudioOpen}
            onClose={() => setIsGameStudioOpen(false)}
            latestAssistantHtml={null}
            onSendGamePrompt={(gamePrompt) => {
              setToolStates((prev) => ({
                ...prev,
                game_studio: { status: 'running', startedAt: Date.now(), error: null },
              }));
              onStartTask(gamePrompt, {
                format: 'chat',
                mode: 'chat',
                thinkHarder: isThinkHarder,
                plugins: activePlugins,
                connectorTags: activeConnectorTags,
              });
              toast.success('Game Studio prompt sent to AI');
            }}
          />
        </React.Suspense>
      )}

      {/* Lazy-Loaded Real-Time Live Voice Conversation Modal */}
      {isLiveVoiceOpen && (
        <React.Suspense fallback={<div role="status" className="fixed inset-0 z-[100] flex items-center justify-center bg-black text-sm text-white">Opening voice call…</div>}>
          <VoiceCallModal
            isOpen
            onClose={handleCloseLiveVoice}
            onSendMessageToChat={(text) => {
              handleCloseLiveVoice();
              handleStart(text);
            }}
          />
        </React.Suspense>
      )}
    </div>
  );
}

// Memoised so the landing page (and its WebGL avatar) is not re-rendered on
// every streamed token from the agent.
export const Home = React.memo(HomeComponent);
