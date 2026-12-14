import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESIDUAL_LIMIT, CONFIDENCE_LIMIT, deriveStatus, statusLabel } from '../renderer/data/status.js';
import { isConsistent } from '../renderer/data/measurements.js';
import { reviewReasons, S1_CONFIDENCE_LIMIT } from '../renderer/data/status.js';
import {
  isReviewed, displayStatus, reviewedLabel, reviewBlockedReason,
  REVIEW_DEMO, REVIEW_NOTHING, REVIEW_RUNNING, REVIEW_PENDING, REVIEW_FAILED,
  REVIEW_MOVED, withReviewMoved, reviewMovedText, reviewPatch, REVIEW_IMPORTING,
} from '../renderer/data/status.js';
import { measurementWarnings } from '../renderer/components/measurements.js';

test('weak S1 and weak spine location require review despite a good femoral fit and consistent angles', () => {
  const study = { measurements: { PI: 60, PT: 20, SS: 40 }, qc: {
    femoral: { confidence: 0.95 },
    framing: { s1_confidence: 0.01, search_confidence: 0.01, searched: true },
  } };
  assert.equal(deriveStatus(study), 'rev');
  assert.equal(reviewReasons(study).length, 2);
  assert.match(reviewReasons(study)[0], /S1/);
  study.qc.framing.s1_confidence = S1_CONFIDENCE_LIMIT;
  assert.equal(deriveStatus(study), 'rev', 'the crop search still needs review');
  study.qc.framing.search_confidence = S1_CONFIDENCE_LIMIT;
  assert.equal(deriveStatus(study), 'seg', 'the review threshold is inclusive');
});

test('invalid or missing S1 score in a framing record cannot pass; legacy absent framing remains readable', () => {
  const study = { measurements: { PI: 60, PT: 20, SS: 40 }, qc: { framing: {} } };
  for (const score of [undefined, null, NaN, Infinity, -0.1, 1.1, '0.95']) {
    study.qc.framing.s1_confidence = score;
    assert.equal(deriveStatus(study), 'rev', String(score));
  }
  delete study.qc.framing;
  assert.equal(deriveStatus(study), 'seg');
});

test('RESIDUAL_LIMIT is 1.0 degrees and CONFIDENCE_LIMIT is 0.6', () => {
  assert.equal(RESIDUAL_LIMIT, 1.0);
  assert.equal(CONFIDENCE_LIMIT, 0.6);
});

test('deriveStatus returns unseg when the study itself is null or undefined', () => {
  assert.equal(deriveStatus(null), 'unseg');
  assert.equal(deriveStatus(undefined), 'unseg');
});

test('deriveStatus returns unseg when measurements is null and no attempt failed', () => {
  assert.equal(deriveStatus({ measurements: null, qc: null }), 'unseg');
  assert.equal(deriveStatus({ measurements: null, qc: null, processingError: null }), 'unseg');
  assert.equal(deriveStatus({ measurements: null, qc: null, processingError: '' }), 'unseg');
});

test('a failed attempt is Failed even without measurements or when a prior result remains', () => {
  const study = { id: 'SP-1000', measurements: null, processingError: 'Orientation is uncertain.' };
  assert.equal(deriveStatus(study), 'fail');
  assert.equal(statusLabel('fail'), 'Failed');
  assert.equal(displayStatus(study, 'SP-1000'), 'proc');
  study.measurements = { PI: 50, PT: 20, SS: 30 };
  assert.equal(deriveStatus(study), 'fail');
  study.processingError = null;
  assert.equal(deriveStatus(study), 'seg');
});

test('deriveStatus returns seg when residual and confidence both pass', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.9 } } };
  assert.equal(deriveStatus(study), 'seg');
});

test('deriveStatus returns rev when the residual exceeds the limit', () => {
  // |PI - (PT + SS)| = |50 - 48| = 2
  const study = { measurements: { PI: 50, PT: 20, SS: 28 }, qc: { femoral: { confidence: 0.9 } } };
  assert.equal(deriveStatus(study), 'rev');
});

test('deriveStatus returns rev when confidence is below the limit', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.5 } } };
  assert.equal(deriveStatus(study), 'rev');
});

