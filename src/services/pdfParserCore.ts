import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  BookletData,
  BookletSection,
  CurriculumLevel,
  McqOption,
  OptionHotspot,
  PageDimensions,
  PaperType,
  PdfAnchor,
} from '../types/biology';

interface RawTextItem {
  x: number;
  y: number;
  width: number;
  height: number;
  str: string;
  fontName?: string;
}

interface VisualLine {
  y: number;
  items: RawTextItem[];
  text: string;
  minX: number;
}

interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  items: RawTextItem[];
  lines: VisualLine[];
  rawText: string;
}

function groupItemsIntoLines(items: RawTextItem[]): VisualLine[] {
  const cleanItems = items
    .filter((it) => it.str.length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: { ySum: number; count: number; yRef: number; items: RawTextItem[] }[] = [];

  for (const item of cleanItems) {
    if (!item.str.trim()) continue;
    let matchedGroup: (typeof groups)[number] | null = null;
    for (let i = groups.length - 1; i >= Math.max(0, groups.length - 12); i--) {
      if (Math.abs(groups[i].yRef - item.y) <= 4.0) {
        matchedGroup = groups[i];
        break;
      }
    }
    if (matchedGroup) {
      matchedGroup.items.push(item);
      matchedGroup.ySum += item.y;
      matchedGroup.count += 1;
      matchedGroup.yRef = matchedGroup.ySum / matchedGroup.count;
    } else {
      groups.push({ ySum: item.y, count: 1, yRef: item.y, items: [item] });
    }
  }

  return groups
    .sort((a, b) => b.yRef - a.yRef)
    .map((g) => {
      const sorted = g.items.sort((a, b) => a.x - b.x);
      let text = '';
      let prevEnd = -1;
      for (const it of sorted) {
        if (prevEnd >= 0 && it.x - prevEnd > 2.5) text += ' ';
        text += it.str;
        prevEnd = it.x + it.width;
      }
      return {
        y: g.yRef,
        items: sorted,
        text: text.replace(/\s+/g, ' ').trim(),
        minX: sorted[0]?.x ?? 0,
      };
    })
    .filter((l) => l.text.length > 0);
}

async function extractAllPages(doc: PDFDocumentProxy): Promise<ExtractedPage[]> {
  const pages: ExtractedPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const rawItems: RawTextItem[] = [];
    for (const item of tc.items) {
      if ('str' in item && item.str) {
        const transform = item.transform as number[];
        rawItems.push({
          x: transform[4],
          y: transform[5],
          width: item.width || 0,
          height: item.height || Math.abs(transform[3]) || 10,
          str: item.str,
          fontName: 'fontName' in item ? (item.fontName as string) : undefined,
        });
      }
    }
    const lines = groupItemsIntoLines(rawItems);
    pages.push({
      pageNumber: p,
      width: vp.width,
      height: vp.height,
      items: rawItems,
      lines,
      rawText: lines.map((l) => l.text).join('\n'),
    });
  }
  return pages;
}

function detectPaperType(pages: ExtractedPage[], override?: PaperType): PaperType {
  if (override) return override;
  const firstFew = pages.slice(0, 3).map((p) => p.rawText).join('\n');
  if (/PAPER\s*1\b|Multiple\s*Choice|Answer\s*Key\s*and\s*Explanations/i.test(firstFew)) {
    return 'paper1';
  }
  if (/PAPER\s*2\b|Theory\s*\/|Mark\s*Scheme\s*and\s*Explanations/i.test(firstFew)) {
    return 'paper2';
  }
  const all = pages.map((p) => p.rawText).join('\n');
  if (/\bKEY\s+[A-D]\b/.test(all) || /Answer Key/i.test(all)) return 'paper1';
  return 'paper2';
}

