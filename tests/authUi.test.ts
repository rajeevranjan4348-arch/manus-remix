import { describe, expect, it, vi } from 'vitest';
import {
  authErrorMessage,
  createAuthSubmitGuard,
  getAuthSubmitButtonState,
  validateEmailAddress,
  validateNewPassword,
  type PendingAuthAction,
} from '../src/lib/authUi';

describe('authentication input validation', () => {
  it('rejects missing, malformed, and overlong email addresses', () => {
    expect(validateEmailAddress('  ')).toContain('Enter your email');
    expect(validateEmailAddress('not-an-email')).toContain('valid email');
    expect(validateEmailAddress(`${'a'.repeat(250)}@b.com`)).toContain('valid email');
  });

  it('accepts valid email addresses after trimming surrounding whitespace', () => {
    expect(validateEmailAddress('  person@example.com  ')).toBeNull();
  });

  it('requires a password length from 8 through 128 characters', () => {
    expect(validateNewPassword('short')).toContain('8 characters');
    expect(validateNewPassword('12345678')).toBeNull();
    expect(validateNewPassword('x'.repeat(129))).toContain('128 characters');
  });
});

describe('authentication error messaging', () => {
  it('uses a generic credential error rather than revealing account existence', () => {
    const unknown = authErrorMessage({ code: 'auth/user-not-found' }, 'sign-in');
    const wrongPassword = authErrorMessage({ code: 'auth/wrong-password' }, 'sign-in');
    expect(unknown).toBe(wrongPassword);
    expect(unknown).not.toContain('not found');
  });

  it('explains admin configuration failures without exposing raw provider details', () => {
    expect(authErrorMessage({ code: 'auth/unauthorized-domain', message: 'private error payload' }, 'google'))
      .toContain('not authorized');
    expect(authErrorMessage({ code: 'auth/unauthorized-domain', message: 'private error payload' }, 'google'))
      .not.toContain('private error payload');
  });

  it('treats a cancelled Google flow as recoverable', () => {
    expect(authErrorMessage({ code: 'auth/popup-closed-by-user' }, 'google')).toContain('cancelled');
  });
});

describe('authentication submit loading state & duplicate-submission guard', () => {
  it('activates loading and disables auth buttons while an authentication request is pending', () => {
    expect(getAuthSubmitButtonState(null, 'google', 'Sign in with Google')).toEqual({
      isLoading: false,
      disabled: false,
      label: 'Sign in with Google',
    });

    expect(getAuthSubmitButtonState('google', 'google', 'Sign in with Google')).toEqual({
      isLoading: true,
      disabled: true,
      label: 'Signing in...',
    });

    // Competing auth buttons are also disabled while any auth request is in flight
    expect(getAuthSubmitButtonState('google', 'guest', 'Guest Login')).toEqual({
      isLoading: false,
      disabled: true,
      label: 'Guest Login',
    });
  });

  it('prevents duplicate concurrent auth submissions and resets cleanly on completion or error', async () => {
    const transitions: PendingAuthAction[] = [];
    const guard = createAuthSubmitGuard((action) => transitions.push(action));

    let resolveFirst!: (val: string) => void;
    const firstTask = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const duplicateTask = vi.fn(async () => 'duplicate');

    const firstPromise = guard.run('google', firstTask);
    expect(guard.isSubmitting()).toBe(true);
    expect(guard.getPendingAction()).toBe('google');

    const duplicateResult = await guard.run('google', duplicateTask);
    expect(duplicateResult).toEqual({ executed: false });
    expect(duplicateTask).not.toHaveBeenCalled();

    const competingResult = await guard.run('guest', duplicateTask);
    expect(competingResult).toEqual({ executed: false });
    expect(duplicateTask).not.toHaveBeenCalled();

    resolveFirst('ok');
    const firstResult = await firstPromise;
    expect(firstResult).toEqual({ executed: true, value: 'ok' });
    expect(guard.isSubmitting()).toBe(false);
    expect(guard.getPendingAction()).toBeNull();
    expect(transitions).toEqual(['google', null]);

    await expect(
      guard.run('sign-in', async () => {
        throw new Error('network failed');
      }),
    ).rejects.toThrow('network failed');
    expect(guard.isSubmitting()).toBe(false);
    expect(guard.getPendingAction()).toBeNull();
    expect(transitions).toEqual(['google', null, 'sign-in', null]);
  });
});
