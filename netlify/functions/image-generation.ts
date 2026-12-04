import {
  editImageWithGemini,
  generateImageBatchWithGemini,
  generateImageWithGemini,
  getImageGenerationBackendStatus,
  ImageGenerationBackendError,
  formatGeneratedImageMarkdown,
  extractReferenceImagesFromContent,
  parseAspectRatioFromPrompt,
  parseImageSizeFromPrompt,
  parseReferenceImageInput,
  type ImageSpeedMode,
  type ImageOperationMode,
  SupportedAspectRatio,
  SupportedImageSize,
} from '../../server/imageGenerationService';
import { parseJsonBodyLimited } from '../../server/limitedJsonBody';
import { verifyBearerToken } from '../../src/middleware/auth';
import {
  enforceEndpointRateLimit,
  extractClientFingerprint,
  resolveCorrelationId,
  secureJsonResponse,
} from '../../server/security/apiSecurityGateway';
import { redactSecurityText, securityMonitor } from '../../server/security/securityMonitor';

export default async (req: Request) => {
  const correlationId = resolveCorrelationId((name) => req.headers.get(name));
  const fingerprint = extractClientFingerprint((name) => req.headers.get(name));

  if (req.method === 'GET') {
    const statusRate = await enforceEndpointRateLimit({
      bucketKey: `image-gen-status:${fingerprint}`,
      limit: 120,
      windowSeconds: 60,
      service: 'image-generation',
      endpoint: '/api/image-generation',
      correlationId,
      actor: fingerprint,
    });
    if (!statusRate.allowed) {
      return secureJsonResponse(
        { success: false, code: statusRate.code, error: statusRate.error, requestId: correlationId },
        statusRate.status,
        correlationId,
        statusRate.retryAfterSeconds ? { 'Retry-After': String(statusRate.retryAfterSeconds) } : undefined,
      );
    }
    return secureJsonResponse({ ...getImageGenerationBackendStatus(), requestId: correlationId }, 200, correlationId);
  }

  if (req.method !== 'POST') {
    return secureJsonResponse(
      { error: 'Method not allowed. Use GET or POST.', code: 'METHOD_NOT_ALLOWED', requestId: correlationId },
      405,
      correlationId,
    );
  }

  const decodedToken = await verifyBearerToken(req.headers.get('authorization') || undefined);
  if (!decodedToken?.uid) {
    securityMonitor.record({
      type: 'auth_failure',
      severity: 'medium',
      service: 'image-generation',
      detectionSource: 'netlify_function',
      correlationId,
      actor: fingerprint,
      endpoint: '/api/image-generation',
      remediationStatus: 'blocked',
      summary: 'Blocked unauthenticated POST request to image generation endpoint.',
    });
    return secureJsonResponse(
      {
        success: false,
        code: 'UNAUTHENTICATED',
        error: 'Authentication is required to generate images.',
        requestId: correlationId,
      },
      401,
      correlationId,
    );
  }

  const rateLimit = await enforceEndpointRateLimit({
    bucketKey: `image-gen:${decodedToken.uid}`,
    limit: 60,
    windowSeconds: 60,
    service: 'image-generation',
    endpoint: '/api/image-generation',
    correlationId,
    actor: decodedToken.uid,
  });
  if (!rateLimit.allowed) {
    return secureJsonResponse(
      { success: false, code: rateLimit.code, error: rateLimit.error, requestId: correlationId },
      rateLimit.status,
      correlationId,
      rateLimit.retryAfterSeconds ? { 'Retry-After': String(rateLimit.retryAfterSeconds) } : undefined,
    );
  }

  const parsedBody = await parseJsonBodyLimited(req, 8 * 1024 * 1024);
  if (!parsedBody.ok) {
    securityMonitor.record({
      type: 'payload_rejected',
      severity: parsedBody.status === 413 ? 'medium' : 'low',
      service: 'image-generation',
      detectionSource: 'limited_json_parser',
      correlationId,
      actor: decodedToken.uid,
      endpoint: '/api/image-generation',
      remediationStatus: 'blocked',
      summary: `Rejected image generation body (${parsedBody.code}).`,
    });
    return secureJsonResponse(
      { success: false, error: parsedBody.error, code: parsedBody.code, requestId: correlationId },
      parsedBody.status,
      correlationId,
    );
  }

  const body: any = parsedBody.value || {};
  const resolveSpeedMode = (raw: unknown, highQualityFlag?: boolean): ImageSpeedMode => {
    if (raw === 'fast' || raw === 'balanced' || raw === 'quality') return raw;
    return highQualityFlag ? 'quality' : 'fast';
  };

  // High-volume parallel batch creation & editing endpoint (`{ requests: [...] }`)
  if (Array.isArray(body.requests)) {
    if (body.requests.length === 0 || body.requests.length > 12) {
      return secureJsonResponse(
        {
          success: false,
          code: 'INVALID_BATCH',
          error: 'Batch requests must contain between 1 and 12 image items.',
          requestId: correlationId,
        },
        400,
        correlationId,
      );
    }

    const batchSpeedMode = resolveSpeedMode(body.speedMode, Boolean(body.highQuality));
    const batchItems = body.requests.map((item: any) => {
      const itemPrompt = typeof item?.prompt === 'string' ? item.prompt.trim() : '';
      const { images: inlineRefs, strippedText } = extractReferenceImagesFromContent(itemPrompt);
      const explicitRefs = Array.isArray(item?.referenceImages)
        ? item.referenceImages
            .map((img: unknown) => parseReferenceImageInput(img))
            .filter((img: any): img is { mimeType: string; data: string } => Boolean(img))
        : [];
      const sourceRef = parseReferenceImageInput(item?.sourceImage);
      const referenceImages = [
        ...(sourceRef ? [sourceRef] : []),
        ...explicitRefs,
        ...inlineRefs,
      ].slice(0, 6);
      const parsedSize = parseImageSizeFromPrompt(strippedText || itemPrompt);
      const operation: ImageOperationMode =
        item?.operation === 'edit' || referenceImages.length > 0 ? 'edit' : 'create';
      return {
        prompt: (strippedText || itemPrompt).slice(0, 20_000),
        aspectRatio:
          typeof item?.aspectRatio === 'string' && item.aspectRatio.trim()
            ? (item.aspectRatio.trim() as SupportedAspectRatio)
            : parseAspectRatioFromPrompt(strippedText || itemPrompt),
        imageSize:
          typeof item?.imageSize === 'string' && ['1K', '2K', '4K'].includes(item.imageSize.trim().toUpperCase())
            ? (item.imageSize.trim().toUpperCase() as SupportedImageSize)
            : parsedSize.imageSize,
        model: typeof item?.model === 'string' ? item.model : undefined,
        highQuality: Boolean(item?.highQuality || parsedSize.explicitResolution),
        speedMode: resolveSpeedMode(item?.speedMode, Boolean(item?.highQuality)) || batchSpeedMode,
        operation,
        skipPaidModels: item?.skipPaidModels === true || body.skipPaidModels === true,
        referenceImages,
        strictRealGeneration: Boolean(item?.strictRealGeneration ?? body.strictRealGeneration),
        taskId: typeof item?.taskId === 'string' ? item.taskId : undefined,
      };
    });

    const batchResult = await generateImageBatchWithGemini({
      requests: batchItems,
      concurrency: typeof body.concurrency === 'number' ? body.concurrency : 4,
      speedMode: batchSpeedMode,
    });

    return secureJsonResponse(
      {
        ...batchResult,
        requestId: correlationId,
      },
      200,
      correlationId,
    );
  }

  const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!rawPrompt || rawPrompt.length > 20_000) {
    return secureJsonResponse(
      {
        success: false,
        error: !rawPrompt ? 'An image prompt is required.' : 'Image prompt exceeds maximum allowed length.',
        code: 'INVALID_PROMPT',
        requestId: correlationId,
      },
      400,
      correlationId,
    );
  }

  try {
    const { images: inlineRefImages, strippedText } = extractReferenceImagesFromContent(rawPrompt);
    const sourceRef = parseReferenceImageInput(body.sourceImage);
    const explicitRefImages = Array.isArray(body.referenceImages)
      ? body.referenceImages
          .map((img: unknown) => parseReferenceImageInput(img))
          .filter((img: any): img is { mimeType: string; data: string } => Boolean(img))
      : [];
    const referenceImages = [
      ...(sourceRef ? [sourceRef] : []),
      ...explicitRefImages,
      ...inlineRefImages,
    ].slice(0, 6);

    const aspectRatio: SupportedAspectRatio =
      typeof body.aspectRatio === 'string' && body.aspectRatio.trim()
        ? (body.aspectRatio.trim() as SupportedAspectRatio)
        : parseAspectRatioFromPrompt(strippedText || rawPrompt);

    const parsedSize = parseImageSizeFromPrompt(strippedText || rawPrompt);
    const imageSize: SupportedImageSize =
      typeof body.imageSize === 'string' && ['1K', '2K', '4K'].includes(body.imageSize.trim().toUpperCase())
        ? (body.imageSize.trim().toUpperCase() as SupportedImageSize)
        : parsedSize.imageSize;

    const speedMode = resolveSpeedMode(body.speedMode, Boolean(body.highQuality || parsedSize.explicitResolution));
    const isExplicitEdit = body.operation === 'edit';

    const requestOptions = {
      prompt: strippedText || rawPrompt,
      aspectRatio,
      imageSize,
      model: typeof body.model === 'string' ? body.model : undefined,
      highQuality: Boolean(body.highQuality || parsedSize.explicitResolution),
      speedMode,
      skipPaidModels: body.skipPaidModels === true,
      useGoogleSearch: Boolean(body.useGoogleSearch),
      useImageSearch: Boolean(body.useImageSearch),
      referenceImages,
      strictRealGeneration: Boolean(body.strictRealGeneration),
      taskId: typeof body.taskId === 'string' ? body.taskId : undefined,
    };

    const result = isExplicitEdit
      ? await editImageWithGemini(requestOptions)
      : await generateImageWithGemini({
          ...requestOptions,
          operation: referenceImages.length > 0 ? 'edit' : 'create',
        });

    return secureJsonResponse(
      {
        success: true,
        requestId: correlationId,
        provider: result.provider,
        model: result.model,
        mimeType: result.mimeType,
        imageDataUrl: result.imageDataUrl,
        aspectRatio: result.aspectRatio,
        imageSize: result.imageSize,
        caption: result.caption,
        alt: result.prompt.slice(0, 180),
        isEdited: result.isEdited,
        operation: result.operation,
        speedMode: result.speedMode,
        durationMs: result.durationMs,
        markdown: formatGeneratedImageMarkdown(result),
      },
      200,
      correlationId,
    );
  } catch (err: any) {
    if (err instanceof ImageGenerationBackendError) {
      return secureJsonResponse(
        {
          success: false,
          code: err.code,
          error: redactSecurityText(err.message, 220),
          retryable: err.retryable,
          requestId: correlationId,
        },
        err.httpStatus,
        correlationId,
      );
    }
    securityMonitor.record({
      type: 'provider_failure',
      severity: 'medium',
      service: 'image-generation',
      detectionSource: 'netlify_function',
      correlationId,
      actor: decodedToken.uid,
      endpoint: '/api/image-generation',
      remediationStatus: 'observed',
      summary: `Image generation failed: ${redactSecurityText(err, 180)}`,
    });
    return secureJsonResponse(
      {
        success: false,
        code: 'GENERATION_FAILED',
        error: 'Failed to generate image. Please try again.',
        retryable: true,
        requestId: correlationId,
      },
      500,
      correlationId,
    );
  }
};
