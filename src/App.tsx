import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import bundledPdfUrls from 'virtual:biology-pdfs';
import bookletCatalogJson from './data/bookletCatalog.json';
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  LogOut,
  Maximize2,
  Moon,
  RefreshCw,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AccessGateScreen } from './components/AccessGateScreen';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StartScreen } from './components/StartScreen';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  downloadBookletForOffline,
  getOfflinePack,
  listOfflinePackMeta,
  removeBookletOffline,
  type OfflineDownloadProgress,
} from './services/offlineDownloads';
import { getPdfAuthToken, setPdfAuthToken } from './services/pdfAuth';
import type { PdfLoadProgress } from './services/pdfParser';
import {
  clearOfflineAuthEntitlement,
  computeAnnotatedPagesMap,
  createEmptyBookletProgress,
  getBookletProgress,
  hasOfflineAuthEntitlement,
  hasPendingOfflineSync,
  loadBookletAnnotationsFromIdb,
  loadCachedBundledBooklets,
  loadStoredProgress,
  markPendingOfflineSync,
  migrateLegacyAnnotationsToIdb,
  recordMcqSelection,
  saveBookletAnnotationsToIdb,
  saveCachedBundledBooklets,
  saveOfflineAuthEntitlement,
  saveStoredProgress,
  toggleFlaggedPage,
  toggleFlaggedQuestion,
  updateAnnotatedPagesSummary,
  type OfflinePackMeta,
} from './services/storage';
import type {
  AnnotationStroke,
  AppStoredProgress,
  BookletCatalogItem,
  BookletData,
  BookletProgress,
  McqOption,
  PaperType,
  PdfTextNote,
} from './types/biology';
import { urlToBundledId } from './utils/bookletUrl';

const SplitPdfWorkspace = lazy(() =>
  import('./components/SplitPdfWorkspace').then((m) => ({ default: m.SplitPdfWorkspace }))
);

const PREINDEXED_CATALOG = bookletCatalogJson as BookletCatalogItem[];

