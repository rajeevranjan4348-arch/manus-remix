import React, { useRef, useState } from 'react';
import { Camera, Image, Brain, Check, PhoneCall, Plug, MonitorUp, AudioLines } from 'lucide-react';
import { Paperclip } from 'pulsoicon-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { saveSharedFileToLibrary } from '@/lib/libraryStore';
import { validateFile } from '@/lib/fileValidation';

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
  children?: React.ReactNode;
}

/**
 * Clamp the Plus menu to the live, visible viewport.
 *
 * - 100dvh tracks the dynamic viewport: it shrinks when the Android keyboard
 *   opens (interactive-widget=resizes-content) and on orientation changes.
 * - 24px matches the Popover collisionPadding so the clamped menu can never
 *   overflow the screen even when Radix shifts it against an edge.
 * - env(safe-area-inset-bottom) keeps the last row clear of Android
 *   gesture/navigation bars once the menu is scrolled to the end.
 */
const PLUS_MENU_MAX_HEIGHT = 'min(34rem, calc(100dvh - 1.5rem))';

export function AttachmentMenu({
  onFileSelect,
  onFilesSelect,
  isThinkHarder,
  onToggleThinkHarder,
  activePlugins = ['web_search', 'code_sandbox', 'charts'],
  onTogglePlugin,
  onSendMessageToChat,
  conversationMessages,
  activeTaskId,
  onVoiceExchangeComplete,
  onOpenGoogleDrivePicker,
  onOpenConnectors,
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

  const handleCameraClick = () => {
    // Open production-ready Live Camera Preview modal with front/rear switch & snap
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
          sideOffset={12}
          collisionPadding={12}
          className="w-[min(18rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] p-2 rounded-[28px] border border-[#E0E0E0] dark:border-[#333333] bg-[#FFFFFF] dark:bg-[#171717] text-[#000000] dark:text-[#FFFFFF] shadow-2xl overflow-y-auto overscroll-contain touch-pan-y backdrop-blur-xl"
          style={{
            // Never extend beyond the visible screen: clamp to the dynamic viewport.
            maxHeight: PLUS_MENU_MAX_HEIGHT,
            // Smooth momentum scrolling on older mobile WebViews.
            WebkitOverflowScrolling: 'touch',
            // Keep the last item fully visible above Android navigation bars / safe areas.
            paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div className="flex flex-col gap-1">
            {/* Voice Call Option */}
            <button
              onClick={() => {
                setIsOpen(false);
                setIsVoiceCallOpen(true);
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <PhoneCall size={22} strokeWidth={2.4} />
              </div>
              <div className="flex flex-col">
                <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Voice call</span>
                <span className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-tight">Live interactive voice call</span>
              </div>
            </button>

            {/* Camera Option */}
            <button
              onClick={() => {
                void handleCameraClick();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                <Camera size={22} strokeWidth={2.4} />
              </div>
              <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Camera</span>
            </button>

            {/* Live Screen Share Option */}
            <button
              onClick={() => {
                setIsOpen(false);
                setIsLiveScreenShareOpen(true);
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                <MonitorUp size={22} strokeWidth={2.4} />
              </div>
              <div className="flex flex-col">
                <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Live screen share</span>
                <span className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-tight">Share your screen live with AI</span>
              </div>
            </button>

            {/* Live Audio Transcribe Option */}
            <button
              data-testid="attachment-live-transcribe-btn"
              onClick={() => {
                setIsOpen(false);
                setIsLiveTranscribeOpen(true);
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                <AudioLines size={22} strokeWidth={2.4} />
              </div>
              <div className="flex flex-col">
                <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Live transcribe</span>
                <span className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-tight">Real-time audio feed transcription</span>
              </div>
            </button>

            {/* Photos Option */}
            <button
              onClick={() => {
                setIsOpen(false);
                setTimeout(() => photosInputRef.current?.click(), 0);
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                <Image size={22} strokeWidth={2.4} />
              </div>
              <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Photos</span>
            </button>

            {/* Files Option */}
            <button
              onClick={() => {
                setIsOpen(false);
                setTimeout(() => filesInputRef.current?.click(), 0);
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform text-[#000000] dark:text-[#FFFFFF]">
                <Paperclip size={22} strokeWidth={2.4} />
              </div>
              <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Files</span>
            </button>

            {/* Connectors Option (replaced Google Drive) */}
            <button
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
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-[#F2F2F2] dark:hover:bg-[#111111] transition-colors text-left group cursor-pointer"
            >
              <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                <Plug size={22} strokeWidth={2.4} className="text-[#000000] dark:text-[#FFFFFF]" />
              </div>
              <div className="flex flex-col">
                <span className="font-semibold text-base text-[#000000] dark:text-[#FFFFFF] tracking-tight">Connectors</span>
                <span className="text-[11px] text-[#777777] dark:text-[#AAAAAA] leading-tight">Tools, Google Drive & Workspace</span>
              </div>
            </button>

            {/* Think Harder Option */}
            <button
              onClick={() => {
                onToggleThinkHarder();
                if (!isThinkHarder) {
                  toast.success('Think harder enabled: extended chain-of-thought reasoning active');
                } else {
                  toast.info('Think harder mode disabled');
                }
              }}
              className={cn(
                "w-full flex items-center justify-between px-3 py-2.5 rounded-2xl transition-colors text-left group cursor-pointer",
                isThinkHarder 
                  ? "bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]" 
                  : "hover:bg-[#F2F2F2] dark:hover:bg-[#111111]"
              )}
            >
              <div className="flex items-center gap-3.5">
                <div className={cn(
                  "w-10 h-10 rounded-full flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform",
                  isThinkHarder
                    ? "bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000]"
                    : "bg-[#F2F2F2] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF]"
                )}>
                  <Brain size={22} strokeWidth={2.4} />
                </div>
                <div className="flex flex-col">
                  <span className="font-semibold text-base tracking-tight text-[#000000] dark:text-[#FFFFFF]">
                    Think harder
                  </span>
                  <span className="text-xs text-[#777777] dark:text-[#AAAAAA]">
                    Deep chain-of-thought & step analysis
                  </span>
                </div>
              </div>
              <div className={cn(
                "w-5 h-5 rounded-full border flex items-center justify-center transition-colors",
                isThinkHarder 
                  ? "border-[#000000] bg-[#000000] text-[#FFFFFF] dark:border-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000]" 
                  : "border-[#E0E0E0] dark:border-[#333333]"
              )}>
                {isThinkHarder && <Check size={12} strokeWidth={3} />}
              </div>
            </button>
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
