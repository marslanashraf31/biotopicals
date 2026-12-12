import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpenCheck,
  Check,
  RotateCcw,
  Trophy,
  X,
} from 'lucide-react';
import type {
  BookletData,
  BookletProgress,
  McqOption,
  PdfAnchor,
} from '../types/biology';

interface BubbleSheetPanelProps {
  booklet: BookletData;
  progress: BookletProgress;
  liveCheck: boolean;
  autoSync: boolean;
  activeQuestionIndex: number | null;
  qpScrollNonce: number;
  onSelectMcqOption: (questionIndex: number, option: McqOption) => void;
  onToggleFlagQuestion: (questionIndex: number) => void;
  onJumpToQuestion: (anchor: PdfAnchor) => void;
  onOpenExplanation: (anchor: PdfAnchor) => void;
  onResetAllMcq: () => void;
  onOpenResult?: () => void;
}

type BubbleFilter = 'all' | 'wrong' | 'flagged';
const OPTIONS: McqOption[] = ['A', 'B', 'C', 'D'];

export const BubbleSheetPanel: React.FC<BubbleSheetPanelProps> = ({
  booklet,
  progress,
  liveCheck,
  autoSync,
  activeQuestionIndex,
  qpScrollNonce,
  onSelectMcqOption,
  onToggleFlagQuestion,
  onJumpToQuestion,
  onOpenExplanation,
  onResetAllMcq,
  onOpenResult,
}) => {
  const [filter, setFilter] = useState<BubbleFilter>('all');
  const [confirmReset, setConfirmReset] = useState<boolean>(false);
  const listRef = useRef<HTMLDivElement>(null);

  const anchors = booklet.qpAnchors;
  const totalCount = anchors.length;

  const stats = useMemo(() => {
    let answered = 0;
    let correct = 0;
    let wrong = 0;
    let flagged = 0;

    for (const a of anchors) {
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
    return { answered, correct, wrong, flagged };
  }, [anchors, progress.mcqSelections, progress.flaggedQuestions]);

  const filteredAnchors = useMemo(() => {
    if (filter === 'wrong') {
      return anchors.filter((a) => {
        const sel = progress.mcqSelections[a.questionIndex];
        return Boolean(liveCheck && sel && !sel.isCorrect);
      });
    }
    if (filter === 'flagged') {
      return anchors.filter((a) => Boolean(progress.flaggedQuestions[a.questionIndex]));
    }
    return anchors;
  }, [anchors, filter, liveCheck, progress.mcqSelections, progress.flaggedQuestions]);

  // Auto-scroll Bubble Sheet card into view when scrolling Question Paper
  useEffect(() => {
    if (!autoSync || activeQuestionIndex === null || qpScrollNonce === 0) return;
    const container = listRef.current;
    if (!container) return;
    const card = container.querySelector<HTMLElement>(
      `[data-bubble-q="${activeQuestionIndex}"]`
    );
    if (!card) return;

    const cRect = container.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const cardTop = container.scrollTop + (cardRect.top - cRect.top);
    const cardBottom = cardTop + cardRect.height;
    const cTop = container.scrollTop;
    const cHeight = container.clientHeight;

    // Scroll smoothly if card is above or below the comfortable middle band
    if (cardTop < cTop + 12 || cardBottom > cTop + cHeight - 12) {
      const targetTop = Math.max(0, cardTop - cHeight * 0.25);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [activeQuestionIndex, qpScrollNonce, autoSync]);

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#F3EFE2] dark:bg-[#09130F]">
      {/* Filter + Reset Subbar */}
      <div className="shrink-0 px-2.5 sm:px-4 py-2 border-b border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex items-center gap-0.5 sm:gap-1 p-0.5 rounded-lg bg-[#EAE5D3] dark:bg-[#16271E]">
          {(
            [
              ['all', `All (${totalCount})`],
              ['wrong', liveCheck ? `Wrong (${stats.wrong})` : 'Wrong'],
              ['flagged', `Flagged (${stats.flagged})`],
            ] as [BubbleFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-[#FBF9F2] dark:bg-[#101E17] text-[#10281E] dark:text-[#F4F2EA] border border-[#DED9C6] dark:border-[#243D30]'
                  : 'text-[#556259] dark:text-[#98A89D] hover:text-[#10281E] dark:hover:text-[#F4F2EA]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {stats.answered > 0 && (
          <div className="flex items-center gap-1.5">
            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="px-2.5 py-1 rounded-md border border-[#DED9C6] dark:border-[#243D30] text-xs font-medium text-[#556259] dark:text-[#98A89D] hover:text-[#DC2626] dark:hover:text-red-400 hover:bg-[#F3EFE2] dark:hover:bg-[#16271E] flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onResetAllMcq();
                    setConfirmReset(false);
                  }}
                  className="px-2 py-1 rounded-md bg-[#DC2626] hover:bg-red-700 text-white text-xs font-semibold whitespace-nowrap"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-2 py-1 rounded-md border border-[#DED9C6] dark:border-[#243D30] text-xs text-[#556259] dark:text-[#98A89D]"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Bubble Sheet Cards (2x2 A/B/C/D grid per question) */}
      <div ref={listRef} className="flex-1 overflow-y-auto study-scroll p-2.5 sm:p-3.5 space-y-2.5 sm:space-y-3 relative">
        {totalCount > 0 && stats.answered === totalCount && onOpenResult && (
          <div className="rounded-xl border border-[#18794E]/40 bg-[#DCFCE7]/70 dark:bg-emerald-950/40 px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Trophy className="w-4 h-4 text-[#18794E] dark:text-emerald-400 shrink-0" />
              <div className="min-w-0 text-xs">
                <span className="font-semibold text-[#10281E] dark:text-[#F4F2EA]">
                  All {totalCount} solved
                </span>
                <span className="font-mono text-[#16A34A] dark:text-emerald-300 ml-1.5">
                  · {stats.correct}/{totalCount} ({Math.round((stats.correct / totalCount) * 100)}%)
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenResult}
              className="px-2.5 py-1 rounded-md bg-[#18794E] hover:bg-[#13623E] text-white text-[11px] font-semibold shrink-0 transition-colors"
            >
              View Result
            </button>
          </div>
        )}
        {filteredAnchors.length === 0 ? (
          <div className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-6 sm:p-8 text-center text-xs text-[#556259] dark:text-[#98A89D] space-y-2">
            <p>
              {filter === 'wrong'
                ? liveCheck
                  ? 'No wrong answers recorded yet.'
                  : 'Switch LIVE mode ON to review wrong answers.'
                : filter === 'flagged'
                  ? 'No questions bookmarked yet.'
                  : 'No questions indexed in this booklet.'}
            </p>
            {filter !== 'all' && (
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="text-xs font-semibold text-[#18794E] dark:text-emerald-400 hover:underline"
              >
                Show all questions
              </button>
            )}
          </div>
        ) : (
          filteredAnchors.map((anchor) => {
            const qIdx = anchor.questionIndex;
            const sel = progress.mcqSelections[qIdx];
            const trueKey = booklet.answerKeys[qIdx];
            const isActive = activeQuestionIndex === qIdx;
            const isFlagged = Boolean(progress.flaggedQuestions[qIdx]);
            const showResult = Boolean(liveCheck && sel);

            return (
              <div
                key={`bubble-card-${qIdx}`}
                data-bubble-q={qIdx}
                className={`rounded-xl border bg-[#FBF9F2] dark:bg-[#101E17] p-2.5 sm:p-3.5 transition-colors space-y-2.5 sm:space-y-3 ${
                  isActive
                    ? 'border-[#18794E] dark:border-emerald-500/80'
                    : 'border-[#DED9C6] dark:border-[#1E3328]'
                }`}
              >
                {/* Card Header: Question N + status badge + Explain + Bookmark */}
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => onJumpToQuestion(anchor)}
                    title={`Scroll PDF to Question ${qIdx} (Page ${anchor.pageNumber})`}
                    className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-left group"
                  >
                    <span className="font-display text-xs sm:text-sm font-bold text-[#10281E] dark:text-[#F4F2EA] group-hover:text-[#18794E] dark:group-hover:text-emerald-400 tabular-nums whitespace-nowrap">
                      Q{qIdx}
                    </span>
                    <span className="text-[10px] sm:text-[11px] font-mono text-[#556259] dark:text-[#98A89D] truncate">
                      {anchor.sessionLabel} · P{anchor.pageNumber}
                    </span>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    {showResult && sel && (
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${
                          sel.isCorrect
                            ? 'bg-[#DCFCE7] dark:bg-emerald-950/60 text-[#16A34A] dark:text-emerald-400'
                            : 'bg-[#FEE2E2] dark:bg-red-950/60 text-[#DC2626] dark:text-red-400'
                        }`}
                      >
                        {sel.isCorrect ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Correct</span>
                          </>
                        ) : (
                          <>
                            <X className="w-3 h-3" />
                            <span>{trueKey ? `Key ${trueKey}` : 'Wrong'}</span>
                          </>
                        )}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenExplanation(anchor)}
                      title={`View Answer Key & Explanation for Q${qIdx}`}
                      className="p-1.5 rounded-md text-[#556259] dark:text-[#98A89D] hover:text-[#18794E] dark:hover:text-emerald-400 hover:bg-[#EAE5D3]/70 dark:hover:bg-[#16271E] transition-colors"
                    >
                      <BookOpenCheck className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFlagQuestion(qIdx)}
                      title={isFlagged ? 'Remove bookmark' : 'Bookmark question'}
                      className={`p-1.5 rounded-md transition-colors ${
                        isFlagged
                          ? 'text-[#B45309] dark:text-amber-400 bg-amber-100/70 dark:bg-amber-950/40'
                          : 'text-[#556259] dark:text-[#98A89D] hover:text-[#B45309] dark:hover:text-amber-400 hover:bg-[#EAE5D3]/70 dark:hover:bg-[#16271E]'
                      }`}
                    >
                      <Bookmark className={`w-3.5 h-3.5 ${isFlagged ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* 2x2 Grid of Tactile A, B, C, D Option Pills */}
                <div
                  className="grid grid-cols-2 gap-2"
                  role="group"
                  aria-label={`Question ${qIdx} options`}
                >
                  {OPTIONS.map((opt) => {
                    const isSel = sel?.selected === opt;
                    const isCorrect = Boolean(liveCheck && isSel && sel?.isCorrect);
                    const isWrong = Boolean(liveCheck && isSel && !sel?.isCorrect);
                    const isExamSel = Boolean(!liveCheck && isSel);
                    const isTrueReveal = Boolean(liveCheck && sel && !sel.isCorrect && trueKey === opt);

                    let btnCls =
                      'border-[#DED9C6] dark:border-[#1E3328] bg-[#F3EFE2] dark:bg-[#0D1914] text-[#10281E] dark:text-[#E8E4D5] hover:border-[#18794E] dark:hover:border-emerald-500';
                    let circleCls = 'border-[#C8C2AD] dark:border-[#2A4738] bg-[#FBF9F2] dark:bg-[#101E17]';

                    if (isCorrect) {
                      btnCls =
                        'border-[#16A34A] bg-[#DCFCE7] dark:bg-emerald-950/50 text-[#16A34A] dark:text-emerald-300 font-semibold';
                      circleCls = 'border-[#16A34A] bg-[#16A34A] text-white';
                    } else if (isWrong) {
                      btnCls =
                        'border-[#DC2626] bg-[#FEE2E2] dark:bg-red-950/50 text-[#DC2626] dark:text-red-300 font-semibold';
                      circleCls = 'border-[#DC2626] bg-[#DC2626] text-white';
                    } else if (isExamSel) {
                      btnCls =
                        'border-[#D97706] bg-amber-50 dark:bg-amber-950/40 text-[#B45309] dark:text-amber-300 font-semibold';
                      circleCls = 'border-[#D97706] bg-[#D97706] text-white';
                    } else if (isTrueReveal) {
                      btnCls =
                        'border-[#16A34A]/80 border-dashed bg-[#DCFCE7]/50 dark:bg-emerald-950/25 text-[#16A34A] dark:text-emerald-300 font-semibold';
                      circleCls = 'border-[#16A34A] text-[#16A34A]';
                    }

                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => onSelectMcqOption(qIdx, opt)}
                        className={`px-3 py-2 rounded-lg border text-xs font-mono flex items-center gap-2.5 transition-colors ${btnCls}`}
                      >
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 text-[10px] ${circleCls}`}
                        >
                          {isCorrect ? (
                            <Check className="w-2.5 h-2.5" />
                          ) : isWrong ? (
                            <X className="w-2.5 h-2.5" />
                          ) : isExamSel ? (
                            <span className="w-1.5 h-1.5 rounded-full bg-white" />
                          ) : null}
                        </span>
                        <span className="font-semibold">{opt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
