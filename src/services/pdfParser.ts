import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { BookletData, CurriculumLevel, PaperType, PdfVariant } from '../types/biology';
import { getPdfAuthToken, setPdfAuthToken } from './pdfAuth';
import { parseBookletDocument, parseBookletTriplet } from './pdfParserCore';

const PDF_WORKER_PUBLIC_URL = '/pdf.worker.min.mjs';
const PDF_WORKER_CACHE_NAME = 'biology-pdf-worker-v1';
pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_PUBLIC_URL;

let workerReadyPromise: Promise<void> | null = null;

async function readWorkerTextFromCacheOrNetwork(): Promise<string | null> {
  const tryCache = async (): Promise<string | null> => {
    if (typeof caches === 'undefined') return null;
    try {
      const cache = await caches.open(PDF_WORKER_CACHE_NAME);
      const cached = await cache.match(PDF_WORKER_PUBLIC_URL);
      if (cached && cached.ok) {
        const text = await cached.text();
        if (text.length > 1000 && !text.trimStart().startsWith('<')) {
          return text;
        }
      }
    } catch {
      // ignore CacheStorage errors
    }
    return null;
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const offlineCached = await tryCache();
    if (offlineCached) return offlineCached;
  }

  try {
    const resp = await fetch(PDF_WORKER_PUBLIC_URL, { credentials: 'include' });
    if (resp.ok) {
      const text = await resp.text();
      if (text.length > 1000 && !text.trimStart().startsWith('<')) {
        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(PDF_WORKER_CACHE_NAME);
            await cache.put(
              PDF_WORKER_PUBLIC_URL,
              new Response(text, {
                status: 200,
                headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
              })
            );
          } catch {
            // ignore CacheStorage quota/write errors
          }
        }
        return text;
      }
    }
  } catch {
    // network error — try cached copy below
  }

  return tryCache();
}

export async function ensurePdfWorkerReady(): Promise<void> {
  if (workerReadyPromise) return workerReadyPromise;

  workerReadyPromise = (async () => {
    try {
      const jsText = await readWorkerTextFromCacheOrNetwork();
      if (jsText) {
        const blobUrl = URL.createObjectURL(
          new Blob([jsText], { type: 'application/javascript' })
        );
        const probe = new Worker(blobUrl, { type: 'module' });
        probe.terminate();
        pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl;
        return;
      }
    } catch {
      // Fall through to bundled worker handler fallback
    }

    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs');
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = workerMod;
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_PUBLIC_URL;
  })().catch((err) => {
    workerReadyPromise = null;
    throw err;
  });

  return workerReadyPromise;
}

if (typeof window !== 'undefined') {
  void ensurePdfWorkerReady().catch(() => {});
}

export { setPdfAuthToken };

export function getPdfCacheKey(bookletId: string, variant: PdfVariant = 'qp'): string {
  return variant === 'qp' ? bookletId : `${bookletId}__${variant}`;
}

export interface PdfLoadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number | null;
  ready: boolean;
}

const STREAM_STALL_TIMEOUT_MS = 30_000;

async function fetchPdfBytesWithProgress(
  url: string,
  onProgress?: (loadedBytes: number, totalBytes: number, percent: number) => void
): Promise<Uint8Array> {
  const token = getPdfAuthToken();
  const controller = new AbortController();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;

  const resetStallTimer = () => {
    if (stallTimer !== null) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      controller.abort(new Error('PDF download timed out. Please check your connection and retry.'));
    }, STREAM_STALL_TIMEOUT_MS);
  };

  resetStallTimer();

  try {
    const resp = await fetch(url, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: controller.signal,
    });

    if (resp.status === 401) {
      throw new Error('Your session expired. Please lock and sign in again to load PDFs.');
    }
    if (!resp.ok) {
      throw new Error(`Unable to download PDF (${resp.status}).`);
    }

    const totalHeader = resp.headers.get('content-length');
    const totalBytes = totalHeader ? Number(totalHeader) || 0 : 0;

    if (!resp.body) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      validatePdfHeader(buf);
      onProgress?.(buf.byteLength, buf.byteLength, 96);
      return buf;
    }

    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;

    while (true) {
      resetStallTimer();
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        const pct =
          totalBytes > 0
            ? Math.min(96, Math.max(1, Math.round((loadedBytes / totalBytes) * 96)))
            : Math.min(92, Math.round(loadedBytes / (512 * 1024)) * 8 + 8);
        onProgress?.(loadedBytes, totalBytes, pct);
      }
    }

    const combined = new Uint8Array(loadedBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    validatePdfHeader(combined);
    onProgress?.(loadedBytes, totalBytes || loadedBytes, 97);
    return combined;
  } catch (err: unknown) {
    if (controller.signal.aborted && controller.signal.reason instanceof Error) {
      throw controller.signal.reason;
    }
    throw err;
  } finally {
    if (stallTimer !== null) clearTimeout(stallTimer);
  }
}

function validatePdfHeader(bytes: Uint8Array): void {
  if (
    bytes.byteLength < 5 ||
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== '%PDF-'
  ) {
    throw new Error('Received an invalid PDF response. Please refresh or sign in again.');
  }
}

function buildPdfDataSource(src: ArrayBuffer | Uint8Array) {
  if (src instanceof Uint8Array) {
    return { data: src };
  }
  return { data: new Uint8Array(src.slice(0)) };
}

