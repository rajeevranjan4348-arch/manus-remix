import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  AudioLines,
  Mic,
  MonitorSpeaker,
  FileAudio,
  Play,
  Pause,
  Square,
  X,
  Copy,
  Check,
  Download,
  Send,
  Trash2,
  BookmarkPlus,
  Search,
  AlertCircle,
  Clock,
  Paperclip,
  Upload,
  Loader2,
  ArrowDownToLine,
} from 'lucide-react';
import { useReducedMotion } from 'framer-motion';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  type AudioFeedSource,
  type TranscriptSegment,
  type TranscriptionSessionStatus,
  type AudioChunkPayload,
  LiveAudioFeedCapturer,
  TRANSCRIPTION_LANGUAGES,
  WAVEFORM_BAR_COUNT,
  MAX_DIRECT_FILE_UPLOAD_BYTES,
  DEFAULT_CHUNK_DURATION_MS,
  TranscriptionClientError,
  buildPreviousContextTail,
  classifyAudioCaptureError,
  countTranscriptWords,
  formatClockTimestamp,
  formatTranscriptExport,
  mergeTranscriptSegment,
  readAudioFileAsBase64,
  requestAudioTranscription,
} from '@/lib/liveAudioTranscription';

export interface LiveAudioTranscribeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSendMessageToChat?: (text: string) => void;
  onAttachFile?: (file: File) => void;
}

const SOURCE_OPTIONS: Array<{
  id: AudioFeedSource;
  label: string;
  description: string;
}> = [
  {
    id: 'microphone',
    label: 'Microphone',
    description: 'Live voice or room audio',
  },
  {
    id: 'system',
    label: 'Tab / System Audio',
    description: 'Meetings, videos, podcasts',
  },
  {
    id: 'file',
    label: 'Audio File',
    description: 'MP3, WAV, M4A, WebM, OGG',
  },
];

