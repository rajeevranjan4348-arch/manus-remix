import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, ImagePlus, Loader2, Mic, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  StudioAspectRatio,
  StudioImageSize,
  StudioReference,
} from '@/lib/imageStudio';

const ASPECT_RATIOS: StudioAspectRatio[] = ['1:1', '3:4', '4:3', '9:16', '16:9'];
const IMAGE_SIZES: StudioImageSize[] = ['1K', '2K', '4K'];

interface ImageComposerProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  aspectRatio: StudioAspectRatio;
  onAspectRatioChange: (ratio: StudioAspectRatio) => void;
  imageSize: StudioImageSize;
  onImageSizeChange: (size: StudioImageSize) => void;
  references: StudioReference[];
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveReference: (id: string) => void;
  onGenerate: () => void;
  isGenerating: boolean;
}

function useSpeechRecognition(onTranscript: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [supported] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)
  );
  const recognitionRef = useRef<any>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const stop = useCallback(() => {
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }
    recognitionRef.current = null;
    setListening(false);
  }, []);

  const start = useCallback((): boolean => {
    if (!supported) return false;
    const Ctor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    try {
      const recognition = new Ctor();
      recognition.lang = navigator.language || 'en-IN';
      recognition.interimResults = false;
      recognition.continuous = false;
      recognition.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || '';
        if (transcript) onTranscriptRef.current(transcript);
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognition.onerror = () => {
        setListening(false);
        recognitionRef.current = null;
      };
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
      return true;
    } catch {
      return false;
    }
  }, [supported]);

  useEffect(
    () => () => {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
    },
    []
  );

  return { listening, supported, start, stop };
}

/**
 * Floating bottom composer: reference upload, prompt input, voice input,
 * aspect/quality chips and an animated generate button.
 */
export const ImageComposer = React.memo(function ImageComposer({
  prompt,
  onPromptChange,
  aspectRatio,
  onAspectRatioChange,
  imageSize,
  onImageSizeChange,
  references,
  onAddFiles,
  onRemoveReference,
  onGenerate,
  isGenerating,
}: ImageComposerProps) {
  const promptRef = useRef(prompt);
  useEffect(() => {
    promptRef.current = prompt;
  }, [prompt]);

  const { listening, supported, start, stop } = useSpeechRecognition((text) => {
    const current = promptRef.current;
    onPromptChange(current ? current + ' ' + text : text);
  });

  const handleMicClick = () => {
    if (listening) {
      stop();
      return;
    }
    const started = start();
    if (!started) {
      toast.error('Voice input is not available on this device.');
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      onAddFiles(event.target.files);
    }
    event.target.value = '';
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30">
      <div className="pointer-events-auto mx-auto w-full max-w-3xl px-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)]">
        <div className="rounded-[26px] border border-border/80 dark:border-white/10 bg-white/95 dark:bg-[#141414]/95 shadow-[0_16px_44px_rgba(0,0,0,0.14)] dark:shadow-[0_20px_54px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition-colors focus-within:border-foreground/30 dark:focus-within:border-white/20">
          {/* Aspect ratio + quality chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto px-3 pb-0.5 pt-2.5 [scrollbar-width:none]">
            {ASPECT_RATIOS.map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => onAspectRatioChange(ratio)}
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium tabular-nums transition-all active:scale-95 cursor-pointer',
                  ratio === aspectRatio
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black shadow-xs'
                    : 'bg-black/[0.06] text-neutral-600 hover:bg-black/10 hover:text-neutral-950 dark:bg-white/10 dark:text-neutral-400 dark:hover:bg-white/15 dark:hover:text-white'
                )}
              >
                {ratio}
              </button>
            ))}
            <div className="mx-1 h-4 w-px shrink-0 bg-border dark:bg-white/15" aria-hidden="true" />
            {IMAGE_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => onImageSizeChange(size)}
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium tabular-nums transition-all active:scale-95 cursor-pointer',
                  size === imageSize
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black shadow-xs'
                    : 'bg-black/[0.06] text-neutral-600 hover:bg-black/10 hover:text-neutral-950 dark:bg-white/10 dark:text-neutral-400 dark:hover:bg-white/15 dark:hover:text-white'
                )}
              >
                {size}
              </button>
            ))}
          </div>

          {/* Attached reference thumbnails */}
          {references.length > 0 && (
            <div className="flex gap-2 overflow-x-auto px-3 pt-2.5 [scrollbar-width:none]">
              {references.map((ref) => (
                <div
                  key={ref.id}
                  className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-border dark:border-white/10"
                >
                  <img src={ref.dataUrl} alt="" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => onRemoveReference(ref.id)}
                    aria-label="Remove reference image"
                    className="absolute right-1 top-1 rounded-full bg-black/80 p-0.5 text-white transition-transform active:scale-90"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Input row */}
          <div className="flex items-end gap-1.5 p-2.5">
            <label
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-neutral-600 dark:text-neutral-400 transition-colors hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white"
              title="Add reference images"
            >
              <ImagePlus className="h-5 w-5" />
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleFileChange}
              />
            </label>

            <input
              value={prompt}
              onChange={(event) => onPromptChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !isGenerating) {
                  event.preventDefault();
                  onGenerate();
                }
              }}
              placeholder="Describe an image..."
              enterKeyHint="send"
              autoComplete="off"
              aria-label="Image prompt"
              className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            />

            <button
              type="button"
              onClick={handleMicClick}
              aria-label={listening ? 'Stop voice input' : 'Start voice input'}
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer',
                listening
                  ? 'bg-red-500/20 text-red-500 dark:text-red-400'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-neutral-950 dark:hover:text-white'
              )}
            >
              {listening ? <Square className="h-4.5 w-4.5" /> : <Mic className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={onGenerate}
              disabled={isGenerating}
              aria-label="Generate image"
              className="is-generate-btn flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-950 text-white dark:bg-white dark:text-black shadow-sm hover:opacity-90 disabled:opacity-70 cursor-pointer"
            >
              {isGenerating ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <ArrowUp className={cn('h-5 w-5', prompt.trim() && 'is-arrow-nudge')} />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
