import type { StudioAspectRatio } from './imageStudioCatalog';

export interface StudioReferenceImage {
  id: string;
  name: string;
  mimeType: string;
  /** Raw base64 data (without data: prefix) for backend API */
  data: string;
  /** Preview data URL for instant thumbnail rendering */
  previewUrl: string;
  sizeLabel: string;
}

export interface StudioGeneratedImage {
  id: string;
  ownerId: string;
  prompt: string;
  displayPrompt: string;
  templateId?: string;
  templateTitle?: string;
  aspectRatio: StudioAspectRatio;
  imageSize?: '1K' | '2K' | '4K';
  model: string;
  provider: string;
  mimeType: string;
  imageDataUrl: string;
  caption?: string;
  isEdited: boolean;
  referenceCount: number;
  createdAt: string;
}

export const STUDIO_IMAGES_UPDATED_EVENT = 'deku_image_studio_updated';

const IDB_NAME = 'deku_image_studio_db';
const IDB_VERSION = 1;
const STORE_NAME = 'creations';
const FALLBACK_STORAGE_PREFIX = 'deku_image_studio_creations_v1_';
const MAX_STORED_IMAGES_PER_USER = 60;

// In-memory fallback for non-browser / test environments where IndexedDB is unavailable
const memoryFallbackStore = new Map<string, StudioGeneratedImage[]>();

export function resolveStudioOwnerId(ownerId?: string | null): string {
  const cleaned = typeof ownerId === 'string' ? ownerId.trim() : '';
  return cleaned || 'local-guest';
}

function hasIndexedDB(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open Image Studio database'));
  });
}

function emitStudioUpdated(ownerId: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STUDIO_IMAGES_UPDATED_EVENT, { detail: { ownerId } }));
  }
}

function readFallbackList(ownerId: string): StudioGeneratedImage[] {
  const mem = memoryFallbackStore.get(ownerId);
  if (mem) return [...mem];
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${FALLBACK_STORAGE_PREFIX}${ownerId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryFallbackStore.set(ownerId, parsed);
          return [...parsed];
        }
      }
    }
  } catch {
    // ignore quota/parse errors
  }
  return [];
}

function writeFallbackList(ownerId: string, items: StudioGeneratedImage[]): void {
  const trimmed = items.slice(0, MAX_STORED_IMAGES_PER_USER);
  memoryFallbackStore.set(ownerId, trimmed);
  try {
    if (typeof localStorage !== 'undefined') {
      // Only keep compact subset in localStorage fallback to avoid 5MB quota overflow
      localStorage.setItem(`${FALLBACK_STORAGE_PREFIX}${ownerId}`, JSON.stringify(trimmed.slice(0, 12)));
    }
  } catch {
    // ignore quota errors; in-memory cache stays intact
  }
}

/**
 * Lists all generated images strictly owned by the given user ID,
 * completely separate from chat history.
 */
