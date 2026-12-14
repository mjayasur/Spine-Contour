/**
 * The import confirm's passes (plan 2026-12-12 Task 10; design §4.8, P7, P10, P17, P19, P20; rulings I9-B1, I9-B2):
 * stillPlanned, mergedQc, actionsToPlace, restoreIds, settleRequest, lostAdds, measureMerges and writeMerges in
 * renderer/data/import-merge.js, over fake dependencies. No DOM, no store, no I/O: every merge item below is built by
 * hand in the shape planImport (renderer/data/bundle.js) gives one, and every dependency is a recording fake.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stillPlanned, mergedQc, actionsToPlace, restoreIds, settleRequest, lostAdds, measureMerges, writeMerges,
} from '../renderer/data/import-merge.js';
import { mergeLevels } from '../renderer/data/hand-merge.js';
import { measureRequest } from '../renderer/data/measure-request.js';

const ADDED_AT = '2026-12-01T08:00:00.000Z';
const SHA = 'a'.repeat(64);
const IMAGE_SHA = 'b'.repeat(64);
const WIDTH = 2040;
const HEIGHT = 2720;
const MEASURED = { PI: 50, PT: 20, SS: 30, L1PA: null, LL: { 'L1-S1': 40 } };
const QC = { models: { vertebrae: 'hrnet' }, model_versions: { vertebrae: '2026-09-01' } };
const CHANGED = 'changed during the import';

// A body 200 px square with its top-left corner at (x, y), as a study stores it.
const studyBody = (x, y) => ({
  superior: [[x, y], [x + 200, y]], inferior: [[x, y + 200], [x + 200, y + 200]],
  quadrilateral: [[x, y], [x + 200, y], [x + 200, y + 200], [x, y + 200]],
});

// A lumbar model result on the film: L1-L5 at x 900 (shifted right by `dx`), S1 and both heads.
function lumbar(dx = 0) {
  const at = y => studyBody(900 + dx, y);
  return {
    region: 'lumbar', image_width: WIDTH, image_height: HEIGHT, coordinate_space: 'original_image', source_sha256: SHA,
    vertebrae: { L1: at(300), L2: at(600), L3: at(900), L4: at(1200), L5: at(1500) },
    s1_superior: [[950, 1800], [1150, 1750]], l1_center: [1000 + dx, 400], hip_midpoint: [760, 2305],
    femoral_circles: [[700, 2300, 130], [820, 2310, 125]],
  };
}

// A normalized local study.
const study = (id, over = {}) => ({
  id, source: 'real', fileName: `${id}.png`, filePath: `C:\\films\\${id}.png`, addedAt: ADDED_AT, view: 'Standing lateral',
  region: 'lumbar', anteriorSide: null, predictionId: `p-${id}`, processingError: null, processingErrorAt: null,
  subjectId: null, note: null, labelComment: null, labelFile: `${id}.label.json`, reviewedAt: null, thumbnail: null,
  measurements: MEASURED, geometry: lumbar(), qc: QC, calibration: null, clinical: {}, flags: [], ...over,
});

// A merge item as planImport gives one: a local base with nothing to measure (`fast`), a record on disk, unless `over`
// says otherwise. `levels` and `model` are the merge's own, so the real mergedRecord can build the rewritten file.
function mergeItem(planned, over = {}) {
  const merged = mergeLevels({ base: lumbar(), region: 'lumbar', hand: {}, previous: planned.geometry });
  return {
    id: planned.id, addedAt: planned.addedAt, fileName: planned.fileName, entry: { dir: planned.id, study: {} }, planned,
    labelFile: planned.labelFile, studyLabelFile: planned.labelFile ?? null, writeRecord: true,
    expect: 'present', expectedSavedAt: '2026-12-02T10:00:00.000Z',
    base: 'local', region: 'lumbar', carrier: planned, levels: merged.levels, model: merged.model,
    projected: null, fast: { geometry: planned.geometry, measurements: planned.measurements, qc: planned.qc },
    qcBase: planned.qc, femoralHand: false, calibration: planned.calibration, studyPatch: {},
    reviewedAt: null, markLost: false, reviewMoved: null, comment: 'from the bundle', flags: ['kyphosis'],
    recordSavedAt: '2026-12-05T10:00:00.000Z', recordAppVersion: '1.9.1',
    modelInfo: { name: 'hrnet', version: '2026-09-01' }, recordImage: null, bundleLevelsRefused: null, conflicts: [],
    ...over,
  };
}

const stateOf = (...studies) => ({ studies, running: null, editing: false, openId: null });
const notHeld = () => false;

// The facts storedImageFacts gives for a sidecar (Task 6): no mask, so no outline is traced.
const FACTS = { sha256: IMAGE_SHA, width: WIDTH, height: HEIGHT, maskPixels: null, labels: null, geometry: lumbar() };

// A fake replaceLabelRecord that records each call and answers `answer(args)` (written by default).
function recorder(answer = () => ({ status: 'written' })) {
  const calls = [];
  const fake = async (args) => {
    calls.push(args);
    return answer(args);
  };
  return { calls, fake };
}

// ---------- stillPlanned ----------

test('stillPlanned holds for the study the plan read, whatever subject or note was typed meanwhile', () => {
  const planned = study('SP-1000');
  const item = mergeItem(planned);
  assert.equal(stillPlanned(item, stateOf(planned), { held: false }), true);
  assert.equal(stillPlanned(item, stateOf({ ...planned, subjectId: 'P7', note: 'typed' }), { held: false }), true);
});

test('stillPlanned fails on any planned field that changed, a run on the film or an editor holding it', () => {
  const planned = study('SP-1001');
  const item = mergeItem(planned);
  const changed = {
    addedAt: '2026-12-09T00:00:00.000Z', predictionId: 'p-other', geometry: lumbar(), qc: { ...QC },
    calibration: { status: 'corrected' }, reviewedAt: '2026-12-09T00:00:00.000Z', labelFile: 'other.label.json',
  };
  for (const [key, value] of Object.entries(changed)) {
    assert.equal(stillPlanned(item, stateOf({ ...planned, [key]: value }), { held: false }), false, key);
  }
  assert.equal(stillPlanned(item, stateOf(), { held: false }), false, 'deleted');
  assert.equal(stillPlanned(item, { ...stateOf(planned), running: planned.id }, { held: false }), false, 'running');
  assert.equal(stillPlanned(item, stateOf(planned), { held: true }), false, 'held');
  assert.equal(stillPlanned(item, { ...stateOf(planned), running: 'SP-9999' }, { held: false }), true, 'another film running');
});

test('stillPlanned compares a study with no label file as null', () => {
  const planned = study('SP-1002', { labelFile: undefined });
  const item = mergeItem(planned);
  assert.equal(stillPlanned(item, stateOf({ ...planned, labelFile: null }), { held: false }), true);
});

// ---------- mergedQc (HW11, I9-B1) ----------

test('mergedQc writes the planner\'s line as it is, or drops an old one when the film ends reviewed', () => {
  const qc = { ...QC, coverage: { L1: 1 } };
  const lost = mergedQc({ reviewMoved: { by: 'import', codes: ['L3'] }, reviewedAt: null }, qc);
  assert.deepEqual(lost.review_moved, { by: 'import', codes: ['L3'] });
  assert.deepEqual(lost.coverage, { L1: 1 });
  assert.equal(Object.hasOwn(qc, 'review_moved'), false, 'never mutates');

  const carried = mergedQc({ reviewMoved: { by: 'rerun', codes: ['L3'] }, reviewedAt: null }, { ...QC, review_moved: { by: 'rerun', codes: ['L3'] } });
  assert.deepEqual(carried.review_moved, { by: 'rerun', codes: ['L3'] });

  const reviewed = mergedQc({ reviewMoved: null, reviewedAt: 'T' }, { ...QC, review_moved: { by: 'import', codes: ['L2'] } });
  assert.equal(Object.hasOwn(reviewed, 'review_moved'), false);
  assert.deepEqual(reviewed.models, QC.models);

  const plain = { ...QC };
  assert.equal(mergedQc({ reviewMoved: null, reviewedAt: null }, plain), plain, 'otherwise qc as it is');
  assert.deepEqual(mergedQc({ reviewMoved: { by: 'import', codes: ['FH1'] }, reviewedAt: null }, null), { review_moved: { by: 'import', codes: ['FH1'] } });
});

// ---------- actionsToPlace, restoreIds, settleRequest (P20) ----------

const action = (id, over = {}) => ({ kind: 'update', dir: id, id, prediction: 'prediction.json', deleteLocalPrediction: false, label: null, calibration: null, ...over });

test('actionsToPlace leaves out every film dropped before placement', () => {
  const [a, b, c, d] = ['SP-1010', 'SP-1011', 'SP-1012', 'SP-1013'].map(id => mergeItem(study(id)));
  const merge = [{ ...a, base: 'bundle' }, { ...b, base: 'bundle' }, { ...c, base: 'bundle' }, { ...d, base: 'local' }];
  const add = { id: 'SP-1014', labelFile: null, entry: { dir: 'new' } };
  const addAction = { kind: 'add', dir: 'new', id: 'SP-1014', prediction: null, deleteLocalPrediction: false, label: null, calibration: null };
  const plan = {
    add: [add], merge, flag: [], skip: [],
    actions: [action(a.id), action(b.id), addAction, action(c.id), action(d.id, { prediction: null, calibration: 'calibration.json' })],
  };
  // B failed at the measure (not kept); C's backup failed (kept here, so the backup rule alone must leave it out).
  const kept = new Set([a.id, c.id, d.id]);
  const backups = { [a.id]: 'saved', [c.id]: 'failed' };
  const sent = actionsToPlace(plan, kept, backups);
  assert.deepEqual(sent.map(item => item.id), [a.id, 'SP-1014', d.id], 'manifest order kept');
  assert.equal(sent[0], plan.actions[0], 'the actions themselves, unchanged');
  assert.deepEqual(actionsToPlace(plan, kept, { [a.id]: 'none', [c.id]: 'none' }).map(item => item.id), [a.id, 'SP-1014', c.id, d.id], 'none is placeable');
  assert.deepEqual(actionsToPlace(plan, new Set(), {}).map(item => item.id), ['SP-1014'], 'adds always');
});

test('restoreIds with nothing applied puts back every placed bundle-base film that has a backup', () => {
  const [a, b, c, d] = ['SP-1020', 'SP-1021', 'SP-1022', 'SP-1023'].map(id => mergeItem(study(id)));
  const items = [{ ...a, base: 'bundle' }, { ...b, base: 'bundle' }, { ...c, base: 'bundle' }, { ...d, base: 'local' }];
  const placed = [a.id, b.id, c.id, d.id];
  const backups = { [a.id]: 'saved', [b.id]: 'none', [c.id]: 'failed' };
  assert.deepEqual(restoreIds(items, placed, new Map(), backups), [a.id, b.id]);
});

test('restoreIds puts back only the films whose patch is not applied', () => {
  const ids = ['SP-1030', 'SP-1031', 'SP-1032', 'SP-1033', 'SP-1034'];
  const [a, b, c, d, e] = ids.map(id => mergeItem(study(id)));
  const items = [
    { ...a, base: 'bundle', writeRecord: false }, { ...b, base: 'bundle' }, { ...c, base: 'local' },
    { ...d, base: 'bundle' }, { ...e, base: 'bundle' },
  ];
  const placed = [a.id, b.id, e.id];
  const applied = new Map([[a.id, {}]]);
  const backups = { [a.id]: 'saved', [b.id]: 'saved', [d.id]: 'saved', [e.id]: 'failed' };
  assert.deepEqual(restoreIds(items, placed, applied, backups), [b.id]);
});

test('settleRequest restores and discards disjoint lists with no id twice', () => {
  const ids = ['SP-1040', 'SP-1041', 'SP-1042', 'SP-1043', 'SP-1044'];
  const [a, b, c, d, e] = ids.map(id => ({ ...mergeItem(study(id)), base: 'bundle' }));
  const items = [a, b, c, d, e, b];
  const placed = [a.id, b.id, c.id, e.id];
  const applied = new Map([[a.id, {}]]);
  const backups = { [a.id]: 'saved', [b.id]: 'saved', [c.id]: 'none', [d.id]: 'saved', [e.id]: 'failed' };
  const request = settleRequest(items, placed, applied, backups);
  assert.deepEqual(request.restore, [b.id, c.id]);
  assert.deepEqual(request.discard, [a.id, d.id], 'every other saved backup: the applied film and the one never placed');
  assert.equal(new Set([...request.restore, ...request.discard]).size, request.restore.length + request.discard.length);
  assert.deepEqual(settleRequest(items, [], new Map(), {}), { restore: [], discard: [] });
});

// ---------- lostAdds (ruling S28 (a); Task 10 fix I10-1) ----------

test('lostAdds names a placed add whose planned id the library took meanwhile, and keeps one whose id is still free', () => {
  const taken = { id: 'SP-1100', labelFile: null, entry: { dir: 'a', study: { fileName: 'a.png' } } };
  const free = { id: 'SP-1101', labelFile: null, entry: { dir: 'b', study: { fileName: 'b.png' } } };
  const unplaced = { id: 'SP-1102', labelFile: null, entry: { dir: 'c', study: { fileName: 'c.png' } } };
  const merged = mergeItem(study('SP-1050'));
  const plan = { add: [taken, free, unplaced], merge: [merged], flag: [], skip: [] };
  // A Workspace load during the write pass took SP-1100 (and SP-1102, which was never placed); the merge's own film is there.
  const studies = [study('SP-1050'), study('SP-1100'), study('SP-1102')];
  const placedIds = [merged.id, taken.id, free.id];
  const lost = lostAdds(plan, placedIds, studies);
  assert.deepEqual(lost, [taken], 'the add itself, as the plan holds it');
  assert.deepEqual(placedIds, [merged.id, taken.id, free.id], 'never mutates');
});

test('lostAdds never names a merge, whose film is always in the library', () => {
  const merges = ['SP-1110', 'SP-1111'].map(id => mergeItem(study(id)));
  const plan = { add: [], merge: merges, flag: [], skip: [] };
  assert.deepEqual(lostAdds(plan, merges.map(item => item.id), merges.map(item => item.planned)), []);
  assert.deepEqual(lostAdds(plan, [], []), []);
  assert.deepEqual(lostAdds({ add: [{ id: 'SP-1112' }], merge: [] }, ['SP-1112'], []), [], 'a free id is kept');
});

// ---------- measureMerges (P7) ----------

test('a fast item takes its fields and makes no measuring call', async () => {
  const planned = study('SP-1050');
  const item = mergeItem(planned);
  let calls = 0;
  const progress = [];
  const { measured, failed } = await measureMerges([item], {
    measure: async () => { calls += 1; return null; }, getState: () => stateOf(planned), held: notHeld,
    onProgress: (done, total) => progress.push([done, total]),
  });
  assert.equal(calls, 0);
  assert.deepEqual(failed, []);
  assert.deepEqual(measured.get(item.id), { geometry: planned.geometry, measurements: MEASURED, qc: QC });
  assert.deepEqual(progress, [[1, 1]]);
});

test('a projected item is measured once with the calibration it ends up with, in order', async () => {
  const calibration = {
    version: 1, coordinate_space: 'original_image', source_sha256: SHA, width: 100, height: 100, status: 'corrected',
    candidates: [{ endpoints: [[10, 10], [10, 60]], value_mm: 10, length_px: 50, status: 'accepted' }],
    selected_index: 0, spacing: { row_mm: 0.2, column_mm: 0.2, source: 'manual_reference' },
  };
  const cervical = { region: 'cervical', image_width: 100, image_height: 100, source_sha256: SHA, vertebrae: { C3: studyBody(10, 10) } };
  const one = mergeItem(study('SP-1051'), {
    fast: null, projected: cervical, calibration, femoralHand: false, region: 'cervical',
    qcBase: { ...QC, review_moved: { by: 'import', codes: ['C4'] } }, reviewedAt: 'T',
  });
  const two = mergeItem(study('SP-1052'), {
    fast: null, projected: lumbar(5), femoralHand: true, reviewMoved: { by: 'import', codes: ['L3'] },
  });
  const sent = [];
  let inFlight = 0;
  const measure = async (request) => {
    inFlight += 1;
    assert.equal(inFlight, 1, 'one call at a time');
    sent.push(request);
    await new Promise(resolve => setImmediate(resolve));
    inFlight -= 1;
    // A cervical answer names its region; a legacy lumbar answer omits it, and measuredGeometry puts it back.
    const { region: _region, ...legacyLumbar } = lumbar(5);
    const geometry = 'pixel_spacing' in request ? { ...cervical } : legacyLumbar;
    return { geometry, measurements: { SS: 1 }, qc: { coverage: { L4: 0.9 } } };
  };
  const { measured, failed } = await measureMerges([one, two], {
    measure, getState: () => stateOf(one.planned, two.planned), held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, []);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], measureRequest(cervical, calibration));
  assert.deepEqual(sent[0].pixel_spacing, [0.2, 0.2], 'the calibration the film ends up with');
  assert.deepEqual(sent[1], measureRequest(lumbar(5), two.calibration));
  const first = measured.get(one.id);
  assert.equal(first.geometry.region, 'cervical');
  assert.deepEqual(first.measurements, { SS: 1 });
  assert.deepEqual(first.qc, { ...QC, coverage: { L4: 0.9 }, manual_edits: { landmarks: true, femoral: false } },
    'reviewed: the old line is gone');
  const second = measured.get(two.id);
  assert.equal(second.geometry.region, 'lumbar', 'the lumbar region fix');
  assert.deepEqual(second.qc, { ...QC, coverage: { L4: 0.9 }, manual_edits: { landmarks: true, femoral: true },
    review_moved: { by: 'import', codes: ['L3'] } });
});

test('a failed measure names the film and places nothing for it', async () => {
  const items = ['SP-1053', 'SP-1054', 'SP-1055'].map(id => mergeItem(study(id), { fast: null, projected: lumbar(3), base: 'bundle' }));
  const measure = async (request) => {
    if (measure.calls++ === 1) throw new Error('The bundled backend is not ready.');
    return { geometry: { ...lumbar(3) }, measurements: MEASURED, qc: {} };
  };
  measure.calls = 0;
  const { measured, failed } = await measureMerges(items, {
    measure, getState: () => stateOf(...items.map(item => item.planned)), held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, [{ id: 'SP-1054', fileName: 'SP-1054.png', reason: 'The bundled backend is not ready.' }]);
  assert.deepEqual([...measured.keys()], ['SP-1053', 'SP-1055']);
  const plan = { add: [], merge: items, actions: items.map(item => action(item.id)) };
  const backups = Object.fromEntries(items.map(item => [item.id, 'saved']));
  assert.deepEqual(actionsToPlace(plan, new Set(measured.keys()), backups).map(item => item.id), ['SP-1053', 'SP-1055']);
});

test('a film changed before its measure is named and not measured', async () => {
  const planned = study('SP-1056');
  const item = mergeItem(planned, { fast: null, projected: lumbar(2) });
  let calls = 0;
  const { measured, failed } = await measureMerges([item], {
    measure: async () => { calls += 1; }, getState: () => ({ ...stateOf(planned), running: planned.id }), held: notHeld,
    onProgress: () => {},
  });
  assert.equal(calls, 0);
  assert.equal(measured.size, 0);
  assert.deepEqual(failed, [{ id: planned.id, fileName: planned.fileName, reason: CHANGED }]);
});

// ---------- writeMerges (P10, P17) ----------

test('writeMerges writes each record with the expectations the plan chose and builds the patch', async () => {
  const kept = study('SP-1060');
  const fresh = study('SP-1061', { labelFile: null });
  const one = mergeItem(kept, { reviewedAt: '2026-12-05T11:00:00.000Z', studyPatch: { thumbnail: 'data:thumb' } });
  const two = mergeItem(fresh, {
    labelFile: 'SP-1061.label.json', studyLabelFile: null, expect: 'missing', expectedSavedAt: null,
    recordSavedAt: '2026-12-06T10:00:00.000Z', recordAppVersion: '1.2.0',
  });
  const measured = new Map([
    [one.id, { geometry: one.fast.geometry, measurements: MEASURED, qc: { ...QC, coverage: {} } }],
    [two.id, { geometry: two.fast.geometry, measurements: MEASURED, qc: QC }],
  ]);
  const facts = [];
  const { calls, fake } = recorder();
  const live = { ...kept, subjectId: 'typed meanwhile' };
  const { patches, failed } = await writeMerges([one, two], measured, {
    imageFacts: async (id) => { facts.push(id); return FACTS; }, replaceLabelRecord: fake,
    getState: () => stateOf(live, fresh), held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, []);
  assert.deepEqual(facts, [one.id, two.id]);
  assert.equal(calls.length, 2);
  const [first, second] = calls;
  assert.equal(first.studyId, one.id);
  assert.equal(first.addedAt, ADDED_AT);
  assert.equal(first.file, 'SP-1060.label.json');
  assert.equal(first.studyLabelFile, 'SP-1060.label.json');
  assert.equal(first.expect, 'present');
  assert.equal(first.savedAt, one.expectedSavedAt);
  assert.equal(first.changed, CHANGED);
  assert.equal(first.record.saved_at, one.recordSavedAt);
  assert.equal(first.record.app_version, '1.9.1');
  assert.equal(first.record.comment, 'from the bundle');
  assert.deepEqual(first.record.image, { file: live.fileName, sha256: IMAGE_SHA, width_px: WIDTH, height_px: HEIGHT });
  assert.deepEqual(first.record.model, { name: 'hrnet', version: '2026-09-01' });
  assert.equal(second.studyLabelFile, null);
  assert.equal(second.expect, 'missing');
  assert.equal(second.savedAt, null);
  assert.equal(second.record.saved_at, '2026-12-06T10:00:00.000Z');
  assert.equal(second.record.app_version, '1.2.0');

  assert.deepEqual(patches.get(one.id), {
    thumbnail: 'data:thumb', geometry: one.fast.geometry, measurements: MEASURED, qc: { ...QC, coverage: {} },
    reviewedAt: '2026-12-05T11:00:00.000Z', labelComment: 'from the bundle', flags: ['kyphosis'], labelFile: 'SP-1060.label.json',
  });
  assert.equal(patches.get(two.id).labelFile, 'SP-1061.label.json');
  assert.equal(patches.get(two.id).reviewedAt, null);
});

test('a merge with no record on either side keeps the study\'s own labelFile', async () => {
  const planned = study('SP-1062', { labelFile: null });
  const item = mergeItem(planned, { writeRecord: false, labelFile: null, base: 'bundle' });
  const measured = new Map([[item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]]);
  const { calls, fake } = recorder();
  let read = 0;
  const { patches, failed } = await writeMerges([item], measured, {
    imageFacts: async () => { read += 1; return FACTS; }, replaceLabelRecord: fake, getState: () => stateOf(planned),
    held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, []);
  assert.equal(calls.length, 0);
  assert.equal(read, 0);
  assert.equal(Object.hasOwn(patches.get(item.id), 'labelFile'), false);
});

test('a record that could not be written keeps the film out of the patches and names it', async () => {
  const [a, b] = ['SP-1063', 'SP-1064'].map(id => mergeItem(study(id)));
  const measured = new Map([a, b].map(item => [item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]));
  const { fake } = recorder(args => (args.studyId === a.id
    ? { status: 'failed', reason: 'its annotation file could not be written' }
    : { status: 'skipped', reason: CHANGED }));
  const { patches, failed } = await writeMerges([a, b], measured, {
    imageFacts: async () => FACTS, replaceLabelRecord: fake, getState: () => stateOf(a.planned, b.planned), held: notHeld,
    onProgress: () => {},
  });
  assert.equal(patches.size, 0);
  assert.deepEqual(failed, [
    { id: a.id, fileName: a.fileName, reason: 'its annotation file could not be written' },
    { id: b.id, fileName: b.fileName, reason: CHANGED },
  ]);
});

test('an imageFacts rejection names the film instead of failing the import', async () => {
  const [a, b] = ['SP-1065', 'SP-1066'].map(id => mergeItem(study(id)));
  const measured = new Map([a, b].map(item => [item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]));
  const { calls, fake } = recorder();
  const { patches, failed } = await writeMerges([a, b], measured, {
    imageFacts: async (id) => {
      if (id === a.id) throw new Error('EBUSY: resource busy or locked, open \'C:\\Users\\x\\AppData\\predictions\\SP-1065.json\'');
      return FACTS;
    },
    replaceLabelRecord: fake, getState: () => stateOf(a.planned, b.planned), held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, [{ id: a.id, fileName: a.fileName, reason: 'its stored result could not be read' }]);
  assert.deepEqual(calls.map(call => call.studyId), [b.id]);
  assert.deepEqual([...patches.keys()], [b.id]);
});

test('a throw while building one film\'s record fails that film only', async () => {
  const items = ['SP-1067', 'SP-1068', 'SP-1069'].map(id => mergeItem(study(id)));
  const measured = new Map(items.map(item => [item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]));
  const { calls, fake } = recorder();
  const progress = [];
  const { patches, failed } = await writeMerges(items, measured, {
    imageFacts: async () => FACTS, replaceLabelRecord: fake, getState: () => stateOf(...items.map(item => item.planned)),
    held: notHeld, onProgress: (done, total) => progress.push([done, total]),
    mergedRecord: (args) => {
      if (args.study.id === 'SP-1068') throw new TypeError('Cannot read properties of undefined');
      return { saved_at: args.savedAt };
    },
  });
  assert.deepEqual(failed, [{ id: 'SP-1068', fileName: 'SP-1068.png', reason: 'it could not be merged' }]);
  assert.deepEqual(calls.map(call => call.studyId), ['SP-1067', 'SP-1069']);
  assert.deepEqual([...patches.keys()], ['SP-1067', 'SP-1069']);
  assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
});

test('a film changed during the import is named and not written', async () => {
  const planned = study('SP-1070');
  const item = mergeItem(planned);
  const measured = new Map([[item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]]);
  const { calls, fake } = recorder();
  const { patches, failed } = await writeMerges([item], measured, {
    imageFacts: async () => FACTS, replaceLabelRecord: fake,
    getState: () => stateOf({ ...planned, reviewedAt: '2026-12-13T09:00:00.000Z' }), held: notHeld, onProgress: () => {},
  });
  assert.equal(calls.length, 0);
  assert.equal(patches.size, 0);
  assert.deepEqual(failed, [{ id: item.id, fileName: item.fileName, reason: CHANGED }]);
});

test('a film whose run starts while its stored result is read is not written', async () => {
  const planned = study('SP-1071');
  const item = mergeItem(planned);
  const measured = new Map([[item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]]);
  const { calls, fake } = recorder();
  let state = stateOf(planned);
  const { patches, failed } = await writeMerges([item], measured, {
    imageFacts: async () => { state = { ...state, running: planned.id }; return FACTS; }, replaceLabelRecord: fake,
    getState: () => state, held: notHeld, onProgress: () => {},
  });
  assert.equal(calls.length, 0);
  assert.equal(patches.size, 0);
  assert.deepEqual(failed, [{ id: item.id, fileName: item.fileName, reason: CHANGED }]);
});

test('a hand-only film takes its record image and writes no outlines', async () => {
  const planned = study('SP-1072', { predictionId: null });
  const recordImage = { file: 'original.png', sha256: IMAGE_SHA, width: 1800, height: 2400 };
  const item = mergeItem(planned, { base: 'none', recordImage, studyPatch: { processingError: null, processingErrorAt: null, predictionId: null } });
  const measured = new Map([[item.id, { geometry: item.fast.geometry, measurements: MEASURED, qc: QC }]]);
  const { calls, fake } = recorder();
  let read = 0;
  const { patches, failed } = await writeMerges([item], measured, {
    imageFacts: async () => { read += 1; return FACTS; }, replaceLabelRecord: fake, getState: () => stateOf(planned),
    held: notHeld, onProgress: () => {},
  });
  assert.deepEqual(failed, []);
  assert.equal(read, 0, 'imageFacts is not called');
  const { record } = calls[0];
  assert.deepEqual(record.image, { file: 'original.png', sha256: IMAGE_SHA, width_px: 1800, height_px: 2400 });
  const contours = Object.values(record.levels).filter(level => Object.hasOwn(level, 'contour')).map(level => level.contour);
  assert.ok(contours.length > 0);
  assert.ok(contours.every(contour => contour === null), 'no outlines');
  assert.equal(patches.get(item.id).predictionId, null);
});
