import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eraser,
  GripHorizontal,
  GripVertical,
  Hand,
  Highlighter,
  Link2,
  Link2Off,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  Pause,
  PenTool,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Rows2,
  Square,
  Sun,
  Trash2,
  Trophy,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnnotationCanvas } from './AnnotationCanvas';
import { BubbleSheetPanel } from './BubbleSheetPanel';
import { PdfPageView } from './PdfPageView';
import type { PdfLoadProgress } from '../services/pdfParser';
import type {
  AnnotationStroke,
  AnnotationTool,
  BookletData,
  BookletProgress,
  McqOption,
  Paper1RightTab,
  Paper2RightTab,
  PdfAnchor,
  PdfTextNote,
} from '../types/biology';

interface SplitPdfWorkspaceProps {
  booklet: BookletData;
  progress: BookletProgress;
  darkPaper: boolean;
  focusMode?: boolean;
  pdfLoadProgress?: PdfLoadProgress | null;
  onToggleDarkPaper: () => void;
  onToggleFocusMode?: () => void;
  onBackToLibrary?: () => void;
  onSavePageAnnotations: (pageNumber: number, strokes: AnnotationStroke[]) => void;
  onSavePageTextNotes: (pageNumber: number, notes: PdfTextNote[]) => void;
  onSelectMcqOption: (questionIndex: number, option: McqOption) => void;
  onToggleFlagQuestion: (questionIndex: number) => void;
  onToggleFlaggedPage: (pageNumber: number) => void;
  onResetAllMcq: () => void;
  onUpdateBookletProgress: (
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
  ) => void;
}

const PEN_COLORS = [
  { label: 'Ink Charcoal', value: '#18181B' },
  { label: 'Cobalt Blue', value: '#2563eb' },
  { label: 'Crimson Red', value: '#DC2626' },
  { label: 'Sage Green', value: '#16A34A' },
  { label: 'Amber Highlight', value: '#eab308' },
  { label: 'Violet', value: '#7c3aed' },
];

const STROKE_SIZES = [
  { label: 'Fine', value: 2.2 },
  { label: 'Med', value: 4.2 },
  { label: 'Bold', value: 7.5 },
];

interface HistoryEntry {
  pageNumber: number;
  prevStrokes: AnnotationStroke[];
  nextStrokes: AnnotationStroke[];
}

