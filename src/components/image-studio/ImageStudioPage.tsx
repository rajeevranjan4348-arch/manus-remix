import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  BookmarkCheck,
  BookmarkPlus,
  Download,
  History,
  ImagePlus,
  LayoutGrid,
  Maximize2,
  RefreshCw,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useBlinkAuth } from '@blinkdotnew/react';
import { UiverseGeneratingLoader } from '@/components/ui/UiverseGeneratingLoader';
import { ConfirmDeleteModal } from '@/components/ui/ConfirmDeleteModal';
import { useFirebase } from '@/context/FirebaseContext';
import { cn } from '@/lib/utils';
import { saveLibraryItem } from '@/lib/libraryStore';
import {
  attachTapScrollDisambiguation,
  triggerLightHaptic,
} from '@/lib/touchOptimization';
import {
  composeStudioPrompt,
  CREATIVE_TEMPLATES,
  INSPIRATION_EXAMPLES,
  STUDIO_ASPECT_RATIOS,
  type StudioAspectRatio,
  type StudioInspirationExample,
  type StudioTemplate,
} from '@/lib/imageStudioCatalog';
import {
  deleteUserGeneratedImage,
  downloadGeneratedImage,
  listUserGeneratedImages,
  resolveStudioOwnerId,
  saveUserGeneratedImage,
  STUDIO_IMAGES_UPDATED_EVENT,
  urlToReferenceImage,
  type StudioGeneratedImage,
  type StudioReferenceImage,
} from '@/lib/imageStudioStore';
import { StudioImageCard } from './StudioImageCard';
import { ImageStudioComposer } from './ImageStudioComposer';

type StudioView = 'gallery' | 'studio' | 'creations';

interface BackendStatus {
  checked: boolean;
  available: boolean;
  message?: string;
}

interface GenerationErrorState {
  message: string;
  code?: string;
  retryable: boolean;
}

const PROGRESS_STAGES = [
  'Connecting to Gemini image engine...',
  'Composing lighting, framing, and details...',
  'Rendering high-resolution artwork...',
];

function getAspectPreviewClass(ratio: StudioAspectRatio): string {
  switch (ratio) {
    case '3:4':
      return 'aspect-[3/4] max-w-[440px]';
    case '4:3':
      return 'aspect-[4/3] max-w-[560px]';
    case '9:16':
      return 'aspect-[9/16] max-w-[340px]';
    case '16:9':
      return 'aspect-[16/9] max-w-[640px]';
    case '1:1':
    default:
      return 'aspect-square max-w-[480px]';
  }
}

