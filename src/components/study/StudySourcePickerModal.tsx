import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Cloud,
  FileText,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import type { ActiveConnector } from '@/lib/activeConnectors';
import type { StudySelectedSource } from '@/lib/toolRegistry';
import { getFirebaseAuthorizationHeader } from '@/lib/firebaseAuthorization';
import { auth, getInMemoryGoogleOAuthToken } from '@/lib/firebase';

interface StudySourceItem {
  id: string;
  name: string;
  connectorId: 'local' | 'drive' | 'docs' | 'onedrive' | 'dropbox' | 'notion';
  connectorName: string;
  mimeType: string;
  sizeBytes?: number;
  modifiedTime?: string;
  accountEmail?: string | null;
}

interface StudySourcePickerModalProps {
  open: boolean;
  onClose: () => void;
  activeStudyConnectors: ActiveConnector[];
  selectedSource: StudySelectedSource | null;
  onSourceLoaded: (source: StudySelectedSource) => void;
  onOpenSettingsConnectors?: () => void;
}

const ACCEPTED_LOCAL_EXTENSIONS =
  '.pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,image/png,image/jpeg,image/webp';

async function buildStudyHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const authHeader = await getFirebaseAuthorizationHeader();
  if (authHeader) headers['Authorization'] = authHeader;
  const googleToken = getInMemoryGoogleOAuthToken();
  if (googleToken) headers['x-google-authorization'] = `Bearer ${googleToken}`;
  if (auth?.currentUser?.email) headers['x-user-email'] = auth.currentUser.email;
  return headers;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to read local file.'));
    reader.readAsDataURL(file);
  });
}