export async function parseBookletPdf(
  source: { data: ArrayBuffer } | { url: string },
  options: {
    id: string;
    sourceType: 'bundled' | 'uploaded';
    fileName?: string;
    overridePaperType?: PaperType;
    overrideLevel?: CurriculumLevel;
    overrideTitle?: string;
  }
): Promise<BookletData> {
  await ensurePdfWorkerReady();
  const bytes =
    'url' in source ? await fetchPdfBytesWithProgress(source.url) : source.data;
  const loadingTask = pdfjsLib.getDocument(buildPdfDataSource(bytes));

  const doc = await loadingTask.promise;
  return parseBookletDocument(doc, {
    ...options,
    url: 'url' in source ? source.url : undefined,
  });
}

export async function parseBookletTripletPdf(
  sources: { qpUrl: string; msUrl?: string; erUrl?: string },
  options: {
    id: string;
    sourceType: 'bundled' | 'uploaded';
    overridePaperType?: PaperType;
    overrideLevel?: CurriculumLevel;
    overrideTitle?: string;
  }
): Promise<BookletData> {
  await ensurePdfWorkerReady();
  const [qpBytes, msBytes, erBytes] = await Promise.all([
    fetchPdfBytesWithProgress(sources.qpUrl),
    sources.msUrl ? fetchPdfBytesWithProgress(sources.msUrl) : Promise.resolve(null),
    sources.erUrl ? fetchPdfBytesWithProgress(sources.erUrl) : Promise.resolve(null),
  ]);
  const [qpDoc, msDoc, erDoc] = await Promise.all([
    pdfjsLib.getDocument(buildPdfDataSource(qpBytes)).promise,
    msBytes ? pdfjsLib.getDocument(buildPdfDataSource(msBytes)).promise : Promise.resolve(null),
    erBytes ? pdfjsLib.getDocument(buildPdfDataSource(erBytes)).promise : Promise.resolve(null),
  ]);
  return parseBookletTriplet(qpDoc, msDoc, erDoc, {
    ...options,
    url: sources.qpUrl,
    msUrl: sources.msUrl,
    erUrl: sources.erUrl,
  });
}

const pdfDocCache = new Map<string, Promise<PDFDocumentProxy>>();
const pdfProgressState = new Map<string, PdfLoadProgress>();
const pdfProgressListeners = new Map<string, Set<(p: PdfLoadProgress) => void>>();

function emitPdfProgress(bookletId: string, next: PdfLoadProgress) {
  pdfProgressState.set(bookletId, next);
  const listeners = pdfProgressListeners.get(bookletId);
  if (listeners) {
    for (const cb of listeners) cb(next);
  }
}

export function getPdfLoadProgress(bookletId: string): PdfLoadProgress | null {
  return pdfProgressState.get(bookletId) ?? null;
}

export function subscribePdfLoadProgress(
  bookletId: string,
  listener: (p: PdfLoadProgress) => void
): () => void {
  let set = pdfProgressListeners.get(bookletId);
  if (!set) {
    set = new Set();
    pdfProgressListeners.set(bookletId, set);
  }
  set.add(listener);
  const existing = pdfProgressState.get(bookletId);
  if (existing) listener(existing);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      pdfProgressListeners.delete(bookletId);
    }
  };
}

export function getCachedPdfDocument(
  bookletId: string,
  loader: () => Promise<ArrayBuffer | string>
): Promise<PDFDocumentProxy> {
  const existing = pdfDocCache.get(bookletId);
  if (existing) return existing;

  emitPdfProgress(bookletId, {
    loadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    ready: false,
  });

  const promise = loader()
    .then(async (src) => {
      let dataSource: { data: Uint8Array };
      if (typeof src === 'string') {
        const bytes = await fetchPdfBytesWithProgress(src, (loadedBytes, totalBytes, percent) => {
          emitPdfProgress(bookletId, {
            loadedBytes,
            totalBytes,
            percent,
            ready: false,
          });
        });
        dataSource = buildPdfDataSource(bytes);
      } else {
        const byteLen = src.byteLength;
        emitPdfProgress(bookletId, {
          loadedBytes: byteLen,
          totalBytes: byteLen,
          percent: 96,
          ready: false,
        });
        dataSource = buildPdfDataSource(src);
      }

      await ensurePdfWorkerReady();
      const loadingTask = pdfjsLib.getDocument(dataSource);
      return loadingTask.promise.then((doc) => {
        const cur = pdfProgressState.get(bookletId);
        emitPdfProgress(bookletId, {
          loadedBytes: cur?.loadedBytes ?? 0,
          totalBytes: cur?.totalBytes ?? 0,
          percent: 100,
          ready: true,
        });
        return doc;
      });
    })
    .catch((err) => {
      pdfDocCache.delete(bookletId);
      pdfProgressState.delete(bookletId);
      throw err;
    });

  pdfDocCache.set(bookletId, promise);
  return promise;
}

export function evictCachedPdfDocument(bookletId: string) {
  pdfDocCache.delete(bookletId);
  pdfProgressState.delete(bookletId);
}

export function clearAllCachedPdfDocuments() {
  for (const docPromise of pdfDocCache.values()) {
    docPromise.then((doc) => doc.cleanup()).catch(() => {});
  }
  pdfDocCache.clear();
  pdfProgressState.clear();
}
