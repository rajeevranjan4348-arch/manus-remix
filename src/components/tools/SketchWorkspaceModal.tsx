import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Download,
  Eraser,
  ImagePlus,
  Loader2,
  Pen,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  cancelActiveCapability,
  executeCapability,
  recordGeneratedImageToHistory,
  type CapabilityProgressUpdate,
} from '@/lib/capabilityRuntime';
import {
  downloadGeneratedImage,
  prepareReferenceImageFile,
  type StudioReferenceImage,
} from '@/lib/imageStudioStore';

interface SketchWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  onSubmitSketch: (payload: { dataUrl: string; prompt: string; generatedImageUrl?: string }) => void;
}

const PEN_COLORS = [
  '#111827',
  '#2563EB',
  '#7C3AED',
  '#DC2626',
  '#059669',
  '#D97706',
];

const STROKE_SIZES = [2, 4, 7, 12];

interface GeneratedSketchOutput {
  imageDataUrl: string;
  mimeType: string;
  interpretation: string;
  refinedPrompt: string;
  model: string;
}

export default function SketchWorkspaceModal({
  open,
  onClose,
  onSubmitSketch,
}: SketchWorkspaceModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState('#111827');
  const [strokeSize, setStrokeSize] = useState(4);
  const [caption, setCaption] = useState('');
  const [hasDrawn, setHasDrawn] = useState(false);
  const [referenceImages, setReferenceImages] = useState<StudioReferenceImage[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressStatus, setProgressStatus] = useState<CapabilityProgressUpdate | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [generatedOutput, setGeneratedOutput] = useState<GeneratedSketchOutput | null>(null);

  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const historyRef = useRef<ImageData[]>([]);

  const initBlankCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    historyRef.current = [ctx.getImageData(0, 0, canvas.width, canvas.height)];
    setHasDrawn(false);
    setGeneratedOutput(null);
    setErrorMessage(null);
  };

  useEffect(() => {
    if (!open) {
      cancelActiveCapability('sketch');
      setIsGenerating(false);
      return;
    }
    const timer = setTimeout(() => {
      initBlankCanvas();
    }, 20);
    return () => clearTimeout(timer);
  }, [open]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    canvas.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;

    ctx.beginPath();
    ctx.arc(pt.x, pt.y, (tool === 'eraser' ? strokeSize * 2.2 : strokeSize) / 2, 0, Math.PI * 2);
    ctx.fillStyle = tool === 'eraser' ? '#FFFFFF' : color;
    ctx.fill();
    setHasDrawn(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const prev = lastPointRef.current;
    if (!canvas || !ctx || !prev) return;

    const pt = getCanvasPoint(e);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.strokeStyle = tool === 'eraser' ? '#FFFFFF' : color;
    ctx.lineWidth = tool === 'eraser' ? strokeSize * 2.2 : strokeSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    lastPointRef.current = null;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      historyRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (historyRef.current.length > 25) {
        historyRef.current.shift();
      }
    }
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || historyRef.current.length <= 1) return;
    historyRef.current.pop();
    const prev = historyRef.current[historyRef.current.length - 1];
    if (prev) {
      ctx.putImageData(prev, 0, 0);
      setHasDrawn(historyRef.current.length > 1);
    }
  };

  const handleReferenceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setErrorMessage(null);
    for (const file of files.slice(0, 3 - referenceImages.length)) {
      try {
        const prepared = await prepareReferenceImageFile(file);
        setReferenceImages((prev) => [...prev, prepared].slice(0, 3));
      } catch (err: any) {
        setErrorMessage(err?.message || `Could not attach reference image "${file.name}".`);
      }
    }
  };

  const handleTurnSketchIntoImage = async () => {
    const canvas = canvasRef.current;
    if (!canvas || (!hasDrawn && referenceImages.length === 0) || isGenerating) return;

    const sketchDataUrl = canvas.toDataURL('image/png');
    setIsGenerating(true);
    setErrorMessage(null);
    setGeneratedOutput(null);
    setProgressStatus({
      capabilityId: 'sketch',
      stage: 'starting',
      label: 'Understanding sketch',
      detail: 'Sending sketch to Gemini vision & image backend...',
      progress: 12,
      timestamp: new Date().toISOString(),
    });

    try {
      const result = await executeCapability<any>({
        capabilityId: 'sketch',
        stream: true,
        payload: {
          sketchDataUrl,
          prompt: caption.trim() || 'Transform this hand-drawn sketch into a polished, detailed finished artwork preserving the layout.',
          mode: 'generate_image',
          aspectRatio: '16:9',
          referenceImages: referenceImages.map((ref) => ({
            mimeType: ref.mimeType,
            data: ref.data,
          })),
        },
        onProgress: (ev) => setProgressStatus(ev),
      });

      if (result?.imageDataUrl) {
        setGeneratedOutput({
          imageDataUrl: result.imageDataUrl,
          mimeType: result.imageMimeType || 'image/png',
          interpretation: result.interpretation || 'Generated finished artwork from sketch.',
          refinedPrompt: result.refinedPrompt || caption.trim(),
          model: result.imageModel || result.model || 'gemini-3.1-flash-lite-image',
        });

        await recordGeneratedImageToHistory({
          prompt: result.refinedPrompt || caption.trim() || 'Sketch to Image',
          imageDataUrl: result.imageDataUrl,
          mimeType: result.imageMimeType || 'image/png',
          model: result.imageModel || result.model || 'gemini-3.1-flash-lite-image',
          aspectRatio: '16:9',
          caption: result.interpretation,
          referenceCount: referenceImages.length + 1,
          templateTitle: 'Sketch to Image',
        });
      } else {
        setErrorMessage('Backend did not return a generated image. Please retry.');
      }
    } catch (err: any) {
      if (err?.code !== 'CANCELLED') {
        setErrorMessage(err?.message || 'Failed to turn sketch into an image. Please retry.');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSubmit = () => {
    const canvas = canvasRef.current;
    if (!canvas || (!hasDrawn && !generatedOutput)) return;
    const dataUrl = generatedOutput?.imageDataUrl || canvas.toDataURL('image/png');
    const prompt =
      caption.trim() ||
      (generatedOutput
        ? `Here is the image generated from my sketch (${generatedOutput.interpretation}). Help me refine or use it.`
        : 'Analyze this sketch and help me with it.');
    onSubmitSketch({
      dataUrl,
      prompt,
      generatedImageUrl: generatedOutput?.imageDataUrl,
    });
    setCaption('');
    onClose();
  };

  if (!open) return null;

  const canAct = hasDrawn || referenceImages.length > 0;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Sketch Workspace"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-[24px] border border-zinc-200 bg-white text-zinc-900 shadow-2xl dark:border-white/10 dark:bg-[#1B1C20] dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={referenceInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          onChange={handleReferenceFileChange}
          className="hidden"
        />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2">
            <Pen className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className="truncate text-[15px] font-semibold">Sketch Workspace</span>
            <span className="hidden whitespace-nowrap text-[12px] text-zinc-500 dark:text-zinc-400 sm:inline">
              • Touch, mouse &amp; AI sketch-to-image
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sketch Workspace"
            className="shrink-0 rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-3.5 py-2.5 dark:border-white/10 dark:bg-white/[0.03] sm:px-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('pen')}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                tool === 'pen'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100 dark:bg-white/10 dark:text-zinc-200'
              }`}
            ><span>
              <Pen className="h-3.5 w-3.5 shrink-0" />
              Pen
            </span></button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                tool === 'eraser'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100 dark:bg-white/10 dark:text-zinc-200'
              }`}
            ><span>
              <Eraser className="h-3.5 w-3.5 shrink-0" />
              Eraser
            </span></button>
            <button
              type="button"
              onClick={() => referenceInputRef.current?.click()}
              disabled={referenceImages.length >= 3}
              title="Attach reference image"
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-[12.5px] font-semibold text-zinc-700 hover:bg-zinc-100 disabled:opacity-45 dark:border-white/10 dark:bg-white/10 dark:text-zinc-200"
            ><span>
              <ImagePlus className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              Reference{referenceImages.length > 0 ? ` (${referenceImages.length})` : ''}
            </span></button>
          </div>

          {/* Colors */}
          <div className="flex items-center gap-1.5">
            {PEN_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Color ${hex}`}
                onClick={() => {
                  setColor(hex);
                  setTool('pen');
                }}
                className={`h-6 w-6 shrink-0 rounded-full border-2 transition-transform ${
                  color === hex && tool === 'pen'
                    ? 'scale-110 border-indigo-500 ring-2 ring-indigo-500/30'
                    : 'border-zinc-300 dark:border-white/25'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>

          {/* Brush sizes + Undo + Clear */}
          <div className="flex items-center gap-1.5">
            {STROKE_SIZES.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setStrokeSize(sz)}
                aria-label={`Stroke size ${sz}`}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                  strokeSize === sz
                    ? 'border-indigo-500 bg-indigo-500/15'
                    : 'border-zinc-200 bg-white dark:border-white/10 dark:bg-white/5'
                }`}
              >
                <span
                  className="rounded-full bg-zinc-800 dark:bg-zinc-200"
                  style={{ width: Math.min(12, sz + 2), height: Math.min(12, sz + 2) }}
                />
              </button>
            ))}

            <button
              type="button"
              onClick={handleUndo}
              title="Undo"
              className="shrink-0 rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={initBlankCanvas}
              title="Clear canvas"
              className="shrink-0 rounded-lg border border-zinc-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 dark:border-white/10 dark:bg-white/5 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Attached Reference Thumbnails */}
        {referenceImages.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto border-b border-zinc-200 bg-zinc-50/70 px-4 py-2 dark:border-white/10 dark:bg-white/[0.02]">
            <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              References
            </span>
            {referenceImages.map((ref) => (
              <div
                key={ref.id}
                className="relative flex shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white p-1 pr-2 dark:border-white/10 dark:bg-white/5"
              >
                <img
                  src={ref.previewUrl}
                  alt={ref.name}
                  className="h-7 w-7 rounded-lg object-cover"
                />
                <span className="max-w-[100px] truncate text-[11.5px] font-medium">{ref.name}</span>
                <button
                  type="button"
                  onClick={() => setReferenceImages((prev) => prev.filter((item) => item.id !== ref.id))}
                  aria-label={`Remove ${ref.name}`}
                  className="ml-0.5 rounded-full p-0.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-700 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Drawing Canvas / Generated Image Result */}
        <div className="flex-1 overflow-y-auto bg-zinc-100 p-3 dark:bg-black/40">
          {errorMessage && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-300/60 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleTurnSketchIntoImage()}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-rose-700"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {isGenerating && (
            <div className="mb-2.5 flex items-center justify-between gap-3 rounded-2xl border border-indigo-400/40 bg-indigo-500/10 px-3.5 py-2.5 text-[12.5px] text-indigo-900 dark:text-indigo-200">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-500" />
                <div className="min-w-0">
                  <div className="truncate font-semibold">
                    {progressStatus?.label || 'Generating image from sketch...'}
                  </div>
                  {progressStatus?.detail && (
                    <div className="truncate text-[11.5px] opacity-80">{progressStatus.detail}</div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => cancelActiveCapability('sketch')}
                className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg border border-indigo-400/40 px-2.5 py-1 text-[11.5px] font-semibold hover:bg-indigo-500/15"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Cancel</span>
              </button>
            </div>
          )}

          <canvas
            ref={canvasRef}
            width={960}
            height={540}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="h-[260px] w-full cursor-crosshair rounded-2xl border border-zinc-300 bg-white shadow-inner sm:h-[340px]"
            style={{ touchAction: 'none' }}
          />

          {generatedOutput && (
            <div
              data-testid="sketch-generated-preview"
              className="mt-3 overflow-hidden rounded-2xl border border-indigo-400/30 bg-white dark:bg-[#1F2127]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-3.5 py-2 dark:border-white/10">
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-indigo-600 dark:text-indigo-300">
                    AI Render Ready • {generatedOutput.model}
                  </div>
                  <div className="truncate text-[11.5px] text-zinc-500 dark:text-zinc-400">
                    {generatedOutput.interpretation}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadGeneratedImage(generatedOutput.imageDataUrl, 'deku-sketch-render')}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[12px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/10 dark:text-zinc-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </button>
              </div>
              <div className="bg-black/80 p-2">
                <img
                  src={generatedOutput.imageDataUrl}
                  alt={generatedOutput.interpretation}
                  className="mx-auto max-h-[240px] rounded-xl object-contain"
                />
              </div>
            </div>
          )}
        </div>

        {/* Caption & Real AI Actions */}
        <div className="flex flex-col gap-2 border-t border-zinc-200 p-3.5 dark:border-white/10">
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canAct && !isGenerating) handleSubmit();
            }}
            placeholder="Describe what to create or analyze from this sketch..."
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[13.5px] outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-white/[0.06]"
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={!canAct || isGenerating}
              onClick={() => void handleTurnSketchIntoImage()}
              data-testid="sketch-generate-image-btn"
              className="inline-flex flex-1 shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-500/10 px-4 py-2.5 text-[13px] font-semibold text-indigo-700 transition-colors hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-45 dark:text-indigo-200 sm:flex-none"
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 shrink-0" />
              )}
              {isGenerating ? 'Rendering...' : 'Turn into Image'}
            </button>
            <button
              type="button"
              disabled={!canAct && !generatedOutput}
              onClick={handleSubmit}
              className="inline-flex flex-1 shrink-0 whitespace-nowrap items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[13px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
            >
              <Send className="h-4 w-4 shrink-0" />
              <span>Submit Sketch</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
