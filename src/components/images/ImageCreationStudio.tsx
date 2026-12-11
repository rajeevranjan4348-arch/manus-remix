import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  Download,
  RefreshCw,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useBlinkAuth } from '@blinkdotnew/react';
import { cn } from '@/lib/utils';
import { useFirebase } from '@/context/FirebaseContext';
import { triggerLightHaptic } from '@/lib/touchOptimization';
import { saveLibraryItem } from '@/lib/libraryStore';
import {
  IMAGE_TEMPLATES,
  ImageHistoryRecord,
  STUDIO_EXAMPLES,
  StudioAspectRatio,
  StudioDraft,
  StudioImageSize,
  StudioReference,
  aspectCss,
  checkImageEngineHealth,
  dataUrlToReference,
  deleteImageRecord,
  downloadDataUrl,
  fileToReference,
  generateStudioImage,
  imageFileName,
  listImageHistory,
  newId,
  resolveStudioUserId,
  saveImageRecord,
  saveToLibrary,
} from '@/lib/imageStudio';
import { ImageComposer } from './ImageComposer';
import { StudioImageCard } from './StudioImageCard';
import { ConfirmDeleteModal } from '@/components/ui/ConfirmDeleteModal';

interface SessionResult {
  id: string;
  status: 'generating' | 'done' | 'error';
  prompt: string;
  aspectRatio: StudioAspectRatio;
  imageSize: StudioImageSize;
  referenceCount: number;
  imageDataUrl?: string;
  mimeType?: string;
  model?: string;
  error?: string;
}

interface GenerateOverride {
  prompt?: string;
  aspectRatio?: StudioAspectRatio;
  imageSize?: StudioImageSize;
  references?: StudioReference[];
}

const PROGRESS_STAGES = [
  'Understanding your prompt',
  'Composing the scene',
  'Rendering pixels',
  'Adding fine details',
  'Almost there',
];
const MAX_REFERENCES = 4;

