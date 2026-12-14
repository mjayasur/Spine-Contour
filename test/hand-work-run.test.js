/**
 * The run core keeps hand work (plan 2026-12-12 Task 6; design §4.5, HW12, HW16, HW19, HW20, HW22, HW25): segmentStudy
 * reads the film's annotation file, merges its hand levels over the new model result, measures once, tests the review
 * mark, writes the raw result, commits the merged one and rewrites the file under the write latch; storedImageFacts
 * reads a stored result's image facts without touching the image cache.
 *
 * The window-stub harness of test/ensure-film.test.js: the bridge is stubbed on globalThis.window, with a fake label
 * folder (readLabelRecord, loadLabelRecord, saveLabelRecord over one Map); `document`, `ImageData` and
 * `createImageBitmap` get the minimum the run's decode and imageFacts need, the stored image and mask 400 x 600 (a stub
 * bitmap records its own close()). `measure` echoes what it is sent, as test/level-editor-wiring.test.js's does: a
 * lumbar request carries no region, so the stored geometry is the echo plus `region: 'lumbar'`. The store and globals
 * are put back after every test, and setTimeout is mocked (a toast arms an 8 s timer). Every film is SP-91nn
 * (SP-9150..SP-9199, this file's range), and no two tests share one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { newStudy } from '../renderer/screens/studies.js';
import { segmentStudy, setFilePayload, storedImageFacts, ensureFilm, regionLock } from '../renderer/screens/analysis.js';
import { getState, setState, subscribe } from '../renderer/store.js';
import {
  enterLevelEditor, toggleLevelVisible, hasStashedEditor, forgetLevelEditor, exitNow, saveLevelEdits, writeReviewRecord,
} from '../renderer/level-editor.js';
import { openEditor, setLevelGeometry, toggleVisible, levelState } from '../renderer/data/levels.js';
import { toLabelRecord } from '../renderer/data/label-record.js';
import { reviewMovedText } from '../renderer/data/status.js';
import { disablePersistence } from '../renderer/api.js';

const ADDED_AT = '2026-12-12T08:00:00.000Z';
const REVIEWED_AT = '2026-12-10T09:00:00.000Z';
const BYTES = new Uint8Array([1, 2, 3]);
const SHA = 'a'.repeat(64);
const WIDTH = 400;
const HEIGHT = 600;
const FILM = { image_width: WIDTH, image_height: HEIGHT, source_sha256: SHA, coordinate_space: 'original_image' };
const QC = { models: { vertebrae: 'hrnet', femoral: 'unet', s1: 'keypointrcnn' }, model_versions: { vertebrae: '2026-12-01' } };
const MEASUREMENTS = { SS: 40, PI: 50, PT: 10, LL: { 'L1-S1': 45 } };

// ---------- fixtures ----------

// A body's four corners from its superior-anterior corner, anterior on the left.
function body(x, y) {
  return {
    superior: [[x, y], [x + 40, y]],
    inferior: [[x, y + 30], [x + 40, y + 30]],
    quadrilateral: [[x, y], [x + 40, y], [x + 40, y + 30], [x, y + 30]],
  };
}

// A lumbar model result: L1-L5, S1 and two heads (`heads` overrides them).
function lumbar({ heads = [[300, 500, 40], [305, 505, 40]], shift = {} } = {}) {
  const vertebrae = {};
  ['L1', 'L2', 'L3', 'L4', 'L5'].forEach((code, i) => { vertebrae[code] = body(100 + (shift[code] ?? 0), 100 + 50 * i); });
  return { ...FILM, region: 'lumbar', vertebrae, s1_superior: [[100, 360], [140, 362]], femoral_circles: heads,
    l1_center: [120, 115], hip_midpoint: null };
}

function cervical() {
  const vertebrae = { C2: { superior: null, inferior: [[100, 80], [140, 80]], quadrilateral: null } };
  ['C3', 'C4', 'C5', 'C6', 'C7'].forEach((code, i) => { vertebrae[code] = body(100, 100 + 50 * i); });
  return { ...FILM, region: 'cervical', anterior_side: 'left', vertebrae, c2_centroid: [120, 60], c7_centroid: [120, 315],
    s1_superior: null, femoral_circles: [], hip_midpoint: null, l1_center: null, t1_superior: [[100, 360], [140, 362]] };
}

// L4 where a person dragged it: 12 px right of the model's.
const HAND_L4 = { superior: [[112, 250], [152, 250]], inferior: [[112, 280], [152, 280]] };
const withL4 = (geometry, l4 = HAND_L4) => ({ ...geometry, vertebrae: { ...geometry.vertebrae, L4: { ...l4, quadrilateral: [l4.superior[0], l4.superior[1], l4.inferior[1], l4.inferior[0]] } } });

function film(id, patch = {}) {
  return { ...newStudy({ id, fileName: `${id}.png`, filePath: null }), addedAt: ADDED_AT, ...patch };
}

// A film a model run produced, showing `geometry`.
function segmented(id, geometry, patch = {}) {
  return film(id, { measurements: structuredClone(MEASUREMENTS), geometry: structuredClone(geometry), qc: structuredClone(QC),
    predictionId: 'p-old', region: geometry.region, ...patch });
}

// What /predict answers for `geometry`, fresh each call (the run writes prediction_id and calibration onto it).
function response(geometry) {
  return { measurements: { ...MEASUREMENTS, SS: 41 }, geometry: structuredClone(geometry), qc: structuredClone(QC),
    image_png: 'AAAA', mask_png: 'AAAA', labels: { L1: 20, L2: 21, L3: 22, L4: 23, L5: 24 } };
}

/**
 * A label record Save edits would write: the editor opened over `model` (no saved record) for `region`, `change`
 * applied to it, written with `savedAt`, `appVersion` and an image of `width` x `height`.
 */
