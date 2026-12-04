/**
 * Task Tagger Utility Service ('src/services/taskTagger.ts')
 *
 * Uses AI model analysis (via server-side Gemini endpoint `/api/tag-task`) with resilient local pattern fallback
 * to automatically categorize completed tasks into relevant tags ('Research', 'Coding', 'Analysis', 'Design', 'Writing', 'Automation', 'General').
 * Saves tags to task metadata and localStorage upon completion.
 */

import {
  analyzeTaskTagsWithGemini,
  getSessionPriority,
  normalizeTaskPriority,
  saveSessionPriority,
  suggestTaskCategoriesBeforeStart,
  tagTaskAfterCompletion,
  TASK_CATEGORIES_SUGGESTED_EVENT,
  TASK_PRIORITY_LEVELS,
  TaskTag,
  type PreStartCategorySuggestion,
  type TaskPriority,
} from '@/lib/taskTaggingService';

export type { TaskTag, TaskPriority, PreStartCategorySuggestion };
export {
  suggestTaskCategoriesBeforeStart,
  TASK_CATEGORIES_SUGGESTED_EVENT,
  TASK_PRIORITY_LEVELS,
  normalizeTaskPriority,
  saveSessionPriority,
  getSessionPriority,
};

/**
 * Analyzes the task's prompt and content using the Gemini API to determine relevant tags.
 */
export async function tagTaskWithAI(
  prompt: string,
  content?: string,
  priority?: TaskPriority | string
): Promise<TaskTag[]> {
  if ((!prompt || typeof prompt !== 'string') && (!content || typeof content !== 'string')) {
    return ['General'];
  }

  return analyzeTaskTagsWithGemini({
    prompt: (prompt || '').trim(),
    content: (content || '').trim(),
    ...(priority !== undefined ? { priority } : {}),
  });
}

/**
 * Proactively triggers the Gemini-based tagger during task creation to suggest categories
 * before the task begins executing, including user-assigned priority metadata.
 */
export async function suggestCategoriesBeforeStart(
  prompt: string,
  options?: { taskId?: string; title?: string; priority?: TaskPriority | string; timeoutMs?: number }
): Promise<PreStartCategorySuggestion> {
  return suggestTaskCategoriesBeforeStart({
    id: options?.taskId,
    title: options?.title,
    prompt: (prompt || '').trim(),
    ...(options?.priority !== undefined ? { priority: options.priority } : {}),
    timeoutMs: options?.timeoutMs,
    stage: 'pre_start',
  });
}

/**
 * Processes and saves Gemini-generated tags to the task's metadata and localStorage upon completion.
 */
export async function processTaskTags(
  taskId: string,
  prompt: string,
  content?: string,
  priority?: TaskPriority | string
): Promise<TaskTag[]> {
  if (!taskId) return ['General'];

  return tagTaskAfterCompletion(taskId, prompt, {
    content: (content || '').trim(),
    ...(priority !== undefined ? { priority } : {}),
  });
}

export const taskTagger = {
  tagTaskWithAI,
  suggestCategoriesBeforeStart,
  processTaskTags,
};

export default taskTagger;
