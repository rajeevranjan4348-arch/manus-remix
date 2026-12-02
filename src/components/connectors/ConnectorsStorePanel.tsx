import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogDescription 
} from '@/components/ui/dialog';
import { 
  Search, 
  Plug, 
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
  Sparkles, 
  Brain, 
  Check, 
  Lock, 
  Unlock, 
  Plus, 
  ArrowLeft, 
  Github, 
  Activity, 
  Figma, 
  ExternalLink,
  ShieldCheck,
  RefreshCw,
  LogOut,
  Layers
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { googleSignIn, logoutWorkspace, getAccessToken, getCurrentUser } from '@/lib/workspaceAuth';
import { handleConnectorError } from '@/lib/connectors';
import {
  disconnectConnectorOnBackend,
  notifyConnectorsChanged,
  toggleConnectorEnabledOnBackend,
  useActiveConnectors,
} from '@/lib/activeConnectors';
import { toast } from 'sonner';

export interface ConnectorItem {
  id: string;
  name: string;
  desc: string;
  category: 'workspace' | 'agent' | 'third_party';
  icon: React.ElementType;
  iconBg: string;
  permissions?: string[];
  isWorkspaceAuth?: boolean;
  requiresAuth?: boolean;
  defaultEnabled?: boolean;
}

export const CONNECTOR_CATALOG: ConnectorItem[] = [
  {
    id: 'gmail',
    name: 'Gmail',
    desc: 'Read, search, draft, reply to, and send emails directly with Gmail',
    category: 'workspace',
    icon: Mail,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Mail', 'Draft & Send'],
    isWorkspaceAuth: true,
  },
  {
    id: 'calendar',
    name: 'Google Calendar',
    desc: 'Fetch schedule, search events, check availability, and schedule meetings',
    category: 'workspace',
    icon: Calendar,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Events', 'Create Meetings'],
    isWorkspaceAuth: true,
  },
  {
    id: 'drive',
    name: 'Google Drive',
    desc: 'Browse, search, upload, create folders, share, and manage Google Drive files',
    category: 'workspace',
    icon: HardDrive,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Files', 'Upload & Organize'],
    isWorkspaceAuth: true,
  },
  {
    id: 'docs',
    name: 'Google Docs',
    desc: 'Read, create, format, write, and append text to Google Docs documents',
    category: 'workspace',
    icon: FileText,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Docs', 'Edit Content'],
    isWorkspaceAuth: true,
  },
  {
    id: 'sheets',
    name: 'Google Sheets',
    desc: 'Create, read, append data, and update cells and formulas in Google Sheets',
    category: 'workspace',
    icon: FileSpreadsheet,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Sheets', 'Write Cells'],
    isWorkspaceAuth: true,
  },
  {
    id: 'slides',
    name: 'Google Slides',
    desc: 'Create slide decks, read presentation text, and append new slides',
    category: 'workspace',
    icon: Presentation,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Decks', 'Create Slides'],
    isWorkspaceAuth: true,
  },
  {
    id: 'tasks',
    name: 'Google Tasks',
    desc: 'Track to-dos, create tasks, set due dates, and mark tasks completed',
    category: 'workspace',
    icon: CheckSquare,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Tasks', 'Manage Lists'],
    isWorkspaceAuth: true,
  },
  {
    id: 'forms',
    name: 'Google Forms',
    desc: 'Create surveys and forms, add questions, and inspect respondent submissions',
    category: 'workspace',
    icon: FileCheck,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Responses', 'Edit Forms'],
    isWorkspaceAuth: true,
  },
  {
    id: 'contacts',
    name: 'Google Contacts',
    desc: 'Search address book, create contacts, and manage colleagues details',
    category: 'workspace',
    icon: Contact,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Contacts', 'Manage Entries'],
    isWorkspaceAuth: true,
  },
  {
    id: 'chat',
    name: 'Google Chat',
    desc: 'List spaces and rooms, and post messages directly to Google Chat',
    category: 'workspace',
    icon: MessageCircle,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['List Spaces', 'Post Messages'],
    isWorkspaceAuth: true,
  },
  {
    id: 'meet',
    name: 'Google Meet',
    desc: 'Schedule video calls and generate instant Google Meet links',
    category: 'workspace',
    icon: Video,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Create Links', 'Meeting Access'],
    isWorkspaceAuth: true,
  },
  {
    id: 'keep',
    name: 'Google Keep',
    desc: 'Capture quick notes, thoughts, and memos synced with your account',
    category: 'workspace',
    icon: StickyNote,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Read Notes', 'Create Notes'],
    isWorkspaceAuth: true,
  },
  {
    id: 'web_search',
    name: 'Web Search',
    desc: 'Real-time live internet search & fact verification',
    category: 'agent',
    icon: Globe,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Live Web Access'],
    defaultEnabled: true,
  },
  {
    id: 'code_sandbox',
    name: 'Python Sandbox',
    desc: 'Execute code scripts, process datasets, and generate output files',
    category: 'agent',
    icon: Terminal,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Isolated Execution', 'File Output'],
    defaultEnabled: true,
  },
  {
    id: 'charts',
    name: 'Chart Visualizer',
    desc: 'Render interactive graphs, charts, and data visualizers',
    category: 'agent',
    icon: BarChart2,
    iconBg: 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]',
    permissions: ['Data Visualization'],
    defaultEnabled: true,
  }
];

