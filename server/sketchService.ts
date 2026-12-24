import {
  CapabilityError,
  CapabilityProgressEvent,
  classifyCapabilityError,
  createExecutionId,
  extractPublicResponseText,
  generateContentWithModelFallback,
  getCapabilityGeminiClient,
  parseSafeImageDataUrl,
  recordCapabilityExecution,
  throwIfAborted,
} from './capabilityCore';
import {
  generateImageWithGemini,
  type ReferenceImagePart,
  type SupportedAspectRatio,
} from './imageGenerationService';

export type SketchCapabilityMode = 'generate_image' | 'analyze' | 'code';

export interface SketchCapabilityRequest {
  sketchDataUrl: string;
  prompt?: string;
  mode?: SketchCapabilityMode;
  aspectRatio?: SupportedAspectRatio;
  referenceImages?: Array<{ mimeType: string; data: string } | string>;
  taskId?: string;
  signal?: AbortSignal;
  onProgress?: (event: CapabilityProgressEvent) => void;
}

export interface SketchCapabilityResult {
  ok: true;
  executionId: string;
  capabilityId: 'sketch';
  mode: SketchCapabilityMode;
  interpretation: string;
  refinedPrompt?: string;
  imageDataUrl?: string;
  imageMimeType?: string;
  imageModel?: string;
  analysisMarkdown: string;
  model: string;
  durationMs: number;
}

function normalizeSketchReferences(
  rawRefs?: Array<{ mimeType: string; data: string } | string>
): ReferenceImagePart[] {
  if (!Array.isArray(rawRefs)) return [];
  const results: ReferenceImagePart[] = [];
  for (const item of rawRefs) {
    if (results.length >= 4) break;
    if (typeof item === 'string') {
      const parsed = parseSafeImageDataUrl(item);
      if (parsed) results.push(parsed);
    } else if (
      item &&
      typeof item.mimeType === 'string' &&
      /^image\/(png|jpeg|jpg|webp|gif)$/i.test(item.mimeType) &&
      typeof item.data === 'string' &&
      item.data.length <= 18 * 1024 * 1024
    ) {
      const cleanedData = item.data.replace(/\s+/g, '');
      if (
        cleanedData.length > 0 &&
        cleanedData.length <= 16 * 1024 * 1024 &&
        /^[A-Za-z0-9+/=]+$/.test(cleanedData)
      ) {
        results.push({
          mimeType: item.mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : item.mimeType.toLowerCase(),
          data: cleanedData,
        });
      }
    }
  }
  return results;
}

/**
 * Real backend Sketch AI capability:
 * - Understands hand-drawn sketches + optional reference images via Gemini multimodal vision.
 * - Can either turn sketches into real generated images (`generate_image`), analyze diagrams/drawings (`analyze`),
 *   or convert UI wireframes into production code (`code`).
 */
