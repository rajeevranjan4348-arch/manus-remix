import React from 'react';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import {
  ArrowLeft,
  Plug,
  Check,
  Layers,
  Settings,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { CONNECTOR_CATALOG } from '../connectors/ConnectorsStorePanel';
import { isConnectorVisibleOnHome, type ActiveConnector } from '@/lib/activeConnectors';
import { PLUS_MENU_FEATURES } from '@/lib/plusMenuPlugins';

const BUILTIN_FEATURE_IDS = new Set<string>(
  PLUS_MENU_FEATURES.map((feature) => feature.id.toLowerCase())
);

export interface ConnectorsPopupMenuProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  activeConnectors: string[];
  activeConnectorRecords?: ActiveConnector[];
  onlyActive?: boolean;
  sideOffset?: number;
  onToggleConnector: (id: string) => void;
  onOpenStore: () => void;
  onOpenConfigModal?: (connectorId: string) => void;
  onBack?: () => void;
  children?: React.ReactNode;
}

/**
 * Dedicated Connectors interface — strictly separated from PlusMenu built-in Features.
 * Never displays Create Image, Sketch, Thinking, Deep Research, Study, or Game Studio.
 */
export function ConnectorsPopupMenu({
  isOpen,
  onOpenChange,
  activeConnectors,
  activeConnectorRecords,
  onlyActive = false,
  sideOffset = 10,
  onToggleConnector,
  onOpenStore,
  onOpenConfigModal,
  onBack,
  children,
}: ConnectorsPopupMenuProps) {
  const openedAtRef = React.useRef<number>(0);

  React.useEffect(() => {
    if (isOpen) {
      openedAtRef.current = Date.now();
    }
  }, [isOpen]);

  const verifiedActiveRecords = React.useMemo(
    () =>
      (activeConnectorRecords || []).filter((record) => {
        if (!isConnectorVisibleOnHome(record)) return false;
        const normalized = record.id.toLowerCase().replace(/^google_/, '');
        return !BUILTIN_FEATURE_IDS.has(normalized);
      }),
    [activeConnectorRecords]
  );

  const visibleItems = React.useMemo(() => {
    const pureCatalog = CONNECTOR_CATALOG.filter(
      (item) => !BUILTIN_FEATURE_IDS.has(item.id.toLowerCase())
    );
    if (!onlyActive) return pureCatalog;
    const activeIds = new Set<string>([
      ...activeConnectors.map((id) => id.toLowerCase()),
      ...verifiedActiveRecords.map((r) => r.id.toLowerCase()),
    ]);
    return pureCatalog.filter((item) => {
      const normalized = item.id.toLowerCase().replace(/^google_/, '');
      return activeIds.has(item.id.toLowerCase()) || activeIds.has(normalized);
    });
  }, [onlyActive, activeConnectors, verifiedActiveRecords]);

  const handleOpenStoreClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onOpenChange(false);
    onOpenStore();
  };

  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      {children ? (
        <PopoverAnchor asChild>
          {children}
        </PopoverAnchor>
      ) : (
        <PopoverAnchor asChild>
          <span className="inline-block w-0 h-0 opacity-0 pointer-events-none" aria-hidden="true" />
        </PopoverAnchor>
      )}
      <PopoverContent
        side="top"
        align="start"
        sideOffset={sideOffset}
        collisionPadding={12}
        avoidCollisions={true}
        sticky="always"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => {
          if (Date.now() - openedAtRef.current < 160) {
            e.preventDefault();
          }
        }}
        onInteractOutside={(e) => {
          if (Date.now() - openedAtRef.current < 160) {
            e.preventDefault();
          }
        }}
        onEscapeKeyDown={(e) => {
          e.stopPropagation();
        }}
        data-testid="connectors-popup-menu"
        className="w-[min(20.5rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] p-2 rounded-[28px] border border-[#E0E0E0] dark:border-[#333333] bg-[#FFFFFF] dark:bg-[#171717] text-[#000000] dark:text-[#FFFFFF] shadow-2xl overflow-hidden z-[80]"
      >
        <div className="px-2.5 py-2 border-b border-[#E0E0E0] dark:border-[#333333] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {onBack && (
              <button
                type="button"
                data-testid="connectors-popup-back-button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onBack();
                }}
                className="group manus-touch-target w-8 h-8 rounded-full flex items-center justify-center text-[#555555] dark:text-[#B5B5B5] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-white/[0.08] active:scale-95 transition-colors cursor-pointer shrink-0"
                title="Back"
                aria-label="Back"
              >
                <ArrowLeft size={18} strokeWidth={2.1} className="deku-icon-back" />
              </button>
            )}
            <span className="font-bold text-sm text-[#000000] dark:text-[#FFFFFF] flex items-center gap-1.5 whitespace-nowrap">
              <Plug size={18} className="text-[#000000] dark:text-[#FFFFFF] shrink-0" />
              <span>{onlyActive ? 'Active Connectors' : 'Connectors'}</span>
            </span>
          </div>
          <button
            type="button"
            data-testid="connectors-manage-button"
            onClick={handleOpenStoreClick}
            className="text-[11px] font-semibold text-[#000000] dark:text-[#FFFFFF] hover:underline cursor-pointer shrink-0 px-1.5 py-0.5 rounded-md whitespace-nowrap"
          >
            Manage +
          </button>
        </div>

        <div
          data-testid="connectors-popup-list"
          className="max-h-[min(24rem,58dvh)] overflow-y-auto overscroll-y-contain touch-pan-y space-y-1 p-1 custom-scrollbar"
        >
          {visibleItems.length === 0 ? (
            <div className="px-3 py-5 text-center space-y-1.5">
              <p className="text-xs font-semibold text-[#000000] dark:text-[#FFFFFF]">
                No active connectors
              </p>
              <p className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-snug">
                Connect and enable integrations in Connectors Store to use them here.
              </p>
            </div>
          ) : (
            visibleItems.map((item) => {
              const isEnabled = activeConnectors.includes(item.id) || verifiedActiveRecords.some((r) => r.id.toLowerCase() === item.id.toLowerCase());
              const Icon = item.icon;

              return (
                <div
                  key={item.id}
                  data-testid={`connector-menu-item-${item.id}`}
                  className={cn(
                    'w-full flex items-center justify-between px-3 py-2 rounded-2xl transition-all text-left group',
                    isEnabled
                      ? 'bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF] font-semibold'
                      : 'hover:bg-[#F2F2F2] dark:hover:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]'
                  )}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleConnector(item.id);
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div
                      className={cn(
                        'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform',
                        item.iconBg
                      )}
                    >
                      <Icon size={18} />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-xs tracking-tight truncate">{item.name}</span>
                      <span className="text-[10px] text-[#777777] dark:text-[#AAAAAA] truncate leading-tight">
                        {item.desc}
                      </span>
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
                        className="group/gear p-1.5 text-[#777777] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF] hover:bg-[#F2F2F2] dark:hover:bg-[#111111] rounded-lg transition-colors cursor-pointer"
                        title={`Configure ${item.name}`}
                        aria-label={`Configure ${item.name}`}
                      >
                        <Settings size={16} className="deku-icon-gear" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleConnector(item.id);
                      }}
                      aria-label={isEnabled ? `Disable ${item.name}` : `Enable ${item.name}`}
                      className={cn(
                        'w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer',
                        isEnabled
                          ? 'border-[#000000] bg-[#000000] text-[#FFFFFF] dark:border-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000]'
                          : 'border-[#E0E0E0] dark:border-[#333333]'
                      )}
                    >
                      {isEnabled && <Check size={12} strokeWidth={3} className="deku-icon-pop" />}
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
            data-testid="open-connectors-store-button"
            onClick={handleOpenStoreClick}
            className="group w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-[#F2F2F2] dark:bg-[#111111] hover:bg-[#E0E0E0] dark:hover:bg-[#333333] text-xs font-semibold text-[#000000] dark:text-[#FFFFFF] transition-colors cursor-pointer"
          >
            <Layers size={16} className="deku-icon-interactive" />
            <span>Open Connectors Store</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { ConnectorsPopupMenu as ConnectorsMenu };
