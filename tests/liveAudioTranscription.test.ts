import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  MAX_AUDIO_BASE64_LENGTH,
  TRANSCRIPTION_MODEL,
  cleanTranscriptOutput,
  normalizeAudioMimeType,
  validateTranscriptionPayload,
} from '../server/audioTranscriptionService';
import {
  buildPreviousContextTail,
  classifyAudioCaptureError,
  computeRmsLevel,
  countTranscriptWords,
  downsampleFloat32,
  encodePcm16ToWavBase64,
  encodePcm16ToWavBytes,
  formatClockTimestamp,
  formatSrtTimestamp,
  formatTranscriptExport,
  mergeTranscriptSegment,
  type TranscriptSegment,
} from '../src/lib/liveAudioTranscription';

const rootDir = resolve(__dirname, '..');

describe('Server audioTranscriptionService validation & hygiene', () => {
  it('uses gemini-3.5-transcribe as the transcription model', () => {
    expect(TRANSCRIPTION_MODEL).toBe('gemini-3.5-transcribe');
  });

  it('normalizes allowlisted audio MIME types and strips codec parameters', () => {
    expect(normalizeAudioMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMimeType('audio/x-wav')).toBe('audio/wav');
    expect(normalizeAudioMimeType('audio/m4a')).toBe('audio/mp4');
    expect(normalizeAudioMimeType('audio/mp3')).toBe('audio/mpeg');
    expect(normalizeAudioMimeType('audio/ogg; codecs=vorbis')).toBe('audio/ogg');
    expect(normalizeAudioMimeType('text/html')).toBeNull();
    expect(normalizeAudioMimeType('application/javascript')).toBeNull();
    expect(normalizeAudioMimeType('image/png')).toBeNull();
  });

  it('accepts valid base64 WAV payload produced by client WAV encoder', () => {
    const samples = new Float32Array(1600);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * 0.4;
    }
    const audioBase64 = encodePcm16ToWavBase64(samples, 16000);
    const result = validateTranscriptionPayload({
      audioBase64,
      mimeType: 'audio/wav',
      language: 'English',
      previousContext: 'Previously on the call we discussed Q4 targets.',
      sourceLabel: 'microphone',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.mimeType).toBe('audio/wav');
      expect(result.data.language).toBe('English');
      expect(result.data.previousContext).toContain('Q4 targets');
    }
  });

  it('rejects unsupported MIME types with 415', () => {
    const result = validateTranscriptionPayload({
      audioBase64: Buffer.from('0123456789abcdef01234567').toString('base64'),
      mimeType: 'text/plain',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(415);
      expect(result.code).toBe('UNSUPPORTED_MIME_TYPE');
    }
  });

  it('rejects oversized base64 payloads with 413', () => {
    const oversized = 'A'.repeat(MAX_AUDIO_BASE64_LENGTH + 4);
    const result = validateTranscriptionPayload({
      audioBase64: oversized,
      mimeType: 'audio/wav',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(413);
      expect(result.code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('rejects malformed or missing base64 payloads with 400', () => {
    const empty = validateTranscriptionPayload({ audioBase64: '', mimeType: 'audio/wav' });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.status).toBe(400);

    const malformed = validateTranscriptionPayload({
      audioBase64: 'not-valid-base64!!!$$$',
      mimeType: 'audio/wav',
    });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.status).toBe(400);
      expect(malformed.code).toBe('INVALID_BASE64');
    }
  });

  it('cleans silence sentinels and formatting wrappers from transcript text', () => {
    expect(cleanTranscriptOutput('[silence]')).toBe('');
    expect(cleanTranscriptOutput('(inaudible)')).toBe('');
    expect(cleanTranscriptOutput('   [No Speech]  ')).toBe('');
    expect(cleanTranscriptOutput('```\nHello world.\n```')).toBe('Hello world.');
    expect(cleanTranscriptOutput('"Welcome to the live stream."')).toBe('Welcome to the live stream.');
  });
});

describe('Client live audio DSP, WAV encoding, and transcript formatting', () => {
  it('downsamples 48kHz audio to 16kHz cleanly', () => {
    const input = new Float32Array(4800).fill(0.5);
    const downsampled = downsampleFloat32(input, 48000, 16000);
    expect(downsampled.length).toBe(1600);
    expect(downsampled[0]).toBeCloseTo(0.5, 4);
  });

  it('computes accurate RMS levels for silence vs tone', () => {
    expect(computeRmsLevel(new Float32Array(512))).toBe(0);
    const tone = new Float32Array(1600);
    for (let i = 0; i < tone.length; i++) {
      tone[i] = Math.sin((2 * Math.PI * 1000 * i) / 16000);
    }
    expect(computeRmsLevel(tone)).toBeCloseTo(Math.SQRT1_2, 2);
  });

  it('encodes valid RIFF/WAVE 16kHz mono 16-bit PCM bytes', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodePcm16ToWavBytes(samples, 16000);
    expect(wav.length).toBe(44 + samples.length * 2);
    const view = new DataView(wav.buffer);
    const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
    const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
    expect(riff).toBe('RIFF');
    expect(wave).toBe('WAVE');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(16000); // 16kHz
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
  });

  it('deduplicates overlapping boundary words and skips empty segments', () => {
    let segs: TranscriptSegment[] = [];
    segs = mergeTranscriptSegment(segs, '   ', 0, 2000, 'microphone');
    expect(segs).toHaveLength(0);

    segs = mergeTranscriptSegment(segs, 'Welcome everyone to the product review meeting.', 0, 3500, 'microphone');
    expect(segs).toHaveLength(1);

    segs = mergeTranscriptSegment(
      segs,
      'product review meeting today we are shipping live audio transcription.',
      3500,
      7000,
      'microphone',
    );
    expect(segs).toHaveLength(2);
    expect(segs[1].text).toBe('today we are shipping live audio transcription.');
    expect(countTranscriptWords(segs)).toBe(14);
    expect(buildPreviousContextTail(segs, 60)).toContain('live audio transcription.');
  });

  it('formats clock timestamps, SRT timestamps, and txt/md/srt exports', () => {
    expect(formatClockTimestamp(65_000)).toBe('01:05');
    expect(formatClockTimestamp(3_661_000)).toBe('01:01:01');
    expect(formatSrtTimestamp(65_432)).toBe('00:01:05,432');

    const segs: TranscriptSegment[] = [
      {
        id: 's1',
        text: 'First spoken line.',
        startMs: 0,
        endMs: 3200,
        source: 'microphone',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 's2',
        text: 'Second spoken line.',
        startMs: 3500,
        endMs: 6800,
        source: 'microphone',
        createdAt: '2026-01-01T00:00:04.000Z',
      },
    ];

    expect(formatTranscriptExport(segs, 'txt')).toContain('[00:00] First spoken line.');
    expect(formatTranscriptExport(segs, 'md', 'Standup Notes')).toContain('# Standup Notes');
    const srt = formatTranscriptExport(segs, 'srt');
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:03,200\nFirst spoken line.');
    expect(srt).toContain('2\n00:00:03,500 --> 00:00:06,800\nSecond spoken line.');
  });

  it('classifies permission errors with helpful source-specific guidance', () => {
    const micErr = classifyAudioCaptureError({ name: 'NotAllowedError' }, 'microphone');
    const sysErr = classifyAudioCaptureError({ name: 'NotAllowedError' }, 'system');
    expect(micErr.toLowerCase()).toContain('microphone');
    expect(sysErr.toLowerCase()).toContain('tab');
  });
});

describe('Security & Netlify deployment contracts for live transcription', () => {
  it('enforces server-only Gemini SDK with aistudio-build User-Agent header', () => {
    const serviceSrc = readFileSync(resolve(rootDir, 'server/audioTranscriptionService.ts'), 'utf8');
    expect(serviceSrc).toContain("from '@google/genai'");
    expect(serviceSrc).toContain("process.env.GEMINI_API_KEY");
    expect(serviceSrc).toContain("'User-Agent': 'aistudio-build'");
    expect(serviceSrc).toContain("gemini-3.5-transcribe");

    const clientEngineSrc = readFileSync(resolve(rootDir, 'src/lib/liveAudioTranscription.ts'), 'utf8');
    const modalSrc = readFileSync(resolve(rootDir, 'src/components/voice/LiveAudioTranscribeModal.tsx'), 'utf8');
    expect(clientEngineSrc).not.toContain('@google/genai');
    expect(clientEngineSrc).not.toContain('GEMINI_API_KEY');
    expect(clientEngineSrc).not.toContain('localhost');
    expect(modalSrc).not.toContain('@google/genai');
    expect(modalSrc).not.toContain('dangerouslySetInnerHTML');
    expect(modalSrc).not.toContain('GEMINI_API_KEY');
  });

  it('wires authenticated, rate-limited Netlify Function, netlify.toml redirect, and Vite dev route', () => {
    const fnSrc = readFileSync(resolve(rootDir, 'netlify/functions/transcribe.ts'), 'utf8');
    expect(fnSrc).toContain('verifyBearerToken');
    expect(fnSrc).toContain('checkSharedRateLimit');
    expect(fnSrc).toContain('parseJsonBodyLimited');
    expect(fnSrc).toContain('validateTranscriptionPayload');
    expect(fnSrc).toContain('Cache-Control');
    expect(fnSrc).toContain('X-Content-Type-Options');

    const netlifyToml = readFileSync(resolve(rootDir, 'netlify.toml'), 'utf8');
    const transcribeIdx = netlifyToml.indexOf('from = "/api/transcribe"');
    const catchAllIdx = netlifyToml.indexOf('from = "/*"');
    expect(transcribeIdx).toBeGreaterThan(-1);
    expect(catchAllIdx).toBeGreaterThan(transcribeIdx);
    expect(netlifyToml).toContain('to = "/.netlify/functions/transcribe"');

    const viteConfig = readFileSync(resolve(rootDir, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("url === '/api/transcribe'");
    expect(viteConfig).toContain('transcribeAudioChunk');

    const attachmentMenu = readFileSync(resolve(rootDir, 'src/components/chat/AttachmentMenu.tsx'), 'utf8');
    expect(attachmentMenu).toContain('attachment-live-transcribe-btn');
    expect(attachmentMenu).toContain('LiveAudioTranscribeModal');
  });
});