function parseMetadata(pages: ExtractedPage[], paperType: PaperType, fileName?: string) {
  const page1Lines = pages[0]?.lines ?? [];
  const page2Lines = pages[1]?.lines ?? [];

  let topicNumber = '';
  let title = '';
  let subtitle = paperType === 'paper1' ? 'Multiple Choice' : 'Theory';

  const topicLine = page2Lines.find((l) => /^Topic\s+\d+/i.test(l.text));
  if (topicLine) {
    const m = topicLine.text.match(/^Topic\s+(\d+)\s*[—–-]\s*([^·]+)/i);
    if (m) {
      topicNumber = m[1].trim();
      title = m[2].trim();
    }
  }

  if (!title) {
    const titleLines = page1Lines
      .filter((l) => l.y > 390 && l.y < 605 && !/CAMBRIDGE|CHEMBRIDGE|BIOLOGY\s+SERIES|TOPICAL/i.test(l.text))
      .map((l) => l.text);
    if (titleLines.length > 0) {
      title = titleLines.join(' ').trim();
    } else if (fileName) {
      title = fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
    } else {
      title = 'Biology 5090 Booklet';
    }
  }

  if (!topicNumber) {
    const badgeLine = page1Lines.find((l) => l.y > 740 && l.minX > 480 && /^\d+$/.test(l.text));
    if (badgeLine) topicNumber = badgeLine.text;
  }

  const subLine = page1Lines.find((l) => /(Multiple Choice|Theory)\s*\//i.test(l.text));
  if (subLine) subtitle = subLine.text;

  const sections: BookletSection[] = [];
  let answerStartPage: number | undefined;
  let examinerCommentaryPage: number | undefined;

  for (const line of page2Lines) {
    const secMatch = line.text.match(/^(\d+\.\d+)\s+(.+?)\s+(\d+(?:[–-]\d+)?\s*\(\d+\))\s+(\d+)$/);
    if (secMatch) {
      sections.push({
        code: secMatch[1],
        title: `${secMatch[1]} ${secMatch[2].trim()}`,
        questionRange: secMatch[3],
        startPage: Number(secMatch[4]),
      });
      continue;
    }

    const ansMatch = line.text.match(
      /^(Answer Key and Explanations|Mark Scheme and Explanations)\s*[—–-]+\s*(\d+)$/i
    );
    if (ansMatch) {
      answerStartPage = Number(ansMatch[2]);
      continue;
    }

    const exMatch = line.text.match(/^Examiner Commentary\s*[—–-]+\s*(\d+)$/i);
    if (exMatch) {
      examinerCommentaryPage = Number(exMatch[1]);
      continue;
    }
  }

  if (!answerStartPage) {
    const p = pages.find((pg) =>
      pg.lines.some((l) =>
        /^(Answer Key and Explanations|Mark Scheme and Explanations|Mark Scheme|Answer Key)$/i.test(
          l.text
        )
      )
    );
    if (p) answerStartPage = p.pageNumber;
  }
  if (!examinerCommentaryPage) {
    const p = pages.find((pg) =>
      pg.lines.some((l) => /^(Examiner Commentary|Examiner Report)$/i.test(l.text))
    );
    if (p) examinerCommentaryPage = p.pageNumber;
  }

  return {
    topicNumber,
    title,
    subtitle,
    sections,
    answerStartPage,
    examinerCommentaryPage,
  };
}

function matchHeaderOnLine(line: VisualLine): {
  index: number;
  label: string;
  sessionLabel: string;
  paperCode: string;
  difficulty: 'EASY' | 'HARD' | 'UNGRADED';
  keyLetter?: McqOption;
  y: number;
} | null {
  if (line.y > 775 || line.y < 48) return null;

  const sessionItem = line.items.find(
    (it) => it.x >= 62 && it.x <= 125 && /^(?:May\/June|Oct\/Nov|Feb\/Mar(?:ch)?)\b/i.test(it.str.trim())
  );
  if (!sessionItem) return null;

  const barItems = line.items.filter((it) => Math.abs(it.y - sessionItem.y) <= 2.4);

  // Pick the question number closest to the badge column (x=55) and session baseline
  // (avoids clipped Cambridge numbers at x~53.2 or x~59.4 sharing the same Y band)
  const numCandidates = barItems
    .filter((it) => it.x >= 45 && it.x <= 66 && /^\d{1,3}$/.test(it.str.trim()))
    .sort((a, b) => {
      const scoreA = Math.abs(a.x - 55) * 2 + Math.abs(a.y - sessionItem.y);
      const scoreB = Math.abs(b.x - 55) * 2 + Math.abs(b.y - sessionItem.y);
      return scoreA - scoreB;
    });

  const first = numCandidates[0];
  if (!first) return null;

  const rightTokens = barItems
    .filter((it) => it.x >= 440)
    .map((it) => it.str.trim())
    .join(' ');

  const keyMatch = rightTokens.match(/\bKEY\s+([A-D])\b/i);
  const codeMatch = rightTokens.match(/((?:5090|0610|5070|0620|0625|5054)\/\d+\/[A-Z\/]+\/\d+)/i);
  const diffMatch = rightTokens.match(/\b(EASY|HARD)\b/i);

  const sessionFull = barItems
    .filter((it) => it.x >= 62 && it.x < 440)
    .map((it) => it.str.trim())
    .join(' ');

  const hasCodeInSession = /(?:5090|0610|5070|0620|0625|5054)\/\d+\/[A-Z\/]+\/\d+/i.test(sessionFull);

  if (!keyMatch && !codeMatch && !hasCodeInSession) return null;

  const idx = Number(first.str.trim());
  const sessStr = sessionItem.str.split('·')[0].trim();
  const paperCode =
    codeMatch?.[1] ||
    sessionFull.match(/((?:5090|0610|5070|0620|0625|5054)\/\d+\/[A-Z\/]+\/\d+)/i)?.[1] ||
    '';

  return {
    index: idx,
    label: `Q${idx} · ${sessStr}`,
    sessionLabel: sessStr,
    paperCode,
    difficulty: (diffMatch?.[1]?.toUpperCase() as 'EASY' | 'HARD') || 'UNGRADED',
    keyLetter: keyMatch ? (keyMatch[1].toUpperCase() as McqOption) : undefined,
    y: first.y,
  };
}

function detectOptionHotspotsForBand(
  page: ExtractedPage,
  yTopPdf: number,
  yBottomPdf: number
): OptionHotspot[] {
  const candidates = page.items.filter(
    (it) =>
      it.y <= yTopPdf &&
      it.y >= yBottomPdf &&
      /^[ABCD]$/.test(it.str.trim()) &&
      it.x >= 58 &&
      it.x <= 500
  );

  if (candidates.length < 4) return [];

  const byLetter: Record<McqOption, RawTextItem[]> = { A: [], B: [], C: [], D: [] };
  for (const c of candidates) {
    const ch = c.str.trim() as McqOption;
    byLetter[ch].push(c);
  }

  if (!byLetter.A.length || !byLetter.B.length || !byLetter.C.length || !byLetter.D.length) {
    return [];
  }

  let bestQuad: {
    A: RawTextItem;
    B: RawTextItem;
    C: RawTextItem;
    D: RawTextItem;
    mode: 'vertical' | 'horizontal' | 'scattered';
  } | null = null;

  // 1. Vertical list: A above B above C above D at ~same X
  for (const a of byLetter.A) {
    const b = byLetter.B.find((it) => Math.abs(it.x - a.x) <= 6 && it.y < a.y - 8);
    const c = b ? byLetter.C.find((it) => Math.abs(it.x - a.x) <= 6 && it.y < b.y - 8) : undefined;
    const d = c ? byLetter.D.find((it) => Math.abs(it.x - a.x) <= 6 && it.y < c.y - 8) : undefined;
    if (b && c && d) {
      bestQuad = { A: a, B: b, C: c, D: d, mode: 'vertical' };
      break;
    }
  }

  // 2. Horizontal row: A, B, C, D left-to-right at ~same Y
  if (!bestQuad) {
    for (const a of byLetter.A) {
      const b = byLetter.B.find((it) => Math.abs(it.y - a.y) <= 10 && it.x > a.x + 25);
      const c = b ? byLetter.C.find((it) => Math.abs(it.y - a.y) <= 10 && it.x > b.x + 25) : undefined;
      const d = c ? byLetter.D.find((it) => Math.abs(it.y - a.y) <= 10 && it.x > c.x + 25) : undefined;
      if (b && c && d) {
        bestQuad = { A: a, B: b, C: c, D: d, mode: 'horizontal' };
        break;
      }
    }
  }

  // 3. Diagram labels / 2x2 grid: take unique or compact letter positions inside question band
  if (!bestQuad) {
    const pickClean = (list: RawTextItem[]): RawTextItem => list[list.length - 1];
    bestQuad = {
      A: pickClean(byLetter.A),
      B: pickClean(byLetter.B),
      C: pickClean(byLetter.C),
      D: pickClean(byLetter.D),
      mode: 'scattered',
    };
  }

  if (!bestQuad) return [];

  const ordered: [McqOption, RawTextItem][] = [
    ['A', bestQuad.A],
    ['B', bestQuad.B],
    ['C', bestQuad.C],
    ['D', bestQuad.D],
  ];

  if (bestQuad.mode === 'vertical') {
    const xStart = Math.max(40, bestQuad.A.x - 8);
    let maxLineX = xStart + 260;
    for (const [, item] of ordered) {
      const rowItems = page.items.filter(
        (it) => Math.abs(it.y - item.y) <= 6 && it.x >= item.x && it.x < 545
      );
      for (const ri of rowItems) {
        maxLineX = Math.max(maxLineX, ri.x + ri.width + 12);
      }
    }
    const xEnd = Math.min(page.width - 42, Math.max(xStart + 240, maxLineX));

    return ordered.map(([opt, item], i) => {
      const prevY = i > 0 ? ordered[i - 1][1].y : item.y + 16;
      const nextY = i < ordered.length - 1 ? ordered[i + 1][1].y : item.y - 16;
      const topGap = Math.min(14, Math.max(10, (prevY - item.y) * 0.48));
      const botGap = Math.min(14, Math.max(8, (item.y - nextY) * 0.48));

      const yTop = item.y + topGap;
      const yBot = item.y - botGap;

      return {
        option: opt,
        x: xStart / page.width,
        y: (page.height - yTop) / page.height,
        width: (xEnd - xStart) / page.width,
        height: (yTop - yBot) / page.height,
      };
    });
  } else if (bestQuad.mode === 'horizontal') {
    return ordered.map(([opt, item], i) => {
      const xLeft = Math.max(40, item.x - 10);
      const nextX =
        i < ordered.length - 1
          ? ordered[i + 1][1].x - 8
          : Math.min(page.width - 44, item.x + 88);
      const widthPts = Math.max(54, Math.min(115, nextX - xLeft));
      const yTop = item.y + 15;
      const yBot = item.y - 9;
      return {
        option: opt,
        x: xLeft / page.width,
        y: (page.height - yTop) / page.height,
        width: widthPts / page.width,
        height: (yTop - yBot) / page.height,
      };
    });
  } else {
    return ordered.map(([opt, item]) => {
      const xLeft = Math.max(36, item.x - 14);
      const xRight = Math.min(page.width - 36, item.x + 26);
      const yTop = Math.min(page.height - 20, item.y + 16);
      const yBot = Math.max(20, item.y - 10);
      return {
        option: opt,
        x: xLeft / page.width,
        y: (page.height - yTop) / page.height,
        width: (xRight - xLeft) / page.width,
        height: (yTop - yBot) / page.height,
      };
    });
  }
}

function extractAnchorsAndKeys(
  pages: ExtractedPage[],
  paperType: PaperType,
  qpStartPage: number,
  qpEndPage: number,
  msStartPage: number,
  msEndPage: number,
  erStartPage?: number,
  erEndPage?: number
): {
  qpAnchors: PdfAnchor[];
  msAnchors: PdfAnchor[];
  erAnchors: PdfAnchor[];
  answerKeys: Record<number, McqOption>;
} {
  const qpAnchors: PdfAnchor[] = [];
  const msAnchors: PdfAnchor[] = [];
  const erAnchors: PdfAnchor[] = [];
  const answerKeys: Record<number, McqOption> = {};

  for (let p = qpStartPage; p <= qpEndPage; p++) {
    const page = pages[p - 1];
    if (!page) continue;

    const ansHeading = page.lines.find((l) =>
      /^(Answer Key and Explanations|Mark Scheme and Explanations)$/i.test(l.text)
    );
    const maxBottomY = ansHeading ? ansHeading.y + 18 : 50;

    const rawMatches: NonNullable<ReturnType<typeof matchHeaderOnLine>>[] = [];
    for (const line of page.lines) {
      if (ansHeading && line.y < ansHeading.y) continue;
      const m = matchHeaderOnLine(line);
      if (m && !m.keyLetter) {
        rawMatches.push(m);
      }
    }

    rawMatches.sort((a, b) => b.y - a.y);

    for (let i = 0; i < rawMatches.length; i++) {
      const m = rawMatches[i];
      const nextM = rawMatches[i + 1];
      const yTopPdf = Math.min(page.height - 45, m.y + 18);
      const yBottomPdf = nextM ? nextM.y + 20 : maxBottomY;
      const yRatio = Math.max(0, Math.min(1, (page.height - yTopPdf) / page.height));

      const hotspots =
        paperType === 'paper1' ? detectOptionHotspotsForBand(page, yTopPdf, yBottomPdf) : [];

      qpAnchors.push({
        questionIndex: m.index,
        label: m.label,
        sessionLabel: m.sessionLabel,
        paperCode: m.paperCode,
        difficulty: m.difficulty,
        pageNumber: p,
        yRatio,
        yTopPdf,
        yBottomPdf,
        hotspots,
      });
    }
  }

  for (let p = msStartPage; p <= msEndPage; p++) {
    const page = pages[p - 1];
    if (!page) continue;

    const ansHeading =
      p === msStartPage
        ? page.lines.find((l) =>
            /^(Answer Key and Explanations|Mark Scheme and Explanations)$/i.test(l.text)
          )
        : undefined;

    const erHeading =
      erStartPage && p === erStartPage
        ? page.lines.find((l) => /^(Examiner Commentary|Examiner Report)$/i.test(l.text))
        : undefined;

    for (const line of page.lines) {
      if (ansHeading && line.y > ansHeading.y) continue;
      if (erHeading && line.y < erHeading.y) continue;
      const m = matchHeaderOnLine(line);
      if (m) {
        if (m.keyLetter) {
          answerKeys[m.index] = m.keyLetter;
        }
        const yTopPdf = Math.min(page.height - 45, m.y + 18);
        const yRatio = Math.max(0, Math.min(1, (page.height - yTopPdf) / page.height));
        msAnchors.push({
          questionIndex: m.index,
          label: m.label,
          sessionLabel: m.sessionLabel,
          paperCode: m.paperCode,
          difficulty: m.difficulty,
          pageNumber: p,
          yRatio,
          yTopPdf,
          yBottomPdf: 50,
          hotspots: [],
        });
      }
    }
  }

  const seenEr = new Set<number>();
  if (erStartPage && erEndPage) {
    for (let p = erStartPage; p <= erEndPage; p++) {
      const page = pages[p - 1];
      if (!page) continue;
      const erHeading =
        p === erStartPage
          ? page.lines.find((l) => /^(Examiner Commentary|Examiner Report)$/i.test(l.text))
          : undefined;
      for (const line of page.lines) {
        if (erHeading && line.y > erHeading.y) continue;
        if (line.y > 775 || line.y < 55) continue;
        const m = line.text.match(/^QUESTION\s+(\d+)\s*·\s*(.+)$/i);
        if (m) {
          const idx = Number(m[1]);
          if (seenEr.has(idx)) continue;
          seenEr.add(idx);
          const yTopPdf = Math.min(page.height - 45, line.y + 18);
          const yRatio = Math.max(0, Math.min(1, (page.height - yTopPdf) / page.height));
          erAnchors.push({
            questionIndex: idx,
            label: `Q${idx} · ${m[2].trim()}`,
            sessionLabel: m[2].trim(),
            paperCode: '',
            difficulty: 'UNGRADED',
            pageNumber: p,
            yRatio,
            yTopPdf,
            yBottomPdf: 50,
            hotspots: [],
          });
        }
      }
    }
  }

  return {
    qpAnchors: qpAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    msAnchors: msAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    erAnchors: erAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    answerKeys,
  };
}

function detectCurriculumLevel(override?: CurriculumLevel): CurriculumLevel {
  return override ?? 'olevel';
}

export async function parseBookletDocument(
  doc: PDFDocumentProxy,
  options: {
    id: string;
    sourceType: 'bundled' | 'uploaded';
    url?: string;
    fileName?: string;
    overridePaperType?: PaperType;
    overrideLevel?: CurriculumLevel;
    overrideTitle?: string;
  }
): Promise<BookletData> {
  const pages = await extractAllPages(doc);

  const level = detectCurriculumLevel(options.overrideLevel);
  const paperType = detectPaperType(pages, options.overridePaperType);
  const meta = parseMetadata(pages, paperType, options.fileName);
  const title = options.overrideTitle?.trim() || meta.title;

  const pageDims: PageDimensions[] = pages.map((p) => ({
    pageNumber: p.pageNumber,
    width: p.width,
    height: p.height,
  }));

  const qpStartPage = 1;
  let qpEndPage = pages.length;
  if (meta.answerStartPage) {
    const ansPg = pages[meta.answerStartPage - 1];
    const ansHeading = ansPg?.lines.find((l) =>
      /^(Answer Key and Explanations|Mark Scheme and Explanations|Mark Scheme|Answer Key)$/i.test(
        l.text
      )
    );
    qpEndPage =
      ansHeading && ansHeading.y > 700 ? Math.max(1, meta.answerStartPage - 1) : meta.answerStartPage;
  }

  const msStartPage = meta.answerStartPage ?? 1;
  let msEndPage = pages.length;
  if (meta.examinerCommentaryPage) {
    const erPg = pages[meta.examinerCommentaryPage - 1];
    const erHeading = erPg?.lines.find((l) =>
      /^(Examiner Commentary|Examiner Report)$/i.test(l.text)
    );
    msEndPage =
      erHeading && erHeading.y > 700
        ? Math.max(msStartPage, meta.examinerCommentaryPage - 1)
        : meta.examinerCommentaryPage;
  }

  const erStartPage = meta.examinerCommentaryPage;
  const erEndPage = erStartPage ? pages.length : undefined;

  const { qpAnchors, msAnchors, erAnchors, answerKeys } = extractAnchorsAndKeys(
    pages,
    paperType,
    qpStartPage,
    qpEndPage,
    msStartPage,
    msEndPage,
    erStartPage,
    erEndPage
  );

  const coverText = pages.slice(0, 2).map((p) => p.rawText).join('\n');
  const detectedCode = coverText.match(/\b(5090)\b/)?.[1] ?? '5090';

  return {
    id: options.id,
    title,
    topicNumber: meta.topicNumber,
    level,
    paperType,
    paperLabel: paperType === 'paper1' ? `${detectedCode} · Paper 1` : `${detectedCode} · Paper 2`,
    subtitle: meta.subtitle,
    pageCount: doc.numPages,
    sourceType: options.sourceType,
    url: options.url,
    addedAt: Date.now(),
    pages: pageDims,
    sections: meta.sections,
    qpStartPage,
    qpEndPage,
    msStartPage,
    msEndPage,
    erStartPage,
    erEndPage,
    qpAnchors,
    msAnchors,
    erAnchors,
    answerKeys,
  };
}

export function formatSessionFromPaperCode(paperCode: string): string {
  const m = paperCode.match(/\/([MFON])\/([JMN])\/(\d{2})/i);
  if (!m) return 'Past Paper';
  const yr = 2000 + Number(m[3]);
  const code = `${m[1].toUpperCase()}/${m[2].toUpperCase()}`;
  if (code === 'M/J') return `May/June ${yr}`;
  if (code === 'O/N') return `Oct/Nov ${yr}`;
  if (code === 'F/M') return `Feb/Mar ${yr}`;
  return String(yr);
}

export async function parseBookletTriplet(
  qpDoc: PDFDocumentProxy,
  msDoc: PDFDocumentProxy | null,
  erDoc: PDFDocumentProxy | null,
  options: {
    id: string;
    sourceType: 'bundled' | 'uploaded';
    url?: string;
    msUrl?: string;
    erUrl?: string;
    overridePaperType?: PaperType;
    overrideLevel?: CurriculumLevel;
    overrideTitle?: string;
  }
): Promise<BookletData> {
  const qpPages = await extractAllPages(qpDoc);
  const msPagesExtracted = msDoc ? await extractAllPages(msDoc) : [];
  const erPagesExtracted = erDoc ? await extractAllPages(erDoc) : [];

  const level = detectCurriculumLevel(options.overrideLevel);
  const coverText = qpPages[0]?.rawText ?? '';
  const paperType: PaperType =
    options.overridePaperType ??
    (/Paper\s*1|Multiple Choice/i.test(coverText) ? 'paper1' : 'paper2');

  const findCleanUnitHeader = (pgList: ExtractedPage[]) => {
    for (const pg of pgList.slice(1, 3)) {
      for (const it of pg.items) {
        const m = it.str.trim().match(/^Unit\s+(\d+)\s*·\s*(.+)$/i);
        if (m) return { num: m[1].trim(), title: m[2].trim() };
      }
    }
    return null;
  };
  const headerUnit = findCleanUnitHeader(qpPages) ?? findCleanUnitHeader(msPagesExtracted);
  const unitCoverMatch = coverText.match(/\bUNIT\s+(\d+)\b/i);
  const topicNumber = headerUnit?.num ?? unitCoverMatch?.[1] ?? '';

  let title = options.overrideTitle?.trim() || headerUnit?.title || '';
  if (!title && qpPages[0]) {
    const titleLines = qpPages[0].lines
      .filter(
        (l) =>
          l.y > 460 &&
          l.y < 515 &&
          !/^(UNIT\s+\d+|PRACTICE WORKSHEET|MARK SCHEME|EXAMINER REPORT|O Level)/i.test(l.text)
      )
      .map((l) => l.text);
    if (titleLines.length > 0) {
      title = titleLines.join(' ').trim();
    }
  }
  if (!title) title = `Biology Unit ${topicNumber || options.id}`;

  const sessRange = coverText.match(/Sessions\s+([0-9–-]+)/i)?.[1] ?? '2016–2026';
  const subtitle = `${paperType === 'paper1' ? 'Paper 1 Multiple Choice' : 'Paper 2 Theory'} · ${sessRange}`;

  // Collect subsection start pages across qpPages[1..]
  const sectionStartMap = new Map<string, number>();
  for (let i = 1; i < qpPages.length; i++) {
    const pg = qpPages[i];
    for (const line of pg.lines) {
      const m = line.text.match(/^(\d+\.\d+)\s+/);
      if (m && line.y > 700 && !sectionStartMap.has(m[1])) {
        sectionStartMap.set(m[1], pg.pageNumber);
      }
    }
  }

  const sections: BookletSection[] = [];
  if (qpPages[0]) {
    let runningQ = 1;
    for (const line of qpPages[0].lines) {
      const m = line.text.match(/^(\d+\.\d+)\s+(.+?)\s*·\s*(\d+)\s+questions?/i);
      if (m) {
        const code = m[1];
        const count = Number(m[3]);
        const endQ = runningQ + count - 1;
        sections.push({
          code,
          title: `${code} ${m[2].trim()}`,
          questionRange: count > 1 ? `${runningQ}–${endQ} (${count})` : `${runningQ} (1)`,
          startPage: sectionStartMap.get(code) ?? 2,
        });
        runningQ = endQ + 1;
      }
    }
  }

  // Extract BioOClock citations [5090/... Q# ...] and paired badge numbers in headerFonts
  interface CitationInfo {
    pageNumber: number;
    y: number;
    paperCode: string;
    sessionLabel: string;
  }
  const citations: CitationInfo[] = [];
  const badgeCandidates: { pageNumber: number; y: number; num: number }[] = [];

  for (let i = 1; i < qpPages.length; i++) {
    const pg = qpPages[i];
    const headerFonts = new Set<string>();
    for (const it of pg.items) {
      const s = it.str.trim();
      if (
        it.fontName &&
        (/^Unit \d+ ·/.test(s) ||
          /^O Level · 5090$/.test(s) ||
          /^\d+\.\d+\s+\S/.test(s) ||
          /^Yousaf Shahbaz/.test(s) ||
          /^Instagram/.test(s))
      ) {
        headerFonts.add(it.fontName);
      }
    }

    for (const it of pg.items) {
      const s = it.str.trim();
      if (Math.abs(it.x - 62) <= 2 && /^\[\d{4}\/\d+\/[A-Z\/]+\/\d+\s+Q\d+/i.test(s)) {
        const codeMatch = s.match(/^\[([^\]]+?)(?:\s*·\s*also|\])/i);
        const paperCode = (codeMatch?.[1] ?? s.replace(/^\[|\]$/g, '')).trim();
        citations.push({
          pageNumber: pg.pageNumber,
          y: it.y,
          paperCode,
          sessionLabel: formatSessionFromPaperCode(paperCode),
        });
      }
      if (
        (headerFonts.size === 0 || (it.fontName && headerFonts.has(it.fontName))) &&
        it.x >= 25 &&
        it.x <= 60 &&
        it.y >= 35 &&
        it.y <= 785 &&
        /^\d{1,3}$/.test(s)
      ) {
        badgeCandidates.push({ pageNumber: pg.pageNumber, y: it.y, num: Number(s) });
      }
    }
  }

  const qpAnchors: PdfAnchor[] = [];
  let nextQ = 1;
  for (const b of badgeCandidates) {
    if (b.num !== nextQ) continue;
    const cCurr = citations[nextQ - 1];
    const cPrev = nextQ > 1 ? citations[nextQ - 2] : undefined;
    const afterPrev =
      !cPrev ||
      b.pageNumber > cPrev.pageNumber ||
      (b.pageNumber === cPrev.pageNumber && b.y < cPrev.y - 4);
    const beforeCurr =
      Boolean(cCurr) &&
      (b.pageNumber < cCurr.pageNumber ||
        (b.pageNumber === cCurr.pageNumber && b.y > cCurr.y + 8));

    if (afterPrev && beforeCurr && cCurr) {
      const pg = qpPages[b.pageNumber - 1];
      const yTopPdf = Math.min(pg.height - 40, b.y + 14);
      const yBottomPdf = cCurr.pageNumber === b.pageNumber ? cCurr.y + 6 : 40;
      const yRatio = Math.max(0, Math.min(1, (pg.height - yTopPdf) / pg.height));
      const hotspots =
        paperType === 'paper1' ? detectOptionHotspotsForBand(pg, b.y + 4, yBottomPdf) : [];

      qpAnchors.push({
        questionIndex: nextQ,
        label: `Q${nextQ} · ${cCurr.sessionLabel}`,
        sessionLabel: cCurr.sessionLabel,
        paperCode: cCurr.paperCode,
        difficulty: 'UNGRADED',
        pageNumber: b.pageNumber,
        yRatio,
        yTopPdf,
        yBottomPdf,
        hotspots,
      });
      nextQ++;
    }
  }

  // Extract MS Anchors and Answer Keys from 2_Mark_Scheme.pdf
  const msAnchors: PdfAnchor[] = [];
  const answerKeys: Record<number, McqOption> = {};
  for (let i = 1; i < msPagesExtracted.length; i++) {
    const pg = msPagesExtracted[i];
    if (paperType === 'paper1') {
      const qNums = pg.items.filter(
        (it) => it.x >= 46 && it.x <= 58 && it.y > 35 && /^\d{1,3}$/.test(it.str.trim())
      );
      for (const q of qNums) {
        const idx = Number(q.str.trim());
        const ansItem = pg.items.find(
          (it) =>
            Math.abs(it.y - q.y) <= 4 &&
            it.x >= 120 &&
            it.x <= 165 &&
            /^[ABCD]$/i.test(it.str.trim())
        );
        const srcItem = pg.items.find((it) => Math.abs(it.y - q.y) <= 4 && it.x >= 230);
        if (ansItem) {
          answerKeys[idx] = ansItem.str.trim().toUpperCase() as McqOption;
        }
        const paperCode = srcItem?.str.trim() ?? '';
        const sessionLabel = formatSessionFromPaperCode(paperCode);
        const yTopPdf = Math.min(pg.height - 30, q.y + 14);
        const yRatio = Math.max(0, Math.min(1, (pg.height - yTopPdf) / pg.height));
        msAnchors.push({
          questionIndex: idx,
          label: `Q${idx} · ${sessionLabel}`,
          sessionLabel,
          paperCode,
          difficulty: 'UNGRADED',
          pageNumber: pg.pageNumber,
          yRatio,
          yTopPdf,
          yBottomPdf: 40,
          hotspots: [],
        });
      }
    } else {
      const qHeaders = pg.items.filter(
        (it) => it.x >= 34 && it.x <= 48 && /^Question\s+(\d+)$/i.test(it.str.trim())
      );
      for (const qh of qHeaders) {
        const idx = Number(qh.str.trim().match(/\d+/)?.[0] ?? 0);
        if (!idx) continue;
        const citeItem = pg.items.find(
          (it) => Math.abs(it.y - qh.y) <= 4 && it.x >= 115 && /^\[/.test(it.str.trim())
        );
        const paperCode = citeItem?.str.trim().replace(/^\[|\]$/g, '') ?? '';
        const sessionLabel = formatSessionFromPaperCode(paperCode);
        const yTopPdf = Math.min(pg.height - 30, qh.y + 14);
        const yRatio = Math.max(0, Math.min(1, (pg.height - yTopPdf) / pg.height));
        msAnchors.push({
          questionIndex: idx,
          label: `Q${idx} · ${sessionLabel}`,
          sessionLabel,
          paperCode,
          difficulty: 'UNGRADED',
          pageNumber: pg.pageNumber,
          yRatio,
          yTopPdf,
          yBottomPdf: 40,
          hotspots: [],
        });
      }
    }
  }

  // Extract ER Anchors from 3_Examiner_Report.pdf
  const erAnchors: PdfAnchor[] = [];
  for (let i = 1; i < erPagesExtracted.length; i++) {
    const pg = erPagesExtracted[i];
    if (paperType === 'paper1') {
      const qNums = pg.items.filter(
        (it) => it.x >= 34 && it.x <= 46 && it.y > 30 && /^\d{1,3}$/.test(it.str.trim())
      );
      for (const q of qNums) {
        const idx = Number(q.str.trim());
        const ansItem = pg.items.find(
          (it) =>
            Math.abs(it.y - q.y) <= 4 &&
            it.x >= 62 &&
            it.x <= 82 &&
            /^Answer\s+[ABCD]$/i.test(it.str.trim())
        );
        if (!ansItem) continue;
        const citeItem = pg.items.find(
          (it) => Math.abs(it.y - q.y) <= 4 && it.x >= 350 && /^\d{4}\//.test(it.str.trim())
        );
        const paperCode = citeItem?.str.trim() ?? '';
        const sessionLabel = formatSessionFromPaperCode(paperCode);
        const yTopPdf = Math.min(pg.height - 30, q.y + 14);
        const yRatio = Math.max(0, Math.min(1, (pg.height - yTopPdf) / pg.height));
        erAnchors.push({
          questionIndex: idx,
          label: `Q${idx} · ${sessionLabel}`,
          sessionLabel,
          paperCode,
          difficulty: 'UNGRADED',
          pageNumber: pg.pageNumber,
          yRatio,
          yTopPdf,
          yBottomPdf: 40,
          hotspots: [],
        });
      }
    } else {
      const qHeaders = pg.items.filter(
        (it) => it.x >= 34 && it.x <= 48 && /^Question\s+(\d+)$/i.test(it.str.trim())
      );
      for (const qh of qHeaders) {
        const idx = Number(qh.str.trim().match(/\d+/)?.[0] ?? 0);
        if (!idx) continue;
        const citeItem = pg.items.find(
          (it) => Math.abs(it.y - qh.y) <= 4 && it.x >= 115 && /^\[/.test(it.str.trim())
        );
        const paperCode = citeItem?.str.trim().replace(/^\[|\]$/g, '') ?? '';
        const sessionLabel = formatSessionFromPaperCode(paperCode);
        const yTopPdf = Math.min(pg.height - 30, qh.y + 14);
        const yRatio = Math.max(0, Math.min(1, (pg.height - yTopPdf) / pg.height));
        erAnchors.push({
          questionIndex: idx,
          label: `Q${idx} · ${sessionLabel}`,
          sessionLabel,
          paperCode,
          difficulty: 'UNGRADED',
          pageNumber: pg.pageNumber,
          yRatio,
          yTopPdf,
          yBottomPdf: 40,
          hotspots: [],
        });
      }
    }
  }

  const toDims = (list: ExtractedPage[]): PageDimensions[] =>
    list.map((p) => ({ pageNumber: p.pageNumber, width: p.width, height: p.height }));

  const qpDims = toDims(qpPages);
  const msDims = msPagesExtracted.length > 0 ? toDims(msPagesExtracted) : undefined;
  const erDims = erPagesExtracted.length > 0 ? toDims(erPagesExtracted) : undefined;

  return {
    id: options.id,
    title,
    topicNumber,
    level,
    paperType,
    paperLabel: paperType === 'paper1' ? '5090 · Paper 1' : '5090 · Paper 2',
    subtitle,
    pageCount: qpDoc.numPages,
    sourceType: options.sourceType,
    url: options.url,
    msUrl: options.msUrl,
    erUrl: options.erUrl,
    addedAt: Date.now(),
    pages: qpDims,
    msPages: msDims,
    erPages: erDims,
    sections,
    qpStartPage: 1,
    qpEndPage: qpDoc.numPages,
    msStartPage: 1,
    msEndPage: msDoc ? msDoc.numPages : qpDoc.numPages,
    erStartPage: erDoc ? 1 : undefined,
    erEndPage: erDoc ? erDoc.numPages : undefined,
    qpAnchors: qpAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    msAnchors: msAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    erAnchors: erAnchors.sort((a, b) => a.questionIndex - b.questionIndex),
    answerKeys,
  };
}
