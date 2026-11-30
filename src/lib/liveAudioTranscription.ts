import { getFirebaseAuthorizationHeader } from './firebaseAuthorization';

export type AudioFeedSource = 'microphone' | 'system' | 'file';

export type TranscriptionSessionStatus =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'paused'
  | 'processing'
  | 'error';

export interface TranscriptSegment {
  id: string;
  text: string;
  startMs: number;
  endMs: number;
  source: AudioFeedSource;
  latencyMs?: number;
  createdAt: string;
}

export interface TranscriptionLanguageOption {
  value: string;
  label: string;
}

export const TARGET_SAMPLE_RATE = 16000;
export const DEFAULT_CHUNK_DURATION_MS = 3500;
export const DEFAULT_SILENCE_RMS_THRESHOLD = 0.006;
export const MAX_DIRECT_FILE_UPLOAD_BYTES = 4 * 1024 * 1024;
export const WAVEFORM_BAR_COUNT = 24;

export const TRANSCRIPTION_LANGUAGES: TranscriptionLanguageOption[] = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'English', label: 'English' },
  { value: 'Hindi', label: 'Hindi' },
  { value: 'Spanish', label: 'Spanish' },
  { value: 'French', label: 'French' },
  { value: 'German', label: 'German' },
  { value: 'Japanese', label: 'Japanese' },
  { value: 'Portuguese', label: 'Portuguese' },
  { value: 'Arabic', label: 'Arabic' },
  { value: 'Chinese', label: 'Chinese' },
  { value: 'Korean', label: 'Korean' },
];

export class TranscriptionClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(message: string, code: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'TranscriptionClientError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function downsampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = TARGET_SAMPLE_RATE,
): Float32Array {
  if (!input.length || inputSampleRate <= 0 || targetSampleRate <= 0) {
    return new Float32Array(0);
  }
  if (inputSampleRate === targetSampleRate) {
    return new Float32Array(input);
  }
  if (targetSampleRate > inputSampleRate) {
    // Linear interpolation for rare upsampling cases
    const ratio = inputSampleRate / targetSampleRate;
    const outputLength = Math.max(1, Math.round(input.length / ratio));
    const output = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[Math.min(idx, input.length - 1)] || 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] || s0;
      output[i] = s0 + (s1 - s0) * frac;
    }
    return output;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);

  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outputLength) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    output[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return output;
}