function recordOf({ model, region = 'lumbar', change = (editor) => editor, savedAt = 'T0', appVersion = 'v1.2.0',
  width = WIDTH, height = HEIGHT, comment = '' }) {
  const opened = openEditor({ study: { geometry: model }, region, modelGeometry: model, saved: null });
  const editor = { ...change(opened), comment };
  return toLabelRecord({ editor, study: { fileName: 'film.png', view: 'Standing lateral' },
    image: { file: 'film.png', sha256: SHA, width, height }, model: { name: 'hrnet', version: 'old' }, appVersion, savedAt });
}

const editL4 = (editor) => setLevelGeometry(editor, 'L4', { ...structuredClone(HAND_L4) });

class FakeImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
}

function fakeCanvas() {
  return {
    width: 0, height: 0, closed: false,
    close() { this.closed = true; },
    getContext: () => ({
      drawImage() {}, clearRect() {}, putImageData() {},
      getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    }),
    toDataURL: () => 'data:image/jpeg;base64,AAAA',
  };
}

const echo = async (request) => ({ measurements: { SS: 42 }, geometry: structuredClone(request) });

/**
 * The bridge: `predict` answers `answer` (a geometry) and counts; `measure` records each request (`measureWith`
 * replaces the echo); a label folder over `files`; `predictionFacts` gives `oldModel`'s geometry (prediction-facts'
 * `{ status: 'ok', facts }`, else `{ status: 'missing' }`: final review FW-5); `loadPrediction`
 * gives `sidecar`. `overrides` replace any channel.
 */
function makeBridge({ answer, files = new Map(), oldModel = null, sidecar = null, measureWith = echo, overrides = {} } = {}) {
  const calls = { predict: 0, measure: [], savePrediction: [], saveLabelRecord: [], readLabelRecord: 0, predictionFacts: 0 };
  const bridge = {
    predict: async () => { calls.predict += 1; return response(answer); },
    measure: async (request) => { calls.measure.push(structuredClone(request)); return measureWith(request); },
    savePrediction: async (id, saved) => { calls.savePrediction.push({ id, response: structuredClone(saved) }); },
    loadPrediction: async () => (sidecar ? structuredClone(sidecar) : null),
    readLabelRecord: async (name) => {
      calls.readLabelRecord += 1;
      return files.has(name) ? { status: 'ok', record: structuredClone(files.get(name)) } : { status: 'missing' };
    },
    loadLabelRecord: async (name) => (files.has(name) ? structuredClone(files.get(name)) : null),
    saveLabelRecord: async (name, record) => { calls.saveLabelRecord.push({ name, record: structuredClone(record) }); files.set(name, structuredClone(record)); },
    deleteLabelRecord: async () => {},
    predictionFacts: async () => {
      calls.predictionFacts += 1;
      return oldModel ? { status: 'ok', facts: { predictionId: 'p-old', width: WIDTH, height: HEIGHT, geometry: structuredClone(oldModel) } } : { status: 'missing' };
    },
    decodeFilm: async () => { throw new Error('no original in this test'); },
    ...overrides,
  };
  return { bridge, calls, files };
}

