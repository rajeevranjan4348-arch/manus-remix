import { beforeEach, describe, expect, it } from 'vitest';
import workProjects from '../netlify/functions/work-projects';
import { issueGuestSessionToken } from '../server/guestSessionAuth';
import { resetDevelopmentRateLimitsForTests } from '../server/distributedRateLimiter';

function request(path: string, options: { method?: string; body?: string; token?: string; contentType?: string } = {}) {
  return new Request(`https://app.test/api/work${path}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': options.contentType || 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
  });
}

describe('Work Mode project API (Netlify Function)', () => {
  beforeEach(() => {
    resetDevelopmentRateLimitsForTests();
    delete process.env.E2B_API_KEY;
    delete process.env.NETLIFY_AUTH_TOKEN;
  });

  it('rejects unauthenticated requests', async () => {
    const response = await workProjects(request('/capabilities'));
    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe('UNAUTHENTICATED');
  });

  it('reports capabilities without leaking secret values', async () => {
    const session = issueGuestSessionToken();
    process.env.E2B_API_KEY = 'e2b_live_secret_for_test';
    const response = await workProjects(request('/capabilities', { token: session.token }));
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.ok).toBe(true);
    expect(payload.capabilities.sandbox.provider).toBe('e2b');
    const text = JSON.stringify(payload);
    expect(text).not.toContain('e2b_live_secret_for_test');
  });

  it('plans a game request through the real planner', async () => {
    const session = issueGuestSessionToken();
    const response = await workProjects(
      request('/plan', {
        method: 'POST',
        token: session.token,
        body: JSON.stringify({ prompt: 'Make a small 2D snake game with touch controls' }),
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.plan.kind).toBe('game-2d');
    expect(payload.brief).toContain('GAME REQUIREMENTS');
    expect(payload.brief).toContain('touch controls');
  });

  it('rejects malformed JSON and missing prompts', async () => {
    const session = issueGuestSessionToken();
    const malformed = await workProjects(
      request('/plan', { method: 'POST', token: session.token, body: '{not-json' }),
    );
    expect(malformed.status).toBe(400);

    const missing = await workProjects(
      request('/plan', { method: 'POST', token: session.token, body: '{}' }),
    );
    expect(missing.status).toBe(400);
  });

  it('returns deployment preparation but never claims a deployment', async () => {
    const session = issueGuestSessionToken();
    const response = await workProjects(
      request('/deployment/prepare', {
        method: 'POST',
        token: session.token,
        body: JSON.stringify({ prompt: 'Build a Next.js dashboard', targets: ['netlify'] }),
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.preparation.provisioned).toBe(false);
    expect(payload.preparation.files.length).toBeGreaterThan(0);
    expect(payload.preparation.blockers.join(' ')).toMatch(/NETLIFY_AUTH_TOKEN/);
  });

  it('returns a cloud plan that requires confirmation and creates nothing', async () => {
    const session = issueGuestSessionToken();
    const response = await workProjects(
      request('/cloud/plan', {
        method: 'POST',
        token: session.token,
        body: JSON.stringify({ prompt: 'Create an AWS S3 app', confirmed: false }),
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.cloudPlan.provisioned).toBe(false);
    expect(payload.cloudPlan.requiresConfirmation).toBe(true);
    expect(payload.cloudPlan.blockers.join(' ')).toMatch(/Explicit user confirmation|AWS credentials/);
  });

  it('analyzes real build output without claiming a fix', async () => {
    const session = issueGuestSessionToken();
    const response = await workProjects(
      request('/debug/analyze', {
        method: 'POST',
        token: session.token,
        body: JSON.stringify({ log: "Cannot find module 'zod'" }),
      }),
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.analysis.code).toBe('MISSING_DEPENDENCY');
    expect(payload.analysis.fixed).toBe(false);
  });
});
