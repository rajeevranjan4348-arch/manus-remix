import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  createExecutionId,
  extractPublicResponseText,
  generateContentWithModelFallback,
  getCapabilityGeminiClient,
  recordCapabilityExecution,
  throwIfAborted,
} from './capabilityCore';

export type StudyCapabilityAction =
  | 'explain'
  | 'summarize'
  | 'quiz'
  | 'revision_notes'
  | 'qa';

export interface StudySourcePayload {
  id?: string;
  name: string;
  connectorId?: string;
  connectorName?: string;
  mimeType: string;
  extractedText?: string;
  pdfBase64?: string;
  imageBase64?: string;
  pageCount?: number;
}

export interface StudyQuizQuestion {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface StudyCapabilityRequest {
  action?: StudyCapabilityAction;
  prompt?: string;
  source: StudySourcePayload;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface StudyCapabilityResult {
  ok: true;
  executionId: string;
  capabilityId: 'study';
  action: StudyCapabilityAction;
  sourceName: string;
  answerMarkdown: string;
  quizQuestions?: StudyQuizQuestion[];
  model: string;
  durationMs: number;
}

const VALID_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

function inferStudyAction(action?: string, prompt?: string): StudyCapabilityAction {
  if (
    action === 'explain' ||
    action === 'summarize' ||
    action === 'quiz' ||
    action === 'revision_notes' ||
    action === 'qa'
  ) {
    return action;
  }
  const lower = String(prompt || '').toLowerCase();
  if (/\b(mcq|multiple.?choice|quiz|test my knowledge|practice questions?)\b/.test(lower)) {
    return 'quiz';
  }
  if (/\b(summar(?:ize|y)|overview|key takeaways?)\b/.test(lower)) {
    return 'summarize';
  }
  if (/\b(revision notes?|cheat sheet|flashcards?|bullet notes?)\b/.test(lower)) {
    return 'revision_notes';
  }
  if (/\b(explain|break down|teach me|walk me through)\b/.test(lower)) {
    return 'explain';
  }
  return 'qa';
}

function defaultPromptForAction(action: StudyCapabilityAction, sourceName: string): string {
  switch (action) {
    case 'summarize':
      return `Summarize "${sourceName}" clearly with key themes, structure, and essential takeaways.`;
    case 'explain':
      return `Explain the core concepts, formulas, diagrams, and terms in "${sourceName}" step by step.`;
    case 'quiz':
      return `Generate 5 multiple-choice questions (MCQs) with 4 options each, the correct answer, and brief explanations based strictly on "${sourceName}".`;
    case 'revision_notes':
      return `Create concise, high-yield exam revision notes and bullet summaries from "${sourceName}".`;
    default:
      return `Analyze "${sourceName}" and answer the learner's question accurately.`;
  }
}

/**
 * Real backend Study AI capability:
 * - Strictly grounded in the single uploaded or connected document/PDF/image.
 * - Supports native PDF & image multimodal reading via Gemini `inlineData` as well as extracted document text.
 * - Never substitutes ungrounded external facts when source content is missing.
 */
export async function executeStudyCapability(
  request: StudyCapabilityRequest
): Promise<StudyCapabilityResult> {
  const startedAt = Date.now();
  const executionId = createExecutionId('study');
  const source = request.source;

  if (!source || typeof source !== 'object' || !String(source.name || '').trim()) {
    throw new CapabilityError(
      'A study source (PDF, document, or image) must be selected before running Study AI.',
      'NO_SOURCE_CONTENT',
      400,
      false
    );
  }

  const hasText = typeof source.extractedText === 'string' && source.extractedText.trim().length > 0;
  const hasPdf = typeof source.pdfBase64 === 'string' && source.pdfBase64.trim().length > 0;
  const hasImage =
    typeof source.imageBase64 === 'string' &&
    source.imageBase64.trim().length > 0 &&
    VALID_IMAGE_MIMES.has(String(source.mimeType || '').toLowerCase());

  if (!hasText && !hasPdf && !hasImage) {
    throw new CapabilityError(
      `Cannot study "${source.name}" because no readable text, PDF data, or image content was provided.`,
      'NO_SOURCE_CONTENT',
      400,
      false
    );
  }

  const action = inferStudyAction(request.action, request.prompt);
  const userPrompt = String(request.prompt || '').trim() || defaultPromptForAction(action, source.name);

  const emitProgress = (stage: string, label: string, detail?: string, progress?: number) => {
    request.onProgress?.({
      capabilityId: 'study',
      stage,
      label,
      detail,
      progress,
      timestamp: new Date().toISOString(),
    });
  };

  let activeModel = 'gemini-4-hydrogen';

  try {
    throwIfAborted(request.signal, 'Study AI');
    const ai = getCapabilityGeminiClient();

    emitProgress(
      'reading_source',
      `Analyzing "${source.name}"`,
      hasImage
        ? 'Reading uploaded study image & visual diagrams'
        : hasPdf
          ? 'Reading PDF pages and structure'
          : 'Reading extracted document content',
      30
    );

    const parts: any[] = [];
    if (hasPdf) {
      parts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: source.pdfBase64!.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, ''),
        },
      });
    } else if (hasImage) {
      const normalizedMime = source.mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : source.mimeType.toLowerCase();
      parts.push({
        inlineData: {
          mimeType: normalizedMime,
          data: source.imageBase64!.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, ''),
        },
      });
    }

    const historyText = Array.isArray(request.conversationHistory) && request.conversationHistory.length > 0
      ? request.conversationHistory
          .slice(-8)
          .map((m) => `${m.role === 'assistant' ? 'Tutor' : 'Student'}: ${m.content.slice(0, 2000)}`)
          .join('\n')
      : '';

    const contextSegments = [
      `[STUDY SOURCE METADATA]`,
      `Name: ${source.name}`,
      `Origin: ${source.connectorName || source.connectorId || 'Local Upload'}`,
      `MIME Type: ${source.mimeType}`,
      source.pageCount ? `Pages: ${source.pageCount}` : '',
      hasText
        ? `\n[STUDY SOURCE EXTRACTED TEXT]\n${source.extractedText!.slice(0, 44_000)}\n[END STUDY SOURCE TEXT]`
        : '',
      historyText ? `\n[PRIOR STUDY SESSION Q&A]\n${historyText}` : '',
      `\n[STUDY ACTION: ${action.toUpperCase()}]\nStudent Request: ${userPrompt}`,
    ]
      .filter(Boolean)
      .join('\n');

    parts.push({ text: contextSegments });

    const systemInstruction = [
      `You are Deku AI Study Tutor working in STRICT SOURCE-ISOLATED mode for "${source.name}".`,
      'Rules:',
      '1. Base ALL explanations, summaries, quizzes, MCQs, revision notes, and answers strictly on the provided source material.',
      '2. If the student asks something not covered in the source, state clearly that it is not present in the selected document/image rather than inventing facts.',
      '3. For quizzes/MCQs, format questions clearly with numbered options A–D, an Answer Key, and concise source-grounded explanations.',
      '4. For explanations, use clear headings, step-by-step intuition, and references to sections, figures, or quotes from the source.',
      '5. Never expose private chain-of-thought.',
    ].join('\n');

    emitProgress(
      'generating_study_material',
      action === 'quiz'
        ? 'Building source-grounded quiz'
        : action === 'summarize'
          ? 'Drafting structured summary'
          : action === 'revision_notes'
            ? 'Compiling revision notes'
            : 'Preparing study explanation',
      `Strictly grounded in ${source.name}`,
      65
    );

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents: { parts },
      systemInstruction,
      thinkingLevel: action === 'explain' || action === 'quiz' ? 'MEDIUM' : 'LOW',
      signal: request.signal,
      label: 'Study AI',
    });

    activeModel = model;
    const answerMarkdown = extractPublicResponseText(response);
    if (!answerMarkdown) {
      throw new CapabilityError('Study AI returned an empty response. Please retry.', 'UPSTREAM_ERROR', 502, true);
    }

    const durationMs = Date.now() - startedAt;
    recordCapabilityExecution({
      executionId,
      capabilityId: 'study',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: contextSegments.length,
      outputChars: answerMarkdown.length,
    });

    emitProgress('completed', 'Study response ready', `Completed in ${(durationMs / 1000).toFixed(1)}s`, 100);

    return {
      ok: true,
      executionId,
      capabilityId: 'study',
      action,
      sourceName: source.name,
      answerMarkdown,
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Study AI request failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'study',
      status: classified.code === 'CANCELLED' ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: userPrompt.length,
      outputChars: 0,
      errorCode: classified.code,
    });
    throw classified;
  }
}