test('deriveStatus returns rev when both the residual and confidence fail', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 28 }, qc: { femoral: { confidence: 0.1 } } };
  assert.equal(deriveStatus(study), 'rev');
});

test('a residual of exactly 1.0 is inclusive-pass (seg, not rev)', () => {
  // |51 - (20 + 30)| = 1.0 exactly
  const study = { measurements: { PI: 51, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.9 } } };
  assert.equal(deriveStatus(study), 'seg');
});

test('a confidence of exactly 0.6 is inclusive-pass (seg, not rev)', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.6 } } };
  assert.equal(deriveStatus(study), 'seg');
});

test('a residual of 1.01 fails (rev)', () => {
  const study = { measurements: { PI: 51.01, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.9 } } };
  assert.equal(deriveStatus(study), 'rev');
});

test('a confidence of 0.59 fails (rev)', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: { femoral: { confidence: 0.59 } } };
  assert.equal(deriveStatus(study), 'rev');
});

test('missing qc entirely does not by itself force rev', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: null };
  assert.equal(deriveStatus(study), 'seg');
});

test('missing qc.femoral does not by itself force rev', () => {
  const study = { measurements: { PI: 50, PT: 20, SS: 30 }, qc: {} };
  assert.equal(deriveStatus(study), 'seg');
});

test('statusLabel maps every status to its display label and anything else to an em dash', () => {
  assert.equal(statusLabel('seg'), 'Segmented');
  assert.equal(statusLabel('rev'), 'Needs review');
  assert.equal(statusLabel('proc'), 'Processing');
  assert.equal(statusLabel('unseg'), 'Unsegmented');
  assert.equal(statusLabel('fail'), 'Failed');
  for (const key of ['nonsense', '', null, undefined]) assert.equal(statusLabel(key), '\u2014', String(key));
});

test('deriveStatus and isConsistent agree at the residual boundary (one RESIDUAL_LIMIT)', () => {
  const at = { PI: 20 + 30 + RESIDUAL_LIMIT, PT: 20, SS: 30 };
  const over = { PI: 20 + 30 + RESIDUAL_LIMIT + 0.01, PT: 20, SS: 30 };
  const qc = { femoral: { confidence: 0.9 } };
  assert.equal(deriveStatus({ measurements: at, qc }), 'seg');
  assert.equal(isConsistent(at), true);
  assert.equal(deriveStatus({ measurements: over, qc }), 'rev');
  assert.equal(isConsistent(over), false);
});

// (2026-09-10, studies-table spec 8) the review mark and the fourth status.
const CLEAN = { measurements: { PI: 60, PT: 20, SS: 40 }, qc: { femoral: { confidence: 0.95 } } };
const SUSPECT = { measurements: { PI: 60, PT: 20, SS: 40 }, qc: { femoral: { confidence: 0.2 } } };
const MARK = '2026-09-10T12:00:00.000Z';

test('a review mark makes a study Reviewed whether or not its qc would ask for review, and the warnings stay', () => {
  assert.equal(deriveStatus({ ...CLEAN, reviewedAt: MARK }), 'ok');
  assert.equal(deriveStatus({ ...SUSPECT, reviewedAt: MARK }), 'ok');
  assert.equal(reviewReasons({ ...SUSPECT, reviewedAt: MARK }).length, 1);
});

test('a failed attempt outranks the review mark (port spec 3 and 7)', () => {
  const study = { id: 'SP-1000', ...CLEAN, reviewedAt: MARK, processingError: 'boom', processingErrorAt: MARK };
  assert.equal(deriveStatus(study), 'fail');
  assert.equal(displayStatus(study, null, null), 'fail');
  assert.equal(displayStatus(study, 'SP-1000'), 'proc');
});

test('a review mark over no measurements is Unsegmented; a blank or non-string mark is no mark', () => {
  assert.equal(deriveStatus({ measurements: null, reviewedAt: MARK }), 'unseg');
  assert.equal(deriveStatus({ ...SUSPECT, reviewedAt: '' }), 'rev');
  assert.equal(deriveStatus({ ...SUSPECT, reviewedAt: null }), 'rev');
  assert.equal(deriveStatus({ ...CLEAN, reviewedAt: 12 }), 'seg');
  assert.equal(isReviewed({ reviewedAt: '  ' }), false);
  assert.equal(isReviewed({ reviewedAt: MARK }), true);
  assert.equal(isReviewed(null), false);
});