async function harness(t, bridge, studies, body) {
  const saved = getState();
  const globals = { window: globalThis.window, document: globalThis.document, ImageData: globalThis.ImageData,
    createImageBitmap: globalThis.createImageBitmap };
  const bitmaps = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.window = { spineContour: bridge };
  globalThis.document = { createElement: () => fakeCanvas() };
  globalThis.ImageData = FakeImageData;
  globalThis.createImageBitmap = async () => {
    const bitmap = { width: WIDTH, height: HEIGHT, closed: false, close() { this.closed = true; } };
    bitmaps.push(bitmap);
    return bitmap;
  };
  try {
    setState({ studies, running: null, runStage: null, batch: null, deletingStudies: false, flagsBusy: null, toast: '',
      openId: null, screen: 'studies', editing: false, levelEditor: null, selection: null, measurementDrafts: {} });
    await body({ bitmaps });
  } finally {
    exitNow();
    Object.assign(globalThis, globals);
    setState(saved);
    t.mock.timers.reset();
  }
}

const record = (id) => getState().studies.find((s) => s.id === id);

// ---------- the run ----------

test('a run over a film with no annotation file gives today\'s patch and keeps a mark the run does not move', async (t) => {
  const id = 'SP-9150';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model, { reviewedAt: REVIEWED_AT })], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: true, review: 'kept' });
    const after = record(id);
    assert.equal(after.reviewedAt, REVIEWED_AT);
    assert.deepEqual(after.geometry, model, 'the response\'s own geometry');
    assert.deepEqual(after.measurements, response(model).measurements);
    assert.deepEqual(after.qc, QC);
    assert.notEqual(after.predictionId, 'p-old');
    assert.equal(after.processingError, null);
    assert.equal(calls.measure.length, 0, 'no measuring call');
    assert.equal(calls.readLabelRecord, 0, 'no annotation file to read');
    assert.equal(calls.savePrediction.length, 1);
    assert.equal(getState().running, null);
    assert.equal(getState().runStage, null);
  });
});

test('a run over a hand file keeps the hand level, measures once, stores the raw response and keeps the file date', async (t) => {
  const id = 'SP-9151';
  const model = lumbar();
  const file = 'SP-9151.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  const { bridge, calls } = makeBridge({ answer: model, files, oldModel: model });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.kept, 1);
    assert.equal(calls.measure.length, 1, 'one measuring call');
    assert.deepEqual(calls.measure[0].vertebrae.L4.superior, HAND_L4.superior);
    assert.deepEqual(calls.measure[0].vertebrae.L4.inferior, HAND_L4.inferior);
    assert.equal(calls.savePrediction.length, 1);
    assert.deepEqual(calls.savePrediction[0].response.geometry.vertebrae.L4, model.vertebrae.L4, 'the raw response, the model\'s L4');
    const after = record(id);
    assert.deepEqual(after.geometry.vertebrae.L4.superior, HAND_L4.superior);
    assert.deepEqual(after.geometry.vertebrae.L4.inferior, HAND_L4.inferior);
    assert.deepEqual(after.qc.models, QC.models, 'qc.models kept: the film does not read as placed by hand');
    assert.equal(after.qc.manual_edits.landmarks, true);
    assert.equal(after.qc.manual_edits.femoral, false);
    assert.equal(calls.saveLabelRecord.length, 1);
    const written = calls.saveLabelRecord[0].record;
    assert.equal(calls.saveLabelRecord[0].name, file);
    assert.equal(written.saved_at, 'T0', 'the file keeps its saved date');
    assert.equal(written.app_version, 'v1.2.0');
    assert.equal(written.levels.L4.state, 'edited');
    assert.equal(written.levels.L3.state, 'segmented');
    assert.equal(written.model.name, 'hrnet');
    assert.equal(written.model.version, '2026-12-01');
    assert.deepEqual([written.image.width_px, written.image.height_px], [WIDTH, HEIGHT]);
    assert.match(written.image.sha256, /^[0-9a-f]{64}$/);
    assert.equal(after.labelFile, file);
    assert.equal(getState().running, null);
    assert.equal(getState().runStage, null);
  });
});

test('a failed measure leaves the old result and writes no sidecar', async (t) => {
  const id = 'SP-9152';
  const model = lumbar();
  const file = 'SP-9152.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  const { bridge, calls } = makeBridge({ answer: model, files, oldModel: model,
    measureWith: async () => { throw new Error('backend gone'); } });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async ({ bitmaps }) => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: false, reason: 'backend gone' });
    assert.equal(calls.savePrediction.length, 0);
    assert.equal(calls.saveLabelRecord.length, 0);
    const after = record(id);
    assert.deepEqual(after.geometry, study.geometry, 'the old result');
    assert.equal(after.predictionId, 'p-old');
    assert.equal(after.processingError, 'backend gone');
    assert.equal(getState().running, null);
    assert.ok(bitmaps.length > 0 && bitmaps.every((bitmap) => bitmap.closed), 'the decoded images are closed');
  });
});

