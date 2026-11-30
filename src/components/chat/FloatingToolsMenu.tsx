import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Check } from 'lucide-react';
import { CHAT_TOOL_REGISTRY, type ChatToolId, type ChatToolRuntimeState } from '@/lib/toolRegistry';

interface FloatingToolsMenuProps {
  open: boolean;
  onClose: () => void;
  activeToolId: ChatToolId | null;
  thinkingEnabled: boolean;
  deepResearchEnabled: boolean;
  studyModeEnabled: boolean;
  toolStates?: Record<ChatToolId, ChatToolRuntimeState>;
  onSelectTool: (toolId: ChatToolId) => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Custom recognizable icons matching the ChatGPT-inspired Floating Tools Menu reference
 * with crisp blue/purple/teal accents on the dark charcoal floating surface.
 */
export function ToolMenuIcon({ toolId }: { toolId: ChatToolId }) {
  switch (toolId) {
    case 'create_image':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <rect x="2.5" y="3.5" width="19" height="17" rx="4" fill="#38BDF8" />
            <path d="M2.5 16.5L8.2 11.2C8.9 10.5 10 10.5 10.7 11.2L15.2 15.6L17.4 13.5C18.1 12.9 19.1 12.9 19.7 13.5L21.5 15.2V16.5C21.5 18.7 19.7 20.5 17.5 20.5H6.5C4.3 20.5 2.5 18.7 2.5 16.5Z" fill="#FCD34D" />
            <circle cx="15.8" cy="8.5" r="2.1" fill="#FEF9C3" />
          </svg>
        </span>
      );
    case 'sketch':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <path
              d="M3.5 16.5C5.2 11.2 8.2 6.8 10.4 7.4C12.3 8 8.9 15.5 11.3 16.2C13.6 16.9 16.2 9.4 18.3 10.4C19.8 11.1 18.6 15.6 20.8 16"
              stroke="currentColor"
              strokeWidth="2.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      );
    case 'thinking':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <path
              d="M9.5 18.5H14.5M10.5 21H13.5M12 5.5C8.96 5.5 6.5 7.96 6.5 11C6.5 13.02 7.59 14.78 9.22 15.73C9.64 15.98 9.9 16.43 9.95 16.92L10 17.5H14L14.05 16.92C14.1 16.43 14.36 15.98 14.78 15.73C16.41 14.78 17.5 13.02 17.5 11C17.5 7.96 15.04 5.5 12 5.5Z"
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M12 2.2V3.3M5.3 4.8L6.1 5.6M18.7 4.8L17.9 5.6M2.8 11H4M20 11H21.2" stroke="#A78BFA" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </span>
      );
    case 'deep_research':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <path d="M4.2 12.1L15.7 5.8C16.4 5.4 17.3 5.7 17.7 6.4L19.4 9.5C19.8 10.2 19.5 11.1 18.8 11.5L7.3 17.8C6.6 18.2 5.7 17.9 5.3 17.2L3.6 14.1C3.2 13.4 3.5 12.5 4.2 12.1Z" fill="#38BDF8" />
            <path d="M14.6 6.4L18.2 12.1" stroke="#0EA5E9" strokeWidth="1.6" />
            <path d="M11.6 15.4L9 20.5M11.6 15.4L14.8 20.5M11.6 15.4V20.5" stroke="#60A5FA" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        </span>
      );
    case 'study':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <path d="M3 6.5C3 5.4 3.9 4.5 5 4.5H9.5C10.9 4.5 12 5.6 12 7V19C12 17.9 11.1 17 10 17H5C3.9 17 3 16.1 3 15V6.5Z" fill="#FCA5A5" />
            <path d="M21 6.5C21 5.4 20.1 4.5 19 4.5H14.5C13.1 4.5 12 5.6 12 7V19C12 17.9 12.9 17 14 17H19C20.1 17 21 16.1 21 15V6.5Z" fill="#FED7AA" />
            <path d="M12 7V19" stroke="#EA580C" strokeWidth="1.5" strokeLinecap="round" />
            <path d="M5.5 8H9.5M5.5 11H9.5M14.5 8H18.5M14.5 11H18.5" stroke="#9A3412" strokeWidth="1.35" strokeLinecap="round" opacity="0.6" />
          </svg>
        </span>
      );
    case 'game_studio':
      return (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
          <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" aria-hidden="true">
            <rect x="2.5" y="4.5" width="19" height="15" rx="4.5" fill="#14B8A6" />
            <rect x="5" y="6.8" width="14" height="7.5" rx="2" fill="#CCFBF1" />
            <path d="M6.5 13.5L9.5 10.4L12 12.7L14.6 9.8L17.5 13.5H6.5Z" fill="#0D9488" />
            <path d="M7.2 16.8H9.2M8.2 15.8V17.8" stroke="#F0FDFA" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="15.5" cy="16.8" r="0.95" fill="#F0FDFA" />
            <circle cx="17.8" cy="16.1" r="0.95" fill="#A5F3FC" />
          </svg>
        </span>
      );
  }
}

