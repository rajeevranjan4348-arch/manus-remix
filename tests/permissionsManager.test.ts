import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  DEKU_PERMISSION_CATALOG,
  getPermissionsStatus,
  requestAllDekuPermissions,
  requestPermission,
} from '../src/lib/permissionsManager';

describe('Deku Permissions Manager & Metadata', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('declares camera, microphone, and geolocation frame permissions in metadata.json without renaming app', () => {
    const metadataPath = resolve(process.cwd(), 'metadata.json');
    const metadata = JSON.parse(readFileSync(metadataPath, 'utf-8'));

    expect(metadata.name).toBe('Deku AI');
    expect(metadata.majorCapabilities).toContain('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API');
    expect(metadata.requestFramePermissions).toEqual(
      expect.arrayContaining(['camera', 'microphone', 'geolocation'])
    );
  });

  it('catalogs all 7 Deku permissions with 6 included in one-click allow-all', () => {
    const ids = DEKU_PERMISSION_CATALOG.map((item) => item.id);
    expect(ids).toEqual([
      'microphone',
      'camera',
      'geolocation',
      'notifications',
      'clipboard',
      'persistentStorage',
      'screenShare',
    ]);

    const bulkIds = DEKU_PERMISSION_CATALOG.filter((item) => item.includeInBulkAllow).map((item) => item.id);
    expect(bulkIds).toEqual([
      'microphone',
      'camera',
      'geolocation',
      'notifications',
      'clipboard',
      'persistentStorage',
    ]);
  });

  it('queries all 7 permissions accurately via getPermissionsStatus()', async () => {
    const mockNotification = {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    };
    const mockWindow = {
      isSecureContext: true,
      Notification: mockNotification,
    };
    const mockNavigator = {
      geolocation: {
        getCurrentPosition: vi.fn((success) =>
          success({ coords: { latitude: 37.77, longitude: -122.41 } })
        ),
      },
      clipboard: {
        readText: vi.fn().mockResolvedValue('copied'),
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      storage: {
        persisted: vi.fn().mockResolvedValue(true),
        persist: vi.fn().mockResolvedValue(true),
      },
      mediaDevices: {
        getUserMedia: vi.fn(),
        getDisplayMedia: vi.fn(),
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', label: 'Built-in Mic' },
          { kind: 'videoinput', label: '' },
        ]),
      },
      permissions: {
        query: vi.fn(async ({ name }: { name: string }) => {
          if (name === 'geolocation') return { state: 'granted' };
          if (name === 'camera') return { state: 'prompt' };
          if (name === 'clipboard-read') return { state: 'granted' };
          return { state: 'prompt' };
        }),
      },
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('Notification', mockNotification);
    vi.stubGlobal('navigator', mockNavigator);

    const status = await getPermissionsStatus();
    expect(status.microphone).toBe('granted');
    expect(status.camera).toBe('prompt');
    expect(status.geolocation).toBe('granted');
    expect(status.notifications).toBe('prompt');
    expect(status.clipboard).toBe('granted');
    expect(status.persistentStorage).toBe('granted');
    expect(status.screenShare).toBe('prompt');
  });

  it('grants all standard Deku permissions in one click via requestAllDekuPermissions()', async () => {
    let notifPermission = 'default';
    let isPersisted = false;
    const stopTrack = vi.fn();
    const createLiveStream = () => ({
      getAudioTracks: () => [{ readyState: 'live', stop: stopTrack }],
      getVideoTracks: () => [{ readyState: 'live', stop: stopTrack }],
      getTracks: () => [{ stop: stopTrack }],
    });

    const mockNotification = {
      get permission() {
        return notifPermission;
      },
      requestPermission: vi.fn(async () => {
        notifPermission = 'granted';
        return 'granted';
      }),
    };

    const mockWindow = {
      isSecureContext: true,
      Notification: mockNotification,
    };

    const mockNavigator = {
      geolocation: {
        getCurrentPosition: vi.fn((success) =>
          success({ coords: { latitude: 28.61, longitude: 77.2 } })
        ),
      },
      clipboard: {
        readText: vi.fn().mockResolvedValue('hello'),
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      storage: {
        persisted: vi.fn(async () => isPersisted),
        persist: vi.fn(async () => {
          isPersisted = true;
          return true;
        }),
      },
      mediaDevices: {
        getUserMedia: vi.fn(async () => createLiveStream()),
        getDisplayMedia: vi.fn(async () => createLiveStream()),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
      permissions: {
        query: vi.fn().mockResolvedValue({ state: 'prompt' }),
      },
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', {});
    vi.stubGlobal('Notification', mockNotification);
    vi.stubGlobal('navigator', mockNavigator);

    const result = await requestAllDekuPermissions();

    expect(result.granted).toEqual([
      'microphone',
      'camera',
      'geolocation',
      'notifications',
      'clipboard',
      'persistentStorage',
    ]);
    expect(result.denied).toEqual([]);
    expect(result.unsupported).toEqual([]);
    expect(result.status.microphone).toBe('granted');
    expect(result.status.camera).toBe('granted');
    expect(result.status.geolocation).toBe('granted');
    expect(result.status.notifications).toBe('granted');
    expect(result.status.clipboard).toBe('granted');
    expect(result.status.persistentStorage).toBe('granted');
    expect(stopTrack).toHaveBeenCalled();

    // Screen share works individually on demand
    const screenOk = await requestPermission('screenShare');
    expect(screenOk).toBe(true);
  });

  it('wires Allow All Permissions button and all permission controls in SettingsModal', () => {
    const modalSource = readFileSync(
      resolve(process.cwd(), 'src/components/settings/SettingsModal.tsx'),
      'utf-8'
    );

    expect(modalSource).toContain('data-testid="settings-allow-all-permissions-btn"');
    expect(modalSource).toContain('requestAllDekuPermissions');
    expect(modalSource).toContain('requestGeolocationPermission');
    expect(modalSource).toContain('requestNotificationPermission');
    expect(modalSource).toContain('requestClipboardPermission');
    expect(modalSource).toContain('requestPersistentStoragePermission');
    expect(modalSource).toContain('requestScreenSharePermission');
  });
});
