/**
 * Permissions & Background Behavior Manager for Deku AI
 * Handles browser permissions (Microphone, Camera, Geolocation, Notifications),
 * background task execution, and system-level alerts.
 */

export type PermissionType =
  | 'microphone'
  | 'camera'
  | 'geolocation'
  | 'notifications'
  | 'clipboard'
  | 'persistentStorage'
  | 'screenShare';

export type PermissionState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export interface PermissionsStatus {
  microphone: PermissionState;
  camera: PermissionState;
  geolocation: PermissionState;
  notifications: PermissionState;
  clipboard: PermissionState;
  persistentStorage: PermissionState;
  screenShare: PermissionState;
}

export interface DekuPermissionDefinition {
  id: PermissionType;
  label: string;
  description: string;
  grantedDescription: string;
  deniedDescription: string;
  includeInBulkAllow: boolean;
}

export interface RequestAllPermissionsResult {
  granted: PermissionType[];
  denied: PermissionType[];
  unsupported: PermissionType[];
  status: PermissionsStatus;
}

export const DEKU_PERMISSION_CATALOG: readonly DekuPermissionDefinition[] = [
  {
    id: 'microphone',
    label: 'Microphone Permission',
    description: 'Request microphone access to dictate prompts and talk with AI.',
    grantedDescription: 'Microphone is active and ready for voice input & live calls.',
    deniedDescription: 'Microphone access is blocked in your browser. Unblock in site settings.',
    includeInBulkAllow: true,
  },
  {
    id: 'camera',
    label: 'Camera Permission',
    description: 'Request camera access to capture photos and analyze documents with AI.',
    grantedDescription: 'Camera is active and ready for visual attachments & photo captures.',
    deniedDescription: 'Camera access is blocked in your browser. Unblock in site settings.',
    includeInBulkAllow: true,
  },
  {
    id: 'geolocation',
    label: 'Location (Geolocation)',
    description: 'Allow location access for local weather, maps, and regionally relevant answers.',
    grantedDescription: 'Location access is active for real-time local context.',
    deniedDescription: 'Location access is blocked in your browser site settings.',
    includeInBulkAllow: true,
  },
  {
    id: 'notifications',
    label: 'Desktop Notifications',
    description: 'Allow alerts when long-running research or agent tasks finish in the background.',
    grantedDescription: 'Desktop notifications are enabled for completed Deku tasks.',
    deniedDescription: 'Notifications are blocked in your browser site settings.',
    includeInBulkAllow: true,
  },
  {
    id: 'clipboard',
    label: 'Clipboard Access',
    description: 'Allow one-click copying and pasting of prompts, code snippets, and UI components.',
    grantedDescription: 'Clipboard read and write access is ready for Deku workflows.',
    deniedDescription: 'Clipboard access is blocked in your browser site settings.',
    includeInBulkAllow: true,
  },
  {
    id: 'persistentStorage',
    label: 'Persistent Local Storage',
    description: 'Protect saved chats, settings, favorites, and offline caches from browser eviction.',
    grantedDescription: 'Persistent storage is active for your Deku workspace data.',
    deniedDescription: 'Browser declined persistent storage; standard local storage remains active.',
    includeInBulkAllow: true,
  },
  {
    id: 'screenShare',
    label: 'Screen Share',
    description: 'Share your screen or window during live visual troubleshooting sessions.',
    grantedDescription: 'Screen sharing is available on demand when you start a share session.',
    deniedDescription: 'Screen sharing was cancelled or blocked by your browser.',
    includeInBulkAllow: false,
  },
] as const;

function normalizeNotificationPermission(permission: string): PermissionState {
  if (permission === 'granted') return 'granted';
  if (permission === 'denied') return 'denied';
  return 'prompt';
}

/**
 * Query current permission status across supported browser APIs
 */
export async function checkMicrophonePermissionState(): Promise<PermissionState> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'unsupported';
  if (!window.isSecureContext) return 'denied';

  if (navigator.permissions && navigator.permissions.query) {
    try {
      const mic = await navigator.permissions.query({ name: 'microphone' as any });
      return mic.state as PermissionState;
    } catch {}
  }

  // Fallback: check device labels via enumerateDevices
  if (navigator.mediaDevices?.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const hasGrantedAudio = devices.some(d => d.kind === 'audioinput' && d.label !== '');
      if (hasGrantedAudio) return 'granted';
    } catch {}
  }

  return 'prompt';
}

/**
 * Query current permission status across supported browser APIs
 */
