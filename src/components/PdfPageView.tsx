import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { AlertCircle, Bookmark, Check, Loader2, X } from 'lucide-react';
import { getCachedPdfDocument, getPdfCacheKey } from '../services/pdfParser';
import { getOfflinePack } from '../services/offlineDownloads';
import { getUploadedBookletPdf } from '../services/storage';
import type {
  AnnotationTool,
  BookletData,
  McqOption,
  McqSelectionRecord,
  PageDimensions,
  PdfAnchor,
  PdfTextNote,
  PdfVariant,
} from '../types/biology';

interface PdfCropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfPageViewProps {
  booklet: BookletData;
  pdfVariant?: PdfVariant;
  pageDims: PageDimensions;
  targetWidth: number; // CSS width in px
  darkPaper?: boolean;
  isFlagged?: boolean;
  rotation?: 0 | 90 | 180 | 270;
  cropBox?: PdfCropBox;
  hidePageHeader?: boolean;
  syncHighlightYRatio?: number | null;
  syncHighlightLabel?: string | null;
  scrollRootRef?: React.RefObject<HTMLDivElement | null>;
  // Paper 1 direct MCQ hotspots
  pageAnchors?: PdfAnchor[];
  mcqSelections?: Record<number, McqSelectionRecord>;
  answerKeys?: Record<number, McqOption>;
  flaggedQuestions?: Record<number, boolean>;
  liveCheck?: boolean;
  hotspotsInteractive?: boolean;
  onSelectMcqOption?: (questionIndex: number, option: McqOption) => void;
  onToggleFlagQuestion?: (questionIndex: number) => void;
  // Text note annotations
  tool?: AnnotationTool;
  activeColor?: string;
  textNotes?: PdfTextNote[];
  onChangeTextNotes?: (notes: PdfTextNote[]) => void;
  children?: React.ReactNode; // Optional AnnotationCanvas overlay
}

const OPTIONS: McqOption[] = ['A', 'B', 'C', 'D'];