test('a damaged annotation file stops the run before predict, with no failure mark', async (t) => {
  const id = 'SP-9153';
  const other = 'SP-9154';
  const model = lumbar();
  const broken = { ...recordOf({ model }), image: { file: 'film.png' } };
  const files = new Map([['broken.label.json', broken]]);
  const { bridge, calls } = makeBridge({ answer: model, files,
    overrides: { readLabelRecord: async (name) => (name === 'damaged.label.json' ? { status: 'damaged' } : { status: 'ok', record: broken }) } });
  const studies = [segmented(id, model, { labelFile: 'damaged.label.json' }), segmented(other, model, { labelFile: 'broken.label.json' })];
  await harness(t, bridge, studies, async () => {
    setFilePayload(id, BYTES);
    setFilePayload(other, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, reason: 'its annotation file is damaged' });
    // A file that parses but is not a record reads as damaged too (recordProblem); the interactive run says so.
    assert.deepEqual(await segmentStudy(other), { skipped: true, reason: 'its annotation file is damaged' });
    assert.equal(getState().toast, 'Could not re-run: its annotation file is damaged.');
    assert.equal(calls.predict, 0);
    for (const study of [id, other]) assert.equal(record(study).processingError, null);
    assert.equal(getState().running, null);
  });
});

test('a missing annotation file runs as a plain run and creates none', async (t) => {
  const id = 'SP-9155';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model, { labelFile: 'gone.label.json' })], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: true });
    assert.equal(calls.readLabelRecord, 1);
    assert.equal(calls.saveLabelRecord.length, 0);
    assert.equal(calls.measure.length, 0);
    assert.deepEqual(record(id).geometry, model);
  });
});

test('a film with a stashed editor is skipped as unsaved before running is set', async (t) => {
  const id = 'SP-9156';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model)], async () => {
    setFilePayload(id, BYTES);
    setState({ openId: id, screen: 'analysis' });
    await enterLevelEditor(id);
    toggleLevelVisible('T1');
    setState({ openId: null, editing: false, levelEditor: null });
    assert.ok(hasStashedEditor(id));
    const seen = [];
    const unsubscribe = subscribe((state) => { seen.push(state.running); });
    try {
      assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, unsaved: true });
      assert.deepEqual(await segmentStudy(id), { skipped: true, unsaved: true });
    } finally {
      unsubscribe();
      forgetLevelEditor(id);
    }
    assert.equal(getState().toast, 'Save or discard this film\'s edits before re-running.');
    assert.equal(calls.predict, 0);
    assert.ok(!seen.includes(id), 'running never named the film');
  });
});

test('an edit committed after the last save counts as unsaved', async (t) => {
  const id = 'SP-9157';
  const model = lumbar();
  const file = 'SP-9157.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  const { bridge, calls } = makeBridge({ answer: model, files, oldModel: model });
  // L4 saved at HAND_L4, then moved again and committed (the measure queue's manual_edits) without a save.
  const later = { superior: [[120, 250], [160, 250]], inferior: [[120, 280], [160, 280]] };
  const study = segmented(id, withL4(model, later), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, unsaved: true });
    assert.equal(calls.predict, 0);
    assert.equal(calls.predictionFacts, 1, 'the old model was read for the test');
    assert.deepEqual(record(id).geometry, study.geometry);
  });
});

test('a discarded, never-saved film with no annotation file runs', async (t) => {
  const id = 'SP-9158';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model, oldModel: model });
  const study = segmented(id, model, { qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: true });
    assert.equal(calls.predictionFacts, 1);
    assert.equal(calls.predict, 1);
    assert.deepEqual(record(id).qc, QC, 'the response\'s qc: the manual-edits mark is gone');
  });
});

test('a renumbered hidden head does not take the blame for a moved model head', async (t) => {
  const id = 'SP-9159';
  const file = 'SP-9159.label.json';
  // The old model found heads at [100,500,40] and [305,500,40]; the person hid the first. The study shows one circle.
  const oldModel = lumbar({ heads: [[100, 500, 40], [305, 500, 40]] });
  const files = new Map([[file, recordOf({ model: oldModel, change: (editor) => toggleVisible(editor, 'FH1') })]]);
  assert.equal(files.get(file).femoral_heads[0].state, 'not_visible');
  assert.equal(files.get(file).femoral_heads[1].state, 'segmented');
  const shown = lumbar({ heads: [[305, 500, 40]] });
  const answer = lumbar({ heads: [[300, 500, 40], [99, 499, 40]] });
  const { bridge } = makeBridge({ answer, files, oldModel });
  const study = segmented(id, shown, { labelFile: file, reviewedAt: REVIEWED_AT,
    qc: { ...QC, manual_edits: { landmarks: true, femoral: true } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.review, 'lost');
    assert.deepEqual(outcome.moved, ['FH1']);
    const after = record(id);
    assert.equal(after.reviewedAt, null);
    assert.deepEqual(after.qc.review_moved.codes, ['FH1']);
    assert.equal(after.qc.review_moved.by, 'rerun');
    assert.equal(reviewMovedText(after.qc), 'Re-run moved Head 1 since the review — check it');
    assert.deepEqual(after.geometry.femoral_circles, [[300, 500, 40]], 'the visible model head, the hidden one still hidden');
    const written = files.get(file);
    assert.equal(written.femoral_heads[0].state, 'segmented', 'the model head took slot 1');
    assert.equal(written.femoral_heads[1].state, 'not_visible', 'the hidden head moved to slot 2');
    assert.equal(written.femoral_heads[1].source, 'annotator');
  });
});

