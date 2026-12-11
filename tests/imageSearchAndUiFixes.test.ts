import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { detectImageGenerationIntent } from '../server/imageGenerationService';
import {
  detectVisualSubjectQuery,
  extractResolvedRelationalEntity,
  isImageRelevantToEntity,
  isRelationalEntityQuery,
  resolveVerifiedEntityProfile,
} from '../src/lib/visualAnswerEngine';
import { MODEL_CATALOG, resolveResponseModelBadge } from '../src/lib/modelCatalog';
import { MarkdownRenderer } from '../src/components/agent/MarkdownRenderer';
import { EditorialImageMosaic } from '../src/components/agent/PremiumResponseVisuals';
import { matchVoiceCommand } from '../src/lib/voiceCommands';
import {
  dispatchWorkspaceVoiceCommandAction,
  type WorkspaceVoiceCommandHandlers,
} from '../src/hooks/useVoiceCommandInterface';

const rootDir = process.cwd();
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(rootDir, relPath), 'utf8');

function createMockHandlers(): WorkspaceVoiceCommandHandlers {
  return {
    onStartTask: vi.fn(),
    onNewTask: vi.fn(),
    onPauseTask: vi.fn(),
    onResumeTask: vi.fn(),
    onStopTask: vi.fn(),
    onExportChat: vi.fn(),
    onNavigate: vi.fn(),
    onGoBack: vi.fn(),
    onOpenPanel: vi.fn(),
    onClosePanel: vi.fn(),
    onSetHistoryTab: vi.fn(),
    onSetSettingsTab: vi.fn(),
    onOpenSidebar: vi.fn(),
    onCloseSidebar: vi.fn(),
    onToggleSidebar: vi.fn(),
    onSetTheme: vi.fn(),
    onToggleTheme: vi.fn(),
    onOpenSearch: vi.fn(),
    onStopListening: vi.fn(),
  };
}

describe('Deku AI — Voice Commands (Pause & Resume Task)', () => {
  it('matches Pause task and Resume task voice commands and dispatches to handlers', () => {
    const pausePhrases = ['Pause task', 'Hey Deku pause the task', 'pause current task', 'pause agent'];
    for (const phrase of pausePhrases) {
      const cmd = matchVoiceCommand(phrase);
      expect(cmd?.matched).toBe(true);
      expect(cmd?.action).toBe('workspace_task');
      expect(cmd?.parameters?.taskAction).toBe('pause_task');
    }

    const resumePhrases = ['Resume task', 'Deku resume the task', 'continue task', 'unpause task'];
    for (const phrase of resumePhrases) {
      const cmd = matchVoiceCommand(phrase);
      expect(cmd?.matched).toBe(true);
      expect(cmd?.action).toBe('workspace_task');
      expect(cmd?.parameters?.taskAction).toBe('resume_task');
    }

    const handlers = createMockHandlers();
    const pauseCmd = matchVoiceCommand('Pause task')!;
    const resumeCmd = matchVoiceCommand('Resume task')!;

    expect(dispatchWorkspaceVoiceCommandAction(pauseCmd, handlers)).toBe(true);
    expect(handlers.onPauseTask).toHaveBeenCalledTimes(1);

    expect(dispatchWorkspaceVoiceCommandAction(resumeCmd, handlers)).toBe(true);
    expect(handlers.onResumeTask).toHaveBeenCalledTimes(1);
  });
});

