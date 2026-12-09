import { describe, expect, it } from 'vitest';

import {
  assembleProjectPreviewHtml,
  buildRepairInstruction,
  buildUniversalPlan,
  classifyProjectRequest,
  inspectProjectDiagnostics,
  scanForSecrets,
  selectStack,
} from '../server/projectPlanner';

const VALID_GAME_FILES = [
  {
    path: 'index.html',
    language: 'html',
    content:
      '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0">' +
      '<link rel="stylesheet" href="styles.css"></head><body><canvas id="game"></canvas>' +
      '<script src="game.js"></script></body></html>',
  },
  {
    path: 'styles.css',
    language: 'css',
    content: 'html,body{margin:0;height:100%}canvas{width:100%;height:100%}',
  },
  {
    path: 'game.js',
    language: 'javascript',
    content:
      "const canvas = document.getElementById('game');\n" +
      'function loop() { requestAnimationFrame(loop); }\n' +
      "window.addEventListener('keydown', () => {});\n" +
      "canvas.addEventListener('pointerdown', () => {});\n" +
      'loop();',
  },
];

describe('classifyProjectRequest', () => {
  it('classifies game requests by genre keywords', () => {
    expect(classifyProjectRequest('Build a snake arcade game with score').category).toBe('game_arcade_2d');
    expect(classifyProjectRequest('Make a chess board game').category).toBe('game_board_card');
    expect(classifyProjectRequest('Create a memory puzzle game').category).toBe('game_puzzle');
    expect(classifyProjectRequest('A small 3D racing game with three.js').category).toBe('game_3d_lite');
  });

  it('classifies website and app requests', () => {
    expect(classifyProjectRequest('Build a professional e-commerce website with cart').category).toBe('ecommerce_storefront');
    expect(classifyProjectRequest('Create a SaaS web application with auth').category).toBe('saas_web_app');
    expect(classifyProjectRequest('A landing page for my product launch').category).toBe('landing_page');
    expect(classifyProjectRequest('An admin dashboard with metrics').category).toBe('admin_dashboard');
  });

  it('classifies API and utility requests', () => {
    expect(classifyProjectRequest('Build a REST API for a todo service').category).toBe('rest_api');
    expect(classifyProjectRequest('A simple unit converter utility').category).toBe('utility_tool');
  });

  it('returns unknown with zero confidence for unmatched prompts', () => {
    const result = classifyProjectRequest('xyzzy');
    expect(result.category).toBe('unknown');
    expect(result.confidence).toBe(0);
  });
});

describe('selectStack', () => {
  it('maps categories to sensible stacks', () => {
    expect(selectStack('game_arcade_2d')).toBe('html5-canvas');
    expect(selectStack('game_puzzle')).toBe('dom-puzzle');
    expect(selectStack('landing_page')).toBe('static-site');
    expect(selectStack('rest_api')).toBe('node-serverless');
    expect(selectStack('saas_web_app')).toBe('static-spa');
  });
});

describe('buildUniversalPlan', () => {
  it('produces a complete plan with all workflow phases', () => {
    const plan = buildUniversalPlan({ prompt: 'Build a puzzle game with win conditions' });
    expect(plan.stack).toBe('dom-puzzle');
    expect(plan.phases.map((p) => p.id)).toEqual([
      'understand', 'plan', 'architecture', 'create_files', 'implement',
      'install_dependencies', 'execute', 'test', 'debug', 'verify', 'prepare_deployment',
    ]);
    expect(plan.files.length).toBeGreaterThan(0);
    expect(plan.verificationCriteria.length).toBeGreaterThan(0);
    expect(plan.estimatedCost).toContain('$0');
  });

  it('honors an explicit category override', () => {
    const plan = buildUniversalPlan({ prompt: 'Build a thing', category: 'rest_api' });
    expect(plan.category).toBe('rest_api');
    expect(plan.stack).toBe('node-serverless');
    expect(plan.phases.find((p) => p.id === 'install_dependencies')?.commands).toContain('npm install');
  });

  it('derives a readable title from the prompt', () => {
    const plan = buildUniversalPlan({ prompt: 'Please build me a portfolio website for my photography' });
    expect(plan.title.toLowerCase()).toContain('portfolio');
  });
});