test('a cervical re-run keeps an unmoved mark', async (t) => {
  const id = 'SP-9160';
  const model = cervical();
  const { bridge, calls } = makeBridge({ answer: model });
  const study = segmented(id, model, { reviewedAt: REVIEWED_AT, anteriorSide: 'left' });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: true, review: 'kept' });
    assert.equal(record(id).reviewedAt, REVIEWED_AT);
    assert.equal(calls.measure.length, 0);
  });
});

test('a run clears an old review_moved line', async (t) => {
  const id = 'SP-9161';
  const model = lumbar();
  const { bridge } = makeBridge({ answer: lumbar({ shift: { L3: 5 } }) });
  const study = segmented(id, model, { qc: { ...QC, review_moved: { by: 'rerun', codes: ['L3'] } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { ok: true });
    assert.equal(Object.hasOwn(record(id).qc, 'review_moved'), false);
  });
});

test('kept counts only the hand levels the film shows', async (t) => {
  const id = 'SP-9162';
  const model = lumbar();
  const file = 'SP-9162.label.json';
  // L4 moved, and the cervical group switched on and off again on a lumbar film: C2-C7 not_visible by the annotator.
  const hideCervical = (editor) => ['C2', 'C3', 'C4', 'C5', 'C6', 'C7']
    .reduce((next, code) => toggleVisible(toggleVisible(next, code), code), editL4(editor));
  const files = new Map([[file, recordOf({ model, change: hideCervical })]]);
  assert.ok(['C2', 'C7'].every((code) => files.get(file).levels[code].state === 'not_visible' && files.get(file).levels[code].source === 'annotator'));
  const { bridge } = makeBridge({ answer: model, files, oldModel: model });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.kept, 1);
    const written = files.get(file);
    assert.equal(written.levels.C3.state, 'not_visible', 'the hidden cervical levels stay in the file');
    assert.equal(written.levels.C3.source, 'annotator');
  });
});

test('an identical re-run of a hidden head beside a placed one changes nothing', async (t) => {
  const id = 'SP-9163';
  const file = 'SP-9163.label.json';
  // SP-9575's layout: the model found one head at [140,400,20]; the person hid it and placed one at [150,400,20].
  const model = lumbar({ heads: [[140, 400, 20]] });
  const place = (editor) => setLevelGeometry(toggleVisible(editor, 'FH1'), 'FH2', { center: [150, 400], radius: 20, rim: null });
  const files = new Map([[file, recordOf({ model, change: place })]]);
  assert.equal(files.get(file).femoral_heads[0].state, 'not_visible');
  assert.equal(files.get(file).femoral_heads[1].state, 'manual');
  const { bridge } = makeBridge({ answer: model, files, oldModel: model });
  const study = segmented(id, lumbar({ heads: [[150, 400, 20]] }), { labelFile: file, reviewedAt: REVIEWED_AT,
    qc: { ...QC, manual_edits: { landmarks: true, femoral: true } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.review, 'kept');
    assert.equal(outcome.kept, 2);
    const after = record(id);
    assert.deepEqual(after.geometry.femoral_circles, [[150, 400, 20]]);
    assert.equal(after.reviewedAt, REVIEWED_AT);
    const written = files.get(file);
    assert.equal(written.femoral_heads[0].state, 'not_visible');
    assert.equal(written.femoral_heads[0].source, 'annotator');
    assert.equal(written.femoral_heads[1].state, 'manual');
    assert.deepEqual(written.femoral_heads[1].center, [150, 400]);
  });
});

