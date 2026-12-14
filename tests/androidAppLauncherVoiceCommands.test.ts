import { describe, expect, it } from 'vitest';
import { matchVoiceCommand } from '../src/lib/voiceCommands';

describe('native Android app-launch command routing', () => {
  it.each([
    ['Open YouTube', 'YouTube'],
    ['Launch Instagram', 'Instagram'],
    ['open WhatsApp', 'WhatsApp'],
    ['Open Chrome', 'Chrome'],
    ['Open Spotify', 'Spotify'],
    ['ओपन YouTube', 'YouTube'],
    ['YouTube खोलो', 'YouTube'],
  ])('routes "%s" to the native app launcher', (transcript, appName) => {
    const command = matchVoiceCommand(transcript);
    expect(command?.action).toBe('open_app');
    expect(command?.parameters?.appName).toBe(appName);
  });

  it('routes device Settings to Android and keeps workspace settings internal', () => {
    expect(matchVoiceCommand('Open Settings')?.action).toBe('open_app');
    expect(matchVoiceCommand('Open workspace settings')?.action).toBe('workspace_navigate');
  });

  it('does not turn a URL into an Android app lookup', () => {
    expect(matchVoiceCommand('open example.com')?.action).toBe('open_url');
  });
});