export function computeRmsLevel(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSquares += v * v;
  }
  return Math.min(1, Math.sqrt(sumSquares / samples.length));
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function encodePcm16ToWavBytes(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk length
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof btoa !== 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function encodePcm16ToWavBase64(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
): string {
  return bytesToBase64(encodePcm16ToWavBytes(samples, sampleRate));
}

export function formatClockTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatSrtTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const hours = Math.floor(safeMs / 3600000);
  const minutes = Math.floor((safeMs % 3600000) / 60000);
  const seconds = Math.floor((safeMs % 60000) / 1000);
  const millis = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

function normalizeToken(word: string): string {
  return word.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
}

function stripLeadingOverlap(previousText: string, nextText: string): string {
  const prevWords = previousText.trim().split(/\s+/).filter(Boolean);
  const nextWords = nextText.trim().split(/\s+/).filter(Boolean);
  if (prevWords.length === 0 || nextWords.length === 0) return nextText.trim();

  const maxOverlap = Math.min(5, prevWords.length, nextWords.length);
  for (let len = maxOverlap; len >= 2; len--) {
    let matches = true;
    for (let i = 0; i < len; i++) {
      const a = normalizeToken(prevWords[prevWords.length - len + i]);
      const b = normalizeToken(nextWords[i]);
      if (!a || a !== b) {
        matches = false;
        break;
      }
    }
    if (matches) {
      return nextWords.slice(len).join(' ').trim();
    }
  }
  return nextText.trim();
}

export function mergeTranscriptSegment(
  previousSegments: TranscriptSegment[],
  nextText: string,
  startMs: number,
  endMs: number,
  source: AudioFeedSource,
  latencyMs?: number,
): TranscriptSegment[] {
  const rawCleaned = nextText.replace(/\s+/g, ' ').trim();
  if (!rawCleaned) return previousSegments;

  const lastSegment = previousSegments[previousSegments.length - 1];
  const deduped = lastSegment ? stripLeadingOverlap(lastSegment.text, rawCleaned) : rawCleaned;
  if (!deduped) return previousSegments;

  if (
    lastSegment &&
    normalizeToken(lastSegment.text) &&
    lastSegment.text.toLowerCase().trim() === deduped.toLowerCase().trim()
  ) {
    return previousSegments;
  }

  const safeStart = Math.max(0, Math.floor(startMs));
  const safeEnd = Math.max(safeStart + 500, Math.floor(endMs));

  const newSegment: TranscriptSegment = {
    id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text: deduped,
    startMs: safeStart,
    endMs: safeEnd,
    source,
    latencyMs,
    createdAt: new Date().toISOString(),
  };

  return [...previousSegments, newSegment];
}

export function buildPreviousContextTail(segments: TranscriptSegment[], maxChars = 220): string {
  if (!segments.length) return '';
  const combined = segments
    .slice(-4)
    .map((s) => s.text)
    .join(' ')
    .trim();
  if (combined.length <= maxChars) return combined;
  return combined.slice(combined.length - maxChars).trim();
}

export function countTranscriptWords(segments: TranscriptSegment[]): number {
  let count = 0;
  for (const seg of segments) {
    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    count += words.length;
  }
  return count;
}

export function formatTranscriptExport(
  segments: TranscriptSegment[],
  format: 'txt' | 'md' | 'srt',
  title = 'Live Audio Transcript',
): string {
  if (format === 'srt') {
    return segments
      .map(
        (seg, idx) =>
          `${idx + 1}\n${formatSrtTimestamp(seg.startMs)} --> ${formatSrtTimestamp(seg.endMs)}\n${seg.text}\n`,
      )
      .join('\n')
      .trim();
  }

  if (format === 'md') {
    const header = `# ${title}\n\n`;
    const body = segments
      .map((seg) => `- **[${formatClockTimestamp(seg.startMs)}]** ${seg.text}`)
      .join('\n');
    return `${header}${body}`.trim();
  }

  return segments
    .map((seg) => `[${formatClockTimestamp(seg.startMs)}] ${seg.text}`)
    .join('\n')
    .trim();
}

export function classifyAudioCaptureError(error: unknown, source: AudioFeedSource): string {
  const err = error as { name?: string; message?: string } | null;
  const name = err?.name || '';
  const msg = err?.message || '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    if (source === 'system') {
      return 'Tab or system audio sharing was cancelled or blocked. Click Start and allow screen/tab audio sharing.';
    }
    return 'Microphone permission was denied. Allow microphone access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No audio input device was found. Connect a microphone or switch to Tab / System Audio or Audio File.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Audio input is currently in use by another application. Close other recording apps and retry.';
  }
  if (name === 'OverconstrainedError') {
    return 'The selected microphone could not be opened. Try switching to the default audio input.';
  }
  if (msg) return msg;
  return 'Could not start live audio capture. Check browser permissions and try again.';
}

export function inferAudioMimeType(file: File): string {
  if (file.type && file.type.startsWith('audio/')) {
    return file.type;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'webm':
      return 'audio/webm';
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
    case 'mp4':
      return 'audio/mp4';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    default:
      return 'audio/wav';
  }
}

export async function readAudioFileAsBase64(
  file: File,
): Promise<{ audioBase64: string; mimeType: string }> {
  const arrayBuffer = await file.arrayBuffer();
  const audioBase64 = bytesToBase64(new Uint8Array(arrayBuffer));
  const mimeType = inferAudioMimeType(file);
  return { audioBase64, mimeType };
}

export interface TranscribeRequestParams {
  audioBase64: string;
  mimeType: string;
  language?: string;
  previousContext?: string;
  sourceLabel?: string;
  signal?: AbortSignal;
}

export interface TranscribeResponsePayload {
  text: string;
  model: string;
  durationMs: number;
}

export async function requestAudioTranscription(
  params: TranscribeRequestParams,
): Promise<TranscribeResponsePayload> {
  const doFetch = async (forceRefreshToken: boolean) => {
    const authHeader = await getFirebaseAuthorizationHeader(forceRefreshToken);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }

    return fetch('/api/transcribe', {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        language: params.language,
        previousContext: params.previousContext,
        sourceLabel: params.sourceLabel,
      }),
    });
  };

  let response = await doFetch(false);
  if (response.status === 401) {
    response = await doFetch(true);
  }

  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const retryAfterHeader = response.headers.get('Retry-After');
    const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : undefined;
    throw new TranscriptionClientError(
      data?.error || `Transcription request failed (HTTP ${response.status}).`,
      data?.code || 'TRANSCRIPTION_FAILED',
      response.status,
      Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
    );
  }

  return {
    text: typeof data?.text === 'string' ? data.text : '',
    model: typeof data?.model === 'string' ? data.model : 'gemini-3.5-transcribe',
    durationMs: typeof data?.durationMs === 'number' ? data.durationMs : 0,
  };
}