test('after a swapped re-run the editor reads both heads as segmented', async (t) => {
  const id = 'SP-9164';
  const file = 'SP-9164.label.json';
  const model = lumbar({ heads: [[300, 500, 40], [310, 505, 38]] });
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  const answer = lumbar({ heads: [[310, 505, 38], [300, 500, 40]] });
  const { bridge } = makeBridge({ answer, files, oldModel: model });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.equal((await segmentStudy(id, { batch: true })).ok, true);
    assert.deepEqual(record(id).geometry.femoral_circles, answer.femoral_circles, 'the study follows the model\'s slots');
    setState({ openId: id, screen: 'analysis' });
    try {
      await enterLevelEditor(id);
      const editor = getState().levelEditor;
      assert.ok(editor, 'the editor opened');
      assert.equal(levelState(editor.levels.FH1, editor.model.FH1), 'segmented');
      assert.equal(levelState(editor.levels.FH2, editor.model.FH2), 'segmented');
      assert.equal(levelState(editor.levels.L4, editor.model.L4), 'edited');
    } finally {
      forgetLevelEditor(id);
    }
  });
});

test('a run asked for during an import is refused', async (t) => {
  const id = 'SP-9165';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model)], async () => {
    setFilePayload(id, BYTES);
    setState({ flagsBusy: 'import' });
    assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, reason: 'wait for the import to finish' });
    assert.deepEqual(await segmentStudy(id), { skipped: true, reason: 'wait for the import to finish' });
    assert.equal(getState().toast, 'Wait for the import to finish.');
    assert.equal(calls.predict, 0);
    assert.equal(getState().running, null);
  });
});

test('a read that rejects never makes segmentStudy reject', async (t) => {
  const id = 'SP-9166';
  const other = 'SP-9167';
  const model = lumbar();
  const file = 'SP-9167.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  let factReads = 0;
  const { bridge, calls } = makeBridge({ answer: model, files, overrides: {
    predictionFacts: async () => { factReads += 1; throw new Error('no bridge'); },
  } });
  const rejecting = { ...bridge, readLabelRecord: async () => { throw new Error('refused'); } };
  const edited = { ...QC, manual_edits: { landmarks: true, femoral: false } };
  await harness(t, rejecting, [segmented(id, model, { labelFile: 'x.label.json' })], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, reason: 'its annotation file is damaged' });
    assert.equal(calls.predict, 0);
  });
  // The old model cannot be read: the run goes on with oldModel null (the study matches its file, so nothing is unsaved).
  await harness(t, bridge, [segmented(other, withL4(model), { labelFile: file, qc: edited })], async () => {
    setFilePayload(other, BYTES);
    const outcome = await segmentStudy(other, { batch: true });
    assert.equal(factReads, 1, 'the old model was asked for, and the read rejected');
    assert.equal(outcome.ok, true);
    assert.equal(outcome.kept, 1);
    assert.equal(calls.predict, 1);
  });
});

test('a moved untouched level unreviews the film with the run reason', async (t) => {
  const id = 'SP-9168';
  const model = lumbar();
  const { bridge } = makeBridge({ answer: lumbar({ shift: { L3: 5 } }) });
  await harness(t, bridge, [segmented(id, model, { reviewedAt: REVIEWED_AT })], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.deepEqual(outcome, { ok: true, review: 'lost', moved: ['L3'] });
    const after = record(id);
    assert.equal(after.reviewedAt, null);
    assert.deepEqual(after.qc.review_moved, { by: 'rerun', codes: ['L3'] });
    assert.deepEqual(after.qc.models, QC.models);
  });
});

test('hand points outside the new image refuse the run before anything is written', async (t) => {
  const id = 'SP-9169';
  const model = lumbar();
  const file = 'SP-9169.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4, width: WIDTH + 1 })]]);
  const { bridge, calls } = makeBridge({ answer: model, files, oldModel: model });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async ({ bitmaps }) => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id, { batch: true }), { skipped: true, reason: 'its hand levels fall outside the new image' });
    assert.equal(calls.savePrediction.length, 0);
    assert.equal(calls.saveLabelRecord.length, 0);
    assert.equal(calls.measure.length, 0);
    assert.deepEqual(record(id).geometry, study.geometry);
    assert.equal(record(id).processingError, null);
    assert.equal(getState().running, null);
    assert.equal(getState().runStage, null);
    assert.ok(bitmaps.every((bitmap) => bitmap.closed), 'the decoded images are closed');
    assert.deepEqual(await segmentStudy(id), { skipped: true, reason: 'its hand levels fall outside the new image' });
    assert.equal(getState().toast, 'Could not re-run: its hand levels fall outside the new image.');
  });
});

test('the rewrite is skipped with a warning when the file changed during the run', async (t) => {
  const id = 'SP-9170';
  const model = lumbar();
  const file = 'SP-9170.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  let reads = 0;
  const { bridge, calls } = makeBridge({ answer: model, files, oldModel: model, overrides: {
    readLabelRecord: async (name) => {
      reads += 1;
      const read = structuredClone(files.get(name));
      return { status: 'ok', record: reads === 1 ? read : { ...read, saved_at: 'T1' } };
    },
  } });
  const study = segmented(id, withL4(model), { labelFile: file, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.recordWarning, 'it changed during the run');
    assert.equal(calls.saveLabelRecord.length, 0);
    assert.deepEqual(record(id).geometry.vertebrae.L4.superior, HAND_L4.superior, 'the merged result stands');
    assert.equal(getState().running, null);
  });
});