test('displayStatus reads Processing for the running study and deriveStatus otherwise', () => {
  const study = { id: 'SP-1000', ...CLEAN, reviewedAt: MARK };
  assert.equal(displayStatus(study, 'SP-1000'), 'proc');
  assert.equal(displayStatus(study, 'SP-1001'), 'ok');
  assert.equal(displayStatus(study, null), 'ok');
  assert.equal(displayStatus(study), 'ok');
  assert.equal(displayStatus(null, null), 'unseg');
});

// (2026-10-01, issue #39; port spec 3) the batch half: a film waiting in a running batch reads
// Processing from the click until its own turn ends.
test('displayStatus reads Processing for every film still waiting in a running batch', () => {
  const failed = { id: 'SP-1000', measurements: null, processingError: 'Orientation is uncertain.' };
  const idle = { id: 'SP-1001', measurements: null };
  const done = { id: 'SP-1002', ...CLEAN };
  const outside = { id: 'SP-1003', measurements: null };
  const batch = { ids: ['SP-1002', 'SP-1000', 'SP-1001'], done: 1, failed: [], warnings: [], skipped: 0, stopping: false };
  // SP-1002's turn has ended: its own status. SP-1000 and SP-1001 are waiting, Failed or not.
  assert.equal(displayStatus(done, 'SP-1000', batch), 'seg');
  assert.equal(displayStatus(failed, 'SP-1000', batch), 'proc');
  assert.equal(displayStatus(idle, 'SP-1000', batch), 'proc');
  assert.equal(displayStatus(outside, 'SP-1000', batch), 'unseg');
  // The click that starts a batch: nothing has run yet and every film reads Processing.
  const started = { ...batch, done: 0 };
  assert.equal(displayStatus(done, null, started), 'proc');
  // Stopping: the film in flight stays Processing; the films that will not run read their own status.
  const stopping = { ...batch, stopping: true };
  assert.equal(displayStatus(failed, 'SP-1000', stopping), 'proc');
  assert.equal(displayStatus(idle, 'SP-1000', stopping), 'unseg');
  assert.equal(displayStatus(failed, null, stopping), 'fail');
  // No batch, or no study.
  assert.equal(displayStatus(idle, null, null), 'unseg');
  assert.equal(displayStatus(null, null, batch), 'unseg');
});

test('statusLabel names the fourth status', () => {
  assert.equal(statusLabel('ok'), 'Reviewed');
});

test('reviewedLabel carries the date and never invents one', () => {
  // Noon UTC so the local date is the 10th in every zone the app is tested in.
  assert.equal(reviewedLabel(MARK), 'Reviewed \u00B7 Sep 10, 2026');
  assert.equal(reviewedLabel('not a date'), 'Reviewed');
  assert.equal(reviewedLabel(null), 'Reviewed');
  assert.equal(reviewedLabel(undefined), 'Reviewed');
});

test('reviewBlockedReason: demo, then running, then nothing to review, then pending, then enabled', () => {
  assert.equal(reviewBlockedReason({ study: { id: 'SP-0042', source: 'demo', ...CLEAN } }), REVIEW_DEMO);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN }, running: 'SP-1000' }), REVIEW_RUNNING);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN,
    processingError: 'Orientation uncertain' } }), REVIEW_FAILED);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', measurements: null }, running: null }), REVIEW_NOTHING);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN }, pending: true }), REVIEW_PENDING);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN }, running: 'SP-1001' }), null);
  assert.equal(reviewBlockedReason({ study: null }), REVIEW_NOTHING);
});

// (Plan 2026-12-12 Task 6, P19) Mark reviewed waits out a bundle import, whatever else holds; a demo still says it is
// never saved.
test('reviewBlockedReason refuses during an import, after the demo check', () => {
  assert.equal(REVIEW_IMPORTING, 'Wait for the import to finish', 'a title and a note: no closing period (final review FW-11)');
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN }, importing: true }), REVIEW_IMPORTING);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', measurements: null }, importing: true }), REVIEW_IMPORTING);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-0042', source: 'demo', ...CLEAN }, importing: true }), REVIEW_DEMO);
  assert.equal(reviewBlockedReason({ study: { id: 'SP-1000', source: 'real', ...CLEAN }, importing: false }), null);
});

