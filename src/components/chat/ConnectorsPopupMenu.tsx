import React from 'react';
import { 
  Popover, 
  PopoverContent, 
  PopoverTrigger 
} from '@/components/ui/popover';
import { 
  Plug, 
  Check, 
  Layers,
  Settings,
  Sparkles
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { CONNECTOR_CATALOG } from '../connectors/ConnectorsStorePanel';
import { isConnectorVisibleOnHome, type ActiveConnector } from '@/lib/activeConnectors';
import {
  CHAT_TOOL_REGISTRY,
  type ChatToolId,
  type ChatToolRuntimeState,
} from '@/lib/toolRegistry';
import { ToolMenuIcon } from './FloatingToolsMenu';

interface ConnectorsPopupMenuProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeConnectors: string[];
  activeConnectorRecords?: ActiveConnector[];
  onlyActive?: boolean;
  onToggleConnector: (id: string) => void;
  onOpenStore: () => void;
  onOpenConfigModal?: (connectorId: string) => void;
  onSelectTool?: (toolId: ChatToolId) => void;
  activeToolId?: ChatToolId | null;
  thinkingEnabled?: boolean;
  deepResearchEnabled?: boolean;
  studyModeEnabled?: boolean;
  toolStates?: Record<ChatToolId, ChatToolRuntimeState>;
  children?: React.ReactNode;
}