test('the interactive run says what happened', async (t) => {
  const id = 'SP-9171';
  const model = lumbar();
  const file = 'SP-9171.label.json';
  const files = new Map([[file, recordOf({ model, change: editL4 })]]);
  const { bridge } = makeBridge({ answer: model, files, oldModel: model });
  const study = segmented(id, withL4(model), { labelFile: file, reviewedAt: REVIEWED_AT,
    qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  await harness(t, bridge, [study], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id), { ok: true, kept: 1, review: 'kept' });
    assert.equal(getState().toast, 'Re-ran segmentation. Your 1 hand-edited level was kept; the film stays reviewed.');
    assert.equal(record(id).reviewedAt, REVIEWED_AT);
  });
});

test('Edit, Save edits and the region selects wait out an import (P19)', async (t) => {
  const id = 'SP-9176';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model)], async () => {
    setState({ openId: id, screen: 'analysis', flagsBusy: 'import' });
    assert.deepEqual(regionLock(record(id), getState()), { locked: true, title: 'Wait for the import to finish' }, 'a title: no period (FW-11)');
    await enterLevelEditor(id);
    assert.equal(getState().levelEditor, null, 'edit mode did not open');
    assert.equal(getState().toast, 'Wait for the import to finish.');
    // An editor opened before the import: Save edits writes nothing while it runs.
    setState({ flagsBusy: null, toast: '' });
    assert.deepEqual(regionLock(record(id), getState()).locked, false);
    await enterLevelEditor(id);
    assert.ok(getState().levelEditor, 'edit mode opened once the import ended');
    toggleLevelVisible('T1');
    setState({ flagsBusy: 'import' });
    try {
      await saveLevelEdits();
      assert.equal(calls.saveLabelRecord.length, 0, 'no annotation file written');
      assert.equal(getState().toast, 'Wait for the import to finish.');
      assert.equal(record(id).labelFile ?? null, null);
    } finally {
      forgetLevelEditor(id);
    }
  });
});

// ---------- storedImageFacts ----------

const SIDECAR = { prediction_id: 'p1', image_png: 'AAAA', mask_png: 'AAAA', labels: { L1: 20 }, geometry: lumbar(),
  measurements: MEASUREMENTS, qc: QC };

test('storedImageFacts reads the sidecar on disk, leaves the image cache alone and closes what it decoded', async (t) => {
  const id = 'SP-9172';
  const cached = 'SP-9173';
  const decoded = { width: 2, height: 1, bitsStored: 16, valueMin: 0, valueMax: 100, window: null, scaled: false,
    pixels: new Uint8Array([0, 0, 100, 0]) };
  const { bridge } = makeBridge({ sidecar: SIDECAR, overrides: { decodeFilm: async () => decoded } });
  await harness(t, bridge, [segmented(id, lumbar(), { predictionId: 'p1' }), film(cached)], async ({ bitmaps }) => {
    // Another film's preview sits in the image cache.
    setFilePayload(cached, BYTES);
    const before = await ensureFilm(cached);
    assert.ok(before.images);
    const facts = await storedImageFacts(id);
    assert.match(facts.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual([facts.width, facts.height], [WIDTH, HEIGHT]);
    assert.equal(facts.maskPixels.length, WIDTH * HEIGHT * 4);
    assert.deepEqual(facts.labels, { L1: 20 });
    assert.deepEqual(facts.geometry, SIDECAR.geometry);
    assert.equal(bitmaps.length, 2, 'the image and the mask');
    assert.ok(bitmaps.every((bitmap) => bitmap.closed), 'every bitmap it decoded is closed');
    assert.equal(before.images.image.closed, false, 'the cached film keeps its bitmaps open');
    const again = await ensureFilm(cached);
    assert.equal(again.images, before.images, 'the image cache still holds the other film');
  });
});

test('storedImageFacts rejects when there is no sidecar', async (t) => {
  const id = 'SP-9174';
  const { bridge } = makeBridge({ sidecar: null });
  await harness(t, bridge, [segmented(id, lumbar())], async () => {
    await assert.rejects(storedImageFacts(id));
  });
});

test('storedImageFacts does not refuse a sidecar that is not the study\'s own', async (t) => {
  const id = 'SP-9175';
  const { bridge } = makeBridge({ sidecar: { ...SIDECAR, prediction_id: 'p-other' } });
  await harness(t, bridge, [segmented(id, lumbar(), { predictionId: 'p1' })], async () => {
    const facts = await storedImageFacts(id);
    assert.deepEqual(facts.geometry, SIDECAR.geometry);
  });
});

// ---------- the closing toast keeps the sidecar notice (fix round 1) ----------

test('a re-run whose sidecar write fails says so after the re-run text', async (t) => {
  const id = 'SP-9177';
  const model = lumbar();
  const { bridge } = makeBridge({ answer: model, overrides: { savePrediction: async () => { throw new Error('disk full'); } } });
  await harness(t, bridge, [segmented(id, model, { reviewedAt: REVIEWED_AT })], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id),
      { ok: true, review: 'kept', warning: 'the segmentation images could not be stored: disk full' });
    assert.equal(getState().toast,
      'Re-ran segmentation. The film stays reviewed. Saved the measurements, but the segmentation images could not be stored: disk full');
    assert.equal(record(id).reviewedAt, REVIEWED_AT);
  });
});