export interface AudioChunkPayload {
  audioBase64: string;
  mimeType: 'audio/wav';
  startMs: number;
  endMs: number;
  rms: number;
}

export interface LiveCapturerCallbacks {
  chunkDurationMs?: number;
  silenceThreshold?: number;
  onChunk: (chunk: AudioChunkPayload) => void;
  onWaveform?: (bars: number[], rms: number) => void;
  onStreamEnded?: () => void;
}

const audioElementSourceCache = new WeakMap<
  HTMLAudioElement,
  { ctx: AudioContext; source: MediaElementAudioSourceNode }
>();

export class LiveAudioFeedCapturer {
  private audioCtx: AudioContext | null = null;
  private ownsAudioCtx = true;
  private mediaStream: MediaStream | null = null;
  private ownsMediaStream = false;
  private sourceNode: AudioNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;

  private pcmChunks: Float32Array[] = [];
  private pcmLength = 0;
  private sampleRate = 48000;
  private chunkDurationMs = DEFAULT_CHUNK_DURATION_MS;
  private silenceThreshold = DEFAULT_SILENCE_RMS_THRESHOLD;

  private isPaused = false;
  private isActive = false;
  private elapsedMs = 0;
  private chunkStartMs = 0;
  private lastTickAt = 0;

  private flushIntervalId: number | null = null;
  private rafId: number | null = null;
  private lastWaveformEmit = 0;
  private callbacks: LiveCapturerCallbacks | null = null;

  public async startFromStream(
    stream: MediaStream,
    callbacks: LiveCapturerCallbacks,
    ownsStream = true,
  ): Promise<void> {
    this.stop();

    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        : null;
    if (!AudioCtxCtor) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      throw new Error(
        'No audio track was detected in the selected feed. When sharing a browser tab or window, make sure "Share tab audio" is checked.',
      );
    }

    const ctx = new AudioCtxCtor();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.audioCtx = ctx;
    this.ownsAudioCtx = true;
    this.mediaStream = stream;
    this.ownsMediaStream = ownsStream;
    this.sampleRate = ctx.sampleRate || 48000;
    this.callbacks = callbacks;
    this.chunkDurationMs = callbacks.chunkDurationMs ?? DEFAULT_CHUNK_DURATION_MS;
    this.silenceThreshold = callbacks.silenceThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;

    const audioOnlyStream = new MediaStream(audioTracks);
    const sourceNode = ctx.createMediaStreamSource(audioOnlyStream);
    this.sourceNode = sourceNode;

    audioTracks.forEach((track) => {
      track.onended = () => {
        this.flushNow();
        this.callbacks?.onStreamEnded?.();
      };
    });