export function ImageStudioPage() {
  const navigate = useNavigate();
  const { user: blinkUser } = useBlinkAuth();
  const { user: firebaseUser } = useFirebase();

  const ownerId = useMemo(
    () => resolveStudioOwnerId(firebaseUser?.uid || blinkUser?.id),
    [firebaseUser?.uid, blinkUser?.id]
  );

  // Screen One ('gallery') -> Screen Two ('studio') -> Personal History ('creations')
  const [view, setView] = useState<StudioView>('gallery');
  const [prompt, setPrompt] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState<StudioTemplate | null>(null);
  const [aspectRatio, setAspectRatio] = useState<StudioAspectRatio>('1:1');
  const [highQuality, setHighQuality] = useState(false);
  const [referenceImages, setReferenceImages] = useState<StudioReferenceImage[]>([]);

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStageIndex, setProgressStageIndex] = useState(0);
  const [generationError, setGenerationError] = useState<GenerationErrorState | null>(null);
  const [activeResult, setActiveResult] = useState<StudioGeneratedImage | null>(null);
  const [savedToLibraryIds, setSavedToLibraryIds] = useState<Set<string>>(() => new Set());
  const [lightboxImage, setLightboxImage] = useState<StudioGeneratedImage | null>(null);

  // Separate user-scoped creation history
  const [creations, setCreations] = useState<StudioGeneratedImage[]>([]);
  const [isLoadingCreations, setIsLoadingCreations] = useState(true);

  // Honest backend connection check
  const [backendStatus, setBackendStatus] = useState<BackendStatus>({
    checked: false,
    available: true,
  });

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const resultsAnchorRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastGenerationPayloadRef = useRef<{
    prompt: string;
    template: StudioTemplate | null;
    aspectRatio: StudioAspectRatio;
    highQuality: boolean;
    references: StudioReferenceImage[];
  } | null>(null);

  // Disambiguate scroll vs tap on touch devices so scrolling gallery never triggers accidental opens
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    return attachTapScrollDisambiguation(el);
  }, []);

  // Load user-scoped image creations (strictly isolated from chat history)
  const loadCreations = useCallback(async () => {
    setIsLoadingCreations(true);
    try {
      const items = await listUserGeneratedImages(ownerId);
      setCreations(items);
    } finally {
      setIsLoadingCreations(false);
    }
  }, [ownerId]);

  useEffect(() => {
    void loadCreations();
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (!detail?.ownerId || detail.ownerId === ownerId) {
        void loadCreations();
      }
    };
    window.addEventListener(STUDIO_IMAGES_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(STUDIO_IMAGES_UPDATED_EVENT, onUpdated);
  }, [loadCreations, ownerId]);

  // Verify real image generation backend availability on mount (with Netlify function fallback & transient retry)
  const checkBackendAvailability = useCallback(
    async (isCancelled: () => boolean) => {
      const endpoints = ['/api/image-generation', '/.netlify/functions/image-generation'];

      const probeOnce = async (): Promise<{
        reached: boolean;
        available: boolean;
        message?: string;
      }> => {
        for (const endpoint of endpoints) {
          try {
            const res = await fetch(endpoint, {
              method: 'GET',
              cache: 'no-store',
              headers: { Accept: 'application/json' },
            });
            const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
            if (!res.ok || !contentType.includes('application/json')) {
              continue;
            }
            const data = await res.json().catch(() => null);
            if (data && typeof data === 'object' && 'available' in data) {
              return {
                reached: true,
                available: Boolean(data.available),
                message: typeof data.message === 'string' ? data.message : undefined,
              };
            }
          } catch {
            // Try next endpoint
          }
        }
        return { reached: false, available: false };
      };

      let result = await probeOnce();
      if (!result.reached && !isCancelled()) {
        await new Promise((resolve) => window.setTimeout(resolve, 800));
        if (!isCancelled()) {
          result = await probeOnce();
        }
      }

      if (isCancelled()) return;

      if (result.reached) {
        setBackendStatus({
          checked: true,
          available: result.available,
          message: result.message,
        });
      } else {
        setBackendStatus({
          checked: true,
          available: false,
          message: 'Could not reach the image generation backend.',
        });
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    void checkBackendAvailability(() => cancelled);
    const handleOnline = () => {
      if (!cancelled) {
        void checkBackendAvailability(() => cancelled);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, [checkBackendAvailability]);

  // Self-heal transient backend probe failure when entering the studio view
  useEffect(() => {
    if (view !== 'studio' || !backendStatus.checked || backendStatus.available) return;
    let cancelled = false;
    void checkBackendAvailability(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [view, backendStatus.checked, backendStatus.available, checkBackendAvailability]);

  // Cycle progress stages while generating
  useEffect(() => {
    if (!isGenerating) {
      setProgressStageIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setProgressStageIndex((prev) => (prev + 1) % PROGRESS_STAGES.length);
    }, 2200);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  // Cleanup active request on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Split templates into 2 balanced visual masonry columns for mobile (matching Screenshot 1)
  const [leftColumnTemplates, rightColumnTemplates] = useMemo(() => {
    const left: StudioTemplate[] = [];
    const right: StudioTemplate[] = [];
    CREATIVE_TEMPLATES.forEach((tpl, index) => {
      if (index % 2 === 0) left.push(tpl);
      else right.push(tpl);
    });
    return [left, right];
  }, []);

  const handleBackNavigation = () => {
    triggerLightHaptic(8);
    if (lightboxImage) {
      setLightboxImage(null);
      return;
    }
    if (view === 'creations') {
      setView('studio');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (view === 'studio') {
      setView('gallery');
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    navigate('/');
  };

  const handleSelectTemplate = (template: StudioTemplate) => {
    triggerLightHaptic(8);
    setSelectedTemplate(template);
    setAspectRatio(template.defaultAspectRatio);
    setGenerationError(null);
    setView('studio');
    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.setTimeout(() => {
      promptInputRef.current?.focus();
    }, 180);
  };

  const handleSelectInspirationExample = (example: StudioInspirationExample) => {
    triggerLightHaptic(8);
    setSelectedTemplate(null);
    setPrompt(example.prompt);
    setAspectRatio(example.defaultAspectRatio);
    setGenerationError(null);
    setView('studio');
    window.setTimeout(() => {
      promptInputRef.current?.focus();
    }, 120);
  };

  const handleUseExampleAsReference = async (
    example: StudioInspirationExample,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    triggerLightHaptic(8);
    try {
      const refImg = await urlToReferenceImage(example.image, `${example.title}.jpg`);
      setReferenceImages((prev) => {
        if (prev.length >= 4) {
          toast.info('Maximum 4 reference images attached.');
          return prev;
        }
        return [...prev, refImg];
      });
      if (!prompt.trim()) {
        setPrompt(`Remix and customize "${example.title}" with `);
      }
      setAspectRatio(example.defaultAspectRatio);
      toast.success(`Added "${example.title}" as reference`);
      promptInputRef.current?.focus();
    } catch {
      toast.error('Could not attach reference image.');
    }
  };

  const handleAddReferenceImages = useCallback((added: StudioReferenceImage[]) => {
    setReferenceImages((prev) => [...prev, ...added].slice(0, 4));
    setView((current) => (current === 'gallery' ? 'studio' : current));
  }, []);

  const handleRemoveReferenceImage = useCallback((id: string) => {
    setReferenceImages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const executeGeneration = useCallback(
    async (payload: {
      prompt: string;
      template: StudioTemplate | null;
      aspectRatio: StudioAspectRatio;
      highQuality: boolean;
      references: StudioReferenceImage[];
    }) => {
      const composedPrompt = composeStudioPrompt(
        payload.prompt,
        payload.template,
        payload.references.length > 0
      );

      if (!composedPrompt.trim()) {
        toast.info('Describe an image or select a style template first.');
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      lastGenerationPayloadRef.current = payload;
      setView('studio');
      setGenerationError(null);
      setIsGenerating(true);

      // Scroll smoothly to results canvas so progress is immediately visible
      window.requestAnimationFrame(() => {
        resultsAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });

      try {
        const requestBody = JSON.stringify({
          prompt: composedPrompt,
          aspectRatio: payload.aspectRatio,
          imageSize: payload.highQuality ? '2K' : '1K',
          highQuality: payload.highQuality,
          strictRealGeneration: true,
          referenceImages: payload.references.map((ref) => ({
            mimeType: ref.mimeType,
            data: ref.data,
          })),
        });

        let response = await fetch('/api/image-generation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          signal: controller.signal,
          body: requestBody,
        });

        const primaryContentType = (response.headers?.get?.('content-type') || '').toLowerCase();
        if (
          (response.status === 404 || primaryContentType.includes('text/html')) &&
          !controller.signal.aborted
        ) {
          try {
            response = await fetch('/.netlify/functions/image-generation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              signal: controller.signal,
              body: requestBody,
            });
          } catch {
            // Keep primary response if fallback fetch fails
          }
        }

        const finalContentType = (response.headers?.get?.('content-type') || '').toLowerCase();
        const data = finalContentType.includes('application/json')
          ? await response.json().catch(() => ({}))
          : {};

        if (!response.ok || !data?.success || !data?.imageDataUrl) {
          const errorMessage =
            typeof data?.error === 'string' && data.error.trim()
              ? data.error.trim()
              : response.status === 503
                ? 'Image generation backend is currently unavailable. Please verify server configuration and retry.'
                : 'Image generation failed. Please try again.';

          setGenerationError({
            message: errorMessage,
            code: typeof data?.code === 'string' ? data.code : undefined,
            retryable: data?.retryable !== false,
          });
          if (data?.code === 'IMAGE_BACKEND_UNAVAILABLE') {
            setBackendStatus({ checked: true, available: false, message: errorMessage });
          }
          return;
        }

        const displayPrompt =
          payload.prompt.trim() || payload.template?.title || 'Generated image';

        const created: StudioGeneratedImage = {
          id: `studio_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          ownerId,
          prompt: composedPrompt,
          displayPrompt,
          templateId: payload.template?.id,
          templateTitle: payload.template?.title,
          aspectRatio: (data.aspectRatio as StudioAspectRatio) || payload.aspectRatio,
          imageSize: data.imageSize || (payload.highQuality ? '2K' : '1K'),
          model: data.model || 'gemini-3.1-flash-lite-image',
          provider: data.provider || 'Google Gemini',
          mimeType: data.mimeType || 'image/png',
          imageDataUrl: data.imageDataUrl,
          caption: data.caption,
          isEdited: Boolean(data.isEdited || payload.references.length > 0),
          referenceCount: payload.references.length,
          createdAt: new Date().toISOString(),
        };

        await saveUserGeneratedImage(created);
        setActiveResult(created);
        setBackendStatus({ checked: true, available: true });
        triggerLightHaptic(12);
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          toast.info('Image generation cancelled.');
          return;
        }
        setGenerationError({
          message:
            err?.message ||
            'Network error while connecting to the image generation backend. Please retry.',
          code: 'NETWORK_ERROR',
          retryable: true,
        });
      } finally {
        setIsGenerating(false);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [ownerId]
  );

  const handleGenerate = useCallback(() => {
    void executeGeneration({
      prompt,
      template: selectedTemplate,
      aspectRatio,
      highQuality,
      references: referenceImages,
    });
  }, [aspectRatio, executeGeneration, highQuality, prompt, referenceImages, selectedTemplate]);

  const handleRetryOrRegenerate = useCallback(() => {
    const payload = lastGenerationPayloadRef.current || {
      prompt,
      template: selectedTemplate,
      aspectRatio,
      highQuality,
      references: referenceImages,
    };
    void executeGeneration(payload);
  }, [aspectRatio, executeGeneration, highQuality, prompt, referenceImages, selectedTemplate]);

  const handleCancelGeneration = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsGenerating(false);
  }, []);

  const handleUseResultAsReference = async (item: StudioGeneratedImage) => {
    triggerLightHaptic(8);
    try {
      const refImg = await urlToReferenceImage(item.imageDataUrl, `${item.displayPrompt}.png`);
      setReferenceImages((prev) => [refImg, ...prev.slice(0, 3)]);
      setAspectRatio(item.aspectRatio);
      setView('studio');
      toast.success('Loaded image as reference for editing');
      window.setTimeout(() => promptInputRef.current?.focus(), 140);
    } catch {
      toast.error('Could not load image as reference.');
    }
  };

  const handleSaveToLibrary = (item: StudioGeneratedImage) => {
    saveLibraryItem({
      id: `studio-lib-${item.id}`,
      name: `${item.displayPrompt.slice(0, 48)}.${item.mimeType.includes('jpeg') ? 'jpg' : 'png'}`,
      type: 'photo',
      url: item.imageDataUrl,
      thumbnail: item.imageDataUrl,
      createdAt: item.createdAt,
      source: item.templateTitle ? `Image Studio · ${item.templateTitle}` : 'Deku Image Studio',
      description: item.displayPrompt,
    });
    setSavedToLibraryIds((prev) => new Set(prev).add(item.id));
    triggerLightHaptic(8);
    toast.success('Saved to Library');
  };

  const [pendingDeleteCreation, setPendingDeleteCreation] = useState<StudioGeneratedImage | null>(null);
  const [isDeletingCreation, setIsDeletingCreation] = useState(false);

  const handleDeleteCreation = (item: StudioGeneratedImage) => {
    setPendingDeleteCreation(item);
  };

  const confirmDeleteCreation = async () => {
    if (!pendingDeleteCreation) return;
    const item = pendingDeleteCreation;
    setIsDeletingCreation(true);
    try {
      const removed = await deleteUserGeneratedImage(ownerId, item.id);
      if (removed) {
        if (activeResult?.id === item.id) {
          setActiveResult(null);
        }
        if (lightboxImage?.id === item.id) {
          setLightboxImage(null);
        }
        triggerLightHaptic(8);
        toast.success('Image removed from Image Studio');
      }
      setPendingDeleteCreation(null);
    } finally {
      setIsDeletingCreation(false);
    }
  };

  return (
    <div
      data-testid="image-studio-page"
      className="relative flex h-full w-full flex-col bg-background text-foreground overflow-hidden select-none"
    >
      {/* Top Bar — Screen One has minimal floating circular Back + compact switcher; Screen Two / Creations have centered "Images" header */}
      {view === 'gallery' ? (
        <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-center justify-between px-3.5 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
          <button
            type="button"
            data-testid="studio-back-btn"
            onClick={handleBackNavigation}
            aria-label="Back to Deku AI"
            className="pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#242426]/90 backdrop-blur-md text-white hover:bg-[#323236] active:scale-95 transition-transform duration-150 shadow-[0_4px_16px_rgba(0,0,0,0.45)] touch-manipulation"
          >
            <ArrowLeft className="h-5 w-5 stroke-[2.2]" />
          </button>

          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              data-testid="studio-open-create-btn"
              onClick={() => {
                triggerLightHaptic(8);
                setView('studio');
                scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="flex h-10 items-center gap-1.5 rounded-full bg-[#242426]/90 backdrop-blur-md px-3.5 text-[13px] font-semibold text-white hover:bg-[#323236] active:scale-95 transition-transform duration-150 shadow-[0_4px_16px_rgba(0,0,0,0.45)] touch-manipulation"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Create</span>
            </button>

            <button
              type="button"
              data-testid="studio-open-creations-btn"
              onClick={() => {
                triggerLightHaptic(8);
                setView('creations');
                scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              aria-label="My generated images"
              className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[#242426]/90 backdrop-blur-md text-white hover:bg-[#323236] active:scale-95 transition-transform duration-150 shadow-[0_4px_16px_rgba(0,0,0,0.45)] touch-manipulation"
            ><span>
              <History className="h-[18px] w-[18px]" />
              {creations.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-black">
                  {creations.length > 99 ? '99+' : creations.length}
                </span>
              )}
            </span></button>
          </div>
        </header>
      ) : (
        <header className="sticky top-0 z-20 flex shrink-0 items-center justify-between bg-background/95 border-b border-border/40 backdrop-blur-md px-3.5 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <button
            type="button"
            data-testid="studio-back-btn"
            onClick={handleBackNavigation}
            aria-label={view === 'creations' ? 'Back to Image Studio' : 'Back to Creative Templates'}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-muted text-foreground hover:bg-muted/80 active:scale-95 transition-transform duration-150 touch-manipulation"
          >
            <ArrowLeft className="h-5 w-5 stroke-[2.2]" />
          </button>

          <h1 className="text-[18px] font-semibold tracking-[-0.015em] text-foreground">
            {view === 'creations' ? 'My Images' : 'Images'}
          </h1>

          <div className="flex items-center gap-1.5">
            {view === 'studio' ? (
              <button
                type="button"
                data-testid="studio-open-creations-btn"
                onClick={() => {
                  triggerLightHaptic(8);
                  setView('creations');
                  scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                aria-label="Open My Images"
                title="My Images"
                className="relative flex h-11 w-11 items-center justify-center rounded-full bg-[#242426] text-white hover:bg-[#323236] active:scale-95 transition-transform duration-150 touch-manipulation"
              ><span>
                <History className="h-[18px] w-[18px]" />
                {creations.length > 0 && (
                  <span className="absolute top-1.5 right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-black">
                    {creations.length > 99 ? '99+' : creations.length}
                  </span>
                )}
              </span></button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  triggerLightHaptic(8);
                  setView('gallery');
                  scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                aria-label="Browse Creative Templates"
                title="Creative Templates"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[#242426] text-white hover:bg-[#323236] active:scale-95 transition-transform duration-150 touch-manipulation"
              >
                <LayoutGrid className="h-[18px] w-[18px]" />
              </button>
            )}
          </div>
        </header>
      )}

      {/* Main Scrollable Viewport — generous bottom padding so floating composer never overlaps last cards */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto overscroll-y-contain scroll-smooth"
      >
        <div
          className={cn(
            'mx-auto w-full max-w-[1160px] px-3 sm:px-5 pb-36',
            view === 'gallery' ? 'pt-[max(0.75rem,env(safe-area-inset-top))]' : 'pt-2'
          )}
        >
          {/* SCREEN ONE — CREATIVE TEMPLATE GALLERY (2-col masonry on mobile, 3-4 col on desktop) */}
          {view === 'gallery' && (
            <section
              data-testid="image-studio-template-gallery"
              aria-label="Creative Template Gallery"
              className="animate-in fade-in duration-200 motion-reduce:animate-none"
            >
              {/* Mobile/Small Tablet Dual-Column Masonry Rhythm matching Screenshot 1 */}
              <div className="grid grid-cols-2 gap-3 sm:hidden">
                <div className="flex flex-col gap-3">
                  {leftColumnTemplates.map((template, idx) => (
                    <StudioImageCard
                      key={template.id}
                      testId={`studio-template-${template.id}`}
                      title={template.title}
                      image={template.image}
                      aspectClassName={template.cardAspect}
                      eager={idx < 2}
                      onClick={() => handleSelectTemplate(template)}
                    />
                  ))}
                </div>
                <div className="flex flex-col gap-3">
                  {rightColumnTemplates.map((template, idx) => (
                    <StudioImageCard
                      key={template.id}
                      testId={`studio-template-${template.id}`}
                      title={template.title}
                      image={template.image}
                      aspectClassName={template.cardAspect}
                      eager={idx < 2}
                      onClick={() => handleSelectTemplate(template)}
                    />
                  ))}
                </div>
              </div>

              {/* Tablet / Desktop Responsive Masonry Grid */}
              <div className="hidden sm:grid sm:grid-cols-3 lg:grid-cols-4 gap-3.5 pt-12">
                {CREATIVE_TEMPLATES.map((template, idx) => (
                  <StudioImageCard
                    key={template.id}
                    testId={`studio-template-desktop-${template.id}`}
                    title={template.title}
                    image={template.image}
                    aspectClassName="aspect-[3/3.65]"
                    eager={idx < 4}
                    onClick={() => handleSelectTemplate(template)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* SCREEN TWO — IMAGE CREATION STUDIO */}
          {view === 'studio' && (
            <section
              data-testid="image-studio-creation-screen"
              aria-label="Create an image"
              className="space-y-5 animate-in fade-in duration-200 motion-reduce:animate-none"
            >
              {/* Section Heading + Compact Aspect Ratio & Quality Controls */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-white">
                  Create an image
                </h2>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {STUDIO_ASPECT_RATIOS.map((ratio) => (
                    <button
                      key={ratio.value}
                      type="button"
                      onClick={() => {
                        triggerLightHaptic(6);
                        setAspectRatio(ratio.value);
                      }}
                      className={cn(
                        'shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation',
                        aspectRatio === ratio.value
                          ? 'bg-white text-black'
                          : 'bg-[#1C1C1E] text-white/75 hover:bg-[#2A2A2E] hover:text-white'
                      )}
                    >
                      {ratio.label}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      triggerLightHaptic(6);
                      setHighQuality((prev) => !prev);
                    }}
                    className={cn(
                      'shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation',
                      highQuality
                        ? 'bg-white text-black'
                        : 'bg-[#1C1C1E] text-white/75 hover:bg-[#2A2A2E] hover:text-white'
                    )}
                    title="Generate 2K high-detail output"
                  >
                    HD
                  </button>
                </div>
              </div>

              {/* Honest Backend Connection Warning (only shown when backend is unconfigured/unreachable) */}
              {backendStatus.checked && !backendStatus.available && !generationError && (
                <div
                  role="status"
                  className="flex items-start gap-3 rounded-2xl bg-[#1C1C1E] border border-amber-500/30 px-4 py-3 text-sm text-amber-200"
                >
                  <AlertCircle className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-white">Image backend disconnected</p>
                    <p className="text-xs text-white/70 mt-0.5">
                      {backendStatus.message ||
                        'Configure GEMINI_API_KEY on the backend to enable real AI image generation.'}
                    </p>
                  </div>
                </div>
              )}

              {/* DEDICATED RESULTS AREA (Active Generation Progress, Error + Retry, or Generated Artwork) */}
              <div ref={resultsAnchorRef} className="scroll-mt-20">
                {isGenerating && (
                  <div
                    data-testid="studio-generation-progress"
                    className="rounded-[26px] bg-[#141416] border border-white/[0.08] p-4 sm:p-5"
                  >
                    <div
                      className={cn(
                        'relative mx-auto w-full overflow-hidden rounded-[20px] bg-[#1D1D20]',
                        getAspectPreviewClass(aspectRatio)
                      )}
                    >
                      <div className="absolute inset-0 bg-gradient-to-br from-white/[0.06] via-white/[0.02] to-transparent animate-pulse motion-reduce:animate-none" />
                      <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                        <div className="mb-3 flex justify-center">
                          <UiverseGeneratingLoader />
                        </div>
                        <p className="text-[15px] font-semibold text-white">
                          {PROGRESS_STAGES[progressStageIndex]}
                        </p>
                        <p className="mt-1 text-xs text-white/55">
                          {aspectRatio} · {highQuality ? '2K HD' : 'Standard'}
                          {referenceImages.length > 0 ? ` · ${referenceImages.length} ref` : ''}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {!isGenerating && generationError && (
                  <div
                    data-testid="studio-generation-error"
                    role="alert"
                    className="rounded-[24px] bg-[#191416] border border-red-500/30 p-4 sm:p-5"
                  >
                    <div className="flex items-start gap-3">
                      <AlertCircle className="h-5 w-5 shrink-0 text-red-400 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-semibold text-white">
                          Could not generate image
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-white/75">
                          {generationError.message}
                        </p>
                        <div className="mt-3.5 flex flex-wrap items-center gap-2">
                          {generationError.retryable && (
                            <button
                              type="button"
                              data-testid="studio-retry-btn"
                              onClick={handleRetryOrRegenerate}
                              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-white/90 active:scale-95 transition-transform"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Retry</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setGenerationError(null)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-xs font-medium text-white/85 hover:bg-white/15 transition-colors"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {!isGenerating && activeResult && (
                  <div
                    data-testid="studio-generated-result"
                    className="rounded-[26px] bg-[#141416] border border-white/[0.08] p-3.5 sm:p-5 space-y-3.5"
                  >
                    <div className="relative mx-auto overflow-hidden rounded-[20px] bg-black max-w-[560px]">
                      <img
                        src={activeResult.imageDataUrl}
                        alt={activeResult.displayPrompt}
                        onClick={() => setLightboxImage(activeResult)}
                        className="w-full max-h-[68vh] object-contain cursor-zoom-in"
                      />
                      <button
                        type="button"
                        onClick={() => setLightboxImage(activeResult)}
                        aria-label="Inspect full size image"
                        className="absolute top-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white hover:bg-black/90 transition-colors"
                      >
                        <Maximize2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-[14px] font-medium text-white line-clamp-2">
                          {activeResult.displayPrompt}
                        </p>
                        <p className="mt-0.5 text-[12px] text-white/50">
                          {activeResult.aspectRatio}
                          {activeResult.templateTitle ? ` · ${activeResult.templateTitle}` : ''}
                          {activeResult.isEdited ? ' · Edited with reference' : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleRetryOrRegenerate}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#242426] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#323236] active:scale-95 transition-transform"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Regenerate</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleUseResultAsReference(activeResult)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#242426] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#323236] active:scale-95 transition-transform"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            downloadGeneratedImage(
                              activeResult.imageDataUrl,
                              activeResult.displayPrompt
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-black hover:bg-white/90 active:scale-95 transition-transform"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Download</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSaveToLibrary(activeResult)}
                          aria-label="Save to Library"
                          title="Save to Library"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#242426] text-white hover:bg-[#323236] active:scale-95 transition-transform"
                        >
                          {savedToLibraryIds.has(activeResult.id) ? (
                            <BookmarkCheck className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <BookmarkPlus className="h-4 w-4" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteCreation(activeResult)}
                          aria-label="Delete generated image"
                          title="Delete"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#242426] text-white/75 hover:bg-red-500/20 hover:text-red-400 active:scale-95 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Creative Inspiration & Example Images Grid (matching Screenshot 2) */}
              <div
                data-testid="image-studio-inspiration-grid"
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-3.5"
              >
                {INSPIRATION_EXAMPLES.map((example, idx) => (
                  <StudioImageCard
                    key={example.id}
                    testId={`studio-example-${example.id}`}
                    title={example.title}
                    image={example.image}
                    aspectClassName="aspect-[1/1.08]"
                    eager={idx < 4}
                    onClick={() => handleSelectInspirationExample(example)}
                    topRightSlot={
                      <button
                        type="button"
                        onClick={(e) => handleUseExampleAsReference(example, e)}
                        aria-label={`Use ${example.title} as reference image`}
                        title="Use as reference"
                        className="flex h-8 w-8 items-center justify-center rounded-full bg-black/65 backdrop-blur-md text-white/90 hover:bg-black/85 active:scale-90 transition-transform touch-manipulation"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                      </button>
                    }
                  />
                ))}
              </div>
            </section>
          )}

          {/* SEPARATE USER-SCOPED CREATIONS GALLERY (Isolated from Chat History) */}
          {view === 'creations' && (
            <section
              data-testid="image-studio-creations-history"
              aria-label="My generated images"
              className="space-y-4 animate-in fade-in duration-200 motion-reduce:animate-none"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-white">
                  My Creations
                </h2>
                <button
                  type="button"
                  onClick={() => setView('gallery')}
                  className="rounded-full bg-[#1C1C1E] px-3.5 py-1.5 text-xs font-semibold text-white/85 hover:bg-[#2A2A2E] transition-colors"
                >
                  Browse Templates
                </button>
              </div>

              {isLoadingCreations ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="aspect-square rounded-[22px] bg-[#161618] animate-pulse"
                    />
                  ))}
                </div>
              ) : creations.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-[26px] bg-[#121214] border border-white/[0.06] px-6 py-16 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
                    <Sparkles className="h-6 w-6 text-white/80" />
                  </div>
                  <p className="text-[16px] font-semibold text-white">No images yet</p>
                  <p className="mt-1 max-w-xs text-[13px] text-white/55">
                    Pick a creative template or describe an image below to start your personal gallery.
                  </p>
                  <button
                    type="button"
                    onClick={() => setView('gallery')}
                    className="mt-5 rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-black hover:bg-white/90 active:scale-95 transition-transform"
                  >
                    Explore Templates
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-3.5">
                  {creations.map((item) => (
                    <div
                      key={item.id}
                      className="group relative overflow-hidden rounded-[22px] bg-[#161618]"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxImage(item)}
                        className="block w-full aspect-square overflow-hidden focus:outline-none"
                      >
                        <img
                          src={item.imageDataUrl}
                          alt={item.displayPrompt}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 text-left">
                          <p className="text-[13px] font-semibold text-white line-clamp-2">
                            {item.displayPrompt}
                          </p>
                        </div>
                      </button>

                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleUseResultAsReference(item)}
                          aria-label="Edit image as reference"
                          title="Edit as reference"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white hover:bg-black transition-colors"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            downloadGeneratedImage(item.imageDataUrl, item.displayPrompt)
                          }
                          aria-label="Download image"
                          title="Download"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white hover:bg-black transition-colors"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCreation(item)}
                          aria-label="Delete image"
                          title="Delete"
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-white/85 hover:bg-red-600/80 transition-colors"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      {/* Floating Bottom Prompt Composer — accessible on all Image Studio screens */}
      <ImageStudioComposer
        prompt={prompt}
        onPromptChange={setPrompt}
        referenceImages={referenceImages}
        onAddReferenceImages={handleAddReferenceImages}
        onRemoveReferenceImage={handleRemoveReferenceImage}
        selectedTemplate={selectedTemplate}
        onClearTemplate={() => setSelectedTemplate(null)}
        isGenerating={isGenerating}
        onGenerate={handleGenerate}
        onCancelGeneration={handleCancelGeneration}
        inputRef={promptInputRef}
      />

      {/* Full-Screen Lightbox Preview Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Generated image preview"
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 backdrop-blur-md p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90dvh] w-full max-w-[820px] flex-col items-center gap-4"
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="Close preview"
              className="self-end flex h-10 w-10 items-center justify-center rounded-full bg-muted text-foreground hover:bg-muted/80 transition-colors"
            >
              <X className="h-5 w-5" />
            </button>

            <img
              src={lightboxImage.imageDataUrl}
              alt={lightboxImage.displayPrompt}
              className="max-h-[68dvh] w-auto max-w-full rounded-[20px] object-contain shadow-2xl"
            />

            <div className="flex w-full flex-col gap-3 rounded-2xl bg-[#18181B] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white line-clamp-2">
                  {lightboxImage.displayPrompt}
                </p>
                <p className="text-xs text-white/50 mt-0.5">
                  {lightboxImage.aspectRatio} · {lightboxImage.provider}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const target = lightboxImage;
                    setLightboxImage(null);
                    void handleUseResultAsReference(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#2A2A2E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#36363A]"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadGeneratedImage(
                      lightboxImage.imageDataUrl,
                      lightboxImage.displayPrompt
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-white/90"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveToLibrary(lightboxImage)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#2A2A2E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#36363A]"
                >
                  {savedToLibraryIds.has(lightboxImage.id) ? (
                    <BookmarkCheck className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" />
                  )}
                  Library
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteCreation)}
        title="Delete image?"
        itemName={pendingDeleteCreation?.displayPrompt?.slice(0, 60)}
        isDeleting={isDeletingCreation}
        onCancel={() => setPendingDeleteCreation(null)}
        onConfirm={confirmDeleteCreation}
        testId="image-studio-delete-modal"
      />
    </div>
  );
}
export default ImageStudioPage;