test('a first segmentation whose sidecar write fails shows today\'s toast alone', async (t) => {
  const id = 'SP-9178';
  const model = lumbar();
  const { bridge } = makeBridge({ answer: model, overrides: { savePrediction: async () => { throw new Error('disk full'); } } });
  await harness(t, bridge, [film(id)], async () => {
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id), { ok: true, warning: 'the segmentation images could not be stored: disk full' });
    assert.equal(getState().toast, 'Saved the measurements, but the segmentation images could not be stored: disk full');
  });
});

// ---------- a hide recorded through Mark reviewed (final review FW-2) ----------

test('a hide committed, then marked reviewed with no annotation file, stays hidden through a re-run and keeps the mark', async (t) => {
  const id = 'SP-9180';
  const model = lumbar();
  // The committed edits: L4 moved and L5 hidden, on the study only (the editor that held them was lost to a restart).
  const shows = withL4(model);
  delete shows.vertebrae.L5;
  const study = segmented(id, shows, { predictionId: 'p-old', reviewedAt: REVIEWED_AT, qc: { ...QC, manual_edits: { landmarks: true, femoral: false } } });
  const sidecar = { prediction_id: 'p-old', image_png: 'AAAA', mask_png: 'AAAA', labels: { L1: 20 }, geometry: model,
    measurements: MEASUREMENTS, qc: QC };
  const { bridge, calls, files } = makeBridge({ answer: model, oldModel: model, sidecar });
  await harness(t, bridge, [study], async () => {
    // Mark reviewed writes the file from the stored state (level-editor.js writeReviewRecord, saved: null).
    assert.equal(await writeReviewRecord(id), 'written');
    const file = record(id).labelFile;
    const reviewed = files.get(file);
    assert.deepEqual([reviewed.levels.L5.state, reviewed.levels.L5.source], ['not_placed', 'model'], 'precondition: how the hide is written');
    assert.deepEqual([reviewed.levels.L4.state, reviewed.levels.L4.source], ['edited', 'model']);

    setFilePayload(id, BYTES);
    const outcome = await segmentStudy(id, { batch: true });
    assert.deepEqual(outcome, { ok: true, kept: 2, review: 'kept' }, 'L4 and the hidden L5 kept; the mark is not lost on L5');
    const after = record(id);
    assert.equal(after.geometry.vertebrae.L5, undefined, 'L5 stays hidden');
    assert.deepEqual(after.geometry.vertebrae.L4.superior, HAND_L4.superior);
    assert.equal(after.reviewedAt, REVIEWED_AT);
    assert.equal(Object.hasOwn(after.qc, 'review_moved'), false);
    const written = calls.saveLabelRecord.at(-1).record;
    assert.deepEqual([written.levels.L5.state, written.levels.L5.source], ['not_visible', 'annotator'], 'the rewritten file names the hide');
  });
});

// LAST in this file: disablePersistence is module state with no way back (test/api-persistence.test.js), so every test
// after it would run with persistence off. node --test runs each file in its own process, so no other file sees it.
test('with persistence off the closing toast ends with the not-saved sentence', async (t) => {
  const id = 'SP-9179';
  const model = lumbar();
  const { bridge, calls } = makeBridge({ answer: model });
  await harness(t, bridge, [segmented(id, model, { reviewedAt: REVIEWED_AT })], async () => {
    disablePersistence('the store was written by a newer version');
    setFilePayload(id, BYTES);
    assert.deepEqual(await segmentStudy(id), { ok: true, review: 'kept' });
    assert.equal(calls.savePrediction.length, 0);
    assert.equal(getState().toast,
      'Re-ran segmentation. The film stays reviewed. Studies are not being saved this session, so the segmentation images were not stored.');
  });
});
