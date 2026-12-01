/**
 * Centralized client-side message composer validation.
 * Rejects empty and purely whitespace inputs (including spaces, tabs, newlines,
 * and invisible Unicode whitespace characters) before enabling or firing Send.
 */

// Matches standard JS whitespace plus invisible/blank Unicode characters
// (zero-width space, BOM, word joiner, directional marks, braille blank, Hangul filler, etc.)
const INVISIBLE_OR_WHITESPACE_EDGE_RE =
  /^[\s\u00A0\u034F\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F\u2060\u2800\u3000\u3164\uFEFF]+|[\s\u00A0\u034F\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F\u2060\u2800\u3000\u3164\uFEFF]+$/g;

const ONLY_WHITESPACE_OR_INVISIBLE_RE =
  /^[\s\u00A0\u034F\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F\u2060\u2800\u3000\u3164\uFEFF]*$/;

export type ComposerValidationReason =
  | 'valid'
  | 'empty'
  | 'whitespace_only'
  | 'uploading_attachments'
  | 'attachment_error';

export interface ComposerValidationInput {
  text: string | null | undefined;
  hasAttachments?: boolean;
  isUploading?: boolean;
  hasAttachmentErrors?: boolean;
  isEditing?: boolean;
}

export interface ComposerValidationResult {
  isValid: boolean;
  canSend: boolean;
  hasValidText: boolean;
  isEmpty: boolean;
  isPurelyWhitespace: boolean;
  sanitizedText: string;
  reason: ComposerValidationReason;
}

/**
 * Strips leading and trailing whitespace and invisible Unicode blank characters.
 * Returns an empty string if the message contains only whitespace/invisible characters.
 */
export function sanitizeComposerMessage(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw.length === 0) {
    return '';
  }
  if (ONLY_WHITESPACE_OR_INVISIBLE_RE.test(raw)) {
    return '';
  }
  return raw.replace(INVISIBLE_OR_WHITESPACE_EDGE_RE, '');
}

/**
 * Returns true if and only if the text contains at least one visible non-whitespace character.
 */
export function isMessageNonWhitespace(text: string | null | undefined): boolean {
  return sanitizeComposerMessage(text).length > 0;
}

/**
 * Returns true when the user typed characters, but all of them are whitespace/blank.
 */
export function isMessagePurelyWhitespace(text: string | null | undefined): boolean {
  return typeof text === 'string' && text.length > 0 && !isMessageNonWhitespace(text);
}

/**
 * Evaluates full client-side composer validation state to gate the Send button
 * and submission handlers across Home, ChatView, MyAIChat, and VoiceCallModal.
 */
export function validateComposerMessage({
  text,
  hasAttachments = false,
  isUploading = false,
  hasAttachmentErrors = false,
  isEditing = false,
}: ComposerValidationInput): ComposerValidationResult {
  const raw = typeof text === 'string' ? text : '';
  const sanitizedText = sanitizeComposerMessage(raw);
  const hasValidText = sanitizedText.length > 0;
  const isEmpty = raw.length === 0;
  const isPurelyWhitespace = raw.length > 0 && !hasValidText;

  // When editing an existing user message, valid non-whitespace text is strictly required
  const hasSendablePayload = isEditing ? hasValidText : hasValidText || hasAttachments;

  if (!hasSendablePayload) {
    return {
      isValid: false,
      canSend: false,
      hasValidText,
      isEmpty,
      isPurelyWhitespace,
      sanitizedText,
      reason: isPurelyWhitespace ? 'whitespace_only' : 'empty',
    };
  }

  if (isUploading) {
    return {
      isValid: false,
      canSend: false,
      hasValidText,
      isEmpty,
      isPurelyWhitespace,
      sanitizedText,
      reason: 'uploading_attachments',
    };
  }

  if (hasAttachmentErrors) {
    return {
      isValid: false,
      canSend: false,
      hasValidText,
      isEmpty,
      isPurelyWhitespace,
      sanitizedText,
      reason: 'attachment_error',
    };
  }

  return {
    isValid: true,
    canSend: true,
    hasValidText,
    isEmpty,
    isPurelyWhitespace,
    sanitizedText,
    reason: 'valid',
  };
}