describe('scanForSecrets', () => {
  it('detects hardcoded credentials', () => {
    expect(scanForSecrets('const k = "AKIAIOSFODNN7EXAMPLE";')).toContain('AWS access key');
    expect(scanForSecrets('apiKey: "AIzaSyD-1234567890abcdefghij1234567890"')).toContain('Google API key');
    expect(scanForSecrets('sk-abcdefghijklmnopqrst1234')).toContain('OpenAI-style secret key');
    expect(scanForSecrets('token = "xoxb-123456-abcdef"')).toContain('Slack token');
    expect(scanForSecrets('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456')).toContain('GitHub token');
  });

  it('does not flag ordinary code', () => {
    expect(scanForSecrets(VALID_GAME_FILES[2].content)).toHaveLength(0);
    expect(scanForSecrets('const apiKey = process.env.MY_KEY;')).toHaveLength(0);
  });
});

describe('inspectProjectDiagnostics', () => {
  it('validates a well-formed game project', () => {
    const d = inspectProjectDiagnostics(VALID_GAME_FILES);
    expect(d.valid).toBe(true);
    expect(d.checks.gameLoopPresent).toBe(true);
    expect(d.checks.gameControlsPresent).toBe(true);
    expect(d.checks.responsiveViewport).toBe(true);
  });

  it('rejects missing entry files and game essentials', () => {
    const d = inspectProjectDiagnostics([{ path: 'styles.css', content: 'body{}' }]);
    expect(d.valid).toBe(false);
    expect(d.errors.join(' ')).toMatch(/index\.html/);

    const noLoop = inspectProjectDiagnostics([
      { path: 'index.html', content: '<html><head><meta name="viewport" content="x"></head><body><canvas></canvas></body></html>' },
      { path: 'game.js', content: "window.addEventListener('keydown', () => {});" },
    ]);
    expect(noLoop.valid).toBe(false);
    expect(noLoop.errors.join(' ')).toMatch(/update loop/);
  });

  it('rejects unsafe paths and oversized files', () => {
    const d = inspectProjectDiagnostics([
      { path: '../evil.js', content: 'x' },
      { path: 'index.html', content: '<html></html>' },
    ]);
    expect(d.checks.pathsSafe).toBe(false);
    expect(d.errors.join(' ')).toMatch(/absolute|project-relative|disallowed|backslashes|\.\. segments/);

    const big = inspectProjectDiagnostics([
      { path: 'index.html', content: '<html>' + 'a'.repeat(200 * 1024) + '</html>' },
    ]);
    expect(big.valid).toBe(false);
    expect(big.errors.join(' ')).toMatch(/maximum/);
  });

  it('rejects hardcoded secrets in generated files', () => {
    const d = inspectProjectDiagnostics([
      { path: 'index.html', content: '<html><head><meta name="viewport" content="x"></head><body></body></html>' },
      { path: 'app.js', content: 'const key = "AKIAIOSFODNN7EXAMPLE";' },
    ]);
    expect(d.valid).toBe(false);
    expect(d.checks.noSecrets).toBe(false);
    expect(d.errors.join(' ')).toMatch(/hardcoded/);
  });

  it('validates API projects via package.json + server entry', () => {
    const d = inspectProjectDiagnostics([
      { path: 'package.json', content: '{"name":"api","scripts":{"start":"node server.js"}}' },
      { path: 'server.js', content: "const http = require('http'); http.createServer(() => {});" },
      { path: 'routes.js', content: 'module.exports = {};' },
    ]);
    expect(d.valid).toBe(true);
    expect(d.checks.hasEntryFile).toBe(true);
  });
});

describe('assembleProjectPreviewHtml', () => {
  it('inlines local css and js into the entry html', () => {
    const html = assembleProjectPreviewHtml(VALID_GAME_FILES);
    expect(html).toContain('<style>');
    expect(html).toContain('requestAnimationFrame');
    expect(html).not.toMatch(/<link[^>]*href="styles\.css"/i);
    expect(html).not.toMatch(/<script[^>]*src="game\.js"/i);
  });

  it('leaves external references untouched and handles missing entry', () => {
    const html = assembleProjectPreviewHtml([
      { path: 'index.html', content: '<html><head><link rel="stylesheet" href="https://cdn.example/x.css"></head><body></body></html>' },
      { path: 'other.css', content: 'body{}' },
    ]);
    expect(html).toContain('https://cdn.example/x.css');

    expect(assembleProjectPreviewHtml([{ path: 'app.js', content: 'x' }])).toBe('');
  });
});

describe('buildRepairInstruction', () => {
  it('lists errors and requires a complete corrected project', () => {
    const d = inspectProjectDiagnostics([{ path: 'styles.css', content: 'body{}' }]);
    const instruction = buildRepairInstruction(d);
    expect(instruction).toContain('ERRORS:');
    expect(instruction).toMatch(/index\.html/);
    expect(instruction).toContain('strict JSON format');
  });
});
