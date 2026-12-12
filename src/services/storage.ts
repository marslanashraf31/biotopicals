import type {
  AnnotationStroke,
  AppStoredProgress,
  BookletData,
  BookletProgress,
  McqOption,
  PaperType,
  PdfTextNote,
} from '../types/biology';

const PROGRESS_STORAGE_KEY = 'biology_studio_v1';
const LEGACY_STORAGE_KEYS = [
  'chembridge_studio_v1',
  'chembridge_studio_v2',
  'chembridge_studio_v3',
  'chembridge_studio_v4',
  'chembridge_booklet_meta_cache_v1',
  'chembridge_booklet_meta_cache_v2',
];
const BOOKLET_META_CACHE_KEY = 'biology_booklet_meta_cache_v1';
const OFFLINE_AUTH_KEY = 'biology_offline_auth_v1';
const OFFLINE_PENDING_SYNC_KEY = 'biology_offline_pending_sync_v1';
const DB_NAME = 'biology_studio_pdfs';
const DB_VERSION = 3;
const STORE_BOOKLETS = 'uploaded_booklets';
const STORE_ANNOTATIONS = 'booklet_annotations';
const STORE_OFFLINE_PACKS = 'offline_packs';
const STORE_OFFLINE_META = 'offline_pack_meta';

export interface StoredUploadedBooklet {
  id: string;
  booklet: BookletData;
  pdfData: ArrayBuffer;
}

export interface StoredBookletAnnotations {
  bookletId: string;
  annotationsByPage: Record<number, AnnotationStroke[]>;
  textNotesByPage: Record<number, PdfTextNote[]>;
  updatedAt: number;
}

export interface OfflinePackMeta {
  bookletId: string;
  title: string;
  level?: 'olevel';
  paperType: PaperType;
  topicNumber: string;
  byteSize: number;
  pageCount: number;
  downloadedAt: number;
}

