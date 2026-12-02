import React from 'react';
import { Square } from 'lucide-react';
import { ArrowUp } from 'pulsoicon-react';
import { cn } from '@/lib/utils';
import {
  isMessageNonWhitespace,
  validateComposerMessage,
} from '@/lib/messageValidation';

export type ComposerActionMode = 'live_voice' | 'send' | 'stop';

export interface ComposerActionStateInput {
  text: string;
  hasAttachments?: boolean;
  isStreaming?: boolean;
  isEditing?: boolean;
}

/**
 * Resolves the right-side composer action button mode dynamically:
 * - While assistant is streaming -> 'stop'
 * - When input passes non-whitespace validation (or has valid file attachments) -> 'send'
 * - When input is empty or purely whitespace -> 'live_voice'
 */
export function resolveComposerActionMode({
  text,
  hasAttachments = false,
  isStreaming = false,
  isEditing = false,
}: ComposerActionStateInput): ComposerActionMode {
  if (isStreaming) {
    return 'stop';
  }
  const hasValidText = isMessageNonWhitespace(text);
  if (isEditing ? hasValidText : hasValidText || hasAttachments) {
    return 'send';
  }
  return 'live_voice';
}

// Module-level session guard to prevent duplicate active Live Voice sessions or listeners
let activeLiveVoiceSessionCount = 0;

export function claimLiveVoiceSession(): boolean {
  if (activeLiveVoiceSessionCount > 0) {
    return false;
  }
  activeLiveVoiceSessionCount = 1;
  if (typeof window !== 'undefined') {
    // Cleanly stop any active dictation microphone stream before Live Voice claims audio input
    window.dispatchEvent(new CustomEvent('manus_stop_voice_input'));
  }
  return true;
}

export function releaseLiveVoiceSession(): void {
  activeLiveVoiceSessionCount = 0;
}

export function isLiveVoiceSessionActive(): boolean {
  return activeLiveVoiceSessionCount > 0;
}

/**
 * Crisp 4-bar vertical rounded audio waveform icon matching the ChatGPT Live Voice reference:
 * short (left) -> tall (center-left) -> medium-tall (center-right) -> short (right).
 */
export function LiveVoiceWaveformIcon({
  size = 20,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <line
        x1="6.4"
        y1="10"
        x2="6.4"
        y2="14"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
      />
      <line
        x1="10.1"
        y1="5.2"
        x2="10.1"
        y2="18.8"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
      />
      <line
        x1="13.9"
        y1="7.4"
        x2="13.9"
        y2="16.6"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
      />
      <line
        x1="17.6"
        y1="10"
        x2="17.6"
        y2="14"
        stroke="currentColor"
        strokeWidth="2.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface DynamicComposerActionButtonProps {
  text: string;
  hasAttachments?: boolean;
  isStreaming?: boolean;
  isEditing?: boolean;
  disabled?: boolean;
  onSend: () => void;
  onStartLiveVoice: () => void;
  onStop?: () => void;
  className?: string;
  sizeClassName?: string;
  testId?: string;
}

export function DynamicComposerActionButton({
  text,
  hasAttachments = false,
  isStreaming = false,
  isEditing = false,
  disabled = false,
  onSend,
  onStartLiveVoice,
  onStop,
  className,
  sizeClassName = 'manus-touch-target w-11 h-11 sm:w-9 sm:h-9 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0',
  testId = 'dynamic-composer-action-btn',
}: DynamicComposerActionButtonProps) {
  const validation = validateComposerMessage({
    text,
    hasAttachments,
    isEditing,
  });

  const mode = resolveComposerActionMode({
    text,
    hasAttachments,
    isStreaming,
    isEditing,
  });

  const isSendEnabled = validation.canSend && !disabled;
  const isDisabled = mode === 'send' && !isSendEnabled;

  const ariaLabel =
    mode === 'stop'
      ? 'Stop response'
      : mode === 'send'
        ? 'Send message'
        : 'Start Live Voice conversation';

  const handleClick = () => {
    if (mode === 'stop') {
      onStop?.();
      return;
    }
    if (mode === 'send') {
      if (!isSendEnabled) return;
      onSend();
      return;
    }
    // Empty or purely whitespace input -> never send an empty message; launch real Live Voice conversation
    onStartLiveVoice();
  };

  return (
    <button
      type="button"
      data-testid={testId}
      data-action-mode={mode}
      data-valid-message={validation.canSend ? 'true' : 'false'}
      onClick={handleClick}
      disabled={isDisabled}
      title={ariaLabel}
      aria-label={ariaLabel}
      className={cn(
        'group relative rounded-full flex items-center justify-center shrink-0 select-none touch-manipulation',
        'transition-[transform,opacity,background-color,color,box-shadow,border-color] duration-200 ease-out',
        sizeClassName,
        mode === 'live_voice'
          ? 'bg-[#FFFFFF] text-[#000000] border border-[#D9D9D9] dark:border-transparent shadow-[0_2px_10px_rgba(0,0,0,0.14)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.48)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.2)] hover:scale-105 active:scale-95 cursor-pointer'
          : mode === 'stop'
            ? 'bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-transparent shadow-[0_2px_10px_rgba(0,0,0,0.18)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.5)] hover:scale-105 active:scale-95 cursor-pointer'
            : isDisabled
              ? 'bg-[#E5E5E5] text-[#888888] dark:bg-[#2A2A2A] dark:text-[#777777] border border-transparent cursor-not-allowed opacity-70'
              : 'manus-send-btn-ready bg-[#000000] text-[#FFFFFF] dark:bg-[#FFFFFF] dark:text-[#000000] border border-transparent shadow-[0_2px_10px_rgba(0,0,0,0.18)] dark:shadow-[0_2px_12px_rgba(0,0,0,0.5)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.24)] hover:scale-105 active:scale-95 cursor-pointer',
        className
      )}
    >
      {/* Live Voice Waveform Icon (empty input state) */}
      <span
        aria-hidden={mode !== 'live_voice'}
        className={cn(
          'absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-200 ease-out',
          mode === 'live_voice'
            ? 'opacity-100 scale-100'
            : 'opacity-0 scale-75 pointer-events-none'
        )}
      >
        <LiveVoiceWaveformIcon size={21} className="deku-icon-interactive" />
      </span>

      {/* Send Upward-Arrow Icon (text or attachment ready state) */}
      <span
        aria-hidden={mode !== 'send'}
        className={cn(
          'absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-200 ease-out',
          mode === 'send'
            ? 'opacity-100 scale-100'
            : 'opacity-0 scale-75 pointer-events-none'
        )}
      >
        <ArrowUp
          size={20}
          strokeWidth={2.5}
          className="font-bold shrink-0 transition-transform duration-150 ease-out group-hover:-translate-y-0.5"
        />
      </span>

      {/* Stop Streaming Icon */}
      <span
        aria-hidden={mode !== 'stop'}
        className={cn(
          'absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-200 ease-out',
          mode === 'stop'
            ? 'opacity-100 scale-100'
            : 'opacity-0 scale-75 pointer-events-none'
        )}
      >
        <Square size={14} fill="currentColor" strokeWidth={2.4} className="shrink-0" />
      </span>
    </button>
  );
}
