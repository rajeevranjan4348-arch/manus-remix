import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  Library,
  Clock,
  Folder,
  ExternalLink,
  X,
  Sparkles,
  Code,
  Globe,
  ChartBar as BarChart3,
  Database,
  Brain,
  Box,
  Zap,
  Layers,
  FolderKanban,
  Check,
  Cloud,
  Shield,
  FolderPlus,
  FileText,
  FileCode,
  FileType,
  Braces,
  Image as ImageIcon,
  SlidersHorizontal,
  Compass,
  Pin,
  PinOff,
  Loader2,
} from 'lucide-react';
import {
  MessageSquarePlus,
  Search,
  Settings as Settings2,
  PanelLeft,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Trash2,
  Copy,
  Edit3,
  ChevronRight,
  Share2,
} from 'pulsoicon-react';
import { cn } from '@/lib/utils';
import { motion, useReducedMotion, type Variants } from 'framer-motion';
import {
  WORKSPACE_BACKDROP_TRANSITION,
  WORKSPACE_LEFT_SHEET_SPRING_VARIANTS,
} from '@/lib/panelMotion';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu';
import { useBlinkAuth } from '@blinkdotnew/react';
import { useFirebase } from '@/context/FirebaseContext';
import { useTheme } from '@/context/ThemeContext';
import { blink } from '@/lib/blink';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  deleteConversation,
  getMessages,
  listConversations,
  renameConversation,
  updateConversation,
} from '@/lib/chatDatabase';
import {
  deriveChatTitleFromMessages,
  isLeakedSystemPrompt,
  resolveConversationDisplayTitle,
} from '@/lib/chatTitle';
import { getConversationsFromFirestore, getMessagesFromFirestore } from '@/lib/firestoreService';
import { exportChatSession, ChatExportFormat } from '@/lib/chatExport';
import {
  getPinnedConversationIds,
  PINNED_CONVERSATIONS_EVENT,
  removePinnedConversation,
  setConversationPinned,
} from '@/lib/pinnedConversations';
import { Project } from '@/types/project';
import { getProjects, deleteProject, addTaskToProject } from '@/lib/projectStore';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

import {
  loadConnectorsStorePanel,
  loadProjectModal,
  loadProjectViewModal,
  loadSettingsModal,
  loadTagAnalyticsModal,
  preloadChatView,
  preloadConnectorsPanel,
  preloadGalaxyCollectionPage,
  preloadHistoryPanel,
  preloadImageStudioPage,
  preloadProjectModals,
  preloadScheduledTasksPage,
  preloadSettingsModal,
  preloadTagAnalyticsModal,
} from '@/lib/instantPreload';

/** Outlined 4-tile Explore icon with top-right diamond matching the reference screenshot */
function ExploreGridIcon({
  size = 28,
  strokeWidth = 1.85,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect
        x="14.2"
        y="3.8"
        width="6.2"
        height="6.2"
        rx="1.4"
        transform="rotate(45 17.3 6.9)"
      />
    </svg>
  );
}

/** Outlined circular Plug icon matching the reference screenshot for Plugins */
function PluginCircleIcon({
  size = 26,
  strokeWidth = 1.9,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M19.8 14.5A8.5 8.5 0 1 1 18.2 6.2" />
      <path d="M11.2 9.5l3.3 3.3" />
      <path d="M9.6 11.1l-1.3 1.3a2.4 2.4 0 0 0 3.4 3.4l1.3-1.3" />
      <path d="M13 8.2l1.4-1.4" />
      <path d="M15.8 11l1.4-1.4" />
      <path d="M13 15.8c1.8 1.4 4.8.8 6.4-1.1" />
    </svg>
  );
}

const ConnectorsStorePanel = React.lazy(loadConnectorsStorePanel);
const ProjectModal = React.lazy(loadProjectModal);
const ProjectViewModal = React.lazy(loadProjectViewModal);
const SettingsModal = React.lazy(loadSettingsModal);
const TagAnalyticsModal = React.lazy(loadTagAnalyticsModal);

import type { ActiveWorkspacePanel } from '@/lib/panelNavigation';
import {
  attachTapScrollDisambiguation,
  createActionTapGuard,
  evaluateEdgeSwipeGesture,
  evaluateSidebarSwipeClose,
  isWithinHorizontalScrollable,
  triggerLightHaptic,
} from '@/lib/touchOptimization';

interface SidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  onCloseSidebar?: () => void;
  onNewTask?: () => void;
  activeTaskId?: string;
  onOpenHistory?: () => void;
  onOpenSettings?: () => void;
  onOpenConnectors?: () => void;
  onOpenPlugins?: () => void;
  onOpenTagAnalytics?: () => void;
  activePanel?: ActiveWorkspacePanel;
  isSettingsActive?: boolean;
}

interface TaskHistory {
  id: string;
  prompt: string;
  title?: string;
  created_at: string;
  updated_at?: string;
  status?: string;
  outputFormat?: string;
  projectId?: string;
  result?: any;
  steps?: string | any[];
}

const CHAT_PAGE_SIZE = 20;
const LONG_PRESS_DURATION_MS = 480;
const LONG_PRESS_MOVE_THRESHOLD_PX = 10;

const PROJECT_ICON_MAP: Record<string, any> = {
  folder: Folder,
  code: Code,
  sparkles: Sparkles,
  globe: Globe,
  'bar-chart': BarChart3,
  database: Database,
  brain: Brain,
  box: Box,
  zap: Zap,
  layers: Layers,
};

function formatTaskTitle(task: TaskHistory): string {
  return resolveConversationDisplayTitle(
    {
      title: task.title,
      prompt: task.prompt,
      messages: (task as any).messages,
    },
    { fallback: 'Untitled chat', maxLength: 60 }
  );
}

function getTaskSortTimestamp(task: TaskHistory): number {
  const candidate = task.updated_at || task.created_at;
  const parsed = candidate ? new Date(candidate).getTime() : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function getUserInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || 'Deku').trim();
  if (!source) return 'D';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

const SIDEBAR_REDUCED_MOTION_VARIANTS: Variants = {
  hidden: {
    opacity: 0,
    transition: { duration: 0.12, ease: 'easeOut' },
    transitionEnd: { x: '-100%' },
  },
  visible: {
    x: 0,
    opacity: 1,
    transition: {
      x: { duration: 0 },
      opacity: { duration: 0.14, ease: 'easeOut' },
    },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.1, ease: 'easeOut' },
    transitionEnd: { x: '-100%' },
  },
};