export function StudySourcePickerModal({
  open,
  onClose,
  activeStudyConnectors,
  selectedSource,
  onSourceLoaded,
  onOpenSettingsConnectors,
}: StudySourcePickerModalProps) {
  const [activeTab, setActiveTab] = useState<'local' | string>('local');
  const [searchQuery, setSearchQuery] = useState('');
  const [sources, setSources] = useState<StudySourceItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [requiresReconnect, setRequiresReconnect] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reset tab if previously chosen connector became disconnected
  useEffect(() => {
    if (activeTab !== 'local' && !activeStudyConnectors.some((c) => c.id === activeTab)) {
      setActiveTab('local');
    }
  }, [activeTab, activeStudyConnectors]);

  const fetchConnectorSources = useCallback(
    async (connectorId: string, query: string) => {
      if (connectorId === 'local') return;
      setLoadingList(true);
      setErrorMessage(null);
      setRequiresReconnect(false);
      try {
        const headers = await buildStudyHeaders();
        const res = await fetch('/api/study/sources', {
          method: 'POST',
          headers,
          body: JSON.stringify({ connectorId, query: query.trim() || undefined }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          setSources([]);
          setErrorMessage(data?.error || 'Could not list files from this connector.');
          setRequiresReconnect(Boolean(data?.requiresReconnect));
          return;
        }
        setSources(Array.isArray(data.sources) ? data.sources : []);
      } catch (err: any) {
        setSources([]);
        setErrorMessage(err?.message || 'Failed to query the selected connector.');
      } finally {
        setLoadingList(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open || activeTab === 'local') return;
    void fetchConnectorSources(activeTab, searchQuery);
  }, [open, activeTab, fetchConnectorSources]);

  const handleSelectRemoteSource = async (item: StudySourceItem) => {
    setReadingId(item.id);
    setErrorMessage(null);
    setRequiresReconnect(false);
    try {
      const headers = await buildStudyHeaders();
      const res = await fetch('/api/study/read-source', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          connectorId: item.connectorId,
          sourceId: item.id,
          sourceName: item.name,
          mimeType: item.mimeType,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMessage(data?.error || `Could not read "${item.name}".`);
        setRequiresReconnect(Boolean(data?.requiresReconnect));
        return;
      }

      onSourceLoaded({
        id: data.source?.id || item.id,
        name: data.source?.name || item.name,
        connectorId: item.connectorId,
        connectorName: data.source?.connectorName || item.connectorName,
        mimeType: data.source?.mimeType || item.mimeType,
        pageCount: data.pageCount,
        sizeBytes: data.source?.sizeBytes || item.sizeBytes,
        accountEmail: data.source?.accountEmail || item.accountEmail,
        extractedText: data.extractedText,
        pdfBase64: data.pdfBase64,
        imageBase64: data.imageBase64,
        characterCount: data.characterCount,
        loadedAt: data.readAt || new Date().toISOString(),
        readable: true,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || `Failed to load "${item.name}".`);
    } finally {
      setReadingId(null);
    }
  };

  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 12 * 1024 * 1024) {
      setErrorMessage('File exceeds the 12 MB Study Mode limit.');
      return;
    }

    setReadingId('local_upload');
    setErrorMessage(null);
    setRequiresReconnect(false);

    try {
      const base64 = await fileToBase64(file);
      const headers = await buildStudyHeaders();
      const res = await fetch('/api/study/read-source', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          connectorId: 'local',
          sourceName: file.name,
          mimeType: file.type || 'application/octet-stream',
          localFileBase64: base64,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMessage(data?.error || `Could not extract readable content from "${file.name}".`);
        return;
      }

      onSourceLoaded({
        id: data.source?.id || `local_${Date.now()}`,
        name: data.source?.name || file.name,
        connectorId: 'local',
        connectorName: 'Local Upload',
        mimeType: data.source?.mimeType || file.type || 'application/pdf',
        pageCount: data.pageCount,
        sizeBytes: file.size,
        extractedText: data.extractedText,
        pdfBase64: data.pdfBase64,
        imageBase64: data.imageBase64,
        characterCount: data.characterCount,
        loadedAt: data.readAt || new Date().toISOString(),
        readable: true,
      });
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || `Failed to process "${file.name}".`);
    } finally {
      setReadingId(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Select Study Source"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-[24px] border border-zinc-200 bg-white text-zinc-900 shadow-2xl dark:border-white/10 dark:bg-[#1C1D20] dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-5 py-4 dark:border-white/10">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-sky-400">
              <BookOpen className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[15.5px] font-semibold">Select Study Source</h2>
              <p className="text-[12px] text-zinc-500 dark:text-zinc-400">
                Strict isolation: Study Mode only reads your single chosen document or image.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Study source picker"
            className="shrink-0 rounded-full p-2 text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Active Connector Tabs (Local + ONLY active connected Study connectors) */}
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto border-b border-zinc-200 px-4 py-2.5 dark:border-white/10">
          <button
            type="button"
            onClick={() => {
              setActiveTab('local');
              setErrorMessage(null);
            }}
            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors ${
              activeTab === 'local'
                ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]'
            }`}
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            <span>Local Upload</span>
          </button>

          {activeStudyConnectors.map((conn) => (
            <button
              key={conn.id}
              type="button"
              onClick={() => {
                setActiveTab(conn.id);
                setErrorMessage(null);
              }}
              className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors ${
                activeTab === conn.id
                  ? 'bg-indigo-600 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-white/[0.07] dark:text-zinc-200 dark:hover:bg-white/[0.12]'
              }`}
            ><span>
              <Cloud className="h-3.5 w-3.5 shrink-0" />
              {conn.name}
            </span></button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {errorMessage && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-300/60 bg-rose-50 px-3.5 py-2.5 text-[12.5px] text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                <span>{errorMessage}</span>
              </div>
              {requiresReconnect && onOpenSettingsConnectors && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSettingsConnectors();
                  }}
                  className="shrink-0 whitespace-nowrap rounded-lg bg-rose-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-rose-700"
                >
                  Reconnect
                </button>
              )}
            </div>
          )}

          {activeTab === 'local' ? (
            <div className="flex flex-col gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPTED_LOCAL_EXTENSIONS}
                onChange={handleLocalFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={readingId === 'local_upload'}
                onClick={() => fileInputRef.current?.click()}
                className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 px-6 py-9 text-center transition-colors hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-white/15 dark:bg-white/[0.03] dark:hover:border-sky-400/50 dark:hover:bg-sky-500/5"
              >
                {readingId === 'local_upload' ? (
                  <Loader2 className="h-8 w-8 animate-spin text-indigo-500" />
                ) : (
                  <Upload className="h-8 w-8 text-indigo-500 dark:text-sky-400" />
                )}
                <div className="text-[14.5px] font-semibold">
                  {readingId === 'local_upload'
                    ? 'Reading study material...'
                    : 'Upload PDF, DOCX, TXT, Markdown, or Image'}
                </div>
                <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
                  Max 12 MB • Documents, notes, textbook pages &amp; diagrams analyzed in strict isolation
                </div>
              </button>

              {activeStudyConnectors.length === 0 && onOpenSettingsConnectors && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-[12.5px] dark:border-white/10 dark:bg-white/[0.04]">
                  <span className="min-w-0 flex-1 text-zinc-600 dark:text-zinc-300">
                    Connect Google Drive, Docs, OneDrive, Dropbox, or Notion to study cloud files directly.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettingsConnectors();
                    }}
                    className="inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-[12px] font-semibold text-white hover:bg-zinc-800 dark:bg-white dark:text-zinc-900"
                  >
                    <Settings className="h-3.5 w-3.5 shrink-0" />
                    <span>Connectors</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Search bar for active connector */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        void fetchConnectorSources(activeTab, searchQuery);
                      }
                    }}
                    placeholder="Search documents in this connector..."
                    className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-[13.5px] outline-none focus:border-indigo-500 dark:border-white/10 dark:bg-white/[0.06]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void fetchConnectorSources(activeTab, searchQuery)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200"
                  title="Refresh list"
                >
                  <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {loadingList ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[13.5px] text-zinc-500 dark:text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading files from connected account...
                </div>
              ) : sources.length === 0 ? (
                <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-8 text-center text-[13px] text-zinc-500 dark:border-white/10 dark:bg-white/[0.03] dark:text-zinc-400">
                  No readable PDF, Docs, DOCX, TXT, or Notion pages matched in this connector.
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {sources.map((item) => {
                    const isSelectedItem = selectedSource?.id === item.id && selectedSource?.connectorId === item.connectorId;
                    const isReading = readingId === item.id;
                    const isPdfItem = item.mimeType === 'application/pdf' || item.name.toLowerCase().endsWith('.pdf');
                    const isImgItem = item.mimeType.startsWith('image/');

                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={Boolean(readingId)}
                        onClick={() => void handleSelectRemoteSource(item)}
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-all ${
                          isSelectedItem
                            ? 'border-indigo-500/50 bg-indigo-50/70 dark:border-sky-400/40 dark:bg-sky-500/10'
                            : 'border-zinc-200/80 bg-white hover:bg-zinc-50 dark:border-white/10 dark:bg-white/[0.03] dark:hover:bg-white/[0.07]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          {isPdfItem ? (
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-[10px] font-extrabold text-rose-500">
                              PDF
                            </span>
                          ) : isImgItem ? (
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-500">
                              <ImageIcon className="h-4 w-4" />
                            </span>
                          ) : (
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-500">
                              <FileText className="h-4 w-4" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold">{item.name}</div>
                            <div className="truncate text-[11.5px] text-zinc-500 dark:text-zinc-400">
                              {item.connectorName}
                              {item.accountEmail ? ` • ${item.accountEmail}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0">
                          {isReading ? (
                            <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                          ) : isSelectedItem ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
