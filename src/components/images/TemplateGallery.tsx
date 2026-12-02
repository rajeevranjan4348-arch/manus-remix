import React, { useState } from 'react';
import { ArrowLeft, Sparkles } from 'lucide-react';
import {
  IMAGE_TEMPLATES,
  ImageTemplate,
  StudioAspectRatio,
  StudioDraft,
  StudioImageSize,
  StudioReference,
} from '@/lib/imageStudio';
import { triggerLightHaptic } from '@/lib/touchOptimization';
import { StudioImageCard } from './StudioImageCard';
import { ImageComposer } from './ImageComposer';

interface TemplateGalleryProps {
  onBack: () => void;
  onOpenTemplate: (template: ImageTemplate, draft: StudioDraft) => void;
  onComposeDraft: (draft: StudioDraft) => void;
}

/**
 * Screen One - premium creative template discovery.
 * Responsive two-column masonry grid of image-first style cards.
 */
export function TemplateGallery({ onBack, onOpenTemplate, onComposeDraft }: TemplateGalleryProps) {
  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<StudioAspectRatio>('1:1');
  const [imageSize, setImageSize] = useState<StudioImageSize>('1K');
  const [references, setReferences] = useState<StudioReference[]>([]);

  const handleAddFiles = (files: FileList | File[]) => {
    // Converted asynchronously on the creation screen; here we just hand off raw files.
    onComposeDraft({ prompt, aspectRatio: aspect, autoStart: false });
  };

  return (
    <div className="is-screen-enter relative flex h-full flex-col bg-manus-cream dark:bg-background text-foreground transition-colors">
      <header className="relative z-10 flex h-14 shrink-0 items-center border-b border-border/60 dark:border-white/[0.06] bg-manus-cream/85 dark:bg-background/85 px-2 backdrop-blur-md">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="flex h-11 w-11 items-center justify-center rounded-full text-foreground transition-all hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="font-sans absolute left-1/2 -translate-x-1/2 text-[17px] font-semibold tracking-tight text-foreground">
          Images
        </h1>
      </header>

      <div className="is-scroll flex-1 overflow-y-auto overscroll-contain px-3 pb-48 pt-1">
        <div className="mb-4 flex items-end justify-between px-1">
          <div>
            <h2 className="font-sans text-2xl font-bold tracking-tight text-foreground">Explore styles</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Pick a creative style or describe anything you imagine.
            </p>
          </div>
          <Sparkles className="mb-1 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>

        <div className="columns-2 gap-3 md:columns-3 xl:columns-4">
          {IMAGE_TEMPLATES.map((template, index) => (
            <div key={template.id} className="mb-3 break-inside-avoid">
              <StudioImageCard
                src={template.previewUrl}
                alt={template.name}
                label={template.name}
                tint={template.tint}
                aspectClass={template.aspectClass}
                eager={index < 4}
                onClick={() => {
                  triggerLightHaptic(8);
                  onOpenTemplate(template, {
                    prompt: template.defaultPrompt,
                    aspectRatio: template.aspectRatio,
                  });
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <ImageComposer
        prompt={prompt}
        onPromptChange={setPrompt}
        aspectRatio={aspect}
        onAspectRatioChange={setAspect}
        imageSize={imageSize}
        onImageSizeChange={setImageSize}
        references={references}
        onAddFiles={handleAddFiles}
        onRemoveReference={(id) =>
          setReferences((prev) => prev.filter((ref) => ref.id !== id))
        }
        onGenerate={() => {
          if (!prompt.trim()) {
            onComposeDraft({ prompt: '', aspectRatio: aspect });
            return;
          }
          onComposeDraft({ prompt, aspectRatio: aspect, autoStart: true });
        }}
        isGenerating={false}
      />
    </div>
  );
}
