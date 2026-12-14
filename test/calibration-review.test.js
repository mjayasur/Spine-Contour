import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withCalibration, rememberCalibration, calibrationForStudy } from '../renderer/calibration.js';
import { getState, setState } from '../renderer/store.js';

// Compact records, not full backend responses: withCalibration compares whatever it is given, and
// rememberCalibration / attachCalibrations normalise before they reach it.
const A = { version: 1, status: 'unavailable', width: 10, height: 20, candidates: [], selected_index: null };
const B = { ...A, status: 'cleared' };
const MARK = '2026-09-10T12:00:00.000Z';

test('withCalibration returns the SAME record when the scale is unchanged, key order included', () => {
  const study = { id: 'SP-1000', calibration: A, reviewedAt: MARK };
  assert.equal(withCalibration(study, { ...A }), study);
  assert.equal(withCalibration(study, { selected_index: null, candidates: [], height: 20, width: 10, status: 'unavailable', version: 1 }), study);
  const none = { id: 'SP-1001', calibration: null, reviewedAt: MARK };
  assert.equal(withCalibration(none, null), none);
});

test('withCalibration replaces the scale and clears the review mark when it changed (studies-table spec 8.4)', () => {
  const study = { id: 'SP-1000', calibration: A, reviewedAt: MARK };
  const next = withCalibration(study, B);
  assert.notEqual(next, study);
  assert.deepEqual(next.calibration, B);
  assert.equal(next.reviewedAt, null);
  assert.equal(study.reviewedAt, MARK, 'the record is replaced, never mutated');
  const first = withCalibration({ id: 'SP-1001', calibration: null, reviewedAt: null }, A);
  assert.deepEqual(first.calibration, A);
  assert.equal(first.reviewedAt, null);
});

// (Plan 2026-12-12 Task 6, P19) While a bundle import runs, the one way a study's calibration is written changes nothing
// -- neither the remembered scale by path nor any study -- and says why, so a scale applied meanwhile is never
// overwritten by the bundle's reference or a reviewed film dropped after its annotation file was written.
test('rememberCalibration changes nothing during an import and says why', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const saved = getState();
  const path = 'C:\\films\\import-lock.png';
  const study = { id: 'SP-1000', source: 'real', filePath: path, geometry: null, calibration: null, reviewedAt: MARK };
  const scale = { version: 1, coordinate_space: 'original_image', source_sha256: 'b'.repeat(64), width: 10, height: 20,
    status: 'cleared', candidates: [], selected_index: null };
  try {
    setState({ studies: [study], flagsBusy: 'import', toast: '' });
    const before = getState().studies;
    rememberCalibration(path, scale);
    assert.equal(getState().studies, before, 'the studies are the same reference');
    assert.equal(getState().toast, 'Wait for the import to finish.');
    assert.equal(calibrationForStudy(study), null, 'nothing was remembered by path');
    // Once the import has ended the same call writes the scale, so the lock is what stopped it.
    setState({ flagsBusy: null });
    rememberCalibration(path, scale);
    assert.equal(getState().studies[0].calibration.status, 'cleared');
    assert.equal(getState().studies[0].reviewedAt, null);
  } finally {
    setState(saved);
  }
});
