import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Download,
  HardDriveDownload,
  Layers,
  Loader2,
  PenLine,
  Search,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { formatBytesCompact, type OfflineDownloadProgress } from '../services/offlineDownloads';
import type { OfflinePackMeta } from '../services/storage';
import type {
  BookletCatalogItem,
  BookletProgress,
  PaperType,
} from '../types/biology';

interface StartScreenProps {
  booklets: BookletCatalogItem[];
  progressByBooklet: Record<string, BookletProgress>;
  selectedPaper: PaperType | null;
  isOnline: boolean;
  offlineMetaById: Record<string, OfflinePackMeta>;
  downloadProgressById: Record<string, OfflineDownloadProgress>;
  downloadErrorById: Record<string, string>;
  onChangePaper: (paper: PaperType | null) => void;
  onSelectBooklet: (id: string) => void;
  onDownloadOffline: (item: BookletCatalogItem) => void;
  onRemoveOffline: (bookletId: string) => void;
}

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Select Topic',
    desc: 'Pick O Level Biology (5090), then choose Paper 1 MCQ or Paper 2 Theory.',
  },
  {
    num: '02',
    title: 'Solve On Paper',
    desc: 'Click A–D options directly or annotate Theory PDFs with pen and notes.',
  },
  {
    num: '03',
    title: 'Verify Instantly',
    desc: 'Use Live Check and the synced Bubble Sheet to track weak spots.',
  },
  {
    num: '04',
    title: 'Review Commentary',
    desc: 'Auto-scroll Mark Schemes and Examiner Reports alongside every question.',
  },
];