function toCatalogItem(b: BookletData): BookletCatalogItem {
  return {
    id: b.id,
    title: b.title,
    topicNumber: b.topicNumber,
    level: b.level,
    paperType: b.paperType,
    paperLabel: b.paperLabel,
    subtitle: b.subtitle,
    pageCount: b.pageCount,
    sourceType: b.sourceType,
    url: b.url,
    msUrl: b.msUrl,
    erUrl: b.erUrl,
    addedAt: b.addedAt,
    qpStartPage: b.qpStartPage,
    qpEndPage: b.qpEndPage,
    msStartPage: b.msStartPage,
    msEndPage: b.msEndPage,
    erStartPage: b.erStartPage,
    erEndPage: b.erEndPage,
    sections: b.sections,
    questionCount: b.qpAnchors.length,
  };
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function parseWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<BookletData>
): Promise<BookletData[]> {
  if (items.length === 0) return [];
  const results: BookletData[] = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

export default function App() {
  const [stored, setStored] = useState<AppStoredProgress>(() => loadStoredProgress());
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [authConfigured, setAuthConfigured] = useState<boolean>(true);
  const [authStatusWarning, setAuthStatusWarning] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);

  const [catalog, setCatalog] = useState<BookletCatalogItem[]>(() => PREINDEXED_CATALOG);
  const [loadingLibrary, setLoadingLibrary] = useState<boolean>(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const [selectedPaper, setSelectedPaper] = useState<PaperType | null>(null);
  const [focusMode, setFocusMode] = useState<boolean>(false);

  const isOnline = useOnlineStatus();
  const [offlineMetaById, setOfflineMetaById] = useState<Record<string, OfflinePackMeta>>({});
  const [downloadProgressById, setDownloadProgressById] = useState<
    Record<string, OfflineDownloadProgress>
  >({});
  const [downloadErrorById, setDownloadErrorById] = useState<Record<string, string>>({});
  const [syncBadge, setSyncBadge] = useState<'idle' | 'synced'>('idle');

  const bookletDetailCacheRef = useRef<Map<string, BookletData>>(new Map());
  const [activeBooklet, setActiveBooklet] = useState<BookletData | null>(null);
  const [pdfProgress, setPdfProgress] = useState<PdfLoadProgress | null>(null);
  const [pdfReady, setPdfReady] = useState<boolean>(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openAttempt, setOpenAttempt] = useState<number>(0);

  const [activeAnnotationsByPage, setActiveAnnotationsByPage] = useState<
    Record<number, AnnotationStroke[]>
  >({});
  const [activeTextNotesByPage, setActiveTextNotesByPage] = useState<
    Record<number, PdfTextNote[]>
  >({});
  const activeAnnotationsRef = useRef<Record<number, AnnotationStroke[]>>({});
  const activeTextNotesRef = useRef<Record<number, PdfTextNote[]>>({});

  useEffect(() => {
    const root = document.documentElement;
    if (stored.theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [stored.theme]);

  useEffect(() => {
    let cancelled = false;
    migrateLegacyAnnotationsToIdb(loadStoredProgress()).then((migrated) => {
      if (!cancelled) {
        setStored(migrated);
      }
    });
    listOfflinePackMeta().then((list) => {
      if (cancelled) return;
      const map: Record<string, OfflinePackMeta> = {};
      for (const item of list) {
        map[item.bookletId] = item;
      }
      setOfflineMetaById(map);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    saveStoredProgress(stored);
  }, [stored]);

  useEffect(() => {
    if (!isOnline) return;
    if (!hasPendingOfflineSync()) return;
    saveStoredProgress(stored);
    markPendingOfflineSync(false);
    setSyncBadge('synced');
    const timer = window.setTimeout(() => setSyncBadge('idle'), 3200);
    return () => window.clearTimeout(timer);
  }, [isOnline, stored]);

  useEffect(() => {
    let cancelled = false;
    async function checkSession() {
      try {
        const resp = await fetch('/api/auth/status', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!resp.ok) {
          throw new Error(`Authentication API returned HTTP ${resp.status}.`);
        }
        const raw = await resp.text();
        const data = JSON.parse(raw) as {
          configured?: boolean;
          authenticated?: boolean;
          remembered?: boolean;
        };
        if (cancelled) return;
        setAuthStatusWarning(null);
        setAuthConfigured(Boolean(data.configured));
        const authed = Boolean(data.authenticated);
        setIsAuthenticated(authed);
        if (authed) {
          saveOfflineAuthEntitlement(Boolean(data.remembered));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          if (!navigator.onLine && hasOfflineAuthEntitlement()) {
            setAuthStatusWarning(null);
            setAuthConfigured(true);
            setIsAuthenticated(true);
          } else {
            setAuthConfigured(true);
            setIsAuthenticated(false);
            if (navigator.onLine) {
              setAuthStatusWarning(
                err instanceof Error
                  ? `Auth status check failed (${err.message}). Verify /api/auth routes and environment variables.`
                  : 'Auth status check failed. Verify /api/auth routes and environment variables.'
              );
            }
          }
        }
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    }
    checkSession();
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  // Hydrate catalog + silently prefetch heavy workspace modules once authenticated
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;

    void import('./components/SplitPdfWorkspace');
    void import('./services/pdfParser');

    async function initLibrary() {
      setLibraryError(null);
      try {
        const metaCache = loadCachedBundledBooklets();
        for (const cached of Object.values(metaCache)) {
          if (cached && cached.id && cached.pages?.length > 0) {
            bookletDetailCacheRef.current.set(cached.id, cached);
          }
        }

        const preindexedByUrl = new Set<string>();
        for (const b of PREINDEXED_CATALOG) {
          if (b.url) preindexedByUrl.add(b.url);
          if (b.msUrl) preindexedByUrl.add(b.msUrl);
          if (b.erUrl) preindexedByUrl.add(b.erUrl);
        }

        const missingUrls = bundledPdfUrls.filter((u) => !preindexedByUrl.has(u));
        let extraCatalog: BookletCatalogItem[] = [];

        if (missingUrls.length > 0) {
          setLoadingLibrary(true);
          const { parseBookletPdf, parseBookletTripletPdf } = await import('./services/pdfParser');
          const nextCache: Record<string, BookletData> = { ...metaCache };

          const tripletMap = new Map<string, { qpUrl?: string; msUrl?: string; erUrl?: string }>();
          const standaloneUrls: string[] = [];

          for (const u of missingUrls) {
            const tm = u.match(/^(\/assets\/biology\/(?:paper1|paper2)\/[^/]+)\/(1_Questions|2_Mark_Scheme|3_Examiner_Report)\.pdf$/i);
            if (tm) {
              const dir = tm[1];
              const kind = tm[2].toLowerCase();
              const entry = tripletMap.get(dir) ?? {};
              if (kind === '1_questions') entry.qpUrl = u;
              else if (kind === '2_mark_scheme') entry.msUrl = u;
              else if (kind === '3_examiner_report') entry.erUrl = u;
              tripletMap.set(dir, entry);
            } else {
              standaloneUrls.push(u);
            }
          }

          const tripletList = Array.from(tripletMap.values()).filter((t): t is { qpUrl: string; msUrl?: string; erUrl?: string } => Boolean(t.qpUrl));

          const parsedTriplets = await parseWithConcurrency(tripletList, 3, async (t) => {
            const id = urlToBundledId(t.qpUrl);
            const cached = metaCache[t.qpUrl];
            if (cached && cached.id === id && cached.qpAnchors && cached.pages?.length > 0) {
              return cached;
            }
            const parsed = await parseBookletTripletPdf(t, { id, sourceType: 'bundled' });
            nextCache[t.qpUrl] = parsed;
            return parsed;
          });

          const parsedStandalone = await parseWithConcurrency(standaloneUrls, 4, async (url) => {
            const id = urlToBundledId(url);
            const cached = metaCache[url];
            if (cached && cached.id === id && cached.qpAnchors && cached.pages?.length > 0) {
              return cached;
            }
            const parsed = await parseBookletPdf({ url }, { id, sourceType: 'bundled' });
            nextCache[url] = parsed;
            return parsed;
          });

          const newlyParsed = [...parsedTriplets, ...parsedStandalone];

          if (newlyParsed.length > 0) {
            saveCachedBundledBooklets(nextCache);
            for (const parsed of newlyParsed) {
              bookletDetailCacheRef.current.set(parsed.id, parsed);
            }
          }

          extraCatalog = newlyParsed.map(toCatalogItem);
        }

        if (cancelled) return;

        const all = [...PREINDEXED_CATALOG, ...extraCatalog];
        setCatalog(all);
        setStored((prev) => {
          const validActive =
            prev.activeBookletId !== null && all.some((b) => b.id === prev.activeBookletId);
          return {
            ...prev,
            activeBookletId: validActive ? prev.activeBookletId : null,
          };
        });
      } catch (err: unknown) {
        if (!cancelled) {
          setLibraryError(
            err instanceof Error ? err.message : 'Unable to load Biology 5090 PDF booklets.'
          );
        }
      } finally {
        if (!cancelled) setLoadingLibrary(false);
      }
    }

    initLibrary();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const activeCatalogItem = useMemo(
    () =>
      stored.activeBookletId
        ? catalog.find((b) => b.id === stored.activeBookletId) ?? null
        : null,
    [catalog, stored.activeBookletId]
  );

  // Load heavy annotations & text notes from IndexedDB for active booklet
  useEffect(() => {
    const activeId = stored.activeBookletId;
    if (!activeId) {
      activeAnnotationsRef.current = {};
      activeTextNotesRef.current = {};
      setActiveAnnotationsByPage({});
      setActiveTextNotesByPage({});
      return;
    }

    let cancelled = false;
    const legacyBp = stored.booklets[activeId];
    const seedAnn = legacyBp?.annotationsByPage ?? {};
    const seedNotes = legacyBp?.textNotesByPage ?? {};
    activeAnnotationsRef.current = seedAnn;
    activeTextNotesRef.current = seedNotes;
    setActiveAnnotationsByPage(seedAnn);
    setActiveTextNotesByPage(seedNotes);

    loadBookletAnnotationsFromIdb(activeId).then((idbData) => {
      if (cancelled) return;
      const mergedAnn =
        Object.keys(idbData.annotationsByPage).length > 0 ? idbData.annotationsByPage : seedAnn;
      const mergedNotes =
        Object.keys(idbData.textNotesByPage).length > 0 ? idbData.textNotesByPage : seedNotes;
      activeAnnotationsRef.current = mergedAnn;
      activeTextNotesRef.current = mergedNotes;
      setActiveAnnotationsByPage(mergedAnn);
      setActiveTextNotesByPage(mergedNotes);
    });

    return () => {
      cancelled = true;
    };
  }, [stored.activeBookletId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load booklet details + stream/preload PDF document in parallel with real % progress
  useEffect(() => {
    const activeId = stored.activeBookletId;
    if (!isAuthenticated || !activeId) {
      setActiveBooklet(null);
      setPdfProgress(null);
      setPdfReady(false);
      setOpenError(null);
      return;
    }

    let cancelled = false;
    let unsubscribeProgress: (() => void) | null = null;
    setOpenError(null);

    const cachedDetail = bookletDetailCacheRef.current.get(activeId) ?? null;
    setActiveBooklet(cachedDetail);

    async function loadSelectedBooklet(bookletId: string) {
      try {
        const startPdfSource = async (source?: string | ArrayBuffer) => {
          if (!source) {
            if (!cancelled) {
              setPdfProgress({ loadedBytes: 0, totalBytes: 0, percent: 100, ready: true });
              setPdfReady(true);
            }
            return;
          }

          const pdfMod = await import('./services/pdfParser');
          if (cancelled) return;

          const existingProg = pdfMod.getPdfLoadProgress(bookletId);
          setPdfProgress(
            existingProg ?? { loadedBytes: 0, totalBytes: 0, percent: 0, ready: false }
          );
          setPdfReady(Boolean(existingProg?.ready));

          unsubscribeProgress = pdfMod.subscribePdfLoadProgress(bookletId, (p) => {
            if (!cancelled) {
              setPdfProgress(p);
              if (p.ready) setPdfReady(true);
            }
          });

          await pdfMod.getCachedPdfDocument(bookletId, async () => source);
          if (!cancelled) {
            setPdfReady(true);
          }
        };

        // 1. Always prefer locally downloaded IndexedDB offline pack when available (instant & works 100% offline)
        const offlinePack = await getOfflinePack(bookletId);
        if (offlinePack && !cancelled) {
          bookletDetailCacheRef.current.set(bookletId, offlinePack.booklet);
          setActiveBooklet(offlinePack.booklet);
          await startPdfSource(offlinePack.pdfBuffer);
          return;
        }

        if (!navigator.onLine) {
          throw new Error(
            'You are offline and this topic has not been downloaded yet. Connect to the internet to download it for offline practice.'
          );
        }

        const metaPromise = (async (): Promise<BookletData> => {
          const cached = bookletDetailCacheRef.current.get(bookletId);
          if (cached) return cached;

          const token = getPdfAuthToken();
          const resp = await fetch(`/api/booklets/${encodeURIComponent(bookletId)}`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
          if (!resp.ok) {
            throw new Error(`Unable to load booklet metadata (${resp.status}).`);
          }
          const detail = (await resp.json()) as BookletData;
          bookletDetailCacheRef.current.set(bookletId, detail);
          if (!cancelled) {
            setActiveBooklet(detail);
          }
          return detail;
        })();

        const pdfUrlFromCatalog =
          activeCatalogItem?.url ?? cachedDetail?.url ?? undefined;

        if (pdfUrlFromCatalog) {
          await Promise.all([metaPromise, startPdfSource(pdfUrlFromCatalog)]);
        } else {
          const detail = await metaPromise;
          if (!cancelled) {
            await startPdfSource(detail.url);
          }
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setOpenError(
            err instanceof Error ? err.message : 'Unable to open PDF booklet. Please try again.'
          );
        }
      }
    }

    loadSelectedBooklet(activeId);

    return () => {
      cancelled = true;
      if (unsubscribeProgress) unsubscribeProgress();
    };
  }, [isAuthenticated, stored.activeBookletId, activeCatalogItem?.url, openAttempt]);

  // Keyboard shortcuts for Full Focus Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
        return;
      }
      if (
        (e.key === 'f' || e.key === 'F') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        activeBooklet &&
        pdfReady
      ) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        setFocusMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode, activeBooklet, pdfReady]);

  const activeProgress = useMemo(() => {
    if (!activeBooklet) return createEmptyBookletProgress();
    const base = getBookletProgress(stored, activeBooklet.id, activeBooklet.paperType);
    return {
      ...base,
      annotationsByPage: activeAnnotationsByPage,
      textNotesByPage: activeTextNotesByPage,
    };
  }, [stored, activeBooklet, activeAnnotationsByPage, activeTextNotesByPage]);

  const isBookletOpenAndReady = Boolean(activeBooklet && (!activeBooklet.url || pdfReady));
  const isOpeningBooklet = Boolean(stored.activeBookletId && !isBookletOpenAndReady);

  const handleSelectBooklet = (id: string | null) => {
    if (id === null) {
      setFocusMode(false);
    }
    setStored((prev) => ({ ...prev, activeBookletId: id }));
  };

  const markLocalProgressUpdated = () => {
    if (!navigator.onLine) {
      markPendingOfflineSync(true);
    }
  };

  const handleSavePageAnnotations = (pageNumber: number, strokes: AnnotationStroke[]) => {
    if (!activeBooklet) return;
    const nextAnn = { ...activeAnnotationsRef.current };
    if (strokes.length === 0) {
      delete nextAnn[pageNumber];
    } else {
      nextAnn[pageNumber] = strokes;
    }
    activeAnnotationsRef.current = nextAnn;
    setActiveAnnotationsByPage(nextAnn);

    const curNotes = activeTextNotesRef.current;
    void saveBookletAnnotationsToIdb(activeBooklet.id, nextAnn, curNotes);
    const summary = computeAnnotatedPagesMap(nextAnn, curNotes);
    setStored((prev) => updateAnnotatedPagesSummary(prev, activeBooklet.id, summary));
    markLocalProgressUpdated();
  };

  const handleSavePageTextNotes = (pageNumber: number, notes: PdfTextNote[]) => {
    if (!activeBooklet) return;
    const nextNotes = { ...activeTextNotesRef.current };
    if (notes.length === 0) {
      delete nextNotes[pageNumber];
    } else {
      nextNotes[pageNumber] = notes;
    }
    activeTextNotesRef.current = nextNotes;
    setActiveTextNotesByPage(nextNotes);

    const curAnn = activeAnnotationsRef.current;
    void saveBookletAnnotationsToIdb(activeBooklet.id, curAnn, nextNotes);
    const summary = computeAnnotatedPagesMap(curAnn, nextNotes);
    setStored((prev) => updateAnnotatedPagesSummary(prev, activeBooklet.id, summary));
    markLocalProgressUpdated();
  };

  const handleSelectMcqOption = (questionIndex: number, option: McqOption) => {
    if (!activeBooklet) return;
    const key = activeBooklet.answerKeys[questionIndex];
    const isCorrect = key ? key === option : false;
    setStored((prev) =>
      recordMcqSelection(prev, activeBooklet.id, questionIndex, option, isCorrect)
    );
    markLocalProgressUpdated();
  };

  const handleToggleFlagQuestion = (questionIndex: number) => {
    if (!activeBooklet) return;
    setStored((prev) => toggleFlaggedQuestion(prev, activeBooklet.id, questionIndex));
    markLocalProgressUpdated();
  };

  const handleToggleFlaggedPage = (pageNumber: number) => {
    if (!activeBooklet) return;
    setStored((prev) => toggleFlaggedPage(prev, activeBooklet.id, pageNumber));
    markLocalProgressUpdated();
  };

  const handleResetAllMcq = () => {
    if (!activeBooklet) return;
    setStored((prev) => {
      const bp = getBookletProgress(prev, activeBooklet.id);
      return {
        ...prev,
        booklets: {
          ...prev.booklets,
          [activeBooklet.id]: {
            ...bp,
            mcqSelections: {},
          },
        },
      };
    });
    markLocalProgressUpdated();
  };

  const handleUpdateBookletProgress = (
    patch: Partial<
      Pick<
        BookletProgress,
        | 'autoSync'
        | 'pageOffset'
        | 'lastQpPage'
        | 'splitPercent'
        | 'splitCustomized'
        | 'liveCheck'
        | 'elapsedSeconds'
        | 'completed'
        | 'completedAt'
      >
    >
  ) => {
    if (!activeBooklet) return;
    setStored((prev) => {
      const bp = getBookletProgress(prev, activeBooklet.id, activeBooklet.paperType);
      return {
        ...prev,
        booklets: {
          ...prev.booklets,
          [activeBooklet.id]: {
            ...bp,
            ...patch,
          },
        },
      };
    });
    if ('completed' in patch) {
      markLocalProgressUpdated();
    }
  };

  const handleDownloadOffline = async (item: BookletCatalogItem) => {
    if (downloadProgressById[item.id]) return;
    setDownloadErrorById((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setDownloadProgressById((prev) => ({
      ...prev,
      [item.id]: { bookletId: item.id, percent: 2, loadedBytes: 0, totalBytes: 0 },
    }));

    try {
      const meta = await downloadBookletForOffline(item, (prog) => {
        setDownloadProgressById((prev) => ({ ...prev, [item.id]: prog }));
      });
      setOfflineMetaById((prev) => ({ ...prev, [item.id]: meta }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Download failed.';
      setDownloadErrorById((prev) => ({ ...prev, [item.id]: msg }));
    } finally {
      setDownloadProgressById((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleRemoveOffline = async (bookletId: string) => {
    await removeBookletOffline(bookletId);
    setOfflineMetaById((prev) => {
      const next = { ...prev };
      delete next[bookletId];
      return next;
    });
  };

  const handleAuthenticated = (token: string | null, rememberMe: boolean) => {
    setPdfAuthToken(token);
    saveOfflineAuthEntitlement(rememberMe);
    setAuthConfigured(true);
    setIsAuthenticated(true);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest',
        },
      });
    } catch {
      // ignore network failures on lock
    }
    clearOfflineAuthEntitlement();
    setPdfAuthToken(null);
    setFocusMode(false);
    setStored((prev) => ({ ...prev, activeBookletId: null }));
    try {
      const pdfMod = await import('./services/pdfParser');
      pdfMod.clearAllCachedPdfDocuments();
    } catch {
      // ignore if pdfParser was not loaded yet
    }
    setIsAuthenticated(false);
  };

  const headerBooklet = activeBooklet ?? activeCatalogItem;
  const hideHeaderInFocus = Boolean(focusMode && isBookletOpenAndReady);

  const loadingPercent = useMemo(() => {
    if (!isOpeningBooklet) return 100;
    if (pdfProgress && pdfProgress.percent !== null) {
      return Math.min(99, Math.max(activeBooklet ? 8 : 3, pdfProgress.percent));
    }
    return activeBooklet ? 12 : 5;
  }, [isOpeningBooklet, pdfProgress, activeBooklet]);

  if (authChecking) {
    return (
      <div className="h-[100dvh] flex flex-col items-center justify-center gap-3 bg-[#F3EFE2] dark:bg-[#09130F] text-[#10281E] dark:text-[#F4F2EA]">
        <Loader2 className="w-7 h-7 animate-spin text-[#18794E] dark:text-emerald-400" />
        <p className="text-xs font-medium text-[#556259] dark:text-[#98A89D]">
          Checking session...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <AccessGateScreen
        configured={authConfigured}
        statusWarning={authStatusWarning}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col bg-[#F3EFE2] dark:bg-[#09130F] text-[#10281E] dark:text-[#F4F2EA] overflow-hidden">
      {/* Crisp Studio Header (Hidden in Full Focus Mode) */}
      {!hideHeaderInFocus && (
        <header className="shrink-0 h-14 px-4 sm:px-6 border-b border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {stored.activeBookletId ? (
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectBooklet(null)}
                  title="Back to Biology Topicals Studio"
                  className="shrink-0"
                >
                  <img
                    src="/assets/aistudio/811534214_18115808767801180_6611378217478419856_n_f27c881c.jpeg"
                    alt="Bio O Clock — Biology Topicals Studio Logo"
                    className="w-8 h-8 rounded-full object-cover border border-[#DED9C6] dark:border-[#243D30] bg-[#F7F6F0]"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectBooklet(null)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] hover:border-[#18794E] dark:hover:border-emerald-500 text-xs font-medium text-[#10281E] dark:text-[#F4F2EA] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                  <span>Library</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSelectedPaper(null);
                }}
                className="flex items-center gap-2.5 shrink-0 text-left"
              >
                <img
                  src="/assets/aistudio/811534214_18115808767801180_6611378217478419856_n_f27c881c.jpeg"
                  alt="Bio O Clock — Biology Topicals Studio Logo"
                  className="w-9 h-9 rounded-full object-cover border border-[#DED9C6] dark:border-[#243D30] bg-[#F7F6F0] shrink-0"
                />
                <span className="font-display text-base font-bold tracking-tight text-[#10281E] dark:text-[#F4F2EA] whitespace-nowrap">
                  Biology Topicals Studio
                </span>
              </button>
            )}

            {headerBooklet && (
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <span className="font-mono font-semibold text-[#18794E] dark:text-emerald-400 whitespace-nowrap">
                  5090 · {headerBooklet.paperType === 'paper1' ? 'P1' : 'P2'}
                  {headerBooklet.topicNumber ? ` · T${headerBooklet.topicNumber}` : ''}
                </span>
                <span aria-hidden="true" className="text-[#C8C2AD] dark:text-[#2A4738] hidden sm:inline">
                  /
                </span>
                <span className="hidden sm:inline font-medium text-[#10281E] dark:text-[#E8E4D5] truncate max-w-[260px] lg:max-w-[440px]">
                  {headerBooklet.title}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isOnline ? (
              <span
                title="Offline Mode — downloaded topics and local progress work without internet"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/90 dark:bg-amber-950/40 text-[11px] font-mono font-medium text-amber-800 dark:text-amber-300 whitespace-nowrap"
              >
                <WifiOff className="w-3 h-3 shrink-0" />
                <span className="hidden md:inline">Offline Mode</span>
              </span>
            ) : (
              <span
                title={
                  syncBadge === 'synced'
                    ? 'Offline study progress synced locally'
                    : 'Connected online'
                }
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2]/80 dark:bg-[#16271E] text-[11px] font-mono font-medium text-[#18794E] dark:text-emerald-400 whitespace-nowrap"
              >
                <Wifi className="w-3 h-3 shrink-0" />
                <span className="hidden md:inline">
                  {syncBadge === 'synced' ? 'Synced' : 'Online'}
                </span>
              </span>
            )}

            <PWAInstallButton />

            {isBookletOpenAndReady && (
              <button
                type="button"
                onClick={() => setFocusMode(true)}
                title="Hide header for Full Focus Mode (Shortcut: F)"
                className="px-2.5 py-1.5 rounded-lg border border-[#DED9C6] dark:border-[#243D30] hover:border-[#18794E] dark:hover:border-emerald-500 hover:bg-[#F3EFE2] dark:hover:bg-[#16271E] text-[#10281E] dark:text-[#F4F2EA] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                <span className="hidden sm:inline">Focus</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setStored((prev) => ({
                  ...prev,
                  theme: prev.theme === 'dark' ? 'light' : 'dark',
                }))
              }
              aria-label={stored.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="p-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E] hover:text-[#10281E] dark:hover:text-[#F4F2EA] transition-colors"
            >
              {stored.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              title="Lock & sign out"
              className="px-2.5 py-1.5 rounded-lg border border-[#DED9C6] dark:border-[#243D30] text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E] hover:text-[#10281E] dark:hover:text-[#F4F2EA] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          </div>
        </header>
      )}

      {/* Main View: Home Screen, Booklet Loading Progress, OR Active Split PDF Workspace */}
      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {loadingLibrary ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <Loader2 className="w-7 h-7 animate-spin text-[#18794E] dark:text-emerald-400" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-[#10281E] dark:text-[#F4F2EA]">
                Loading Biology Topicals Studio
              </p>
              <p className="text-xs text-[#556259] dark:text-[#98A89D]">
                Indexing booklets, option coordinates, mark schemes, and examiner commentary...
              </p>
            </div>
          </div>
        ) : libraryError ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full rounded-xl border border-red-200 dark:border-red-900 bg-[#FBF9F2] dark:bg-[#101E17] p-6 space-y-3">
              <div className="flex items-center gap-2 text-[#DC2626] dark:text-red-400 font-semibold text-sm">
                <AlertCircle className="w-5 h-5" />
                <span>Could not initialize PDF library</span>
              </div>
              <p className="text-xs text-[#556259] dark:text-[#98A89D]">{libraryError}</p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold transition-colors"
              >
                Retry
              </button>
            </div>
          </div>
        ) : !stored.activeBookletId ? (
          <StartScreen
            booklets={catalog}
            progressByBooklet={stored.booklets}
            selectedPaper={selectedPaper}
            isOnline={isOnline}
            offlineMetaById={offlineMetaById}
            downloadProgressById={downloadProgressById}
            downloadErrorById={downloadErrorById}
            onChangePaper={setSelectedPaper}
            onSelectBooklet={(id) => handleSelectBooklet(id)}
            onDownloadOffline={(item) => void handleDownloadOffline(item)}
            onRemoveOffline={(id) => void handleRemoveOffline(id)}
          />
        ) : isOpeningBooklet ? (
          <div className="flex-1 flex items-center justify-center p-6">
            <div className="max-w-md w-full rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-6 sm:p-7 shadow-sm space-y-5">
              {openError ? (
                <>
                  <div className="flex items-center gap-2 text-[#DC2626] dark:text-red-400 font-semibold text-sm">
                    <AlertCircle className="w-5 h-5 shrink-0" />
                    <span>Could not load PDF booklet</span>
                  </div>
                  <p className="text-xs text-[#556259] dark:text-[#98A89D] leading-relaxed">
                    {openError}
                  </p>
                  <div className="flex items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setOpenAttempt((n) => n + 1)}
                      className="px-4 py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectBooklet(null)}
                      className="px-4 py-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-xs font-medium text-[#10281E] dark:text-[#F4F2EA] hover:border-[#18794E] transition-colors"
                    >
                      Back to Library
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <p className="text-[11px] font-mono font-semibold uppercase tracking-wider text-[#18794E] dark:text-emerald-400">
                        O Level Biology 5090
                        {headerBooklet?.paperType === 'paper1' ? ' · Paper 1' : ' · Paper 2'}
                      </p>
                      <h2 className="font-display text-lg font-bold text-[#10281E] dark:text-[#F4F2EA] leading-snug">
                        {headerBooklet?.title ?? 'Opening Booklet'}
                      </h2>
                    </div>
                    <span className="font-mono text-2xl font-bold text-[#18794E] dark:text-emerald-400 tabular-nums shrink-0">
                      {loadingPercent}%
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={loadingPercent}
                      className="w-full h-2.5 rounded-full bg-[#ECE7D4] dark:bg-[#1A2D23] overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-[#18794E] dark:bg-emerald-500 transition-[width] duration-150 ease-out"
                        style={{ width: `${loadingPercent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 animate-spin text-[#18794E] dark:text-emerald-400" />
                        <span>
                          {pdfProgress && pdfProgress.loadedBytes > 0
                            ? 'Downloading PDF pages...'
                            : !activeBooklet
                              ? 'Preparing questions & mark scheme...'
                              : 'Opening PDF stream...'}
                        </span>
                      </span>
                      <span>
                        {pdfProgress && pdfProgress.totalBytes > 0
                          ? `${formatMegabytes(pdfProgress.loadedBytes)} / ${formatMegabytes(pdfProgress.totalBytes)}`
                          : pdfProgress && pdfProgress.loadedBytes > 0
                            ? `${formatMegabytes(pdfProgress.loadedBytes)}`
                            : headerBooklet
                              ? `${headerBooklet.pageCount} pages`
                              : ''}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        ) : activeBooklet ? (
          <Suspense
            fallback={
              <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
                <Loader2 className="w-7 h-7 animate-spin text-[#18794E] dark:text-emerald-400" />
                <p className="text-xs font-medium text-[#556259] dark:text-[#98A89D]">
                  Opening practice workspace...
                </p>
              </div>
            }
          >
            <SplitPdfWorkspace
              booklet={activeBooklet}
              progress={activeProgress}
              darkPaper={stored.pdfInvertPaper}
              focusMode={focusMode}
              pdfLoadProgress={pdfProgress}
              onToggleDarkPaper={() =>
                setStored((prev) => ({
                  ...prev,
                  pdfInvertPaper: !prev.pdfInvertPaper,
                }))
              }
              onToggleFocusMode={() => setFocusMode((f) => !f)}
              onBackToLibrary={() => handleSelectBooklet(null)}
              onSavePageAnnotations={handleSavePageAnnotations}
              onSavePageTextNotes={handleSavePageTextNotes}
              onSelectMcqOption={handleSelectMcqOption}
              onToggleFlagQuestion={handleToggleFlagQuestion}
              onToggleFlaggedPage={handleToggleFlaggedPage}
              onResetAllMcq={handleResetAllMcq}
              onUpdateBookletProgress={handleUpdateBookletProgress}
            />
          </Suspense>
        ) : null}
      </main>

      {/* Subtle Studio Footer (Hidden in Full Focus Mode) */}
      {!hideHeaderInFocus && (
        <footer className="shrink-0 px-4 py-1.5 border-t border-[#DED9C6]/80 dark:border-[#1E3328] bg-[#FBF9F2]/90 dark:bg-[#101E17]/90 text-center text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">
          Developed by Kamran · Cambridge O Level Biology (5090) · 2016–2026
        </footer>
      )}
    </div>
  );
}
