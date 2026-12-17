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
  visibleItems?: RawTextItem[];
  lines: VisualLine[];
  rawText: string;
}

export type PdfOpsMap = Record<string, number>;

// Standard pdfjs-dist OPS integer codes (overridden cleanly if caller passes pdfjsLib.OPS)
const DEFAULT_PDF_OPS: PdfOpsMap = {
  save: 10,
  restore: 11,
  transform: 12,
  clip: 29,
  eoClip: 30,
  beginText: 31,
  setCharSpacing: 33,
  setWordSpacing: 34,
  setHScale: 35,
  setLeading: 36,
  setFont: 37,
  setTextRenderingMode: 38,
  setTextRise: 39,
  moveText: 40,
  setLeadingMoveText: 41,
  setTextMatrix: 42,
  nextLine: 43,
  showText: 44,
  showSpacedText: 45,
  nextLineShowText: 46,
  nextLineSetSpacingShowText: 47,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  constructPath: 91,
};

function mulMat(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformRect(m: number[], rect: number[]): [number, number, number, number] {
  const [x1, y1, x2, y2] = rect;
  const xA = m[0] * x1 + m[2] * y1 + m[4];
  const yA = m[1] * x1 + m[3] * y1 + m[5];
  const xB = m[0] * x2 + m[2] * y1 + m[4];
  const yB = m[1] * x2 + m[3] * y1 + m[5];
  const xC = m[0] * x1 + m[2] * y2 + m[4];
  const yC = m[1] * x1 + m[3] * y2 + m[5];
  const xD = m[0] * x2 + m[2] * y2 + m[4];
  const yD = m[1] * x2 + m[3] * y2 + m[5];
  return [
    Math.min(xA, xB, xC, xD),
    Math.min(yA, yB, yC, yD),
    Math.max(xA, xB, xC, xD),
    Math.max(yA, yB, yC, yD),
  ];
}

function intersectRect(
  a: [number, number, number, number],
  b: [number, number, number, number]
): [number, number, number, number] {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

function extractClippedVisibleItems(
  opList: { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> },
  pageWidth: number,
  pageHeight: number,
  viewBoxOriginX = 0,
  viewBoxOriginY = 0,
  opsMap?: PdfOpsMap
): RawTextItem[] {
  const OPS = { ...DEFAULT_PDF_OPS, ...opsMap };
  const stack: Array<{
    ctm: number[];
    clip: [number, number, number, number];
    charSpacing: number;
    wordSpacing: number;
    hScale: number;
    leading: number;
    fontSize: number;
    fontName: string;
    textRise: number;
    textRenderingMode: number;
  }> = [];

  let ctm = [1, 0, 0, 1, 0, 0];
  let clip: [number, number, number, number] = [
    viewBoxOriginX,
    viewBoxOriginY,
    viewBoxOriginX + pageWidth,
    viewBoxOriginY + pageHeight,
  ];
  let pendingClip = false;

  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let fontSize = 1;
  let leading = 0;
  let charSpacing = 0;
  let wordSpacing = 0;
  let hScale = 1;
  let textRise = 0;
  let fontName = '';
  let textRenderingMode = 0;

  const items: RawTextItem[] = [];
  const fn = opList.fnArray;
  const args = opList.argsArray;

  const showGlyphArray = (glyphs: unknown[]) => {
    if (textRenderingMode === 3) return;
    let curStr = '';
    let startX: number | null = null;
    let startY: number | null = null;
    let prevGlyphRight: number | null = null;

    const trmStart = mulMat(ctm, [tm[0], tm[1], tm[2], tm[3], tm[4], tm[5] + textRise]);
    const effSize =
      Math.hypot(trmStart[2], trmStart[3]) * Math.abs(fontSize) ||
      Math.hypot(trmStart[0], trmStart[1]) * Math.abs(fontSize) ||
      10;

    const flush = () => {
      const trimmed = curStr.trim();
      if (trimmed && startX !== null && startY !== null && prevGlyphRight !== null) {
        items.push({
          str: trimmed,
          x: startX - viewBoxOriginX,
          y: startY - viewBoxOriginY,
          width: Math.max(0, prevGlyphRight - startX),
          height: effSize,
          fontName,
        });
      }
      curStr = '';
      startX = null;
      startY = null;
      prevGlyphRight = null;
    };

    for (const g of glyphs) {
      if (typeof g === 'number') {
        const dx = (-g / 1000) * fontSize * hScale;
        tm = mulMat(tm, [1, 0, 0, 1, dx, 0]);
      } else if (g && typeof g === 'object') {
        const glyphObj = g as { width?: number; unicode?: string; isSpace?: boolean };
        const glyphWText = ((glyphObj.width || 0) / 1000) * fontSize * hScale;
        const glyphAdvance =
          glyphWText + (charSpacing + (glyphObj.isSpace ? wordSpacing : 0)) * hScale;
        const glyphTrm = mulMat(ctm, [tm[0], tm[1], tm[2], tm[3], tm[4], tm[5] + textRise]);
        const gx = glyphTrm[4];
        const gy = glyphTrm[5];
        const scaleX = Math.hypot(glyphTrm[0], glyphTrm[1]);
        const gw = glyphWText * scaleX;
        const cx = gx + gw * 0.5;
        const cy = gy + effSize * 0.35;
        const visible =
          cx >= clip[0] - 1 && cx <= clip[2] + 1 && cy >= clip[1] - 1 && cy <= clip[3] + 1;

        tm = mulMat(tm, [1, 0, 0, 1, glyphAdvance, 0]);

        if (visible && glyphObj.unicode) {
          if (!glyphObj.unicode.trim()) {
            if (curStr) flush();
            continue;
          }
          if (
            prevGlyphRight !== null &&
            Math.abs(gx - prevGlyphRight) > Math.max(2.2, effSize * 0.25)
          ) {
            flush();
          }
          if (startX === null) {
            startX = gx;
            startY = gy;
          }
          curStr += glyphObj.unicode;
          prevGlyphRight = gx + gw;
        }
      }
    }
    flush();
  };

  for (let i = 0; i < fn.length; i++) {
    const op = fn[i];
    const a = args[i] as unknown[];

    if (op === OPS.save) {
      stack.push({
        ctm: [...ctm],
        clip: [...clip],
        charSpacing,
        wordSpacing,
        hScale,
        leading,
        fontSize,
        fontName,
        textRise,
        textRenderingMode,
      });
    } else if (op === OPS.restore) {
      const s = stack.pop();
      if (s) {
        ctm = s.ctm;
        clip = s.clip;
        charSpacing = s.charSpacing;
        wordSpacing = s.wordSpacing;
        hScale = s.hScale;
        leading = s.leading;
        fontSize = s.fontSize;
        fontName = s.fontName;
        textRise = s.textRise;
        textRenderingMode = s.textRenderingMode;
      }
      pendingClip = false;
    } else if (op === OPS.paintFormXObjectBegin) {
      stack.push({
        ctm: [...ctm],
        clip: [...clip],
        charSpacing,
        wordSpacing,
        hScale,
        leading,
        fontSize,
        fontName,
        textRise,
        textRenderingMode,
      });
      const m = a?.[0] as ArrayLike<number> | undefined;
      if (m && m.length >= 6) {
        ctm = mulMat(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
      }
      const bbox = a?.[1] as ArrayLike<number> | undefined;
      if (bbox && bbox.length >= 4) {
        clip = intersectRect(clip, transformRect(ctm, [bbox[0], bbox[1], bbox[2], bbox[3]]));
      }
    } else if (op === OPS.paintFormXObjectEnd) {
      const s = stack.pop();
      if (s) {
        ctm = s.ctm;
        clip = s.clip;
        charSpacing = s.charSpacing;
        wordSpacing = s.wordSpacing;
        hScale = s.hScale;
        leading = s.leading;
        fontSize = s.fontSize;
        fontName = s.fontName;
        textRise = s.textRise;
        textRenderingMode = s.textRenderingMode;
      }
    } else if (op === OPS.transform) {
      const m = a as number[];
      if (m && m.length >= 6) ctm = mulMat(ctm, m);
    } else if (op === OPS.clip || op === OPS.eoClip) {
      pendingClip = true;
    } else if (op === OPS.constructPath) {
      const minMax = a?.[2] as ArrayLike<number> | undefined;
      if (pendingClip && minMax && minMax.length === 4) {
        clip = intersectRect(
          clip,
          transformRect(ctm, [minMax[0], minMax[1], minMax[2], minMax[3]])
        );
      }
      pendingClip = false;
    } else if (op === OPS.beginText) {
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (op === OPS.setFont) {
      fontName = String(a[0] ?? '');
      fontSize = Number(a[1] ?? 1);
    } else if (op === OPS.setLeading) {
      leading = Number(a[0] ?? 0);
    } else if (op === OPS.setCharSpacing) {
      charSpacing = Number(a[0] ?? 0);
    } else if (op === OPS.setWordSpacing) {
      wordSpacing = Number(a[0] ?? 0);
    } else if (op === OPS.setHScale) {
      hScale = Number(a[0] ?? 100) / 100;
    } else if (op === OPS.setTextRise) {
      textRise = Number(a[0] ?? 0);
    } else if (op === OPS.setTextRenderingMode) {
      textRenderingMode = Number(a[0] ?? 0);
    } else if (op === OPS.setTextMatrix) {
      const m = a[0] as ArrayLike<number>;
      tm = [m[0], m[1], m[2], m[3], m[4], m[5]];
      tlm = [...tm];
    } else if (op === OPS.moveText) {
      tlm = mulMat(tlm, [1, 0, 0, 1, Number(a[0] ?? 0), Number(a[1] ?? 0)]);
      tm = [...tlm];
    } else if (op === OPS.setLeadingMoveText) {
      leading = -Number(a[1] ?? 0);
      tlm = mulMat(tlm, [1, 0, 0, 1, Number(a[0] ?? 0), Number(a[1] ?? 0)]);
      tm = [...tlm];
    } else if (op === OPS.nextLine) {
      tlm = mulMat(tlm, [1, 0, 0, 1, 0, -leading]);
      tm = [...tlm];
    } else if (op === OPS.showText || op === OPS.showSpacedText) {
      showGlyphArray((a?.[0] as unknown[]) || []);
    } else if (op === OPS.nextLineShowText) {
      tlm = mulMat(tlm, [1, 0, 0, 1, 0, -leading]);
      tm = [...tlm];
      showGlyphArray((a?.[0] as unknown[]) || []);
    } else if (op === OPS.nextLineSetSpacingShowText) {
      wordSpacing = Number(a[0] ?? 0);
      charSpacing = Number(a[1] ?? 0);
      tlm = mulMat(tlm, [1, 0, 0, 1, 0, -leading]);
      tm = [...tlm];
      showGlyphArray((a?.[2] as unknown[]) || []);
    }
  }

  return items;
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

async function extractAllPages(
  doc: PDFDocumentProxy,
  extractVisibleForHotspots = false,
  opsMap?: PdfOpsMap
): Promise<ExtractedPage[]> {
  const pages: ExtractedPage[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const vx0 = vp.viewBox?.[0] ?? 0;
    const vy0 = vp.viewBox?.[1] ?? 0;
    const tc = await page.getTextContent();
    const rawItems: RawTextItem[] = [];
    for (const item of tc.items) {
      if ('str' in item && item.str) {
        const transform = item.transform as number[];
        rawItems.push({
          x: transform[4] - vx0,
          y: transform[5] - vy0,
          width: item.width || 0,
          height: item.height || Math.abs(transform[3]) || 10,
          str: item.str,
          fontName: 'fontName' in item ? (item.fontName as string) : undefined,
        });
      }
    }

    let visibleItems: RawTextItem[] | undefined;
    if (extractVisibleForHotspots && typeof page.getOperatorList === 'function') {
      try {
        const opList = await page.getOperatorList();
        visibleItems = extractClippedVisibleItems(
          opList,
          vp.width,
          vp.height,
          vx0,
          vy0,
          opsMap
        );
      } catch {
        visibleItems = undefined;
      }
    }

    const lines = groupItemsIntoLines(rawItems);
    pages.push({
      pageNumber: p,
      width: vp.width,
      height: vp.height,
      items: rawItems,
      visibleItems,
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
  const sourceItems = page.visibleItems ?? page.items;
  const bandItems = sourceItems.filter((it) => it.y <= yTopPdf && it.y >= yBottomPdf);
  const rawAbcd = bandItems.filter(
    (it) => /^[ABCD]$/.test(it.str.trim()) && it.x >= 45 && it.x <= page.width - 36
  );

  if (rawAbcd.length < 4) return [];

  // Exclude unit labels such as "°C" where degree sign immediately precedes "C"
  const candidates = rawAbcd.filter((it) => {
    if (it.str.trim() === 'C') {
      const deg = bandItems.find(
        (o) =>
          o.str.includes('°') &&
          Math.abs(o.y - it.y) <= 4 &&
          it.x - (o.x + o.width) >= -2 &&
          it.x - (o.x + o.width) <= 8
      );
      if (deg) return false;
    }
    return true;
  });

  const byLetter: Record<McqOption, RawTextItem[]> = { A: [], B: [], C: [], D: [] };
  for (const c of candidates) {
    const ch = c.str.trim() as McqOption;
    byLetter[ch].push(c);
  }

  if (!byLetter.A.length || !byLetter.B.length || !byLetter.C.length || !byLetter.D.length) {
    return [];
  }

  const hasCommaAfter = (it: RawTextItem) =>
    bandItems.some(
      (o) =>
        o !== it &&
        Math.abs(o.y - it.y) <= 3 &&
        o.x >= it.x + it.width - 1 &&
        o.x - (it.x + it.width) <= 5 &&
        /^[,;]/.test(o.str.trim())
    );

  const hasWordBefore = (it: RawTextItem) =>
    bandItems.some(
      (o) =>
        o !== it &&
        Math.abs(o.y - it.y) <= 3 &&
        o.x < it.x &&
        it.x - (o.x + o.width) >= -1 &&
        it.x - (o.x + o.width) <= 4.5 &&
        /[a-z]{2,}$/i.test(o.str.trim())
    );

  type LayoutMode = 'vertical' | 'horizontal' | 'grid2x2' | 'diagram';
  interface QuadCandidate {
    A: RawTextItem;
    B: RawTextItem;
    C: RawTextItem;
    D: RawTextItem;
    mode: LayoutMode;
    score: number;
  }

  const pickBest = (
    cur: QuadCandidate | null,
    next: QuadCandidate | null
  ): QuadCandidate | null => {
    if (!next) return cur;
    if (!cur || next.score < cur.score) return next;
    return cur;
  };

  let bestQuad: QuadCandidate | null = null;

  // 1. Vertical list: A above B above C above D at ~same X (scored for regular spacing & font match)
  for (const a of byLetter.A) {
    if (hasCommaAfter(a) || hasWordBefore(a)) continue;
    for (const b of byLetter.B) {
      if (Math.abs(b.x - a.x) > 6 || b.y >= a.y - 8) continue;
      const g1 = a.y - b.y;
      if (g1 > 120) continue;
      for (const c of byLetter.C) {
        if (Math.abs(c.x - a.x) > 6 || c.y >= b.y - 8) continue;
        const g2 = b.y - c.y;
        if (g2 > 120) continue;
        for (const d of byLetter.D) {
          if (Math.abs(d.x - a.x) > 6 || d.y >= c.y - 8) continue;
          const g3 = c.y - d.y;
          if (g3 > 120) continue;
          const sameFont = new Set([a.fontName, b.fontName, c.fontName, d.fontName]).size === 1;
          const gapIrreg = Math.abs(g1 - g2) + Math.abs(g2 - g3) + Math.abs(g1 - g3);
          const xSpread = Math.max(a.x, b.x, c.x, d.x) - Math.min(a.x, b.x, c.x, d.x);
          const score = (sameFont ? 0 : 200) + gapIrreg * 2 + xSpread * 3 + a.y * 0.01;
          bestQuad = pickBest(bestQuad, { A: a, B: b, C: c, D: d, mode: 'vertical', score });
        }
      }
    }
  }

  // 2. Horizontal row: A, B, C, D left-to-right at ~same Y
  if (!bestQuad) {
    for (const a of byLetter.A) {
      if (hasCommaAfter(a)) continue;
      for (const b of byLetter.B) {
        if (Math.abs(b.y - a.y) > 14 || b.x <= a.x + 16 || hasCommaAfter(b)) continue;
        for (const c of byLetter.C) {
          if (Math.abs(c.y - a.y) > 14 || c.x <= b.x + 16 || hasCommaAfter(c)) continue;
          for (const d of byLetter.D) {
            if (Math.abs(d.y - a.y) > 14 || d.x <= c.x + 16) continue;
            const dx1 = b.x - a.x;
            const dx2 = c.x - b.x;
            const dx3 = d.x - c.x;
            const minDx = Math.min(dx1, dx2, dx3);
            const ySpread = Math.max(a.y, b.y, c.y, d.y) - Math.min(a.y, b.y, c.y, d.y);
            const dxIrreg = Math.abs(dx1 - dx2) + Math.abs(dx2 - dx3);
            const sameFont = new Set([a.fontName, b.fontName, c.fontName, d.fontName]).size === 1;
            const wordPen = [a, b, c, d].filter(hasWordBefore).length * 40;
            const score =
              (sameFont ? 0 : 200) +
              wordPen +
              ySpread * 6 +
              dxIrreg * 0.3 +
              (minDx < 22 ? 80 : 0) +
              a.y * 0.01;
            bestQuad = pickBest(bestQuad, { A: a, B: b, C: c, D: d, mode: 'horizontal', score });
          }
        }
      }
    }
  }

  // 3. 2x2 Grid: A (top-left), B (top-right), C (bottom-left), D (bottom-right)
  if (!bestQuad) {
    for (const a of byLetter.A) {
      for (const b of byLetter.B) {
        if (b.x <= a.x + 35 || Math.abs(b.y - a.y) > 18) continue;
        for (const c of byLetter.C) {
          if (c.y >= a.y - 25 || Math.abs(c.x - a.x) > 25) continue;
          for (const d of byLetter.D) {
            if (d.x <= c.x + 35 || Math.abs(d.y - c.y) > 18 || Math.abs(d.x - b.x) > 25) continue;
            const sameFont = new Set([a.fontName, b.fontName, c.fontName, d.fontName]).size === 1;
            const alignErr =
              Math.abs(a.x - c.x) +
              Math.abs(b.x - d.x) +
              Math.abs(a.y - b.y) * 2 +
              Math.abs(c.y - d.y) * 2;
            const score = (sameFont ? 0 : 200) + alignErr;
            bestQuad = pickBest(bestQuad, { A: a, B: b, C: c, D: d, mode: 'grid2x2', score });
          }
        }
      }
    }
  }

  // 4. Diagram / scattered labels: pick matching-font, noise-free, compact quad
  if (!bestQuad) {
    for (const a of byLetter.A) {
      for (const b of byLetter.B) {
        for (const c of byLetter.C) {
          for (const d of byLetter.D) {
            const pts = [a, b, c, d];
            const sameFont = new Set(pts.map((p) => p.fontName)).size === 1;
            const noisePen = pts.filter((p) => hasCommaAfter(p) || hasWordBefore(p)).length * 250;
            const xs = pts.map((p) => p.x);
            const ys = pts.map((p) => p.y);
            const span = Math.max(...xs) - Math.min(...xs) + (Math.max(...ys) - Math.min(...ys));
            const leftMarginStemPen = pts.filter((p) => p.x < 85).length * 80;
            const score = (sameFont ? 0 : 300) + noisePen + leftMarginStemPen + span * 0.5;
            bestQuad = pickBest(bestQuad, { A: a, B: b, C: c, D: d, mode: 'diagram', score });
          }
        }
      }
    }
  }

  if (!bestQuad) return [];

  const ordered: [McqOption, RawTextItem][] = [
    ['A', bestQuad.A],
    ['B', bestQuad.B],
    ['C', bestQuad.C],
    ['D', bestQuad.D],
  ];

  const toHotspot = (
    opt: McqOption,
    xLeft: number,
    xRight: number,
    yTop: number,
    yBot: number
  ): OptionHotspot => {
    const clX0 = Math.max(8, Math.min(page.width - 16, xLeft));
    const clX1 = Math.max(clX0 + 12, Math.min(page.width - 8, xRight));
    const clYTop = Math.max(16, Math.min(page.height - 8, yTop));
    const clYBot = Math.max(8, Math.min(clYTop - 10, yBot));
    return {
      option: opt,
      x: clX0 / page.width,
      y: (page.height - clYTop) / page.height,
      width: (clX1 - clX0) / page.width,
      height: (clYTop - clYBot) / page.height,
    };
  };

  if (bestQuad.mode === 'vertical') {
    const xStart = Math.max(36, bestQuad.A.x - 8);
    let maxLineX = xStart + 210;
    for (let i = 0; i < ordered.length; i++) {
      const item = ordered[i][1];
      const nextY = i < ordered.length - 1 ? ordered[i + 1][1].y : item.y - 24;
      const minRowY = Math.max(item.y - 14, nextY + 5);
      const rowItems = bandItems.filter(
        (it) => it.y <= item.y + 6 && it.y >= minRowY && it.x >= item.x - 2 && it.x < page.width - 36
      );
      for (const ri of rowItems) {
        maxLineX = Math.max(maxLineX, ri.x + ri.width + 44);
      }
    }
    const xEnd = Math.min(page.width - 32, Math.max(xStart + 210, maxLineX));

    return ordered.map(([opt, item], i) => {
      const h = item.height || 11;
      const cy = item.y + h * 0.3;
      const prevCy =
        i > 0 ? ordered[i - 1][1].y + (ordered[i - 1][1].height || 11) * 0.3 : cy + 22;
      const nextCy =
        i < ordered.length - 1
          ? ordered[i + 1][1].y + (ordered[i + 1][1].height || 11) * 0.3
          : cy - 22;

      const topHalf = Math.min(13.5, Math.max(8.5, (prevCy - cy) * 0.46));
      const botHalf = Math.min(13.5, Math.max(8.5, (cy - nextCy) * 0.46));
      const yTop = Math.min(prevCy - 0.5, cy + topHalf);
      const yBot = Math.max(nextCy + 0.5, cy - botHalf);

      return toHotspot(opt, xStart, xEnd, yTop, yBot);
    });
  } else if (bestQuad.mode === 'horizontal') {
    const gaps = [
      ordered[1][1].x - ordered[0][1].x,
      ordered[2][1].x - ordered[1][1].x,
      ordered[3][1].x - ordered[2][1].x,
    ].sort((a, b) => a - b);
    const medianGap = gaps[1];

    const perItemMetrics = ordered.map(([opt, item], i) => {
      const h = item.height || 11;
      const cy = item.y + h * 0.3;
      const w = Math.max(item.width, 7.5);
      const nextX = i < ordered.length - 1 ? ordered[i + 1][1].x : page.width - 36;
      const inlineItems = bandItems.filter(
        (it) =>
          Math.abs(it.y - item.y) <= 5 &&
          it.x >= item.x + w + 1 &&
          it.x < (i < ordered.length - 1 ? nextX - 4 : page.width - 36)
      );
      let contentRight = item.x + w;
      for (const it of inlineItems) {
        contentRight = Math.max(contentRight, it.x + it.width);
      }
      return { opt, item, i, h, cy, w, nextX, contentRight, hasInline: inlineItems.length > 0 };
    });

    const allBareLabels = perItemMetrics.every((m) => !m.hasInline);

    if (allBareLabels) {
      return perItemMetrics.map(({ opt, item, i, w, cy }) => {
        const cx = item.x + w * 0.5;
        const leftDx =
          i > 0 ? cx - (ordered[i - 1][1].x + Math.max(ordered[i - 1][1].width, 7.5) * 0.5) : 999;
        const rightDx =
          i < ordered.length - 1
            ? ordered[i + 1][1].x + Math.max(ordered[i + 1][1].width, 7.5) * 0.5 - cx
            : 999;
        const minDx = Math.min(leftDx, rightDx);
        const halfW = Math.min(18, Math.max(8.5, minDx * 0.45));
        return toHotspot(opt, cx - halfW, cx + halfW, cy + 12, cy - 12);
      });
    }

    return perItemMetrics.map(({ opt, item, i, w, cy, nextX, contentRight }) => {
      const prevRight =
        i > 0
          ? ordered[i - 1][1].x + Math.max(ordered[i - 1][1].width, 7.5)
          : item.x - 16;

      const gapLeft = item.x - prevRight;
      const xLeft = item.x - Math.min(9, Math.max(4, gapLeft * 0.35));

      let xRight: number;
      if (i < ordered.length - 1) {
        const colTarget = item.x + Math.min(120, Math.max(contentRight - item.x + 28, (nextX - item.x) - 6));
        xRight = Math.min(nextX - 4, colTarget);
      } else {
        const colTarget = Math.max(contentRight + 32, item.x + Math.min(120, Math.max(48, medianGap - 6)));
        xRight = Math.min(page.width - 32, colTarget);
      }

      return toHotspot(opt, xLeft, xRight, cy + 11.5, cy - 11.5);
    });
  } else {
    // 2x2 grid or diagram labels: centered cleanly on each letter without overlapping neighbors
    const centers = ordered.map(([opt, item]) => {
      const h = item.height || 11;
      const w = Math.max(item.width, 7.5);
      return {
        opt,
        cx: item.x + w * 0.5,
        cy: item.y + h * 0.32,
      };
    });

    return centers.map((c, idx) => {
      let halfW = bestQuad!.mode === 'grid2x2' ? 21 : 18;
      let halfH = 12;

      for (let j = 0; j < centers.length; j++) {
        if (j === idx) continue;
        const other = centers[j];
        const dx = Math.abs(other.cx - c.cx);
        const dy = Math.abs(other.cy - c.cy);
        if (dy < halfH * 2 && dx < halfW * 2) {
          if (dx >= dy) {
            halfW = Math.min(halfW, Math.max(8.5, dx * 0.46));
          } else {
            halfH = Math.min(halfH, Math.max(8.5, dy * 0.46));
          }
        }
      }

      return toHotspot(c.opt, c.cx - halfW, c.cx + halfW, c.cy + halfH, c.cy - halfH);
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
    opsMap?: PdfOpsMap;
  }
): Promise<BookletData> {
  const pages = await extractAllPages(doc, true, options.opsMap);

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
    opsMap?: PdfOpsMap;
  }
): Promise<BookletData> {
  const isLikelyPaper1 =
    options.overridePaperType === 'paper1' ||
    (!options.overridePaperType && (!options.url || /paper1/i.test(options.url)));
  const qpPages = await extractAllPages(qpDoc, isLikelyPaper1, options.opsMap);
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
