import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  isMessageNonWhitespace,
  isMessagePurelyWhitespace,
  sanitizeComposerMessage,
  validateComposerMessage,
} from '../src/lib/messageValidation';
import { resolveComposerActionMode } from '../src/components/chat/DynamicComposerActionButton';

const ROOT = process.cwd();
const read = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

describe('Client-Side Message Composer Whitespace Validation', () => {
  it('rejects empty strings and purely whitespace inputs including tabs, newlines, and invisible Unicode blanks', () => {
    const invalidInputs = [
      '',
      ' ',
      '     ',
      '\t\t',
      '\n\r\n   ',
      '\u00A0\u00A0',
      '\u200B',
      '\u200B \u200C \u200D \uFEFF',
      '\u2060\u2800\u3164',
    ];

    for (const value of invalidInputs) {
      expect(isMessageNonWhitespace(value)).toBe(false);
      expect(sanitizeComposerMessage(value)).toBe('');

      const result = validateComposerMessage({ text: value });
      expect(result.isValid).toBe(false);
      expect(result.canSend).toBe(false);
      expect(result.reason).toBe(value.length === 0 ? 'empty' : 'whitespace_only');

      // Send button must NOT be enabled for empty or purely whitespace input
      expect(resolveComposerActionMode({ text: value })).toBe('live_voice');
    }

    expect(isMessagePurelyWhitespace('')).toBe(false);
    expect(isMessagePurelyWhitespace('   ')).toBe(true);
    expect(isMessagePurelyWhitespace('\u200B\t\n')).toBe(true);
    expect(isMessagePurelyWhitespace('  hi  ')).toBe(false);
  });

  it('accepts messages containing visible non-whitespace characters and trims outer blanks', () => {
    expect(isMessageNonWhitespace('Hello')).toBe(true);
    expect(isMessageNonWhitespace('  Hello Deku AI  ')).toBe(true);
    expect(isMessageNonWhitespace('\n\t🔥\u200B')).toBe(true);
    expect(sanitizeComposerMessage('  \u200BHello world\uFEFF \n')).toBe('Hello world');

    const result = validateComposerMessage({ text: '  Summarize this doc  ' });
    expect(result.isValid).toBe(true);
    expect(result.canSend).toBe(true);
    expect(result.sanitizedText).toBe('Summarize this doc');
    expect(result.reason).toBe('valid');

    expect(resolveComposerActionMode({ text: '  Summarize this doc  ' })).toBe('send');
  });

  it('handles attachments, upload states, attachment errors, and edit mode accurately', () => {
    // Valid file attachment allows sending even when text is empty/whitespace
    expect(validateComposerMessage({ text: '   ', hasAttachments: true }).canSend).toBe(true);

    // Uploading or failed attachments prevent sending
    expect(
      validateComposerMessage({ text: 'Analyze file', hasAttachments: true, isUploading: true })
    ).toMatchObject({ isValid: false, canSend: false, reason: 'uploading_attachments' });

    expect(
      validateComposerMessage({
        text: 'Analyze file',
        hasAttachments: true,
        hasAttachmentErrors: true,
      })
    ).toMatchObject({ isValid: false, canSend: false, reason: 'attachment_error' });

    // Edit mode strictly requires non-whitespace text even if attachments exist
    expect(
      validateComposerMessage({ text: '   ', hasAttachments: true, isEditing: true })
    ).toMatchObject({ isValid: false, canSend: false, reason: 'whitespace_only' });
    expect(resolveComposerActionMode({ text: '   ', hasAttachments: true, isEditing: true })).toBe(
      'live_voice'
    );
    expect(resolveComposerActionMode({ text: 'Updated text', isEditing: true })).toBe('send');
  });

  it('wires centralized messageValidation across every composer and edit controller', () => {
    const files = [
      'src/components/chat/DynamicComposerActionButton.tsx',
      'src/pages/Home.tsx',
      'src/components/agent/ChatView.tsx',
      'src/components/chat/MyAIChat.tsx',
      'src/components/voice/VoiceCallModal.tsx',
      'src/components/agent/MessageEditController.tsx',
    ];

    for (const relPath of files) {
      const content = read(relPath);
      expect(content).toContain("from '@/lib/messageValidation'");
    }

    // Connector tags alone must not bypass whitespace validation on Home or ChatView
    expect(read('src/pages/Home.tsx')).not.toContain(
      'hasAttachments={Boolean(uploadedFile || hasHomeAttachments || activeConnectorTags.length > 0)}'
    );
    expect(read('src/components/agent/ChatView.tsx')).not.toContain(
      'hasAttachments={Boolean(hasComposerAttachments || activeConnectorTags.length > 0)}'
    );
  });
});
