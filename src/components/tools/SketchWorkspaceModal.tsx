import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Pen, RotateCcw, Send, Trash2, X } from 'lucide-react';

interface SketchWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  onSubmitSketch: (payload: { dataUrl: string; prompt: string }) => void;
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

export default function SketchWorkspaceModal({
  open,
  onClose,
  onSubmitSketch,
}: SketchWorkspaceModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<'pen' | 'eraser'>('pen');
  const [color, setColor] = useState('#111827');
  const [strokeSize, setStrokeSize] = useState(4);
  const [caption, setCaption] = useState('');
  const [hasDrawn, setHasDrawn] = useState(false);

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
  };

  useEffect(() => {
    if (!open) return;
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

  const handleSubmit = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasDrawn) return;
    const dataUrl = canvas.toDataURL('image/png');
    const prompt = caption.trim() || 'Analyze this sketch and help me with it.';
    onSubmitSketch({ dataUrl, prompt });
    setCaption('');
    onClose();
  };

  if (!open) return null;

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
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Pen className="h-4 w-4 text-indigo-500" />
            <span className="text-[15px] font-semibold">Sketch Workspace</span>
            <span className="hidden text-[12px] text-zinc-500 dark:text-zinc-400 sm:inline">
              • Touch & mouse drawing
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Sketch Workspace"
            className="rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5 dark:border-white/10 dark:bg-white/[0.03]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('pen')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                tool === 'pen'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100 dark:bg-white/10 dark:text-zinc-200'
              }`}
            >
              <Pen className="h-3.5 w-3.5" />
              Pen
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
                tool === 'eraser'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                  : 'bg-white text-zinc-700 hover:bg-zinc-100 dark:bg-white/10 dark:text-zinc-200'
              }`}
            >
              <Eraser className="h-3.5 w-3.5" />
              Eraser
            </button>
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
                className={`h-6 w-6 rounded-full border-2 transition-transform ${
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
                className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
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
              className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/5 dark:text-zinc-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={initBlankCanvas}
              title="Clear canvas"
              className="rounded-lg border border-zinc-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 dark:border-white/10 dark:bg-white/5 dark:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Drawing Canvas */}
        <div className="flex-1 overflow-hidden bg-zinc-100 p-3 dark:bg-black/40">
          <canvas
            ref={canvasRef}
            width={960}
            height={540}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="h-[320px] w-full cursor-crosshair rounded-2xl border border-zinc-300 bg-white shadow-inner sm:h-[380px]"
            style={{ touchAction: 'none' }}
          />
        </div>

        {/* Caption & Submit */}
        <div className="flex flex-col gap-2 border-t border-zinc-200 p-3.5 dark:border-white/10 sm:flex-row sm:items-center">
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hasDrawn) handleSubmit();
            }}
            placeholder="Add context for your sketch (e.g., 'Convert this UI wireframe to Tailwind')..."
            className="flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[13.5px] outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-white/[0.06]"
          />
          <button
            type="button"
            disabled={!hasDrawn}
            onClick={handleSubmit}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            Submit Sketch
          </button>
        </div>
      </div>
    </div>
  );
}