export const Sidebar = React.memo(function Sidebar({
  isOpen,
  onToggle,
  onCloseSidebar,
  onNewTask,
  activeTaskId,
  onOpenHistory,
  onOpenSettings,
  onOpenConnectors,
  onOpenPlugins,
  onOpenTagAnalytics,
  activePanel = null,
  isSettingsActive,
}: SidebarProps) {
  const [activeTab, setActiveTab] = useState('new');
  const [tasks, setTasks] = useState<TaskHistory[]>([]);
  const [isLoadingTasks, setIsLoadingTasks] = useState(false);
  const [visibleChatsCount, setVisibleChatsCount] = useState(CHAT_PAGE_SIZE);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isConnectorsOpen, setIsConnectorsOpen] = useState(false);
  const [isTagAnalyticsOpen, setIsTagAnalyticsOpen] = useState(false);
  const [taskToDelete, setTaskToDelete] = useState<{ id: string; title: string } | null>(null);
  const [taskToRename, setTaskToRename] = useState<{ id: string; title: string } | null>(null);
  const [newChatTitle, setNewChatTitle] = useState('');
  const [pinnedConversationIds, setPinnedConversationIds] = useState<string[]>(() =>
    getPinnedConversationIds()
  );
  const [openTaskMenuId, setOpenTaskMenuId] = useState<string | null>(null);
  const [taskToAddToProject, setTaskToAddToProject] = useState<string | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  const [isDeletingTask, setIsDeletingTask] = useState(false);
  const [isRenamingTask, setIsRenamingTask] = useState(false);

  // Projects states
  const [projects, setProjects] = useState<Project[]>([]);
  const [isProjectModalOpen, setIsProjectModalOpen] = useState(false);
  const [projectToEdit, setProjectToEdit] = useState<Project | null>(null);
  const [selectedProjectView, setSelectedProjectView] = useState<Project | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [showExploreMenu, setShowExploreMenu] = useState(false);

  // Mobile drag-to-close state
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingDrawer, setIsDraggingDrawer] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggeredRef = useRef(false);

  const { isAuthenticated, user } = useBlinkAuth();
  const { user: fbUser, isAuthenticating, pendingAuthAction, signInWithGoogle } = useFirebase();
  const { resolvedTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const isUltraLiteMode =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.perfMode === 'ultra-lite';
  const shouldReduceSidebarMotion = Boolean(prefersReducedMotion || isUltraLiteMode);
  const navigate = useNavigate();
  const location = useLocation();
  const isSettingsRouteActive = Boolean(
    isSettingsActive || isSettingsOpen || location.pathname.startsWith('/settings')
  );

  const loadProjects = useCallback(() => {
    setProjects(getProjects());
  }, []);

  const loadTasks = useCallback(async () => {
    setIsLoadingTasks(true);
    try {
      const [localConvsResult, blinkTasksResult, firestoreConvsResult] = await Promise.allSettled([
        listConversations(),
        (blink.db as any).tasks.list({
          orderBy: { created_at: 'desc' },
          limit: 200,
        }),
        fbUser ? getConversationsFromFirestore() : Promise.resolve([]),
      ]);

      const mergedById = new Map<string, TaskHistory>();

      const upsertTask = (entry: TaskHistory) => {
        if (!entry?.id) return;
        const existing = mergedById.get(entry.id);
        if (!existing) {
          mergedById.set(entry.id, entry);
          return;
        }
        const existingTs = getTaskSortTimestamp(existing);
        const incomingTs = getTaskSortTimestamp(entry);
        mergedById.set(entry.id, {
          ...existing,
          ...entry,
          title:
            (incomingTs >= existingTs ? entry.title || existing.title : existing.title || entry.title) ||
            undefined,
          prompt: entry.prompt || existing.prompt || '',
          projectId: entry.projectId || existing.projectId,
          created_at: existing.created_at || entry.created_at,
          updated_at: incomingTs >= existingTs ? entry.updated_at || entry.created_at : existing.updated_at || existing.created_at,
        });
      };

      if (localConvsResult.status === 'fulfilled' && Array.isArray(localConvsResult.value)) {
        for (const conv of localConvsResult.value) {
          upsertTask({
            id: conv.id,
            title: conv.title,
            prompt: conv.title || 'Untitled chat',
            created_at: conv.createdAt || conv.updatedAt || new Date().toISOString(),
            updated_at: conv.updatedAt || conv.createdAt,
            status: conv.status,
            outputFormat: conv.outputFormat,
            projectId: conv.projectId,
            steps: conv.steps,
            result: conv.result,
          });
        }
      }

      if (firestoreConvsResult.status === 'fulfilled' && Array.isArray(firestoreConvsResult.value)) {
        for (const conv of firestoreConvsResult.value) {
          upsertTask({
            id: conv.id,
            title: conv.title,
            prompt: conv.title || 'Untitled chat',
            created_at: conv.createdAt || conv.updatedAt || new Date().toISOString(),
            updated_at: conv.updatedAt || conv.createdAt,
            status: conv.status,
            outputFormat: conv.outputFormat,
            projectId: conv.projectId,
            steps: conv.steps,
            result: conv.result,
          });
        }
      }

      if (blinkTasksResult.status === 'fulfilled' && Array.isArray(blinkTasksResult.value)) {
        for (const task of blinkTasksResult.value) {
          upsertTask({
            id: task.id,
            title: task.title,
            prompt: task.prompt || task.title || 'Untitled chat',
            created_at: task.created_at || new Date().toISOString(),
            updated_at: task.updated_at || task.created_at,
            status: task.status,
            outputFormat: task.outputFormat,
            projectId: task.projectId,
            result: task.result,
            steps: task.steps,
          });
        }
      }

      const sorted = Array.from(mergedById.values()).sort(
        (a, b) => getTaskSortTimestamp(b) - getTaskSortTimestamp(a)
      );
      setTasks(sorted);

      // Repair any stored conversations whose title leaked a system prompt or contains raw Markdown
      const tasksNeedingRepair = sorted.filter((t) => {
        const rawT = String(t.title || '').trim();
        return isLeakedSystemPrompt(rawT) || /(\*\*|__|~~|`)/.test(rawT) || /\*\.\.\.$/.test(rawT);
      });

      if (tasksNeedingRepair.length > 0) {
        void (async () => {
          const repairedById = new Map<string, string>();
          await Promise.allSettled(
            tasksNeedingRepair.slice(0, 30).map(async (t) => {
              let storedMsgs: any[] = [];
              try {
                storedMsgs = await getMessages(t.id);
              } catch {}
              // Strictly filter for the first message where role === "user" and exclude role === "system"
              const userOnlyMsgs = Array.isArray(storedMsgs)
                ? storedMsgs.filter((m) => m && m.role === 'user' && m.role !== 'system')
                : [];
              const repairedTitle =
                (userOnlyMsgs.length > 0
                  ? deriveChatTitleFromMessages(userOnlyMsgs, { fallback: '', maxLength: 46 })
                  : '') ||
                resolveConversationDisplayTitle(
                  { title: t.title, prompt: t.prompt, messages: userOnlyMsgs },
                  { fallback: 'Untitled chat', maxLength: 46 }
                );
              if (repairedTitle && repairedTitle !== t.title) {
                repairedById.set(t.id, repairedTitle);
                await updateConversation(t.id, { title: repairedTitle }).catch(() => {});
              }
            })
          );
          if (repairedById.size > 0) {
            setTasks((prev) =>
              prev.map((item) =>
                repairedById.has(item.id) ? { ...item, title: repairedById.get(item.id)! } : item
              )
            );
          }
        })();
      }
    } catch (error) {
      console.error('Failed to load conversations', error);
    } finally {
      setIsLoadingTasks(false);
    }
  }, [fbUser]);

  const loadTasksInFlightRef = useRef<Promise<void> | null>(null);
  const loadTasksDebounceRef = useRef<number | null>(null);

  const loadTasksSafe = useCallback(() => {
    if (loadTasksInFlightRef.current) {
      return loadTasksInFlightRef.current;
    }
    const promise = loadTasks().finally(() => {
      loadTasksInFlightRef.current = null;
    });
    loadTasksInFlightRef.current = promise;
    return promise;
  }, [loadTasks]);

  useEffect(() => {
    void loadTasksSafe();
    loadProjects();
  }, [isAuthenticated, user, fbUser, loadTasksSafe, loadProjects]);

  useEffect(() => {
    const syncPinned = () => setPinnedConversationIds(getPinnedConversationIds());
    window.addEventListener(PINNED_CONVERSATIONS_EVENT, syncPinned);
    window.addEventListener('manus_bookmarked_sessions_updated', syncPinned);
    return () => {
      window.removeEventListener(PINNED_CONVERSATIONS_EVENT, syncPinned);
      window.removeEventListener('manus_bookmarked_sessions_updated', syncPinned);
    };
  }, []);

  useEffect(() => {
    const handleProjectsUpdated = () => loadProjects();
    const handleChatDbUpdated = () => {
      if (loadTasksDebounceRef.current !== null) {
        window.clearTimeout(loadTasksDebounceRef.current);
      }
      loadTasksDebounceRef.current = window.setTimeout(() => {
        loadTasksDebounceRef.current = null;
        void loadTasksSafe();
      }, 140);
    };
    window.addEventListener('manus_projects_updated', handleProjectsUpdated);
    window.addEventListener('chat_db_updated', handleChatDbUpdated);
    window.addEventListener('manus_tasks_updated', handleChatDbUpdated);
    return () => {
      if (loadTasksDebounceRef.current !== null) {
        window.clearTimeout(loadTasksDebounceRef.current);
        loadTasksDebounceRef.current = null;
      }
      window.removeEventListener('manus_projects_updated', handleProjectsUpdated);
      window.removeEventListener('chat_db_updated', handleChatDbUpdated);
      window.removeEventListener('manus_tasks_updated', handleChatDbUpdated);
    };
  }, [loadProjects, loadTasksSafe]);

  const projectTaskCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const proj of projects) {
      const idSet = proj.taskIds && proj.taskIds.length > 0 ? new Set(proj.taskIds) : null;
      let count = 0;
      for (const t of tasks) {
        if (t.projectId === proj.id || (idSet && idSet.has(t.id))) {
          count += 1;
        }
      }
      counts.set(proj.id, count);
    }
    return counts;
  }, [projects, tasks]);

  useEffect(() => {
    setVisibleChatsCount(CHAT_PAGE_SIZE);
  }, [searchQuery, activeProjectId]);

  useEffect(() => {
    if (isSearchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [isSearchOpen]);

  useEffect(() => {
    const handleOpenSearchEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ query?: string }>).detail;
      setIsSearchOpen(true);
      if (typeof detail?.query === 'string') {
        setSearchQuery(detail.query);
      }
      window.setTimeout(() => searchInputRef.current?.focus(), 80);
    };
    window.addEventListener('manus_open_sidebar_search', handleOpenSearchEvent);
    return () => {
      window.removeEventListener('manus_open_sidebar_search', handleOpenSearchEvent);
    };
  }, []);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  useEffect(() => {
    return () => clearLongPressTimer();
  }, [clearLongPressTimer]);

  const handleStartRename = (taskId: string, e: React.MouseEvent, currentTitle: string) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenTaskMenuId(null);
    setTaskToRename({ id: taskId, title: currentTitle });
    setNewChatTitle(currentTitle);
  };

  const confirmRenameTask = async () => {
    if (!taskToRename || !newChatTitle.trim()) return;
    const trimmedTitle = newChatTitle.trim();
    setIsRenamingTask(true);
    try {
      const results = await Promise.allSettled([
        renameConversation(taskToRename.id, trimmedTitle),
        (blink.db as any).tasks.update(taskToRename.id, { title: trimmedTitle }),
      ]);
      if (!results.some((r) => r.status === 'fulfilled')) {
        toast.error('Failed to rename chat');
        return;
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === taskToRename.id ? { ...t, title: trimmedTitle } : t))
      );
      toast.success('Chat renamed');
      setTaskToRename(null);
    } catch {
      toast.error('Failed to rename chat');
    } finally {
      setIsRenamingTask(false);
    }
  };

  const handleDeleteTask = (taskId: string, e: React.MouseEvent, title?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenTaskMenuId(null);
    const targetTask = tasks.find((t) => t.id === taskId);
    setTaskToDelete({
      id: taskId,
      title: title || (targetTask ? formatTaskTitle(targetTask) : 'Chat session'),
    });
  };

  const confirmDeleteTask = async () => {
    if (!taskToDelete) return;

    setIsDeletingTask(true);
    try {
      const results = await Promise.allSettled([
        (blink.db as any).tasks.delete(taskToDelete.id),
        deleteConversation(taskToDelete.id),
      ]);
      if (!results.some((r) => r.status === 'fulfilled')) {
        toast.error('Failed to delete chat');
        return;
      }
      const updatedPins = removePinnedConversation(taskToDelete.id);
      setPinnedConversationIds(updatedPins);
      setTasks((prev) => prev.filter((t) => t.id !== taskToDelete.id));
      toast.success('Chat deleted');
      if (activeTaskId === taskToDelete.id) {
        navigate('/');
      }
      setTaskToDelete(null);
    } catch (error) {
      toast.error('Failed to delete chat');
      console.error('Delete error:', error);
    } finally {
      setIsDeletingTask(false);
    }
  };

  const handleCopyTaskId = (taskId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard.writeText(taskId);
    toast.success(`Chat ID copied: ${taskId.slice(0, 10)}...`);
  };

  const handleAssignTaskToProject = async (taskId: string, projectId: string) => {
    try {
      await Promise.allSettled([(blink.db as any).tasks.update(taskId, { projectId })]);
      addTaskToProject(projectId, taskId);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, projectId } : t)));
      toast.success('Chat moved to project');
    } catch {
      toast.error('Failed to assign chat to project');
    }
  };

  const handleTogglePinConversation = (task: TaskHistory) => {
    const isPinned = pinnedConversationIds.includes(task.id);
    const updated = setConversationPinned(task.id, !isPinned);
    setPinnedConversationIds(updated);
    triggerLightHaptic(8);
    toast.success(isPinned ? 'Unpinned chat' : 'Pinned chat');
  };

  const handleShareSession = async (task: TaskHistory) => {
    const url = `${window.location.origin}/task/${encodeURIComponent(task.id)}`;
    const title = formatTaskTitle(task);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text: `Chat session: ${title}`, url });
        return;
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(`${title}\n${url}`);
      toast.success('Chat link copied');
    } catch {
      toast.error('Could not share this chat');
    }
  };

  const handleOpenPrivacySettings = () => {
    window.dispatchEvent(new CustomEvent('manus_open_settings', { detail: { tab: 'data' } }));
  };

  const handleExportSession = async (task: TaskHistory, format: ChatExportFormat) => {
    const parseStoredValue = (value: any, fallback: any) => {
      if (value === undefined || value === null || value === '') return fallback;
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    };

    try {
      let storedMessages = await getMessages(task.id);
      if (!storedMessages || storedMessages.length === 0) {
        try {
          const remoteMessages = await getMessagesFromFirestore(task.id);
          if (remoteMessages && remoteMessages.length > 0) {
            storedMessages = remoteMessages;
          }
        } catch {
          // Local fallback via prompt/result inside exportChatSession handles offline cases
        }
      }
      const messages = storedMessages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        status: message.status,
      }));
      const exported = exportChatSession(
        {
          taskId: task.id,
          title: formatTaskTitle(task),
          prompt: task.prompt,
          status: task.status,
          format: task.outputFormat,
          steps: parseStoredValue(task.steps, []),
          result: parseStoredValue(task.result, undefined),
          messages,
        },
        format
      );
      const formatLabel =
        format === 'pdf'
          ? 'PDF'
          : format === 'markdown'
            ? 'Markdown'
            : format === 'json'
              ? 'JSON'
              : 'DOCX';
      toast.success(`Exported chat as ${formatLabel} (${exported.filename})`);
    } catch (error) {
      console.error('Session export failed:', error);
      toast.error('Failed to export chat');
    }
  };

  const startProjectCreationForTask = (taskId: string) => {
    setTaskToAddToProject(taskId);
    setProjectToEdit(null);
    setIsProjectModalOpen(true);
  };

  const filteredTasks = useMemo(() => {
    let list = tasks;
    if (activeProjectId) {
      const proj = projects.find((p) => p.id === activeProjectId);
      list = list.filter(
        (task) =>
          task.projectId === activeProjectId ||
          (proj?.taskIds && proj.taskIds.includes(task.id))
      );
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((task) => {
        const title = formatTaskTitle(task).toLowerCase();
        const prompt = (task.prompt || '').toLowerCase();
        const id = (task.id || '').toLowerCase();
        return title.includes(q) || prompt.includes(q) || id.includes(q);
      });
    }
    return list;
  }, [tasks, searchQuery, activeProjectId, projects]);

  const pinnedSet = useMemo(() => new Set(pinnedConversationIds), [pinnedConversationIds]);

  const pinnedTasks = useMemo(() => {
    const byId = new Map(filteredTasks.map((t) => [t.id, t]));
    const ordered: TaskHistory[] = [];
    for (const id of pinnedConversationIds) {
      const found = byId.get(id);
      if (found) ordered.push(found);
    }
    return ordered;
  }, [filteredTasks, pinnedConversationIds]);

  const recentTasks = useMemo(() => {
    return filteredTasks.filter((task) => !pinnedSet.has(task.id));
  }, [filteredTasks, pinnedSet]);

  const visibleRecentTasks = useMemo(() => {
    return recentTasks.slice(0, visibleChatsCount);
  }, [recentTasks, visibleChatsCount]);

  const hasMoreChats = visibleRecentTasks.length < recentTasks.length;

  const handleOpenSettingsNavigation = () => {
    setActiveTab('settings');
    if (onOpenSettings) {
      onOpenSettings();
    } else {
      setIsSettingsOpen(true);
    }
  };

  const handleOpenCustomizeNavigation = () => {
    setActiveTab('customize');
    preloadSettingsModal();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('manus_open_settings', { detail: { tab: 'personalization' } })
      );
    } else if (onOpenSettings) {
      onOpenSettings();
    } else {
      setIsSettingsOpen(true);
    }
  };

  const handleOpenImagesNavigation = () => {
    setActiveTab('images');
    preloadImageStudioPage();
    triggerLightHaptic(8);
    navigate('/images');
  };

  const handleOpenLibraryNavigation = () => {
    setActiveTab('library');
    preloadHistoryPanel();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('manus_open_history', { detail: { tab: 'all' } }));
    } else if (onOpenHistory) {
      onOpenHistory();
    }
  };

  const handleOpenConnectorsNavigation = () => {
    setActiveTab('connectors');
    preloadConnectorsPanel();
    triggerLightHaptic(8);
    if (onOpenConnectors) {
      onOpenConnectors();
    } else if (onOpenPlugins) {
      onOpenPlugins();
    } else {
      setIsConnectorsOpen(true);
    }
  };

  const handleOpenScheduledNavigation = () => {
    setActiveTab('scheduled');
    preloadScheduledTasksPage();
    triggerLightHaptic(8);
    navigate('/scheduled');
  };

  // Reveal the Explore section when the Galaxy collection is on screen so the
  // new entry is visible. The user can still collapse it again.
  useEffect(() => {
    if (location.pathname.startsWith('/galaxy')) {
      setShowExploreMenu(true);
    }
  }, [location.pathname]);

  const handleOpenGalaxyNavigation = () => {
    setActiveTab('galaxy');
    preloadGalaxyCollectionPage();
    triggerLightHaptic(8);
    navigate('/galaxy');
  };

  const handleOpenPluginsNavigation = () => {
    setActiveTab('plugins');
    preloadConnectorsPanel();
    triggerLightHaptic(8);
    if (onOpenPlugins) {
      onOpenPlugins();
    } else if (onOpenConnectors) {
      onOpenConnectors();
    } else {
      setIsConnectorsOpen(true);
    }
  };

  const handleOpenTagAnalyticsNavigation = () => {
    setActiveTab('analytics');
    if (onOpenTagAnalytics) {
      onOpenTagAnalytics();
    } else {
      setIsTagAnalyticsOpen(true);
    }
  };

  const handleStartNewChat = () => {
    setActiveTab('new');
    triggerLightHaptic(8);
    if (onNewTask) {
      onNewTask();
    } else {
      navigate('/');
    }
  };

  const preloadNavItem = (itemId: string) => {
    if (itemId === 'images') preloadImageStudioPage();
    else if (itemId === 'library') preloadHistoryPanel();
    else if (itemId === 'customize') preloadSettingsModal();
    else if (itemId === 'projects') preloadProjectModals();
    else if (itemId === 'explore') {
      preloadScheduledTasksPage();
      preloadConnectorsPanel();
    }
  };

  const mainNavItems = [
    {
      id: 'images',
      label: 'Images',
      icon: ImageIcon,
      action: handleOpenImagesNavigation,
      closesOnMobile: true,
    },
    {
      id: 'library',
      label: 'Library',
      icon: Library,
      action: handleOpenLibraryNavigation,
      closesOnMobile: true,
    },
    {
      id: 'customize',
      label: 'Customize',
      icon: SlidersHorizontal,
      action: handleOpenCustomizeNavigation,
      closesOnMobile: true,
    },
    {
      id: 'projects',
      label: 'Projects',
      icon: Folder,
      action: () => setShowAllProjects((current) => !current),
      closesOnMobile: false,
    },
    {
      id: 'explore',
      label: 'Explore',
      icon: ExploreGridIcon,
      action: () => setShowExploreMenu((current) => !current),
      closesOnMobile: false,
    },
  ];

  const isNavItemActive = (itemId: string) => {
    if (itemId === 'explore') {
      return (
        showExploreMenu ||
        location.pathname.startsWith('/scheduled') ||
        location.pathname.startsWith('/galaxy') ||
        activePanel === 'connectors' || activePanel === 'plugins' ||
        isConnectorsOpen
      );
    }
    if (itemId === 'library') {
      return activePanel === 'history' && activeTab === 'library';
    }
    if (itemId === 'images') {
      return location.pathname.startsWith('/images');
    }
    if (itemId === 'customize') {
      return isSettingsRouteActive && activeTab === 'customize';
    }
    if (itemId === 'projects') {
      return showAllProjects || Boolean(activeProjectId);
    }
    return false;
  };

  const activeProject = useMemo(() => {
    return projects.find((p) => p.id === activeProjectId);
  }, [projects, activeProjectId]);

  const closeSidebar = useCallback(() => {
    if (onCloseSidebar) {
      onCloseSidebar();
    } else if (isOpen) {
      onToggle();
    }
  }, [onCloseSidebar, isOpen, onToggle]);

  const dismissSidebarOnMobile = () => {
    if (typeof window !== 'undefined') {
      if (onCloseSidebar) {
        onCloseSidebar();
      } else if (isOpen) {
        onToggle();
      }
    }
  };

  const handleMobileSelect = (action?: () => void) => {
    // Update navigation/panel state BEFORE dismissing the mobile sidebar drawer
    if (action) action();
    dismissSidebarOnMobile();
  };

  // Prevent background page scrolling while the sidebar drawer is open
  useEffect(() => {
    if (typeof document === 'undefined' || !isOpen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevBodyOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'contain';
    document.documentElement.dataset.sidebarOpen = 'true';

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.overscrollBehavior = prevBodyOverscroll;
      delete document.documentElement.dataset.sidebarOpen;
    };
  }, [isOpen]);

  // Android hardware/gesture Back button & Escape key close the open sidebar first
  const sidebarHistoryPushedRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !isOpen) return;

    try {
      const currentState =
        window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {};
      if (!currentState.dekuSidebarOpen) {
        window.history.pushState({ ...currentState, dekuSidebarOpen: true }, '');
        sidebarHistoryPushedRef.current = true;
      }
    } catch {}

    const handlePopState = () => {
      sidebarHistoryPushedRef.current = false;
      closeSidebar();
    };

    const handleHardwareBackButton = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      sidebarHistoryPushedRef.current = false;
      closeSidebar();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]')) {
          return;
        }
        e.stopPropagation();
        closeSidebar();
      }
    };

    window.addEventListener('popstate', handlePopState);
    document.addEventListener('backbutton', handleHardwareBackButton);
    window.addEventListener('keydown', handleKeyDown);

    // Also hook Capacitor Android hardware back button when running in native shell
    let capacitorBackRemove: (() => void) | null = null;
    let isCancelled = false;
    const cap = (window as any)?.Capacitor;
    if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
      import('@capacitor/app')
        .then(({ App: CapApp }) => CapApp.addListener('backButton', () => {
          sidebarHistoryPushedRef.current = false;
          closeSidebar();
        }))
        .then((handle) => {
          if (isCancelled) {
            void handle.remove();
          } else {
            capacitorBackRemove = () => {
              void handle.remove();
            };
          }
        })
        .catch(() => {});
    }

    return () => {
      isCancelled = true;
      capacitorBackRemove?.();
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('backbutton', handleHardwareBackButton);
      window.removeEventListener('keydown', handleKeyDown);
      if (sidebarHistoryPushedRef.current) {
        sidebarHistoryPushedRef.current = false;
        try {
          if (window.history.state?.dekuSidebarOpen) {
            const cleanedState = { ...window.history.state };
            delete cleanedState.dekuSidebarOpen;
            window.history.replaceState(cleanedState, '');
          }
        } catch {}
      }
    };
  }, [isOpen, closeSidebar]);

  const sidebarSwipeStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    axis: 'none' | 'horizontal' | 'vertical';
    anchorX: number;
    lastX: number;
    lastTime: number;
    velocityX: number;
    drawerWidth: number;
    latestOffsetX: number;
    isDragging: boolean;
  } | null>(null);

  // Guard against duplicate navigations from rapid double-taps on chat history entries
  const taskNavTapGuardRef = useRef(createActionTapGuard(300));

  // Tap-vs-scroll disambiguation for the whole mobile drawer: a scroll gesture that
  // ends over a nav button or chat history entry must never emit the browser's
  // synthetic click and open a conversation by accident.
  const mobileAsideRef = useRef<HTMLElement | null>(null);
  const collapseButtonRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(isOpen);

  useEffect(() => {
    const el = mobileAsideRef.current;
    if (!el || !isOpen) return;
    return attachTapScrollDisambiguation(el, {
      allowSelectors: ['input', 'textarea', 'select', '[contenteditable="true"]'],
    });
  }, [isOpen]);

  // Accessible inert state + keyboard focus management when sidebar opens/closes
  useEffect(() => {
    const el = mobileAsideRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (el) {
      el.inert = !isOpen;
    }

    if (isOpen && !wasOpenRef.current) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && (!el || !el.contains(active))) {
        previouslyFocusedRef.current = active;
      }
      // Move focus into the drawer when opened via keyboard so focus stays accessible
      if (active instanceof HTMLElement && active.matches(':focus-visible')) {
        window.requestAnimationFrame(() => {
          collapseButtonRef.current?.focus({ preventScroll: true });
        });
      }
    } else if (!isOpen && wasOpenRef.current) {
      const prev = previouslyFocusedRef.current;
      previouslyFocusedRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      }
    }

    wasOpenRef.current = isOpen;
  }, [isOpen]);

  const handleSidebarTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    if (!isOpen || e.touches.length !== 1) {
      sidebarSwipeStartRef.current = null;
      return;
    }
    if (isWithinHorizontalScrollable(e.target)) {
      sidebarSwipeStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    const now = Date.now();
    const drawerWidth = mobileAsideRef.current?.offsetWidth || window.innerWidth * 0.8;
    sidebarSwipeStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: now,
      axis: 'none',
      anchorX: touch.clientX,
      lastX: touch.clientX,
      lastTime: now,
      velocityX: 0,
      drawerWidth,
      latestOffsetX: 0,
      isDragging: false,
    };
    setDragOffsetX(0);
    setIsDraggingDrawer(false);
  };

  const handleSidebarTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    const state = sidebarSwipeStartRef.current;
    if (!state || e.touches.length !== 1) return;

    const touch = e.touches[0];
    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;

    // Lock gesture axis once intentional movement is detected so vertical scrolling never fights swipe-close
    if (state.axis === 'none') {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        state.axis = 'vertical';
        return;
      }
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        state.axis = 'horizontal';
        state.anchorX = touch.clientX;
        state.isDragging = true;
        clearLongPressTimer();
        setIsDraggingDrawer(true);
      } else {
        return;
      }
    }

    if (state.axis !== 'horizontal') return;

    const now = Date.now();
    const dt = Math.max(1, now - state.lastTime);
    const instantVelocity = (touch.clientX - state.lastX) / dt;
    state.velocityX = state.velocityX * 0.4 + instantVelocity * 0.6;
    state.lastX = touch.clientX;
    state.lastTime = now;

    // Smoothly track horizontal drag from 0px without initial jump, clamped to [-drawerWidth, 0]
    const rawOffset = touch.clientX - state.anchorX;
    const clampedOffset = Math.max(-state.drawerWidth, Math.min(0, rawOffset));
    state.latestOffsetX = clampedOffset;
    setDragOffsetX(clampedOffset);
  };

  const handleSidebarTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    const state = sidebarSwipeStartRef.current;
    sidebarSwipeStartRef.current = null;
    setIsDraggingDrawer(false);
    setDragOffsetX(0);

    if (!state || e.changedTouches.length === 0) return;
    const touch = e.changedTouches[0];
    const absOffset = Math.abs(Math.min(0, state.latestOffsetX));
    const dragRatio = state.drawerWidth > 0 ? absOffset / state.drawerWidth : 0;
    const isPastCloseThreshold = state.isDragging && (dragRatio >= 0.26 || absOffset >= 72);
    const isQuickLeftFlick = state.isDragging && state.velocityX <= -0.38 && absOffset >= 24;

    const shouldCloseBySwipe =
      evaluateSidebarSwipeClose({
        isDragging: state.isDragging,
        dragOffsetX: state.latestOffsetX,
        drawerWidth: state.drawerWidth,
        velocityX: state.velocityX,
        startX: state.x,
        startY: state.y,
        endX: touch.clientX,
        endY: touch.clientY,
        durationMs: Date.now() - state.time,
      }) ||
      isPastCloseThreshold ||
      isQuickLeftFlick ||
      evaluateEdgeSwipeGesture({
        mode: 'close',
        startX: state.x,
        startY: state.y,
        endX: touch.clientX,
        endY: touch.clientY,
        durationMs: Date.now() - state.time,
      });

    if (shouldCloseBySwipe) {
      triggerLightHaptic(8);
      dismissSidebarOnMobile();
    }
  };

  const handleSidebarTouchCancel = () => {
    sidebarSwipeStartRef.current = null;
    setIsDraggingDrawer(false);
    setDragOffsetX(0);
  };

  const handleHistoryScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (!hasMoreChats) return;
    const el = e.currentTarget;
    const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (remaining < 160) {
      setVisibleChatsCount((prev) => Math.min(prev + CHAT_PAGE_SIZE, recentTasks.length));
    }
  };

  const handleChatItemTouchStart = (taskId: string, e: React.TouchEvent<HTMLButtonElement>) => {
    preloadChatView();
    clearLongPressTimer();
    longPressTriggeredRef.current = false;
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    longPressStartRef.current = { x: touch.clientX, y: touch.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      triggerLightHaptic(14);
      setOpenTaskMenuId(taskId);
    }, LONG_PRESS_DURATION_MS);
  };

  const handleChatItemTouchMove = (e: React.TouchEvent<HTMLButtonElement>) => {
    if (!longPressStartRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - longPressStartRef.current.x);
    const dy = Math.abs(touch.clientY - longPressStartRef.current.y);
    if (dx > LONG_PRESS_MOVE_THRESHOLD_PX || dy > LONG_PRESS_MOVE_THRESHOLD_PX) {
      clearLongPressTimer();
    }
  };

  const handleChatItemTouchEnd = () => {
    clearLongPressTimer();
  };

  const renderConversationRow = (task: TaskHistory, isPinnedRow: boolean) => {
    const title = formatTaskTitle(task);
    const isActive = activeTaskId === task.id;
    const isMenuOpen = openTaskMenuId === task.id;

    return (
      <div
        key={task.id}
        data-testid={isPinnedRow ? `sidebar-pinned-item-${task.id}` : `sidebar-chat-item-${task.id}`}
        className="relative group"
      >
        <button
          type="button"
          onPointerEnter={preloadChatView}
          onFocus={preloadChatView}
          onTouchStart={(e) => handleChatItemTouchStart(task.id, e)}
          onTouchMove={handleChatItemTouchMove}
          onTouchEnd={handleChatItemTouchEnd}
          onTouchCancel={handleChatItemTouchEnd}
          onContextMenu={(e) => {
            e.preventDefault();
            triggerLightHaptic(10);
            setOpenTaskMenuId(task.id);
          }}
          onClick={() => {
            if (longPressTriggeredRef.current) {
              longPressTriggeredRef.current = false;
              return;
            }
            if (!taskNavTapGuardRef.current.canFire()) return;
            handleMobileSelect(() => navigate(`/task/${task.id}`));
          }}
          className={cn(
            'manus-sidebar-item-slide manus-touch-target w-full min-h-[46px] flex items-center gap-3 pl-3 pr-11 py-2.5 rounded-xl text-left cursor-pointer transition-[background-color,color,transform] duration-150 active:scale-[0.99] select-none',
            isActive
              ? 'bg-black/[0.08] text-[#141414] dark:bg-white/[0.11] dark:text-white font-semibold'
              : 'text-[#2B2B2B] hover:bg-black/[0.05] dark:text-[#ECECEC] dark:hover:bg-white/[0.06] font-normal'
          )}
          title={title}
        >
          {isPinnedRow ? (
            <MessageSquare
              size={18}
              strokeWidth={1.9}
              className={cn(
                'manus-icon-spring shrink-0 transition-colors',
                isActive
                  ? 'text-[#141414] dark:text-white'
                  : 'text-[#737373] group-hover:text-[#141414] dark:text-[#A3A3A3] dark:group-hover:text-white'
              )}
            />
          ) : null}
          <span className="truncate text-[15px] leading-snug flex-1 min-w-0">{title}</span>
        </button>

        {/* Three-dot & Long-Press Action Menu */}
        <DropdownMenu
          open={isMenuOpen}
          onOpenChange={(open) => setOpenTaskMenuId(open ? task.id : null)}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-[34px] sm:min-h-[34px] absolute right-0.5 top-1/2 -translate-y-1/2 rounded-lg transition-all cursor-pointer inline-flex items-center justify-center',
                isMenuOpen
                  ? 'opacity-100 text-[#141414] bg-black/[0.08] dark:text-white dark:bg-white/[0.10]'
                  : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100 text-[#737373] hover:text-[#141414] hover:bg-black/[0.06] dark:text-[#9B9B9B] dark:hover:text-white dark:hover:bg-white/[0.08]'
              )}
              title="Chat options"
              aria-label="Chat options"
            >
              <MoreHorizontal size={16} strokeWidth={2.2} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side="bottom"
            sideOffset={6}
            collisionPadding={{ top: 16, bottom: 24, left: 12, right: 12 }}
            avoidCollisions={true}
            data-testid={`sidebar-chat-context-menu-${task.id}`}
            className="z-[120] w-52 p-1.5 bg-white dark:bg-[#2A2A2A] border border-black/[0.08] dark:border-white/[0.12] text-[#141414] dark:text-[#F5F5F5] rounded-xl shadow-2xl max-h-[min(var(--radix-dropdown-menu-content-available-height,70dvh),calc(100dvh-2rem))] overflow-y-auto overscroll-contain"
          >
            <DropdownMenuItem
              onClick={() => handleTogglePinConversation(task)}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              {isPinnedRow ? (
                <>
                  <PinOff size={14} strokeWidth={2} />
                  <span>Unpin</span>
                </>
              ) : (
                <>
                  <Pin size={14} strokeWidth={2} />
                  <span>Pin chat</span>
                </>
              )}
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={(e) => handleStartRename(task.id, e as any, title)}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <Edit3 size={14} strokeWidth={2} />
              <span>Rename</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => void handleShareSession(task)}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <Share2 size={14} strokeWidth={2} />
              <span>Share</span>
            </DropdownMenuItem>

            {projects.length > 0 ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2">
                  <FolderPlus size={14} strokeWidth={2} />
                  <span>Add to project</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent
                  collisionPadding={16}
                  avoidCollisions={true}
                  className="z-[130] w-48 p-1.5 bg-white dark:bg-[#2A2A2A] border border-black/[0.08] dark:border-white/[0.12] text-[#141414] dark:text-[#F5F5F5] rounded-xl shadow-xl max-h-[min(var(--radix-dropdown-menu-content-available-height,60dvh),calc(100dvh-2rem))] overflow-y-auto"
                >
                  {projects.map((project) => (
                    <DropdownMenuItem
                      key={project.id}
                      onClick={() => void handleAssignTaskToProject(task.id, project.id)}
                      className="flex items-center justify-between cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
                    >
                      <span className="truncate">{project.name}</span>
                      {task.projectId === project.id && (
                        <Check size={14} strokeWidth={2.5} className="text-[#3366F5]" />
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />
                  <DropdownMenuItem
                    onClick={() => startProjectCreationForTask(task.id)}
                    className="flex items-center gap-2 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
                  >
                    <Plus size={14} />
                    <span>New project</span>
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              <DropdownMenuItem
                onClick={() => startProjectCreationForTask(task.id)}
                className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
              >
                <FolderPlus size={14} strokeWidth={2} />
                <span>Add to project</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuItem
              onClick={handleOpenPrivacySettings}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <Shield size={14} strokeWidth={2} />
              <span>Privacy</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />

            <DropdownMenuItem
              onClick={() => void handleExportSession(task, 'pdf')}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <FileText size={14} strokeWidth={2} />
              <span>Export as PDF</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void handleExportSession(task, 'markdown')}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <FileCode size={14} strokeWidth={2} />
              <span>Export as Markdown</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void handleExportSession(task, 'docx')}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <FileType size={14} strokeWidth={2} />
              <span>Export as DOCX</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void handleExportSession(task, 'json')}
              data-testid={`sidebar-export-json-${task.id}`}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <Braces size={14} strokeWidth={2} />
              <span>Export as JSON</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />

            <DropdownMenuItem
              onClick={() => handleMobileSelect(() => navigate(`/task/${task.id}`))}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <ExternalLink size={14} strokeWidth={2} />
              <span>Open chat</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={(e) => handleCopyTaskId(task.id, e as any)}
              className="flex items-center gap-2.5 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
            >
              <Copy size={14} strokeWidth={2} />
              <span>Copy Chat ID</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />
            <DropdownMenuItem
              onClick={(e) => handleDeleteTask(task.id, e as any, title)}
              className="flex items-center gap-2.5 text-red-600 dark:text-red-400 focus:text-red-600 dark:focus:text-red-300 focus:bg-red-500/10 cursor-pointer text-xs rounded-lg py-2"
            >
              <Trash2 size={14} strokeWidth={2} />
              <span>Delete</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const userInitials = getUserInitials(fbUser?.displayName, fbUser?.email);

  return (
    <>
      {/* Desktop Compact Labeled Nav Rail — same item style & sizing as the Explore row */}
      <aside
        data-testid="sidebar-collapsed-rail"
        data-theme={resolvedTheme}
        aria-hidden={isOpen}
        inert={isOpen ? true : undefined}
        className={cn(
          'w-60 h-[100dvh] h-[var(--app-viewport-height,100dvh)] border-r border-black/[0.08] dark:border-white/[0.08] bg-[#F7F7F8] dark:bg-[#202020] text-[#141414] dark:text-white hidden lg:flex flex-col py-5 shrink-0 transition-colors',
          isOpen && 'pointer-events-none'
        )}
      >
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggle}
                  tabIndex={isOpen ? -1 : 0}
                  className={cn(
                    'manus-touch-target self-center min-w-[44px] min-h-[44px] p-2.5 rounded-xl text-[#555555] hover:text-[#141414] hover:bg-black/[0.06] dark:text-[#D4D4D4] dark:hover:text-white dark:hover:bg-white/[0.08] transition-all duration-200 mb-5 cursor-pointer active:scale-95 flex items-center justify-center',
                    isOpen && 'invisible pointer-events-none'
                  )}
                  title="Open sidebar"
                  aria-label="Open sidebar"
                >
                  <PanelLeft size={22} strokeWidth={2} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Open sidebar</TooltipContent>
            </Tooltip>
          </TooltipProvider>

          {/* Primary Navigation Items — Explore-style labeled rows (same size as Explore) */}
          <nav className="space-y-1.5 w-full px-2 flex flex-col">
            {mainNavItems.map((item) => {
              const itemActive = isNavItemActive(item.id);
              return (
                <TooltipProvider key={item.id}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onPointerEnter={() => preloadNavItem(item.id)}
                        onFocus={() => preloadNavItem(item.id)}
                        onTouchStart={() => preloadNavItem(item.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (item.id === 'projects') {
                            onToggle();
                            setShowAllProjects(true);
                            return;
                          }
                          if (item.id === 'explore') {
                            onToggle();
                            setShowExploreMenu(true);
                            return;
                          }
                          item.action();
                        }}
                        aria-label={item.label}
                        aria-current={itemActive ? 'page' : undefined}
                        className={cn(
                          'manus-sidebar-item-slide manus-touch-target group w-full min-h-[54px] flex items-center gap-4 px-3 py-3 rounded-2xl transition-[background-color,transform,color,box-shadow] duration-200 cursor-pointer active:scale-[0.985]',
                          itemActive
                            ? 'bg-black/[0.08] text-[#141414] ring-1 ring-black/[0.06] dark:bg-white/[0.10] dark:text-white dark:ring-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]'
                            : 'text-[#141414] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.07]'
                        )}
                      >
                        <item.icon
                          size={28}
                          strokeWidth={1.75}
                          className="manus-icon-spring shrink-0"
                        />
                        <span className="text-[19px] font-semibold tracking-[-0.01em] leading-tight flex-1 text-left">
                          {item.label}
                        </span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              );
            })}
          </nav>

          {/* Quick Recent Chats in Collapsed View */}
          <div className="w-full flex-1 flex flex-col px-2 pt-4 mt-4 border-t border-black/[0.08] dark:border-white/[0.08] space-y-1.5 overflow-y-auto custom-scrollbar">
            {tasks.slice(0, 6).map((task) => {
              const title = formatTaskTitle(task);
              const isActive = activeTaskId === task.id;
              return (
                <TooltipProvider key={task.id} delayDuration={150}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        data-testid={`sidebar-collapsed-chat-${task.id}`}
                        onPointerEnter={preloadChatView}
                        onFocus={preloadChatView}
                        onTouchStart={preloadChatView}
                        onClick={() => {
                          if (!taskNavTapGuardRef.current.canFire()) return;
                          navigate(`/task/${task.id}`);
                        }}
                        title={title}
                        aria-label={title}
                        className={cn(
                          'w-full min-h-[40px] px-3 py-2 rounded-xl transition-all duration-150 relative cursor-pointer flex items-center gap-2.5 text-left',
                          isActive
                            ? 'bg-black/[0.10] text-[#141414] dark:bg-white/[0.14] dark:text-white'
                            : 'text-[#666666] hover:bg-black/[0.06] hover:text-[#141414] dark:text-[#9B9B9B] dark:hover:bg-white/[0.08] dark:hover:text-white'
                        )}
                      >
                        <MessageSquare size={16} strokeWidth={1.9} className="shrink-0" /><span className="text-sm font-medium truncate flex-1">{title}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-xs z-[90]">
                      <p className="font-medium text-xs truncate">{title}</p>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              );
            })}
          </div>

          {/* Bottom Controls in Collapsed View */}
          <div className="self-center mt-auto pt-3 flex flex-col items-center gap-3">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={handleStartNewChat}
                    aria-label="New Chat"
                    className="manus-touch-target w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#3366F5] hover:bg-[#2958E0] text-white flex items-center justify-center shadow-md transition-all duration-200 cursor-pointer active:scale-95"
                  >
                    <MessageSquarePlus size={20} strokeWidth={2} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">New Chat</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-testid="sidebar-collapsed-settings-button"
                    onPointerEnter={preloadSettingsModal}
                    onFocus={preloadSettingsModal}
                    onTouchStart={preloadSettingsModal}
                    onClick={handleOpenSettingsNavigation}
                    aria-label="Account & Settings"
                    aria-current={isSettingsRouteActive ? 'page' : undefined}
                    className={cn(
                      'manus-touch-target w-11 h-11 min-w-[44px] min-h-[44px] rounded-full border-2 overflow-hidden flex items-center justify-center transition-all duration-200 cursor-pointer active:scale-95 bg-[#EAEAEA] dark:bg-[#2C2C2C]',
                      isSettingsRouteActive
                        ? 'border-black/50 text-[#141414] dark:border-white/60 dark:text-white'
                        : 'border-[#D4D4D4] hover:border-black/30 text-[#141414] dark:border-[#3C3C3C] dark:hover:border-white/30 dark:text-white'
                    )}
                  >
                    {fbUser?.photoURL ? (
                      <img
                        src={fbUser.photoURL}
                        alt=""
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-xs font-semibold tracking-tight">{userInitials}</span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">Settings & Account</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </aside>

      {/* Screen-reader live region announcing sidebar drawer state */}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {isOpen ? 'Navigation sidebar opened' : ''}
      </span>

      {/* Outside Backdrop Dimming (Coupled to Live Horizontal Swipe Drag & Outside-Tap Dismissal) */}
      <motion.div
        data-testid="sidebar-mobile-backdrop"
        data-theme={resolvedTheme}
        aria-hidden={!isOpen}
        initial={false}
        animate={{
          opacity:
            isDraggingDrawer && dragOffsetX < 0
              ? Math.max(
                  0,
                  1 -
                    Math.abs(dragOffsetX) /
                      (sidebarSwipeStartRef.current?.drawerWidth ||
                        (typeof window !== 'undefined' ? window.innerWidth * 0.8 : 300))
                )
              : isOpen
                ? 1
                : 0,
        }}
        transition={
          isDraggingDrawer
            ? { duration: 0 }
            : shouldReduceSidebarMotion
              ? { duration: 0.12, ease: 'easeOut' }
              : isOpen
                ? WORKSPACE_BACKDROP_TRANSITION
                : { duration: 0.09, ease: [0.4, 0, 1, 1] }
        }
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          closeSidebar();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          e.stopPropagation();
          handleSidebarTouchStart(e);
        }}
        onTouchMove={(e) => {
          e.stopPropagation();
          handleSidebarTouchMove(e);
        }}
        onTouchEnd={(e) => {
          e.stopPropagation();
          handleSidebarTouchEnd(e);
        }}
        onTouchCancel={handleSidebarTouchCancel}
        className={cn(
          'fixed inset-0 bg-black/45 dark:bg-black/60 z-40 backdrop-blur-[2px] will-change-[opacity] touch-none overscroll-contain select-none',
          isOpen ? 'pointer-events-auto' : 'pointer-events-none'
        )}
      />

      {/* Expanded Premium ChatGPT-Style Sidebar Drawer (80% Mobile / ~20% Desktop) */}
      <motion.aside
        ref={mobileAsideRef}
        role="dialog"
        aria-modal={isOpen ? true : undefined}
        aria-label="Navigation sidebar"
        data-testid="chatgpt-style-sidebar"
        data-theme={resolvedTheme}
        data-spring-transition="true"
        data-framer-spring="true"
        data-swipe-close-enabled="true"
        data-reduced-motion={shouldReduceSidebarMotion ? 'true' : 'false'}
        data-mobile-expanded={isOpen && !isDraggingDrawer ? 'true' : 'false'}
        aria-hidden={!isOpen}
        initial={false}
        variants={
          shouldReduceSidebarMotion
            ? SIDEBAR_REDUCED_MOTION_VARIANTS
            : WORKSPACE_LEFT_SHEET_SPRING_VARIANTS
        }
        animate={
          isDraggingDrawer
            ? shouldReduceSidebarMotion
              ? {
                  x: 0,
                  opacity: Math.max(
                    0.35,
                    1 -
                      (Math.abs(dragOffsetX) /
                        (sidebarSwipeStartRef.current?.drawerWidth ||
                          (typeof window !== 'undefined' ? window.innerWidth * 0.8 : 300))) *
                        0.65
                  ),
                  transition: { duration: 0 },
                }
              : { x: dragOffsetX, opacity: 1, transition: { duration: 0 } }
            : isOpen
              ? 'visible'
              : 'hidden'
        }
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onTouchStart={handleSidebarTouchStart}
        onTouchMove={handleSidebarTouchMove}
        onTouchEnd={handleSidebarTouchEnd}
        onTouchCancel={handleSidebarTouchCancel}
        className={cn(
          'w-[80vw] max-w-[80vw] lg:w-[20vw] lg:min-w-[248px] lg:max-w-[320px] h-[100dvh] h-[var(--app-viewport-height,100dvh)] bg-[#F7F7F8] dark:bg-[#202020] text-[#141414] dark:text-[#F5F5F5] border-r rounded-r-[22px] flex flex-col fixed inset-y-0 left-0 z-50 shrink-0 overflow-x-hidden gpu-accelerated will-change-transform overscroll-contain touch-pan-y motion-reduce:transition-none',
          isDraggingDrawer
            ? 'transition-none border-black/[0.12] dark:border-white/[0.14] shadow-[10px_0_28px_rgba(0,0,0,0.42)]'
            : 'transition-[box-shadow,border-color,background-color,color] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
          isOpen
            ? cn(
                'pointer-events-auto',
                !isDraggingDrawer &&
                  'workspace-drawer-spring-left border-black/[0.10] dark:border-white/[0.16] lg:border-black/[0.08] dark:lg:border-white/[0.08] shadow-[12px_0_36px_rgba(0,0,0,0.58),2px_0_12px_rgba(0,0,0,0.32)]'
              )
            : 'pointer-events-none border-black/[0.08] dark:border-white/[0.08] shadow-none'
        )}
      >
        {/* Mobile Fully-Expanded Visual Edge Separator & Subtle Swipe Cue */}
        <div
          data-testid="sidebar-mobile-expanded-indicator"
          aria-hidden="true"
          className={cn(
            'pointer-events-none lg:hidden absolute inset-y-4 right-0 w-3 flex items-center justify-end transition-opacity duration-[260ms] ease-out motion-reduce:transition-none z-20',
            isOpen && !isDraggingDrawer ? 'opacity-100' : 'opacity-0'
          )}
        >
          <span className="absolute inset-y-0 right-0 w-px bg-gradient-to-b from-transparent via-black/15 dark:via-white/25 to-transparent" />
          <span className="mr-1.5 w-[3px] h-10 rounded-full bg-black/20 dark:bg-white/22 shadow-[0_0_8px_rgba(255,255,255,0.12)]" />
        </div>

        {/* 1. Top Navigation Header (Fixed at Top) */}
        <div
          className="shrink-0 px-4 pt-4 pb-3 flex items-center justify-between gap-2"
          style={{ paddingTop: 'max(16px, env(safe-area-inset-top))' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#141414] dark:text-white truncate select-none">
              Deku AI
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              ref={collapseButtonRef}
              type="button"
              data-testid="sidebar-collapse-button"
              onClick={(e) => {
                e.stopPropagation();
                closeSidebar();
              }}
              className="group inline-flex manus-touch-target min-w-[40px] min-h-[40px] lg:min-w-[38px] lg:min-h-[38px] w-9 h-9 rounded-full text-[#555555] hover:text-[#141414] hover:bg-black/[0.06] dark:text-[#B8B8B8] dark:hover:text-white dark:hover:bg-white/[0.08] transition-all duration-200 cursor-pointer active:scale-95 items-center justify-center"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <PanelLeft size={20} strokeWidth={2} className="deku-icon-interactive" />
            </button>

            <button
              type="button"
              data-testid="sidebar-search-button"
              onClick={() => {
                triggerLightHaptic(6);
                setIsSearchOpen((prev) => {
                  const next = !prev;
                  if (!next) setSearchQuery('');
                  return next;
                });
              }}
              aria-expanded={isSearchOpen}
              aria-label="Search chats"
              title="Search chats"
              className={cn(
                'group manus-touch-target w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition-all duration-200 cursor-pointer hover:scale-[1.04] active:scale-95 border',
                isSearchOpen
                  ? 'bg-[#141414] text-white border-[#141414] dark:bg-white dark:text-[#141414] dark:border-white shadow-[0_4px_14px_rgba(0,0,0,0.16)] dark:shadow-[0_4px_14px_rgba(255,255,255,0.2)]'
                  : 'bg-[#EAEAEB] hover:bg-[#DFDFE0] border-black/[0.08] text-[#141414] dark:bg-[#2B2B2B] dark:hover:bg-[#383838] dark:border-white/[0.08] dark:text-white'
              )}
            >
              {isSearchOpen ? (
                <X key="search-close" size={20} strokeWidth={2.2} className="deku-icon-pop" />
              ) : (
                <Search key="search-open" size={20} strokeWidth={2} className="deku-icon-pop deku-icon-interactive" />
              )}
            </button>
          </div>
        </div>

        {/* Expandable Inline Search Input */}
        {isSearchOpen && (
          <div className="shrink-0 px-4 pb-3 animate-in fade-in slide-in-from-top-1 duration-150">
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-white dark:bg-[#2B2B2B] border border-black/[0.1] dark:border-white/[0.12] focus-within:border-black/30 dark:focus-within:border-white/25 rounded-2xl transition-colors">
              <Search size={18} strokeWidth={2} className="text-[#737373] dark:text-[#9B9B9B] shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                aria-label="Search chats"
                className="w-full bg-transparent border-none outline-none text-[15px] text-[#141414] dark:text-white placeholder:text-[#737373] dark:placeholder:text-[#8A8A8A]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-[28px] sm:min-h-[28px] -m-2 sm:m-0 rounded-full text-[#737373] hover:text-[#141414] hover:bg-black/10 dark:text-[#9B9B9B] dark:hover:text-white dark:hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
                  aria-label="Clear search"
                >
                  <X size={16} strokeWidth={2.2} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2. Scrollable Body: Main Navigation + Projects + Pinned + Recent Chats */}
        <div
          onScroll={handleHistoryScroll}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y px-3 pb-6 custom-scrollbar"
        >
          {/* Main Navigation Items (6 Items in Exact Order) */}
          <nav aria-label="Primary navigation" className="pt-1 pb-4 space-y-1.5">
            {mainNavItems.map((item) => {
              const itemActive = isNavItemActive(item.id);
              const isProjectsItem = item.id === 'projects';
              const isExploreItem = item.id === 'explore';

              return (
                <div key={item.id}>
                  <button
                    type="button"
                    data-testid={`sidebar-nav-${item.id}`}
                    aria-current={itemActive ? 'page' : undefined}
                    aria-expanded={
                      isProjectsItem
                        ? showAllProjects
                        : isExploreItem
                          ? showExploreMenu
                          : undefined
                    }
                    onPointerEnter={() => preloadNavItem(item.id)}
                    onFocus={() => preloadNavItem(item.id)}
                    onTouchStart={() => preloadNavItem(item.id)}
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerLightHaptic(6);
                      if (item.closesOnMobile) {
                        handleMobileSelect(item.action);
                      } else {
                        item.action();
                      }
                    }}
                    className={cn(
                      'manus-sidebar-item-slide manus-touch-target group w-full min-h-[54px] flex items-center gap-4 px-3 py-3 rounded-2xl cursor-pointer transition-[background-color,transform,color,box-shadow] duration-200 active:scale-[0.985]',
                      itemActive
                        ? 'bg-black/[0.08] text-[#141414] ring-1 ring-black/[0.06] dark:bg-white/[0.10] dark:text-white dark:ring-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]'
                        : 'text-[#141414] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.07]'
                    )}
                  >
                    <item.icon
                      size={28}
                      strokeWidth={1.75}
                      className="manus-icon-spring shrink-0 text-[#141414] dark:text-white"
                    />
                    <span className="text-[19px] font-semibold tracking-[-0.01em] leading-tight text-[#141414] dark:text-white flex-1 text-left">
                      {item.label}
                    </span>
                    {isProjectsItem && (
                      <ChevronRight
                        size={18}
                        strokeWidth={2}
                        className={cn(
                          'text-[#737373] dark:text-[#9B9B9B] transition-transform duration-200 ease-out shrink-0',
                          showAllProjects && 'rotate-90 text-[#141414] dark:text-white'
                        )}
                      />
                    )}
                  </button>

                  {/* Inline Expandable Explore Section — Scheduled & Plugins */}
                  {isExploreItem && (
                    <div
                      data-testid="sidebar-explore-section"
                      className="manus-collapsible-grid"
                      data-expanded={showExploreMenu ? 'true' : 'false'}
                      aria-hidden={!showExploreMenu}
                    >
                      <div className="manus-collapsible-inner">
                        <div className="pl-3 pr-1 pt-2 pb-1.5 space-y-2">
                          <button
                            type="button"
                            tabIndex={showExploreMenu ? 0 : -1}
                            data-testid="sidebar-explore-scheduled"
                            aria-current={location.pathname.startsWith('/scheduled') ? 'page' : undefined}
                            onPointerEnter={preloadScheduledTasksPage}
                            onFocus={preloadScheduledTasksPage}
                            onTouchStart={preloadScheduledTasksPage}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMobileSelect(handleOpenScheduledNavigation);
                            }}
                            className={cn(
                              'manus-sidebar-item-slide manus-touch-target group w-full min-h-[52px] flex items-center gap-4 px-3 py-2.5 rounded-2xl cursor-pointer transition-[background-color,transform,color,box-shadow] duration-200 active:scale-[0.985]',
                              location.pathname.startsWith('/scheduled')
                                ? 'bg-black/[0.08] text-[#141414] ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:text-white dark:ring-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]'
                                : 'text-[#141414] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.07]'
                            )}
                          >
                            <Clock
                              size={24}
                              strokeWidth={1.85}
                              className="manus-icon-spring shrink-0 text-[#141414] dark:text-white"
                            />
                            <span className="text-[18.5px] font-semibold tracking-[-0.01em] leading-tight text-[#141414] dark:text-white flex-1 text-left">
                              Scheduled
                            </span>
                          </button>

                          <button
                            type="button"
                            tabIndex={showExploreMenu ? 0 : -1}
                            data-testid="sidebar-explore-plugins"
                            aria-current={
                              activePanel === 'plugins' || activePanel === 'connectors' || isConnectorsOpen
                                ? 'page'
                                : undefined
                            }
                            onPointerEnter={preloadConnectorsPanel}
                            onFocus={preloadConnectorsPanel}
                            onTouchStart={preloadConnectorsPanel}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMobileSelect(handleOpenPluginsNavigation);
                            }}
                            className={cn(
                              'manus-sidebar-item-slide manus-touch-target group w-full min-h-[52px] flex items-center gap-4 px-3 py-2.5 rounded-2xl cursor-pointer transition-[background-color,transform,color,box-shadow] duration-200 active:scale-[0.985]',
                              activePanel === 'plugins' || activePanel === 'connectors' || isConnectorsOpen
                                ? 'bg-black/[0.08] text-[#141414] ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:text-white dark:ring-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]'
                                : 'text-[#141414] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.07]'
                            )}
                          >
                            <PluginCircleIcon
                              size={24}
                              strokeWidth={1.9}
                              className="manus-icon-spring shrink-0 text-[#141414] dark:text-white"
                            />
                            <span className="text-[18.5px] font-semibold tracking-[-0.01em] leading-tight text-[#141414] dark:text-white flex-1 text-left">
                              Plugins
                            </span>
                          </button>

                          <button
                            type="button"
                            tabIndex={showExploreMenu ? 0 : -1}
                            data-testid="sidebar-explore-galaxy"
                            aria-current={location.pathname.startsWith('/galaxy') ? 'page' : undefined}
                            onPointerEnter={preloadGalaxyCollectionPage}
                            onFocus={preloadGalaxyCollectionPage}
                            onTouchStart={preloadGalaxyCollectionPage}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMobileSelect(handleOpenGalaxyNavigation);
                            }}
                            className={cn(
                              'manus-sidebar-item-slide manus-touch-target group w-full min-h-[52px] flex items-center gap-4 px-3 py-2.5 rounded-2xl cursor-pointer transition-[background-color,transform,color,box-shadow] duration-200 active:scale-[0.985]',
                              location.pathname.startsWith('/galaxy')
                                ? 'bg-black/[0.08] text-[#141414] ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:text-white dark:ring-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]'
                                : 'text-[#141414] hover:bg-black/[0.05] dark:text-white dark:hover:bg-white/[0.07]'
                            )}
                          >
                            <Sparkles
                              size={24}
                              strokeWidth={1.85}
                              className="manus-icon-spring shrink-0 text-[#141414] dark:text-white"
                            />
                            <span className="text-[18.5px] font-semibold tracking-[-0.01em] leading-tight text-[#141414] dark:text-white flex-1 text-left">
                              Galaxy UI
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Inline Expandable Projects Workspace Drawer */}
                  {isProjectsItem && (
                    <div
                      className="manus-collapsible-grid"
                      data-expanded={showAllProjects ? 'true' : 'false'}
                      aria-hidden={!showAllProjects}
                    >
                      <div className="manus-collapsible-inner">
                        <div className="pl-4 pr-1 pt-1.5 pb-2 space-y-1">
                          {projects.map((proj) => {
                            const IconComp = PROJECT_ICON_MAP[proj.icon] || Folder;
                            const isFiltered = activeProjectId === proj.id;
                            const projTaskCount = projectTaskCounts.get(proj.id) ?? 0;

                            return (
                              <div key={proj.id} className="relative group">
                                <button
                                  type="button"
                                  tabIndex={showAllProjects ? 0 : -1}
                                  onClick={() => {
                                    setActiveProjectId(isFiltered ? null : proj.id);
                                  }}
                                  className={cn(
                                    'manus-touch-target w-full min-h-[44px] flex items-center gap-2.5 pl-2.5 pr-10 py-2 rounded-xl transition-colors text-left text-[14px] font-medium cursor-pointer',
                                    isFiltered
                                      ? 'bg-black/[0.09] text-[#141414] dark:bg-white/[0.12] dark:text-white'
                                      : 'text-[#3D3D3D] hover:bg-black/[0.05] hover:text-[#141414] dark:text-[#D4D4D4] dark:hover:bg-white/[0.06] dark:hover:text-white'
                                  )}
                                >
                                  <IconComp
                                    size={18}
                                    strokeWidth={1.9}
                                    className="shrink-0 text-[#666666] dark:text-[#BDBDBD]"
                                  />
                                  <span className="truncate flex-1">{proj.name}</span>
                                  {projTaskCount > 0 && (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-black/[0.07] text-[#555555] dark:bg-white/[0.08] dark:text-[#BDBDBD] font-mono tabular-nums shrink-0">
                                      {projTaskCount}
                                    </span>
                                  )}
                                </button>

                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <button
                                      type="button"
                                      onClick={(e) => e.stopPropagation()}
                                      className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px] absolute right-0.5 top-1/2 -translate-y-1/2 rounded-lg text-[#737373] hover:text-[#141414] dark:text-[#9B9B9B] dark:hover:text-white opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer inline-flex items-center justify-center"
                                      title="Project options"
                                      aria-label="Project options"
                                    >
                                      <MoreHorizontal size={16} strokeWidth={2.1} />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="end"
                                    collisionPadding={16}
                                    avoidCollisions={true}
                                    className="z-[120] w-44 p-1.5 bg-white dark:bg-[#262626] border border-black/[0.08] dark:border-white/[0.10] text-[#141414] dark:text-[#F5F5F5] rounded-xl shadow-[0_18px_44px_-12px_rgba(0,0,0,0.22)] dark:shadow-[0_18px_44px_-12px_rgba(0,0,0,0.75)] ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
                                  >
                                    <DropdownMenuItem
                                      onClick={() => setSelectedProjectView(proj)}
                                      className="flex items-center gap-2 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
                                    >
                                      <FolderKanban size={16} strokeWidth={2} />
                                      <span>View Details</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onClick={() => {
                                        setProjectToEdit(proj);
                                        setIsProjectModalOpen(true);
                                      }}
                                      className="flex items-center gap-2 cursor-pointer text-xs rounded-lg focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2"
                                    >
                                      <Edit3 size={16} strokeWidth={2} />
                                      <span>Edit Project</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />
                                    <DropdownMenuItem
                                      onClick={() => setProjectToDelete(proj)}
                                      className="flex items-center gap-2 text-red-600 dark:text-red-400 focus:text-red-600 dark:focus:text-red-300 focus:bg-red-500/10 cursor-pointer text-xs rounded-lg py-2"
                                    >
                                      <Trash2 size={16} strokeWidth={2} />
                                      <span>Delete Project</span>
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            tabIndex={showAllProjects ? 0 : -1}
                            onPointerEnter={preloadProjectModals}
                            onTouchStart={preloadProjectModals}
                            onClick={() => {
                              setProjectToEdit(null);
                              setIsProjectModalOpen(true);
                            }}
                            className="manus-touch-target w-full min-h-[44px] flex items-center gap-2.5 px-2.5 py-2 text-[14px] text-[#555555] hover:text-[#141414] hover:bg-black/[0.05] dark:text-[#BDBDBD] dark:hover:text-white dark:hover:bg-white/[0.06] rounded-xl transition-colors cursor-pointer font-medium"
                          >
                            <Plus size={16} strokeWidth={2.2} className="text-[#141414] dark:text-white" />
                            <span>New project</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Active Project Filter Chip */}
          {activeProject && (
            <div className="px-2 pb-3">
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/[0.06] dark:bg-white/[0.08] border border-black/[0.08] dark:border-white/[0.1] text-xs font-medium text-[#141414] dark:text-white">
                <span className="truncate">Project: {activeProject.name}</span>
                <button
                  type="button"
                  onClick={() => setActiveProjectId(null)}
                  className="manus-touch-target min-w-[44px] min-h-[44px] sm:min-w-[26px] sm:min-h-[26px] -m-2 sm:m-0 rounded-full hover:bg-black/10 dark:hover:bg-white/15 text-[#555555] hover:text-[#141414] dark:text-[#D4D4D4] dark:hover:text-white cursor-pointer inline-flex items-center justify-center"
                  title="Clear project filter"
                  aria-label="Clear project filter"
                >
                  <X size={14} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          )}

          {/* Subtle Divider */}
          <div className="mx-3 mb-4 border-t border-black/[0.08] dark:border-white/[0.08]" />

          {/* 3. Pinned Conversations Section */}
          {pinnedTasks.length > 0 && (
            <section aria-label="Pinned chats" className="mb-5">
              <h3 className="px-3 mb-2 text-[13px] font-medium text-[#6B6B6B] dark:text-[#9B9B9B] tracking-wide">
                Pinned
              </h3>
              <div className="space-y-0.5">
                {pinnedTasks.map((task) => renderConversationRow(task, true))}
              </div>
            </section>
          )}

          {/* 4. Recent Chats Section */}
          <section aria-label="Chats" className="space-y-0.5">
            <h3 className="px-3 mb-2 text-[13px] font-medium text-[#6B6B6B] dark:text-[#9B9B9B] tracking-wide">
              Chats
            </h3>

            {visibleRecentTasks.map((task) => renderConversationRow(task, false))}

            {hasMoreChats && (
              <div className="pt-2 px-2">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleChatsCount((prev) => Math.min(prev + CHAT_PAGE_SIZE, recentTasks.length))
                  }
                  className="manus-touch-target w-full min-h-[44px] rounded-xl text-[13px] font-medium text-[#555555] hover:text-[#141414] hover:bg-black/[0.05] dark:text-[#B3B3B3] dark:hover:text-white dark:hover:bg-white/[0.06] transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Load more chats ({recentTasks.length - visibleRecentTasks.length} remaining)</span>
                </button>
              </div>
            )}

            {isLoadingTasks && tasks.length === 0 && (
              <div className="px-3 py-6 flex items-center justify-center gap-2 text-xs text-[#6B6B6B] dark:text-[#8E8E8E]">
                <Loader2 size={14} className="animate-spin" />
                <span>Loading chats...</span>
              </div>
            )}

            {!isLoadingTasks && tasks.length === 0 && (
              <div className="px-3 py-8 text-center space-y-2">
                <div className="w-9 h-9 rounded-full bg-black/[0.06] text-[#6B6B6B] dark:bg-white/[0.06] dark:text-[#9B9B9B] flex items-center justify-center mx-auto">
                  <Clock size={16} />
                </div>
                <p className="text-[13px] text-[#444444] dark:text-[#B3B3B3] font-medium">No chats yet</p>
                <p className="text-[12px] text-[#737373] dark:text-[#7D7D7D] leading-relaxed">
                  Tap Chat below to start a new conversation.
                </p>
              </div>
            )}

            {tasks.length > 0 && pinnedTasks.length === 0 && recentTasks.length === 0 && (
              <div className="px-3 py-8 text-center text-[13px] text-[#6B6B6B] dark:text-[#8E8E8E]">
                No chats match your search
              </div>
            )}
          </section>
        </div>

        {/* 5. Bottom Fixed Navigation Bar */}
        <div
          data-testid="sidebar-bottom-nav"
          className="shrink-0 bg-[#F7F7F8] dark:bg-[#202020] border-t border-black/[0.07] dark:border-white/[0.08] px-4 pt-3 flex items-center justify-between gap-3 transition-colors"
          style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}
        >
          {/* Left: Large Blue Chat Button */}
          <button
            type="button"
            data-testid="sidebar-new-chat-button"
            onClick={() => handleMobileSelect(handleStartNewChat)}
            className="manus-touch-target min-w-[44px] min-h-[44px] h-[52px] px-7 rounded-full bg-[#3366F5] hover:bg-[#2958E0] active:scale-[0.97] text-white font-semibold text-[16px] tracking-[-0.01em] inline-flex items-center justify-center gap-2.5 shadow-[0_6px_18px_rgba(51,102,245,0.28)] hover:shadow-[0_8px_22px_rgba(51,102,245,0.38)] transition-[background-color,transform,box-shadow] duration-200 cursor-pointer"
          >
            <MessageSquarePlus size={20} strokeWidth={2.1} className="shrink-0" />
            <span>Chat</span>
          </button>

          {/* Right: Circular User Profile Button (Account & Settings Menu) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="sidebar-profile-button"
                onPointerEnter={preloadSettingsModal}
                onFocus={preloadSettingsModal}
                onTouchStart={preloadSettingsModal}
                aria-label="Account and Settings"
                className="manus-touch-target w-[52px] h-[52px] min-w-[44px] min-h-[44px] rounded-full bg-[#EAEAEA] dark:bg-[#2C2C2C] border-2 border-[#D4D4D4] dark:border-[#3C3C3C] hover:border-black/40 dark:hover:border-white/40 hover:shadow-[0_0_0_3px_rgba(0,0,0,0.06)] dark:hover:shadow-[0_0_0_3px_rgba(255,255,255,0.08)] active:scale-95 overflow-hidden flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0"
                title="Account & Settings"
              >
                {fbUser?.photoURL ? (
                  <img
                    src={fbUser.photoURL}
                    alt={fbUser.displayName || 'User profile'}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-[15px] font-semibold text-[#141414] dark:text-white tracking-tight select-none">
                    {userInitials}
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={10}
              collisionPadding={16}
              avoidCollisions={true}
              className="z-[120] w-60 p-1.5 bg-white dark:bg-[#262626] border border-black/[0.08] dark:border-white/[0.12] text-[#141414] dark:text-[#F5F5F5] rounded-2xl shadow-[0_20px_50px_-12px_rgba(0,0,0,0.22)] dark:shadow-[0_20px_50px_-12px_rgba(0,0,0,0.75)] ring-1 ring-black/[0.04] dark:ring-white/[0.06]"
            >
              <div className="px-3 py-2.5">
                <p className="text-sm font-semibold text-[#141414] dark:text-white truncate">
                  {fbUser?.displayName || user?.displayName || 'Deku User'}
                </p>
                <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#6B6B6B] dark:text-[#A3A3A3]">
                  {fbUser ? (
                    <>
                      <Cloud size={12} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate text-emerald-600 dark:text-emerald-400">
                        {fbUser.email || 'Cloud Synced'}
                      </span>
                    </>
                  ) : (
                    <span className="truncate">Local workspace</span>
                  )}
                </div>
              </div>

              <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />

              <DropdownMenuItem
                data-testid="sidebar-settings-button"
                aria-current={isSettingsRouteActive ? 'page' : undefined}
                onClick={() => handleMobileSelect(handleOpenSettingsNavigation)}
                className="group flex items-center gap-2.5 cursor-pointer text-[13px] rounded-xl focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2.5 px-3 transition-colors"
              >
                <Settings2 size={16} strokeWidth={2} className="manus-icon-spring deku-icon-gear shrink-0" />
                <span>Settings</span>
              </DropdownMenuItem>

              <DropdownMenuItem
                onClick={() => handleMobileSelect(handleOpenCustomizeNavigation)}
                className="group flex items-center gap-2.5 cursor-pointer text-[13px] rounded-xl focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2.5 px-3 transition-colors"
              >
                <SlidersHorizontal size={16} strokeWidth={2} className="deku-icon-interactive shrink-0" />
                <span>Personalization</span>
              </DropdownMenuItem>

              <DropdownMenuItem
                onPointerEnter={preloadTagAnalyticsModal}
                onClick={() => handleMobileSelect(handleOpenTagAnalyticsNavigation)}
                className="group flex items-center gap-2.5 cursor-pointer text-[13px] rounded-xl focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2.5 px-3 transition-colors"
              >
                <BarChart3 size={16} strokeWidth={2} className="deku-icon-interactive shrink-0" />
                <span>Tag Analytics</span>
              </DropdownMenuItem>

              {!fbUser && (
                <>
                  <DropdownMenuSeparator className="bg-black/[0.08] dark:bg-white/[0.08]" />
                  <DropdownMenuItem
                    disabled={isAuthenticating}
                    aria-busy={pendingAuthAction === 'google'}
                    onClick={() => {
                      if (!isAuthenticating) {
                        void signInWithGoogle();
                      }
                    }}
                    className="flex items-center gap-2.5 cursor-pointer text-[13px] rounded-xl focus:bg-black/[0.06] focus:text-[#141414] dark:focus:bg-white/[0.09] dark:focus:text-white py-2.5 px-3 font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {pendingAuthAction === 'google' ? (
                      <Loader2 size={16} strokeWidth={2} className="shrink-0 animate-spin" />
                    ) : (
                      <Cloud size={16} strokeWidth={2} className="shrink-0" />
                    )}
                    <span>{pendingAuthAction === 'google' ? 'Signing in...' : 'Sign in with Google'}</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </motion.aside>

      {/* Lazy-Loaded Workspace Modals (Always Mounted Outside Sidebar Open Branch) */}
      <React.Suspense fallback={null}>
        {isProjectModalOpen && (
          <ProjectModal
            isOpen={isProjectModalOpen}
            onClose={() => {
              setIsProjectModalOpen(false);
              setProjectToEdit(null);
              setTaskToAddToProject(null);
            }}
            projectToEdit={projectToEdit}
            onSuccess={(project) => {
              loadProjects();
              if (taskToAddToProject) {
                void handleAssignTaskToProject(taskToAddToProject, project.id);
              }
              setTaskToAddToProject(null);
            }}
          />
        )}
        {selectedProjectView && (
          <ProjectViewModal
            isOpen={!!selectedProjectView}
            onClose={() => setSelectedProjectView(null)}
            project={selectedProjectView}
            onEdit={(proj) => {
              setSelectedProjectView(null);
              setProjectToEdit(proj);
              setIsProjectModalOpen(true);
            }}
            onNewTaskInProject={() => {
              setSelectedProjectView(null);
              if (onNewTask) onNewTask();
              navigate('/');
            }}
          />
        )}
        {isSettingsOpen && (
          <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} />
        )}
        {isConnectorsOpen && (
          <ConnectorsStorePanel
            isOpen={isConnectorsOpen}
            onClose={() => setIsConnectorsOpen(false)}
          />
        )}
        {isTagAnalyticsOpen && (
          <TagAnalyticsModal
            isOpen={isTagAnalyticsOpen}
            onClose={() => setIsTagAnalyticsOpen(false)}
          />
        )}
      </React.Suspense>

      {/* Rename Session Alert Dialog */}
      <AlertDialog
        open={!!taskToRename}
        onOpenChange={(open) => {
          if (!open) {
            setTaskToRename(null);
          }
        }}
      >
        <AlertDialogContent className="max-w-md rounded-2xl p-6 bg-card border border-border">
          <AlertDialogHeader>
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center mb-2 mx-auto sm:mx-0 bg-primary/10 text-primary">
              <Edit3 size={20} />
            </div>
            <AlertDialogTitle className="text-base sm:text-lg font-bold text-foreground">
              Rename Chat
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-muted-foreground leading-relaxed">
              Enter a new title for this conversation.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="my-2">
            <input
              type="text"
              value={newChatTitle}
              onChange={(e) => setNewChatTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void confirmRenameTask();
                }
              }}
              placeholder="Conversation title..."
              autoFocus
              className="w-full rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm text-foreground outline-none focus:border-primary/40"
            />
          </div>
          <AlertDialogFooter className="mt-4 gap-2 sm:gap-2">
            <AlertDialogCancel
              disabled={isRenamingTask}
              onClick={() => setTaskToRename(null)}
              className="rounded-xl text-xs cursor-pointer border border-border hover:bg-muted"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isRenamingTask || !newChatTitle.trim()}
              onClick={confirmRenameTask}
              className="rounded-xl text-xs bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer shadow-xs font-semibold"
            >
              {isRenamingTask ? 'Saving...' : 'Save'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Session Confirmation Alert Dialog */}
      <AlertDialog
        open={!!taskToDelete}
        onOpenChange={(open) => {
          if (!open) {
            setTaskToDelete(null);
          }
        }}
      >
        <AlertDialogContent className="max-w-md rounded-2xl p-6 bg-card border border-border">
          <AlertDialogHeader>
            <div className="w-11 h-11 rounded-2xl flex items-center justify-center mb-2 mx-auto sm:mx-0 bg-destructive/10 text-destructive">
              <Trash2 size={22} />
            </div>
            <AlertDialogTitle className="text-base sm:text-lg font-bold text-foreground">
              Delete Chat?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-muted-foreground leading-relaxed">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-foreground">"{taskToDelete?.title}"</span>? This
              action cannot be undone and all messages in this chat will be permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter className="mt-4 gap-2 sm:gap-2">
            <AlertDialogCancel
              disabled={isDeletingTask}
              onClick={() => setTaskToDelete(null)}
              className="rounded-xl text-xs cursor-pointer border border-border hover:bg-muted"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeletingTask}
              onClick={confirmDeleteTask}
              className="rounded-xl text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90 cursor-pointer shadow-xs font-semibold"
            >
              {isDeletingTask ? 'Deleting...' : 'Delete Chat'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Project Confirmation Alert Dialog */}
      <AlertDialog
        open={!!projectToDelete}
        onOpenChange={(open) => !open && setProjectToDelete(null)}
      >
        <AlertDialogContent className="max-w-md rounded-2xl p-6 bg-card border border-border">
          <AlertDialogHeader>
            <div className="w-11 h-11 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center mb-2 mx-auto sm:mx-0">
              <Trash2 size={22} />
            </div>
            <AlertDialogTitle className="text-base sm:text-lg font-bold text-foreground">
              Delete Project?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs text-muted-foreground leading-relaxed">
              Are you sure you want to delete{' '}
              <span className="font-semibold text-foreground">"{projectToDelete?.name}"</span>?
              This will remove the project configuration. Associated chat sessions will remain safe
              in your history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2 sm:gap-2">
            <AlertDialogCancel
              onClick={() => setProjectToDelete(null)}
              className="rounded-xl text-xs cursor-pointer border border-border hover:bg-muted"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (projectToDelete) {
                  deleteProject(projectToDelete.id);
                  toast.success('Project deleted');
                  if (activeProjectId === projectToDelete.id) setActiveProjectId(null);
                  setProjectToDelete(null);
                }
              }}
              className="rounded-xl text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90 cursor-pointer shadow-xs font-semibold"
            >
              Delete Project
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
});