describe('Deku AI — Image Search Intent vs Text Answer vs Image Generation', () => {
  const jayaAssistantBio =
    '**Jaya Bachchan** (née Bhaduri) is the wife of legendary Indian actor **Amitabh Bachchan**. A celebrated veteran actress and politician, she married Amitabh Bachchan on June 3, 1973.\n\n### Quick Information\n- **Full Name:** Jaya Bachchan\n- **Occupation:** Actress, Politician';

  it('Query 1: "Amitabh Bachchan wife picture" routes to Image Search and resolves Jaya Bachchan', () => {
    // Must NOT invoke AI image generation
    expect(detectImageGenerationIntent('Amitabh Bachchan wife picture').isImageRequest).toBe(false);

    expect(isRelationalEntityQuery('Amitabh Bachchan wife picture')).toBe(true);
    expect(extractResolvedRelationalEntity('Amitabh Bachchan wife picture', jayaAssistantBio)).toBe(
      'Jaya Bachchan'
    );

    const detectedWithBio = detectVisualSubjectQuery('Amitabh Bachchan wife picture', jayaAssistantBio);
    expect(detectedWithBio.shouldDisplayImages).toBe(true);
    expect(detectedWithBio.explicitPhotoRequest).toBe(true);
    expect(detectedWithBio.primarySubject).toBe('Jaya Bachchan');
    expect(detectedWithBio.searchQueries).toEqual(expect.arrayContaining(['Jaya Bachchan']));

    // Even before assistant bio completes, relational image-search intent is detected
    const detectedPreBio = detectVisualSubjectQuery('Amitabh Bachchan wife picture');
    expect(detectedPreBio.shouldDisplayImages).toBe(true);
    expect(detectedPreBio.explicitPhotoRequest).toBe(true);
    expect(detectedPreBio.entityProfile?.isRelationalLookup).toBe(true);

    // Verified portrait of Jaya Bachchan whose caption mentions "wife of Amitabh Bachchan" MUST be accepted
    const jayaProfile = resolveVerifiedEntityProfile('Jaya Bachchan', 'person');
    expect(
      isImageRelevantToEntity(
        {
          url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/36/Jaya_Bachchan_2019.jpg/640px-Jaya_Bachchan_2019.jpg',
          thumbnailUrl:
            'https://upload.wikimedia.org/wikipedia/commons/thumb/3/36/Jaya_Bachchan_2019.jpg/640px-Jaya_Bachchan_2019.jpg',
          title: 'Jaya Bachchan',
          caption: 'Jaya Bachchan — Indian actress and politician, wife of Amitabh Bachchan',
          subject: 'Jaya Bachchan',
          width: 640,
          height: 800,
        },
        jayaProfile
      )
    ).toBe(true);

    // Relative-of-target guard still blocks spouse photos when querying the other person directly
    const modiProfile = resolveVerifiedEntityProfile('Narendra Modi', 'person');
    expect(
      isImageRelevantToEntity(
        {
          url: 'https://upload.wikimedia.org/wikipedia/commons/1/11/Jashodaben.jpg',
          thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/1/11/Jashodaben.jpg',
          title: 'Jashodaben',
          caption: 'Jashodaben, wife of Narendra Modi',
          subject: 'Narendra Modi',
          width: 640,
          height: 800,
        },
        modiProfile
      )
    ).toBe(false);
  });

  it('Query 2: "Show me pictures of Jaya Bachchan" routes to Image Search (not generation)', () => {
    expect(detectImageGenerationIntent('Show me pictures of Jaya Bachchan').isImageRequest).toBe(false);

    const detected = detectVisualSubjectQuery('Show me pictures of Jaya Bachchan');
    expect(detected.shouldDisplayImages).toBe(true);
    expect(detected.explicitPhotoRequest).toBe(true);
    expect(detected.primarySubject).toBe('Jaya Bachchan');
  });

  it('Query 3: "Who is Amitabh Bachchan\'s wife?" returns a normal textual answer without unsolicited images', () => {
    expect(detectImageGenerationIntent("Who is Amitabh Bachchan's wife?").isImageRequest).toBe(false);

    const detected = detectVisualSubjectQuery("Who is Amitabh Bachchan's wife?", jayaAssistantBio);
    expect(detected.shouldDisplayImages).toBe(false);
    expect(detected.explicitPhotoRequest).toBe(false);
  });

  it('Query 4: "Show me photos of Iron Man" routes to Image Search (not generation)', () => {
    expect(detectImageGenerationIntent('Show me photos of Iron Man').isImageRequest).toBe(false);

    const detected = detectVisualSubjectQuery('Show me photos of Iron Man');
    expect(detected.shouldDisplayImages).toBe(true);
    expect(detected.explicitPhotoRequest).toBe(true);
    expect(detected.primarySubject).toBe('Iron Man');
    expect(detected.category).toBe('character');
  });

  it('Query 5: "Generate an image of a futuristic city." routes to Image Generation (not image search)', () => {
    const gen = detectImageGenerationIntent('Generate an image of a futuristic city.');
    expect(gen.isImageRequest).toBe(true);
    expect(gen.cleanPrompt).toMatch(/futuristic city/i);

    const search = detectVisualSubjectQuery('Generate an image of a futuristic city.');
    expect(search.shouldDisplayImages).toBe(false);
  });

  it('supports natural-language image search variants (celebrity photos, actor images, profile picture, historical photographs)', () => {
    const queries = [
      { prompt: 'Celebrity photos of Priyanka Chopra', expected: 'Priyanka Chopra' },
      { prompt: 'Actor images of Shah Rukh Khan', expected: 'Shah Rukh Khan' },
      { prompt: 'Profile picture of Virat Kohli', expected: 'Virat Kohli' },
      { prompt: 'Historical photographs of Albert Einstein', expected: 'Albert Einstein' },
    ];

    for (const { prompt, expected } of queries) {
      expect(detectImageGenerationIntent(prompt).isImageRequest).toBe(false);
      const detected = detectVisualSubjectQuery(prompt);
      expect(detected.shouldDisplayImages).toBe(true);
      expect(detected.explicitPhotoRequest).toBe(true);
      expect(detected.primarySubject).toMatch(new RegExp(expected, 'i'));
    }
  });
});

