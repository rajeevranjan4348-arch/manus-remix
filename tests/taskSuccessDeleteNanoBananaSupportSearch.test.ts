import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TaskSuccessCheckmark } from '../src/components/agent/TaskSuccessCheckmark';
import { ConfirmDeleteModal } from '../src/components/ui/ConfirmDeleteModal';
import {
  detectImageGenerationIntent,
  getImageGenerationBackendStatus,
  selectImageGenerationModels,
} from '../server/imageGenerationService';
import {
  buildSupportConversationMemoryBlock,
  extractSupportWorkflowState,
} from '../server/supportChatbotService';
import { routeQueryIntent } from '../server/rtie/intelligenceRouter';

const root = (...parts: string[]) => resolve(__dirname, '..', ...parts);

describe('Task Success Animation, Delete Confirmation Modals, Nano Banana 3, Context-Aware Support & Live Google Search', () => {
  describe('1. Task Completion Spring & Checkmark Animation', () => {
    it('renders TaskSuccessCheckmark with spring animation classes, SVG checkmark path, and optional label', () => {
      const html = renderToStaticMarkup(
        React.createElement(TaskSuccessCheckmark, {
          size: 'sm',
          label: 'Task completed',
          testId: 'test-task-checkmark',
        })
      );
      expect(html).toContain('data-testid="test-task-checkmark"');
      expect(html).toContain('manus-task-success-spring');
      expect(html).toContain('manus-task-success-ring');
      expect(html).toContain('manus-task-success-check');
      expect(html).toContain('manus-task-success-label');
      expect(html).toContain('Task completed');
    });

    it('defines smooth spring keyframes with reduced-motion safeguards and keeps step/progress checkmarks (no task-completed widget)', () => {
      const motionCss = readFileSync(root('src/manus-motion.css'), 'utf-8');
      expect(motionCss).toContain('@keyframes manus-task-success-spring');
      expect(motionCss).toContain('@keyframes manus-task-success-check-draw');
      expect(motionCss).toContain('@keyframes manus-task-success-ring');

      const progressBarSrc = readFileSync(root('src/components/agent/TaskReasoningProgressBar.tsx'), 'utf-8');
      const timelineSrc = readFileSync(root('src/components/agent/Timeline.tsx'), 'utf-8');
      const chatViewSrc = readFileSync(root('src/components/agent/ChatView.tsx'), 'utf-8');

      expect(progressBarSrc).toContain('TaskSuccessCheckmark');
      expect(timelineSrc).toContain('TaskSuccessCheckmark');
      // Step-level completion indicators remain in chat; the "Task completed" celebration widget must not.
      expect(chatViewSrc).toContain('TaskSuccessCheckmark');
      expect(chatViewSrc).not.toContain('task-completion-celebration');
      expect(chatViewSrc).not.toContain('showTaskSuccessBadge');
      expect(chatViewSrc).not.toContain('Task completed');
    });
  });

  describe('2. Modal Confirmation Dialog Before Deleting Any Item', () => {
    it('renders ConfirmDeleteModal with accessible alertdialog semantics when open and nothing when closed', () => {
      const closedHtml = renderToStaticMarkup(
        React.createElement(ConfirmDeleteModal, {
          isOpen: false,
          title: 'Delete Item?',
          description: 'This cannot be undone.',
          onConfirm: () => {},
          onCancel: () => {},
        })
      );
      expect(closedHtml).toBe('');

      const openHtml = renderToStaticMarkup(
        React.createElement(ConfirmDeleteModal, {
          isOpen: true,
          title: 'Delete Generated Image?',
          itemName: 'Cyberpunk skyline at dusk',
          confirmLabel: 'Delete image',
          onConfirm: () => {},
          onCancel: () => {},
          testId: 'sample-delete-modal',
        })
      );
      expect(openHtml).toContain('role="alertdialog"');
      expect(openHtml).toContain('aria-modal="true"');
      expect(openHtml).toContain('Delete Generated Image?');
      expect(openHtml).toContain('Cyberpunk skyline at dusk');
      expect(openHtml).toContain('Cancel');
      expect(openHtml).toContain('Delete image');
    });

    it('wires ConfirmDeleteModal into all workspace delete flows', () => {
      const protectedFiles = [
        'src/components/image-studio/ImageStudioPage.tsx',
        'src/components/images/ImageCreationStudio.tsx',
        'src/components/agent/TaskNotesPanel.tsx',
        'src/components/settings/PersonalizationMemoriesSection.tsx',
        'src/components/connectors/ConnectorConfigModal.tsx',
      ];
      for (const relPath of protectedFiles) {
        const src = readFileSync(root(relPath), 'utf-8');
        expect(src, `${relPath} must import and render ConfirmDeleteModal`).toContain('ConfirmDeleteModal');
      }
    });
  });

  describe('3. Nano Banana 3 Image Creation & Editing', () => {
    it('exposes gemini-nano-banana-3 and routes high-quality, transparent, extended ratio, and grounded image requests to it', () => {
      const status = getImageGenerationBackendStatus();
      expect(status.models).toContain('gemini-nano-banana-3');
      expect(status.models).not.toContain('gemini-nano-banana-2.1');

      expect(selectImageGenerationModels({ highQuality: true })[0]).toBe('gemini-nano-banana-3');
      expect(selectImageGenerationModels({ imageSize: '4K' })[0]).toBe('gemini-nano-banana-3');
      expect(selectImageGenerationModels({ aspectRatio: '4:1' })[0]).toBe('gemini-nano-banana-3');
      expect(selectImageGenerationModels({ aspectRatio: '1:8' })[0]).toBe('gemini-nano-banana-3');
      expect(selectImageGenerationModels({ useGoogleSearch: true })[0]).toBe('gemini-nano-banana-3');
      expect(selectImageGenerationModels({ useImageSearch: true })[0]).toBe('gemini-nano-banana-3');
      // Legacy alias upgrades seamlessly
      expect(selectImageGenerationModels({ requestedModel: 'gemini-nano-banana-2.1' })[0]).toBe('gemini-nano-banana-3');

      const transparentIntent = detectImageGenerationIntent(
        'Generate a transparent PNG cutout icon of a crystal compass'
      );
      expect(transparentIntent.isImageRequest).toBe(true);
      expect(transparentIntent.highQuality).toBe(true);
    });

    it('skips interim thought parts and configures webSearch/imageSearch tools for Nano Banana 3', () => {
      const imgSvcSrc = readFileSync(root('server/imageGenerationService.ts'), 'utf-8');
      expect(imgSvcSrc).toContain('gemini-nano-banana-3');
      expect(imgSvcSrc).toContain('searchTypes');
      expect(imgSvcSrc).toContain('imageSearch');
      expect(imgSvcSrc).toContain('.thought');
    });
  });

  describe('4. Context-Aware Support Chatbot (Multi-Step Bookings & Troubleshooting)', () => {
    it('remembers booking details across multiple user turns without losing prior context', () => {
      const turns = [
        { role: 'user', content: 'I want to book a dinner table for 4 people in Tokyo.' },
        { role: 'assistant', content: 'Sure! What date and time would you prefer?' },
        { role: 'user', content: 'Tomorrow at 7:30 PM under the name Kenji Sato, email kenji@example.com.' },
      ];
      const state = extractSupportWorkflowState(turns);
      expect(state.workflow).toBe('booking');
      expect(state.turnCount).toBe(2);
      expect(state.bookingSlots.partySize).toBe('4');
      expect(state.bookingSlots.location).toBe('Tokyo');
      expect(state.bookingSlots.date?.toLowerCase()).toBe('tomorrow');
      expect(state.bookingSlots.time).toBe('7:30 PM');
      expect(state.bookingSlots.customerName).toBe('Kenji Sato');
      expect(state.bookingSlots.contact).toBe('kenji@example.com');
      expect(state.bookingSlots.status).toBe('ready_to_confirm');

      const memoryBlock = buildSupportConversationMemoryBlock(turns);
      expect(memoryBlock).toContain('[CONTEXT-AWARE SUPPORT AGENT MEMORY]');
      expect(memoryBlock).toContain('Multi-step Booking Assistant');
      expect(memoryBlock).toContain('Kenji Sato');
      expect(memoryBlock).toContain('7:30 PM');
    });

    it('remembers troubleshooting device, error code, and already-tried steps across turns', () => {
      const turns = [
        { role: 'user', content: 'My MacBook Wi-Fi is not working and shows error code ERR_NET_502.' },
        { role: 'assistant', content: 'Have you tried restarting your router?' },
        { role: 'user', content: 'Yes, I already tried restarting the router and cleared cache.' },
      ];
      const state = extractSupportWorkflowState(turns);
      expect(state.workflow).toBe('troubleshooting');
      expect(state.troubleshootingSlots.productOrDevice?.toLowerCase()).toBe('macbook');
      expect(state.troubleshootingSlots.errorCode).toBe('ERR_NET_502');
      expect(state.troubleshootingSlots.stepsTried.length).toBeGreaterThan(0);
      expect(state.troubleshootingSlots.status).toBe('guiding');

      const memoryBlock = buildSupportConversationMemoryBlock(turns);
      expect(memoryBlock).toContain('Multi-step Troubleshooting Support');
      expect(memoryBlock).toContain('ERR_NET_502');
    });

    it('wires /api/support-chat in Netlify redirects, Netlify function, Vite middleware, and main Gemini prompt', () => {
      const netlifyToml = readFileSync(root('netlify.toml'), 'utf-8');
      const viteConfig = readFileSync(root('vite.config.ts'), 'utf-8');
      const geminiSvc = readFileSync(root('server/geminiService.ts'), 'utf-8');
      const supportFn = readFileSync(root('netlify/functions/support-chat.ts'), 'utf-8');

      expect(netlifyToml).toContain('/api/support-chat');
      expect(viteConfig).toContain('/api/support-chat');
      expect(geminiSvc).toContain('buildSupportConversationMemoryBlock');
      expect(supportFn).toContain('sendSupportChatMessage');
    });
  });

  describe('5. Real-Time Google Search, Current Events, Recent News & Fact-Checking', () => {
    it('routes current events, recent news, and fact-check queries to live Google Search research', () => {
      const currentEvents = routeQueryIntent('What are the major current events in space exploration this week?');
      expect(currentEvents.requiresLiveResearch).toBe(true);

      const recentNews = routeQueryIntent('Summarize recent news about AI chip exports today.');
      expect(recentNews.requiresLiveResearch).toBe(true);

      const factCheck = routeQueryIntent('Fact-check: is it true that NASA launched Artemis II this month?');
      expect(factCheck.requiresLiveResearch).toBe(true);
    });

    it('uses gemini-4-hydrogen with googleSearch grounding in both Netlify web-search and Vite dev parity', () => {
      const netlifyWebSearch = readFileSync(root('netlify/functions/web-search.ts'), 'utf-8');
      const viteConfig = readFileSync(root('vite.config.ts'), 'utf-8');
      const geminiSvc = readFileSync(root('server/geminiService.ts'), 'utf-8');

      expect(netlifyWebSearch).toContain("model: 'gemini-4-hydrogen'");
      expect(netlifyWebSearch).toContain('googleSearch: {}');
      expect(netlifyWebSearch).toContain('groundedSummary');
      expect(netlifyWebSearch).toContain('webSearchQueries');

      expect(viteConfig).toContain("model: 'gemini-4-hydrogen'");
      expect(viteConfig).toContain('groundedSummary');
      expect(geminiSvc).toContain('FACT-CHECKING');
    });
  });
});
