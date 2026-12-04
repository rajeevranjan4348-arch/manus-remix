import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  SUPPORTED_VOICE_LANGUAGES,
  detectSpokenTranslationIntent,
  detectTextLanguageCode,
  findVoiceLanguage,
  formatLiveTranslatedCaption,
} from '../src/lib/voiceTranslationEngine';
import {
  extractTextFromDocxBuffer,
  extractTextFromXlsxBuffer,
  extractTextFromPptxBuffer,
  extractTextFromCsvOrTsv,
  extractTextFromPdfBuffer,
} from '../server/studySourceService';
import { validateAndProcessUploadedAttachment } from '../server/attachmentUploadService';
import {
  buildAttachmentsMessagePayload,
  type ComposerAttachmentItem,
} from '../src/hooks/useComposerAttachments';

describe('Real-Time Spoken Conversation Translation (70+ Languages)', () => {
  it('supports 70+ distinct spoken languages in the catalog', () => {
    const nonAutoLanguages = SUPPORTED_VOICE_LANGUAGES.filter((l) => l.code !== 'auto');
    expect(nonAutoLanguages.length).toBeGreaterThanOrEqual(70);
    expect(findVoiceLanguage('es-ES')?.name).toContain('Spanish');
    expect(findVoiceLanguage('japanese')?.code).toBe('ja-JP');
    expect(findVoiceLanguage('hindi')?.code).toBe('hi-IN');
    expect(findVoiceLanguage('swahili')?.code).toBe('sw-KE');
  });

  it('detects spoken translation requests across target languages', () => {
    const toSpanish = detectSpokenTranslationIntent(
      'Translate good morning how are you into Spanish'
    );
    expect(toSpanish.isTranslationRequest).toBe(true);
    expect(toSpanish.targetLanguageCode).toBe('es-ES');
    expect(toSpanish.targetLanguageName).toBe('Spanish');

    const toJapanese = detectSpokenTranslationIntent(
      'Can you say where is the train station in Japanese?'
    );
    expect(toJapanese.isTranslationRequest).toBe(true);
    expect(toJapanese.targetLanguageCode).toBe('ja-JP');
    expect(toJapanese.targetLanguageName).toBe('Japanese');

    const plainChat = detectSpokenTranslationIntent('What is the weather in London today?');
    expect(plainChat.isTranslationRequest).toBe(false);
  });

  it('detects script and lexical language codes for natural translated TTS audio', () => {
    expect(detectTextLanguageCode('こんにちは、元気ですか？')).toBe('ja-JP');
    expect(detectTextLanguageCode('안녕하세요 반갑습니다')).toBe('ko-KR');
    expect(detectTextLanguageCode('नमस्ते आप कैसे हैं')).toBe('hi-IN');
    expect(detectTextLanguageCode('مرحبا كيف حالك')).toBe('ar-SA');
    expect(detectTextLanguageCode('Привет, как дела?')).toBe('ru-RU');
    expect(detectTextLanguageCode('Hola, ¿cómo estás? Muchas gracias por favor.')).toBe('es-ES');
    expect(detectTextLanguageCode('Bonjour, merci beaucoup pour votre aide.')).toBe('fr-FR');
  });

  it('formats live translated captions with the target language badge', () => {
    const intent = detectSpokenTranslationIntent('Translate hello to French');
    const caption = formatLiveTranslatedCaption('Bonjour tout le monde', intent);
    expect(caption).toContain('French');
    expect(caption).toContain('Bonjour tout le monde');
  });
});

