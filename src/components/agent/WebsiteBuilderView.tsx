import React from 'react';
import {
  ArrowLeft,
  Globe,
  ExternalLink,
  RefreshCw,
  Monitor,
  Smartphone,
  Check,
  Loader2,
  FolderTree,
  Download,
  Rocket,
  X,
  Send,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Timeline } from './Timeline';
import { cn } from '@/lib/utils';
import { gsap } from 'gsap';
import type { WebsiteStep } from '@/hooks/useWebsiteBuilder';
import type { ProjectPlan } from '@/lib/projectPlanning';
import type {
  DeploymentPreparation,
  ProjectFileContent,
  ProjectFileEntry,
} from '@/lib/projectWorkspace';

interface WebsiteBuilderViewProps {
  websiteName: string;
  steps: WebsiteStep[];
  status: 'running' | 'completed' | 'error';
  onReset: () => void;
  previewUrl: string;
  isLoading: boolean;
  plan?: ProjectPlan | null;
  files?: ProjectFileEntry[];
  isFilesLoading?: boolean;
  fileError?: string | null;
  isExporting?: boolean;
  deploymentPrep?: DeploymentPreparation | null;
  isPreparingDeployment?: boolean;
  repairAttempts?: number;
  onRefine?: (instruction: string) => boolean;
  onExport?: () => Promise<{ filename: string; fileCount: number; sizeBytes: number }>;
  onPrepareDeployment?: () => Promise<DeploymentPreparation>;
  onRefreshFiles?: () => Promise<ProjectFileEntry[]>;
  onReadFile?: (path: string) => Promise<ProjectFileContent>;
}