export function LiveAudioTranscribeModal({
  isOpen,
  onClose,
  onSendMessageToChat,
  onAttachFile,
}: LiveAudioTranscribeModalProps) {
  const prefersReducedMotion = useReducedMotion();

  const [source, setSource] = useState<AudioFeedSource>('microphone');
  const [status, setStatus] = useState<TranscriptionSessionStatus>('idle');
  const [language, setLanguage] = useState<string>('auto');
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [waveformBars, setWaveformBars] = useState<number[]>(
    () => new Array(WAVEFORM_BAR_COUNT).fill(0.08),
  );
  const [inputLevel, setInputLevel] = useState<number>(0);
  const [pendingChunks, setPendingChunks] = useState<number>(0);

  // Device selection (microphone mode)
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // Local audio file mode
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileUrl, setSelectedFileUrl] = useState<string | null>(null);
  const [isTranscribingWholeFile, setIsTranscribingWholeFile] = useState<boolean>(false);

  // Transcript display controls
  const [showTimestamps, setShowTimestamps] = useState<boolean>(true);
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [savedToHistory, setSavedToHistory] = useState<boolean>(false);

  const capturerRef = useRef<LiveAudioFeedCapturer | null>(null);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const timerIntervalRef = useRef<number | null>(null);
  const timerStartedAtRef = useRef<number>(0);
  const accumulatedElapsedRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const chunkQueueRef = useRef<Promise<void>>(Promise.resolve());
  const segmentsRef = useRef<TranscriptSegment[]>([]);
  const languageRef = useRef<string>(language);
  const sourceRef = useRef<AudioFeedSource>(source);
  const isMountedRef = useRef<boolean>(true);
  const captureSessionIdRef = useRef<number>(0);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  const wordCount = useMemo(() => countTranscriptWords(segments), [segments]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return segments;
    return segments.filter(
      (seg) =>
        seg.text.toLowerCase().includes(q) ||
        formatClockTimestamp(seg.startMs).includes(q),
    );
  }, [segments, searchQuery]);

  // Auto-scroll transcript container when new live segments arrive
  useEffect(() => {
    if (autoScroll && !searchQuery.trim() && transcriptEndRef.current) {
      transcriptEndRef.current.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'end',
      });
    }
  }, [segments.length, autoScroll, searchQuery, prefersReducedMotion]);

  // Enumerate microphone devices when modal opens
  const refreshAudioDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      if (isMountedRef.current) {
        setAudioDevices(inputs);
      }
    } catch {
      // Non-fatal; browser may restrict device labels until permission is granted
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    if (isOpen) {
      void refreshAudioDevices();
    }
    return () => {
      isMountedRef.current = false;
    };
  }, [isOpen, refreshAudioDevices]);

  // Clean up object URL for uploaded file
  useEffect(() => {
    return () => {
      if (selectedFileUrl) {
        URL.revokeObjectURL(selectedFileUrl);
      }
    };
  }, [selectedFileUrl]);

  const stopTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    timerStartedAtRef.current = performance.now();
    timerIntervalRef.current = window.setInterval(() => {
      const delta = performance.now() - timerStartedAtRef.current;
      setElapsedMs(accumulatedElapsedRef.current + delta);
    }, 250);
  }, [stopTimer]);

  const stopAllCapture = useCallback(
    (abortInFlight = false) => {
      captureSessionIdRef.current += 1;
      stopTimer();

      if (capturerRef.current) {
        try {
          if (!abortInFlight) {
            capturerRef.current.flushNow();
          }
          capturerRef.current.stop();
        } catch {
          // Ignore teardown errors
        }
        capturerRef.current = null;
      }

      if (audioElementRef.current && !audioElementRef.current.paused) {
        try {
          audioElementRef.current.pause();
        } catch {
          // Ignore pause errors
        }
      }

      if (abortInFlight && abortControllerRef.current) {
        try {
          abortControllerRef.current.abort();
        } catch {
          // Ignore abort errors
        }
        abortControllerRef.current = null;
      }

      setWaveformBars(new Array(WAVEFORM_BAR_COUNT).fill(0.08));
      setInputLevel(0);
    },
    [stopTimer],
  );

  // Teardown on modal close or unmount
  useEffect(() => {
    if (!isOpen) {
      stopAllCapture(true);
      setStatus('idle');
    }
    return () => {
      stopAllCapture(true);
    };
  }, [isOpen, stopAllCapture]);

  // Escape key to close modal cleanly
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopAllCapture(true);
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, stopAllCapture]);

  // Serialized chunk transcription queue so live segments arrive strictly in order
  const enqueueAudioChunk = useCallback((chunk: AudioChunkPayload) => {
    setPendingChunks((n) => n + 1);

    chunkQueueRef.current = chunkQueueRef.current.then(async () => {
      if (!isMountedRef.current) return;
      const controller = abortControllerRef.current;
      if (controller?.signal.aborted) return;

      try {
        const previousContext = buildPreviousContextTail(segmentsRef.current, 220);
        const result = await requestAudioTranscription({
          audioBase64: chunk.audioBase64,
          mimeType: chunk.mimeType,
          language: languageRef.current,
          previousContext,
          sourceLabel: sourceRef.current,
          signal: controller?.signal,
        });

        if (!isMountedRef.current) return;
        if (result.text) {
          setSegments((prev) =>
            mergeTranscriptSegment(
              prev,
              result.text,
              chunk.startMs,
              chunk.endMs,
              sourceRef.current,
              result.durationMs,
            ),
          );
          setSavedToHistory(false);
        }
        setErrorMessage(null);
      } catch (err: any) {
        if (err?.name === 'AbortError' || !isMountedRef.current) return;

        const message =
          err instanceof TranscriptionClientError
            ? err.message
            : 'Live transcription request failed. Check your connection and retry.';
        setErrorMessage(message);

        // Stop auto-capture on fatal credential/config errors so we don't spam failing requests
        if (
          err instanceof TranscriptionClientError &&
          (err.code === 'API_KEY_MISSING' || err.code === 'API_KEY_INVALID')
        ) {
          stopAllCapture(false);
          setStatus('error');
        }
      } finally {
        if (isMountedRef.current) {
          setPendingChunks((n) => Math.max(0, n - 1));
        }
      }
    });
  }, [stopAllCapture]);

  const handleStartLive = useCallback(async () => {
    setErrorMessage(null);
    setStatus('starting');

    const sessionId = ++captureSessionIdRef.current;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    const capturer = new LiveAudioFeedCapturer();
    capturerRef.current = capturer;
    let acquiredStream: MediaStream | null = null;
    const stopAcquiredStream = () => {
      if (!acquiredStream) return;
      acquiredStream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      acquiredStream = null;
    };
    const isStaleSession = () => !isMountedRef.current || captureSessionIdRef.current !== sessionId;

    const callbacks = {
      chunkDurationMs: DEFAULT_CHUNK_DURATION_MS,
      onChunk: enqueueAudioChunk,
      onWaveform: (bars: number[], rms: number) => {
        if (!isMountedRef.current) return;
        setWaveformBars(prefersReducedMotion ? new Array(WAVEFORM_BAR_COUNT).fill(Math.max(0.1, rms)) : bars);
        setInputLevel(rms);
      },
      onStreamEnded: () => {
        if (!isMountedRef.current) return;
        stopTimer();
        setStatus('idle');
        setWaveformBars(new Array(WAVEFORM_BAR_COUNT).fill(0.08));
        setInputLevel(0);
        toast.info('Audio feed ended. Final transcript segments preserved.');
      },
    };

    try {
      if (source === 'microphone') {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone capture is not supported in this browser.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: selectedDeviceId
            ? {
                deviceId: { exact: selectedDeviceId },
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
            : {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              },
        });
        acquiredStream = stream;
        if (isStaleSession()) {
          stopAcquiredStream();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
        await refreshAudioDevices();
        if (isStaleSession()) {
          stopAcquiredStream();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
        await capturer.startFromStream(stream, callbacks, true);
        if (isStaleSession()) {
          stopAcquiredStream();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
        acquiredStream = null;
      } else if (source === 'system') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          throw new Error(
            'Tab or system audio sharing is not supported on this browser. Try Microphone or Audio File instead.',
          );
        }
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          } as MediaTrackConstraints,
        });
        acquiredStream = displayStream;
        if (isStaleSession()) {
          stopAcquiredStream();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }

        // Verify audio track exists before stopping video track
        const audioTracks = displayStream.getAudioTracks();
        if (audioTracks.length === 0) {
          stopAcquiredStream();
          throw new Error(
            'No audio track was shared. Re-click Start, choose a browser tab or window, and enable "Share tab audio".',
          );
        }

        // Stop video tracks immediately so we only consume the audio feed cleanly
        displayStream.getVideoTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore video track stop error
          }
        });

        await capturer.startFromStream(displayStream, callbacks, true);
        if (isStaleSession()) {
          stopAcquiredStream();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
        acquiredStream = null;
      } else {
        // Audio File live playback + streaming transcription
        if (!selectedFile || !audioElementRef.current) {
          throw new Error('Select an audio file first to start live file transcription.');
        }
        const audioEl = audioElementRef.current;
        await capturer.startFromAudioElement(audioEl, callbacks);
        if (isStaleSession()) {
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
        await audioEl.play();
        if (isStaleSession()) {
          audioEl.pause();
          capturer.stop();
          if (capturerRef.current === capturer) capturerRef.current = null;
          return;
        }
      }

      if (isStaleSession()) {
        stopAcquiredStream();
        capturer.stop();
        if (capturerRef.current === capturer) capturerRef.current = null;
        return;
      }

      setStatus('listening');
      startTimer();
    } catch (err) {
      stopAcquiredStream();
      capturer.stop();
      if (capturerRef.current === capturer) {
        capturerRef.current = null;
      }
      if (isStaleSession()) {
        return;
      }
      const friendly = classifyAudioCaptureError(err, source);
      setErrorMessage(friendly);
      setStatus('error');
    }
  }, [
    source,
    selectedDeviceId,
    selectedFile,
    enqueueAudioChunk,
    prefersReducedMotion,
    refreshAudioDevices,
    startTimer,
    stopTimer,
  ]);

  const handlePauseResume = useCallback(() => {
    if (!capturerRef.current) return;
    if (status === 'listening') {
      capturerRef.current.pause();
      if (source === 'file' && audioElementRef.current && !audioElementRef.current.paused) {
        audioElementRef.current.pause();
      }
      accumulatedElapsedRef.current = elapsedMs;
      stopTimer();
      setStatus('paused');
    } else if (status === 'paused') {
      capturerRef.current.resume();
      if (source === 'file' && audioElementRef.current && audioElementRef.current.paused) {
        void audioElementRef.current.play().catch(() => {});
      }
      startTimer();
      setStatus('listening');
    }
  }, [status, source, elapsedMs, stopTimer, startTimer]);

  const handleStop = useCallback(() => {
    accumulatedElapsedRef.current = elapsedMs;
    stopAllCapture(false);
    setStatus('idle');
  }, [elapsedMs, stopAllCapture]);

  const handleSelectFile = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (status === 'listening' || status === 'paused') {
        stopAllCapture(false);
        setStatus('idle');
      }
      if (selectedFileUrl) {
        URL.revokeObjectURL(selectedFileUrl);
      }
      const nextUrl = URL.createObjectURL(file);
      setSelectedFile(file);
      setSelectedFileUrl(nextUrl);
      setErrorMessage(null);
    },
    [selectedFileUrl, status, stopAllCapture],
  );

  const handleTranscribeWholeFile = useCallback(async () => {
    if (!selectedFile) return;
    if (selectedFile.size > MAX_DIRECT_FILE_UPLOAD_BYTES) {
      setErrorMessage(
        'This file is larger than 4 MB. Click "Play & Transcribe Live" to stream-transcribe files of any length in real time.',
      );
      return;
    }

    setErrorMessage(null);
    setIsTranscribingWholeFile(true);
    setStatus('processing');

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const { audioBase64, mimeType } = await readAudioFileAsBase64(selectedFile);
      const result = await requestAudioTranscription({
        audioBase64,
        mimeType,
        language,
        sourceLabel: 'file',
        signal: controller.signal,
      });

      if (!isMountedRef.current) return;
      if (!result.text) {
        setErrorMessage('No clear speech was detected in this audio file.');
      } else {
        const estimatedDurationMs =
          audioElementRef.current && Number.isFinite(audioElementRef.current.duration)
            ? Math.round(audioElementRef.current.duration * 1000)
            : 5000;
        setSegments((prev) =>
          mergeTranscriptSegment(
            prev,
            result.text,
            0,
            estimatedDurationMs,
            'file',
            result.durationMs,
          ),
        );
        setSavedToHistory(false);
        toast.success(`Transcribed ${selectedFile.name}`);
      }
      setStatus('idle');
    } catch (err: any) {
      if (err?.name === 'AbortError' || !isMountedRef.current) return;
      const msg =
        err instanceof TranscriptionClientError
          ? err.message
          : 'Failed to transcribe the uploaded audio file.';
      setErrorMessage(msg);
      setStatus('error');
    } finally {
      if (isMountedRef.current) {
        setIsTranscribingWholeFile(false);
      }
    }
  }, [selectedFile, language]);

  const handleSwitchSource = useCallback(
    (nextSource: AudioFeedSource) => {
      if (nextSource === source) return;
      if (status === 'listening' || status === 'paused') {
        stopAllCapture(false);
        setStatus('idle');
      }
      setErrorMessage(null);
      setSource(nextSource);
    },
    [source, status, stopAllCapture],
  );

  const handleCopyTranscript = useCallback(async () => {
    if (segments.length === 0) return;
    const text = formatTranscriptExport(segments, 'txt');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success('Transcript copied to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Could not access clipboard');
    }
  }, [segments]);

  const handleDownloadExport = useCallback(
    (format: 'md' | 'txt' | 'srt') => {
      if (segments.length === 0) return;
      const content = formatTranscriptExport(
        segments,
        format,
        selectedFile?.name ? `Transcript — ${selectedFile.name}` : 'Live Audio Transcript',
      );
      const mime =
        format === 'md'
          ? 'text/markdown;charset=utf-8'
          : 'text/plain;charset=utf-8';
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const a = document.createElement('a');
      a.href = url;
      a.download = `deku-transcript-${stamp}.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Exported transcript (.${format})`);
    },
    [segments, selectedFile],
  );

  const handleSaveToHistory = useCallback(() => {
    if (segments.length === 0) return;
    const fullText = segments.map((s) => s.text).join(' ').trim();
    if (!fullText) return;

    try {
      const existingRaw = localStorage.getItem('manus_voice_history');
      const existing = existingRaw ? JSON.parse(existingRaw) : [];
      const now = new Date();
      const entry = {
        id: `live-transcript-${Date.now()}`,
        text: fullText,
        time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        date: now.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }),
      };
      const updated = [entry, ...(Array.isArray(existing) ? existing : [])].slice(0, 100);
      localStorage.setItem('manus_voice_history', JSON.stringify(updated));
      window.dispatchEvent(new Event('manus_library_updated'));
      setSavedToHistory(true);
      toast.success('Transcript saved to History');
    } catch {
      toast.error('Failed to save transcript to local history');
    }
  }, [segments]);

  const handleSendToChat = useCallback(() => {
    if (segments.length === 0 || !onSendMessageToChat) return;
    const formatted = formatTranscriptExport(segments, 'md', 'Live Audio Transcript');
    stopAllCapture(true);
    onSendMessageToChat(formatted);
    onClose();
  }, [segments, onSendMessageToChat, stopAllCapture, onClose]);

  const handleAttachAsFile = useCallback(() => {
    if (segments.length === 0 || !onAttachFile) return;
    const markdown = formatTranscriptExport(segments, 'md', 'Live Audio Transcript');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = new File([markdown], `live-transcript-${stamp}.md`, {
      type: 'text/markdown',
    });
    stopAllCapture(true);
    onAttachFile(file);
    toast.success('Transcript attached to chat');
    onClose();
  }, [segments, onAttachFile, stopAllCapture, onClose]);

  const handleClearTranscript = useCallback(() => {
    setSegments([]);
    setElapsedMs(0);
    accumulatedElapsedRef.current = 0;
    setSavedToHistory(false);
    setSearchQuery('');
    setErrorMessage(null);
  }, []);

  if (!isOpen || typeof document === 'undefined') return null;

  const isActiveLive = status === 'listening' || status === 'paused';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-transcribe-modal-title"
      data-testid="live-audio-transcribe-modal"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/65 backdrop-blur-sm p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopAllCapture(true);
          onClose();
        }
      }}
    >
      <div className="relative flex flex-col w-full max-w-4xl max-h-[92dvh] rounded-[24px] border border-[#E0E0E0] dark:border-[#262626] bg-[#FFFFFF] dark:bg-[#111111] text-[#000000] dark:text-[#FFFFFF] shadow-2xl overflow-hidden">
        {/* Top Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-[#E0E0E0] dark:border-[#262626] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-[#F2F2F2] dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#262626] flex items-center justify-center shrink-0">
              <AudioLines size={20} />
            </div>
            <div className="min-w-0">
              <h2
                id="live-transcribe-modal-title"
                className="text-base sm:text-lg font-semibold tracking-tight truncate"
              >
                Live Audio Transcription
              </h2>
              <p className="text-xs text-[#777777] dark:text-[#999999] truncate">
                Real-time speech-to-text from microphone, browser tab/system audio, or audio files
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-block text-xs font-mono tabular-nums text-[#777777] dark:text-[#999999]">
              {formatClockTimestamp(elapsedMs)}
            </span>
            <button
              type="button"
              onClick={() => {
                stopAllCapture(true);
                onClose();
              }}
              aria-label="Close live transcription"
              className="w-11 h-11 rounded-full flex items-center justify-center hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] transition-colors cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Source & Controls Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#151515] shrink-0 space-y-3">
          {/* Feed Source Tabs + Language Selector */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div
              role="tablist"
              aria-label="Audio feed source"
              className="inline-flex items-center p-1 rounded-2xl bg-[#F2F2F2] dark:bg-[#1D1D1D] border border-[#E0E0E0] dark:border-[#2A2A2A] overflow-x-auto"
            >
              {SOURCE_OPTIONS.map((opt) => {
                const active = source === opt.id;
                const Icon =
                  opt.id === 'microphone'
                    ? Mic
                    : opt.id === 'system'
                      ? MonitorSpeaker
                      : FileAudio;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`transcribe-source-${opt.id}`}
                    onClick={() => handleSwitchSource(opt.id)}
                    className={cn(
                      'min-h-[40px] px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer',
                      active
                        ? 'bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] shadow-sm'
                        : 'text-[#555555] dark:text-[#AAAAAA] hover:text-[#000000] dark:hover:text-[#FFFFFF]',
                    )}
                  >
                    <Icon size={16} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="transcribe-language-select"
                className="text-xs font-medium text-[#666666] dark:text-[#999999] whitespace-nowrap"
              >
                Language
              </label>
              <select
                id="transcribe-language-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs sm:text-sm bg-[#FFFFFF] dark:bg-[#111111] border border-[#E0E0E0] dark:border-[#2E2E2E] text-[#000000] dark:text-[#FFFFFF] focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
              >
                {TRANSCRIPTION_LANGUAGES.map((lang) => (
                  <option key={lang.value} value={lang.value}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Source-specific sub-controls */}
          {source === 'microphone' && audioDevices.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="transcribe-mic-select"
                className="text-xs text-[#666666] dark:text-[#999999] whitespace-nowrap"
              >
                Input device
              </label>
              <select
                id="transcribe-mic-select"
                value={selectedDeviceId}
                disabled={isActiveLive}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="flex-1 min-w-[200px] max-w-md min-h-[38px] px-3 py-1 rounded-xl text-xs bg-[#FFFFFF] dark:bg-[#111111] border border-[#E0E0E0] dark:border-[#2E2E2E] text-[#000000] dark:text-[#FFFFFF] disabled:opacity-60"
              >
                <option value="">System Default Microphone</option>
                {audioDevices.map((dev, idx) => (
                  <option key={dev.deviceId || idx} value={dev.deviceId}>
                    {dev.label || `Microphone ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {source === 'system' && (
            <p className="text-xs text-[#666666] dark:text-[#999999]">
              Click <strong>Start Live Capture</strong>, select any browser tab, meeting, or window, and enable{' '}
              <strong>Share tab audio</strong> to transcribe external audio streams in real time.
            </p>
          )}

          {source === 'file' && (
            <div className="flex flex-col gap-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.mp3,.wav,.webm,.m4a,.ogg,.flac,.aac"
                className="hidden"
                onChange={(e) => {
                  handleSelectFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] text-xs sm:text-sm font-medium flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Upload size={16} />
                  <span>{selectedFile ? 'Change Audio File' : 'Choose Audio File'}</span>
                </button>
                {selectedFile && (
                  <span className="text-xs text-[#555555] dark:text-[#AAAAAA] truncate max-w-[260px]">
                    {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </span>
                )}
                {selectedFile && selectedFile.size <= MAX_DIRECT_FILE_UPLOAD_BYTES && (
                  <button
                    type="button"
                    disabled={isTranscribingWholeFile || isActiveLive}
                    onClick={() => void handleTranscribeWholeFile()}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#000000] dark:border-[#FFFFFF] bg-transparent hover:bg-[#000000] hover:text-[#FFFFFF] dark:hover:bg-[#FFFFFF] dark:hover:text-[#000000] text-xs sm:text-sm font-medium flex items-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {isTranscribingWholeFile ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <FileAudio size={16} />
                    )}
                    <span>Fast Full-File Transcribe</span>
                  </button>
                )}
              </div>
              {selectedFileUrl && (
                <audio
                  ref={audioElementRef}
                  src={selectedFileUrl}
                  controls
                  onEnded={() => {
                    if (status === 'listening') {
                      handleStop();
                    }
                  }}
                  className="w-full h-10 rounded-xl"
                />
              )}
            </div>
          )}

          {/* Live Waveform + Transport Controls */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
            {/* Waveform Canvas Strip */}
            <div className="flex-1 flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-[#FFFFFF] dark:bg-[#111111] border border-[#E0E0E0] dark:border-[#262626] min-h-[52px]">
              <div className="flex items-center gap-2 shrink-0">
                <span
                  aria-hidden="true"
                  className={cn(
                    'w-2.5 h-2.5 rounded-full transition-colors',
                    status === 'listening'
                      ? 'bg-[#000000] dark:bg-[#FFFFFF] animate-pulse'
                      : status === 'paused'
                        ? 'bg-[#888888]'
                        : 'bg-[#D4D4D4] dark:bg-[#3A3A3A]',
                  )}
                />
                <span className="text-xs font-medium text-[#444444] dark:text-[#CCCCCC] whitespace-nowrap">
                  {status === 'listening'
                    ? 'Listening'
                    : status === 'paused'
                      ? 'Paused'
                      : status === 'starting'
                        ? 'Connecting'
                        : status === 'processing'
                          ? 'Transcribing'
                          : 'Ready'}
                </span>
              </div>

              <div
                aria-hidden="true"
                className="flex-1 flex items-center justify-center gap-[3px] h-7 overflow-hidden"
              >
                {waveformBars.map((level, idx) => (
                  <span
                    key={idx}
                    className="w-[3px] rounded-full bg-[#000000] dark:bg-[#FFFFFF] transition-[height,opacity] duration-75"
                    style={{
                      height: `${Math.max(14, Math.min(100, Math.round(level * 100)))}%`,
                      opacity: status === 'listening' ? Math.max(0.28, level) : 0.18,
                    }}
                  />
                ))}
              </div>

              <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-[#666666] dark:text-[#999999] shrink-0">
                {pendingChunks > 0 && (
                  <span className="flex items-center gap-1 whitespace-nowrap">
                    <Loader2 size={12} className="animate-spin" />
                    <span>Syncing</span>
                  </span>
                )}
                <span className="hidden md:inline">{formatClockTimestamp(elapsedMs)}</span>
                <span className="hidden md:inline">
                  {Math.round(inputLevel * 100)}%
                </span>
              </div>
            </div>

            {/* Primary Transport Buttons */}
            <div className="flex items-center gap-2 shrink-0">
              {!isActiveLive ? (
                <button
                  type="button"
                  data-testid="transcribe-start-btn"
                  disabled={
                    status === 'starting' ||
                    isTranscribingWholeFile ||
                    (source === 'file' && !selectedFile)
                  }
                  onClick={() => void handleStartLive()}
                  className="flex-1 sm:flex-initial min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] hover:opacity-90 disabled:opacity-45 text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-opacity"
                >
                  {status === 'starting' ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Play size={16} fill="currentColor" />
                  )}
                  <span>
                    {source === 'file' ? 'Play & Transcribe Live' : 'Start Live Capture'}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="transcribe-pause-btn"
                    onClick={handlePauseResume}
                    className="flex-1 sm:flex-initial min-h-[44px] px-4 py-2.5 rounded-2xl border border-[#E0E0E0] dark:border-[#2E2E2E] bg-[#FFFFFF] dark:bg-[#1A1A1A] hover:bg-[#F2F2F2] dark:hover:bg-[#242424] text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                  >
                    {status === 'listening' ? <Pause size={16} /> : <Play size={16} />}
                    <span>{status === 'listening' ? 'Pause' : 'Resume'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="transcribe-stop-btn"
                    onClick={handleStop}
                    className="flex-1 sm:flex-initial min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] hover:opacity-90 text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-opacity"
                  >
                    <Square size={14} fill="currentColor" />
                    <span>Stop</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Explicit Error Banner (never fakes transcripts on API or permission failures) */}
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#000000]/25 dark:border-[#FFFFFF]/25 bg-[#F2F2F2] dark:bg-[#1C1C1C] text-xs sm:text-sm text-[#000000] dark:text-[#FFFFFF]"
            >
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span className="flex-1 leading-relaxed">{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Transcript Search & Meta Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-2.5 border-b border-[#E0E0E0] dark:border-[#262626] shrink-0">
          <div className="relative flex-1 min-w-[180px] max-w-sm">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#777777] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search live transcript..."
              aria-label="Search live transcript"
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 rounded-xl bg-[#FAFAFA] dark:bg-[#171717] border border-[#E0E0E0] dark:border-[#262626] text-xs sm:text-sm text-[#000000] dark:text-[#FFFFFF] placeholder:text-[#888888] focus:outline-none focus:ring-2 focus:ring-black/15 dark:focus:ring-white/20"
            />
          </div>

          <div className="flex items-center gap-3 text-xs text-[#666666] dark:text-[#999999]">
            <span className="tabular-nums whitespace-nowrap">
              {segments.length} {segments.length === 1 ? 'segment' : 'segments'} · {wordCount}{' '}
              {wordCount === 1 ? 'word' : 'words'}
            </span>

            <button
              type="button"
              onClick={() => setShowTimestamps((v) => !v)}
              aria-pressed={showTimestamps}
              className={cn(
                'min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors',
                showTimestamps
                  ? 'border-[#000000] dark:border-[#FFFFFF] text-[#000000] dark:text-[#FFFFFF]'
                  : 'border-[#E0E0E0] dark:border-[#2A2A2A] text-[#777777]',
              )}
            >
              <Clock size={14} />
              <span>Timestamps</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoScroll((v) => !v)}
              aria-pressed={autoScroll}
              className={cn(
                'min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors',
                autoScroll
                  ? 'border-[#000000] dark:border-[#FFFFFF] text-[#000000] dark:text-[#FFFFFF]'
                  : 'border-[#E0E0E0] dark:border-[#2A2A2A] text-[#777777]',
              )}
            >
              <ArrowDownToLine size={14} />
              <span className="hidden sm:inline">Auto-scroll</span>
            </button>
          </div>
        </div>

        {/* Live Transcript Feed */}
        <div
          aria-live="polite"
          data-testid="live-transcript-feed"
          className="flex-1 min-h-[220px] overflow-y-auto px-4 sm:px-6 py-4 space-y-3 bg-[#FFFFFF] dark:bg-[#111111]"
        >
          {segments.length === 0 ? (
            <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center px-4 py-8">
              <div className="w-12 h-12 rounded-full bg-[#F2F2F2] dark:bg-[#1A1A1A] flex items-center justify-center mb-3">
                <AudioLines size={22} className="text-[#666666] dark:text-[#999999]" />
              </div>
              <p className="text-sm font-medium text-[#000000] dark:text-[#FFFFFF]">
                {status === 'listening'
                  ? 'Listening for speech...'
                  : 'Ready to transcribe any audio feed'}
              </p>
              <p className="mt-1 text-xs text-[#777777] dark:text-[#999999] max-w-md leading-relaxed">
                Choose Microphone, Tab / System Audio, or an Audio File above. Spoken audio is transcribed live in rolling segments and can be exported or sent directly to chat.
              </p>
            </div>
          ) : filteredSegments.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#777777] dark:text-[#999999]">
              No transcript segments match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            filteredSegments.map((seg) => (
              <div
                key={seg.id}
                className="group flex items-start gap-3 px-3.5 py-2.5 rounded-2xl bg-[#FAFAFA] dark:bg-[#161616] border border-[#EBEBEB] dark:border-[#232323]"
              >
                {showTimestamps && (
                  <span className="pt-0.5 text-[11px] font-mono tabular-nums text-[#777777] dark:text-[#999999] shrink-0">
                    {formatClockTimestamp(seg.startMs)}
                  </span>
                )}
                <p className="flex-1 text-sm leading-relaxed text-[#000000] dark:text-[#FFFFFF] whitespace-pre-wrap break-words select-text">
                  {seg.text}
                </p>
              </div>
            ))
          )}
          <div ref={transcriptEndRef} />
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3.5 border-t border-[#E0E0E0] dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#151515] shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => void handleCopyTranscript()}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>

            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => handleDownloadExport('md')}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Download size={14} />
              <span>.md</span>
            </button>

            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => handleDownloadExport('txt')}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Download size={14} />
              <span>.txt</span>
            </button>

            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => handleDownloadExport('srt')}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Download size={14} />
              <span>.srt</span>
            </button>

            <button
              type="button"
              disabled={segments.length === 0}
              onClick={handleSaveToHistory}
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              {savedToHistory ? <Check size={14} /> : <BookmarkPlus size={14} />}
              <span>{savedToHistory ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              disabled={segments.length === 0}
              onClick={handleClearTranscript}
              aria-label="Clear transcript"
              className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Trash2 size={14} />
              <span className="hidden sm:inline">Clear</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {onAttachFile && (
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={handleAttachAsFile}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-[#E0E0E0] dark:border-[#2A2A2A] bg-[#FFFFFF] dark:bg-[#111111] hover:bg-[#F2F2F2] dark:hover:bg-[#1E1E1E] disabled:opacity-40 text-xs sm:text-sm font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <Paperclip size={14} />
                <span>Attach .md</span>
              </button>
            )}
            {onSendMessageToChat && (
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={handleSendToChat}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] hover:opacity-90 disabled:opacity-40 text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-opacity"
              >
                <Send size={14} />
                <span>Send to Chat</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
