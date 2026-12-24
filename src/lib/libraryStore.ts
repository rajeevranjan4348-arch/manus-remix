export interface LibraryFileItem {
  id: string;
  name: string;
  type: 'photo' | 'video' | 'doc' | 'audio' | 'website' | 'graph';
  url?: string;
  thumbnail?: string;
  size?: string;
  createdAt: string;
  source?: string;
  description?: string;
}

const STORAGE_KEY = 'manus_library_files';

function isFabricatedPlaceholderItem(item: Partial<LibraryFileItem> | null | undefined): boolean {
  if (!item || typeof item !== 'object') return true;
  const hasRealUrl = typeof item.url === 'string' && item.url.trim().length > 0 && item.url.trim() !== '#';
  const id = typeof item.id === 'string' ? item.id : '';
  const source = typeof item.source === 'string' ? item.source : '';
  if (!hasRealUrl && (id.startsWith('lib-task-') || source === 'Task Document Output' || source === 'Generated Web Project' || source === 'Task Data Export')) {
    return true;
  }
  return false;
}

export function getLibraryItems(): LibraryFileItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((item) => !isFabricatedPlaceholderItem(item));
    if (cleaned.length !== parsed.length) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
      } catch {}
    }
    return cleaned;
  } catch {
    return [];
  }
}

const MAX_PERSISTED_DATA_URL_BYTES = 2 * 1024 * 1024;

function isSessionOnlyBlobUrl(url?: string): boolean {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith('blob:');
}

export function saveLibraryItem(item: LibraryFileItem): void {
  if (isFabricatedPlaceholderItem(item)) return;
  try {
    const current = getLibraryItems();
    if (!isSessionOnlyBlobUrl(item.url)) {
      // Avoid duplicate ID and strip any session-only blob URLs before writing to localStorage
      const filtered = current.filter((i) => i.id !== item.id && !isSessionOnlyBlobUrl(i.url));
      const updated = [item, ...filtered];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } else {
      console.warn('[libraryStore] Session-only blob URL was not persisted to localStorage:', item.name);
    }
    // Dispatch custom event so Library UI can update reactively if open
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('manus_library_updated', { detail: item }));
    }
  } catch (error: any) {
    if (error?.name === 'QuotaExceededError' || error?.code === 22) {
      console.warn('[libraryStore] Storage quota exceeded; could not persist library item:', item.name);
    } else {
      console.error('Failed to save to library', error);
    }
  }
}

export async function saveSharedFileToLibrary(file: File, source: string = 'Shared with AI'): Promise<LibraryFileItem | null> {
  try {
    let fileType: LibraryFileItem['type'] = 'doc';
    if (file.type.startsWith('image/')) fileType = 'photo';
    else if (file.type.startsWith('video/')) fileType = 'video';
    else if (file.type.startsWith('audio/')) fileType = 'audio';

    const formattedSize = file.size > 1024 * 1024 
      ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
      : `${(file.size / 1024).toFixed(1)} KB`;

    // Read file as Data URL within safe localStorage quota; larger files stay session-only
    let fileUrl = '#';
    if (file.size <= MAX_PERSISTED_DATA_URL_BYTES) {
      fileUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target?.result as string || '#');
        reader.onerror = () => resolve('#');
        reader.readAsDataURL(file);
      });
    } else {
      fileUrl = URL.createObjectURL(file);
      console.warn(
        `[libraryStore] "${file.name}" (${formattedSize}) exceeds safe persistence limit; keeping session-only URL.`
      );
    }

    const newItem: LibraryFileItem = {
      id: `lib-shared-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      name: file.name,
      type: fileType,
      url: fileUrl,
      thumbnail: fileType === 'photo' ? fileUrl : undefined,
      size: formattedSize,
      createdAt: new Date().toISOString(),
      source,
      description: isSessionOnlyBlobUrl(fileUrl)
        ? `Shared with AI (${file.type || 'file'}) — session only`
        : `Shared with AI (${file.type || 'file'})`
    };

    saveLibraryItem(newItem);
    return newItem;
  } catch (err) {
    console.error('Error saving shared file to library', err);
    return null;
  }
}

export function syncTasksToLibrary(tasks: any[]): void {
  if (!Array.isArray(tasks) || tasks.length === 0) return;
  const currentItems = getLibraryItems();
  const existingIds = new Set(currentItems.map(i => i.id));
  const newItems: LibraryFileItem[] = [];

  tasks.forEach(task => {
    if (!task) return;
    const taskId = task.id || `task-${Date.now()}`;
    const createdAt = task.created_at || new Date().toISOString();

    // Only index real, concrete file artifacts that have an actual downloadable/viewable URL
    // (never fabricate placeholder PDFs like "890 KB / Task Document Output" for plain-text chats).
    let parsedFiles: any[] = [];
    if (Array.isArray(task.files)) {
      parsedFiles = task.files;
    } else if (task.result) {
      try {
        const parsedResult = typeof task.result === 'string' ? JSON.parse(task.result) : task.result;
        if (Array.isArray(parsedResult?.files)) {
          parsedFiles = parsedResult.files;
        }
      } catch {
        // ignore unparseable task result
      }
    }

    parsedFiles.forEach((fileObj: any, idx: number) => {
      const url = typeof fileObj?.url === 'string' ? fileObj.url.trim() : '';
      const name = typeof fileObj?.name === 'string' ? fileObj.name.trim() : '';
      if (!name || !url || url === '#') return;
      const artifactId = `lib-artifact-${taskId}-${idx}-${name}`;
      if (existingIds.has(artifactId)) return;

      let fileType: LibraryFileItem['type'] = 'doc';
      if (/\.(png|jpe?g|webp|gif|svg)$/i.test(name) || fileObj?.type === 'photo') fileType = 'photo';
      else if (/\.(mp4|webm|mov)$/i.test(name) || fileObj?.type === 'video') fileType = 'video';
      else if (/\.(mp3|wav|ogg|m4a)$/i.test(name) || fileObj?.type === 'audio') fileType = 'audio';
      else if (/\.html?$/i.test(name) || fileObj?.type === 'website') fileType = 'website';
      else if (/\.json$/i.test(name) || fileObj?.type === 'graph') fileType = 'graph';

      newItems.push({
        id: artifactId,
        name,
        type: fileType,
        url,
        thumbnail: fileType === 'photo' ? url : fileObj?.thumbnail,
        size: typeof fileObj?.size === 'string' ? fileObj.size : undefined,
        createdAt,
        source: typeof fileObj?.source === 'string' ? fileObj.source : 'Generated Output',
        description: typeof fileObj?.description === 'string' ? fileObj.description : undefined,
      });
    });
  });

  if (newItems.length > 0) {
    const updated = [...newItems, ...currentItems].filter((item) => !isSessionOnlyBlobUrl(item.url));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('manus_library_updated'));
      }
    } catch (error: any) {
      if (error?.name === 'QuotaExceededError' || error?.code === 22) {
        console.warn('[libraryStore] Storage quota exceeded while syncing tasks to library.');
      } else {
        console.error('[libraryStore] Failed to sync tasks to library:', error);
      }
    }
  }
}