describe('Deku AI — Response Header Badge, Caret, Heading Typography & Gallery UI Fixes', () => {
  it('removes "Faux 100%" and misleading percentage badges from model catalog and response header', () => {
    for (const item of MODEL_CATALOG) {
      expect(item.name).not.toMatch(/faux|%/i);
      expect(item.shortBadge).not.toMatch(/faux|%/i);
      expect(item.badge).not.toMatch(/%/);
    }

    const proBadge = resolveResponseModelBadge({
      requestedModel: 'google/manus-1.6-max',
      actualModel: 'gemini-3.1-pro-preview',
      fallbackUsed: false,
    });
    expect(proBadge.label).not.toMatch(/faux|%/i);

    const chatViewSrc = readRepoFile('src/components/agent/ChatView.tsx');
    expect(chatViewSrc).toContain('<ManusLogo showBadge={false} />');
    expect(chatViewSrc).not.toContain('Faux 100%');
  });

  it('prevents editing carets and streaming cursors in completed assistant messages while preserving pipe syntax', () => {
    const md =
      '**Jaya Bachchan** (née Bhaduri) is the wife of **Amitabh Bachchan**.\n\n### Quick Information\n\nMath notation: `|x| = x` when `x >= 0`.\n\n| Field | Value |\n| --- | --- |\n| Full Name | Jaya Bachchan |\n\n```ts\nconst ok = a || b;\n```';

    const html = renderToStaticMarkup(
      React.createElement(MarkdownRenderer, {
        content: md,
        animateTypewriter: false,
        isStreaming: false,
      })
    );

    expect(html).toContain('caret-transparent');
    expect(html).not.toContain('typewriter-cursor');
    expect(html).not.toContain('ultra-smooth-caret');
    expect(html).toContain('<table');
    expect(html).toContain('|x|');
    expect(html).toContain('a || b');
  });

  it('uses consistent sans-serif Markdown headings instead of switching to serif for Quick Information', () => {
    const css = readRepoFile('src/index.css');
    const headingBlockMatch = css.match(/\.manus-markdown h1,[\s\S]*?\.manus-markdown p\s*\{/);
    expect(headingBlockMatch).not.toBeNull();
    const headingCss = headingBlockMatch![0];

    expect(headingCss).toContain('font-sans');
    expect(headingCss).toContain('font-semibold');
    expect(headingCss).not.toContain('font-serif');
    expect(css).toContain('caret-color: transparent');
  });

  it('renders responsive EditorialImageMosaic with lazy loading and clickable verified source links', () => {
    const html = renderToStaticMarkup(
      React.createElement(EditorialImageMosaic, {
        subjectLabel: 'Jaya Bachchan',
        isPortraitSubject: true,
        images: [
          {
            id: 'jaya-1',
            url: 'https://upload.wikimedia.org/wikipedia/commons/3/36/Jaya_Bachchan_2019.jpg',
            thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/3/36/Jaya_Bachchan_2019.jpg',
            title: 'Jaya Bachchan',
            subject: 'Jaya Bachchan',
            sourceName: 'Wikipedia',
            sourceUrl: 'https://en.wikipedia.org/wiki/Jaya_Bachchan',
            sourceVerified: true,
            width: 640,
            height: 800,
          },
          {
            id: 'jaya-2',
            url: 'https://upload.wikimedia.org/wikipedia/commons/7/7c/Jaya_Bachchan_Portrait.jpg',
            thumbnailUrl: 'https://upload.wikimedia.org/wikipedia/commons/7/7c/Jaya_Bachchan_Portrait.jpg',
            title: 'Jaya Bachchan Portrait',
            subject: 'Jaya Bachchan',
            sourceName: 'Wikimedia Commons',
            sourceUrl: 'https://commons.wikimedia.org/wiki/File:Jaya_Bachchan_Portrait.jpg',
            sourceVerified: true,
            width: 640,
            height: 800,
          },
        ],
      })
    );

    expect(html).toContain('data-testid="editorial-image-mosaic"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('href="https://en.wikipedia.org/wiki/Jaya_Bachchan"');
    expect(html).toContain('href="https://commons.wikimedia.org/wiki/File:Jaya_Bachchan_Portrait.jpg"');

    const visualsSrc = readRepoFile('src/components/agent/PremiumResponseVisuals.tsx');
    expect(visualsSrc).toContain('data-testid="editorial-visuals-empty"');
    expect(visualsSrc).toContain('data-testid="editorial-visuals-retry"');
  });
});