// The two v1.0.6/v1.0.7 rules meet here. His manual-edit reason (renderer/data/status.js,
// landmarkReviewReasons) says the original model scores do not assess a human's corrections;
// main's review mark outranks every reason and reads Reviewed. Neither cancels the other: the
// mark changes the STATUS, it never deletes a reason, so the Measurements panel keeps warning
// about the edit after the study has been signed off.
test('a manually edited study reads Needs review until it is marked, and the manual-edit reason survives the mark', () => {
  const edited = {
    measurements: { PI: 60, PT: 20, SS: 40 },
    qc: { femoral: { confidence: 0.95 }, manual_edits: { landmarks: true, femoral: false } },
  };
  const before = reviewReasons(edited);
  assert.equal(deriveStatus(edited), 'rev');
  assert.ok(before.some((reason) => reason.startsWith('Manually edited landmarks')),
    'the manual-edit reason is what makes an otherwise clean edited study need review');

  const marked = { ...edited, reviewedAt: '2026-09-10T12:00:00.000Z' };
  const after = reviewReasons(marked);
  assert.equal(deriveStatus(marked), 'ok');
  assert.equal(after.length, before.length);
  assert.ok(after.some((reason) => reason.startsWith('Manually edited landmarks')),
    'the mark outranks the reason for the badge, it does not remove the reason');
});

// Hand-placed (annotation editor round 2, spec section 4.1): a real study whose levels the annotator placed and no model
// produced. The real-study guard is on deriveStatus's own line; a demo has neither model field.
test('a real hand-placed result reads Hand-placed until reviewed; a failure, no result, a demo and a model result do not (spec 4.1)', () => {
  const hand = { source: 'real', measurements: { PI: 60, PT: 20, SS: 40 }, geometry: {}, qc: null, predictionId: null, reviewedAt: null, processingError: null };
  assert.equal(deriveStatus(hand), 'hand');
  assert.equal(displayStatus(hand, null, null), 'hand');
  assert.equal(deriveStatus({ ...hand, reviewedAt: '2026-10-15T10:00:00.000Z' }), 'ok');
  assert.equal(deriveStatus({ ...hand, processingError: 'No spine was found on this film.' }), 'fail');
  assert.equal(deriveStatus({ ...hand, measurements: null }), 'unseg');
  assert.equal(deriveStatus({ ...hand, source: 'demo' }), 'seg', 'a demo has neither model field and must not read Hand-placed');
  assert.equal(deriveStatus({ ...hand, predictionId: 'p-1' }), 'seg');
  assert.equal(deriveStatus({ ...hand, qc: { models: {} } }), 'seg');
  assert.equal(statusLabel('hand'), 'Hand-placed');
});

test('anatomical cervical results retain their review warnings without unrelated S1 warnings', () => {
  const study = { region: 'cervical', measurements: {}, qc: {
    models: { vertebrae: 'cervical_anatomical_hrnet' }, framing: { detector: null },
    warnings: ['Selected anterior side disagrees with the anatomical landmarks.'],
  } };
  const reasons = reviewReasons(study);
  assert.ok(reasons.some(reason => reason.includes('C2/C7')));
  assert.ok(reasons.includes(study.qc.warnings[0]));
  assert.ok(!reasons.some(reason => reason.includes('S1')));
});