export async function executeSketchCapability(
  request: SketchCapabilityRequest
): Promise<SketchCapabilityResult> {
  const startedAt = Date.now();
  const executionId = createExecutionId('sketch');
  const mode: SketchCapabilityMode =
    request.mode === 'analyze' || request.mode === 'code' ? request.mode : 'generate_image';
  const userPrompt = String(request.prompt || '').trim();

  const emitProgress = (stage: string, label: string, detail?: string, progress?: number) => {
    request.onProgress?.({
      capabilityId: 'sketch',
      stage,
      label,
      detail,
      progress,
      timestamp: new Date().toISOString(),
    });
  };

  const sketchPart = parseSafeImageDataUrl(request.sketchDataUrl);
  if (!sketchPart) {
    throw new CapabilityError(
      'A valid sketch image (PNG, JPEG, or WebP data URL) is required.',
      'INVALID_INPUT',
      400,
      false
    );
  }

  const extraRefs = normalizeSketchReferences(request.referenceImages);
  let activeModel = 'gemini-4-hydrogen';

  try {
    throwIfAborted(request.signal, 'Sketch processing');
    const ai = getCapabilityGeminiClient();

    emitProgress(
      'understanding_sketch',
      'Analyzing sketch composition',
      extraRefs.length > 0
        ? `Inspecting hand-drawn sketch with ${extraRefs.length} reference image(s)`
        : 'Inspecting lines, layout, and visual intent',
      25
    );

    const multimodalParts: any[] = [
      { inlineData: { mimeType: sketchPart.mimeType, data: sketchPart.data } },
      ...extraRefs.map((ref) => ({ inlineData: { mimeType: ref.mimeType, data: ref.data } })),
    ];

    if (mode === 'generate_image') {
      multimodalParts.push({
        text:
          `You are a senior visual director interpreting a user's hand-drawn sketch${extraRefs.length > 0 ? ' alongside uploaded reference image(s)' : ''}.\n` +
          `User direction: "${userPrompt || 'Turn this sketch into a polished, high-detail finished artwork preserving the exact layout and subject.'}"\n\n` +
          `Respond in this exact compact format:\n` +
          `INTERPRETATION: <1-2 sentences describing what is drawn in the sketch>\n` +
          `IMAGE_PROMPT: <a vivid, detailed, coherent visual generation prompt that faithfully transforms the sketch geometry, composition, and user direction into a finished image>`,
      });

      const vision = await generateContentWithModelFallback(ai, {
        contents: { parts: multimodalParts },
        signal: request.signal,
        label: 'Sketch vision analysis',
      });
      activeModel = vision.model;
      const visionText = extractPublicResponseText(vision.response);

      const interpMatch = visionText.match(/INTERPRETATION:\s*([\s\S]*?)(?=IMAGE_PROMPT:|$)/i);
      const promptMatch = visionText.match(/IMAGE_PROMPT:\s*([\s\S]+)$/i);
      const interpretation =
        (interpMatch?.[1] || visionText || 'Interpreted sketch layout and subject.').trim();
      const refinedPrompt =
        (promptMatch?.[1] || `${userPrompt || 'Polished finished artwork based on this sketch'}. ${interpretation}`).trim();

      throwIfAborted(request.signal, 'Sketch image generation');
      emitProgress(
        'generating_image',
        'Rendering finished image from sketch',
        'Generating high-resolution artwork preserving your sketch composition',
        65
      );

      const generated = await generateImageWithGemini({
        prompt: refinedPrompt,
        aspectRatio: request.aspectRatio || '16:9',
        referenceImages: [sketchPart, ...extraRefs],
        strictRealGeneration: true,
        taskId: request.taskId || executionId,
        signal: request.signal,
      });

      const durationMs = Date.now() - startedAt;
      const analysisMarkdown =
        `![Sketch Render](${generated.imageDataUrl})\n\n` +
        `**Sketch Interpretation:** ${interpretation}\n\n` +
        `**Generation Prompt:** ${refinedPrompt}  \n` +
        `**Model:** \`${generated.model}\``;

      recordCapabilityExecution({
        executionId,
        capabilityId: 'sketch',
        status: 'completed',
        model: generated.model,
        durationMs,
        inputChars: userPrompt.length + 512,
        outputChars: analysisMarkdown.length,
      });

      emitProgress('completed', 'Sketch rendered', `Finished in ${(durationMs / 1000).toFixed(1)}s`, 100);

      return {
        ok: true,
        executionId,
        capabilityId: 'sketch',
        mode,
        interpretation,
        refinedPrompt,
        imageDataUrl: generated.imageDataUrl,
        imageMimeType: generated.mimeType,
        imageModel: generated.model,
        analysisMarkdown,
        model: generated.model,
        durationMs,
      };
    }

    // 'analyze' or 'code' mode — direct multimodal analysis / wireframe-to-code
    const taskDirective =
      mode === 'code'
        ? `Convert this hand-drawn UI/wireframe sketch into clean, responsive, production-ready HTML + Tailwind CSS code. Explain the detected layout structure briefly, then provide the complete code block.`
        : `Analyze this hand-drawn sketch carefully. Identify all shapes, labels, layout relationships, and address the user's request clearly and constructively.`;

    multimodalParts.push({
      text: `${taskDirective}\n\nUser instructions: ${userPrompt || 'Analyze this sketch in detail.'}`,
    });

    emitProgress(
      'synthesizing_analysis',
      mode === 'code' ? 'Converting sketch wireframe to code' : 'Synthesizing sketch analysis',
      'Processing multimodal vision output',
      65
    );

    const vision = await generateContentWithModelFallback(ai, {
      contents: { parts: multimodalParts },
      thinkingLevel: mode === 'code' ? 'MEDIUM' : 'LOW',
      signal: request.signal,
      label: 'Sketch analysis',
    });
    activeModel = vision.model;
    const analysisMarkdown = extractPublicResponseText(vision.response);
    if (!analysisMarkdown) {
      throw new CapabilityError('The AI model returned an empty analysis for this sketch.', 'UPSTREAM_ERROR', 502, true);
    }

    const durationMs = Date.now() - startedAt;
    recordCapabilityExecution({
      executionId,
      capabilityId: 'sketch',
      status: 'completed',
      model: activeModel,
      durationMs,
      inputChars: userPrompt.length + 512,
      outputChars: analysisMarkdown.length,
    });

    emitProgress('completed', 'Sketch analysis ready', `Finished in ${(durationMs / 1000).toFixed(1)}s`, 100);

    return {
      ok: true,
      executionId,
      capabilityId: 'sketch',
      mode,
      interpretation: analysisMarkdown.slice(0, 280),
      analysisMarkdown,
      model: activeModel,
      durationMs,
    };
  } catch (err) {
    const classified = classifyCapabilityError(err, 'Sketch processing failed.');
    recordCapabilityExecution({
      executionId,
      capabilityId: 'sketch',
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
