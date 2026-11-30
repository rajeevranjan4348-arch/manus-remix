import { describe, expect, it } from 'vitest';
import {
  detectFileCategory,
  formatFileSize,
  getCodeLanguageBadge,
  getFileExtension,
  MAX_FILE_SIZE_BYTES,
  sanitizeFilename,
  validateFile,
} from '../src/lib/fileValidation';
import {
  buildAttachmentsMessagePayload,
  extractAllUserImageAttachments,
  extractMessageAttachmentsMeta,
  type ComposerAttachmentItem,
} from '../src/hooks/useComposerAttachments';
import { validateAndProcessUploadedAttachment } from '../server/attachmentUploadService';
import { handler as attachmentsHandler } from '../netlify/functions/attachments';
import { issueGuestSessionToken } from '../server/guestSessionAuth';

function makeMockFile(name: string, content: string | Uint8Array, type = ''): File {
  const blobPart = typeof content === 'string' ? content : content;
  return new File([blobPart], name, { type });
}

function makeReadyAttachment(overrides: Partial<ComposerAttachmentItem>): ComposerAttachmentItem {
  const name = overrides.name || 'Resistance and resilience.pdf';
  const file = overrides.file || makeMockFile(name, '%PDF-1.4 sample', 'application/pdf');
  return {
    id: overrides.id || 'att_local_1',
    fingerprint: overrides.fingerprint || `${name}::100::1`,
    file,
    name,
    sanitizedName: overrides.sanitizedName || sanitizeFilename(name),
    mimeType: overrides.mimeType || 'application/pdf',
    size: overrides.size ?? 1024,
    sizeFormatted: overrides.sizeFormatted || formatFileSize(overrides.size ?? 1024),
    category: overrides.category || 'pdf',
    extension: overrides.extension ?? getFileExtension(name),
    codeLanguage: overrides.codeLanguage,
    previewUrl: overrides.previewUrl,
    status: overrides.status || 'ready',
    progress: overrides.progress ?? 100,
    error: overrides.error ?? null,
    serverAttachmentId: overrides.serverAttachmentId || 'att_srv_1',
    imageDataUrl: overrides.imageDataUrl,
    pdfBase64: overrides.pdfBase64,
    extractedText: overrides.extractedText,
    pageCount: overrides.pageCount,
  };
}