    this.attachProcessingGraph(ctx, sourceNode, false);
  }

  public async startFromAudioElement(
    audioEl: HTMLAudioElement,
    callbacks: LiveCapturerCallbacks,
  ): Promise<void> {
    this.stop();

    const AudioCtxCtor =
      typeof window !== 'undefined'
        ? window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        : null;
    if (!AudioCtxCtor) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    let cached = audioElementSourceCache.get(audioEl);
    if (!cached || cached.ctx.state === 'closed') {
      const ctx = new AudioCtxCtor();
      const source = ctx.createMediaElementSource(audioEl);
      cached = { ctx, source };
      audioElementSourceCache.set(audioEl, cached);
    }

    if (cached.ctx.state === 'suspended') {
      await cached.ctx.resume();
    }

    this.audioCtx = cached.ctx;
    this.ownsAudioCtx = false;
    this.mediaStream = null;
    this.ownsMediaStream = false;
    this.sampleRate = cached.ctx.sampleRate || 48000;
    this.callbacks = callbacks;
    this.chunkDurationMs = callbacks.chunkDurationMs ?? DEFAULT_CHUNK_DURATION_MS;
    this.silenceThreshold = callbacks.silenceThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;
    this.sourceNode = cached.source;

    this.attachProcessingGraph(cached.ctx, cached.source, true);
  }

  private attachProcessingGraph(
    ctx: AudioContext,
    sourceNode: AudioNode,
    routeToSpeakers: boolean,
  ): void {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.72;

    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    sourceNode.connect(analyser);
    analyser.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    if (routeToSpeakers) {
      try {
        sourceNode.connect(ctx.destination);
      } catch {
        // Ignore if already connected
      }
    }

    this.analyserNode = analyser;
    this.processorNode = processor;
    this.silentGainNode = silentGain;

    this.pcmChunks = [];
    this.pcmLength = 0;
    this.elapsedMs = 0;
    this.chunkStartMs = 0;
    this.lastTickAt = performance.now();
    this.isPaused = false;
    this.isActive = true;

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!this.isActive || this.isPaused) return;
      const inputChannel = event.inputBuffer.getChannelData(0);
      if (!inputChannel || inputChannel.length === 0) return;
      const copy = new Float32Array(inputChannel.length);
      copy.set(inputChannel);
      this.pcmChunks.push(copy);
      this.pcmLength += copy.length;
    };

    this.flushIntervalId = window.setInterval(() => {
      if (!this.isActive || this.isPaused) return;
      const now = performance.now();
      this.elapsedMs += Math.max(0, now - this.lastTickAt);
      this.lastTickAt = now;
      this.emitAccumulatedChunk(false);
    }, this.chunkDurationMs);

    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const tickWaveform = (timestamp: number) => {
      if (!this.isActive) return;
      if (timestamp - this.lastWaveformEmit >= 45 && this.analyserNode && this.callbacks?.onWaveform) {
        this.lastWaveformEmit = timestamp;
        if (this.isPaused) {
          this.callbacks.onWaveform(new Array(WAVEFORM_BAR_COUNT).fill(0.06), 0);
        } else {
          this.analyserNode.getByteFrequencyData(freqData);
          const bars: number[] = [];
          const step = Math.max(1, Math.floor(freqData.length / WAVEFORM_BAR_COUNT));
          let energySum = 0;
          for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
            const idx = Math.min(freqData.length - 1, i * step);
            const normalized = Math.max(0.06, (freqData[idx] || 0) / 255);
            bars.push(normalized);
            energySum += normalized;
          }
          this.callbacks.onWaveform(bars, energySum / WAVEFORM_BAR_COUNT);
        }
      }
      this.rafId = window.requestAnimationFrame(tickWaveform);
    };
    this.rafId = window.requestAnimationFrame(tickWaveform);
  }

  public pause(): void {
    if (!this.isActive || this.isPaused) return;
    const now = performance.now();
    this.elapsedMs += Math.max(0, now - this.lastTickAt);
    this.emitAccumulatedChunk(true);
    this.isPaused = true;
  }

  public resume(): void {
    if (!this.isActive || !this.isPaused) return;
    this.isPaused = false;
    this.lastTickAt = performance.now();
    this.chunkStartMs = this.elapsedMs;
  }

  public flushNow(): void {
    if (!this.isActive) return;
    if (!this.isPaused) {
      const now = performance.now();
      this.elapsedMs += Math.max(0, now - this.lastTickAt);
      this.lastTickAt = now;
    }
    this.emitAccumulatedChunk(true);
  }

  private emitAccumulatedChunk(forceEmit: boolean): void {
    if (this.pcmLength === 0) return;

    const merged = new Float32Array(this.pcmLength);
    let offset = 0;
    for (const part of this.pcmChunks) {
      merged.set(part, offset);
      offset += part.length;
    }
    this.pcmChunks = [];
    this.pcmLength = 0;

    const startMs = this.chunkStartMs;
    const endMs = Math.max(startMs + 500, this.elapsedMs);
    this.chunkStartMs = endMs;

    const downsampled = downsampleFloat32(merged, this.sampleRate, TARGET_SAMPLE_RATE);
    // Require at least ~0.35s of audio
    if (downsampled.length < TARGET_SAMPLE_RATE * 0.35 && !forceEmit) {
      return;
    }
    if (downsampled.length < TARGET_SAMPLE_RATE * 0.2) {
      return;
    }

    const rms = computeRmsLevel(downsampled);
    if (rms < this.silenceThreshold) {
      return;
    }

    const audioBase64 = encodePcm16ToWavBase64(downsampled, TARGET_SAMPLE_RATE);
    this.callbacks?.onChunk({
      audioBase64,
      mimeType: 'audio/wav',
      startMs,
      endMs,
      rms,
    });
  }

  public stop(): void {
    this.isActive = false;
    this.isPaused = false;

    if (this.flushIntervalId !== null) {
      window.clearInterval(this.flushIntervalId);
      this.flushIntervalId = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.processorNode) {
      try {
        this.processorNode.onaudioprocess = null;
        this.processorNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.processorNode = null;
    }

    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.analyserNode = null;
    }

    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.silentGainNode = null;
    }

    if (this.sourceNode && this.ownsAudioCtx) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.sourceNode = null;

    if (this.mediaStream && this.ownsMediaStream) {
      this.mediaStream.getTracks().forEach((track) => {
        try {
          track.onended = null;
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
    }
    this.mediaStream = null;

    if (this.audioCtx && this.ownsAudioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close().catch(() => {});
    }
    this.audioCtx = null;

    this.pcmChunks = [];
    this.pcmLength = 0;
  }
}
