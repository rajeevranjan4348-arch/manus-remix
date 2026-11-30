import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Image as ImageIcon, Loader2, Mic, MicOff, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { StudioReferenceImage } from '@/lib/imageStudioStore';
import { prepareReferenceImageFile } from '@/lib/imageStudioStore';
import type { StudioTemplate } from '@/lib/imageStudioCatalog';
import { triggerLightHaptic } from '@/lib/touchOptimization';

interface ImageStudioComposerProps {
  prompt: string;
  onPromptChange: (value: string) => void;
  referenceImages: StudioReferenceImage[];
  onAddReferenceImages: (images: StudioReferenceImage[]) => void;
  onRemoveReferenceImage: (id: string) => void;
  selectedTemplate: StudioTemplate | null;
  onClearTemplate: () => void;
  isGenerating: boolean;
  onGenerate: () => void;
  onCancelGeneration: () => void;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  maxReferences?: number;
}

/**
 * Floating dark capsule composer for Deku AI Image Studio.
 * Matches the mobile screenshot rhythm: image upload button, multi-reference thumbnails,
 * "Describe an image..." input, Web Speech microphone input, and animated Generate button.
 */
export function ImageStudioComposer({
  prompt,
  onPromptChange,
  referenceImages,
  onAddReferenceImages,
  onRemoveReferenceImage,
  selectedTemplate,
  onClearTemplate,
  isGenerating,
  onGenerate,
  onCancelGeneration,
  inputRef: externalInputRef,
  maxReferences = 4,
}: ImageStudioComposerProps) {
  const internalInputRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = externalInputRef || internalInputRef;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<any>(null);

  const [isListening, setIsListening] = useState(false);
  const [isProcessingUpload, setIsProcessingUpload] = useState(false);

  // Auto-resize textarea smoothly up to 4 lines without layout jank
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 112);
    el.style.height = `${Math.max(28, nextHeight)}px`;
  }, [prompt, textareaRef]);

  // Cleanup speech recognition on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
    };
  }, []);

  const canSubmit =
    !isGenerating &&
    (prompt.trim().length > 0 || Boolean(selectedTemplate) || referenceImages.length > 0);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, maxReferences - referenceImages.length);
    if (remainingSlots <= 0) {
      toast.info(`You can attach up to ${maxReferences} reference images.`);
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    setIsProcessingUpload(true);
    try {
      const prepared: StudioReferenceImage[] = [];
      for (const file of toProcess) {
        try {
          const item = await prepareReferenceImageFile(file);
          prepared.push(item);
        } catch (err: any) {
          toast.error(err?.message || `Could not attach ${file.name}`);
        }
      }
      if (prepared.length > 0) {
        onAddReferenceImages(prepared);
        triggerLightHaptic(8);
      }
    } finally {
      setIsProcessingUpload(false);
    }
  };

  const toggleVoiceInput = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      toast.error('Voice prompt input is not supported in this browser.');
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = navigator.language || 'en-US';
      recognition.continuous = false;
      recognition.interimResults = true;

      const basePrompt = prompt.trim();

      recognition.onstart = () => {
        setIsListening(true);
        triggerLightHaptic(10);
      };

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0]?.transcript || '';
        }
        const cleaned = transcript.trim();
        if (cleaned) {
          onPromptChange(basePrompt ? `${basePrompt} ${cleaned}` : cleaned);
        }
      };

      recognition.onerror = (event: any) => {
        setIsListening(false);
        if (event?.error && event.error !== 'no-speech' && event.error !== 'aborted') {
          toast.error('Microphone permission or voice capture failed.');
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      toast.error('Could not start microphone input.');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSubmit) {
        triggerLightHaptic(10);
        onGenerate();
      }
    }
  };

  const placeholderText = selectedTemplate
    ? selectedTemplate.promptPlaceholder
    : referenceImages.length > 0
      ? 'Describe how to edit or restyle your reference...'
      : 'Describe an image';

  return (
    <div
      data-testid="image-studio-composer"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 sm:px-5 pt-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] bg-gradient-to-t from-black via-black/85 to-transparent"
    >
      <div className="pointer-events-auto w-full max-w-[680px]">
        <div
          className={cn(
            'rounded-[28px] bg-[#262628]/95 backdrop-blur-xl border border-white/[0.08]',
            'shadow-[0_12px_40px_rgba(0,0,0,0.75)] transition-colors duration-150',
            isListening && 'border-white/35'
          )}
        >
          {/* Active Style Template or Reference Images Strip inside top of composer */}
          {(selectedTemplate || referenceImages.length > 0) && (
            <div className="flex items-center gap-2 overflow-x-auto px-3.5 pt-3 pb-1 scrollbar-none">
              {selectedTemplate && (
                <div className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white/[0.1] pl-1.5 pr-2.5 py-1 text-xs font-medium text-white">
                  <img
                    src={selectedTemplate.image}
                    alt={selectedTemplate.title}
                    className="h-5 w-5 rounded-full object-cover"
                  />
                  <span className="max-w-[140px] truncate">{selectedTemplate.title}</span>
                  <button
                    type="button"
                    onClick={onClearTemplate}
                    aria-label={`Remove ${selectedTemplate.title} style`}
                    className="ml-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              )}

              {referenceImages.map((refImg) => (
                <div
                  key={refImg.id}
                  data-testid="studio-reference-thumb"
                  className="relative shrink-0 h-12 w-12 rounded-xl overflow-hidden bg-black/50 ring-1 ring-white/15"
                >
                  <img
                    src={refImg.previewUrl}
                    alt={refImg.name}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveReferenceImage(refImg.id)}
                    aria-label={`Remove reference image ${refImg.name}`}
                    className="absolute top-0.5 right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/80 text-white hover:bg-black transition-colors"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}

              {referenceImages.length > 0 && (
                <span className="shrink-0 text-[11px] font-medium text-white/60 pl-1">
                  {referenceImages.length === 1 ? 'Reference edit' : `${referenceImages.length} references`}
                </span>
              )}
            </div>
          )}

          {/* Main Input Row */}
          <div className="flex items-end gap-2 px-3 py-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileChange}
              className="hidden"
              aria-label="Upload reference images"
            />

            {/* Upload Reference Photo Button */}
            <button
              type="button"
              data-testid="studio-upload-ref-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isProcessingUpload || isGenerating}
              aria-label="Upload reference image"
              title="Upload reference image for style transfer or editing"
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/85',
                'hover:bg-white/10 active:scale-95 transition-transform duration-150 touch-manipulation',
                (isProcessingUpload || isGenerating) && 'opacity-50 pointer-events-none'
              )}
            >
              {isProcessingUpload ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <ImageIcon className="h-[22px] w-[22px] stroke-[1.9]" />
              )}
            </button>

            {/* Prompt Input */}
            <textarea
              ref={textareaRef}
              data-testid="studio-prompt-input"
              rows={1}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={placeholderText}
              disabled={isGenerating}
              className={cn(
                'flex-1 resize-none bg-transparent py-2 text-[16px] leading-[1.35] text-white',
                'placeholder:text-[#9A9A9E] focus:outline-none max-h-28 overflow-y-auto'
              )}
            />

            {/* Voice Prompt Microphone Button */}
            <button
              type="button"
              data-testid="studio-mic-btn"
              onClick={toggleVoiceInput}
              disabled={isGenerating}
              aria-label={isListening ? 'Stop voice prompt' : 'Voice prompt'}
              title={isListening ? 'Stop listening' : 'Speak image description'}
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all duration-150 touch-manipulation active:scale-95',
                isListening
                  ? 'bg-red-500/20 text-red-400 ring-1 ring-red-400/50 animate-pulse'
                  : 'text-white/85 hover:bg-white/10'
              )}
            >
              {isListening ? (
                <MicOff className="h-[21px] w-[21px]" />
              ) : (
                <Mic className="h-[21px] w-[21px] stroke-[1.9]" />
              )}
            </button>

            {/* Animated Generate / Cancel Button */}
            {isGenerating ? (
              <button
                type="button"
                data-testid="studio-cancel-btn"
                onClick={() => {
                  triggerLightHaptic(8);
                  onCancelGeneration();
                }}
                aria-label="Cancel image generation"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-black active:scale-90 transition-transform duration-150 touch-manipulation"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="studio-generate-btn"
                onClick={() => {
                  if (!canSubmit) return;
                  triggerLightHaptic(10);
                  onGenerate();
                }}
                disabled={!canSubmit}
                aria-label="Generate image"
                className={cn(
                  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-all duration-200 ease-out will-change-transform touch-manipulation',
                  canSubmit
                    ? 'bg-white text-black hover:bg-white/90 active:scale-90 shadow-[0_2px_12px_rgba(255,255,255,0.22)]'
                    : 'bg-[#48484A] text-[#9A9A9E] cursor-not-allowed'
                )}
              >
                <ArrowUp className="h-5 w-5 stroke-[2.4]" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