describe('Composer Attachment File Type Detection & Client Validation', () => {
  it('detects all supported file categories accurately', () => {
    // PDF
    expect(detectFileCategory('Resistance and resilience.pdf', 'application/pdf')).toBe('pdf');
    // Images
    expect(detectFileCategory('diagram.png', 'image/png')).toBe('image');
    expect(detectFileCategory('photo.jpg', 'image/jpeg')).toBe('image');
    expect(detectFileCategory('scan.jpeg', 'image/jpeg')).toBe('image');
    expect(detectFileCategory('hero.webp', 'image/webp')).toBe('image');
    expect(detectFileCategory('anim.gif', 'image/gif')).toBe('image');
    // Documents
    expect(detectFileCategory('essay.doc', 'application/msword')).toBe('document');
    expect(detectFileCategory('report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('document');
    expect(detectFileCategory('notes.txt', 'text/plain')).toBe('document');
    expect(detectFileCategory('draft.rtf', 'application/rtf')).toBe('document');
    // Spreadsheets
    expect(detectFileCategory('budget.xls', 'application/vnd.ms-excel')).toBe('spreadsheet');
    expect(detectFileCategory('financials.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('spreadsheet');
    expect(detectFileCategory('metrics.csv', 'text/csv')).toBe('spreadsheet');
    // Presentations
    expect(detectFileCategory('deck.ppt', 'application/vnd.ms-powerpoint')).toBe('presentation');
    expect(detectFileCategory('pitch.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation')).toBe('presentation');
    // Code files
    expect(detectFileCategory('app.js')).toBe('code');
    expect(detectFileCategory('service.ts')).toBe('code');
    expect(detectFileCategory('Widget.jsx')).toBe('code');
    expect(detectFileCategory('Composer.tsx')).toBe('code');
    expect(detectFileCategory('train.py')).toBe('code');
    expect(detectFileCategory('Main.java')).toBe('code');
    expect(detectFileCategory('index.html')).toBe('code');
    expect(detectFileCategory('styles.css')).toBe('code');
    expect(detectFileCategory('package.json', 'application/json')).toBe('code');
    // Audio & Video
    expect(detectFileCategory('lecture.mp3', 'audio/mpeg')).toBe('audio');
    expect(detectFileCategory('voice.wav', 'audio/wav')).toBe('audio');
    expect(detectFileCategory('recording.mp4', 'video/mp4')).toBe('video');
    expect(detectFileCategory('demo.webm', 'video/webm')).toBe('video');
    // Unknown format
    expect(detectFileCategory('archive.xyz', 'application/octet-stream')).toBe('other');
  });

  it('returns accurate code language badges', () => {
    expect(getCodeLanguageBadge('index.tsx')).toBe('TSX');
    expect(getCodeLanguageBadge('script.py')).toBe('PY');
    expect(getCodeLanguageBadge('Main.java')).toBe('JAVA');
    expect(getCodeLanguageBadge('config.json')).toBe('JSON');
    expect(getCodeLanguageBadge('notes.pdf')).toBeUndefined();
  });

  it('sanitizes long filenames and strips directory traversal attempts', () => {
    const traversed = sanitizeFilename('../../etc/passwd\0.txt');
    expect(traversed).not.toContain('..');
    expect(traversed).not.toContain('/');
    expect(traversed).not.toContain('\0');
    expect(traversed).toBe('passwd.txt');

    const longName = `${'a'.repeat(220)}.pdf`;
    const sanitized = sanitizeFilename(longName);
    expect(sanitized.length).toBeLessThanOrEqual(140);
  });

  it('validates safe files and rejects empty, oversized, or dangerous executables', () => {
    const validPdf = makeMockFile('Resistance and resilience.pdf', '%PDF-1.7 body', 'application/pdf');
    const pdfRes = validateFile(validPdf);
    expect(pdfRes.valid).toBe(true);
    expect(pdfRes.category).toBe('pdf');
    expect(pdfRes.isPdf).toBe(true);

    const emptyFile = makeMockFile('empty.txt', '', 'text/plain');
    expect(validateFile(emptyFile).valid).toBe(false);

    const exeFile = makeMockFile('malware.exe', 'MZ....', 'application/x-msdownload');
    expect(validateFile(exeFile).valid).toBe(false);

    const svgFile = makeMockFile('xss.svg', '<svg onload="alert(1)"/>', 'image/svg+xml');
    expect(validateFile(svgFile).valid).toBe(false);

    const fakeHugeFile = {
      name: 'huge.mp4',
      size: MAX_FILE_SIZE_BYTES + 1024,
      type: 'video/mp4',
    } as File;
    expect(validateFile(fakeHugeFile).valid).toBe(false);
  });
});

describe('Server-Side Attachment Validation & Extraction', () => {
  it('accepts valid single and multiple PDFs with %PDF- magic bytes', () => {
    const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF', 'latin1');
    const res = validateAndProcessUploadedAttachment({
      userId: 'user_test',
      fileName: 'Resistance and resilience.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdfBuffer.byteLength,
      base64Content: pdfBuffer.toString('base64'),
    });

    expect(res.ok).toBe(true);
    expect(res.attachment?.category).toBe('pdf');
    expect(res.attachment?.name).toBe('Resistance and resilience.pdf');
    expect(res.attachment?.pdfBase64).toBe(pdfBuffer.toString('base64'));
  });

  it('accepts valid PNG, JPEG, GIF, and WEBP image headers', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
    const webpBytes = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1');

    expect(
      validateAndProcessUploadedAttachment({
        userId: 'u1',
        fileName: 'shot.png',
        mimeType: 'image/png',
        base64Content: pngBytes.toString('base64'),
      }).ok
    ).toBe(true);

    expect(
      validateAndProcessUploadedAttachment({
        userId: 'u1',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        base64Content: jpgBytes.toString('base64'),
      }).ok
    ).toBe(true);

    expect(
      validateAndProcessUploadedAttachment({
        userId: 'u1',
        fileName: 'loop.gif',
        mimeType: 'image/gif',
        base64Content: gifBytes.toString('base64'),
      }).ok
    ).toBe(true);

    expect(
      validateAndProcessUploadedAttachment({
        userId: 'u1',
        fileName: 'banner.webp',
        mimeType: 'image/webp',
        base64Content: webpBytes.toString('base64'),
      }).ok
    ).toBe(true);
  });

  it('rejects renamed executable disguised as PDF or PNG', () => {
    const mzExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1');
    const spoofedPdf = validateAndProcessUploadedAttachment({
      userId: 'u1',
      fileName: 'exam_notes.pdf',
      mimeType: 'application/pdf',
      base64Content: mzExe.toString('base64'),
    });
    expect(spoofedPdf.ok).toBe(false);
    expect(spoofedPdf.code).toBe('BLOCKED_TYPE');

    const elfBin = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
    const spoofedPng = validateAndProcessUploadedAttachment({
      userId: 'u1',
      fileName: 'avatar.png',
      mimeType: 'image/png',
      base64Content: elfBin.toString('base64'),
    });
    expect(spoofedPng.ok).toBe(false);
    expect(spoofedPng.code).toBe('BLOCKED_TYPE');
  });

  it('extracts UTF-8 text from code & CSV attachments safely', () => {
    const code = 'export function add(a: number, b: number) { return a + b; }';
    const res = validateAndProcessUploadedAttachment({
      userId: 'u1',
      fileName: 'math.ts',
      mimeType: 'text/typescript',
      textContent: code,
    });
    expect(res.ok).toBe(true);
    expect(res.attachment?.category).toBe('code');
    expect(res.attachment?.extractedText).toContain('export function add');
  });
});

describe('Netlify Attachments Function Auth & Security Parity', () => {
  it('rejects unauthenticated requests with HTTP 401', async () => {
    const response = await attachmentsHandler({
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ fileName: 'notes.pdf', sizeBytes: 100 }),
    });
    expect(response.statusCode).toBe(401);
    const body = JSON.parse(response.body);
    expect(body.ok).toBe(false);
    expect(body.code).toBe('UNAUTHENTICATED');
  });

  it('rejects non-POST requests with HTTP 405', async () => {
    const response = await attachmentsHandler({
      httpMethod: 'GET',
      headers: {},
    });
    expect(response.statusCode).toBe(405);
  });

  it('validates an authenticated PDF upload and rejects spoofed binaries', async () => {
    const guest = issueGuestSessionToken();
    const validPdfB64 = Buffer.from('%PDF-1.5\n%test\n%%EOF', 'latin1').toString('base64');

    const okRes = await attachmentsHandler({
      httpMethod: 'POST',
      headers: { Authorization: `Bearer ${guest.token}` },
      body: JSON.stringify({
        fileName: 'Resistance and resilience.pdf',
        mimeType: 'application/pdf',
        base64Content: validPdfB64,
      }),
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = JSON.parse(okRes.body);
    expect(okBody.ok).toBe(true);
    expect(okBody.attachment.category).toBe('pdf');

    const spoofedRes = await attachmentsHandler({
      httpMethod: 'POST',
      headers: { Authorization: `Bearer ${guest.token}` },
      body: JSON.stringify({
        fileName: 'spoof.pdf',
        mimeType: 'application/pdf',
        base64Content: Buffer.from('MZ\x90\x00PE', 'latin1').toString('base64'),
      }),
    });
    expect(spoofedRes.statusCode).toBe(400);
    expect(JSON.parse(spoofedRes.body).code).toBe('BLOCKED_TYPE');
  });
});

describe('Message Serialization, Multi-Attachment Metadata & Failure Safety', () => {
  it('serializes a single PDF with prompt cleanly and parses metadata back', () => {
    const pdfAtt = makeReadyAttachment({
      name: 'Resistance and resilience.pdf',
      category: 'pdf',
      pdfBase64: 'JVBERi0xLjQ=',
      extractedText: 'Chapter 1: Resistance and Resilience fundamentals.',
      pageCount: 12,
    });

    const payload = buildAttachmentsMessagePayload(
      "Give me important questions from this who's come in my exam",
      [pdfAtt]
    );

    expect(payload).toContain('[ATTACHED_FILES_META:');
    expect(payload).toContain('[PDF_DATA_URL:data:application/pdf;base64,JVBERi0xLjQ=]');
    expect(payload).toContain('[ATTACHED_FILE_CONTENT_START name="Resistance and resilience.pdf" category="pdf"]');
    expect(payload).toContain("Give me important questions from this who's come in my exam");

    const parsedMeta = extractMessageAttachmentsMeta(payload);
    expect(parsedMeta).toHaveLength(1);
    expect(parsedMeta[0].name).toBe('Resistance and resilience.pdf');
    expect(parsedMeta[0].category).toBe('pdf');
    expect(parsedMeta[0].pageCount).toBe(12);
  });

  it('serializes multiple images and mixed file types with exact imageIndex mapping', () => {
    const img1 = makeReadyAttachment({
      id: 'att_img_1',
      name: 'diagram_1.png',
      category: 'image',
      mimeType: 'image/png',
      imageDataUrl: 'data:image/png;base64,AAAA',
    });
    const img2 = makeReadyAttachment({
      id: 'att_img_2',
      name: 'diagram_2.jpg',
      category: 'image',
      mimeType: 'image/jpeg',
      imageDataUrl: 'data:image/jpeg;base64,BBBB',
    });
    const codeAtt = makeReadyAttachment({
      id: 'att_code_1',
      name: 'solver.py',
      category: 'code',
      extension: 'py',
      codeLanguage: 'PY',
      extractedText: 'print("hello")',
    });
    const failedAtt = makeReadyAttachment({
      id: 'att_err_1',
      name: 'broken.pdf',
      status: 'error',
      error: 'Upload failed',
    });

    const payload = buildAttachmentsMessagePayload('Compare these diagrams and review solver.py', [
      img1,
      codeAtt,
      img2,
      failedAtt,
    ]);

    // Failed attachment must never be serialized into the sent message
    const meta = extractMessageAttachmentsMeta(payload);
    expect(meta).toHaveLength(3);
    expect(meta.map((m) => m.name)).toEqual(['diagram_1.png', 'solver.py', 'diagram_2.jpg']);
    expect(meta[0].imageIndex).toBe(0);
    expect(meta[1].imageIndex).toBeUndefined();
    expect(meta[1].codeLanguage).toBe('PY');
    expect(meta[2].imageIndex).toBe(1);

    const extractedImages = extractAllUserImageAttachments(payload);
    expect(extractedImages).toEqual([
      'data:image/png;base64,AAAA',
      'data:image/jpeg;base64,BBBB',
    ]);
  });

  it('generates a default analysis prompt when attachments are sent without user text', () => {
    const pdf1 = makeReadyAttachment({ id: 'p1', name: 'Unit1.pdf' });
    const pdf2 = makeReadyAttachment({ id: 'p2', name: 'Unit2.pdf' });

    const singlePayload = buildAttachmentsMessagePayload('', [pdf1]);
    expect(singlePayload).toContain('Examine and analyze "Unit1.pdf" in detail.');

    const multiPayload = buildAttachmentsMessagePayload('   ', [pdf1, pdf2]);
    expect(multiPayload).toContain('Examine and analyze these 2 attached files in detail.');
  });
});
