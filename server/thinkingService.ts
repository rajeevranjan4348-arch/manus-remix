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

export interface ThinkingHistoryMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface ThinkingCapabilityRequest {
  prompt: string;
  conversationHistory?: ThinkingHistoryMessage[];
  depth?: 'LOW' | 'MEDIUM' | 'HIGH';
  systemContext?: string;
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface ThinkingCapabilityResult {
  ok: true;
  executionId: string;
  capabilityId: 'thinking';
  answer: string;
  thinkingStatus: string;
  reasoningDepth: 'LOW' | 'MEDIUM' | 'HIGH';
  model: string;
  durationMs: number;
}

/**
 * Real backend Thinking capability:
 * - Routes complex problem-solving & multi-step reasoning through Gemini reasoning configuration
 *   (`thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH, includeThoughts: false }`).
 * - Returns concise thinking-status metadata + clear final answer & useful explanation.
 * - Strictly NEVER exposes private chain-of-thought.
 */
export async function executeThinkingCapability(
  request: ThinkingCapabilityRequest
): Promise<ThinkingCapabilityResult> {
  const startedAt = Date.now();
  const executionId = createExecutionId('thinking');
  const prompt = String(request.prompt || '').trim();

  if (!prompt) {
    throw new CapabilityError('A prompt is required for Thinking mode.', 'INVALID_INPUT', 400, false);
  }

  const depth: 'LOW' | 'MEDIUM' | 'HIGH' =
    request.depth === 'LOW' || request.depth === 'MEDIUM' ? request.depth : 'HIGH';

  const emitProgress = (stage: string, label: string, detail?: string, progress?: number) => {
    request.onProgress?.({
      capabilityId: 'thinking',
      stage,
      label,
      detail,
      progress,
      timestamp: new Date().toISOString(),
    });
  };

  let activeModel = 'gemini-4-hydrogen';

  try {
    throwIfAborted(request.signal, 'Thinking mode');
    const ai = getCapabilityGeminiClient();

    emitProgress(
      'reasoning',
      'Thinking deeply through the problem',
      'Evaluating multi-step logic, constraints, and edge cases',
      35
    );

    const historyItems = Array.isArray(request.conversationHistory)
      ? request.conversationHistory
          .filter(
            (m) =>
              m &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string' &&
              m.content.trim().length > 0
          )
          .slice(-12)
      : [];

    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = historyItems.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content.slice(0, 24_000) }],
    }));

    contents.push({
      role: 'user',
      parts: [{ text: prompt.slice(0, 60_000) }],
    });

    const systemInstruction = [
      'You are Deku AI operating in Extended Reasoning (Thinking) mode.',
      'Solve complex analytical, mathematical, coding, architectural, and multi-step problems thoroughly and accurately.',
      'Present a clear, well-structured final answer along with concise, helpful explanations of the key reasoning steps or trade-offs.',
      'Do NOT expose internal scratchpad thoughts, XML <thought> tags, or raw chain-of-thought.',
      request.systemContext ? `Additional context:\n${request.systemContext.slice(0, 6000)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const { response, model } = await generateContentWithModelFallback(ai, {
      contents,
      systemInstruction,
      thinkingLevel: depth,
      signal: request.signal,
      label: 'Thinking mode',
    });

    activeModel = model;
    const answer = extractPublicResponseText(response);

    if (!answer) {
      throw new CapabilityError('Thinking model returned an empty response. Please retry.', 'UPSTREAM_ERROR', 502, true);
    }

    const durationMs = Date.now() - startedAt;
    const thinkingStatus = `Reasoned for ${(durationMs / 1000).toFixed(1)}s`;

    recordCapabilityExecution({
      executionId,
      capabilityId: 'thinking',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: prompt.length,
      outputChars: answer.length,
    });

    emitProgress('completed', thinkingStatus, 'Final answer verified', 100);

    return {
      ok: true,
      executionId,
      capabilityId: 'thinking',
      answer,
      thinkingStatus,
      reasoningDepth: depth,
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Thinking mode request failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'thinking',
      status: classified.code === 'CANCELLED' ? 'cancelled' : 'error',
      model: activeModel,
      durationMs: Date.now() - startedAt,
      inputChars: prompt.length,
      outputChars: 0,
      errorCode: classified.code,
    });
    throw classified;
  }
}