function formatBytes(value?: number): string {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function WebsiteBuilderView({
  websiteName,
  steps,
  status,
  onReset,
  previewUrl,
  isLoading,
  plan,
  files = [],
  isFilesLoading = false,
  fileError = null,
  isExporting = false,
  deploymentPrep = null,
  isPreparingDeployment = false,
  repairAttempts = 0,
  onRefine,
  onExport,
  onPrepareDeployment,
  onRefreshFiles,
  onReadFile,
}: WebsiteBuilderViewProps) {
  const [viewMode, setViewMode] = React.useState<'desktop' | 'mobile'>('desktop');
  const [projectPanel, setProjectPanel] = React.useState<'closed' | 'files' | 'deploy'>('closed');
  const [openFile, setOpenFile] = React.useState<ProjectFileContent | null>(null);
  const [fileLoading, setFileLoading] = React.useState(false);
  const [refineText, setRefineText] = React.useState('');
  const sidebarRef = React.useRef<HTMLDivElement>(null);
  const previewRef = React.useRef<HTMLDivElement>(null);
  const projectKindLabel = plan?.kindLabel?.toLowerCase() || 'project';

  React.useEffect(() => {
    const isBuilding = status === 'running' || isLoading;
    if (isBuilding) {
      window.dispatchEvent(new CustomEvent('manus_agent_generating', {
        detail: { isGenerating: true, mode: 'website', text: `Building ${projectKindLabel}...` },
      }));
    } else {
      window.dispatchEvent(new CustomEvent('manus_agent_generating', {
        detail: { isGenerating: false, mode: 'website' },
      }));
    }
  }, [status, isLoading, projectKindLabel]);

  React.useEffect(() => {
    if (sidebarRef.current) {
      const ctx = gsap.context(() => {
        gsap.fromTo(
          sidebarRef.current?.children || [],
          { x: -15, opacity: 0 },
          { x: 0, opacity: 1, stagger: 0.08, duration: 0.5, ease: 'power2.out', clearProps: 'all' },
        );
      }, sidebarRef);
      return () => ctx.revert();
    }
  }, []);

  React.useEffect(() => {
    if (previewRef.current && previewUrl) {
      const ctx = gsap.context(() => {
        gsap.fromTo(
          previewRef.current,
          { opacity: 0, scale: 0.98 },
          { opacity: 1, scale: 1, duration: 0.4, ease: 'power2.out', clearProps: 'all' },
        );
      }, previewRef);
      return () => ctx.revert();
    }
  }, [previewUrl]);

  // The URL is only set after the agent's own curl returned HTTP 200.
  const showPreview = Boolean(previewUrl) && status === 'completed';

  const openProjectPanel = async (panel: 'files' | 'deploy') => {
    setProjectPanel(panel);
    setOpenFile(null);
    if (panel === 'files' && onRefreshFiles && files.length === 0) {
      await onRefreshFiles().catch(() => []);
    }
  };

  const handleFileOpen = async (path: string) => {
    if (!onReadFile) return;
    setFileLoading(true);
    try {
      const content = await onReadFile(path);
      setOpenFile(content);
    } catch (error: any) {
      toast.error(error?.message || 'Could not open that file.');
    } finally {
      setFileLoading(false);
    }
  };

  const handleExport = async () => {
    if (!onExport) return;
    try {
      const result = await onExport();
      toast.success(`Exported ${result.filename} (${result.fileCount} files, ${formatBytes(result.sizeBytes)})`);
    } catch (error: any) {
      toast.error(error?.message || 'Project export failed.');
    }
  };

  const handlePrepareDeployment = async () => {
    if (!onPrepareDeployment) return;
    try {
      const preparation = await onPrepareDeployment();
      setProjectPanel('deploy');
      toast.success(
        preparation.blockers.length > 0
          ? 'Deployment configuration prepared. Some steps still need your input.'
          : 'Deployment configuration prepared.',
      );
    } catch (error: any) {
      toast.error(error?.message || 'Could not prepare deployment.');
    }
  };

  const handleRefine = (event: React.FormEvent) => {
    event.preventDefault();
    if (!onRefine) return;
    const text = refineText.trim();
    if (!text) return;
    const accepted = onRefine(text);
    if (accepted) {
      setRefineText('');
      toast.success('Change sent to Deku');
    }
  };

  const fileTree = React.useMemo(() => {
    const sorted = [...files].sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
    return sorted.map((entry) => ({
      ...entry,
      depth: Math.max(0, entry.path.split('/').length - 1),
    }));
  }, [files]);

  return (
    <div className="flex-1 flex flex-col h-full bg-manus-cream overflow-hidden">
      {/* Header */}
      <div className="h-14 bg-white/50 dark:bg-card/50 backdrop-blur px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={onReset}
            aria-label="Back to workspace"
            className="p-2 hover:bg-manus-soft rounded-full transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="h-4 w-px bg-border" />
          <div className="flex items-center gap-2 min-w-0">
            <Globe size={18} className="text-primary shrink-0" />
            <span className="text-sm font-medium truncate">{websiteName}</span>
            {plan ? (
              <span className="hidden sm:inline-flex items-center rounded-full border border-border bg-white/70 dark:bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {plan.stack.label}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openProjectPanel('files')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-border bg-white text-xs font-medium hover:bg-manus-soft transition-all"
            aria-label="View project files"
          >
            <FolderTree size={14} />
            <span className="hidden sm:inline">Files</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={isExporting || !files.some((file) => file.type === 'file' && file.size > 0)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-border bg-white text-xs font-medium hover:bg-manus-soft transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Export project source"
          >
            {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            <span className="hidden sm:inline">Export</span>
          </button>
          <button
            type="button"
            onClick={handlePrepareDeployment}
            disabled={isPreparingDeployment || status !== 'completed'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-border bg-white text-xs font-medium hover:bg-manus-soft transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Prepare deployment"
          >
            {isPreparingDeployment ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
            <span className="hidden sm:inline">Deploy</span>
          </button>

          {status === 'completed' && previewUrl && (
            <>
              <div className="hidden md:flex items-center gap-1 px-2 py-1 bg-white border border-border rounded-full">
                <button
                  type="button"
                  aria-label="Desktop preview"
                  aria-pressed={viewMode === 'desktop'}
                  onClick={() => setViewMode('desktop')}
                  className={cn(
                    'p-1.5 rounded-full transition-colors',
                    viewMode === 'desktop' ? 'bg-primary text-primary-foreground' : 'hover:bg-manus-soft',
                  )}
                >
                  <Monitor size={14} />
                </button>
                <button
                  type="button"
                  aria-label="Mobile preview"
                  aria-pressed={viewMode === 'mobile'}
                  onClick={() => setViewMode('mobile')}
                  className={cn(
                    'p-1.5 rounded-full transition-colors',
                    viewMode === 'mobile' ? 'bg-primary text-primary-foreground' : 'hover:bg-manus-soft',
                  )}
                >
                  <Smartphone size={14} />
                </button>
              </div>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border border-border bg-white text-xs font-medium hover:bg-manus-soft transition-all"
              >
                <ExternalLink size={14} />
                Open
              </a>
            </>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-hidden flex">
        {/* Sidebar - Timeline */}
        <div className="w-80 border-r border-border bg-white/30 backdrop-blur overflow-y-auto shrink-0">
          <div ref={sidebarRef} className="p-6 space-y-8">
            <div className="space-y-1">
              <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-widest">Build Progress</h3>
              <p className="text-xs text-muted-foreground">
                {plan ? `Step-by-step ${plan.kindLabel.toLowerCase()} creation` : 'Step-by-step project creation'}
              </p>
            </div>

            <Timeline steps={steps} />

            {status === 'running' && (
              <div className="p-4 rounded-2xl bg-primary/5 border border-primary/10">
                <div className="flex items-center gap-2">
                  <Loader2 size={14} className="text-primary animate-spin" />
                  <p className="text-xs text-primary font-medium">
                    {repairAttempts > 0 ? 'Repairing the build...' : `Building your ${projectKindLabel}...`}
                  </p>
                </div>
              </div>
            )}

            {status === 'completed' && !previewUrl && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200">
                <div className="flex items-center gap-2">
                  <Loader2 size={14} className="text-amber-600 animate-spin" />
                  <p className="text-xs text-amber-600 font-medium">Preparing preview...</p>
                </div>
              </div>
            )}

            {status === 'completed' && previewUrl && !showPreview && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200">
                <div className="flex items-center gap-2">
                  <Loader2 size={14} className="text-amber-600 animate-spin" />
                  <p className="text-xs text-amber-600 font-medium">Starting server...</p>
                </div>
              </div>
            )}

            {status === 'completed' && previewUrl && showPreview && (
              <div className="p-4 rounded-2xl bg-green-50 border border-green-200">
                <div className="flex items-center gap-2">
                  <Check size={14} className="text-green-600" />
                  <p className="text-xs text-green-600 font-medium">Project is live!</p>
                </div>
              </div>
            )}

            {status === 'error' && (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200">
                <div className="flex items-center gap-2">
                  <RefreshCw size={14} className="text-red-600" />
                  <p className="text-xs text-red-600 font-medium">Build failed. Please try again.</p>
                </div>
              </div>
            )}

            {onRefine && plan ? (
              <form onSubmit={handleRefine} className="space-y-2 pt-2 border-t border-border/60">
                <label htmlFor="deku-refine-input" className="text-[11px] font-semibold text-muted-foreground">
                  Ask Deku to change something
                </label>
                <textarea
                  id="deku-refine-input"
                  value={refineText}
                  onChange={(event) => setRefineText(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      (event.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                    }
                  }}
                  rows={2}
                  placeholder="e.g. Add a pricing section and make the navbar sticky"
                  disabled={status === 'running'}
                  className="w-full resize-none rounded-xl border border-border bg-white px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={status === 'running' || !refineText.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  <Send size={14} />
                  Send change
                </button>
              </form>
            ) : null}
          </div>
        </div>

        {/* Preview Area */}
        <div className="flex-1 bg-manus-cream p-8 overflow-hidden relative">
          <div className="h-full flex items-center justify-center">
            {!showPreview ? (
              <div className="text-center space-y-4">
                {status === 'completed' && previewUrl && !showPreview ? (
                  <>
                    <Loader2 size={48} className="mx-auto text-primary animate-spin" />
                    <p className="text-muted-foreground">Starting preview server...</p>
                    <p className="text-xs text-muted-foreground/60">This may take a few seconds</p>
                  </>
                ) : status === 'running' || isLoading ? (
                  <>
                    <Globe size={48} className="mx-auto text-muted-foreground/30" />
                    <p className="text-muted-foreground">Building {projectKindLabel}...</p>
                    <p className="text-xs text-muted-foreground/60">Preview will appear when ready</p>
                  </>
                ) : status === 'error' ? (
                  <>
                    <Globe size={48} className="mx-auto text-red-300" />
                    <p className="text-red-500">Build failed</p>
                    <p className="text-xs text-muted-foreground/60">Please try again</p>
                  </>
                ) : (
                  <>
                    <Globe size={48} className="mx-auto text-muted-foreground/20" />
                    <p className="text-muted-foreground">Preview will appear here</p>
                  </>
                )}
              </div>
            ) : (
              <div
                ref={previewRef}
                className={cn(
                  'h-full bg-white rounded-3xl shadow-2xl border border-border overflow-hidden transition-all duration-500',
                  viewMode === 'desktop' ? 'w-full' : 'w-96 max-w-full',
                )}
              >
                <div className="h-10 bg-manus-soft border-b border-border flex items-center px-4 gap-2">
                  <div className="flex gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
                    <div className="w-2.5 h-2.5 rounded-full bg-yellow-400" />
                    <div className="w-2.5 h-2.5 rounded-full bg-green-400" />
                  </div>
                  <div className="flex-1 mx-4 bg-white rounded px-3 py-1 text-xs text-muted-foreground truncate">
                    {previewUrl}
                  </div>
                </div>
                <iframe
                  src={previewUrl}
                  className="w-full h-[calc(100%-2.5rem)] border-0"
                  title="Project Preview"
                  sandbox={(() => {
                    const baseTokens = ['allow-scripts', 'allow-forms', 'allow-popups', 'allow-modals'];
                    try {
                      if (typeof window !== 'undefined') {
                        const parsed = new URL(previewUrl, window.location.href);
                        if (
                          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
                          parsed.origin !== window.location.origin
                        ) {
                          return ['allow-same-origin', ...baseTokens].join(' ');
                        }
                      }
                    } catch {
                      // Drop allow-same-origin for unparseable URLs
                    }
                    return baseTokens.join(' ');
                  })()}
                />
              </div>
            )}
          </div>

          {projectPanel !== 'closed' ? (
            <div className="absolute inset-y-0 right-0 z-20 flex w-[min(430px,100%)] flex-col border-l border-border bg-white/95 dark:bg-[#141414]/95 shadow-2xl backdrop-blur">
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProjectPanel('files')}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-xs font-medium',
                      projectPanel === 'files' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-manus-soft',
                    )}
                  >
                    Files
                  </button>
                  <button
                    type="button"
                    onClick={() => setProjectPanel('deploy')}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-xs font-medium',
                      projectPanel === 'deploy' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-manus-soft',
                    )}
                  >
                    Deploy
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setProjectPanel('closed')}
                  className="rounded-full p-1.5 hover:bg-manus-soft"
                  aria-label="Close project panel"
                >
                  <X size={16} />
                </button>
              </div>

              {projectPanel === 'files' ? (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex items-center justify-between px-4 py-2 border-b border-border/60">
                    <span className="text-[11px] text-muted-foreground">
                      {isFilesLoading ? 'Loading files...' : `${files.length} entries`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRefreshFiles?.().catch(() => [])}
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <RefreshCw size={12} className={isFilesLoading ? 'animate-spin' : ''} />
                      Refresh
                    </button>
                  </div>
                  {fileError ? (
                    <div className="flex items-start gap-2 px-4 py-3 text-xs text-amber-700">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      <span>{fileError}</span>
                    </div>
                  ) : null}
                  <div className="min-h-0 flex-1 overflow-y-auto py-1">
                    {fileTree.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={() => entry.type === 'file' && handleFileOpen(entry.path)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-manus-soft',
                          entry.type === 'directory' && 'font-medium text-foreground/80',
                        )}
                        style={{ paddingLeft: `${12 + entry.depth * 12}px` }}
                      >
                        <span className="truncate">{entry.name}</span>
                        {entry.type === 'file' ? (
                          <span className="shrink-0 text-[10px] text-muted-foreground">{formatBytes(entry.size)}</span>
                        ) : null}
                      </button>
                    ))}
                    {!isFilesLoading && files.length === 0 && !fileError ? (
                      <p className="px-4 py-6 text-center text-xs text-muted-foreground">No project files yet.</p>
                    ) : null}
                  </div>
                  {openFile ? (
                    <div className="flex min-h-0 flex-[1.2] flex-col border-t border-border">
                      <div className="flex items-center justify-between px-4 py-2">
                        <span className="truncate text-[11px] font-medium">{openFile.path}</span>
                        <button type="button" onClick={() => setOpenFile(null)} className="text-[11px] text-muted-foreground hover:text-foreground">
                          Close
                        </button>
                      </div>
                      <pre className="min-h-0 flex-1 overflow-auto bg-[#0B0B0B] px-4 py-3 text-[11px] leading-5 text-[#E8E8E8]">
                        {fileLoading ? 'Loading...' : openFile.content}
                      </pre>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                  <button
                    type="button"
                    onClick={handlePrepareDeployment}
                    disabled={isPreparingDeployment || status !== 'completed'}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
                  >
                    {isPreparingDeployment ? <Loader2 size={14} className="animate-spin" /> : <Rocket size={14} />}
                    Prepare deployment configuration
                  </button>
                  {!deploymentPrep ? (
                    <p className="text-xs leading-5 text-muted-foreground">
                      Generates provider configuration and a secrets checklist. Nothing is deployed and no paid resource is created.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Targets</p>
                        <p className="text-xs">{deploymentPrep.targets.join(', ') || '—'}</p>
                      </div>
                      {deploymentPrep.blockers.length > 0 ? (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                          <p className="mb-1 font-semibold">Needs your input</p>
                          <ul className="list-disc space-y-1 pl-4">
                            {deploymentPrep.blockers.map((blocker) => (
                              <li key={blocker}>{blocker}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Generated files</p>
                        {deploymentPrep.files.map((file) => (
                          <details key={file.path} className="rounded-xl border border-border bg-white/60 dark:bg-white/[0.03] p-2.5">
                            <summary className="cursor-pointer text-xs font-medium">{file.path}</summary>
                            <p className="mt-1 text-[11px] text-muted-foreground">{file.description}</p>
                            <pre className="mt-2 max-h-52 overflow-auto rounded-lg bg-[#0B0B0B] p-2.5 text-[10.5px] leading-5 text-[#E8E8E8]">
                              {file.content}
                            </pre>
                          </details>
                        ))}
                      </div>
                      {deploymentPrep.requiredSecrets.length > 0 ? (
                        <div className="space-y-1">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Secrets to configure</p>
                          <p className="text-xs text-muted-foreground">{deploymentPrep.requiredSecrets.join(', ')}</p>
                        </div>
                      ) : null}
                      <p className="text-[11px] text-muted-foreground">
                        Provisioned: no. Deku never claims a resource exists until the provider confirms it.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
