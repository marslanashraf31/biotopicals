import type { BookletCatalogItem, BookletData } from '../types/biology';
import { getPdfAuthToken } from './pdfAuth';
import { ensurePdfWorkerReady, evictCachedPdfDocument } from './pdfParser';
import {
  deleteOfflinePackFromIdb,
  getOfflinePackFromIdb,
  listOfflinePacksMetaFromIdb,
  saveOfflinePackToIdb,
  type OfflinePackMeta,
} from './storage';

export interface OfflineDownloadProgress {
  bookletId: string;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
}

function buildAuthHeaders(): HeadersInit | undefined {
  const token = getPdfAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

async function fetchPdfBufferWithProgress(
  url: string,
  onProgress?: (loadedBytes: number, totalBytes: number, percent: number) => void
): Promise<ArrayBuffer> {
  const resp = await fetch(url, {
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  if (!resp.ok) {
    throw new Error(`PDF download failed (${resp.status}).`);
  }

  const totalHeader = resp.headers.get('content-length');
  const totalBytes = totalHeader ? Number(totalHeader) || 0 : 0;

  if (!resp.body) {
    const buf = await resp.arrayBuffer();
    onProgress?.(buf.byteLength, buf.byteLength, 100);
    return buf;
  }

  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      const pct =
        totalBytes > 0
          ? Math.min(98, Math.round((loadedBytes / totalBytes) * 90) + 8)
          : Math.min(92, Math.round(loadedBytes / 65536) * 2 + 12);
      onProgress?.(loadedBytes, totalBytes, pct);
    }
  }

  const combined = new Uint8Array(loadedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (
    combined.byteLength < 5 ||
    String.fromCharCode(combined[0], combined[1], combined[2], combined[3], combined[4]) !==
      '%PDF-'
  ) {
    throw new Error('Downloaded file is not a valid PDF. Please ensure you are signed in.');
  }

  onProgress?.(loadedBytes, totalBytes || loadedBytes, 99);
  return combined.buffer;
}

export async function downloadBookletForOffline(
  item: BookletCatalogItem,
  onProgress?: (progress: OfflineDownloadProgress) => void
): Promise<OfflinePackMeta> {
  if (!navigator.onLine) {
    throw new Error('Connect to the internet to download this topic for offline use.');
  }

  onProgress?.({ bookletId: item.id, percent: 4, loadedBytes: 0, totalBytes: 0 });
  void ensurePdfWorkerReady().catch(() => {});

  const metaResp = await fetch(`/api/booklets/${encodeURIComponent(item.id)}`, {
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  if (!metaResp.ok) {
    throw new Error(`Unable to fetch topic metadata (${metaResp.status}).`);
  }
  const booklet = (await metaResp.json()) as BookletData;

  const pdfUrl = booklet.url || item.url;
  if (!pdfUrl) {
    throw new Error('This booklet does not have a downloadable PDF URL.');
  }

  const msUrl = booklet.msUrl || item.msUrl;
  const erUrl = booklet.erUrl || item.erUrl;
  const targets: Array<{ kind: 'qp' | 'ms' | 'er'; url: string; weight: number }> = [
    { kind: 'qp', url: pdfUrl, weight: msUrl || erUrl ? 0.56 : 1 },
  ];
  if (msUrl && msUrl !== pdfUrl) {
    targets.push({ kind: 'ms', url: msUrl, weight: erUrl ? 0.24 : 0.44 });
  }
  if (erUrl && erUrl !== pdfUrl && erUrl !== msUrl) {
    targets.push({ kind: 'er', url: erUrl, weight: 0.2 });
  }

  onProgress?.({ bookletId: item.id, percent: 6, loadedBytes: 0, totalBytes: 0 });

  let accumulatedBytes = 0;
  let weightDone = 0;
  let pdfBuffer: ArrayBuffer | undefined;
  let msPdfBuffer: ArrayBuffer | undefined;
  let erPdfBuffer: ArrayBuffer | undefined;

  for (const target of targets) {
    const buf = await fetchPdfBufferWithProgress(
      target.url,
      (loadedBytes, totalBytes, rawPct) => {
        const subFraction = Math.max(0, Math.min(1, rawPct / 100));
        const overallPct = Math.min(
          98,
          Math.max(6, Math.round(6 + (weightDone + target.weight * subFraction) * 92))
        );
        onProgress?.({
          bookletId: item.id,
          percent: overallPct,
          loadedBytes: accumulatedBytes + loadedBytes,
          totalBytes: accumulatedBytes + Math.max(loadedBytes, totalBytes),
        });
      }
    );
    accumulatedBytes += buf.byteLength;
    weightDone += target.weight;
    if (target.kind === 'qp') pdfBuffer = buf;
    else if (target.kind === 'ms') msPdfBuffer = buf;
    else if (target.kind === 'er') erPdfBuffer = buf;
  }

  if (!pdfBuffer) {
    throw new Error('Primary Question Paper PDF download did not complete.');
  }

  const byteSize =
    pdfBuffer.byteLength +
    (msPdfBuffer?.byteLength ?? 0) +
    (erPdfBuffer?.byteLength ?? 0);
  const downloadedAt = Date.now();
  await saveOfflinePackToIdb(
    {
      bookletId: item.id,
      booklet,
      pdfBuffer,
      msPdfBuffer,
      erPdfBuffer,
      byteSize,
      downloadedAt,
    },
    true
  );

  onProgress?.({
    bookletId: item.id,
    percent: 100,
    loadedBytes: byteSize,
    totalBytes: byteSize,
  });

  return {
    bookletId: item.id,
    title: booklet.title,
    level: booklet.level,
    paperType: booklet.paperType,
    topicNumber: booklet.topicNumber,
    byteSize,
    pageCount: booklet.pageCount,
    downloadedAt,
  };
}

export async function removeBookletOffline(bookletId: string): Promise<void> {
  await deleteOfflinePackFromIdb(bookletId);
  evictCachedPdfDocument(bookletId);
  evictCachedPdfDocument(`${bookletId}__ms`);
  evictCachedPdfDocument(`${bookletId}__er`);
}

export async function getOfflinePack(bookletId: string) {
  return getOfflinePackFromIdb(bookletId);
}

export async function listOfflinePackMeta(): Promise<OfflinePackMeta[]> {
  return listOfflinePacksMetaFromIdb();
}

export function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toFixed(1)} MB`;
}
