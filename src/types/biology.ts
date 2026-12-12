export type CurriculumLevel = 'olevel';

export type PaperType = 'paper1' | 'paper2';

export type McqOption = 'A' | 'B' | 'C' | 'D';

export type Paper1RightTab = 'bubble_sheet' | 'mark_scheme' | 'examiner_report';
export type Paper2RightTab = 'mark_scheme' | 'examiner_report';
export type PdfVariant = 'qp' | 'ms' | 'er';

export interface PageDimensions {
  pageNumber: number; // 1-indexed
  width: number; // PDF points
  height: number; // PDF points
}

export interface OptionHotspot {
  option: McqOption;
  // Normalized 0..1 coordinates relative to PDF page top-left
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfAnchor {
  questionIndex: number; // e.g. 1..34
  label: string; // e.g. "Q1 · Oct/Nov 2024"
  sessionLabel: string;
  paperCode: string;
  difficulty: 'EASY' | 'HARD' | 'UNGRADED';
  pageNumber: number; // 1-indexed
  yRatio: number; // 0 (top of page) .. 1 (bottom of page)
  yTopPdf: number;
  yBottomPdf: number;
  hotspots: OptionHotspot[]; // empty if Paper 2 or fallback
}

export interface BookletSection {
  code: string;
  title: string;
  questionRange: string;
  startPage: number;
}

export interface BookletCatalogItem {
  id: string;
  title: string;
  topicNumber: string;
  level?: CurriculumLevel;
  paperType: PaperType;
  paperLabel: string;
  subtitle: string;
  pageCount: number;
  sourceType: 'bundled' | 'uploaded';
  url?: string;
  msUrl?: string;
  erUrl?: string;
  addedAt: number;
  sections: BookletSection[];
  qpStartPage: number;
  qpEndPage: number;
  msStartPage: number;
  msEndPage: number;
  erStartPage?: number;
  erEndPage?: number;
  questionCount: number;
}

export interface BookletData {
  id: string;
  title: string;
  topicNumber: string;
  level?: CurriculumLevel;
  paperType: PaperType;
  paperLabel: string;
  subtitle: string;
  pageCount: number;
  sourceType: 'bundled' | 'uploaded';
  url?: string;
  msUrl?: string;
  erUrl?: string;
  addedAt: number;
  pages: PageDimensions[];
  msPages?: PageDimensions[];
  erPages?: PageDimensions[];
  sections: BookletSection[];
  qpStartPage: number;
  qpEndPage: number;
  msStartPage: number;
  msEndPage: number;
  erStartPage?: number;
  erEndPage?: number;
  qpAnchors: PdfAnchor[];
  msAnchors: PdfAnchor[];
  erAnchors: PdfAnchor[];
  answerKeys: Record<number, McqOption>; // questionIndex -> 'A'|'B'|'C'|'D'
}

export interface AnnotationPoint {
  x: number; // normalized 0..1 relative to page width
  y: number; // normalized 0..1 relative to page height
}

export type AnnotationTool = 'pen' | 'highlighter' | 'text' | 'eraser' | 'pan';

export interface AnnotationStroke {
  id: string;
  tool: 'pen' | 'highlighter';
  color: string;
  size: number;
  points: AnnotationPoint[];
}

export interface PdfTextNote {
  id: string;
  x: number; // normalized 0..1 relative to page width
  y: number; // normalized 0..1 relative to page height
  text: string;
  color: string;
}

export interface McqSelectionRecord {
  selected: McqOption;
  isCorrect: boolean;
  updatedAt: number;
}

export interface BookletProgress {
  mcqSelections: Record<number, McqSelectionRecord>;
  flaggedQuestions: Record<number, boolean>;
  flaggedPages: Record<number, boolean>;
  annotatedPages?: Record<number, boolean>;
  annotationsByPage: Record<number, AnnotationStroke[]>;
  textNotesByPage: Record<number, PdfTextNote[]>;
  lastQpPage: number;
  pageOffset: number;
  autoSync: boolean;
  liveCheck: boolean;
  elapsedSeconds: number;
  splitPercent: number; // e.g. 71 for Paper 1, 52 for Paper 2
  splitCustomized?: boolean;
  completed?: boolean;
  completedAt?: number;
}

export interface AppStoredProgress {
  theme: 'light' | 'dark';
  pdfDarkPaper?: boolean; // legacy field
  pdfInvertPaper: boolean;
  activeBookletId: string | null; // null = Home Screen
  booklets: Record<string, BookletProgress>;
}