// (Plan 2026-12-12 Task 3; design HW11, ruling P5) A film that loses its review mark to a re-run or an import carries
// the moved codes in qc, which reads as a To Review reason, first, in the status reasons and in the Measurements panel.
test('a review_moved key reads Needs review and names the codes', () => {
  const study = { measurements: CLEAN.measurements, qc: { review_moved: { by: 'rerun', codes: ['L3', 'L4'] } } };
  assert.equal(deriveStatus(study), 'rev');
  assert.equal(reviewReasons(study)[0], 'Re-run moved L3, L4 since the review — check them');
  assert.equal(reviewMovedText({ review_moved: { by: 'import', codes: ['L3'] } }), 'L3 differs from the reviewed film — check it');
  assert.equal(reviewMovedText({ review_moved: { by: 'rerun', codes: ['FH1'] } }), 'Re-run moved Head 1 since the review — check it');
  assert.equal(reviewMovedText({ review_moved: { by: 'import', codes: ['T1', 'FH2'] } }),
    'T1 endplate, Head 2 differ from the reviewed film — check them');
  assert.equal(reviewMovedText({ review_moved: { by: 'import', codes: ['L3', 'L4'] } }), 'L3, L4 differ from the reviewed film — check them');
  assert.equal(reviewMovedText({ review_moved: { by: 'rerun', codes: ['T4'] } }), 'Re-run moved T4 centroid since the review — check it');
  // the line comes first, ahead of the inconsistency reason too
  const inconsistent = { measurements: { PI: 50, PT: 20, SS: 28 }, qc: study.qc };
  assert.equal(reviewReasons(inconsistent)[0], 'Re-run moved L3, L4 since the review — check them');
  assert.match(reviewReasons(inconsistent)[1], /inconsistent/);
  // the key is written by withReviewMoved, which keeps the rest of qc and stores codes, not names
  assert.equal(REVIEW_MOVED, 'review_moved');
  const qc = { models: { vertebrae: 'x' } };
  assert.deepEqual(withReviewMoved(qc, 'rerun', ['FH1']), { models: { vertebrae: 'x' }, review_moved: { by: 'rerun', codes: ['FH1'] } });
  assert.deepEqual(qc, { models: { vertebrae: 'x' } }, 'qc is not mutated');
  assert.deepEqual(withReviewMoved(null, 'import', ['L3']), { review_moved: { by: 'import', codes: ['L3'] } });
  // no key, or one no run or import wrote, gives no line
  for (const value of [undefined, null, {}, { by: 'rerun', codes: [] }, { by: 'other', codes: ['L3'] }, { by: 'rerun', codes: 'L3' }]) {
    assert.equal(reviewMovedText({ review_moved: value }), null, JSON.stringify(value));
  }
  assert.equal(reviewMovedText(null), null);
  assert.equal(deriveStatus({ ...CLEAN, qc: { ...CLEAN.qc, review_moved: null } }), 'seg');
});

test('marking reviewed drops the review_moved line; unmarking leaves qc alone', () => {
  const study = { qc: { review_moved: { by: 'rerun', codes: ['L3'] }, models: { vertebrae: 'x' } } };
  assert.deepEqual(reviewPatch(study, '2026-12-12T00:00:00.000Z').qc, { models: { vertebrae: 'x' } });
  assert.equal(reviewPatch(study, null).qc, study.qc);
  assert.equal(reviewPatch(study, '2026-12-12T00:00:00.000Z').reviewedAt, '2026-12-12T00:00:00.000Z');
  assert.equal(reviewPatch(study, null).reviewedAt, null);
  assert.ok(study.qc.review_moved, 'the study is not mutated');
  const plain = { qc: { models: { vertebrae: 'x' } } };
  assert.equal(reviewPatch(plain, '2026-12-12T00:00:00.000Z').qc, plain.qc, 'a qc with no line is kept as it is');
  assert.equal(reviewPatch({ qc: null }, '2026-12-12T00:00:00.000Z').qc, null);
});

test('the Measurements panel shows the review_moved line on every region', () => {
  const line = 'Re-run moved C7, L3 since the review — check them';
  const qc = { models: { vertebrae: 'dual_hrnet' }, manual_edits: { landmarks: true }, review_moved: { by: 'rerun', codes: ['C7', 'L3'] } };
  for (const region of ['cervical', 'full_spine', 'lumbar']) {
    const warnings = measurementWarnings(qc, region);
    assert.equal(warnings[0], line, region);
    assert.equal(warnings.filter(warning => warning === line).length, 1, region);
  }
  const { review_moved: _line, ...without } = qc;
  assert.deepEqual(measurementWarnings(qc, 'full_spine').slice(1), measurementWarnings(without, 'full_spine'), 'nothing else changes');
  assert.deepEqual(measurementWarnings(qc, 'lumbar').slice(1), measurementWarnings(without, 'lumbar'));
});