describe('Document Upload Pipeline (PDF, Word, Excel, PowerPoint) — Key Takeaways & Table Extraction', () => {
  it('extracts paragraphs and Markdown tables from Word (.docx) buffers', () => {
    const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Q4 Executive Summary: Revenue grew 28% year-over-year.</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Revenue</w:t></w:r></w:p></w:tc>
            </w:tr>
            <w:tr>
              <w:tc><w:p><w:r><w:t>North America</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>$4.2M</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
        </w:body>
      </w:document>`;

    const docxZip = zipSync({
      'word/document.xml': strToU8(documentXml),
    });

    const extracted = extractTextFromDocxBuffer(docxZip);
    expect(extracted).toContain('Q4 Executive Summary: Revenue grew 28% year-over-year.');
    expect(extracted).toContain('| Region | Revenue |');
    expect(extracted).toContain('| North America | $4.2M |');
  });

  it('extracts worksheets and converts rows into Markdown tables from Excel (.xlsx) buffers', () => {
    const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>Product</t></si>
        <si><t>Units Sold</t></si>
        <si><t>Enterprise Plan</t></si>
      </sst>`;
    const workbookXml = `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheets><sheet name="Sales Summary" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`;
    const sheet1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
          </row>
          <row r="2">
            <c r="A2" t="s"><v>2</v></c>
            <c r="B2"><v>1450</v></c>
          </row>
        </sheetData>
      </worksheet>`;

    const xlsxZip = zipSync({
      'xl/sharedStrings.xml': strToU8(sharedStringsXml),
      'xl/workbook.xml': strToU8(workbookXml),
      'xl/worksheets/sheet1.xml': strToU8(sheet1Xml),
    });

    const parsed = extractTextFromXlsxBuffer(xlsxZip);
    expect(parsed.sheetCount).toBe(1);
    expect(parsed.text).toContain('### Sheet: Sales Summary');
    expect(parsed.text).toContain('| Product | Units Sold |');
    expect(parsed.text).toContain('| Enterprise Plan | 1450 |');

    // Also verify server attachment upload service processes .xlsx
    const uploadRes = validateAndProcessUploadedAttachment({
      userId: 'usr_test',
      fileName: 'Q4_Sales.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      base64Content: Buffer.from(xlsxZip).toString('base64'),
    });
    expect(uploadRes.ok).toBe(true);
    expect(uploadRes.attachment?.category).toBe('spreadsheet');
    expect(uploadRes.attachment?.pageCount).toBe(1);
    expect(uploadRes.attachment?.extractedText).toContain('| Enterprise Plan | 1450 |');
  });

  it('extracts slides, tables, and speaker notes from PowerPoint (.pptx) buffers', () => {
    const slide1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld>
          <p:spTree>
            <p:sp>
              <p:txBody>
                <a:p><a:r><a:t>2026 Product Roadmap</a:t></a:r></a:p>
                <a:p><a:r><a:t>Launch real-time 70+ language voice translation</a:t></a:r></a:p>
              </p:txBody>
            </p:sp>
            <p:graphicFrame>
              <a:graphic>
                <a:graphicData>
                  <a:tbl>
                    <a:tr>
                      <a:tc><a:txBody><a:p><a:r><a:t>Milestone</a:t></a:r></a:p></a:txBody></a:tc>
                      <a:tc><a:txBody><a:p><a:r><a:t>Target</a:t></a:r></a:p></a:txBody></a:tc>
                    </a:tr>
                    <a:tr>
                      <a:tc><a:txBody><a:p><a:r><a:t>Voice Engine</a:t></a:r></a:p></a:txBody></a:tc>
                      <a:tc><a:txBody><a:p><a:r><a:t>Q1</a:t></a:r></a:p></a:txBody></a:tc>
                    </a:tr>
                  </a:tbl>
                </a:graphicData>
              </a:graphic>
            </p:graphicFrame>
          </p:spTree>
        </p:cSld>
      </p:sld>`;
    const notes1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Highlight enterprise adoption metrics.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
      </p:notes>`;

    const pptxZip = zipSync({
      'ppt/slides/slide1.xml': strToU8(slide1Xml),
      'ppt/notesSlides/notesSlide1.xml': strToU8(notes1Xml),
    });

    const parsed = extractTextFromPptxBuffer(pptxZip);
    expect(parsed.slideCount).toBe(1);
    expect(parsed.text).toContain('### Slide 1');
    expect(parsed.text).toContain('2026 Product Roadmap');
    expect(parsed.text).toContain('| Milestone | Target |');
    expect(parsed.text).toContain('| Voice Engine | Q1 |');
    expect(parsed.text).toContain('**Speaker Notes:** Highlight enterprise adoption metrics.');
  });

  it('converts CSV spreadsheets and PDF buffers and builds message payloads for key takeaways and table extraction', () => {
    const csvTable = extractTextFromCsvOrTsv('Metric,Q1,Q2\nARR,$1.2M,$1.8M', 'metrics.csv');
    expect(csvTable).toContain('| Metric | Q1 | Q2 |');
    expect(csvTable).toContain('| ARR | $1.2M | $1.8M |');

    const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n(Key Takeaway: Operating margin reached 24%) Tj\n%%EOF', 'latin1');
    const pdfRes = extractTextFromPdfBuffer(fakePdf);
    expect(pdfRes.pageCount).toBe(1);
    expect(pdfRes.text).toContain('Key Takeaway: Operating margin reached 24%');

    const dummyFile = new File(['dummy'], 'Deck.pptx', {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    const item: ComposerAttachmentItem = {
      id: 'att_1',
      fingerprint: 'fp_1',
      file: dummyFile,
      name: 'Deck.pptx',
      sanitizedName: 'Deck.pptx',
      mimeType: dummyFile.type,
      size: 1024,
      sizeFormatted: '1.0 KB',
      category: 'presentation',
      extension: 'pptx',
      status: 'ready',
      progress: 100,
      extractedText: '### Slide 1\n- Executive Overview',
      pageCount: 1,
    };

    const payload = buildAttachmentsMessagePayload('', [item]);
    expect(payload).toContain('### Slide 1');
    expect(payload).toContain(
      'Examine and analyze "Deck.pptx" in detail. Summarize the key takeaways and extract any tables or structured data.'
    );
  });
});