function formatTimer(totalSec: number): string {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getElementScrollTop(
  container: HTMLElement,
  selector: string,
  yRatio = 0,
  topPadding = 10
): number | null {
  const el = container.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const cRect = container.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  const topInScroll = container.scrollTop + (eRect.top - cRect.top);
  return Math.max(0, topInScroll + yRatio * eRect.height - topPadding);
}

export const SplitPdfWorkspace: React.FC<SplitPdfWorkspaceProps> = ({
  booklet,
  progress,
  darkPaper,
  focusMode = false,
  pdfLoadProgress = null,
  onToggleDarkPaper,
  onToggleFocusMode,
  onBackToLibrary,
  onSavePageAnnotations,
  onSavePageTextNotes,
  onSelectMcqOption,
  onToggleFlagQuestion,
  onToggleFlaggedPage,
  onResetAllMcq,
  onUpdateBookletProgress,
}) => {
  const isPaper1 = booklet.paperType === 'paper1';

  // Left pane state
  const [tool, setTool] = useState<AnnotationTool>(isPaper1 ? 'pan' : 'pen');
  const [color, setColor] = useState<string>(PEN_COLORS[1].value);
  const [strokeSize, setStrokeSize] = useState<number>(STROKE_SIZES[1].value);
  const [stylePopoverOpen, setStylePopoverOpen] = useState<boolean>(false);
  const [leftZoom, setLeftZoom] = useState<number>(1);
  const [leftFitWidth, setLeftFitWidth] = useState<boolean>(true);
  const [leftContainerW, setLeftContainerW] = useState<number>(() =>
    typeof window !== 'undefined'
      ? window.innerWidth < 640
        ? Math.max(200, window.innerWidth - 22)
        : Math.max(240, Math.min(860, Math.round(window.innerWidth * (isPaper1 ? 0.68 : 0.48))))
      : 620
  );

  // Right pane state
  const [rightTab, setRightTab] = useState<Paper1RightTab | Paper2RightTab>(
    isPaper1 ? 'bubble_sheet' : 'mark_scheme'
  );
  const [rightZoom, setRightZoom] = useState<number>(1);
  const [rightFitWidth, setRightFitWidth] = useState<boolean>(true);
  const [rightContainerW, setRightContainerW] = useState<number>(() =>
    typeof window !== 'undefined'
      ? window.innerWidth < 640
        ? Math.max(200, window.innerWidth - 22)
        : Math.max(240, Math.min(580, Math.round(window.innerWidth * 0.44)))
      : 580
  );

  // Paper 1 & Paper 2 completion modals & auto-advance timers
  const [resultModalOpen, setResultModalOpen] = useState<boolean>(false);
  const [p2CompleteModalOpen, setP2CompleteModalOpen] = useState<boolean>(false);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const resultTimerRef = useRef<number | null>(null);

  // Study timer for Paper 1
  const [timerRunning, setTimerRunning] = useState<boolean>(false);
  const [timerSeconds, setTimerSeconds] = useState<number>(progress.elapsedSeconds ?? 0);
  const timerSecRef = useRef<number>(timerSeconds);
  timerSecRef.current = timerSeconds;

  const defaultSplitPercent = isPaper1 ? 71 : 52;
  const resolvedSplitPercent = progress.splitCustomized
    ? (progress.splitPercent ?? defaultSplitPercent)
    : defaultSplitPercent;

  // Draggable split divider & responsive layout state
  type WorkspaceLayoutMode = 'side_by_side' | 'stacked' | 'single';
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [draggingSplit, setDraggingSplit] = useState<boolean>(false);
  const [localSplitPercent, setLocalSplitPercent] = useState<number>(resolvedSplitPercent);
  const localSplitPercentRef = useRef<number>(localSplitPercent);
  localSplitPercentRef.current = localSplitPercent;

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [layoutMode, setLayoutMode] = useState<WorkspaceLayoutMode>(() =>
    typeof window !== 'undefined' && window.innerWidth < 640 ? 'stacked' : 'side_by_side'
  );
  const hasUserPickedLayoutRef = useRef<boolean>(false);
  const effectiveLayout: WorkspaceLayoutMode =
    viewportWidth >= 1024 ? 'side_by_side' : layoutMode;

  const leftZoomRef = useRef<number>(leftZoom);
  leftZoomRef.current = leftZoom;
  const rightZoomRef = useRef<number>(rightZoom);
  rightZoomRef.current = rightZoom;

  // Mobile pane switcher (when effectiveLayout === 'single')
  const [mobilePane, setMobilePane] = useState<'qp' | 'right'>('qp');

  // Scroll & Sync tracking
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const [currentQpPage, setCurrentQpPage] = useState<number>(booklet.qpStartPage);
  const [activeAnchor, setActiveAnchor] = useState<PdfAnchor | null>(
    booklet.qpAnchors[0] ?? null
  );
  const [qpScrollNonce, setQpScrollNonce] = useState<number>(0);
  const [syncTarget, setSyncTarget] = useState<{
    pageNumber: number;
    yRatio: number;
    label: string;
  } | null>(null);

  const lastSyncedKeyRef = useRef<string>('');
  const lastQpAnchorIdxRef = useRef<number | null>(booklet.qpAnchors[0]?.questionIndex ?? null);
  const focusPosRef = useRef<number>(booklet.qpStartPage);
  const pendingRightJumpRef = useRef<PdfAnchor | null>(null);
  const rafRef = useRef<number | null>(null);

  // Undo/Redo stacks across pages
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    setLocalSplitPercent(resolvedSplitPercent);
  }, [resolvedSplitPercent, booklet.id]);

  useEffect(() => {
    setTimerSeconds(progress.elapsedSeconds ?? 0);
  }, [booklet.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Timer tick & periodic persistence
  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setTimerSeconds((prev) => {
        const next = prev + 1;
        if (next % 5 === 0) {
          onUpdateBookletProgress({ elapsedSeconds: next });
        }
        return next;
      });
    }, 1000);
    return () => {
      window.clearInterval(id);
      onUpdateBookletProgress({ elapsedSeconds: timerSecRef.current });
    };
  }, [timerRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearMcqTimers = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (resultTimerRef.current !== null) {
      window.clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearMcqTimers, [clearMcqTimers]);

  // Reset tool, tabs, undo/redo & open QP at cover page when booklet changes
  useEffect(() => {
    clearMcqTimers();
    setResultModalOpen(false);
    setP2CompleteModalOpen(false);
    setUndoStack([]);
    setRedoStack([]);
    setStylePopoverOpen(false);
    setTimerRunning(false);
    lastSyncedKeyRef.current = '';
    setTool(booklet.paperType === 'paper1' ? 'pan' : 'pen');
    setRightTab(booklet.paperType === 'paper1' ? 'bubble_sheet' : 'mark_scheme');

    const initialPage = booklet.qpStartPage;
    setCurrentQpPage(initialPage);
    focusPosRef.current = initialPage;
    pendingRightJumpRef.current = null;
    setActiveAnchor(booklet.qpAnchors[0] ?? null);
    lastQpAnchorIdxRef.current = booklet.qpAnchors[0]?.questionIndex ?? null;
    setQpScrollNonce(0);

    requestAnimationFrame(() => {
      const container = leftScrollRef.current;
      if (!container) return;
      container.scrollTo({ top: 0, behavior: 'auto' });
    });
  }, [booklet.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track viewport width for tablet & mobile dual-pane defaults
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setViewportWidth(w);
      if (!hasUserPickedLayoutRef.current) {
        setLayoutMode(w < 640 ? 'stacked' : 'side_by_side');
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Observe pane widths for responsive PDF page sizing
  useEffect(() => {
    const lEl = leftScrollRef.current;
    const rEl = rightScrollRef.current;
    const updateWidths = () => {
      if (lEl && lEl.clientWidth > 80) {
        const pad = lEl.clientWidth < 420 ? 22 : 40;
        const usable = Math.max(140, lEl.clientWidth - pad);
        setLeftContainerW(leftFitWidth ? usable : Math.min(720, usable));
      }
      if (rEl && rEl.clientWidth > 80) {
        const pad = rEl.clientWidth < 420 ? 22 : 40;
        const usable = Math.max(140, rEl.clientWidth - pad);
        setRightContainerW(rightFitWidth ? usable : Math.min(720, usable));
      }
    };
    updateWidths();
    const ro = new ResizeObserver(updateWidths);
    if (lEl) ro.observe(lEl);
    if (rEl) ro.observe(rEl);
    return () => ro.disconnect();
  }, [effectiveLayout, mobilePane, leftFitWidth, rightFitWidth, rightTab, localSplitPercent]);

  // Touchpad & two-finger touch pinch-to-zoom isolation per PDF pane
  useEffect(() => {
    const lEl = leftScrollRef.current;
    const rEl = rightScrollRef.current;

    const attachPinchZoom = (
      el: HTMLDivElement | null,
      setZoom: React.Dispatch<React.SetStateAction<number>>,
      zoomRef: React.RefObject<number>
    ) => {
      if (!el) return undefined;
      const onWheel = (e: WheelEvent) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          const factor = Math.exp(-e.deltaY * 0.008);
          setZoom((z) => Math.max(0.5, Math.min(2.5, +(z * factor).toFixed(3))));
        }
      };
      const preventGesture = (e: Event) => {
        e.preventDefault();
      };

      let startDist = 0;
      let startZoom = 1;
      const getTouchDist = (t: TouchList) =>
        Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 2) {
          startDist = getTouchDist(e.touches);
          startZoom = zoomRef.current;
        }
      };
      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length === 2 && startDist > 0) {
          e.preventDefault();
          const dist = getTouchDist(e.touches);
          const next = Math.max(0.5, Math.min(2.5, +(startZoom * (dist / startDist)).toFixed(3)));
          setZoom(next);
        }
      };
      const onTouchEnd = (e: TouchEvent) => {
        if (e.touches.length < 2) {
          startDist = 0;
        }
      };

      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('gesturestart', preventGesture, { passive: false });
      el.addEventListener('gesturechange', preventGesture, { passive: false });
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', onTouchEnd, { passive: true });
      el.addEventListener('touchcancel', onTouchEnd, { passive: true });
      return () => {
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('gesturestart', preventGesture);
        el.removeEventListener('gesturechange', preventGesture);
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
      };
    };

    const containerEl = splitContainerRef.current;
    const preventContainerZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    containerEl?.addEventListener('wheel', preventContainerZoom, { passive: false });

    const cleanupLeft = attachPinchZoom(lEl, setLeftZoom, leftZoomRef);
    const cleanupRight = attachPinchZoom(rEl, setRightZoom, rightZoomRef);
    return () => {
      containerEl?.removeEventListener('wheel', preventContainerZoom);
      cleanupLeft?.();
      cleanupRight?.();
    };
  }, [effectiveLayout, mobilePane, rightTab, booklet.id]);

  // Draggable split divider pointer handlers (horizontal or vertical)
  useEffect(() => {
    if (!draggingSplit) return;

    const handleMove = (e: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (effectiveLayout === 'stacked') {
        if (rect.height <= 0) return;
        const rawPct = ((e.clientY - rect.top) / rect.height) * 100;
        const clamped = Math.round(Math.max(25, Math.min(75, rawPct)) * 10) / 10;
        setLocalSplitPercent(clamped);
      } else {
        if (rect.width <= 0) return;
        const rawPct = ((e.clientX - rect.left) / rect.width) * 100;
        const clamped = Math.round(Math.max(25, Math.min(75, rawPct)) * 10) / 10;
        setLocalSplitPercent(clamped);
      }
    };

    const handleUp = () => {
      setDraggingSplit(false);
      onUpdateBookletProgress({
        splitPercent: localSplitPercentRef.current,
        splitCustomized: true,
      });
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [draggingSplit, effectiveLayout, onUpdateBookletProgress]);

  const qpPages = useMemo(
    () =>
      booklet.pages.filter(
        (p) => p.pageNumber >= booklet.qpStartPage && p.pageNumber <= booklet.qpEndPage
      ),
    [booklet.pages, booklet.qpStartPage, booklet.qpEndPage]
  );

  const rightPdfPages = useMemo(() => {
    if (rightTab === 'examiner_report') {
      if (booklet.erPages && booklet.erPages.length > 0) {
        return booklet.erPages;
      }
      if (booklet.erStartPage && booklet.erEndPage) {
        return booklet.pages.filter(
          (p) => p.pageNumber >= booklet.erStartPage! && p.pageNumber <= booklet.erEndPage!
        );
      }
      return booklet.pages;
    }
    if (rightTab === 'mark_scheme') {
      if (booklet.msPages && booklet.msPages.length > 0) {
        return booklet.msPages;
      }
      return booklet.pages.filter(
        (p) => p.pageNumber >= booklet.msStartPage && p.pageNumber <= booklet.msEndPage
      );
    }
    return [];
  }, [booklet, rightTab]);

  const scrollRightPaneToTarget = useCallback(
    (qpPage: number, qpAnchor: PdfAnchor | null, force = false, overrideFocusPos?: number) => {
      if (rightTab === 'bubble_sheet') return;
      if (!progress.autoSync && !force) return;
      if (rightPdfPages.length === 0) return;

      const rightMin = rightPdfPages[0].pageNumber;
      const rightMax = rightPdfPages[rightPdfPages.length - 1].pageNumber;
      const anchorList =
        rightTab === 'mark_scheme' ? booklet.msAnchors : booklet.erAnchors;

      let highlightPage = rightMin;
      let highlightYRatio = 0;
      let scrollTargetPage = rightMin;
      let scrollTargetYRatio = 0;
      let targetLabel = `Page ${rightMin}`;

      if (qpAnchor && anchorList.length > 0) {
        let matchedIdx = anchorList.findIndex(
          (a) => a.questionIndex === qpAnchor.questionIndex
        );
        let isNearest = false;
        if (matchedIdx < 0) {
          isNearest = true;
          for (let i = anchorList.length - 1; i >= 0; i--) {
            if (anchorList[i].questionIndex <= qpAnchor.questionIndex) {
              matchedIdx = i;
              break;
            }
          }
          if (matchedIdx < 0) matchedIdx = 0;
        }

        const matched = anchorList[matchedIdx];
        if (matched) {
          highlightPage = Math.max(
            rightMin,
            Math.min(rightMax, matched.pageNumber + progress.pageOffset)
          );
          highlightYRatio = progress.pageOffset === 0 ? matched.yRatio : 0;
          scrollTargetPage = highlightPage;
          scrollTargetYRatio = highlightYRatio;
          targetLabel = isNearest
            ? `Nearest: Q${matched.questionIndex}`
            : `Q${matched.questionIndex}`;

          // Intra-question proportional tracking for tall / multi-page Paper 2 mark schemes
          if (!isNearest && progress.pageOffset === 0 && rightTab === 'mark_scheme') {
            const qpIdx = booklet.qpAnchors.findIndex(
              (a) => a.questionIndex === qpAnchor.questionIndex
            );
            const nextQp =
              qpIdx >= 0 && qpIdx + 1 < booklet.qpAnchors.length
                ? booklet.qpAnchors[qpIdx + 1]
                : null;
            const nextRight =
              matchedIdx + 1 < anchorList.length ? anchorList[matchedIdx + 1] : null;

            const qpStartPos = qpAnchor.pageNumber + qpAnchor.yRatio;
            const qpEndPos = nextQp
              ? nextQp.pageNumber + nextQp.yRatio
              : booklet.qpEndPage + 0.92;
            const qpSpan = Math.max(0.05, qpEndPos - qpStartPos);
            const effFocusPos = overrideFocusPos ?? focusPosRef.current;
            const t = Math.max(0, Math.min(1, (effFocusPos - qpStartPos) / qpSpan));

            const rightStartPos = matched.pageNumber + matched.yRatio;
            const rightEndPos = nextRight
              ? nextRight.pageNumber + nextRight.yRatio
              : rightMax + 0.85;
            const rightSpan = Math.max(0, rightEndPos - rightStartPos);

            if (rightSpan > 0.65 && t > 0.22) {
              const subT = (t - 0.22) / 0.78;
              const interpPos =
                rightStartPos + subT * Math.max(0, rightSpan - 0.30);
              const p = Math.max(rightMin, Math.min(rightMax, Math.floor(interpPos)));
              const yR = Math.max(0, Math.min(0.94, interpPos - p));
              if (p !== matched.pageNumber || Math.abs(yR - matched.yRatio) >= 0.03) {
                scrollTargetPage = p;
                scrollTargetYRatio = yR;
              }
            }
          }
        }
      } else {
        const qpSpan = Math.max(1, booklet.qpEndPage - booklet.qpStartPage);
        const ratio = Math.max(0, Math.min(1, (qpPage - booklet.qpStartPage) / qpSpan));
        const rSpan = rightMax - rightMin;
        const p = Math.max(
          rightMin,
          Math.min(rightMax, Math.round(rightMin + ratio * rSpan) + progress.pageOffset)
        );
        highlightPage = p;
        highlightYRatio = 0;
        scrollTargetPage = p;
        scrollTargetYRatio = 0;
        targetLabel = `Page ${p}`;
      }

      const syncKey = `${rightTab}:${highlightPage}:${Math.round(highlightYRatio * 100)}:${scrollTargetPage}:${Math.round(scrollTargetYRatio * 200)}:${progress.pageOffset}`;
      if (!force && lastSyncedKeyRef.current === syncKey) return;
      lastSyncedKeyRef.current = syncKey;

      setSyncTarget((prev) =>
        prev &&
        prev.pageNumber === highlightPage &&
        Math.abs(prev.yRatio - highlightYRatio) < 0.002 &&
        prev.label === targetLabel
          ? prev
          : { pageNumber: highlightPage, yRatio: highlightYRatio, label: targetLabel }
      );

      const rContainer = rightScrollRef.current;
      if (!rContainer) return;
      const top = getElementScrollTop(
        rContainer,
        `[data-pdf-surface="${scrollTargetPage}"]`,
        scrollTargetYRatio,
        10
      );
      if (top === null) return;

      const delta = Math.abs(top - rContainer.scrollTop);
      if (delta > 2) {
        rContainer.scrollTo({
          top,
          behavior: force && delta < 900 ? 'smooth' : 'auto',
        });
      }
    },
    [booklet, rightTab, rightPdfPages, progress.autoSync, progress.pageOffset]
  );

  // Trigger sync whenever rightTab, autoSync, pageOffset, or pane visibility changes
  useEffect(() => {
    if (rightTab === 'bubble_sheet') return;
    if (effectiveLayout === 'single' && mobilePane !== 'right') return;
    const pendingAnchor = pendingRightJumpRef.current;
    if (pendingAnchor) {
      pendingRightJumpRef.current = null;
      lastSyncedKeyRef.current = '';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollRightPaneToTarget(
            pendingAnchor.pageNumber,
            pendingAnchor,
            true,
            pendingAnchor.pageNumber + pendingAnchor.yRatio
          );
        });
      });
      return;
    }
    if (progress.autoSync) {
      lastSyncedKeyRef.current = '';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollRightPaneToTarget(currentQpPage, activeAnchor, true);
        });
      });
    }
  }, [rightTab, progress.autoSync, progress.pageOffset, effectiveLayout, mobilePane]); // eslint-disable-line react-hooks/exhaustive-deps

  // Preserve current QP reading position when switching between Side-by-Side / Top-Bottom / Single layouts
  const prevLayoutRef = useRef<WorkspaceLayoutMode>(effectiveLayout);
  useEffect(() => {
    if (prevLayoutRef.current === effectiveLayout) return;
    prevLayoutRef.current = effectiveLayout;
    if (effectiveLayout === 'single' && mobilePane !== 'qp') return;

    const anchorToKeep = activeAnchor;
    const pageToKeep = currentQpPage;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = leftScrollRef.current;
        if (!container) return;
        const top = anchorToKeep
          ? getElementScrollTop(
              container,
              `[data-pdf-surface="${anchorToKeep.pageNumber}"]`,
              anchorToKeep.yRatio,
              12
            )
          : getElementScrollTop(container, `[data-page-number="${pageToKeep}"]`, 0, 12);
        if (top !== null) {
          container.scrollTo({ top, behavior: 'auto' });
        }
      });
    });
  }, [effectiveLayout, mobilePane]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLeftScroll = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const container = leftScrollRef.current;
      if (!container) return;

      const cRect = container.getBoundingClientRect();
      const remainingBottom = Math.max(
        0,
        container.scrollHeight - container.clientHeight - container.scrollTop
      );
      const bottomBlend = Math.max(
        0,
        Math.min(1, 1 - remainingBottom / Math.max(1, container.clientHeight * 0.45))
      );
      const focusFraction = container.scrollTop <= 8 ? 0.04 : 0.22 + bottomBlend * 0.56;
      const focusClientY = cRect.top + cRect.height * focusFraction;

      const surfaces = Array.from(
        container.querySelectorAll<HTMLElement>('[data-pdf-surface]')
      );

      let foundPage = currentQpPage;
      let focusYRatio = 0;

      if (surfaces.length > 0) {
        let matchedSurface: HTMLElement | null = null;
        for (const s of surfaces) {
          const r = s.getBoundingClientRect();
          if (focusClientY >= r.top && focusClientY <= r.bottom) {
            matchedSurface = s;
            focusYRatio = Math.max(
              0,
              Math.min(1, (focusClientY - r.top) / Math.max(1, r.height))
            );
            break;
          }
        }
        if (!matchedSurface) {
          let bestDist = Infinity;
          for (const s of surfaces) {
            const r = s.getBoundingClientRect();
            const dist = focusClientY < r.top ? r.top - focusClientY : focusClientY - r.bottom;
            if (dist < bestDist) {
              bestDist = dist;
              matchedSurface = s;
              focusYRatio = focusClientY < r.top ? 0 : 1;
            }
          }
        }
        if (matchedSurface) {
          foundPage = Number(matchedSurface.dataset.pdfSurface);
        }
      }

      const focusPos = foundPage + focusYRatio;
      focusPosRef.current = focusPos;

      if (foundPage !== currentQpPage) {
        setCurrentQpPage(foundPage);
        onUpdateBookletProgress({ lastQpPage: foundPage });
      }

      let matchedAnchor: PdfAnchor | null = null;
      if (booklet.qpAnchors.length > 0) {
        for (const a of booklet.qpAnchors) {
          if (a.pageNumber + a.yRatio <= focusPos + 0.035) {
            matchedAnchor = a;
          }
        }
        if (!matchedAnchor) matchedAnchor = booklet.qpAnchors[0];
      }

      setActiveAnchor(matchedAnchor);
      if (matchedAnchor && matchedAnchor.questionIndex !== lastQpAnchorIdxRef.current) {
        lastQpAnchorIdxRef.current = matchedAnchor.questionIndex;
        setQpScrollNonce((n) => n + 1);
      }

      if (progress.autoSync && rightTab !== 'bubble_sheet') {
        scrollRightPaneToTarget(foundPage, matchedAnchor, false, focusPos);
      }
    });
  };

  const jumpLeftToPage = (pageNumber: number) => {
    const clamped = Math.max(booklet.qpStartPage, Math.min(booklet.qpEndPage, pageNumber));
    const container = leftScrollRef.current;
    if (!container) return;
    const top = getElementScrollTop(container, `[data-page-number="${clamped}"]`, 0, 12);
    if (top !== null) {
      const delta = Math.abs(top - container.scrollTop);
      container.scrollTo({ top, behavior: delta < 1200 ? 'smooth' : 'auto' });
    }
  };

  const jumpLeftToAnchor = (anchor: PdfAnchor) => {
    setMobilePane('qp');
    focusPosRef.current = anchor.pageNumber + anchor.yRatio;
    lastQpAnchorIdxRef.current = anchor.questionIndex;
    setActiveAnchor(anchor);

    const container = leftScrollRef.current;
    if (container) {
      const top = getElementScrollTop(
        container,
        `[data-pdf-surface="${anchor.pageNumber}"]`,
        anchor.yRatio,
        12
      );
      if (top !== null) {
        const delta = Math.abs(top - container.scrollTop);
        container.scrollTo({ top, behavior: delta < 1200 ? 'smooth' : 'auto' });
      }
    }

    if (progress.autoSync && rightTab !== 'bubble_sheet') {
      scrollRightPaneToTarget(
        anchor.pageNumber,
        anchor,
        true,
        anchor.pageNumber + anchor.yRatio
      );
    }
  };

  const handleOpenExplanationFromBubble = (anchor: PdfAnchor) => {
    focusPosRef.current = anchor.pageNumber + anchor.yRatio;
    setActiveAnchor(anchor);
    setMobilePane('right');
    if (rightTab === 'mark_scheme') {
      scrollRightPaneToTarget(
        anchor.pageNumber,
        anchor,
        true,
        anchor.pageNumber + anchor.yRatio
      );
    } else {
      pendingRightJumpRef.current = anchor;
      setRightTab('mark_scheme');
    }
  };

  // Paper 1 MCQ handler: auto-scrolls to next question on correct answer & shows result modal on completion
  const handleMcqOptionSelect = (
    questionIndex: number,
    option: McqOption,
    source: 'pdf' | 'bubble'
  ) => {
    onSelectMcqOption(questionIndex, option);
    if (!isPaper1) return;

    clearMcqTimers();
    const anchors = booklet.qpAnchors;
    const totalCount = anchors.length;
    if (totalCount === 0) return;

    const wasAlreadyComplete = anchors.every((a) =>
      Boolean(progress.mcqSelections[a.questionIndex])
    );
    const isNowComplete = anchors.every(
      (a) =>
        a.questionIndex === questionIndex || Boolean(progress.mcqSelections[a.questionIndex])
    );

    if (isNowComplete && !wasAlreadyComplete) {
      setTimerRunning(false);
      resultTimerRef.current = window.setTimeout(() => {
        setResultModalOpen(true);
      }, 480);
      return;
    }

    const liveEnabled = progress.liveCheck ?? true;
    const isCorrect = Boolean(
      liveEnabled && booklet.answerKeys[questionIndex] && booklet.answerKeys[questionIndex] === option
    );

    if (isCorrect) {
      const idx = anchors.findIndex((a) => a.questionIndex === questionIndex);
      const nextAnchor = idx >= 0 && idx + 1 < anchors.length ? anchors[idx + 1] : null;
      if (nextAnchor) {
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          focusPosRef.current = nextAnchor.pageNumber + nextAnchor.yRatio;
          lastQpAnchorIdxRef.current = nextAnchor.questionIndex;
          setActiveAnchor(nextAnchor);
          setQpScrollNonce((n) => n + 1);

          if (source === 'pdf' || effectiveLayout !== 'single') {
            const container = leftScrollRef.current;
            if (container) {
              const top = getElementScrollTop(
                container,
                `[data-pdf-surface="${nextAnchor.pageNumber}"]`,
                nextAnchor.yRatio,
                12
              );
              if (top !== null) {
                const delta = Math.abs(top - container.scrollTop);
                container.scrollTo({ top, behavior: delta < 1400 ? 'smooth' : 'auto' });
              }
            }
          }

          if (progress.autoSync && rightTab !== 'bubble_sheet') {
            scrollRightPaneToTarget(
              nextAnchor.pageNumber,
              nextAnchor,
              true,
              nextAnchor.pageNumber + nextAnchor.yRatio
            );
          }
        }, 560);
      }
    }
  };

  // Annotation handlers with cross-page Undo/Redo
  const handlePageStrokesChange = (pageNumber: number, nextStrokes: AnnotationStroke[]) => {
    const prevStrokes = progress.annotationsByPage[pageNumber] ?? [];
    setUndoStack((prev) => [...prev.slice(-49), { pageNumber, prevStrokes, nextStrokes }]);
    setRedoStack([]);
    onSavePageAnnotations(pageNumber, nextStrokes);
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev, last]);
    onSavePageAnnotations(last.pageNumber, last.prevStrokes);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const last = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev, last]);
    onSavePageAnnotations(last.pageNumber, last.nextStrokes);
  };

  const handleClearCurrentPage = () => {
    const prevStrokes = progress.annotationsByPage[currentQpPage] ?? [];
    if (prevStrokes.length > 0) {
      handlePageStrokesChange(currentQpPage, []);
    }
    if ((progress.textNotesByPage?.[currentQpPage]?.length ?? 0) > 0) {
      onSavePageTextNotes(currentQpPage, []);
    }
    setStylePopoverOpen(false);
  };

  const handleSelectTool = (nextTool: AnnotationTool) => {
    setTool(nextTool);
    setStylePopoverOpen(false);
    if (nextTool === 'highlighter' && color === '#18181B') {
      setColor('#eab308');
    } else if (nextTool === 'pen' && color === '#eab308') {
      setColor('#2563eb');
    }
  };

  // Keyboard shortcuts for Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const currentPageHasAnnotations =
    (progress.annotationsByPage[currentQpPage]?.length ?? 0) > 0 ||
    (progress.textNotesByPage?.[currentQpPage]?.length ?? 0) > 0;
  const currentPageFlagged = Boolean(progress.flaggedPages[currentQpPage]);
  const questionsOnCurrentPage = useMemo(
    () => booklet.qpAnchors.filter((a) => a.pageNumber === currentQpPage),
    [booklet.qpAnchors, currentQpPage]
  );

  // Paper 1 Score stats for Right Pane Top Status Bar & Result Modal
  const p1Stats = useMemo(() => {
    const total = booklet.qpAnchors.length;
    let answered = 0;
    let correct = 0;
    let wrong = 0;
    let flagged = 0;
    for (const a of booklet.qpAnchors) {
      const sel = progress.mcqSelections[a.questionIndex];
      if (sel) {
        answered += 1;
        if (sel.isCorrect) correct += 1;
        else wrong += 1;
      }
      if (progress.flaggedQuestions[a.questionIndex]) {
        flagged += 1;
      }
    }
    const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;
    return { total, answered, correct, wrong, flagged, accuracy };
  }, [booklet.qpAnchors, progress.mcqSelections, progress.flaggedQuestions]);

  const liveCheck = progress.liveCheck ?? true;

  const p2Stats = useMemo(() => {
    const annotatedSet = new Set<number>([
      ...Object.keys(progress.annotatedPages ?? {}).map(Number),
      ...Object.keys(progress.annotationsByPage ?? {}).map(Number),
      ...Object.keys(progress.textNotesByPage ?? {}).map(Number),
    ]);
    return {
      totalPages: qpPages.length,
      annotatedPages: annotatedSet.size,
      flaggedPages: Object.keys(progress.flaggedPages ?? {}).length,
    };
  }, [
    qpPages.length,
    progress.annotatedPages,
    progress.annotationsByPage,
    progress.textNotesByPage,
    progress.flaggedPages,
  ]);

  const isP2Completed = Boolean(!isPaper1 && progress.completed);

  const handleMarkPaper2Completed = () => {
    onUpdateBookletProgress({
      completed: true,
      completedAt: Date.now(),
    });
    setP2CompleteModalOpen(true);
  };

  const handleUnmarkPaper2Completed = () => {
    setP2CompleteModalOpen(false);
    onUpdateBookletProgress({
      completed: false,
      completedAt: undefined,
    });
  };

  const showBgSyncBar =
    pdfLoadProgress !== null &&
    pdfLoadProgress.percent !== null &&
    pdfLoadProgress.percent > 0 &&
    pdfLoadProgress.percent < 100;

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[#F3EFE2] dark:bg-[#09130F]">
      {showBgSyncBar && (
        <div
          aria-label={`Streaming booklet PDF ${pdfLoadProgress.percent}%`}
          className="shrink-0 h-0.5 w-full bg-[#DED9C6] dark:bg-[#1E3328] overflow-hidden"
        >
          <div
            className="h-full bg-[#18794E] dark:bg-emerald-400 transition-[width] duration-200"
            style={{ width: `${pdfLoadProgress.percent}%` }}
          />
        </div>
      )}

      {/* Mobile & Tablet Layout Switcher (< lg) */}
      <div className="lg:hidden shrink-0 px-2.5 py-1.5 border-b border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Workspace layout"
          className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EAE5D3] dark:bg-[#16271E]"
        >
          <button
            type="button"
            onClick={() => {
              hasUserPickedLayoutRef.current = true;
              setLayoutMode('side_by_side');
            }}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-semibold rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
              effectiveLayout === 'side_by_side'
                ? 'bg-[#18794E] text-white'
                : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span className="sm:hidden">Side</span>
            <span className="hidden sm:inline">Side by Side</span>
          </button>
          <button
            type="button"
            onClick={() => {
              hasUserPickedLayoutRef.current = true;
              setLayoutMode('stacked');
            }}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-semibold rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
              effectiveLayout === 'stacked'
                ? 'bg-[#18794E] text-white'
                : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
            }`}
          >
            <Rows2 className="w-3.5 h-3.5" />
            <span className="sm:hidden">Stack</span>
            <span className="hidden sm:inline">Top / Bottom</span>
          </button>
          <button
            type="button"
            onClick={() => {
              hasUserPickedLayoutRef.current = true;
              setLayoutMode('single');
            }}
            className={`px-2 sm:px-2.5 py-1 text-[11px] sm:text-xs font-semibold rounded-md flex items-center gap-1 transition-colors whitespace-nowrap ${
              effectiveLayout === 'single'
                ? 'bg-[#18794E] text-white'
                : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>Single</span>
          </button>
        </div>

        {effectiveLayout === 'single' ? (
          <div className="flex items-center gap-1.5 flex-1 sm:flex-none min-w-0">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#EAE5D3] dark:bg-[#16271E] flex-1 min-w-[155px]">
              <button
                type="button"
                onClick={() => setMobilePane('qp')}
                className={`px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mobilePane === 'qp'
                    ? 'bg-[#FBF9F2] dark:bg-[#101E17] text-[#10281E] dark:text-[#F4F2EA] border border-[#DED9C6] dark:border-[#243D30]'
                    : 'text-[#556259] dark:text-[#98A89D]'
                }`}
              >
                QP ({currentQpPage}/{booklet.qpEndPage})
              </button>
              <button
                type="button"
                onClick={() => setMobilePane('right')}
                className={`px-2 py-1 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  mobilePane === 'right'
                    ? 'bg-[#FBF9F2] dark:bg-[#101E17] text-[#10281E] dark:text-[#F4F2EA] border border-[#DED9C6] dark:border-[#243D30]'
                    : 'text-[#556259] dark:text-[#98A89D]'
                }`}
              >
                {rightTab === 'bubble_sheet'
                  ? `Bubbles (${p1Stats.answered}/${p1Stats.total})`
                  : rightTab === 'mark_scheme'
                    ? 'Mark Scheme'
                    : 'Examiner'}
              </button>
            </div>
            {onToggleFocusMode && (
              <button
                type="button"
                onClick={onToggleFocusMode}
                title={focusMode ? 'Exit Focus Mode' : 'Enter Focus Mode'}
                className={`px-2 py-1 rounded-md border text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                  focusMode
                    ? 'border-[#18794E] bg-[#18794E] text-white'
                    : 'border-[#DED9C6] dark:border-[#243D30] text-[#556259] dark:text-[#98A89D]'
                }`}
              >
                {focusMode ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                <span>{focusMode ? 'Exit' : 'Focus'}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D] tabular-nums whitespace-nowrap">
              Dual · P{currentQpPage}/{booklet.qpEndPage}
            </span>
            {onToggleFocusMode && (
              <button
                type="button"
                onClick={onToggleFocusMode}
                title={focusMode ? 'Exit Focus Mode' : 'Enter Focus Mode'}
                className={`px-2 py-1 rounded-md border text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                  focusMode
                    ? 'border-[#18794E] bg-[#18794E] text-white'
                    : 'border-[#DED9C6] dark:border-[#243D30] text-[#556259] dark:text-[#98A89D]'
                }`}
              >
                {focusMode ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                <span>{focusMode ? 'Exit Focus' : 'Focus'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Draggable Split Container */}
      <div
        ref={splitContainerRef}
        className={`flex-1 min-h-0 flex overflow-hidden ${
          effectiveLayout === 'side_by_side' ? 'flex-row' : 'flex-col'
        } ${
          draggingSplit
            ? effectiveLayout === 'stacked'
              ? 'select-none cursor-row-resize'
              : 'select-none cursor-col-resize'
            : ''
        }`}
      >
        {/* LEFT PANE: Intact Question Paper PDF + Top-Right Zoom/Page + Bottom Floating Annotation Dock */}
        <section
          style={
            effectiveLayout === 'side_by_side'
              ? { width: `${localSplitPercent}%` }
              : effectiveLayout === 'stacked'
                ? {
                    height: `${
                      !progress.splitCustomized && isPaper1 ? 56 : localSplitPercent
                    }%`,
                  }
                : undefined
          }
          className={`relative flex-col min-h-0 min-w-0 bg-[#F3EFE2] dark:bg-[#09130F] ${
            effectiveLayout === 'single'
              ? mobilePane === 'qp'
                ? 'flex flex-1'
                : 'hidden'
              : 'flex flex-none'
          }`}
        >
          {/* Left Pane Top Strip: Question Jump (left) + Page Badge & Zoom Controls (right) */}
          <div className="shrink-0 min-h-[42px] px-2 sm:px-3 py-1 border-b border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {booklet.qpAnchors.length > 0 ? (
                <select
                  aria-label="Jump to question"
                  value={activeAnchor?.questionIndex ?? ''}
                  onChange={(e) => {
                    const idx = Number(e.target.value);
                    const found = booklet.qpAnchors.find((a) => a.questionIndex === idx);
                    if (found) jumpLeftToAnchor(found);
                  }}
                  className="min-w-0 flex-1 max-w-[140px] sm:max-w-[185px] px-2 py-1 rounded-md border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-[11px] sm:text-xs font-mono text-[#10281E] dark:text-[#F4F2EA] focus:outline-none focus:border-[#18794E]"
                >
                  {booklet.qpAnchors.map((a) => (
                    <option key={`${a.questionIndex}-${a.pageNumber}`} value={a.questionIndex}>
                      {a.label}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-semibold text-[#10281E] dark:text-[#F4F2EA] truncate">
                  Question Paper
                </span>
              )}

              <div className="hidden sm:flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => jumpLeftToPage(currentQpPage - 1)}
                  disabled={currentQpPage <= booklet.qpStartPage}
                  title="Previous page"
                  className="p-1 rounded text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E] disabled:opacity-35"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => jumpLeftToPage(currentQpPage + 1)}
                  disabled={currentQpPage >= booklet.qpEndPage}
                  title="Next page"
                  className="p-1 rounded text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E] disabled:opacity-35"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Top-Right Page Badge + Zoom Controls */}
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-1.5 sm:px-2 py-0.5 rounded border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-[10px] sm:text-[11px] font-mono tabular-nums text-[#10281E] dark:text-[#F4F2EA] whitespace-nowrap">
                {currentQpPage}/{booklet.qpEndPage}
              </span>

              <div className="flex items-center border border-[#DED9C6] dark:border-[#243D30] rounded-md divide-x divide-[#DED9C6] dark:divide-[#243D30] bg-[#FBF9F2] dark:bg-[#101E17]">
                <button
                  type="button"
                  onClick={() => setLeftZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}
                  aria-label="Zoom out question paper"
                  title="Zoom Out"
                  className="p-1 text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-1 sm:px-1.5 text-[10px] sm:text-[11px] font-mono tabular-nums text-[#10281E] dark:text-[#E8E4D5]">
                  {Math.round(leftZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setLeftZoom((z) => Math.min(2.5, +(z + 0.1).toFixed(2)))}
                  aria-label="Zoom in question paper"
                  title="Zoom In"
                  className="p-1 text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLeftFitWidth(true);
                    setLeftZoom(1);
                  }}
                  title="Fit Width"
                  className={`px-1.5 sm:px-2 py-1 text-[10px] font-mono font-semibold flex items-center gap-1 transition-colors ${
                    leftFitWidth && leftZoom === 1
                      ? 'bg-[#EAE5D3] dark:bg-[#16271E] text-[#10281E] dark:text-[#F4F2EA]'
                      : 'text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]'
                  }`}
                >
                  <Maximize2 className="w-3 h-3" />
                  <span className="hidden sm:inline">Fit</span>
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleDarkPaper}
                title="Invert PDF colors (night paper)"
                className={`p-1.5 rounded-md border transition-colors ${
                  darkPaper
                    ? 'border-[#18794E] bg-[#18794E]/15 dark:bg-emerald-950/50 text-[#18794E] dark:text-emerald-300'
                    : 'border-[#DED9C6] dark:border-[#243D30] text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Left Scrollable Intact PDF Pages */}
          <div
            ref={leftScrollRef}
            onScroll={handleLeftScroll}
            className="relative flex-1 overflow-auto study-scroll p-2 sm:p-4 pb-20 sm:pb-24 space-y-4 sm:space-y-6"
          >
            {qpPages.map((pg) => {
              const anchorsOnPage = isPaper1
                ? booklet.qpAnchors.filter((a) => a.pageNumber === pg.pageNumber)
                : [];
              return (
                <PdfPageView
                  key={`qp-${booklet.id}-${pg.pageNumber}`}
                  booklet={booklet}
                  pageDims={pg}
                  targetWidth={leftContainerW * leftZoom}
                  darkPaper={darkPaper}
                  isFlagged={Boolean(progress.flaggedPages[pg.pageNumber])}
                  scrollRootRef={leftScrollRef}
                  pageAnchors={anchorsOnPage}
                  mcqSelections={progress.mcqSelections}
                  answerKeys={booklet.answerKeys}
                  flaggedQuestions={progress.flaggedQuestions}
                  liveCheck={liveCheck}
                  hotspotsInteractive={isPaper1 && tool === 'pan'}
                  onSelectMcqOption={(qIdx, opt) => handleMcqOptionSelect(qIdx, opt, 'pdf')}
                  onToggleFlagQuestion={onToggleFlagQuestion}
                  tool={tool}
                  activeColor={color}
                  textNotes={progress.textNotesByPage?.[pg.pageNumber] ?? []}
                  onChangeTextNotes={(notes) => onSavePageTextNotes(pg.pageNumber, notes)}
                >
                  <AnnotationCanvas
                    strokes={progress.annotationsByPage[pg.pageNumber] ?? []}
                    tool={tool}
                    color={color}
                    strokeSize={strokeSize}
                    onChangeStrokes={(next) => handlePageStrokesChange(pg.pageNumber, next)}
                  />
                </PdfPageView>
              );
            })}

            {/* End-of-Paper 2 Completion Card */}
            {!isPaper1 && (
              <div
                className="mx-auto pt-2"
                style={{ maxWidth: `${Math.max(260, Math.round(leftContainerW * leftZoom))}px` }}
              >
                <div
                  className={`rounded-2xl border p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                    isP2Completed
                      ? 'border-[#16A34A]/50 bg-[#DCFCE7]/55 dark:bg-emerald-950/35'
                      : 'border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17]'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        isP2Completed
                          ? 'bg-[#16A34A] text-white'
                          : 'bg-[#EAE5D3] dark:bg-[#16271E] text-[#18794E] dark:text-emerald-400 border border-[#DED9C6] dark:border-[#243D30]'
                      }`}
                    >
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-[11px] font-mono uppercase tracking-wider text-[#18794E] dark:text-emerald-400 font-semibold">
                        {isP2Completed ? 'Paper 2 Completed' : 'End of Question Paper'}
                      </p>
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#10281E] dark:text-[#F4F2EA]">
                        {isP2Completed
                          ? 'Marked as Done'
                          : 'Finished solving this Paper 2 booklet?'}
                      </h3>
                      <p className="text-xs text-[#556259] dark:text-[#98A89D]">
                        {isP2Completed
                          ? 'Your completion status and annotations are saved locally.'
                          : 'Mark this topic completed once you have checked your answers against the Mark Scheme.'}
                      </p>
                    </div>
                  </div>

                  {isP2Completed ? (
                    <button
                      type="button"
                      onClick={handleUnmarkPaper2Completed}
                      className="px-3.5 py-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#FBF9F2] dark:bg-[#101E17] hover:border-[#DC2626] text-xs font-semibold text-[#556259] dark:text-[#98A89D] hover:text-[#DC2626] dark:hover:text-red-400 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Undo</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleMarkPaper2Completed}
                      className="px-4 py-2.5 rounded-xl bg-[#18794E] hover:bg-[#13623E] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 shadow-sm"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Mark Completed</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* BOTTOM-CENTER FLOATING COMPACT ANNOTATION DOCK */}
          <div className="pointer-events-none absolute bottom-2.5 sm:bottom-4 left-0 right-0 z-40 flex flex-col items-center px-2 sm:px-3">
            {/* Color & Stroke Popover (kept outside horizontal scroll dock so it never clips) */}
            {stylePopoverOpen && (
              <div className="pointer-events-auto mb-2 w-56 max-w-[calc(100%-0.5rem)] rounded-xl border border-[#DED9C6] dark:border-[#243D30] bg-[#FBF9F2] dark:bg-[#101E17] p-3 shadow-lg space-y-3">
                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-[#556259] dark:text-[#98A89D]">
                    Ink Color
                  </p>
                  <div className="flex items-center gap-1.5">
                    {PEN_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        title={c.label}
                        onClick={() => {
                          setColor(c.value);
                          if (tool === 'eraser' || tool === 'pan') setTool('pen');
                        }}
                        className={`w-5 h-5 rounded-full border transition-transform ${
                          color === c.value
                            ? 'scale-110 ring-2 ring-[#18794E] ring-offset-1 ring-offset-[#FBF9F2] dark:ring-offset-[#101E17] border-white'
                            : 'border-[#C8C2AD] dark:border-[#2A4738]'
                        }`}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-[#556259] dark:text-[#98A89D]">
                    Stroke Weight
                  </p>
                  <div className="grid grid-cols-3 gap-1">
                    {STROKE_SIZES.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => setStrokeSize(s.value)}
                        className={`py-1 rounded text-[11px] font-medium transition-colors ${
                          strokeSize === s.value
                            ? 'bg-[#18794E] text-white'
                            : 'bg-[#EAE5D3] dark:bg-[#16271E] text-[#10281E] dark:text-[#E8E4D5]'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#DED9C6] dark:border-[#1E3328]">
                  <button
                    type="button"
                    onClick={handleClearCurrentPage}
                    disabled={!currentPageHasAnnotations}
                    className="w-full py-1.5 px-2 rounded-md text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2]/60 dark:hover:bg-red-950/40 disabled:opacity-35 disabled:pointer-events-none flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Page {currentQpPage}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="pointer-events-auto max-w-full overflow-x-auto flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-1 sm:py-1.5 rounded-xl border border-[#DED9C6] dark:border-[#243D30] bg-[#FBF9F2] dark:bg-[#101E17] shadow-md">
              {/* Undo / Redo */}
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title="Undo (Ctrl+Z)"
                className="p-1.5 rounded-lg text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E] disabled:opacity-35 disabled:pointer-events-none shrink-0"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="Redo (Ctrl+Shift+Z)"
                className="p-1.5 rounded-lg text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E] disabled:opacity-35 disabled:pointer-events-none shrink-0"
              >
                <Redo2 className="w-4 h-4" />
              </button>

              <div className="h-4 w-px bg-[#DED9C6] dark:bg-[#243D30] mx-0.5 shrink-0" />

              {/* Select/Hand, Pen, Highlighter, Text, Eraser */}
              {(
                [
                  ['pan', Hand, isPaper1 ? 'Select A–D / Scroll' : 'Hand / Scroll'],
                  ['pen', PenTool, 'Pen'],
                  ['highlighter', Highlighter, 'Highlighter'],
                  ['text', Type, 'Text Note'],
                  ['eraser', Eraser, 'Eraser'],
                ] as [AnnotationTool, React.FC<{ className?: string }>, string][]
              ).map(([t, Icon, title]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleSelectTool(t)}
                  title={title}
                  aria-label={title}
                  className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                    tool === t
                      ? 'bg-[#18794E] text-white'
                      : 'text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              ))}

              <div className="h-4 w-px bg-[#DED9C6] dark:bg-[#243D30] mx-0.5 shrink-0" />

              {/* Bookmark Current Page */}
              <button
                type="button"
                onClick={() => onToggleFlaggedPage(currentQpPage)}
                title={`Bookmark Page ${currentQpPage}`}
                className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                  currentPageFlagged
                    ? 'text-[#B45309] dark:text-amber-400 bg-amber-100/80 dark:bg-amber-950/50'
                    : 'text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E]'
                }`}
              >
                <Bookmark className={`w-4 h-4 ${currentPageFlagged ? 'fill-current' : ''}`} />
              </button>

              {/* Color / Stroke Popover Trigger */}
              <button
                type="button"
                onClick={() => setStylePopoverOpen((v) => !v)}
                title="Color, stroke weight & clear page"
                className={`p-1.5 rounded-lg flex items-center gap-1 transition-colors shrink-0 ${
                  stylePopoverOpen
                    ? 'bg-[#EAE5D3] dark:bg-[#16271E] text-[#10281E] dark:text-[#F4F2EA]'
                    : 'text-[#556259] dark:text-[#98A89D] hover:bg-[#EAE5D3] dark:hover:bg-[#16271E]'
                }`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-full border border-[#C8C2AD] dark:border-[#2A4738]"
                  style={{ backgroundColor: color }}
                />
                <Palette className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* DRAGGABLE CENTER SPLIT DIVIDER (Horizontal or Vertical across Desktop, Tablet, & Mobile) */}
        {effectiveLayout !== 'single' && (
          <div
            role="separator"
            aria-orientation={effectiveLayout === 'stacked' ? 'horizontal' : 'vertical'}
            aria-label="Resize split panes"
            title="Drag to resize panes · Double-click to reset"
            onPointerDown={(e) => {
              e.preventDefault();
              setDraggingSplit(true);
            }}
            onDoubleClick={() => {
              setLocalSplitPercent(defaultSplitPercent);
              onUpdateBookletProgress({
                splitPercent: defaultSplitPercent,
                splitCustomized: false,
              });
            }}
            className={`relative flex shrink-0 items-center justify-center touch-none transition-colors ${
              effectiveLayout === 'stacked'
                ? 'h-3 sm:h-2.5 w-full cursor-row-resize border-y before:content-[""] before:absolute before:inset-x-0 before:-top-2 before:-bottom-2'
                : 'w-3 sm:w-2.5 h-full cursor-col-resize border-x before:content-[""] before:absolute before:inset-y-0 before:-left-2 before:-right-2'
            } ${
              draggingSplit
                ? 'bg-[#18794E]/25 border-[#18794E]'
                : 'bg-[#EAE5D3] dark:bg-[#12221A] border-[#DED9C6] dark:border-[#1E3328] hover:bg-[#18794E]/15'
            }`}
          >
            {effectiveLayout === 'stacked' ? (
              <GripHorizontal className="w-4 h-4 text-[#6A786F] dark:text-[#7E9285]" />
            ) : (
              <GripVertical className="w-3.5 h-3.5 text-[#6A786F] dark:text-[#7E9285]" />
            )}
          </div>
        )}

        {/* RIGHT PANE: Paper 1 (Status Bar + Bubble Sheet / Answers / Examiner Report) OR Paper 2 (MS / ER) */}
        <section
          className={`flex-col min-h-0 min-w-0 bg-[#FBF9F2] dark:bg-[#101E17] ${
            effectiveLayout === 'single'
              ? mobilePane === 'right'
                ? 'flex flex-1'
                : 'hidden'
              : 'flex flex-1'
          }`}
        >
          {/* Right Pane Top Status & Control Bar */}
          <div className="shrink-0 px-2.5 sm:px-3.5 py-1.5 sm:py-2 border-b border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] space-y-1.5 sm:space-y-2">
            {/* Row 1: Paper 1 Score + Timer + LIVE Toggle + Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {isPaper1 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {/* Live Score Pill */}
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-xs font-mono tabular-nums">
                    <span className="font-bold text-[#10281E] dark:text-[#F4F2EA]">
                      {liveCheck
                        ? `${p1Stats.correct}/${p1Stats.total}`
                        : `${p1Stats.answered}/${p1Stats.total}`}
                    </span>
                    <span className="text-[#8E9B92]">·</span>
                    <span
                      className={
                        liveCheck
                          ? 'text-[#16A34A] dark:text-emerald-400 font-semibold'
                          : 'text-[#556259] dark:text-[#98A89D]'
                      }
                    >
                      {liveCheck ? `${p1Stats.correct}✓` : 'Exam'}
                    </span>
                  </div>

                  {/* Study Timer */}
                  <div className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-xs font-mono tabular-nums text-[#10281E] dark:text-[#E8E4D5]">
                    <button
                      type="button"
                      onClick={() => setTimerRunning((r) => !r)}
                      title={timerRunning ? 'Pause timer' : 'Start timer'}
                      className="text-[#18794E] dark:text-emerald-400 hover:opacity-80"
                    >
                      {timerRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    </button>
                    <span>{formatTimer(timerSeconds)}</span>
                    {timerSeconds > 0 && !timerRunning && (
                      <button
                        type="button"
                        onClick={() => {
                          setTimerSeconds(0);
                          onUpdateBookletProgress({ elapsedSeconds: 0 });
                        }}
                        title="Reset timer"
                        className="text-[#556259] hover:text-[#10281E] dark:hover:text-[#F4F2EA] ml-0.5"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>

                  {/* LIVE Instant-Check Toggle */}
                  <button
                    type="button"
                    onClick={() => onUpdateBookletProgress({ liveCheck: !liveCheck })}
                    aria-pressed={liveCheck}
                    title={
                      liveCheck
                        ? 'LIVE Check ON: instant Green/Red feedback. Click for Exam Mode.'
                        : 'Exam Mode: answers hidden until LIVE is turned ON.'
                    }
                    className={`px-2.5 py-1 rounded-md border text-[11px] font-mono font-bold tracking-wide transition-colors ${
                      liveCheck
                        ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-emerald-950/60 text-[#16A34A] dark:text-emerald-300'
                        : 'border-[#DED9C6] dark:border-[#243D30] bg-[#EAE5D3] dark:bg-[#16271E] text-[#556259] dark:text-[#98A89D]'
                    }`}
                  >
                    LIVE {liveCheck ? 'ON' : 'OFF'}
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#10281E] dark:text-[#F4F2EA]">
                    Reference &amp; Commentary
                  </span>
                  {isP2Completed && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DCFCE7] dark:bg-emerald-950/60 border border-[#86EFAC] dark:border-emerald-800 text-[11px] font-mono font-semibold text-[#15803D] dark:text-emerald-300 whitespace-nowrap">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Completed</span>
                    </span>
                  )}
                </div>
              )}

              {/* Switcher Tabs + Focus Mode Controls */}
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#EAE5D3] dark:bg-[#16271E]">
                  {isPaper1 && (
                    <button
                      type="button"
                      onClick={() => setRightTab('bubble_sheet')}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                        rightTab === 'bubble_sheet'
                          ? 'bg-[#18794E] text-white'
                          : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
                      }`}
                    >
                      Bubble Sheet
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRightTab('mark_scheme')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      rightTab === 'mark_scheme'
                        ? 'bg-[#18794E] text-white'
                        : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
                    }`}
                  >
                    {isPaper1 ? 'Answers / MS' : 'Mark Scheme'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab('examiner_report')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      rightTab === 'examiner_report'
                        ? 'bg-[#18794E] text-white'
                        : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
                    }`}
                  >
                    Examiner Report
                  </button>
                </div>

                {onToggleFocusMode && (
                  <button
                    type="button"
                    onClick={onToggleFocusMode}
                    title={focusMode ? 'Exit Focus Mode (Esc)' : 'Enter Full Focus Mode (F)'}
                    className={`hidden lg:inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      focusMode
                        ? 'border-[#18794E] bg-[#18794E] text-white hover:bg-[#13623E]'
                        : 'border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
                    }`}
                  >
                    {focusMode ? (
                      <>
                        <Minimize2 className="w-3 h-3" />
                        <span>Exit Focus</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-3 h-3" />
                        <span>Focus</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Row 2 (when viewing Mark Scheme / Examiner Report PDF): Auto-Sync, Offset (-1/0/+1), Zoom */}
            {rightTab !== 'bubble_sheet' && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#DED9C6] dark:border-[#1E3328] text-xs">
                <div className="flex items-center gap-2 text-[#556259] dark:text-[#98A89D] min-w-0">
                  <span className="font-mono text-[11px] truncate">
                    {questionsOnCurrentPage.length > 0
                      ? `P${currentQpPage}: ${questionsOnCurrentPage
                          .map((q) => `Q${q.questionIndex}`)
                          .join(', ')}`
                      : `QP Page ${currentQpPage}`}
                  </span>
                  {progress.autoSync && syncTarget && (
                    <>
                      <span aria-hidden="true" className="text-[#C8C2AD] dark:text-[#2A4738]">
                        ·
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#18794E] dark:text-emerald-400 truncate">
                        → {syncTarget.label} (P{syncTarget.pageNumber})
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {/* Auto-Sync ON / OFF */}
                  <button
                    type="button"
                    onClick={() => onUpdateBookletProgress({ autoSync: !progress.autoSync })}
                    aria-pressed={progress.autoSync}
                    className={`px-2 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
                      progress.autoSync
                        ? 'border-[#18794E]/60 bg-[#18794E]/12 dark:bg-emerald-950/40 text-[#18794E] dark:text-emerald-300'
                        : 'border-[#DED9C6] dark:border-[#243D30] bg-[#FBF9F2] dark:bg-[#16271E] text-[#556259] dark:text-[#98A89D]'
                    }`}
                  >
                    {progress.autoSync ? (
                      <Link2 className="w-3 h-3" />
                    ) : (
                      <Link2Off className="w-3 h-3" />
                    )}
                    <span>Auto-Sync: {progress.autoSync ? 'ON' : 'OFF'}</span>
                  </button>

                  {/* -1 / 0 / +1 Page Offset */}
                  <div className="flex items-center gap-0.5 border border-[#DED9C6] dark:border-[#243D30] rounded-md px-1 py-0.5 bg-[#F3EFE2] dark:bg-[#16271E]">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBookletProgress({ pageOffset: progress.pageOffset - 1 })
                      }
                      title="Shift synced page -1"
                      className="px-1 py-0.5 text-[11px] font-mono text-[#10281E] dark:text-[#E8E4D5] hover:bg-[#EAE5D3] dark:hover:bg-[#1E3328] rounded flex items-center"
                    >
                      <Minus className="w-2.5 h-2.5" />
                      <span>1</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdateBookletProgress({ pageOffset: 0 })}
                      title="Reset page offset"
                      className={`px-1.5 text-[11px] font-mono tabular-nums rounded ${
                        progress.pageOffset !== 0
                          ? 'text-[#18794E] dark:text-emerald-400 font-bold'
                          : 'text-[#556259] dark:text-[#98A89D]'
                      }`}
                    >
                      {progress.pageOffset > 0 ? `+${progress.pageOffset}` : progress.pageOffset}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBookletProgress({ pageOffset: progress.pageOffset + 1 })
                      }
                      title="Shift synced page +1"
                      className="px-1 py-0.5 text-[11px] font-mono text-[#10281E] dark:text-[#E8E4D5] hover:bg-[#EAE5D3] dark:hover:bg-[#1E3328] rounded flex items-center"
                    >
                      <Plus className="w-2.5 h-2.5" />
                      <span>1</span>
                    </button>
                  </div>

                  {/* Right Pane Zoom */}
                  <div className="flex items-center border border-[#DED9C6] dark:border-[#243D30] rounded-md divide-x divide-[#DED9C6] dark:divide-[#243D30] bg-[#FBF9F2] dark:bg-[#101E17]">
                    <button
                      type="button"
                      onClick={() => setRightZoom((z) => Math.max(0.5, +(z - 0.1).toFixed(2)))}
                      aria-label="Zoom out reference pane"
                      className="p-1 text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 text-[11px] font-mono tabular-nums text-[#10281E] dark:text-[#E8E4D5]">
                      {Math.round(rightZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setRightZoom((z) => Math.min(2.5, +(z + 0.1).toFixed(2)))}
                      aria-label="Zoom in reference pane"
                      className="p-1 text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E]"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRightFitWidth(true);
                        setRightZoom(1);
                      }}
                      title="Fit Width"
                      className="px-1.5 py-1 text-[10px] font-mono font-semibold text-[#556259] dark:text-[#98A89D] hover:bg-[#F3EFE2] dark:hover:bg-[#16271E] flex items-center gap-0.5"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>Fit</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Pane Content */}
          {rightTab === 'bubble_sheet' && isPaper1 ? (
            <BubbleSheetPanel
              booklet={booklet}
              progress={progress}
              liveCheck={liveCheck}
              autoSync={progress.autoSync}
              activeQuestionIndex={activeAnchor?.questionIndex ?? null}
              qpScrollNonce={qpScrollNonce}
              onSelectMcqOption={(qIdx, opt) => handleMcqOptionSelect(qIdx, opt, 'bubble')}
              onToggleFlagQuestion={onToggleFlagQuestion}
              onJumpToQuestion={jumpLeftToAnchor}
              onOpenExplanation={handleOpenExplanationFromBubble}
              onResetAllMcq={() => {
                clearMcqTimers();
                setResultModalOpen(false);
                onResetAllMcq();
              }}
              onOpenResult={() => setResultModalOpen(true)}
            />
          ) : (
            <div
              ref={rightScrollRef}
              className="relative flex-1 overflow-auto study-scroll p-2 sm:p-4 space-y-4 sm:space-y-6 bg-[#F3EFE2] dark:bg-[#09130F]"
            >
              {rightTab === 'examiner_report' && !booklet.erStartPage && (
                <div className="max-w-xl mx-auto rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] px-4 py-3 text-xs text-[#556259] dark:text-[#98A89D]">
                  No dedicated Examiner Commentary section heading was detected in this PDF; showing
                  full document pages so you can navigate manually or with page offset.
                </div>
              )}

              {rightPdfPages.map((pg) => {
                const isSyncedPage =
                  progress.autoSync && syncTarget?.pageNumber === pg.pageNumber;
                return (
                  <PdfPageView
                    key={`${rightTab}-${booklet.id}-${pg.pageNumber}`}
                    booklet={booklet}
                    pdfVariant={rightTab === 'examiner_report' ? 'er' : 'ms'}
                    pageDims={pg}
                    targetWidth={rightContainerW * rightZoom}
                    darkPaper={darkPaper}
                    syncHighlightYRatio={isSyncedPage ? syncTarget.yRatio : null}
                    syncHighlightLabel={isSyncedPage ? syncTarget.label : null}
                    scrollRootRef={rightScrollRef}
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Paper 1 Completion & Congratulations Modal */}
      {isPaper1 && resultModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#09130F]/75 p-4"
          onClick={() => setResultModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="p1-result-title"
            className="w-full max-w-md rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0E291E] text-[#F4F2EA] px-5 py-4 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#18794E] flex items-center justify-center shrink-0">
                  <Trophy className="w-5 h-5 text-[#F5C518]" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-emerald-300">
                    O Level Biology 5090 · Paper 1 Complete
                  </p>
                  <h2 id="p1-result-title" className="font-display text-lg font-bold leading-tight truncate">
                    {p1Stats.accuracy >= 80
                      ? 'Congratulations!'
                      : p1Stats.accuracy >= 55
                        ? 'Well Done!'
                        : 'Practice Complete!'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResultModalOpen(false)}
                aria-label="Close result summary"
                className="p-1.5 rounded-lg text-emerald-200/80 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-[#556259] dark:text-[#98A89D] leading-relaxed">
                You completed all <span className="font-semibold text-[#10281E] dark:text-[#F4F2EA]">{p1Stats.total}</span> questions in{' '}
                <span className="font-semibold text-[#10281E] dark:text-[#F4F2EA]">{booklet.title}</span>.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">Score</p>
                  <p className="font-mono text-xl font-bold text-[#18794E] dark:text-emerald-400 tabular-nums">
                    {p1Stats.correct}/{p1Stats.total}
                  </p>
                </div>
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">Accuracy</p>
                  <p className="font-mono text-xl font-bold text-[#10281E] dark:text-[#F4F2EA] tabular-nums">
                    {p1Stats.accuracy}%
                  </p>
                </div>
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">Wrong</p>
                  <p className="font-mono text-base font-bold text-[#DC2626] dark:text-red-400 tabular-nums">
                    {p1Stats.wrong}
                  </p>
                </div>
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">Time</p>
                  <p className="font-mono text-base font-bold text-[#10281E] dark:text-[#F4F2EA] tabular-nums">
                    {formatTimer(timerSeconds)}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {p1Stats.wrong > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!liveCheck) {
                        onUpdateBookletProgress({ liveCheck: true });
                      }
                      setRightTab('bubble_sheet');
                      setMobilePane('right');
                      setResultModalOpen(false);
                      const firstWrong = booklet.qpAnchors.find((a) => {
                        const sel = progress.mcqSelections[a.questionIndex];
                        return sel && !sel.isCorrect;
                      });
                      if (firstWrong) {
                        jumpLeftToAnchor(firstWrong);
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] hover:border-[#18794E] text-xs font-semibold text-[#10281E] dark:text-[#F4F2EA] inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Award className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                    <span>Review Wrong ({p1Stats.wrong})</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    clearMcqTimers();
                    setResultModalOpen(false);
                    onResetAllMcq();
                  }}
                  className="px-3.5 py-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] hover:border-[#DC2626] text-xs font-medium text-[#556259] dark:text-[#98A89D] hover:text-[#DC2626] inline-flex items-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>

                {onBackToLibrary ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResultModalOpen(false);
                      onBackToLibrary();
                    }}
                    className="px-4 py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Back to Library</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setResultModalOpen(false)}
                    className="px-4 py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold transition-colors"
                  >
                    Done
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Paper 2 Completion & Congratulations Modal */}
      {!isPaper1 && p2CompleteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#09130F]/75 p-4"
          onClick={() => setP2CompleteModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="p2-result-title"
            className="w-full max-w-md rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0E291E] text-[#F4F2EA] px-5 py-4 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#18794E] flex items-center justify-center shrink-0">
                  <Trophy className="w-5 h-5 text-[#F5C518]" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-mono uppercase tracking-wider text-emerald-300">
                    O Level Biology 5090 · Paper 2 Complete
                  </p>
                  <h2 id="p2-result-title" className="font-display text-lg font-bold leading-tight truncate">
                    Congratulations!
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setP2CompleteModalOpen(false)}
                aria-label="Close completion dialog"
                className="p-1.5 rounded-lg text-emerald-200/80 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-[#556259] dark:text-[#98A89D] leading-relaxed">
                You marked{' '}
                <span className="font-semibold text-[#10281E] dark:text-[#F4F2EA]">
                  {booklet.title}
                </span>{' '}
                as completed.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">
                    Pages Annotated
                  </p>
                  <p className="font-mono text-xl font-bold text-[#18794E] dark:text-emerald-400 tabular-nums">
                    {p2Stats.annotatedPages}/{p2Stats.totalPages}
                  </p>
                </div>
                <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#16271E] p-3">
                  <p className="text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">
                    Bookmarked Pages
                  </p>
                  <p className="font-mono text-xl font-bold text-[#10281E] dark:text-[#F4F2EA] tabular-nums">
                    {p2Stats.flaggedPages}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setP2CompleteModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] hover:border-[#18794E] text-xs font-semibold text-[#10281E] dark:text-[#F4F2EA] transition-colors"
                >
                  Keep Reviewing
                </button>

                {onBackToLibrary && (
                  <button
                    type="button"
                    onClick={() => {
                      setP2CompleteModalOpen(false);
                      onBackToLibrary();
                    }}
                    className="px-4 py-2 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Back to Library</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