export interface StoredOfflinePack {
  bookletId: string;
  booklet: BookletData;
  pdfBuffer: ArrayBuffer;
  msPdfBuffer?: ArrayBuffer;
  erPdfBuffer?: ArrayBuffer;
  byteSize: number;
  downloadedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BOOKLETS)) {
        db.createObjectStore(STORE_BOOKLETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
        db.createObjectStore(STORE_ANNOTATIONS, { keyPath: 'bookletId' });
      }
      if (!db.objectStoreNames.contains(STORE_OFFLINE_PACKS)) {
        db.createObjectStore(STORE_OFFLINE_PACKS, { keyPath: 'bookletId' });
      }
      if (!db.objectStoreNames.contains(STORE_OFFLINE_META)) {
        db.createObjectStore(STORE_OFFLINE_META, { keyPath: 'bookletId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveUploadedBooklet(entry: StoredUploadedBooklet): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKLETS, 'readwrite');
    tx.objectStore(STORE_BOOKLETS).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllUploadedBooklets(): Promise<StoredUploadedBooklet[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKLETS, 'readonly');
      const req = tx.objectStore(STORE_BOOKLETS).getAll();
      req.onsuccess = () => resolve((req.result as StoredUploadedBooklet[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getUploadedBookletPdf(id: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BOOKLETS, 'readonly');
      const req = tx.objectStore(STORE_BOOKLETS).get(id);
      req.onsuccess = () => {
        const res = req.result as StoredUploadedBooklet | undefined;
        resolve(res?.pdfData ?? null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteUploadedBooklet(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BOOKLETS, 'readwrite');
    tx.objectStore(STORE_BOOKLETS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function computeAnnotatedPagesMap(
  annotationsByPage: Record<number, AnnotationStroke[]>,
  textNotesByPage: Record<number, PdfTextNote[]>
): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const [pageStr, strokes] of Object.entries(annotationsByPage)) {
    if (Array.isArray(strokes) && strokes.length > 0) {
      out[Number(pageStr)] = true;
    }
  }
  for (const [pageStr, notes] of Object.entries(textNotesByPage)) {
    if (Array.isArray(notes) && notes.length > 0) {
      out[Number(pageStr)] = true;
    }
  }
  return out;
}

export async function loadBookletAnnotationsFromIdb(
  bookletId: string
): Promise<{
  annotationsByPage: Record<number, AnnotationStroke[]>;
  textNotesByPage: Record<number, PdfTextNote[]>;
}> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ANNOTATIONS, 'readonly');
      const req = tx.objectStore(STORE_ANNOTATIONS).get(bookletId);
      req.onsuccess = () => {
        const res = req.result as StoredBookletAnnotations | undefined;
        resolve({
          annotationsByPage: res?.annotationsByPage ?? {},
          textNotesByPage: res?.textNotesByPage ?? {},
        });
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return { annotationsByPage: {}, textNotesByPage: {} };
  }
}

export async function saveBookletAnnotationsToIdb(
  bookletId: string,
  annotationsByPage: Record<number, AnnotationStroke[]>,
  textNotesByPage: Record<number, PdfTextNote[]>
): Promise<void> {
  try {
    const db = await openDb();
    const hasStrokes = Object.keys(annotationsByPage).length > 0;
    const hasNotes = Object.keys(textNotesByPage).length > 0;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ANNOTATIONS, 'readwrite');
      const store = tx.objectStore(STORE_ANNOTATIONS);
      if (!hasStrokes && !hasNotes) {
        store.delete(bookletId);
      } else {
        const entry: StoredBookletAnnotations = {
          bookletId,
          annotationsByPage,
          textNotesByPage,
          updatedAt: Date.now(),
        };
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IndexedDB unavailable/private-mode write failures
  }
}

export async function migrateLegacyAnnotationsToIdb(
  progress: AppStoredProgress
): Promise<AppStoredProgress> {
  let changed = false;
  const nextBooklets: Record<string, BookletProgress> = { ...progress.booklets };

  for (const [bookletId, bp] of Object.entries(progress.booklets)) {
    const hasLegacyStrokes =
      bp.annotationsByPage && Object.keys(bp.annotationsByPage).length > 0;
    const hasLegacyNotes =
      bp.textNotesByPage && Object.keys(bp.textNotesByPage).length > 0;

    if (!hasLegacyStrokes && !hasLegacyNotes) continue;

    const existingIdb = await loadBookletAnnotationsFromIdb(bookletId);
    const mergedAnnotations = {
      ...(bp.annotationsByPage ?? {}),
      ...existingIdb.annotationsByPage,
    };
    const mergedNotes = {
      ...(bp.textNotesByPage ?? {}),
      ...existingIdb.textNotesByPage,
    };

    await saveBookletAnnotationsToIdb(bookletId, mergedAnnotations, mergedNotes);

    nextBooklets[bookletId] = {
      ...bp,
      annotatedPages: computeAnnotatedPagesMap(mergedAnnotations, mergedNotes),
      annotationsByPage: {},
      textNotesByPage: {},
    };
    changed = true;
  }

  if (!changed) return progress;
  const cleaned: AppStoredProgress = {
    ...progress,
    booklets: nextBooklets,
  };
  saveStoredProgress(cleaned);
  return cleaned;
}

export function loadCachedBundledBooklets(): Record<string, BookletData> {
  try {
    const raw = localStorage.getItem(BOOKLET_META_CACHE_KEY);
    if (raw) {
      return JSON.parse(raw) as Record<string, BookletData>;
    }
  } catch {
    // ignore
  }
  return {};
}

export function saveCachedBundledBooklets(map: Record<string, BookletData>): void {
  try {
    localStorage.setItem(BOOKLET_META_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function createEmptyBookletProgress(paperType?: PaperType): BookletProgress {
  return {
    mcqSelections: {},
    flaggedQuestions: {},
    flaggedPages: {},
    annotatedPages: {},
    annotationsByPage: {},
    textNotesByPage: {},
    lastQpPage: 1,
    pageOffset: 0,
    autoSync: true,
    liveCheck: true,
    elapsedSeconds: 0,
    splitPercent: paperType === 'paper1' ? 71 : 52,
    splitCustomized: false,
    completed: false,
  };
}

export function loadStoredProgress(): AppStoredProgress {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppStoredProgress>;
      return {
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
        pdfInvertPaper: parsed.pdfInvertPaper ?? false,
        activeBookletId: parsed.activeBookletId ?? null,
        booklets: parsed.booklets || {},
      };
    }
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      localStorage.removeItem(legacyKey);
    }
  } catch {
    // ignore corrupted storage
  }
  return {
    theme: 'light',
    pdfInvertPaper: false,
    activeBookletId: null,
    booklets: {},
  };
}

export function saveStoredProgress(progress: AppStoredProgress): void {
  try {
    // Keep heavy vector strokes & text notes in IndexedDB, never localStorage (~5 MB limit)
    const compactBooklets: Record<string, BookletProgress> = {};
    for (const [id, bp] of Object.entries(progress.booklets)) {
      const derivedAnnotated =
        bp.annotatedPages && Object.keys(bp.annotatedPages).length > 0
          ? bp.annotatedPages
          : computeAnnotatedPagesMap(bp.annotationsByPage ?? {}, bp.textNotesByPage ?? {});
      compactBooklets[id] = {
        ...bp,
        annotatedPages: derivedAnnotated,
        annotationsByPage: {},
        textNotesByPage: {},
      };
    }
    localStorage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        ...progress,
        booklets: compactBooklets,
      })
    );
  } catch {
    // Ignore quota errors
  }
}

export function getBookletProgress(
  state: AppStoredProgress,
  bookletId: string,
  paperType?: PaperType
): BookletProgress {
  const existing = state.booklets[bookletId];
  const empty = createEmptyBookletProgress(paperType);
  if (!existing) return empty;
  return {
    ...empty,
    ...existing,
  };
}

export function recordMcqSelection(
  state: AppStoredProgress,
  bookletId: string,
  questionIndex: number,
  selected: McqOption,
  isCorrect: boolean
): AppStoredProgress {
  const prev = getBookletProgress(state, bookletId);
  return {
    ...state,
    booklets: {
      ...state.booklets,
      [bookletId]: {
        ...prev,
        mcqSelections: {
          ...prev.mcqSelections,
          [questionIndex]: { selected, isCorrect, updatedAt: Date.now() },
        },
      },
    },
  };
}

export function toggleFlaggedQuestion(
  state: AppStoredProgress,
  bookletId: string,
  questionIndex: number
): AppStoredProgress {
  const prev = getBookletProgress(state, bookletId);
  const next = { ...prev.flaggedQuestions };
  if (next[questionIndex]) delete next[questionIndex];
  else next[questionIndex] = true;
  return {
    ...state,
    booklets: {
      ...state.booklets,
      [bookletId]: {
        ...prev,
        flaggedQuestions: next,
      },
    },
  };
}

export function toggleFlaggedPage(
  state: AppStoredProgress,
  bookletId: string,
  pageNumber: number
): AppStoredProgress {
  const prev = getBookletProgress(state, bookletId);
  const next = { ...prev.flaggedPages };
  if (next[pageNumber]) delete next[pageNumber];
  else next[pageNumber] = true;
  return {
    ...state,
    booklets: {
      ...state.booklets,
      [bookletId]: {
        ...prev,
        flaggedPages: next,
      },
    },
  };
}

export function updateAnnotatedPagesSummary(
  state: AppStoredProgress,
  bookletId: string,
  annotatedPages: Record<number, boolean>
): AppStoredProgress {
  const prev = getBookletProgress(state, bookletId);
  return {
    ...state,
    booklets: {
      ...state.booklets,
      [bookletId]: {
        ...prev,
        annotatedPages,
      },
    },
  };
}

export async function saveOfflinePackToIdb(
  pack: StoredOfflinePack,
  includeInLibraryIndex = true
): Promise<void> {
  const db = await openDb();
  const stores = includeInLibraryIndex
    ? [STORE_OFFLINE_PACKS, STORE_OFFLINE_META]
    : [STORE_OFFLINE_PACKS];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_OFFLINE_PACKS).put(pack);
    if (includeInLibraryIndex) {
      const meta: OfflinePackMeta = {
        bookletId: pack.bookletId,
        title: pack.booklet.title,
        level: pack.booklet.level,
        paperType: pack.booklet.paperType,
        topicNumber: pack.booklet.topicNumber,
        byteSize: pack.byteSize,
        pageCount: pack.booklet.pageCount,
        downloadedAt: pack.downloadedAt,
      };
      tx.objectStore(STORE_OFFLINE_META).put(meta);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getOfflinePackFromIdb(
  bookletId: string
): Promise<StoredOfflinePack | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_PACKS, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_PACKS).get(bookletId);
      req.onsuccess = () => resolve((req.result as StoredOfflinePack | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function listOfflinePacksMetaFromIdb(): Promise<OfflinePackMeta[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_OFFLINE_META, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_META).getAll();
      req.onsuccess = () => resolve((req.result as OfflinePackMeta[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteOfflinePackFromIdb(bookletId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_OFFLINE_PACKS, STORE_OFFLINE_META], 'readwrite');
    tx.objectStore(STORE_OFFLINE_PACKS).delete(bookletId);
    tx.objectStore(STORE_OFFLINE_META).delete(bookletId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function saveOfflineAuthEntitlement(remembered: boolean): void {
  try {
    localStorage.setItem(
      OFFLINE_AUTH_KEY,
      JSON.stringify({ unlocked: true, remembered, unlockedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function clearOfflineAuthEntitlement(): void {
  try {
    localStorage.removeItem(OFFLINE_AUTH_KEY);
  } catch {
    // ignore
  }
}

export function hasOfflineAuthEntitlement(): boolean {
  try {
    const raw = localStorage.getItem(OFFLINE_AUTH_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { unlocked?: boolean; remembered?: boolean; unlockedAt?: number };
    if (!parsed.unlocked) return false;
    // Allow offline access if Keep-Me-Logged-In was used, or within 24h of unlocking
    if (parsed.remembered) return true;
    const ageMs = Date.now() - (parsed.unlockedAt || 0);
    return ageMs >= 0 && ageMs < 24 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export function markPendingOfflineSync(pending: boolean): void {
  try {
    if (pending) {
      localStorage.setItem(OFFLINE_PENDING_SYNC_KEY, String(Date.now()));
    } else {
      localStorage.removeItem(OFFLINE_PENDING_SYNC_KEY);
    }
  } catch {
    // ignore
  }
}

export function hasPendingOfflineSync(): boolean {
  try {
    return Boolean(localStorage.getItem(OFFLINE_PENDING_SYNC_KEY));
  } catch {
    return false;
  }
}
