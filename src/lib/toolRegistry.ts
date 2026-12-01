export type ChatToolId =
  | 'create_image'
  | 'sketch'
  | 'thinking'
  | 'deep_research'
  | 'study'
  | 'game_studio';

export type ToolExecutionStatus = 'idle' | 'ready' | 'running' | 'completed' | 'error' | 'cancelled';

export interface ChatToolDescriptor {
  id: ChatToolId;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
  availability: 'available' | 'requires_connector' | 'unavailable';
  backendSupport: {
    endpoint: string;
    streaming: boolean;
    serverlessCompatible: boolean;
  };
  requiredPermissions: string[];
  supportsCancellation: boolean;
  modeType: 'composer_mode' | 'workspace_modal' | 'embedded_mode';
}

export interface ChatToolRuntimeState {
  status: ToolExecutionStatus;
  progressText?: string;
  error?: string | null;
  startedAt?: number;
  completedAt?: number;
}

export interface StudyQuickAction {
  id: string;
  label: string;
  prompt: string;
}

/**
 * Unified Tool Registry in the exact required 6-tool order:
 * 1. Create image
 * 2. Sketch
 * 3. Thinking
 * 4. Deep research
 * 5. Study
 * 6. Game Studio
 */
export const CHAT_TOOL_REGISTRY: readonly ChatToolDescriptor[] = [
  {
    id: 'create_image',
    order: 1,
    label: 'Create image',
    shortLabel: 'Image',
    description: 'Generate high-resolution images from text prompts and reference images.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/create-image',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['ai.image_generation'],
    supportsCancellation: true,
    modeType: 'composer_mode',
  },
  {
    id: 'sketch',
    order: 2,
    label: 'Sketch',
    shortLabel: 'Sketch',
    description: 'Open an interactive touch and mouse drawing pad and turn sketches into AI images or analysis.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/sketch',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['ui.canvas', 'ai.vision'],
    supportsCancellation: true,
    modeType: 'workspace_modal',
  },
  {
    id: 'thinking',
    order: 3,
    label: 'Thinking',
    shortLabel: 'Thinking',
    description: 'Enable extended reasoning for complex multi-step problem solving.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/thinking',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['ai.extended_reasoning'],
    supportsCancellation: true,
    modeType: 'composer_mode',
  },
  {
    id: 'deep_research',
    order: 4,
    label: 'Deep research',
    shortLabel: 'Deep research',
    description: 'Run a multi-step live web research workflow with verified sources and citations.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/deep-research',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['ai.live_research', 'web.search'],
    supportsCancellation: true,
    modeType: 'composer_mode',
  },
  {
    id: 'study',
    order: 5,
    label: 'Study',
    shortLabel: 'Study',
    description: 'Connector-aware Study Mode with strict document & image isolation, exam prep, MCQs, and notes.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/study',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['study.read_selected_source'],
    supportsCancellation: true,
    modeType: 'embedded_mode',
  },
  {
    id: 'game_studio',
    order: 6,
    label: 'Game Studio',
    shortLabel: 'Game Studio',
    description: 'Plan, generate, live-preview, and iterate playable HTML5/Canvas games in a sandbox.',
    availability: 'available',
    backendSupport: {
      endpoint: '/api/capabilities/game-studio',
      streaming: true,
      serverlessCompatible: true,
    },
    requiredPermissions: ['sandbox.preview', 'ai.game_generation'],
    supportsCancellation: true,
    modeType: 'workspace_modal',
  },
] as const;

export const CHAT_TOOL_BY_ID: Record<ChatToolId, ChatToolDescriptor> = CHAT_TOOL_REGISTRY.reduce(
  (acc, tool) => {
    acc[tool.id] = tool;
    return acc;
  },
  {} as Record<ChatToolId, ChatToolDescriptor>
);

export const STUDY_QUICK_ACTIONS: readonly StudyQuickAction[] = [
  {
    id: 'important_questions',
    label: 'Generate important questions',
    prompt: 'Generate the most important exam questions and model answers from this document.',
  },
  {
    id: 'summarize',
    label: 'Summarize this document',
    prompt: 'Summarize this document clearly with key themes, main points, and structured takeaways.',
  },
  {
    id: 'explain_topic',
    label: 'Explain a topic',
    prompt: 'Explain the core concepts and key terms in this document step by step with examples from the text.',
  },
  {
    id: 'generate_mcqs',
    label: 'Generate MCQs',
    prompt: 'Generate 10 multiple-choice questions (MCQs) with 4 options each and an answer key based strictly on this document.',
  },
  {
    id: 'revision_notes',
    label: 'Create revision notes',
    prompt: 'Create concise, high-yield exam revision notes and bullet summaries from this document.',
  },
  {
    id: 'test_knowledge',
    label: 'Test my knowledge',
    prompt: 'Quiz me interactively with 5 progressive questions from this document, starting with Question 1.',
  },
] as const;

export function createInitialToolStates(): Record<ChatToolId, ChatToolRuntimeState> {
  return {
    create_image: { status: 'idle', error: null },
    sketch: { status: 'idle', error: null },
    thinking: { status: 'idle', error: null },
    deep_research: { status: 'idle', error: null },
    study: { status: 'idle', error: null },
    game_studio: { status: 'idle', error: null },
  };
}

export function getToolDescriptor(id: ChatToolId): ChatToolDescriptor {
  return CHAT_TOOL_BY_ID[id];
}

export function isToolCurrentlyRunning(state: ChatToolRuntimeState | undefined): boolean {
  return state?.status === 'running';
}

export interface StudySelectedSource {
  id: string;
  name: string;
  connectorId: 'local' | 'drive' | 'docs' | 'onedrive' | 'dropbox' | 'notion';
  connectorName: string;
  mimeType: string;
  pageCount?: number;
  sizeBytes?: number;
  accountEmail?: string | null;
  extractedText?: string;
  pdfBase64?: string;
  imageBase64?: string;
  characterCount?: number;
  loadedAt: string;
  readable: boolean;
  errorMessage?: string;
  requiresReconnect?: boolean;
}

/**
 * Formats an isolated Study Mode payload prefix for the backend AI route.
 * The visible user chat bubble strips this prefix cleanly while displaying the source pill & Study badge.
 */
export function buildIsolatedStudyMessagePayload(
  userQuestion: string,
  source: StudySelectedSource
): string {
  const safeName = source.name.replace(/[\[\]|]/g, ' ').trim();
  const safeConnector = source.connectorName.replace(/[\[\]|]/g, ' ').trim();
  const headerTag = `[STUDY_MODE_ISOLATED_SOURCE:name=${safeName}|connector=${safeConnector}|pages=${source.pageCount || 0}|readable=${source.readable ? 'true' : 'false'}]`;

  const blocks: string[] = [headerTag];

  if (source.pdfBase64 && source.mimeType === 'application/pdf') {
    blocks.push(`[PDF_DATA_URL:data:application/pdf;base64,${source.pdfBase64}]`);
  } else if (source.imageBase64 && source.mimeType.startsWith('image/')) {
    blocks.push(`[IMAGE_DATA_URL:data:${source.mimeType};base64,${source.imageBase64}]`);
  }

  if (source.extractedText && source.extractedText.trim().length > 0) {
    blocks.push(
      `[STUDY_SOURCE_CONTENT_START]\n${source.extractedText.slice(0, 42_000)}\n[STUDY_SOURCE_CONTENT_END]`
    );
  }

  blocks.push(userQuestion.trim());
  return blocks.join('\n\n');
}