interface ConnectorsStorePanelProps {
  isOpen: boolean;
  onClose: () => void;
  onBack?: () => void;
  activeConnectors?: string[];
  onToggleConnector?: (id: string) => void;
  initialSection?: 'connectors' | 'plugins';
}

export function ConnectorsStorePanel({
  isOpen,
  onClose,
  onBack,
  activeConnectors: propActiveConnectors,
  onToggleConnector: propOnToggle,
  initialSection = 'connectors',
}: ConnectorsStorePanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'installed' | 'connected' | 'workspace' | 'agent'>('all');
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [workspaceConnected, setWorkspaceConnected] = useState(!!getAccessToken());
  const [userEmail, setUserEmail] = useState<string | null>(getCurrentUser()?.email || null);
  const { activeConnectors: backendActiveConnectors } = useActiveConnectors();
  const connectedIdsSet = useMemo(
    () => new Set(backendActiveConnectors.map((c) => c.id.toLowerCase())),
    [backendActiveConnectors]
  );
  const catalogById = useMemo(
    () => new Map(CONNECTOR_CATALOG.map((item) => [item.id, item])),
    []
  );
  
  // Local state for enabled connectors
  const [enabledConnectors, setEnabledConnectors] = useState<string[]>(() => {
    const saved = localStorage.getItem('manus_enabled_connectors');
    if (saved) {
      try { return JSON.parse(saved); } catch {}
    }
    return propActiveConnectors || ['web_search', 'code_sandbox', 'charts', 'gmail', 'calendar', 'drive'];
  });

  useEffect(() => {
    const token = getAccessToken();
    const user = getCurrentUser();
    setWorkspaceConnected(!!token);
    setUserEmail(user?.email || null);
  }, [isOpen]);

  const toggleConnector = (id: string) => {
    const willEnable = !enabledConnectors.includes(id);
    const next = willEnable
      ? [...enabledConnectors, id]
      : enabledConnectors.filter(c => c !== id);
    if (willEnable) {
      toast.success(`Enabled connector`);
    } else {
      toast.info(`Disabled connector`);
    }
    setEnabledConnectors(next);
    localStorage.setItem('manus_enabled_connectors', JSON.stringify(next));
    if (propOnToggle) propOnToggle(id);
    void toggleConnectorEnabledOnBackend(id, willEnable);
    window.dispatchEvent(new CustomEvent('manus_connectors_updated', { detail: next }));
  };

  const handleConnectGoogleWorkspace = async () => {
    setIsConnectingGoogle(true);
    try {
      const res = await googleSignIn();
      if (res) {
        setWorkspaceConnected(true);
        setUserEmail(res.user.email);
        toast.success(`Google Workspace connected as ${res.user.email}`);
        
        // Auto enable Google connectors
        const workspaceIds = ['gmail', 'calendar', 'drive', 'docs', 'sheets', 'slides', 'tasks', 'forms', 'contacts', 'chat', 'meet', 'keep'];
        const next = Array.from(new Set([...enabledConnectors, ...workspaceIds]));
        setEnabledConnectors(next);
        localStorage.setItem('manus_enabled_connectors', JSON.stringify(next));
        for (const wid of ['drive', 'docs', 'gmail', 'calendar', 'sheets']) {
          void toggleConnectorEnabledOnBackend(wid, true);
        }
        notifyConnectorsChanged();
        window.dispatchEvent(new CustomEvent('manus_connectors_updated', { detail: next }));
      }
    } catch (err: any) {
      handleConnectorError('gmail', err, { issueType: 'connection_failed', customMessage: 'Failed to authenticate Google Workspace' });
    } finally {
      setIsConnectingGoogle(false);
    }
  };

  const handleDisconnectGoogleWorkspace = async () => {
    await logoutWorkspace();
    setWorkspaceConnected(false);
    setUserEmail(null);
    for (const wid of ['drive', 'docs', 'gmail', 'calendar', 'sheets']) {
      void disconnectConnectorOnBackend(wid);
    }
    notifyConnectorsChanged();
    toast.info('Disconnected from Google Workspace');
  };

  const isItemConnected = useCallback((item: ConnectorItem): boolean => {
    if (connectedIdsSet.has(item.id.toLowerCase())) return true;
    if (item.isWorkspaceAuth) return workspaceConnected && enabledConnectors.includes(item.id);
    return enabledConnectors.includes(item.id);
  }, [connectedIdsSet, workspaceConnected, enabledConnectors]);

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CONNECTOR_CATALOG.filter((c) => {
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.desc.toLowerCase().includes(q) ||
        (c.permissions || []).some((p) => p.toLowerCase().includes(q));
      if (!matchesSearch) return false;
      if (selectedCategory === 'installed') return enabledConnectors.includes(c.id);
      if (selectedCategory === 'connected') return isItemConnected(c);
      if (selectedCategory === 'workspace') return c.category === 'workspace';
      if (selectedCategory === 'agent') return c.category === 'agent';
      return true;
    });
  }, [searchQuery, selectedCategory, enabledConnectors, isItemConnected]);

  const CATEGORY_TABS: Array<{ id: typeof selectedCategory; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'connected', label: 'Connected' },
    { id: 'installed', label: 'Installed' },
    { id: 'workspace', label: 'Workspace' },
    { id: 'agent', label: 'Agent Tools' },
  ];

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent data-testid="connectors-store-panel" data-active-section={initialSection} className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] sm:w-full sm:max-w-2xl min-w-0 box-border bg-card border-border/80 dark:border-white/[0.12] text-foreground p-0 overflow-hidden shadow-[0_24px_64px_-16px_rgba(0,0,0,0.3)] dark:shadow-[0_24px_64px_-16px_rgba(0,0,0,0.85)] rounded-2xl sm:rounded-3xl h-[min(88dvh,calc(100dvh-1rem))] max-h-[calc(100dvh-1rem)] flex flex-col">
        {/* Header */}
        <div className="p-3 sm:p-5 border-b border-border/60 bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0 min-w-0 max-w-full overflow-hidden">
          <div className="flex items-start sm:items-center gap-2 sm:gap-3 pr-8 sm:pr-9 min-w-0 flex-1">
            <button 
              type="button"
              data-testid="connectors-store-back-button"
              onClick={(e) => {
                e.stopPropagation();
                if (onBack) {
                  onBack();
                } else {
                  onClose();
                }
              }}
              className="group manus-touch-target min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/80 active:scale-95 transition-all shrink-0 cursor-pointer"
              title="Back"
              aria-label="Back"
            >
              <ArrowLeft size={20} className="deku-icon-back" />
            </button>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-sm sm:text-lg font-bold flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Plug className="text-primary shrink-0" size={20} />
                <span className="truncate">
                  {initialSection === 'plugins' ? 'Plugins' : 'Connectors & Plugins'}
                </span>
              </DialogTitle>
              <DialogDescription className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 mt-0.5">
                {initialSection === 'plugins'
                  ? 'Discover, install, connect, and manage plugins and permissions'
                  : 'Connect Google Workspace, agent capabilities, and third-party tools'}
              </DialogDescription>
            </div>
          </div>

          {/* Google Connection Status Banner */}
          {workspaceConnected ? (
            <div className="flex items-center justify-between sm:justify-start gap-2 px-3 py-1.5 rounded-xl bg-[#F2F2F2] dark:bg-[#111111] border border-[#E0E0E0] dark:border-[#333333] text-[#000000] dark:text-[#FFFFFF] text-xs font-medium w-full sm:w-auto max-w-full min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck size={16} className="shrink-0" />
                <span className="truncate max-w-[180px]">{userEmail || 'Google Connected'}</span>
              </div>
              <button onClick={handleDisconnectGoogleWorkspace} className="p-1 hover:bg-[#E0E0E0] dark:hover:bg-[#333333] rounded-md shrink-0 cursor-pointer" title="Disconnect Google" aria-label="Disconnect Google">
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button
              onClick={handleConnectGoogleWorkspace}
              disabled={isConnectingGoogle}
              className="gsi-material-button inline-flex items-center justify-center gap-2 px-3 py-2 sm:py-1.5 rounded-xl bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] font-semibold text-xs hover:opacity-90 transition-opacity cursor-pointer shadow-xs w-full sm:w-auto max-w-full min-w-0 shrink-0"
            >
              {isConnectingGoogle ? (
                <RefreshCw size={14} className="animate-spin shrink-0" />
              ) : (
                <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="w-4 h-4 shrink-0">
                  <path fill="currentColor" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                  <path fill="currentColor" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                  <path fill="currentColor" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                  <path fill="currentColor" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
                </svg>
              )}
              <span className="truncate">Connect Google Workspace</span>
            </button>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5 space-y-4 sm:space-y-6 custom-scrollbar min-h-0 min-w-0 max-w-full box-border">
          {/* INSTALLED / ENABLED CONNECTORS ROW */}
          <div className="space-y-2 min-w-0 max-w-full">
            <div className="flex items-center justify-between min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 min-w-0">
                <Layers size={16} className="text-primary shrink-0" />
                <span className="truncate">Active & Installed Connectors ({enabledConnectors.length})</span>
              </h3>
            </div>

            <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 pb-1 pt-1 min-w-0 max-w-full">
              {enabledConnectors.map((id) => {
                const item = catalogById.get(id);
                if (!item) return null;
                const Icon = item.icon;
                return (
                  <div
                    key={id}
                    onClick={() => toggleConnector(id)}
                    className="flex flex-col items-center justify-center gap-1.5 p-2 rounded-2xl border border-border/70 bg-muted/30 hover:bg-muted/70 transition-all cursor-pointer group w-full sm:w-20 min-w-0 text-center"
                    title={`Click to disable ${item.name}`}
                  >
                    <div className={cn("w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex items-center justify-center font-bold shadow-2xs group-hover:scale-105 transition-transform shrink-0", item.iconBg)}>
                      <Icon size={20} />
                    </div>
                    <span className="text-[10px] font-semibold text-foreground truncate w-full">{item.name}</span>
                  </div>
                );
              })}
              <div className="flex flex-col items-center justify-center gap-1 p-2 rounded-2xl border border-dashed border-border bg-muted/10 w-full sm:w-20 min-h-[72px] sm:h-20 min-w-0 text-muted-foreground text-center">
                <span className="text-xs font-bold font-mono">+{CONNECTOR_CATALOG.length - enabledConnectors.length}</span>
                <span className="text-[9px] truncate w-full">available</span>
              </div>
            </div>
          </div>

          {/* CATEGORY FILTER BAR */}
          <div
            data-testid="plugins-category-filters"
            role="tablist"
            aria-label="Filter plugins by category"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            {CATEGORY_TABS.map((tab) => {
              const active = selectedCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(tab.id)}
                  className={cn(
                    'shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold border active:scale-95 transition-all cursor-pointer',
                    active
                      ? 'bg-[#000000] text-[#FFFFFF] border-[#000000] dark:bg-[#FFFFFF] dark:text-[#000000] dark:border-[#FFFFFF] shadow-xs'
                      : 'bg-muted/30 text-muted-foreground border-border/60 hover:bg-muted/70 hover:text-foreground'
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* POPULAR CONNECTORS & PLUGINS SECTION */}
          <div className="space-y-3 min-w-0 max-w-full">
            <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground truncate">
              {selectedCategory === 'all'
                ? 'Available & Connected Plugins'
                : `${CATEGORY_TABS.find((t) => t.id === selectedCategory)?.label ?? 'Filtered'} Plugins (${filteredCatalog.length})`}
            </h3>

            {filteredCatalog.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border/70 bg-muted/15 p-6 text-center text-xs text-muted-foreground">
                No plugins match your current search or filter.
              </div>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3 min-w-0 max-w-full">
              {filteredCatalog.map((item) => {
                const isEnabled = enabledConnectors.includes(item.id);
                const isConnected = isItemConnected(item);
                const Icon = item.icon;

                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-start justify-between gap-2.5 p-3 sm:p-3.5 rounded-2xl border transition-all duration-200 min-w-0 max-w-full overflow-hidden",
                      isEnabled 
                        ? "border-primary/30 dark:border-white/20 bg-primary/5 dark:bg-white/[0.06] shadow-xs" 
                        : "border-border/60 dark:border-white/[0.08] bg-muted/20 hover:bg-muted/50 hover:border-border"
                    )}
                  >
                    <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <div className={cn("w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex items-center justify-center shrink-0 shadow-2xs mt-0.5", item.iconBg)}>
                        <Icon size={20} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <h4 className="font-semibold text-xs sm:text-sm text-foreground truncate">{item.name}</h4>
                          {isConnected ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-500 text-[9.5px] font-semibold border border-emerald-500/30 shrink-0">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              Connected
                            </span>
                          ) : item.isWorkspaceAuth && !workspaceConnected ? (
                            <span className="px-1.5 py-0.2 rounded-full bg-muted text-muted-foreground text-[9.5px] font-medium border border-border/60 shrink-0">
                              Requires Auth
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.2 rounded-full bg-muted text-muted-foreground text-[9.5px] font-medium border border-border/60 shrink-0">
                              Available
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug mt-0.5 line-clamp-2">{item.desc}</p>
                        {item.permissions && item.permissions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 mt-1.5">
                            {item.permissions.map((perm) => (
                              <span
                                key={perm}
                                className="px-1.5 py-0.5 rounded-md bg-muted/70 text-[9.5px] font-medium text-muted-foreground border border-border/50"
                              >
                                {perm}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 pt-0.5">
                      {item.isWorkspaceAuth && !workspaceConnected ? (
                        <button
                          onClick={handleConnectGoogleWorkspace}
                          className="p-2 rounded-xl bg-muted border border-border text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors cursor-pointer"
                          title="Connect Google Workspace to enable"
                          aria-label={`Connect Google Workspace to enable ${item.name}`}
                        >
                          <Lock size={16} />
                        </button>
                      ) : (
                        <button
                          onClick={() => toggleConnector(item.id)}
                          className={cn(
                            "px-2.5 sm:px-3 py-1.5 rounded-xl font-semibold text-[11px] sm:text-xs flex items-center gap-1 sm:gap-1.5 active:scale-95 transition-all cursor-pointer shadow-2xs shrink-0",
                            isEnabled 
                              ? "bg-primary text-primary-foreground hover:opacity-90" 
                              : "bg-muted border border-border/80 text-foreground hover:bg-muted/80"
                          )}
                        >
                          {isEnabled ? (
                            <>
                              <Check size={14} strokeWidth={2.4} className="deku-icon-pop shrink-0" />
                              <span>Enabled</span>
                            </>
                          ) : (
                            <>
                              <Plus size={14} className="shrink-0" />
                              <span>Install</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        </div>

        {/* Search Bar at Bottom */}
        <div className="p-3 sm:p-4 border-t border-border/60 bg-muted/20 shrink-0 min-w-0 max-w-full">
          <div className="relative max-w-2xl mx-auto min-w-0">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" size={18} />
            <input
              type="text"
              placeholder="Search connectors, plugins, or workspace tools..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full text-xs pl-10 pr-4 py-2.5 sm:py-3 bg-card border border-border/80 dark:border-white/[0.10] rounded-2xl text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-foreground/40 focus:ring-2 focus:ring-foreground/10 transition-all box-border"
            />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