export const StartScreen: React.FC<StartScreenProps> = ({
  booklets,
  progressByBooklet,
  selectedPaper,
  isOnline,
  offlineMetaById,
  downloadProgressById,
  downloadErrorById,
  onChangePaper,
  onSelectBooklet,
  onDownloadOffline,
  onRemoveOffline,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [offlineFilterOnly, setOfflineFilterOnly] = useState<boolean>(false);

  const sortBooklets = (list: BookletCatalogItem[]) =>
    [...list].sort((a, b) => {
      const na = parseInt(a.topicNumber, 10);
      const nb = parseInt(b.topicNumber, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
      return a.title.localeCompare(b.title);
    });

  const overallSummary = useMemo(() => {
    let totalQuestions = 0;
    let solvedQuestions = 0;
    let annotatedPages = 0;
    for (const b of booklets) {
      totalQuestions += b.questionCount;
      const p = progressByBooklet[b.id];
      if (p) {
        solvedQuestions += Object.keys(p.mcqSelections ?? {}).length;
        const pageSummary =
          p.annotatedPages && Object.keys(p.annotatedPages).length > 0
            ? p.annotatedPages
            : p.annotationsByPage ?? {};
        annotatedPages += Object.keys(pageSummary).length;
      }
    }
    return {
      totalBooklets: booklets.length,
      totalQuestions,
      solvedQuestions,
      annotatedPages,
    };
  }, [booklets, progressByBooklet]);

  const paper1Booklets = useMemo(
    () => sortBooklets(booklets.filter((b) => b.paperType === 'paper1')),
    [booklets]
  );

  const paper2Booklets = useMemo(
    () => sortBooklets(booklets.filter((b) => b.paperType === 'paper2')),
    [booklets]
  );

  const paper1Stats = useMemo(() => {
    let totalQs = 0;
    let solvedQs = 0;
    let correctQs = 0;
    for (const b of paper1Booklets) {
      totalQs += b.questionCount;
      const sels = progressByBooklet[b.id]?.mcqSelections ?? {};
      const entries = Object.values(sels);
      solvedQs += entries.length;
      correctQs += entries.filter((e) => e.isCorrect).length;
    }
    return { totalQs, solvedQs, correctQs };
  }, [paper1Booklets, progressByBooklet]);

  const paper2Stats = useMemo(() => {
    let totalQs = 0;
    let annotatedPages = 0;
    let flaggedPages = 0;
    let completedCount = 0;
    for (const b of paper2Booklets) {
      totalQs += b.questionCount;
      const p = progressByBooklet[b.id];
      const pageSummary =
        p?.annotatedPages && Object.keys(p.annotatedPages).length > 0
          ? p.annotatedPages
          : p?.annotationsByPage ?? {};
      annotatedPages += Object.keys(pageSummary).length;
      flaggedPages += Object.keys(p?.flaggedPages ?? {}).length;
      if (p?.completed) completedCount += 1;
    }
    return { totalQs, annotatedPages, flaggedPages, completedCount };
  }, [paper2Booklets, progressByBooklet]);

  const offlineBooklets = useMemo(() => {
    return sortBooklets(booklets.filter((b) => Boolean(offlineMetaById[b.id])));
  }, [booklets, offlineMetaById]);

  const totalOfflineBytes = useMemo(() => {
    return Object.values(offlineMetaById).reduce((sum, m) => sum + (m.byteSize || 0), 0);
  }, [offlineMetaById]);

  const activeList = useMemo(() => {
    if (!selectedPaper) return [];
    const base = selectedPaper === 'paper1' ? paper1Booklets : paper2Booklets;
    const offlineScoped = offlineFilterOnly
      ? base.filter((b) => Boolean(offlineMetaById[b.id]))
      : base;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return offlineScoped;
    return offlineScoped.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.topicNumber.toLowerCase().includes(q) ||
        b.sections.some((s) => s.title.toLowerCase().includes(q))
    );
  }, [
    selectedPaper,
    paper1Booklets,
    paper2Booklets,
    offlineFilterOnly,
    offlineMetaById,
    searchQuery,
  ]);

  return (
    <div className="flex-1 overflow-y-auto study-scroll bg-[#F3EFE2] dark:bg-[#09130F] text-[#10281E] dark:text-[#F4F2EA]">
      <div className="max-w-5xl mx-auto px-4 sm:px-8 py-8 sm:py-12 space-y-8">
        {selectedPaper === null ? (
          <>
            {/* BIO O CLOCK TOPICALS HERO + OVERVIEW */}
            <header className="relative overflow-hidden rounded-2xl border border-[#1E5360] bg-gradient-to-br from-[#0F353E] via-[#154551] to-[#113942] text-[#F4F2EA] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
              {/* Subtle clock-dial dot ring & DNA gradient accent from the Bio O Clock logo */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#E88B28] via-[#F5B731] to-[#8CC63F]"
              />
              <svg
                aria-hidden="true"
                viewBox="0 0 120 120"
                className="pointer-events-none absolute -right-8 -bottom-10 w-52 h-52 text-white/[0.06]"
              >
                <circle cx="60" cy="60" r="54" fill="none" stroke="currentColor" strokeWidth="2.5" />
                {Array.from({ length: 12 }, (_, idx) => {
                  const angle = (idx * 30 * Math.PI) / 180;
                  const cx = 60 + 46 * Math.sin(angle);
                  const cy = 60 - 46 * Math.cos(angle);
                  const isMajor = idx % 3 === 0;
                  return (
                    <circle
                      key={idx}
                      cx={cx}
                      cy={cy}
                      r={isMajor ? 2.6 : 1.5}
                      fill="currentColor"
                    />
                  );
                })}
              </svg>

              <div className="relative flex items-start gap-4 sm:gap-5 max-w-2xl">
                <div className="relative shrink-0 p-1 rounded-full bg-gradient-to-tr from-[#E88B28] via-[#F5B731] to-[#8CC63F] shadow-md">
                  <img
                    src="/assets/aistudio/811534214_18115808767801180_6611378217478419856_n_f27c881c.jpeg"
                    alt="Bio O Clock Topicals Logo"
                    className="w-16 h-16 sm:w-20 sm:h-20 rounded-full object-cover bg-[#F7F6F0] block"
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] font-mono uppercase tracking-widest text-[#9BD34A] font-semibold">
                    Bio O Clock Topicals · 2016–2026
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
                    Bio O Clock Topicals{' '}
                    <span className="text-[#F5B731] block sm:inline">O Level Biology 5090</span>
                  </h1>
                  <p className="text-sm text-[#D1E3E6] leading-relaxed">
                    Choose Paper 1 or Paper 2 below to open O Level Biology (5090) topical booklets
                    side-by-side with synced Mark Schemes, Examiner Reports, and private progress tracking.
                  </p>
                </div>
              </div>

              <div className="relative grid grid-cols-2 sm:grid-cols-3 md:grid-cols-2 gap-3 shrink-0 md:min-w-[230px]">
                <div className="rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#B2CDD3]">
                    Booklets
                  </div>
                  <div className="font-display text-xl font-bold text-white tabular-nums">
                    {overallSummary.totalBooklets}
                  </div>
                </div>
                <div className="rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#B2CDD3]">
                    Questions
                  </div>
                  <div className="font-display text-xl font-bold text-[#F5B731] tabular-nums">
                    {overallSummary.totalQuestions}
                  </div>
                </div>
                <div className="rounded-xl border border-white/15 bg-white/[0.06] px-3.5 py-2.5 col-span-2 sm:col-span-1 md:col-span-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#B2CDD3]">
                    Your Progress
                  </div>
                  <div className="font-mono text-sm font-semibold text-[#9BD34A] tabular-nums mt-0.5">
                    {overallSummary.solvedQuestions} solved · {overallSummary.annotatedPages} pp inked
                  </div>
                </div>
              </div>
            </header>

            {/* Primary Paper Cards (Cambridge O Level Biology 5090) */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-xs font-mono uppercase tracking-wider text-[#556259] dark:text-[#97A89E] font-semibold">
                  Cambridge O Level Biology (5090) · Select Paper
                </h2>
                <span className="text-xs font-mono text-[#556259] dark:text-[#97A89E] tabular-nums">
                  {overallSummary.totalBooklets}{' '}
                  {overallSummary.totalBooklets === 1 ? 'booklet' : 'booklets'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* PAPER 1 ENTRY CARD */}
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    onChangePaper('paper1');
                  }}
                  className="group text-left rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-7 sm:p-8 hover:border-[#194B57] dark:hover:border-[#8CC63F] transition-colors flex flex-col justify-between gap-8"
                >
                  <div className="space-y-4">
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-xl border border-[#D8D1BC] dark:border-[#243B30] bg-gradient-to-br from-[#F7F6F0] to-[#EAE5D3] dark:from-[#163138] dark:to-[#172B21] flex items-center justify-center shrink-0">
                        <CheckCircle2 className="w-5 h-5 text-[#194B57] dark:text-[#9BD34A]" />
                      </div>
                      <div className="space-y-1">
                        <span className="text-xs font-mono font-semibold text-[#556259] dark:text-[#97A89E]">
                          5090 · Paper 1 · 2016–2026
                        </span>
                        <h3 className="font-display text-2xl font-bold tracking-tight text-[#143F49] dark:text-white group-hover:text-[#194B57] dark:group-hover:text-[#9BD34A] transition-colors">
                          Paper 1 · Multiple Choice
                        </h3>
                      </div>
                    </div>

                    <p className="text-sm text-[#556259] dark:text-[#97A89E] leading-relaxed">
                      Click A, B, C, or D directly on original booklet pages or the live Bubble Sheet,
                      check answers instantly or in timed exam mode, and inspect synced Answer Keys.
                    </p>
                  </div>

                  <div className="space-y-3.5 pt-5 border-t border-[#DED9C6] dark:border-[#1E3328]">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#556259] dark:text-[#97A89E]">
                      <span>
                        {paper1Booklets.length}{' '}
                        {paper1Booklets.length === 1 ? 'topic booklet' : 'topic booklets'}
                        {paper1Stats.totalQs > 0 ? ` · ${paper1Stats.totalQs} questions` : ''}
                      </span>
                      {paper1Stats.solvedQs > 0 && (
                        <span className="text-[#18794E] dark:text-emerald-400 font-semibold">
                          {paper1Stats.solvedQs} solved
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-sm font-semibold text-[#18794E] dark:text-emerald-400">
                      <span>Open Paper 1 Topics</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </div>
                </button>

                {/* PAPER 2 ENTRY CARD */}
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    onChangePaper('paper2');
                  }}
                  className="group text-left rounded-2xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-7 sm:p-8 hover:border-[#E88B28] dark:hover:border-[#F5B731] transition-colors flex flex-col justify-between gap-8"
                >
                  <div className="space-y-4">
                    <div className="flex items-start gap-3.5">
                      <div className="w-11 h-11 rounded-xl border border-[#D8D1BC] dark:border-[#243B30] bg-gradient-to-br from-[#FBF4E4] to-[#F2E5C7] dark:from-[#2B2415] dark:to-[#172B21] flex items-center justify-center shrink-0">
                        <Layers className="w-5 h-5 text-[#D47A1E] dark:text-[#F5B731]" />
                      </div>
                      <div className="space-y-1">
                        <span className="text-xs font-mono font-semibold text-[#556259] dark:text-[#97A89E]">
                          5090 · Paper 2 · 2016–2026
                        </span>
                        <h3 className="font-display text-2xl font-bold tracking-tight text-[#143F49] dark:text-white group-hover:text-[#D47A1E] dark:group-hover:text-[#F5B731] transition-colors">
                          Paper 2 · Theory / Structured
                        </h3>
                      </div>
                    </div>

                    <p className="text-sm text-[#556259] dark:text-[#97A89E] leading-relaxed">
                      Annotate directly onto full Question Paper pages while the Mark Scheme and
                      Examiner Commentary auto-scroll alongside each structured question.
                    </p>
                  </div>

                  <div className="space-y-3.5 pt-5 border-t border-[#DED9C6] dark:border-[#1E3328]">
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#556259] dark:text-[#97A89E]">
                      <span>
                        {paper2Booklets.length}{' '}
                        {paper2Booklets.length === 1 ? 'topic booklet' : 'topic booklets'}
                        {paper2Stats.totalQs > 0 ? ` · ${paper2Stats.totalQs} questions` : ''}
                      </span>
                      {(paper2Stats.completedCount > 0 || paper2Stats.annotatedPages > 0) && (
                        <span className="text-[#18794E] dark:text-emerald-400 font-semibold">
                          {paper2Stats.completedCount > 0
                            ? `${paper2Stats.completedCount}/${paper2Booklets.length} completed`
                            : `${paper2Stats.annotatedPages} annotated pp`}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-sm font-semibold text-[#18794E] dark:text-emerald-400">
                      <span>Open Paper 2 Topics</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </div>
                  </div>
                </button>
              </div>
            </section>

            {/* Offline Downloads Quick Section */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDriveDownload className="w-4 h-4 text-[#18794E] dark:text-emerald-400" />
                  <h2 className="text-xs font-mono uppercase tracking-wider text-[#556259] dark:text-[#97A89E] font-semibold">
                    Offline Downloads ({offlineBooklets.length})
                  </h2>
                </div>
                {offlineBooklets.length > 0 && (
                  <span className="text-xs font-mono text-[#556259] dark:text-[#97A89E] tabular-nums">
                    {formatBytesCompact(totalOfflineBytes)} saved in browser
                  </span>
                )}
              </div>

              {!isOnline && (
                <div className="rounded-xl border border-amber-300/80 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <WifiOff className="w-4 h-4 shrink-0" />
                  <span>
                    You are in <strong>Offline Mode</strong>. Open any downloaded topic below to study without internet—your MCQ progress and notes sync locally.
                  </span>
                </div>
              )}

              {offlineBooklets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2]/80 dark:bg-[#101E17]/70 px-5 py-4 text-xs text-[#556259] dark:text-[#97A89E]">
                  No topics saved for offline study yet. Open Paper 1 or Paper 2 above and click{' '}
                  <strong className="text-[#10281E] dark:text-[#F4F2EA]">Download Offline</strong>{' '}
                  on the Biology chapters you want to study without Wi‑Fi.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {offlineBooklets.map((b) => {
                    const meta = offlineMetaById[b.id];
                    return (
                      <div
                        key={`offline-home-${b.id}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectBooklet(b.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectBooklet(b.id);
                          }
                        }}
                        className="group cursor-pointer rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] hover:border-[#18794E] dark:hover:border-emerald-400 p-4 flex flex-col justify-between gap-3 transition-colors"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#18794E] dark:text-emerald-400">
                            <span>
                              O Level 5090 · {b.paperType === 'paper1' ? 'P1' : 'P2'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              {formatBytesCompact(meta?.byteSize ?? 0)}
                            </span>
                          </div>
                          <h3 className="font-display text-sm font-bold text-[#10281E] dark:text-white group-hover:text-[#18794E] dark:group-hover:text-emerald-400 line-clamp-2">
                            {b.title}
                          </h3>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#DED9C6] dark:border-[#1E3328]">
                          <span className="text-xs font-semibold text-[#18794E] dark:text-emerald-400 inline-flex items-center gap-1">
                            <span>Open Offline</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveOffline(b.id);
                            }}
                            title="Remove offline download to free storage"
                            className="p-1.5 rounded-md text-[#556259] dark:text-[#97A89E] hover:text-[#DC2626] dark:hover:text-red-400 hover:bg-[#EAE5D3] dark:hover:bg-[#16271E] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Compact 4-Step Study Method Row */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 pt-2">
              {WORKFLOW_STEPS.map((step, i) => (
                <div
                  key={step.num}
                  className="rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2]/85 dark:bg-[#101E17]/75 p-4 space-y-1.5"
                >
                  <span
                    className={`text-[11px] font-mono font-semibold tabular-nums ${
                      i % 2 === 0
                        ? 'text-[#194B57] dark:text-[#9BD34A]'
                        : 'text-[#D47A1E] dark:text-[#F5B731]'
                    }`}
                  >
                    {step.num} · {step.title}
                  </span>
                  <p className="text-xs text-[#556259] dark:text-[#97A89E] leading-relaxed">
                    {step.desc}
                  </p>
                </div>
              ))}
            </section>

            {/* Footer Note */}
            <div className="pt-3 border-t border-[#DED9C6] dark:border-[#1E3328] text-xs text-[#556259] dark:text-[#97A89E]">
              Your progress, MCQ answers, annotations, notes, and bookmarks stay private in your own
              browser.
            </div>
          </>
        ) : (
          /* TOPIC LIST VIEW FOR SELECTED PAPER (O LEVEL BIOLOGY 5090) */
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#DED9C6] dark:border-[#1E3328]">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onChangePaper(null)}
                  className="px-3 py-1.5 rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] hover:border-[#18794E] dark:hover:border-emerald-400 text-xs font-medium text-[#10281E] dark:text-[#F4F2EA] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                  <span>O Level 5090</span>
                </button>
                <div>
                  <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#10281E] dark:text-white">
                    {selectedPaper === 'paper1'
                      ? 'O Level 5090 · Paper 1 Multiple Choice'
                      : 'O Level 5090 · Paper 2 Theory'}
                  </h1>
                  <p className="text-xs font-mono text-[#556259] dark:text-[#97A89E] tabular-nums">
                    {activeList.length} {activeList.length === 1 ? 'booklet' : 'booklets'} available
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#EAE5D3] dark:bg-[#101E17] p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangePaper('paper1')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      selectedPaper === 'paper1'
                        ? 'bg-[#18794E] text-white'
                        : 'text-[#556259] dark:text-[#97A89E] hover:text-[#10281E] dark:hover:text-white'
                    }`}
                  >
                    Paper 1 ({paper1Booklets.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangePaper('paper2')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                      selectedPaper === 'paper2'
                        ? 'bg-[#18794E] text-white'
                        : 'text-[#556259] dark:text-[#97A89E] hover:text-[#10281E] dark:hover:text-white'
                    }`}
                  >
                    Paper 2 ({paper2Booklets.length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setOfflineFilterOnly((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    offlineFilterOnly
                      ? 'border-[#18794E] bg-[#18794E] text-white'
                      : 'border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] text-[#10281E] dark:text-[#F4F2EA] hover:border-[#18794E]'
                  }`}
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>Offline Downloads</span>
                </button>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#556259] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter topics..."
                    className="pl-8 pr-3 py-1.5 w-44 sm:w-52 rounded-lg border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] text-xs text-[#10281E] dark:text-[#F4F2EA] placeholder:text-[#8B968E] focus:outline-none focus:border-[#18794E] dark:focus:border-emerald-400"
                  />
                </div>
              </div>
            </div>

            {activeList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-10 text-center space-y-3">
                <p className="text-sm text-[#556259] dark:text-[#97A89E]">
                  {offlineFilterOnly
                    ? `No downloaded O Level Biology 5090 ${selectedPaper === 'paper1' ? 'Paper 1' : 'Paper 2'} topics saved offline yet.`
                    : searchQuery.trim()
                      ? `No O Level Biology 5090 ${selectedPaper === 'paper1' ? 'Paper 1' : 'Paper 2'} booklets match "${searchQuery}".`
                      : `No O Level Biology 5090 ${selectedPaper === 'paper1' ? 'Paper 1' : 'Paper 2'} booklets imported yet. Ready for Biology 5090 PDF booklets.`}
                </p>
                {offlineFilterOnly && (
                  <button
                    type="button"
                    onClick={() => setOfflineFilterOnly(false)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#18794E] hover:bg-[#13623E] text-white text-xs font-semibold transition-colors"
                  >
                    Show All Topics
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeList.map((b, idx) => {
                  const prog = progressByBooklet[b.id];
                  const totalQs = b.questionCount;
                  const selections = prog?.mcqSelections ?? {};
                  const solvedCount = Object.keys(selections).length;
                  const correctCount = Object.values(selections).filter((s) => s.isCorrect).length;
                  const pct =
                    b.paperType === 'paper1' && totalQs > 0
                      ? Math.round((solvedCount / totalQs) * 100)
                      : 0;
                  const pageSummary =
                    prog?.annotatedPages && Object.keys(prog.annotatedPages).length > 0
                      ? prog.annotatedPages
                      : prog?.annotationsByPage ?? {};
                  const annotatedPages = Object.keys(pageSummary).length;
                  const flaggedCount =
                    b.paperType === 'paper1'
                      ? Object.keys(prog?.flaggedQuestions ?? {}).length
                      : Object.keys(prog?.flaggedPages ?? {}).length;

                  const topicBadgeNum = b.topicNumber
                    ? String(b.topicNumber).padStart(2, '0')
                    : String(idx + 1).padStart(2, '0');

                  const offlineMeta = offlineMetaById[b.id];
                  const dlProg = downloadProgressById[b.id];
                  const dlErr = downloadErrorById[b.id];
                  const unavailableOffline = !isOnline && !offlineMeta;

                  return (
                    <div
                      key={b.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectBooklet(b.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectBooklet(b.id);
                        }
                      }}
                      className={`group cursor-pointer text-left rounded-xl border border-[#DED9C6] dark:border-[#1E3328] bg-[#FBF9F2] dark:bg-[#101E17] p-5 hover:border-[#18794E] dark:hover:border-emerald-400 transition-colors flex flex-col justify-between gap-4 ${
                        unavailableOffline ? 'opacity-75' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        <div className="w-10 h-10 rounded-lg border border-[#D8D1BC] dark:border-[#243B30] bg-[#EAE5D3] dark:bg-[#172B21] flex items-center justify-center font-mono text-xs font-bold text-[#18794E] dark:text-emerald-400 tabular-nums shrink-0">
                          {topicBadgeNum}
                        </div>

                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#556259] dark:text-[#97A89E]">
                            <span className="font-medium text-[#18794E] dark:text-emerald-400">
                              {b.topicNumber ? `Topic ${b.topicNumber}` : 'Topic Booklet'}
                            </span>
                            <span>
                              {totalQs > 0 ? `${totalQs} Qs · ` : ''}
                              {b.pageCount} pp
                            </span>
                          </div>

                          <h3 className="font-display text-base sm:text-lg font-bold text-[#10281E] dark:text-white group-hover:text-[#18794E] dark:group-hover:text-emerald-400 transition-colors leading-snug">
                            {b.title}
                          </h3>

                          {b.sections.length > 0 && (
                            <p className="text-xs text-[#556259] dark:text-[#97A89E] line-clamp-2">
                              {b.sections.map((s) => s.title).join(' · ')}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2.5 pt-3 border-t border-[#DED9C6] dark:border-[#1E3328]">
                        {b.paperType === 'paper1' ? (
                          <>
                            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                              <span className="text-[#556259] dark:text-[#97A89E]">
                                {solvedCount}/{totalQs || '—'} solved
                                {solvedCount > 0 ? ` · ${correctCount} correct` : ''}
                              </span>
                              <span className="font-semibold text-[#10281E] dark:text-white">
                                {pct}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-[#EAE5D3] dark:bg-[#1A2F24] overflow-hidden">
                              <div
                                className="h-full bg-[#18794E] dark:bg-emerald-500 transition-all duration-300"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#556259] dark:text-[#97A89E]">
                            {prog?.completed ? (
                              <span className="inline-flex items-center gap-1.5 text-[#15803D] dark:text-emerald-400 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Completed
                                  {annotatedPages > 0 ? ` · ${annotatedPages} pp inked` : ''}
                                </span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5">
                                <PenLine className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                                {annotatedPages > 0
                                  ? `${annotatedPages} annotated ${annotatedPages === 1 ? 'page' : 'pages'}`
                                  : 'Ready to practice'}
                              </span>
                            )}
                            {flaggedCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-[#B45309] dark:text-amber-400 shrink-0">
                                <Bookmark className="w-3 h-3 fill-current" />
                                {flaggedCount}
                              </span>
                            )}
                          </div>
                        )}

                        {/* YouTube-style per-topic Offline Download Control */}
                        <div className="flex items-center justify-between gap-2 pt-1">
                          {dlProg ? (
                            <div className="flex-1 flex items-center gap-2 text-[11px] font-mono text-[#18794E] dark:text-emerald-400">
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              <div className="flex-1 h-1.5 rounded-full bg-[#EAE5D3] dark:bg-[#1A2F24] overflow-hidden">
                                <div
                                  className="h-full bg-[#18794E] dark:bg-emerald-500 transition-[width] duration-150"
                                  style={{ width: `${dlProg.percent}%` }}
                                />
                              </div>
                              <span className="tabular-nums shrink-0">{dlProg.percent}%</span>
                            </div>
                          ) : offlineMeta ? (
                            <>
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#DCFCE7] dark:bg-emerald-950/60 border border-[#86EFAC] dark:border-emerald-800 text-[11px] font-mono font-semibold text-[#15803D] dark:text-emerald-300">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Downloaded · {formatBytesCompact(offlineMeta.byteSize)}</span>
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onRemoveOffline(b.id);
                                }}
                                title="Remove offline download to free storage"
                                className="px-2 py-1 rounded-lg border border-[#DED9C6] dark:border-[#243D30] text-[11px] font-medium text-[#556259] dark:text-[#97A89E] hover:text-[#DC2626] dark:hover:text-red-400 hover:border-red-300 dark:hover:border-red-800 inline-flex items-center gap-1 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Remove</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDownloadOffline(b);
                              }}
                              title={
                                isOnline
                                  ? 'Save Question Paper, Mark Scheme, Examiner Report & Answer Keys for offline practice'
                                  : 'Connect to the internet to download this topic'
                              }
                              className="px-2.5 py-1 rounded-lg border border-[#DED9C6] dark:border-[#243D30] bg-[#F3EFE2] dark:bg-[#16271E] hover:border-[#18794E] dark:hover:border-emerald-400 text-[11px] font-semibold text-[#10281E] dark:text-[#F4F2EA] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Download className="w-3.5 h-3.5 text-[#18794E] dark:text-emerald-400" />
                              <span>{isOnline ? 'Download Offline' : 'Offline unavailable'}</span>
                            </button>
                          )}
                        </div>

                        {dlErr && (
                          <p className="text-[11px] text-[#DC2626] dark:text-red-400 leading-snug">
                            {dlErr}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