export const PdfPageView: React.FC<PdfPageViewProps> = ({
  booklet,
  pdfVariant = 'qp',
  pageDims,
  targetWidth,
  darkPaper = false,
  isFlagged = false,
  rotation,
  cropBox,
  hidePageHeader = false,
  syncHighlightYRatio = null,
  syncHighlightLabel = null,
  scrollRootRef,
  pageAnchors = [],
  mcqSelections = {},
  answerKeys = {},
  flaggedQuestions = {},
  liveCheck = true,
  hotspotsInteractive = false,
  onSelectMcqOption,
  onToggleFlagQuestion,
  tool = 'pan',
  activeColor = '#18181B',
  textNotes = [],
  onChangeTextNotes,
  children,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState<boolean>(false);
  const [rendered, setRendered] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [intrinsicAspect, setIntrinsicAspect] = useState<number | null>(null);

  const isQuarterTurn = rotation === 90 || rotation === 270;
  const effectiveWidth = cropBox
    ? cropBox.width
    : isQuarterTurn
      ? pageDims.height
      : pageDims.width;
  const effectiveHeight = cropBox
    ? cropBox.height
    : isQuarterTurn
      ? pageDims.width
      : pageDims.height;

  const aspectRatio = intrinsicAspect ?? effectiveHeight / effectiveWidth;
  const cssWidth = Math.max(140, Math.round(targetWidth));
  const cssHeight = Math.round(cssWidth * aspectRatio);

  const [renderWidth, setRenderWidth] = useState<number>(cssWidth);
  useEffect(() => {
    if (!rendered) {
      setRenderWidth(cssWidth);
      return;
    }
    const timer = window.setTimeout(() => {
      setRenderWidth(cssWidth);
    }, 75);
    return () => window.clearTimeout(timer);
  }, [cssWidth, rendered]);

  useEffect(() => {
    setIntrinsicAspect(null);
    setRendered(false);
  }, [booklet.id, pdfVariant, pageDims.pageNumber, rotation, cropBox]);

  // Lazy-render pages near the scroll viewport
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsVisible(true);
          }
        }
      },
      {
        root: scrollRootRef?.current ?? null,
        rootMargin: '700px 0px',
        threshold: 0.01,
      }
    );

    io.observe(el);
    return () => io.disconnect();
  }, [scrollRootRef]);

  useEffect(() => {
    if (!isVisible) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    async function renderPage() {
      setError(null);
      try {
        const cacheKey = getPdfCacheKey(booklet.id, pdfVariant);
        const doc: PDFDocumentProxy = await getCachedPdfDocument(cacheKey, async () => {
          const offlinePack = await getOfflinePack(booklet.id);
          if (offlinePack) {
            if (pdfVariant === 'ms') {
              if (offlinePack.msPdfBuffer) return offlinePack.msPdfBuffer;
              if (!booklet.msUrl && offlinePack.pdfBuffer) return offlinePack.pdfBuffer;
            } else if (pdfVariant === 'er') {
              if (offlinePack.erPdfBuffer) return offlinePack.erPdfBuffer;
              if (!booklet.erUrl && offlinePack.pdfBuffer) return offlinePack.pdfBuffer;
            } else if (offlinePack.pdfBuffer) {
              return offlinePack.pdfBuffer;
            }
          }
          if (booklet.sourceType === 'bundled') {
            const targetUrl =
              pdfVariant === 'ms'
                ? booklet.msUrl ?? booklet.url
                : pdfVariant === 'er'
                  ? booklet.erUrl ?? booklet.url
                  : booklet.url;
            if (targetUrl) {
              if (!navigator.onLine) {
                throw new Error('Offline mode: download this topic first to view its PDF.');
              }
              return targetUrl;
            }
          }
          const buf = await getUploadedBookletPdf(booklet.id);
          if (!buf) {
            throw new Error('Uploaded PDF data not found in browser storage.');
          }
          return buf;
        });

        if (cancelled) return;
        const page = await doc.getPage(pageDims.pageNumber);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1, rotation });
        const refWidth = cropBox ? cropBox.width : baseVp.width;
        const refHeight = cropBox ? cropBox.height : baseVp.height;
        const trueAspect = refHeight / refWidth;
        setIntrinsicAspect((prev) =>
          prev === null || Math.abs(prev - trueAspect) > 0.002 ? trueAspect : prev
        );

        const dpr = Math.min(window.devicePixelRatio || 1, 2.25);
        const scale = (renderWidth / refWidth) * dpr;
        const viewport = cropBox
          ? page.getViewport({
              scale,
              rotation,
              offsetX: -cropBox.x * scale,
              offsetY: -cropBox.y * scale,
            })
          : page.getViewport({ scale, rotation });

        const canvas = canvasRef.current;
        if (!canvas) return;

        canvas.width = Math.max(1, Math.round(cropBox ? cropBox.width * scale : viewport.width));
        canvas.height = Math.max(1, Math.round(cropBox ? cropBox.height * scale : viewport.height));

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) throw new Error('Canvas 2D context unavailable');

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });

        await renderTask.promise;
        if (!cancelled) {
          setRendered(true);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to render page';
        if (!/Rendering cancelled/i.test(msg)) {
          setError(msg);
        }
      }
    }

    renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [
    isVisible,
    booklet.id,
    booklet.sourceType,
    booklet.url,
    booklet.msUrl,
    booklet.erUrl,
    pdfVariant,
    pageDims.pageNumber,
    renderWidth,
    rotation,
    cropBox,
  ]);

  const handleSurfaceClickForText = (e: React.MouseEvent<HTMLDivElement>) => {
    if (tool !== 'text' || !onChangeTextNotes || !surfaceRef.current) return;
    if ((e.target as HTMLElement).closest('[data-text-note]')) return;
    const rect = surfaceRef.current.getBoundingClientRect();
    const x = Math.max(0.03, Math.min(0.85, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0.03, Math.min(0.92, (e.clientY - rect.top) / rect.height));
    const id = `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const nextNote: PdfTextNote = {
      id,
      x,
      y,
      text: '',
      color: activeColor === '#eab308' ? '#18181B' : activeColor,
    };
    onChangeTextNotes([...textNotes, nextNote]);
    setEditingNoteId(id);
  };

  const updateNoteText = (id: string, text: string) => {
    if (!onChangeTextNotes) return;
    onChangeTextNotes(textNotes.map((n) => (n.id === id ? { ...n, text } : n)));
  };

  const commitOrPruneNote = (id: string) => {
    setEditingNoteId(null);
    if (!onChangeTextNotes) return;
    const target = textNotes.find((n) => n.id === id);
    if (target && !target.text.trim()) {
      onChangeTextNotes(textNotes.filter((n) => n.id !== id));
    }
  };

  const deleteNote = (id: string) => {
    if (!onChangeTextNotes) return;
    onChangeTextNotes(textNotes.filter((n) => n.id !== id));
    if (editingNoteId === id) setEditingNoteId(null);
  };

  const showPaper1Overlays =
    pdfVariant === 'qp' && booklet.paperType === 'paper1' && pageAnchors.length > 0 && rendered;

  return (
    <div
      ref={wrapperRef}
      data-page-number={pageDims.pageNumber}
      className="relative mx-auto flex flex-col items-center"
      style={{ width: `${cssWidth}px` }}
    >
      {/* Subtle Page Number Header */}
      {!hidePageHeader && (
        <div className="w-full flex items-center justify-between px-1 pb-1.5 text-[11px] font-mono text-[#556259] dark:text-[#98A89D]">
          <span className="tabular-nums">Page {pageDims.pageNumber}</span>
          {isFlagged && (
            <span className="flex items-center gap-1 text-[#B45309] dark:text-amber-400 font-medium">
              <Bookmark className="w-3 h-3 fill-current" />
              <span>Bookmarked</span>
            </span>
          )}
        </div>
      )}

      {/* Actual Intact PDF Page Surface */}
      <div
        ref={surfaceRef}
        data-pdf-surface={pageDims.pageNumber}
        onClick={handleSurfaceClickForText}
        className={`relative box-content rounded-lg overflow-hidden border ${
          darkPaper ? 'bg-zinc-900' : 'bg-white'
        } ${
          tool === 'text' ? 'cursor-text' : ''
        } ${
          isFlagged
            ? 'border-[#D97706] dark:border-amber-500/70'
            : 'border-[#DED9C6] dark:border-[#1E3328]'
        }`}
        style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      >
        {error ? (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#FEE2E2]/70 dark:bg-red-950/30 text-[#DC2626] dark:text-red-300 text-xs">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Page {pageDims.pageNumber}: {error}</span>
            </div>
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              className={`block w-full h-full select-none ${darkPaper ? 'pdf-dark-paper' : 'pdf-dark-dim'}`}
            />

            {!rendered && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#FBF9F2]/95 dark:bg-[#101E17]/95">
                <div className="flex items-center gap-2 text-xs text-[#556259] dark:text-[#98A89D]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#18794E] dark:text-emerald-400" />
                  <span>Loading page {pageDims.pageNumber}...</span>
                </div>
              </div>
            )}

            {/* Sync target indicator on Right Pane when auto-synced */}
            {syncHighlightYRatio !== null && syncHighlightYRatio !== undefined && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-0 right-0 z-10 flex items-center"
                style={{ top: `${Math.max(2, Math.min(96, syncHighlightYRatio * 100))}%` }}
              >
                <div className="w-full border-t-2 border-[#18794E]/85 dark:border-emerald-400/85 relative">
                  {syncHighlightLabel && (
                    <span className="absolute right-2 -top-5 px-2 py-0.5 rounded bg-[#0E291E] text-[#F5C518] text-[10px] font-mono font-semibold border border-[#18794E]/50">
                      {syncHighlightLabel}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Paper 1 Interactive MCQ Hotspots directly over PDF options A, B, C, D */}
            {showPaper1Overlays && (
              <div
                className={`absolute inset-0 ${
                  hotspotsInteractive ? 'z-30 pointer-events-none' : 'z-10 pointer-events-none'
                }`}
              >
                {pageAnchors.map((anchor) => {
                  const sel = mcqSelections[anchor.questionIndex];
                  const trueKey = answerKeys[anchor.questionIndex];
                  const isQFlagged = Boolean(flaggedQuestions[anchor.questionIndex]);

                  return (
                    <React.Fragment key={`q-overlay-${anchor.questionIndex}`}>
                      {anchor.hotspots.map((hs) => {
                        const isSelected = sel?.selected === hs.option;
                        const isCorrectKey = trueKey === hs.option;
                        const showAsCorrect = liveCheck && isSelected && sel?.isCorrect;
                        const showAsWrong = liveCheck && isSelected && !sel?.isCorrect;
                        const showAsExamSelected = !liveCheck && isSelected;
                        const revealTrueKey = Boolean(
                          liveCheck && sel && !sel.isCorrect && isCorrectKey
                        );

                        let boxClasses =
                          'border-transparent hover:border-[#18794E]/70 hover:bg-[#18794E]/10';
                        if (showAsCorrect) {
                          boxClasses = 'border-[#16A34A] bg-[#DCFCE7]/55';
                        } else if (showAsWrong) {
                          boxClasses = 'border-[#DC2626] bg-[#FEE2E2]/55';
                        } else if (showAsExamSelected) {
                          boxClasses = 'border-[#D97706] bg-amber-500/18';
                        } else if (revealTrueKey) {
                          boxClasses = 'border-[#16A34A]/80 border-dashed bg-[#DCFCE7]/30';
                        }

                        const isCompactBox = hs.width < 0.095;

                        return (
                          <button
                            key={`hs-${anchor.questionIndex}-${hs.option}`}
                            type="button"
                            onClick={() => onSelectMcqOption?.(anchor.questionIndex, hs.option)}
                            aria-label={`Question ${anchor.questionIndex} option ${hs.option}`}
                            title={`Q${anchor.questionIndex} · Select ${hs.option}`}
                            style={{
                              left: `${hs.x * 100}%`,
                              top: `${hs.y * 100}%`,
                              width: `${hs.width * 100}%`,
                              height: `${hs.height * 100}%`,
                            }}
                            className={`absolute rounded border transition-colors flex items-center ${
                              isCompactBox ? 'justify-center px-0.5' : 'justify-end pr-1.5'
                            } ${
                              hotspotsInteractive
                                ? 'pointer-events-auto cursor-pointer'
                                : 'pointer-events-none'
                            } ${boxClasses}`}
                          >
                            {showAsCorrect && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#16A34A] text-white text-[10px] font-mono font-bold">
                                <Check className="w-2.5 h-2.5" />
                                <span>{hs.option}</span>
                              </span>
                            )}
                            {showAsWrong && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#DC2626] text-white text-[10px] font-mono font-bold">
                                <X className="w-2.5 h-2.5" />
                                <span>{hs.option}</span>
                              </span>
                            )}
                            {showAsExamSelected && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#D97706] text-white text-[10px] font-mono font-bold">
                                {hs.option}
                              </span>
                            )}
                            {revealTrueKey && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#16A34A] text-white text-[9px] font-mono font-semibold">
                                Key {hs.option}
                              </span>
                            )}
                          </button>
                        );
                      })}

                      {/* Fallback mini A/B/C/D bar if custom PDF lacks detected option coords */}
                      {anchor.hotspots.length === 0 && (
                        <div
                          style={{
                            top: `${Math.max(0.5, anchor.yRatio * 100)}%`,
                            right: '6%',
                          }}
                          className={`absolute flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/95 dark:bg-zinc-900/95 border border-[#E4E4E7] dark:border-zinc-700 ${
                            hotspotsInteractive ? 'pointer-events-auto' : 'pointer-events-none'
                          }`}
                        >
                          <span className="text-[10px] font-mono font-semibold text-zinc-600 dark:text-zinc-300 pr-0.5">
                            Q{anchor.questionIndex}
                          </span>
                          {OPTIONS.map((opt) => {
                            const isSel = sel?.selected === opt;
                            const isCorrectOpt = liveCheck && sel?.isCorrect && isSel;
                            const isWrongOpt = liveCheck && !sel?.isCorrect && isSel;
                            const isExamOpt = !liveCheck && isSel;
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => onSelectMcqOption?.(anchor.questionIndex, opt)}
                                className={`w-5 h-5 rounded text-[10px] font-mono font-bold transition-colors ${
                                  isCorrectOpt
                                    ? 'bg-[#16A34A] text-white'
                                    : isWrongOpt
                                      ? 'bg-[#DC2626] text-white'
                                      : isExamOpt
                                        ? 'bg-[#D97706] text-white'
                                        : 'bg-zinc-100 text-zinc-700 hover:bg-amber-100'
                                }`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Subtle question Bookmark toggle next to question header */}
                      {onToggleFlagQuestion && (
                        <button
                          type="button"
                          onClick={() => onToggleFlagQuestion(anchor.questionIndex)}
                          title={
                            isQFlagged
                              ? `Remove bookmark on Q${anchor.questionIndex}`
                              : `Bookmark Q${anchor.questionIndex}`
                          }
                          style={{
                            top: `${Math.max(0.4, anchor.yRatio * 100 + 0.1)}%`,
                            left: '1.2%',
                          }}
                          className={`absolute p-1 rounded transition-opacity ${
                            hotspotsInteractive ? 'pointer-events-auto' : 'pointer-events-none'
                          } ${
                            isQFlagged
                              ? 'opacity-100 text-[#D97706] bg-amber-100/90'
                              : 'opacity-35 hover:opacity-100 text-zinc-500 hover:text-[#D97706] hover:bg-amber-50'
                          }`}
                        >
                          <Bookmark className={`w-3 h-3 ${isQFlagged ? 'fill-current' : ''}`} />
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            )}

            {/* Text Notes Overlay Layer */}
            {rendered && textNotes.length > 0 && (
              <div className="absolute inset-0 z-25 pointer-events-none">
                {textNotes.map((note) => {
                  const isEditing = editingNoteId === note.id;
                  const canInteract = tool === 'text' || tool === 'eraser' || tool === 'pan';
                  return (
                    <div
                      key={note.id}
                      data-text-note
                      style={{
                        left: `${note.x * 100}%`,
                        top: `${note.y * 100}%`,
                        color: note.color,
                      }}
                      className={`absolute max-w-[44%] ${
                        canInteract ? 'pointer-events-auto' : 'pointer-events-none'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1 rounded border border-[#D97706] bg-white px-1.5 py-0.5 shadow-xs">
                          <input
                            type="text"
                            autoFocus
                            value={note.text}
                            onChange={(e) => updateNoteText(note.id, e.target.value)}
                            onBlur={() => commitOrPruneNote(note.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitOrPruneNote(note.id);
                              if (e.key === 'Escape') deleteNote(note.id);
                            }}
                            placeholder="Type note..."
                            className="w-36 bg-transparent text-xs font-medium text-[#18181B] focus:outline-none"
                          />
                        </div>
                      ) : (
                        <div
                          onClick={(e) => {
                            e.stopPropagation();
                            if (tool === 'eraser') {
                              deleteNote(note.id);
                            } else if (tool === 'text' || tool === 'pan') {
                              setEditingNoteId(note.id);
                            }
                          }}
                          className={`group relative rounded px-1.5 py-0.5 text-xs font-medium bg-amber-50/90 border border-amber-300/80 whitespace-pre-wrap leading-snug ${
                            tool === 'eraser' ? 'cursor-pointer hover:bg-[#FEE2E2]' : 'cursor-text'
                          }`}
                        >
                          <span>{note.text}</span>
                          {tool !== 'pan' && (
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                deleteNote(note.id);
                              }}
                              aria-label="Delete note"
                              className="ml-1 inline-flex text-zinc-400 hover:text-[#DC2626] align-middle"
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Annotation Canvas Layer Slot */}
            {rendered && children && (
              <div className="absolute inset-0 z-20">{children}</div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