export async function listUserGeneratedImages(rawOwnerId?: string | null): Promise<StudioGeneratedImage[]> {
  const ownerId = resolveStudioOwnerId(rawOwnerId);

  if (!hasIndexedDB()) {
    return readFallbackList(ownerId).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  try {
    const db = await openStudioDb();
    const items = await new Promise<StudioGeneratedImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('ownerId');
      const req = index.getAll(IDBKeyRange.only(ownerId));
      req.onsuccess = () => resolve((req.result as StudioGeneratedImage[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch {
    return readFallbackList(ownerId);
  }
}

/**
 * Saves a newly generated image to the user's private Image Studio history.
 */
export async function saveUserGeneratedImage(record: StudioGeneratedImage): Promise<StudioGeneratedImage> {
  const ownerId = resolveStudioOwnerId(record.ownerId);
  const normalized: StudioGeneratedImage = {
    ...record,
    ownerId,
    createdAt: record.createdAt || new Date().toISOString(),
  };

  if (!hasIndexedDB()) {
    const existing = readFallbackList(ownerId).filter((item) => item.id !== normalized.id);
    writeFallbackList(ownerId, [normalized, ...existing]);
    emitStudioUpdated(ownerId);
    return normalized;
  }

  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // Enforce bounded storage per user for low-RAM / mobile devices
    const allForUser = await new Promise<StudioGeneratedImage[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('ownerId');
      const req = index.getAll(IDBKeyRange.only(ownerId));
      req.onsuccess = () => resolve((req.result as StudioGeneratedImage[]) || []);
      req.onerror = () => reject(req.error);
    });

    if (allForUser.length > MAX_STORED_IMAGES_PER_USER) {
      const sorted = allForUser.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const overflow = sorted.slice(MAX_STORED_IMAGES_PER_USER);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const oldItem of overflow) {
          store.delete(oldItem.id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    db.close();
  } catch {
    const existing = readFallbackList(ownerId).filter((item) => item.id !== normalized.id);
    writeFallbackList(ownerId, [normalized, ...existing]);
  }

  emitStudioUpdated(ownerId);
  return normalized;
}

/**
 * Deletes an image only if it belongs to the specified user ID.
 */
export async function deleteUserGeneratedImage(
  rawOwnerId: string | null | undefined,
  imageId: string
): Promise<boolean> {
  const ownerId = resolveStudioOwnerId(rawOwnerId);

  if (!hasIndexedDB()) {
    const existing = readFallbackList(ownerId);
    const filtered = existing.filter((item) => item.id !== imageId);
    if (filtered.length === existing.length) return false;
    writeFallbackList(ownerId, filtered);
    emitStudioUpdated(ownerId);
    return true;
  }

  try {
    const db = await openStudioDb();
    const deleted = await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(imageId);
      getReq.onsuccess = () => {
        const found = getReq.result as StudioGeneratedImage | undefined;
        if (!found || found.ownerId !== ownerId) {
          resolve(false);
          return;
        }
        const delReq = store.delete(imageId);
        delReq.onsuccess = () => resolve(true);
        delReq.onerror = () => reject(delReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
    db.close();
    if (deleted) emitStudioUpdated(ownerId);
    return deleted;
  } catch {
    const existing = readFallbackList(ownerId);
    const filtered = existing.filter((item) => item.id !== imageId);
    writeFallbackList(ownerId, filtered);
    emitStudioUpdated(ownerId);
    return filtered.length !== existing.length;
  }
}

export async function clearUserGeneratedImages(rawOwnerId?: string | null): Promise<void> {
  const ownerId = resolveStudioOwnerId(rawOwnerId);

  if (!hasIndexedDB()) {
    memoryFallbackStore.delete(ownerId);
    try {
      localStorage.removeItem(`${FALLBACK_STORAGE_PREFIX}${ownerId}`);
    } catch {
      // ignore
    }
    emitStudioUpdated(ownerId);
    return;
  }

  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('ownerId');
      const req = index.getAllKeys(IDBKeyRange.only(ownerId));
      req.onsuccess = () => {
        const keys = req.result || [];
        for (const key of keys) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    memoryFallbackStore.delete(ownerId);
  }
  emitStudioUpdated(ownerId);
}

function formatByteLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function splitDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

/**
 * Reads & downscales a user-uploaded reference image cleanly on a canvas (max 1280px)
 * to keep memory low on Android devices and stay well under Netlify function payload limits.
 */
export async function prepareReferenceImageFile(file: File): Promise<StudioReferenceImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`"${file.name}" is not a supported image file.`);
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error(`"${file.name}" exceeds the 20 MB limit.`);
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.readAsDataURL(file);
  });

  // Downscale large images for smooth mobile performance & fast uploads
  const optimizedDataUrl = await downscaleImageDataUrl(rawDataUrl, 1280, 0.86);
  const parsed = splitDataUrl(optimizedDataUrl);
  if (!parsed) {
    throw new Error(`Could not encode "${file.name}".`);
  }

  const approxBytes = Math.round((parsed.data.length * 3) / 4);
  return {
    id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || 'Reference image',
    mimeType: parsed.mimeType,
    data: parsed.data,
    previewUrl: optimizedDataUrl,
    sizeLabel: formatByteLabel(approxBytes),
  };
}

/**
 * Converts an existing image URL (bundled example asset or generated data URL)
 * into a StudioReferenceImage for image-to-image editing/remixing.
 */
export async function urlToReferenceImage(
  imageUrl: string,
  name = 'Reference image'
): Promise<StudioReferenceImage> {
  if (imageUrl.startsWith('data:image/')) {
    const optimized = await downscaleImageDataUrl(imageUrl, 1280, 0.88);
    const parsed = splitDataUrl(optimized);
    if (!parsed) throw new Error('Invalid reference image data.');
    const approxBytes = Math.round((parsed.data.length * 3) / 4);
    return {
      id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name,
      mimeType: parsed.mimeType,
      data: parsed.data,
      previewUrl: optimized,
      sizeLabel: formatByteLabel(approxBytes),
    };
  }

  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error('Could not load reference image.');
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read reference image.'));
    reader.readAsDataURL(blob);
  });

  const optimized = await downscaleImageDataUrl(dataUrl, 1280, 0.88);
  const parsed = splitDataUrl(optimized);
  if (!parsed) throw new Error('Could not encode reference image.');
  const approxBytes = Math.round((parsed.data.length * 3) / 4);
  return {
    id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    mimeType: parsed.mimeType,
    data: parsed.data,
    previewUrl: optimized,
    sizeLabel: formatByteLabel(approxBytes),
  };
}

async function downscaleImageDataUrl(
  dataUrl: string,
  maxDimension: number,
  quality: number
): Promise<string> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h || (w <= maxDimension && h <= maxDimension && dataUrl.length < 1_400_000)) {
          resolve(dataUrl);
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(compressed.startsWith('data:image/') ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function downloadGeneratedImage(imageDataUrl: string, filenameBase = 'deku-image'): void {
  if (typeof document === 'undefined') return;
  const safeBase = filenameBase
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'deku-image';
  const ext = imageDataUrl.includes('image/svg+xml')
    ? 'svg'
    : imageDataUrl.includes('image/jpeg')
      ? 'jpg'
      : imageDataUrl.includes('image/webp')
        ? 'webp'
        : 'png';
  const link = document.createElement('a');
  link.href = imageDataUrl;
  link.download = `${safeBase}-${Date.now()}.${ext}`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