export async function getPermissionsStatus(): Promise<PermissionsStatus> {
  const result: PermissionsStatus = {
    microphone: 'prompt',
    camera: 'prompt',
    geolocation: 'prompt',
    notifications: 'prompt',
    clipboard: 'prompt',
    persistentStorage: 'prompt',
    screenShare: 'prompt',
  };

  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      microphone: 'unsupported',
      camera: 'unsupported',
      geolocation: 'unsupported',
      notifications: 'unsupported',
      clipboard: 'unsupported',
      persistentStorage: 'unsupported',
      screenShare: 'unsupported',
    };
  }

  // 1. Notifications
  if ('Notification' in window) {
    result.notifications = normalizeNotificationPermission(Notification.permission);
  } else {
    result.notifications = 'unsupported';
  }

  // 2. Geolocation support check
  if (!navigator.geolocation) {
    result.geolocation = 'unsupported';
  }

  // 3. Query navigator.permissions if available
  if (navigator.permissions && navigator.permissions.query) {
    try {
      const geo = await navigator.permissions.query({ name: 'geolocation' as any });
      result.geolocation = geo.state as PermissionState;
    } catch {}

    try {
      const mic = await navigator.permissions.query({ name: 'microphone' as any });
      result.microphone = mic.state as PermissionState;
    } catch {}

    try {
      const cam = await navigator.permissions.query({ name: 'camera' as any });
      result.camera = cam.state as PermissionState;
    } catch {}

    try {
      const clipRead = await navigator.permissions.query({ name: 'clipboard-read' as any });
      result.clipboard = clipRead.state as PermissionState;
    } catch {
      try {
        const clipWrite = await navigator.permissions.query({ name: 'clipboard-write' as any });
        result.clipboard = clipWrite.state as PermissionState;
      } catch {}
    }
  }

  // Clipboard API availability fallback
  if (!navigator.clipboard) {
    result.clipboard = 'unsupported';
  }

  // 4. Persistent Storage
  if (navigator.storage?.persisted) {
    try {
      const isPersisted = await navigator.storage.persisted();
      result.persistentStorage = isPersisted ? 'granted' : 'prompt';
    } catch {
      result.persistentStorage = 'prompt';
    }
  } else {
    result.persistentStorage = 'unsupported';
  }

  // 5. Screen Share availability (browsers always prompt per capture session)
  if (typeof navigator.mediaDevices?.getDisplayMedia === 'function') {
    result.screenShare = 'prompt';
  } else {
    result.screenShare = 'unsupported';
  }

  // 6. Fallback: Check device labels via enumerateDevices if query wasn't granted
  if (navigator.mediaDevices?.enumerateDevices) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const hasGrantedAudio = devices.some(d => d.kind === 'audioinput' && d.label !== '');
      if (hasGrantedAudio) {
        result.microphone = 'granted';
      }
      const hasGrantedVideo = devices.some(d => d.kind === 'videoinput' && d.label !== '');
      if (hasGrantedVideo) {
        result.camera = 'granted';
      }
    } catch {}
  } else if (!navigator.mediaDevices?.getUserMedia) {
    result.microphone = 'unsupported';
    result.camera = 'unsupported';
  }

  return result;
}

/**
 * Request notification permission from user
 */
export async function requestNotificationPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  try {
    const permission = await Notification.requestPermission();
    return permission === 'granted';
  } catch {
    return false;
  }
}

/**
 * Send a background notification (e.g. when research task finishes in background tab)
 */
export function sendBackgroundNotification(title: string, body: string, icon?: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;

  if (Notification.permission === 'granted') {
    try {
      const notif = new Notification(title, {
        body,
        icon: icon || '/favicon.ico',
        badge: '/favicon.ico',
      });

      notif.onclick = () => {
        window.focus();
        notif.close();
      };
      return true;
    } catch (err) {
      console.warn('[Notification Error]', err);
    }
  }
  return false;
}

/**
 * Request microphone access (prompts browser permission dialog)
 */
export async function requestMicrophonePermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  // Browsers only expose getUserMedia on secure origins (HTTPS or localhost).
  if (!window.isSecureContext) {
    console.warn('[Microphone Permission] A secure HTTPS context is required.');
    return false;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    console.warn('[Microphone Permission] getUserMedia is unavailable in this browser or embedded frame.');
    return false;
  }

  // Embedded previews can deny microphone access through Permissions Policy.
  try {
    const policy = (document as Document & {
      permissionsPolicy?: { allowsFeature: (feature: string) => boolean };
      featurePolicy?: { allowsFeature: (feature: string) => boolean };
    }).permissionsPolicy ?? (document as Document & {
      featurePolicy?: { allowsFeature: (feature: string) => boolean };
    }).featurePolicy;

    if (policy && !policy.allowsFeature('microphone')) {
      console.warn('[Microphone Permission] This embedded page is not allowed to use the microphone.');
      return false;
    }
  } catch {
    // Policy inspection is not supported by every browser; let getUserMedia decide.
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    return stream.getAudioTracks().some((track) => track.readyState === 'live');
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      console.warn('[Microphone Permission] Access was denied. Check browser site permissions and any device-level microphone privacy setting.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      console.warn('[Microphone Permission] No microphone device was found.');
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      console.warn('[Microphone Permission] The microphone is busy or unavailable to the browser.');
    } else {
      console.warn('[Microphone Permission] Could not obtain microphone access:', error);
    }
    return false;
  } finally {
    // Never leave a permission-check stream holding the microphone open.
    stream?.getTracks().forEach((track) => track.stop());
  }
}

