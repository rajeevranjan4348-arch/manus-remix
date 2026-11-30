import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildPremiumResponseSystemInstruction,
  detectPromptLanguageMode,
  detectResponseComplexity,
  detectResponseDomain,
} from '../server/premiumResponseSystem';
import {
  isDiagramCodeLanguage,
  isSafeEditorialImageUrl,
  parseStatusBadgesFromLine,
} from '../src/components/agent/PremiumResponseVisuals';

describe('Premium AI Response Experience', () => {
  describe('1. Dynamic Domain Classification', () => {
    it('classifies anime & entertainment prompts accurately', () => {
      expect(detectResponseDomain('Solo leveling upcoming movie release date')).toBe('anime_entertainment');
      expect(detectResponseDomain('Tell me about One Piece anime season 2 cast')).toBe('anime_entertainment');
    });

    it('classifies technology & product prompts accurately', () => {
      expect(detectResponseDomain('iPhone 17 Pro vs Samsung Galaxy S26 specs comparison')).toBe('technology');
      expect(detectResponseDomain('NVIDIA RTX 5090 benchmark and specifications')).toBe('technology');
    });

    it('classifies programming & development prompts accurately', () => {
      expect(detectResponseDomain('Debug this TypeScript React hook causing an infinite loop')).toBe('programming');
      expect(detectResponseDomain('Design a Netlify Function API architecture diagram')).toBe('programming');
    });

    it('classifies news & research prompts accurately', () => {
      expect(detectResponseDomain('Latest news about global inflation report and market analysis')).toBe('news_research');
    });

    it('classifies education prompts accurately', () => {
      expect(detectResponseDomain('Explain Newtons law of motion step by step with formula')).toBe('education');
      expect(detectResponseDomain('Solve this quadratic equation for JEE exam prep')).toBe('education');
    });

    it('falls back to general for everyday questions', () => {
      expect(detectResponseDomain('What are good morning habits?')).toBe('general');
    });
  });

  describe('2. Intelligent Response Length & Complexity', () => {
    it('scales length cleanly across simple, normal, complex, and technical queries', () => {
      expect(detectResponseComplexity('hello')).toBe('simple');
      expect(detectResponseComplexity('what is 12 * 14?')).toBe('simple');
      expect(detectResponseComplexity('Solo leveling upcoming movie')).toBe('normal');
      expect(detectResponseComplexity('Compare solar energy vs nuclear power in detail with a comprehensive breakdown')).toBe('complex');
      expect(detectResponseComplexity('Fix TypeScript compiler error in my API route')).toBe('technical');
    });
  });

  describe('3. Language Detection & English Grammar + Hindi Policy', () => {
    it('enables concise Grammar & Hindi note for natural English prompts', () => {
      expect(detectPromptLanguageMode('Solo leveling upcoming movie when release')).toEqual({
        isEnglish: true,
        shouldIncludeGrammarAndHindi: true,
      });
    });

    it('skips Grammar & Hindi note for bare greetings, Devanagari Hindi, Hinglish, and model identity probes', () => {
      expect(detectPromptLanguageMode('hi').shouldIncludeGrammarAndHindi).toBe(false);
      expect(detectPromptLanguageMode('सोलो लेवलिंग की नई फिल्म कब आएगी?').shouldIncludeGrammarAndHindi).toBe(false);
      expect(detectPromptLanguageMode('bhai mujhe batao yeh kaise karna hai').shouldIncludeGrammarAndHindi).toBe(false);
      expect(detectPromptLanguageMode('Which model are you?').shouldIncludeGrammarAndHindi).toBe(false);
    });
  });

  describe('4. System Instruction Builder', () => {
    it('injects all 5 visual status badges, domain layout, accuracy rules, and Grammar & Hindi directive for English anime queries', () => {
      const instruction = buildPremiumResponseSystemInstruction({
        userPrompt: 'Solo leveling upcoming movie update',
        mode: 'chat',
        hasLiveResearch: true,
        temporalDate: 'November 29, 2026',
      });

      expect(instruction).toContain('[PREMIUM AI RESPONSE EXPERIENCE');
      expect(instruction).toContain('[ACTIVE DOMAIN LAYOUT: ANIME / ENTERTAINMENT]');
      expect(instruction).toContain('🟢 CONFIRMED');
      expect(instruction).toContain('🟡 UNCONFIRMED');
      expect(instruction).toContain('🔵 LATEST');
      expect(instruction).toContain('🔴 IMPORTANT');
      expect(instruction).toContain('⚪ UNKNOWN');
      expect(instruction).toContain('Grammar & Hindi:');
      expect(instruction).toContain('November 29, 2026');
      expect(instruction).toContain('Never invent, guess, or fabricate image URLs');
      expect(instruction).toContain('Never prepend unsolicited greetings or AI self-introductions');
    });

    it('keeps simple prompts concise and omits Grammar & Hindi on greetings', () => {
      const instruction = buildPremiumResponseSystemInstruction({
        userPrompt: 'Hello',
        mode: 'chat',
      });

      expect(instruction).toContain('[RESPONSE LENGTH: SIMPLE / SHORT]');
      expect(instruction).not.toContain('Grammar & Hindi:');
    });
  });

  describe('5. Visual Response Helpers & Safety', () => {
    it('parses dedicated visual status badge lines into structured monochrome pill badges', () => {
      const badges = parseStatusBadgesFromLine('🟢 CONFIRMED · 🔵 LATEST');
      expect(badges).toEqual([
        { variant: 'confirmed', emoji: '🟢', label: 'CONFIRMED' },
        { variant: 'latest', emoji: '🔵', label: 'LATEST' },
      ]);

      const customBadges = parseStatusBadgesFromLine('🟢 Officially announced | 🔵 In production');
      expect(customBadges).toEqual([
        { variant: 'confirmed', emoji: '🟢', label: 'Officially announced' },
        { variant: 'latest', emoji: '🔵', label: 'In production' },
      ]);
    });

    it('does not swallow regular prose sentences containing status emojis', () => {
      expect(
        parseStatusBadgesFromLine('🟢 Confirmed that the studio has announced a full theatrical run in Japan next year.')
      ).toBeNull();
      expect(parseStatusBadgesFromLine('Plain regular paragraph text')).toBeNull();
    });

    it('validates safe editorial image URLs and rejects unsafe schemes', () => {
      expect(isSafeEditorialImageUrl('https://upload.wikimedia.org/wikipedia/commons/example.jpg')).toBe(true);
      expect(isSafeEditorialImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
      expect(isSafeEditorialImageUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeEditorialImageUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    });

    it('identifies technical diagram code fence languages', () => {
      expect(isDiagramCodeLanguage('mermaid')).toBe(true);
      expect(isDiagramCodeLanguage('architecture')).toBe(true);
      expect(isDiagramCodeLanguage('diagram')).toBe(true);
      expect(isDiagramCodeLanguage('ascii')).toBe(true);
      expect(isDiagramCodeLanguage('typescript')).toBe(false);
    });
  });

  describe('6. End-to-End Wiring (Vite Dev, Netlify Production, Frontend Renderer)', () => {
    it('wires buildPremiumResponseSystemInstruction into both server/geminiService.ts and netlify/functions/agent.ts', () => {
      const geminiService = readFileSync(resolve(__dirname, '../server/geminiService.ts'), 'utf-8');
      const netlifyAgent = readFileSync(resolve(__dirname, '../netlify/functions/agent.ts'), 'utf-8');

      expect(geminiService).toContain("from './premiumResponseSystem'");
      expect(geminiService).toContain('buildPremiumResponseSystemInstruction');
      expect(netlifyAgent).toContain("from '../../server/premiumResponseSystem'");
      expect(netlifyAgent).toContain('buildPremiumResponseSystemInstruction');
    });

    it('wires StatusBadgeRow, EditorialImageMosaic, TechnicalDiagramBlock, and AssistantEditorialVisuals into the frontend', () => {
      const markdownRenderer = readFileSync(
        resolve(__dirname, '../src/components/agent/MarkdownRenderer.tsx'),
        'utf-8'
      );
      const chatView = readFileSync(
        resolve(__dirname, '../src/components/agent/ChatView.tsx'),
        'utf-8'
      );

      expect(markdownRenderer).toContain('StatusBadgeRow');
      expect(markdownRenderer).toContain('EditorialImageMosaic');
      expect(markdownRenderer).toContain('TechnicalDiagramBlock');
      expect(markdownRenderer).toContain('MarkdownBlockquote');
      expect(markdownRenderer).toContain('MarkdownLink');
      expect(chatView).toContain('AssistantEditorialVisuals');
    });
  });
});