function IconAction({
  icon: Icon,
  label,
  onClick,
  danger,
}: {
  icon: any;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'flex h-8 items-center gap-1.5 rounded-full bg-black/5 dark:bg-white/10 px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-black/10 dark:hover:bg-white/20 active:scale-95 cursor-pointer',
        danger && 'text-red-600 dark:text-red-300 hover:bg-red-500/15 dark:hover:bg-red-500/20'
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

/**
 * Screen Two - dedicated AI image-generation workspace.
 * Header with back navigation, "Create an image" example grid,
 * floating composer and a real, backend-connected results area.
 */
export function ImageCreationStudio({ onBack }: { onBack: () => void }) {
  const location = useLocation();
  const { user: fbUser } = useFirebase();
  const { user: blinkUser } = useBlinkAuth();
  const userId = resolveStudioUserId(fbUser?.uid, (blinkUser as any)?.id);

  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<StudioAspectRatio>('1:1');
  const [imageSize, setImageSize] = useState<StudioImageSize>('1K');
  const [references, setReferences] = useState<StudioReference[]>([]);
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(null);
  const [results, setResults] = useState<SessionResult[]>([]);
  const [history, setHistory] = useState<ImageHistoryRecord[]>([]);
  const [engineStatus, setEngineStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [progressIndex, setProgressIndex] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const handleGenerateRef = useRef<(override?: GenerateOverride) => Promise<void>>(async () => {});

  /* Boot: pick up template / draft handed over from Screen One */
  useEffect(() => {
    const state = (location.state || null) as
      | { templateId?: string; draft?: StudioDraft }
      | null;
    const draft = state?.draft;
    if (state?.templateId) setActiveTemplateId(state.templateId);
    if (draft?.prompt) setPrompt(draft.prompt);
    if (draft?.aspectRatio) setAspect(draft.aspectRatio);
    if (draft?.references?.length) setReferences(draft.references);
    if (draft?.autoStart) {
      window.setTimeout(() => {
        void handleGenerateRef.current({
          prompt: draft.prompt || '',
          aspectRatio: draft.aspectRatio,
          references: draft.references,
        });
      }, 150);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Connection status of the real image-generation backend */
  useEffect(() => {
    let cancelled = false;
    checkImageEngineHealth().then((ok) => {
      if (!cancelled) setEngineStatus(ok ? 'online' : 'offline');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const recheckEngine = useCallback(() => {
    setEngineStatus('checking');
    checkImageEngineHealth().then((ok) => setEngineStatus(ok ? 'online' : 'offline'));
  }, []);

  /* Dedicated image history (own IndexedDB store, per user) */
  const refreshHistory = useCallback(async () => {
    try {
      const records = await listImageHistory(userId, 48);
      setHistory(records);
    } catch {
      setHistory([]);
    }
  }, [userId]);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  useEffect(
    () => () => {
      try {
        abortRef.current?.abort();
      } catch {
        // ignore
      }
    },
    []
  );

  const handleAddFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files)
        .filter((file) => file.type.startsWith('image/'))
        .slice(0, MAX_REFERENCES - references.length);
      if (list.length === 0) {
        if (references.length >= MAX_REFERENCES) {
          toast.error('You can attach up to ' + MAX_REFERENCES + ' reference images.');
        }
        return;
      }
      try {
        const converted = await Promise.all(list.map((file) => fileToReference(file, 1024, 0.85)));
        setReferences((prev) =>
          [
            ...prev,
            ...converted.map((ref) => ({
              id: newId(),
              mimeType: ref.mimeType,
              data: ref.data,
              dataUrl: ref.dataUrl,
              name: 'reference',
            })),
          ].slice(0, MAX_REFERENCES)
        );
      } catch {
        toast.error('Could not read that image. Try a different file.');
      }
    },
    [references.length]
  );

  const handleGenerate = useCallback(
    async (override?: GenerateOverride) => {
      const finalPrompt = (override?.prompt ?? prompt).trim();
      const finalAspect = override?.aspectRatio ?? aspect;
      const finalSize = override?.imageSize ?? imageSize;
      const finalRefs = override?.references ?? references;

      if (!finalPrompt && finalRefs.length === 0) {
        toast.error('Describe an image or add a reference first.');
        return;
      }
      if (abortRef.current) {
        toast.info('A generation is already in progress.');
        return;
      }

      const resultId = newId();
      const controller = new AbortController();
      abortRef.current = controller;

      setResults((prev) => [
        {
          id: resultId,
          status: 'generating',
          prompt: finalPrompt || 'Reference-based creation',
          aspectRatio: finalAspect,
          imageSize: finalSize,
          referenceCount: finalRefs.length,
        },
        ...prev,
      ]);
      setProgressIndex(0);

      const ticker = window.setInterval(() => {
        setProgressIndex((prev) => Math.min(prev + 1, PROGRESS_STAGES.length - 1));
      }, 3200);

      try {
        const result = await generateStudioImage({
          prompt:
            finalPrompt ||
            'Recreate this reference image with creative enhancements',
          aspectRatio: finalAspect,
          imageSize: finalSize,
          referenceImages: finalRefs.map((ref) => ({
            mimeType: ref.mimeType,
            data: ref.data,
          })),
          signal: controller.signal,
        });

        const record: ImageHistoryRecord = {
          id: resultId,
          userId,
          prompt: finalPrompt || 'Reference-based creation',
          aspectRatio: result.aspectRatio || finalAspect,
          imageSize: result.imageSize || finalSize,
          mimeType: result.mimeType || 'image/png',
          model: result.model,
          imageDataUrl: result.imageDataUrl,
          createdAt: Date.now(),
          templateId: activeTemplateId || undefined,
        };
        try {
          await saveImageRecord(record);
        } catch {
          // History is best-effort; the result is still shown
        }

        setResults((prev) =>
          prev.map((item) =>
            item.id === resultId
              ? {
                  ...item,
                  status: 'done',
                  imageDataUrl: result.imageDataUrl,
                  mimeType: result.mimeType,
                  model: result.model,
                }
              : item
          )
        );
        void refreshHistory();
        triggerLightHaptic(14);
      } catch (err: any) {
        if (err && err.name === 'AbortError') {
          setResults((prev) => prev.filter((item) => item.id !== resultId));
        } else {
          const message = (err && err.message) || 'Generation failed. Please try again.';
          setResults((prev) =>
            prev.map((item) =>
              item.id === resultId ? { ...item, status: 'error', error: message } : item
            )
          );
          setEngineStatus('offline');
          toast.error(message);
        }
      } finally {
        window.clearInterval(ticker);
        abortRef.current = null;
      }
    },
    [prompt, aspect, imageSize, references, userId, activeTemplateId, refreshHistory]
  );

  useEffect(() => {
    handleGenerateRef.current = handleGenerate;
  }, [handleGenerate]);

  const handleUseAsReference = useCallback((dataUrl: string) => {
    const ref = dataUrlToReference(dataUrl);
    if (!ref) {
      toast.error('This image cannot be used as a reference.');
      return;
    }
    setReferences((prev) =>
      [
        ...prev,
        { id: newId(), mimeType: ref.mimeType, data: ref.data, dataUrl, name: 'reference' },
      ].slice(0, MAX_REFERENCES)
    );
    toast.success('Added as reference. Describe your edit and generate.');
  }, []);

  const [pendingDeleteRecord, setPendingDeleteRecord] = useState<ImageHistoryRecord | null>(null);
  const [isDeletingHistory, setIsDeletingHistory] = useState(false);

  const handleDeleteHistory = useCallback(
    (recordId: string) => {
      const target = history.find((item) => item.id === recordId) || null;
      if (target) {
        setPendingDeleteRecord(target);
      }
    },
    [history]
  );

  const confirmDeleteHistory = useCallback(async () => {
    if (!pendingDeleteRecord) return;
    const recordId = pendingDeleteRecord.id;
    setIsDeletingHistory(true);
    try {
      await deleteImageRecord(recordId, userId);
    } catch {
      // best-effort
    } finally {
      setHistory((prev) => prev.filter((item) => item.id !== recordId));
      setPendingDeleteRecord(null);
      setIsDeletingHistory(false);
    }
  }, [pendingDeleteRecord, userId]);

  const isGenerating = results.some((item) => item.status === 'generating');
  const activeTemplate = IMAGE_TEMPLATES.find((t) => t.id === activeTemplateId) || null;
  const doneResults = results.filter((item) => item.status === 'done');
  const pendingResults = results.filter((item) => item.status === 'generating');
  const errorResults = results.filter((item) => item.status === 'error');

  return (
    <div className="is-screen-enter relative flex h-full flex-col bg-manus-cream dark:bg-background text-foreground transition-colors">
      <header className="relative z-10 flex h-14 shrink-0 items-center border-b border-border/60 dark:border-white/[0.06] bg-manus-cream/85 dark:bg-background/85 px-2 backdrop-blur-md">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="flex h-10 w-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="font-sans absolute left-1/2 -translate-x-1/2 text-[17px] font-semibold text-foreground">
          Images
        </h1>
        <div className="ml-auto flex items-center gap-1.5 pr-2">
          <span
            className={cn(
              'h-2 w-2 rounded-full',
              engineStatus === 'online' && 'bg-emerald-500',
              engineStatus === 'offline' && 'bg-red-500',
              engineStatus === 'checking' && 'animate-pulse bg-muted-foreground'
            )}
            aria-hidden="true"
          />
          <span className="text-[11px] text-muted-foreground">
            {engineStatus === 'online' ? 'Engine ready' : engineStatus === 'offline' ? 'Engine offline' : 'Checking'}
          </span>
        </div>
      </header>

      <div className="is-scroll flex-1 overflow-y-auto overscroll-contain px-3 pb-52 pt-1">
        <div className="px-1">
          <h2 className="font-sans text-2xl font-bold tracking-tight text-foreground">Create an image</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Start from an example, or attach a reference and describe your idea.
          </p>
        </div>

        {activeTemplate && (
          <div className="mt-3 inline-flex items-center gap-2 rounded-full bg-black/5 dark:bg-white/10 px-3 py-1.5 text-xs text-foreground">
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Style: {activeTemplate.name}</span>
            <button
              type="button"
              onClick={() => setActiveTemplateId(null)}
              aria-label="Clear style"
              className="rounded-full p-0.5 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {engineStatus === 'offline' && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Image engine unreachable. Generation is paused until the connection is restored.</span>
            <button
              type="button"
              onClick={recheckEngine}
              className="ml-auto shrink-0 font-semibold underline cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Example inspiration grid */}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {STUDIO_EXAMPLES.map((example, index) => (
            <StudioImageCard
              key={example.id}
              src={example.previewUrl}
              alt={example.name}
              label={example.name}
              sublabel={example.description}
              tint={example.tint}
              aspectClass="aspect-[4/5]"
              eager={index < 4}
              onClick={() => {
                triggerLightHaptic(8);
                setPrompt(example.prompt);
                setAspect(example.aspectRatio);
                toast.success('Loaded as inspiration. Adjust it and generate.');
              }}
            />
          ))}
        </div>

        {/* In-flight generations */}
        {pendingResults.length > 0 && (
          <section className="mt-6">
            <h3 className="font-sans mb-2 px-1 text-sm font-semibold text-foreground/85">Generating</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {pendingResults.map((item) => (
                <div
                  key={item.id}
                  className="relative overflow-hidden rounded-2xl border border-border dark:border-white/10 bg-card dark:bg-neutral-950"
                  style={{ aspectRatio: aspectCss(item.aspectRatio) }}
                >
                  <div className="is-skeleton absolute inset-0" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    aria-label="Cancel generation"
                    className="absolute right-2 top-2 rounded-full bg-black/70 p-1.5 text-white transition-transform active:scale-90 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                  <div className="absolute inset-x-0 bottom-0 p-3">
                    <div className="is-progress-track">
                      <div className="is-progress-bar" />
                    </div>
                    <p className="mt-2 text-xs text-foreground/85">
                      {PROGRESS_STAGES[progressIndex]}...
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Failed generations with retry */}
        {errorResults.length > 0 && (
          <section className="mt-6">
            <h3 className="font-sans mb-2 px-1 text-sm font-semibold text-foreground/85">Failed</h3>
            <div className="space-y-2">
              {errorResults.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-2xl border border-red-500/25 bg-red-500/5 px-3 py-3"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-500 dark:text-red-400" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs text-foreground">{item.prompt}</p>
                    <p className="mt-0.5 text-[11px] text-red-600 dark:text-red-300">{item.error}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handleGenerate({
                        prompt: item.prompt,
                        aspectRatio: item.aspectRatio,
                        imageSize: item.imageSize,
                      })
                    }
                    className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-foreground px-3 text-[11px] font-semibold text-background active:scale-95 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResults((prev) => prev.filter((r) => r.id !== item.id))}
                    aria-label="Dismiss"
                    className="shrink-0 rounded-full p-1.5 text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Session results */}
        {doneResults.length > 0 && (
          <section className="mt-6">
            <h3 className="font-sans mb-2 px-1 text-sm font-semibold text-foreground/85">Your creations</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {doneResults.map((item) => (
                <div
                  key={item.id}
                  className="is-fade-up overflow-hidden rounded-2xl border border-border dark:border-white/10 bg-card dark:bg-neutral-950"
                >
                  <div
                    className="relative w-full bg-muted dark:bg-neutral-900"
                    style={{ aspectRatio: aspectCss(item.aspectRatio) }}
                  >
                    {item.imageDataUrl && (
                      <img
                        src={item.imageDataUrl}
                        alt={item.prompt}
                        decoding="async"
                        className="absolute inset-0 h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <div className="p-2.5">
                    <p className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                      {item.prompt}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <IconAction
                        icon={Download}
                        label="Download"
                        onClick={() =>
                          item.imageDataUrl &&
                          downloadDataUrl(item.imageDataUrl, imageFileName(item.mimeType, item.id))
                        }
                      />
                      <IconAction
                        icon={RefreshCw}
                        label="Regenerate"
                        onClick={() =>
                          void handleGenerate({
                            prompt: item.prompt,
                            aspectRatio: item.aspectRatio,
                            imageSize: item.imageSize,
                          })
                        }
                      />
                      <IconAction
                        icon={Wand2}
                        label="Use as reference"
                        onClick={() => item.imageDataUrl && handleUseAsReference(item.imageDataUrl)}
                      />
                      <IconAction
                        icon={BookmarkPlus}
                        label="Save"
                        onClick={() => {
                          if (!item.imageDataUrl) return;
                          saveToLibrary(item.imageDataUrl, item.prompt);
                          toast.success('Saved to your Library.');
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Dedicated image history (separate from chat history) */}
        {history.length > 0 && (
          <section className="mt-6">
            <h3 className="font-sans mb-2 px-1 text-sm font-semibold text-foreground/85">Recent creations</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {history.map((record) => (
                <div key={record.id} className="relative overflow-hidden rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleUseAsReference(record.imageDataUrl)}
                    className="is-card block w-full overflow-hidden rounded-xl bg-muted dark:bg-neutral-900"
                    style={{ aspectRatio: aspectCss(record.aspectRatio) }}
                    aria-label="Use as reference"
                  >
                    <img
                      src={record.imageDataUrl}
                      alt={record.prompt}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <div className="absolute right-1.5 top-1.5 flex gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        downloadDataUrl(record.imageDataUrl, imageFileName(record.mimeType, record.id))
                      }
                      aria-label="Download image"
                      className="rounded-full bg-black/70 p-1.5 text-white transition-transform active:scale-90"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteHistory(record.id)}
                      aria-label="Delete image"
                      className="rounded-full bg-black/70 p-1.5 text-white transition-transform active:scale-90"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <ImageComposer
        prompt={prompt}
        onPromptChange={setPrompt}
        aspectRatio={aspect}
        onAspectRatioChange={setAspect}
        imageSize={imageSize}
        onImageSizeChange={setImageSize}
        references={references}
        onAddFiles={(files) => void handleAddFiles(files)}
        onRemoveReference={(id) =>
          setReferences((prev) => prev.filter((ref) => ref.id !== id))
        }
        onGenerate={() => void handleGenerate()}
        isGenerating={isGenerating}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDeleteRecord)}
        title="Delete image?"
        itemName={pendingDeleteRecord?.prompt?.slice(0, 60)}
        isDeleting={isDeletingHistory}
        onCancel={() => setPendingDeleteRecord(null)}
        onConfirm={confirmDeleteHistory}
        testId="image-history-delete-modal"
      />
    </div>
  );
}
