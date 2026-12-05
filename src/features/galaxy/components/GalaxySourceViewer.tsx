import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { splitGalaxySource } from '../lib/galaxyPreviewDocument';

type GalaxySourceTab = 'markup' | 'css' | 'full';

interface GalaxySourceViewerProps {
  /** The original, unmodified component source. */
  source: string;
  className?: string;
}

const TABS: Array<{ id: GalaxySourceTab; label: string }> = [
  { id: 'markup', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'full', label: 'Full source' },
];

/**
 * Source code viewer for a Galaxy component.
 *
 * Shows the original file exactly as it ships in the library, split into its
 * markup and stylesheet, highlighted with the app's existing Shiki setup so it
 * follows the light/dark theme automatically.
 */
export function GalaxySourceViewer({ source, className }: GalaxySourceViewerProps) {
  const [tab, setTab] = useState<GalaxySourceTab>('full');
  const [highlighted, setHighlighted] = useState<Record<GalaxySourceTab, string>>({
    markup: '',
    css: '',
    full: '',
  });
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const parts = useMemo(() => splitGalaxySource(source), [source]);

  useEffect(() => {
    let cancelled = false;
    async function highlight() {
      try {
        const { highlightDualThemeCode } = await import('@/lib/shikiHighlighter');
        const [markup, css, full] = await Promise.all([
          highlightDualThemeCode(parts.markup, 'html'),
          highlightDualThemeCode(parts.css, 'css'),
          highlightDualThemeCode(source, 'html'),
        ]);
        if (cancelled) return;
        setHighlighted({ markup: markup ?? '', css: css ?? '', full: full ?? '' });
      } catch {
        if (cancelled) return;
        setHighlighted({ markup: '', css: '', full: '' });
      }
    }
    void highlight();
    return () => {
      cancelled = true;
    };
  }, [parts.markup, parts.css, source]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    []
  );

  const handleCopy = async () => {
    const text = tab === 'markup' ? parts.markup : tab === 'css' ? parts.css : source;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Source copied to clipboard');
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const code = highlighted[tab];

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div className="flex items-center justify-between gap-2 border-b border-border/70 pb-2">
        <div className="flex items-center gap-1.5">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-pressed={tab === entry.id}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === entry.id
                  ? 'bg-black/[0.06] text-foreground dark:bg-white/[0.12]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? (
            <Check size={14} aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>

      <div className="manus-shiki-code mt-2 min-h-0 flex-1 overflow-auto rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.04]">
        {code ? (
          <div
            className="font-mono text-[12px] leading-relaxed [&_pre]:m-0 [&_pre]:overflow-visible [&_pre]:bg-transparent [&_pre]:p-0 [&_code]:bg-transparent"
            dangerouslySetInnerHTML={{ __html: code }}
          />
        ) : (
          <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-foreground">
            {tab === 'markup' ? parts.markup : tab === 'css' ? parts.css : source}
          </pre>
        )}
      </div>
    </div>
  );
}