/**
 * Request camera access (prompts browser permission dialog and returns boolean)
 */
export async function requestCameraAccess(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  if (!window.isSecureContext) {
    console.warn('[Camera Permission] A secure HTTPS context is required.');
    return false;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    console.warn('[Camera Permission] getUserMedia is unavailable in this browser or embedded frame.');
    return false;
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    return stream.getVideoTracks().some((track) => track.readyState === 'live');
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      console.warn('[Camera Permission] Access was denied. Check browser site permissions and camera settings.');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      console.warn('[Camera Permission] No camera device was found.');
    } else {
      console.warn('[Camera Permission] Could not obtain camera access:', error);
    }
    return false;
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
}

/**
 * Request camera access (prompts browser permission dialog and returns MediaStream)
 */
export async function requestCameraPermission(): Promise<MediaStream | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return null;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    return stream;
  } catch {
    return null;
  }
}

/**
 * Request geolocation (for real-time weather and localized search)
 */
export function requestGeolocation(): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      (err) => {
        console.warn('[Geolocation Error]', err.message);
        resolve(null);
      },
      { timeout: 8000 }
    );
  });
}

/**
 * Request geolocation permission and return boolean outcome
 */
export async function requestGeolocationPermission(): Promise<boolean> {
  const coords = await requestGeolocation();
  return coords !== null;
}

/**
 * Request clipboard access (read/write permissions)
 */
export async function requestClipboardPermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  if (!window.isSecureContext || !navigator.clipboard) {
    return false;
  }

  if (navigator.permissions?.query) {
    try {
      const readState = await navigator.permissions.query({ name: 'clipboard-read' as any });
      if (readState.state === 'granted') {
        return true;
      }
      if (readState.state === 'denied') {
        return false;
      }
    } catch {
      // Some browsers do not expose clipboard-read via Permissions API
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    try {
      await navigator.clipboard.readText();
      return true;
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        return false;
      }
    }
  }

  return typeof navigator.clipboard.writeText === 'function';
}

/**
 * Request persistent local storage so browser does not evict Deku workspace data
 */
export async function requestPersistentStoragePermission(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return false;
  }

  try {
    if (typeof navigator.storage.persisted === 'function') {
      const alreadyPersisted = await navigator.storage.persisted();
      if (alreadyPersisted) return true;
    }
    if (typeof navigator.storage.persist === 'function') {
      return await navigator.storage.persist();
    }
  } catch (error) {
    console.warn('[Persistent Storage Permission]', error);
  }
  return false;
}

/**
 * Request screen share access on demand and release stream immediately after check
 */
export async function requestScreenSharePermission(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  if (!window.isSecureContext || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
    return false;
  }

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    return stream.getVideoTracks().some((track) => track.readyState === 'live');
  } catch (error) {
    console.warn('[Screen Share Permission]', error);
    return false;
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
}

/**
 * Request a single Deku permission by type
 */
export async function requestPermission(type: PermissionType): Promise<boolean> {
  switch (type) {
    case 'microphone':
      return requestMicrophonePermission();
    case 'camera':
      return requestCameraAccess();
    case 'geolocation':
      return requestGeolocationPermission();
    case 'notifications':
      return requestNotificationPermission();
    case 'clipboard':
      return requestClipboardPermission();
    case 'persistentStorage':
      return requestPersistentStoragePermission();
    case 'screenShare':
      return requestScreenSharePermission();
    default:
      return false;
  }
}

/**
 * Request every Deku user permission sequentially so browser prompts do not collide.
 * By default requests all standard persistent permissions (microphone, camera,
 * geolocation, notifications, clipboard, persistentStorage). Pass includeScreenShare: true
 * to also prompt for screen sharing.
 */
export async function requestAllDekuPermissions(options?: {
  includeScreenShare?: boolean;
}): Promise<RequestAllPermissionsResult> {
  const initialStatus = await getPermissionsStatus();
  const targetPermissions = DEKU_PERMISSION_CATALOG.filter((item) =>
    options?.includeScreenShare ? true : item.includeInBulkAllow
  ).map((item) => item.id);

  const granted: PermissionType[] = [];
  const denied: PermissionType[] = [];
  const unsupported: PermissionType[] = [];

  for (const permission of targetPermissions) {
    if (initialStatus[permission] === 'unsupported') {
      unsupported.push(permission);
      continue;
    }

    if (initialStatus[permission] === 'granted') {
      granted.push(permission);
      continue;
    }

    const ok = await requestPermission(permission);
    if (ok) {
      granted.push(permission);
    } else {
      denied.push(permission);
    }
  }

  const latestStatus = await getPermissionsStatus();
  const mergedStatus: PermissionsStatus = { ...latestStatus };

  for (const permission of granted) {
    if (mergedStatus[permission] !== 'unsupported') {
      mergedStatus[permission] = 'granted';
    }
  }

  return {
    granted,
    denied,
    unsupported,
    status: mergedStatus,
  };
}