export function FloatingToolsMenu({
  open,
  onClose,
  activeToolId,
  thinkingEnabled,
  deepResearchEnabled,
  studyModeEnabled,
  toolStates,
  onSelectTool,
  anchorRef,
}: FloatingToolsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchMovedRef = useRef(false);
  const lastTapAtRef = useRef(0);

  // Close on Escape or outside pointer down
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open, onClose, anchorRef]);

  const isSelected = (id: ChatToolId): boolean => {
    if (id === 'thinking') return thinkingEnabled || activeToolId === 'thinking';
    if (id === 'deep_research') return deepResearchEnabled || activeToolId === 'deep_research';
    if (id === 'study') return studyModeEnabled || activeToolId === 'study';
    return activeToolId === id;
  };

  const handleTrigger = (toolId: ChatToolId) => {
    const now = Date.now();
    if (now - lastTapAtRef.current < 260) return;
    lastTapAtRef.current = now;
    onSelectTool(toolId);
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={menuRef}
          role="menu"
          aria-label="Chat Tools Menu"
          data-testid="floating-tools-menu"
          initial={{ opacity: 0, y: 10, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="absolute bottom-[calc(100%+10px)] left-0 z-[80] w-[264px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[24px] border border-zinc-200/80 bg-[#202124] p-1.5 text-white shadow-[0_18px_48px_rgba(0,0,0,0.42)] backdrop-blur-xl dark:border-white/10 dark:bg-[#202124]"
          style={{
            marginBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
        >
          <div className="flex flex-col gap-0.5">
            {CHAT_TOOL_REGISTRY.map((tool) => {
              const selected = isSelected(tool.id);
              const runtime = toolStates?.[tool.id];
              const isRunning = runtime?.status === 'running';

              return (
                <button
                  key={tool.id}
                  type="button"
                  role="menuitem"
                  data-testid={`tool-menu-item-${tool.id}`}
                  aria-pressed={selected}
                  onTouchStart={(e) => {
                    const touch = e.touches[0];
                    if (touch) {
                      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
                      touchMovedRef.current = false;
                    }
                  }}
                  onTouchMove={(e) => {
                    const touch = e.touches[0];
                    const start = touchStartRef.current;
                    if (touch && start) {
                      const dx = Math.abs(touch.clientX - start.x);
                      const dy = Math.abs(touch.clientY - start.y);
                      if (dx > 8 || dy > 8) {
                        touchMovedRef.current = true;
                      }
                    }
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (touchMovedRef.current) {
                      touchMovedRef.current = false;
                      return;
                    }
                    handleTrigger(tool.id);
                  }}
                  className={`group flex w-full items-center justify-between gap-3 rounded-[16px] px-3.5 py-2.5 text-left transition-all duration-150 active:scale-[0.985] ${
                    selected
                      ? 'bg-white/[0.13] text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
                      : 'text-white/92 hover:bg-white/[0.08] active:bg-white/[0.14]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-3.5">
                    <ToolMenuIcon toolId={tool.id} />
                    <span className="truncate text-[15.5px] font-semibold tracking-[-0.01em] text-white">
                      {tool.label}
                    </span>
                  </span>

                  <span className="flex shrink-0 items-center gap-1.5">
                    {isRunning && (
                      <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" title="Running" />
                    )}
                    {selected && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-indigo-500/25 text-indigo-300">
                        <Check className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
