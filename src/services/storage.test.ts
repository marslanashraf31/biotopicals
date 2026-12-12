import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAnnotatedPagesMap,
  createEmptyBookletProgress,
  recordMcqSelection,
  toggleFlaggedPage,
  toggleFlaggedQuestion,
} from './storage.ts';
import { urlToBundledId } from '../utils/bookletUrl.ts';

test('createEmptyBookletProgress sets expected split defaults for Paper 1 and Paper 2', () => {
  const p1 = createEmptyBookletProgress('paper1');
  const p2 = createEmptyBookletProgress('paper2');

  assert.equal(p1.splitPercent, 71);
  assert.equal(p2.splitPercent, 52);
  assert.equal(p1.autoSync, true);
  assert.equal(p1.liveCheck, true);
  assert.equal(p2.completed, false);
});

test('recordMcqSelection and toggleFlaggedQuestion update booklet progress immutably', () => {
  const initial = {
    theme: 'light' as const,
    pdfInvertPaper: false,
    activeBookletId: null,
    booklets: {},
  };

  const withMcq = recordMcqSelection(initial, 'bio_p1_cells', 4, 'B', true);
  assert.equal(withMcq.booklets.bio_p1_cells.mcqSelections[4].selected, 'B');
  assert.equal(withMcq.booklets.bio_p1_cells.mcqSelections[4].isCorrect, true);
  assert.deepEqual(initial.booklets, {});

  const flagged = toggleFlaggedQuestion(withMcq, 'bio_p1_cells', 4);
  assert.equal(flagged.booklets.bio_p1_cells.flaggedQuestions[4], true);

  const unflagged = toggleFlaggedQuestion(flagged, 'bio_p1_cells', 4);
  assert.equal(unflagged.booklets.bio_p1_cells.flaggedQuestions[4], undefined);
});

test('toggleFlaggedPage and computeAnnotatedPagesMap track Paper 2 page state', () => {
  const initial = {
    theme: 'dark' as const,
    pdfInvertPaper: true,
    activeBookletId: 'bio_p2_enzymes',
    booklets: {},
  };

  const flagged = toggleFlaggedPage(initial, 'bio_p2_enzymes', 3);
  assert.equal(flagged.booklets.bio_p2_enzymes.flaggedPages[3], true);

  const unflagged = toggleFlaggedPage(flagged, 'bio_p2_enzymes', 3);
  assert.equal(unflagged.booklets.bio_p2_enzymes.flaggedPages[3], undefined);

  const map = computeAnnotatedPagesMap(
    {
      1: [{ id: 's1', tool: 'pen', color: '#2563eb', size: 4, points: [{ x: 0.1, y: 0.2 }] }],
      2: [],
    },
    {
      5: [{ id: 'n1', x: 0.5, y: 0.5, text: 'Active site', color: '#18181B' }],
    }
  );
  assert.deepEqual(map, { 1: true, 5: true });
});

test('urlToBundledId derives stable IDs for Biology 5090 PDF paths', () => {
  assert.equal(
    urlToBundledId('/assets/biology/paper1/U01_Cells/1_Questions.pdf'),
    'bundled_bio_p1_U01_Cells_1_Questions'
  );
  assert.equal(
    urlToBundledId('/assets/biology/paper2/U05_Enzymes/1_Questions.pdf'),
    'bundled_bio_p2_U05_Enzymes_1_Questions'
  );
});

test('bundledBioCatalog and bundledBooklets JSON match 38 triplets with valid URLs', async () => {
  const fs = await import('node:fs');
  const catalog = JSON.parse(fs.readFileSync('src/data/bookletCatalog.json', 'utf8')) as Array<{
    id: string;
    paperType: string;
    url?: string;
    msUrl?: string;
    erUrl?: string;
    questionCount: number;
  }>;
  assert.equal(catalog.length, 38);
  assert.equal(catalog.filter((b) => b.paperType === 'paper1').length, 19);
  assert.equal(catalog.filter((b) => b.paperType === 'paper2').length, 19);
  for (const item of catalog) {
    assert.ok(item.url?.endsWith('/1_Questions.pdf'), `Missing QP URL for ${item.id}`);
    assert.ok(item.msUrl?.endsWith('/2_Mark_Scheme.pdf'), `Missing MS URL for ${item.id}`);
    assert.ok(item.erUrl?.endsWith('/3_Examiner_Report.pdf'), `Missing ER URL for ${item.id}`);
    assert.ok(item.questionCount > 0, `Empty questionCount for ${item.id}`);
  }
});