export function ConnectorsPopupMenu({
  isOpen,
  onOpenChange,
  activeConnectors,
  activeConnectorRecords,
  onlyActive = false,
  onToggleConnector,
  onOpenStore,
  onOpenConfigModal,
  onSelectTool,
  activeToolId = null,
  thinkingEnabled = false,
  deepResearchEnabled = false,
  studyModeEnabled = false,
  toolStates,
  children
}: ConnectorsPopupMenuProps) {
  const verifiedActiveRecords = React.useMemo(
    () => (activeConnectorRecords || []).filter(isConnectorVisibleOnHome),
    [activeConnectorRecords]
  );

  const visibleItems = React.useMemo(() => {
    if (!onlyActive) return CONNECTOR_CATALOG;
    const activeIds = new Set(verifiedActiveRecords.map((r) => r.id.toLowerCase()));
    return CONNECTOR_CATALOG.filter((item) => {
      const normalized = item.id.toLowerCase().replace(/^google_/, '');
      return activeIds.has(item.id.toLowerCase()) || activeIds.has(normalized);
    });
  }, [onlyActive, verifiedActiveRecords]);

  const isToolSelected = (id: ChatToolId): boolean => {
    if (id === 'thinking') return thinkingEnabled || activeToolId === 'thinking';
    if (id === 'deep_research') return deepResearchEnabled || activeToolId === 'deep_research';
    if (id === 'study') return studyModeEnabled || activeToolId === 'study';
    return activeToolId === id;
  };

  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      {children ? (
        <PopoverTrigger asChild>
          {children}
        </PopoverTrigger>
      ) : (
        <PopoverTrigger asChild>
          <span className="inline-block w-0 h-0 opacity-0 pointer-events-none" aria-hidden="true" />
        </PopoverTrigger>
      )}
      <PopoverContent 
        side="top" 
        align="start" 
        sideOffset={12}
        collisionPadding={12}
        data-testid="connectors-popup-menu"
        className="w-[min(18.5rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] p-2 rounded-[28px] border border-[#E0E0E0] dark:border-[#333333] bg-[#FFFFFF] dark:bg-[#171717] text-[#000000] dark:text-[#FFFFFF] shadow-2xl overflow-hidden backdrop-blur-xl z-50"
      >
        <div className="px-3 py-2 border-b border-[#E0E0E0] dark:border-[#333333] flex items-center justify-between">
          <span className="font-bold text-sm text-[#000000] dark:text-[#FFFFFF] flex items-center gap-1.5">
            <Plug size={15} className="text-[#000000] dark:text-[#FFFFFF]" />
            <span>{onSelectTool ? 'Tools & Connectors' : onlyActive ? 'Active Connectors' : 'Connectors'}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenStore();
            }}
            className="text-[11px] font-semibold text-[#000000] dark:text-[#FFFFFF] hover:underline cursor-pointer"
          >
            Manage +
          </button>
        </div>

        <div className="max-h-[min(26rem,62dvh)] overflow-y-auto space-y-1 p-1 custom-scrollbar">
          {/* Built-in AI Tools available to every user */}
          {onSelectTool && (
            <div
              role="group"
              aria-label="Tools"
              data-testid="connectors-tools-section"
              className="space-y-0.5 pb-2 mb-1.5 border-b border-[#E0E0E0] dark:border-[#2E2E2E]"
            >
              <div className="px-2.5 pt-1 pb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#777777] dark:text-[#999999]">
                <Sparkles size={11} />
                <span>Tools</span>
              </div>
              {CHAT_TOOL_REGISTRY.map((tool) => {
                const selected = isToolSelected(tool.id);
                const runtime = toolStates?.[tool.id];
                const isRunning = runtime?.status === 'running';

                return (
                  <button
                    key={tool.id}
                    type="button"
                    role="menuitem"
                    data-testid={`tool-menu-item-${tool.id}`}
                    aria-pressed={selected}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectTool(tool.id);
                      onOpenChange(false);
                    }}
                    className={cn(
                      "group w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-2xl text-left transition-all duration-150 active:scale-[0.985] cursor-pointer",
                      selected
                        ? "bg-[#F2F2F2] dark:bg-white/[0.12] text-[#000000] dark:text-[#FFFFFF] font-semibold"
                        : "text-[#000000] dark:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.08]"
                    )}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ToolMenuIcon toolId={tool.id} />
                      <span className="flex flex-col min-w-0">
                        <span className="text-[13.5px] font-semibold tracking-tight truncate">
                          {tool.label}
                        </span>
                        <span className="text-[10px] text-[#777777] dark:text-[#AAAAAA] truncate leading-tight">
                          {tool.description}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {isRunning && (
                        <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" title="Running" />
                      )}
                      {selected && (
                        <span className="w-5 h-5 rounded-full bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] flex items-center justify-center shrink-0">
                          <Check size={11} strokeWidth={3} />
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Connectors Section */}
          {onSelectTool && (
            <div className="px-2.5 pt-0.5 pb-0.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#777777] dark:text-[#999999]">
              <Plug size={11} />
              <span>{onlyActive ? 'Active Connectors' : 'Connectors'}</span>
            </div>
          )}

          {visibleItems.length === 0 ? (
            <div className="px-3 py-4 text-center space-y-1.5">
              <p className="text-xs font-semibold text-[#000000] dark:text-[#FFFFFF]">
                No active connectors
              </p>
              <p className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-snug">
                Connect and enable integrations in Settings → Connectors to use them here.
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const isEnabled = onlyActive ? true : activeConnectors.includes(item.id);
              const Icon = item.icon;

              return (
                <div
                  key={item.id}
                  className={cn(
                    "w-full flex items-center justify-between px-3 py-2 rounded-2xl transition-all text-left group",
                    isEnabled 
                      ? "bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF] font-semibold" 
                      : "hover:bg-[#F2F2F2] dark:hover:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]"
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onToggleConnector(item.id);
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className={cn("w-8 h-8 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform", item.iconBg)}>
                      <Icon size={16} />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-xs tracking-tight truncate">{item.name}</span>
                      <span className="text-[10px] text-[#777777] dark:text-[#AAAAAA] truncate leading-tight">{item.desc}</span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0 ml-1">
                    {onOpenConfigModal && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenChange(false);
                          onOpenConfigModal(item.id);
                        }}
                        className="p-1 text-[#777777] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#111111] rounded-lg transition-colors cursor-pointer"
                        title={`Configure ${item.name}`}
                      >
                        <Settings size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onToggleConnector(item.id)}
                      className={cn(
                        "w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer",
                        isEnabled ? "border-[#000000] bg-[#000000] text-[#FFFFFF] dark:border-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000]" : "border-[#E0E0E0] dark:border-[#333333]"
                      )}
                    >
                      {isEnabled && <Check size={11} strokeWidth={3} />}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Link */}
        <div className="pt-2 mt-1 border-t border-[#E0E0E0] dark:border-[#333333]">
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenStore();
            }}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-[#F2F2F2] dark:bg-[#111111] hover:bg-[#E0E0E0] dark:hover:bg-[#333333] text-xs font-semibold text-[#000000] dark:text-[#FFFFFF] transition-colors cursor-pointer"
          >
            <Layers size={14} />
            <span>Open Connectors Store</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
