import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  BUNDLE_SCHEMA, bundleFolderName, studyFolderName, localFilmHash, planExport, exportMessage,
  DEFAULT_IMPORT_OPTIONS, planImport, applyImport, importPromptText, importMessage, nothingToImportMessage,
} from '../renderer/data/bundle.js';
import { mergedRecord } from '../renderer/data/hand-merge.js';
import { levelsFromGeometry } from '../renderer/data/levels.js';
import { isHandPlaced, hasStoredImage, predictionMatchesStudy } from '../renderer/data/predictions.js';
import { deriveStatus } from '../renderer/data/status.js';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

test('BUNDLE_SCHEMA names the manifest', () => {
  assert.equal(BUNDLE_SCHEMA, 'spinecontour.bundle/1');
});

// ---------- bundleFolderName ----------

test('bundleFolderName is spine-contour-export-<date>-<HHMM> in local time with -2, -3 on a case-insensitive clash', () => {
  const now = new Date(2026, 9, 15, 14, 32);
  assert.equal(bundleFolderName(now, []), 'spine-contour-export-2026-10-15-1432');
  assert.equal(bundleFolderName(now), 'spine-contour-export-2026-10-15-1432', 'taken is optional');
  assert.equal(bundleFolderName(now, ['SPINE-CONTOUR-EXPORT-2026-10-15-1432']), 'spine-contour-export-2026-10-15-1432-2');
  assert.equal(
    bundleFolderName(now, ['SPINE-CONTOUR-EXPORT-2026-10-15-1432', 'spine-contour-export-2026-10-15-1432-2']),
    'spine-contour-export-2026-10-15-1432-3',
  );
  assert.equal(bundleFolderName(now, new Set(['spine-contour-export-2026-10-15-1432'])), 'spine-contour-export-2026-10-15-1432-2', 'any iterable');
  assert.equal(bundleFolderName(now, ['spine-contour-export-2026-10-15-1432-2']), 'spine-contour-export-2026-10-15-1432', 'a gap is not filled out of order');
  assert.equal(bundleFolderName(now, ['other-folder']), 'spine-contour-export-2026-10-15-1432');
});

test('bundleFolderName pads the month, day, hour and minute', () => {
  assert.equal(bundleFolderName(new Date(2026, 0, 5, 3, 7), []), 'spine-contour-export-2026-01-05-0307');
  assert.equal(bundleFolderName(new Date(2026, 11, 31, 23, 59), []), 'spine-contour-export-2026-12-31-2359');
  assert.equal(bundleFolderName(new Date(2026, 5, 1, 0, 0), []), 'spine-contour-export-2026-06-01-0000');
});

// ---------- studyFolderName ----------

test('studyFolderName uses the safe stem and suffixes clashes', () => {
  assert.equal(studyFolderName('film', []), 'film');
  assert.equal(studyFolderName('film'), 'film', 'taken is optional');
  assert.equal(studyFolderName('a:b', []), 'a_b');
  assert.equal(studyFolderName('a:b', ['A_B']), 'a_b-2', 'the clash check runs on the safe stem, ignoring case');
  assert.equal(studyFolderName('a:b', ['A_B', 'a_b-2']), 'a_b-3');
  assert.equal(studyFolderName('Film', ['film']), 'Film-2');
  assert.equal(studyFolderName('con', []), 'con_', 'a Windows device name takes a _');
  assert.equal(studyFolderName('', []), 'film', 'an empty stem is film');
  assert.equal(studyFolderName('film', new Set(['film'])), 'film-2', 'any iterable');
});

test('studyFolderName drops trailing dots and spaces, which Windows cannot keep, and falls back to film (S10)', () => {
  assert.equal(studyFolderName('film.', []), 'film');
  assert.equal(studyFolderName('film. .', []), 'film');
  assert.equal(studyFolderName('film  ', []), 'film');
  assert.equal(studyFolderName('a b.v2. ', []), 'a b.v2', 'inner dots and spaces stay');
  assert.equal(studyFolderName('. ', []), 'film', 'nothing left after the trim');
  assert.equal(studyFolderName('...', []), 'film');
  assert.equal(studyFolderName('   ', []), 'film');
  assert.equal(studyFolderName('film.', ['film']), 'film-2', 'the clash check runs on the trimmed name');
  assert.equal(studyFolderName('con.', []), 'con_', 'a device name is still made safe');
});

// ---------- localFilmHash ----------

test('localFilmHash prefers the calibration digest, then the geometry digest, else null', () => {
  assert.equal(localFilmHash({ calibration: { source_sha256: HASH_A }, geometry: { source_sha256: HASH_B } }), HASH_A);
  assert.equal(localFilmHash({ calibration: null, geometry: { source_sha256: HASH_B } }), HASH_B);
  assert.equal(localFilmHash({ calibration: {}, geometry: { source_sha256: HASH_B } }), HASH_B);
  assert.equal(localFilmHash({ geometry: { source_sha256: HASH_B } }), HASH_B);
  assert.equal(localFilmHash({ calibration: { source_sha256: HASH_A } }), HASH_A);
  assert.equal(localFilmHash({ calibration: null, geometry: null }), null);
  assert.equal(localFilmHash({}), null);
  assert.equal(localFilmHash(null), null);
  assert.equal(localFilmHash(undefined), null);
});

test('localFilmHash returns only a 64-hex string', () => {
  assert.equal(localFilmHash({ calibration: { source_sha256: 'abc' } }), null, 'too short');
  assert.equal(localFilmHash({ calibration: { source_sha256: 'g'.repeat(64) } }), null, 'not hex');
  assert.equal(localFilmHash({ calibration: { source_sha256: HASH_A + 'a' } }), null, 'too long');
  assert.equal(localFilmHash({ calibration: { source_sha256: 12 } }), null, 'not a string');
  assert.equal(localFilmHash({ calibration: { source_sha256: 'A'.repeat(64) } }), null, 'the backend writes lower case');
  assert.equal(
    localFilmHash({ calibration: { source_sha256: 'nope' }, geometry: { source_sha256: HASH_B } }), HASH_B,
    'a malformed calibration digest does not hide a good geometry digest',
  );
});

// ---------- planExport ----------

const real = (over = {}) => ({
  id: 'SP-1001', source: 'real', fileName: 'film.png', filePath: 'C:\\x\\film.png', labelFile: null,
  calibration: null, geometry: null, ...over,
});

test('planExport drops demo studies, clears filePath on the study copy, keeps the source path on the entry, and names folders without clashes', () => {
  const first = real({
    id: 'SP-1001', labelFile: 'film.label.json', calibration: { source_sha256: HASH_A, pixel_spacing_mm: 0.2 },
    geometry: { source_sha256: HASH_B }, subjectId: 'S1', labelComment: 'a comment',
  });
  const demo = { id: 'SP-0001', source: 'demo', fileName: 'demo.png', filePath: null };
  const second = real({ id: 'SP-1002', filePath: 'C:\\y\\film.png' });
  const studies = [first, demo, second];
  const snapshot = structuredClone(studies);

  const plan = planExport(studies, new Date(2026, 9, 15, 14, 32), []);

  assert.equal(plan.name, 'spine-contour-export-2026-10-15-1432');
  assert.equal(plan.entries.length, 2, 'the demo study is dropped');
  assert.deepEqual(plan.entries.map(entry => entry.dir), ['film', 'film-2'], 'same-named films get distinct folders, in the given order');
  assert.deepEqual(plan.entries.map(entry => entry.sourceId), ['SP-1001', 'SP-1002']);
  assert.deepEqual(plan.entries.map(entry => entry.fileName), ['film.png', 'film.png']);

  const [a, b] = plan.entries;
  assert.equal(a.study.filePath, null, 'the study copy carries no path');
  assert.equal(a.filePath, 'C:\\x\\film.png', 'the entry keeps the path to read the film from');
  assert.equal(b.study.filePath, null);
  assert.equal(b.filePath, 'C:\\y\\film.png');
  assert.equal(a.labelFile, 'film.label.json');
  assert.equal(b.labelFile, null);
  assert.equal(a.calibrationDigest, HASH_A);
  assert.equal(b.calibrationDigest, null);
  assert.equal(a.study.subjectId, 'S1', 'every other field is as given');
  assert.equal(a.study.labelComment, 'a comment');
  assert.equal(a.study.id, 'SP-1001');
  assert.notEqual(a.study, first, 'the entry holds a copy');

  assert.deepEqual(studies, snapshot, 'the input records are not mutated');
  assert.equal(first.filePath, 'C:\\x\\film.png');
});

test('planExport names the bundle folder around the names already taken, and an empty library plans nothing', () => {
  const now = new Date(2026, 9, 15, 14, 32);
  assert.equal(planExport([real()], now, ['spine-contour-export-2026-10-15-1432']).name, 'spine-contour-export-2026-10-15-1432-2');
  assert.equal(planExport([real()], now).name, 'spine-contour-export-2026-10-15-1432', 'taken is optional');
  const none = planExport([{ id: 'SP-0001', source: 'demo', fileName: 'd.png' }], now, []);
  assert.deepEqual(none.entries, []);
  assert.deepEqual(planExport([], now, []).entries, []);
  assert.deepEqual(planExport(undefined, now, []).entries, []);
});

test('planExport takes the folder name from the film file name, made safe', () => {
  const plan = planExport([
    real({ id: 'SP-1001', fileName: 'pre:op.v2.png' }),
    real({ id: 'SP-1002', fileName: 'PRE_OP.V2.png' }),
    real({ id: 'SP-1003', fileName: 'CON.png' }),
  ], new Date(2026, 9, 15, 14, 32), []);
  assert.deepEqual(plan.entries.map(entry => entry.dir), ['pre_op.v2', 'PRE_OP.V2-2', 'CON_']);
});

test('planExport never names a study folder manifest.json or its temp file, ignoring case (ruling S10, Task 2 review)', () => {
  const plan = planExport([
    real({ id: 'SP-1001', fileName: 'manifest.json.png' }),
    real({ id: 'SP-1002', fileName: 'MANIFEST.JSON.png' }),
    real({ id: 'SP-1003', fileName: 'manifest.json.tmp.png' }),
    real({ id: 'SP-1004', fileName: 'Manifest.Json.Tmp.png' }),
    real({ id: 'SP-1005', fileName: 'manifest.png' }),
  ], new Date(2026, 9, 15, 14, 32), []);
  assert.deepEqual(plan.entries.map(entry => entry.dir),
    ['manifest.json-2', 'MANIFEST.JSON-3', 'manifest.json.tmp-2', 'Manifest.Json.Tmp-3', 'manifest']);
});

test('planExport settles clashes against every earlier folder, case-insensitively, without filling gaps out of order', () => {
  const plan = planExport([
    real({ id: 'SP-1001', fileName: 'film-2.png' }),
    real({ id: 'SP-1002', fileName: 'film.png' }),
    real({ id: 'SP-1003', fileName: 'FILM.png' }),
    real({ id: 'SP-1004', fileName: 'film.dcm' }),
    real({ id: 'SP-1005', fileName: 'Film-3.png' }),
  ], new Date(2026, 9, 15, 14, 32), []);
  assert.deepEqual(plan.entries.map(entry => entry.dir), ['film-2', 'film', 'FILM-3', 'film-4', 'Film-3-2']);
});

test('planExport writes a study with an empty label name as no label and one with no file name under the folder film', () => {
  const plan = planExport([
    real({ id: 'SP-1001', fileName: 'other.png', labelFile: '' }),
    real({ id: 'SP-1002', fileName: undefined }),
    real({ id: 'SP-1003', fileName: '' }),
  ], new Date(2026, 9, 15, 14, 32), []);
  assert.equal(plan.entries[0].labelFile, null, 'an empty name is no name');
  assert.deepEqual(plan.entries.map(entry => entry.dir), ['other', 'film', 'film-2']);
  assert.equal(plan.entries[1].fileName, undefined, 'the entry still says what the study said');
});

test('planExport passes a calibration digest only when it is 64 lower-case hex, so one damaged digest never blocks an export (S13)', () => {
  const digestOf = source_sha256 => planExport([real({ calibration: { source_sha256 } })], new Date(2026, 9, 15, 14, 32), [])
    .entries[0].calibrationDigest;
  assert.equal(digestOf(HASH_A), HASH_A);
  assert.equal(digestOf('abc'), null, 'too short');
  assert.equal(digestOf('A'.repeat(64)), null, 'upper case');
  assert.equal(digestOf('g'.repeat(64)), null, 'not hex');
  assert.equal(digestOf(HASH_A + 'a'), null, 'too long');
  assert.equal(digestOf(12), null, 'not a string');
  assert.equal(digestOf(undefined), null, 'absent');
  assert.equal(planExport([real({ calibration: null })], new Date(2026, 9, 15, 14, 32), []).entries[0].calibrationDigest, null);
});

// ---------- exportMessage ----------

test('exportMessage names the count and path, then the missing-film and not-read clauses only when non-zero', () => {
  assert.equal(
    exportMessage({ path: 'P', written: 12, filmsMissing: [], notRead: [] }),
    'Exported 12 studies to P',
  );
  assert.equal(
    exportMessage({ path: 'P', written: 12, filmsMissing: ['a.png', 'b.png'], notRead: ['c.png sidecar'] }),
    'Exported 12 studies to P \u00b7 2 films were not found and were left out (a.png, b.png) \u00b7 1 file could not be read (c.png sidecar)',
  );
});

test('exportMessage uses the singular for one study, one film and one file, and the plural otherwise (S40: the list names sidecars, records and calibrations)', () => {
  assert.equal(exportMessage({ path: 'P', written: 1, filmsMissing: [], notRead: [] }), 'Exported 1 study to P');
  assert.equal(exportMessage({ path: 'P', written: 0, filmsMissing: [], notRead: [] }), 'Exported 0 studies to P');
  assert.equal(
    exportMessage({ path: 'P', written: 3, filmsMissing: ['a.png'], notRead: [] }),
    'Exported 3 studies to P \u00b7 1 film was not found and was left out (a.png)',
  );
  assert.equal(
    exportMessage({ path: 'P', written: 3, filmsMissing: [], notRead: ['a.png sidecar', 'b.label.json', 'c.png calibration'] }),
    'Exported 3 studies to P \u00b7 3 files could not be read (a.png sidecar, b.label.json, c.png calibration)',
  );
});

test('exportMessage reads an absent list as empty', () => {
  assert.equal(exportMessage({ path: 'P', written: 2 }), 'Exported 2 studies to P');
});

// ---------- planImport ----------

const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);
const HASH_E = 'e'.repeat(64);
const IMAGE_1 = '1'.repeat(64);
const IMAGE_2 = '2'.repeat(64);
const IMAGE_3 = '3'.repeat(64);
const ALREADY = 'already in the library';
const day = (d, hour = 10) => `2026-10-${String(d).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

// (Plan 2026-12-12 Task 9) Every record, result and study below is on one 2040 x 2720 film, the size of the label
// record example, so the frame guard (HW25) passes unless a test makes it fail.
const EXAMPLE = JSON.parse(fs.readFileSync(new URL('../docs/design/level-editor/label-record.example.json', import.meta.url), 'utf8'));
const WIDTH = 2040;
const HEIGHT = 2720;
const MEASURED = { PI: 50, PT: 20, SS: 30, L1PA: null, LL: { 'L1-S1': 40 } };
// What validate keeps for a lumbar film with one head: PI and PT need the hip midpoint two heads give.
const MEASURED_ONE_HEAD = { PI: null, PT: null, SS: 30, L1PA: null, LL: { 'L1-S1': 40 } };
const MODEL_QC = { models: { vertebrae: 'hrnet' }, model_versions: { vertebrae: '2026-09-01' } };

// A body 200 px square with its top-left corner at (x, y): as a study stores it, and as a label record writes it.
const studyBody = (x, y) => ({
  superior: [[x, y], [x + 200, y]], inferior: [[x, y + 200], [x + 200, y + 200]],
  quadrilateral: [[x, y], [x + 200, y], [x + 200, y + 200], [x, y + 200]],
});
const corners = (x, y) => ({ sa: [x, y], sp: [x + 200, y], ia: [x, y + 200], ip: [x + 200, y + 200] });

// A lumbar model result on the film: L1-L5 at x 900 (`moved` shifts a level right by that many px), S1 and the heads.
function lumbarResult({ moved = {}, circles = [[700, 2300, 130], [820, 2310, 125]], sha = HASH_A } = {}) {
  const at = (code, y) => studyBody(900 + (moved[code] ?? 0), y);
  return {
    region: 'lumbar', image_width: WIDTH, image_height: HEIGHT, coordinate_space: 'original_image', source_sha256: sha,
    vertebrae: { L1: at('L1', 300), L2: at('L2', 600), L3: at('L3', 900), L4: at('L4', 1200), L5: at('L5', 1500) },
    s1_superior: [[950, 1800], [1150, 1750]], l1_center: [1000 + (moved.L1 ?? 0), 400],
    hip_midpoint: circles.length === 2 ? [(circles[0][0] + circles[1][0]) / 2, (circles[0][1] + circles[1][1]) / 2] : null,
    femoral_circles: circles,
  };
}

// A label record as the app writes one: the example, saved at `saved_at` on the image with digest `sha256`, with this
// comment, no flags and no hand levels (the example's edited and manual levels read back as segmented). A test adds
// the hand levels it needs (withHand). recordProblem accepts it as it is.
function labelRecord(saved_at, sha256 = IMAGE_1, comment = null) {
  const record = structuredClone(EXAMPLE);
  record.saved_at = saved_at;
  record.image = { ...record.image, sha256, width_px: WIDTH, height_px: HEIGHT };
  record.comment = comment;
  record.flags = [];
  for (const level of Object.values(record.levels)) {
    if (level.source === 'annotator') Object.assign(level, { state: 'segmented', source: 'model', edited_points: [], model_corners: null });
  }
  for (const head of record.femoral_heads) {
    if (head.source === 'annotator') Object.assign(head, { state: 'segmented', source: 'model', edited_points: [], rim: null, model_circle: null });
  }
  return record;
}

// The record with these raw entries: a level by its code, a head (FH1, FH2) by its id.
function withHand(record, entries) {
  const out = structuredClone(record);
  for (const [code, entry] of Object.entries(entries)) {
    if (code === 'FH1' || code === 'FH2') {
      const id = code === 'FH1' ? 1 : 2;
      out.femoral_heads = [...out.femoral_heads.filter(head => head.id !== id), { id, ...entry }].sort((a, b) => a.id - b.id);
    } else {
      out.levels[code] = entry;
    }
  }
  return out;
}
// A body the annotator placed (manual), or moved from the model's corners at `mx` (edited).
const handBody = (x, y, mx = null) => ({
  state: mx === null ? 'manual' : 'edited', source: 'annotator', edited_points: ['sa', 'sp', 'ia', 'ip'],
  corners: corners(x, y), model_corners: mx === null ? null : corners(mx, y), contour: null,
});
const hiddenByHand = () => ({ state: 'not_visible', source: 'annotator', edited_points: [] });
const segmentedHead = ([x, y, r]) => ({ state: 'segmented', source: 'model', edited_points: [], center: [x, y], radius: r, rim: null, model_circle: null });

// A study.json as readBundle parses it: the minimum validate accepts, so the rest takes its defaults.
const bundledStudy = (over = {}) => ({
  id: 'SP-2000', source: 'real', filePath: null, fileName: 'film.png', addedAt: day(1), view: 'Standing lateral', ...over,
});
// The facts of a bundle's stored result (readBundle's `entry.model`, Task 4), on the film.
const bundleModel = (predictionId, over = {}) => ({
  predictionId, width: WIDTH, height: HEIGHT, geometry: lumbarResult(), measurements: MEASURED, qc: MODEL_QC, ...over,
});

// One readBundle entry, shaped as bundle-io.js builds it. `rawStudy` replaces the whole study.json (null, text, ...).
// With a sidecar (`prediction`) the entry carries its facts as `model`, and its study the result they describe.
function entryFor(dir, opts = {}) {
  const {
    fileName = `${dir}.png`, film = true, hash = film ? HASH_A : null, record = null, prediction = false,
    calibration = false, study = {}, problems = [],
  } = opts;
  const model = 'model' in opts ? opts.model
    : prediction ? bundleModel(`p-${dir}`, { geometry: lumbarResult({ sha: typeof hash === 'string' ? hash : HASH_A }) }) : null;
  const result = model ? { predictionId: model.predictionId, geometry: model.geometry, measurements: model.measurements, qc: model.qc } : {};
  return {
    dir,
    manifest: {
      dir, source_id: 'SP-2000', file_name: fileName, film: film ? `film/${fileName}` : null, film_sha256: hash,
      prediction: prediction ? 'prediction.json' : null, label: record ? `${dir}.label.json` : null,
      calibration: calibration ? 'calibration.json' : null,
    },
    study: 'rawStudy' in opts ? opts.rawStudy : bundledStudy({ fileName, labelFile: record ? 'original.label.json' : null, ...result, ...study }),
    record,
    has: { prediction, calibration, film },
    filmPath: film ? `C:\\bundle\\${dir}\\film\\${fileName}` : null,
    model,
    problems,
  };
}
const bundleOf = (...entries) => ({
  manifest: { schema: BUNDLE_SCHEMA, app_version: '1.2.0', exported_at: day(15), studies: entries.map(entry => entry.manifest) },
  entries,
});

// A normalized local study (every field validate would give it), so a patch shows exactly which fields it touched.
const local = (id, over = {}) => ({
  id, source: 'real', fileName: `${id}.png`, filePath: `C:\\films\\${id}.png`, addedAt: day(1), view: 'Standing lateral',
  region: 'lumbar', anteriorSide: null, predictionId: null, processingError: null, processingErrorAt: null,
  name: null, workspaceFolder: null, subjectId: null, timepoint: null, filmDate: null, note: null, labelComment: null,
  labelFile: null, reviewedAt: null, thumbnail: null, measurements: null, geometry: null, qc: null, calibration: null,
  clinical: {}, flags: [], ...over,
});
// A local film with a model result: its stored result is `result`, and the study shows `shows` (its own hand levels
// over the result, when it has some).
const segmentedLocal = (id, { result = lumbarResult(), shows = result, ...over } = {}) => local(id, {
  predictionId: `p-${id}`, geometry: shows, measurements: MEASURED, qc: MODEL_QC, ...over,
});
// The facts prediction-facts reads from a local film's sidecar (Task 4).
const factsOf = (study, geometry = lumbarResult(), over = {}) => ({
  predictionId: study.predictionId ?? null, width: WIDTH, height: HEIGHT, geometry, measurements: MEASURED, qc: MODEL_QC, ...over,
});

function planOf(entries, over = {}) {
  return planImport({
    bundle: bundleOf(...entries), studies: [], localHashes: {}, localRecords: {}, localFacts: {}, unsaved: new Set(), ...over,
  });
}

// One local study with its film hash and (maybe) its label record read, as the screen would read them.
const withLocal = (id, hash, record, over = {}) => ({
  studies: [local(id, over)], localHashes: { [id]: hash }, localRecords: record == null ? {} : { [id]: record },
});
// The read-label-record statuses (Task 4): a record, none, or one that could not be read or parsed.
const okRecord = record => ({ status: 'ok', record });
const localRecord = (saved_at, image_sha256 = IMAGE_1, comment = null) => okRecord(labelRecord(saved_at, image_sha256, comment));
const MISSING = Object.freeze({ status: 'missing' });
const DAMAGED = Object.freeze({ status: 'damaged' });
// A calibration reference made on the film with this digest (the smallest one normalizeCalibration keeps).
const calibrationOf = source_sha256 => ({
  version: 1, coordinate_space: 'original_image', source_sha256, width: 100, height: 100,
  status: 'not_found', candidates: [], selected_index: null,
});
// A reference a person corrected by hand: a `mm` reference 50 px long (the smallest corrected one normalizeCalibration keeps).
const correctedOf = (source_sha256, mm = 10) => ({
  version: 1, coordinate_space: 'original_image', source_sha256, width: 100, height: 100, status: 'corrected',
  candidates: [{ endpoints: [[10, 10], [10, 60]], value_mm: mm, length_px: 50, status: 'accepted' }],
  selected_index: 0, spacing: { row_mm: mm / 50, column_mm: mm / 50, source: 'manual_reference' },
});

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

// What Task 10's confirm leaves for a merge item, so a test can plan the same bundle again: the study patch (the
// projection stands in for the measured geometry, with fixed numbers) and the rewritten record. `live` is the study as
// it is at the confirm.
function confirmedMerge(item, live) {
  const measured = item.projected
    ? { geometry: item.projected, measurements: MEASURED, qc: { ...(item.qcBase ?? {}), manual_edits: { landmarks: true, femoral: item.femoralHand } } }
    : item.fast;
  let qc = measured.qc;
  if (item.reviewMoved) qc = { ...(qc ?? {}), review_moved: item.reviewMoved };
  else if (item.reviewedAt !== null && qc && Object.hasOwn(qc, 'review_moved')) {
    const { review_moved: _line, ...rest } = qc;
    qc = rest;
  }
  const patch = {
    ...item.studyPatch, geometry: measured.geometry, measurements: measured.measurements, qc, reviewedAt: item.reviewedAt,
    labelComment: item.comment, flags: item.flags,
  };
  let record = null;
  if (item.writeRecord) {
    const image = item.base === 'none' ? item.recordImage : { file: live.fileName, sha256: IMAGE_1, width: WIDTH, height: HEIGHT };
    record = mergedRecord({
      levels: item.levels, model: item.model, region: item.region, comment: item.comment, study: { ...live, ...item.studyPatch },
      image, modelInfo: item.modelInfo, appVersion: item.recordAppVersion, savedAt: item.recordSavedAt, mask: null,
    });
    patch.labelFile = item.labelFile;
  }
  return { patch, study: { ...live, ...patch }, record };
}

test('planImport: an entry whose film matches no local study is added with the next id, a fresh label name and its film path', () => {
  const entry = entryFor('a', { hash: HASH_A, record: labelRecord(day(10)) });
  const plan = planOf([entry], { studies: [local('SP-1004')] });

  assert.deepEqual(Object.keys(plan).sort(), ['actions', 'add', 'bundleLevelsRefused', 'conflicts', 'flag', 'merge', 'skip']);
  assert.equal(plan.add.length, 1);
  assert.deepEqual(plan.merge, []);
  assert.deepEqual(plan.skip, []);
  const [item] = plan.add;
  assert.equal(item.id, 'SP-1005');
  assert.equal(item.labelFile, 'a.label.json', 'the stem of the study\'s file name, made into a label name');
  assert.equal(item.entry.dir, 'a');
  assert.equal(item.entry.filmPath, 'C:\\bundle\\a\\film\\a.png');
  assert.equal(item.entry.record, entry.record);
  assert.equal(item.entry.study.region, 'lumbar', 'the entry\'s study is the normalized one (S7): validate filled its defaults');
  assert.equal(item.entry.study.labelComment, null);
  assert.notEqual(item.entry.study, entry.study);
  assert.equal(entry.study.region, undefined, 'the entry in the bundle keeps its raw study');
  assert.equal(plan.actions.length, 1);
});

test('planImport: an added entry with no record has no label file and no label action', () => {
  const plan = planOf([entryFor('bare', { hash: HASH_A, study: { labelFile: 'was-there.label.json' } })]);
  assert.equal(plan.add[0].labelFile, null);
  assert.equal(plan.actions[0].label, null);
});

test('a malformed study.json is skipped and the others import (Review Focus 2)', () => {
  const entries = [
    entryFor('a', { hash: HASH_A }),
    entryFor('gone', { fileName: 'gone.png', rawStudy: null, problems: ['study.json unreadable'] }),
    entryFor('b', { hash: HASH_B }),
    entryFor('demo', { rawStudy: bundledStudy({ fileName: 'demo.png', source: 'demo' }) }),
    entryFor('noid', { rawStudy: bundledStudy({ fileName: 'noid.png', id: undefined }) }),
    entryFor('noname', { fileName: 'row-name.png', rawStudy: bundledStudy({ fileName: undefined }) }),
    entryFor('text', { fileName: 'text.png', rawStudy: 'not an object' }),
    entryFor('flagged', { fileName: 'flagged.png', problems: ['label record unreadable'] }),
    { ...entryFor('rowdir', { rawStudy: null, problems: ['unsafe path'] }), manifest: { dir: 'rowdir' } },
    { ...entryFor('nothing', { rawStudy: null, problems: ['unsafe path'] }), manifest: null, dir: null },
  ];
  const plan = planOf(entries);

  assert.deepEqual(plan.add.map(item => [item.id, item.entry.dir]), [['SP-1000', 'a'], ['SP-1001', 'b']]);
  assert.deepEqual(plan.merge, []);
  assert.deepEqual(plan.skip, [
    { fileName: 'gone.png', reason: 'malformed' },
    { fileName: 'demo.png', reason: 'malformed' },
    { fileName: 'noid.png', reason: 'malformed' },
    { fileName: 'row-name.png', reason: 'malformed' },
    { fileName: 'text.png', reason: 'malformed' },
    { fileName: 'flagged.png', reason: 'malformed' },
    { fileName: 'rowdir', reason: 'malformed' },
    { fileName: '9', reason: 'malformed' },
  ], 'named by the study, else the row\'s file name, else its folder, else its place in the manifest');
  assert.equal(plan.actions.length, 2);
});

test('an entry with problems is never trusted, even when its study.json would validate', () => {
  const trusted = entryFor('ok', { hash: HASH_A });
  const flagged = { ...entryFor('ok', { hash: HASH_A }), problems: ['label record unreadable'] };
  assert.equal(planOf([trusted]).add.length, 1);
  const plan = planOf([flagged]);
  assert.equal(plan.add.length, 0);
  assert.deepEqual(plan.skip, [{ fileName: 'ok.png', reason: 'malformed' }]);
});

test('an entry whose sidecar or calibration did not parse is malformed, named, and never stops the others (S38)', () => {
  const entries = [
    entryFor('side', { hash: HASH_A, problems: ['sidecar unreadable'] }),
    entryFor('cal', { hash: HASH_B, problems: ['calibration unreadable'] }),
    entryFor('good', { hash: HASH_C }),
  ];
  // Matched or not, the entry is malformed: a damaged file is never placed over a local study either.
  const plan = planOf(entries, withLocal('SP-1000', HASH_A, null));
  assert.deepEqual(plan.skip, [{ fileName: 'side.png', reason: 'malformed' }, { fileName: 'cal.png', reason: 'malformed' }]);
  assert.deepEqual(plan.add.map(item => item.entry.dir), ['good']);
  assert.deepEqual(plan.merge, []);
  assert.deepEqual(plan.actions.map(item => item.dir), ['good']);
});

test('matching is by film hash, never by file name alone', () => {
  const entry = entryFor('film', { fileName: 'film.png', hash: HASH_A });
  const library = [local('SP-1000', { fileName: 'film.png' })];
  const added = over => planOf([entry], { studies: library, ...over });

  assert.equal(added({ localHashes: { 'SP-1000': HASH_B } }).add.length, 1, 'same name, different hash');
  assert.equal(added({ localHashes: { 'SP-1000': null } }).add.length, 1, 'same name, no local hash: null never equals the bundle\'s');
  assert.equal(added({ localHashes: {} }).add.length, 1, 'same name, hash not read');
  assert.equal(added({ localHashes: { 'SP-1000': HASH_A.toUpperCase() } }).add.length, 1, 'only lower-case hex is a digest');

  const renamed = planOf([entry], { studies: [local('SP-1000', { fileName: 'other.png' })], localHashes: { 'SP-1000': HASH_A } });
  assert.equal(renamed.add.length, 0, 'a different name with the same hash is the same film');
  assert.deepEqual(renamed.skip, [{ fileName: 'film.png', reason: ALREADY }]);

  const second = planOf([entry], {
    studies: [local('SP-1000'), local('SP-1001')], localHashes: { 'SP-1000': HASH_B, 'SP-1001': HASH_A },
    localRecords: { 'SP-1001': localRecord(day(10)) },
  });
  assert.equal(second.add.length, 0);
  assert.deepEqual(second.skip.map(skip => skip.reason), [ALREADY], 'the library is searched, not only its first study');
});

test('a hash that is not 64 lower-case hex matches nothing, on either side', () => {
  const library = [local('SP-1000')];
  assert.equal(planOf([entryFor('x', { hash: 'abc' })], { studies: library, localHashes: { 'SP-1000': 'abc' } }).add.length, 1);
  assert.equal(planOf([entryFor('x', { hash: undefined })], { studies: library, localHashes: { 'SP-1000': undefined } }).add.length, 1);
  assert.equal(planOf([entryFor('x', { hash: 12 })], { studies: library, localHashes: { 'SP-1000': 12 } }).add.length, 1);
});

test('a demo study is never matched, and junk in the local list is ignored', () => {
  const demo = { id: 'SP-0030', source: 'demo', fileName: 'film.png' };
  const entry = entryFor('film', { hash: HASH_A });
  const plan = planOf([entry], { studies: [demo], localHashes: { 'SP-0030': HASH_A } });
  assert.equal(plan.add.length, 1);
  assert.equal(plan.add[0].id, 'SP-1000', 'a demo id does not move nextId');
  assert.equal(planOf([entry], { studies: [null, undefined], localHashes: {} }).add.length, 1);
});

test('the no-film fallback matches by the records\' image.sha256 among same-named local studies', () => {
  const entry = entryFor('film', { fileName: 'film.png', film: false, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const studies = [
    local('SP-1000', { fileName: 'film.png' }),
    local('SP-1001', { fileName: 'film.png' }),
    local('SP-1002', { fileName: 'other.png' }),
  ];
  const localRecords = {
    'SP-1000': localRecord(day(10), IMAGE_2), 'SP-1001': localRecord(day(10), IMAGE_1), 'SP-1002': localRecord(day(10), IMAGE_1),
  };
  const plan = planOf([entry], { studies, localRecords });
  assert.deepEqual(plan.merge.map(item => item.id), ['SP-1001'], 'same name AND same image hash; the others are not it');
  assert.equal(plan.add.length, 0);

  const noName = planOf([entry], { studies: [studies[2]], localRecords });
  assert.equal(noName.add.length, 1, 'the same image hash under another file name is not enough');
  const noHash = planOf([entry], { studies: [studies[0]], localRecords });
  assert.equal(noHash.add.length, 1, 'the same name with another image hash is not enough');
  const noRead = planOf([entry], { studies: [studies[1]], localRecords: {} });
  assert.equal(noRead.add.length, 1, 'a local study whose record was not read matches nothing');
  const noRecord = planOf([{ ...entry, record: null }], { studies: [studies[1]], localRecords });
  assert.equal(noRecord.add.length, 1, 'an entry with no film, no result, no calibration and no record has nothing to match on (file name alone never does)');
  const noImage = planOf([{ ...entry, record: { saved_at: day(12) } }], { studies: [studies[1]], localRecords });
  assert.equal(noImage.add.length, 1, 'a record without an image hash matches nothing');
  const badImage = planOf([{ ...entry, record: labelRecord(day(12), 'abc') }], {
    studies: [studies[1]], localRecords: { 'SP-1001': localRecord(day(10), 'abc') },
  });
  assert.equal(badImage.add.length, 1, 'neither side\'s image hash counts unless it is 64 hex');
});

test('the record fallback is only for an entry with no film hash', () => {
  const entry = entryFor('film', { fileName: 'film.png', hash: HASH_A, record: labelRecord(day(12), IMAGE_1) });
  const plan = planOf([entry], {
    studies: [local('SP-1000', { fileName: 'film.png' })], localHashes: { 'SP-1000': HASH_B },
    localRecords: { 'SP-1000': localRecord(day(10), IMAGE_1) },
  });
  assert.equal(plan.add.length, 1, 'a bundle film that hashes differently is a different film, whatever its record says');
});

test('an entry with no film hash matches by the digest its result or calibration was made on (S20)', () => {
  const library = (fileName, hash) => ({ studies: [local('SP-1000', { fileName })], localHashes: { 'SP-1000': hash } });
  const calibrated = entryFor('film', { fileName: 'film.png', film: false, study: { calibration: calibrationOf(HASH_D) } });

  const found = planOf([calibrated], library('renamed.png', HASH_D));
  assert.equal(found.add.length, 0, 'matched with no film hash and a different file name: the study\'s own digest is the film\'s');
  assert.deepEqual(found.skip, [{ fileName: 'film.png', reason: ALREADY }]);

  const commented = planOf([{ ...calibrated, record: labelRecord(day(12), IMAGE_1, 'theirs') }], library('film.png', HASH_D));
  assert.deepEqual(commented.merge.map(item => item.id), ['SP-1000'], 'and then the merge rules apply as for any match');

  // The geometry's digest stands in the same way (a result with its measurements; the smallest valid one).
  const placed = entryFor('film', {
    fileName: 'film.png', film: false,
    study: {
      measurements: { PI: null, PT: null, SS: null, LL: { 'L1-S1': null } },
      geometry: {
        vertebrae: {}, s1_superior: null, l1_center: null, hip_midpoint: null, femoral_circles: [],
        manually_cleared: true, source_sha256: HASH_E,
      },
    },
  });
  assert.equal(planOf([placed], library('film.png', HASH_E)).add.length, 0, 'a geometry digest matches too');

  assert.equal(planOf([calibrated], library('film.png', HASH_E)).add.length, 1, 'another film\'s digest is not it');
  assert.equal(planOf([calibrated], library('film.png', null)).add.length, 1, 'a local study with no digest is not it');
  assert.equal(planOf([calibrated], { studies: [local('SP-1000')], localHashes: {} }).add.length, 1, 'nor one whose film was not hashed');

  const withFilm = entryFor('film', { fileName: 'film.png', hash: HASH_B, study: { calibration: calibrationOf(HASH_D) } });
  assert.equal(planOf([withFilm], library('film.png', HASH_D)).add.length, 1, 'with a film hash in the manifest, only that hash counts');

  const viaRecord = entryFor('film', {
    fileName: 'film.png', film: false, record: labelRecord(day(12), IMAGE_1, 'theirs'), study: { calibration: calibrationOf(HASH_D) },
  });
  const fallback = planOf([viaRecord], {
    studies: [local('SP-1000', { fileName: 'film.png' })], localHashes: { 'SP-1000': null },
    localRecords: { 'SP-1000': localRecord(day(10), IMAGE_1) },
  });
  assert.deepEqual(fallback.merge.map(item => item.id), ['SP-1000'], 'the record\'s image hash is still tried when the result\'s digest finds nothing');
});

test('a match with bundle hand levels and no local record merges, expecting no file', () => {
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(10)), { L4: handBody(930, 1200) }) });
  for (const none of [MISSING, null, undefined]) {
    const plan = planOf([entry], withLocal('SP-1000', HASH_A, none));
    assert.deepEqual(plan.merge.map(item => [item.id, item.expect, item.expectedSavedAt, item.writeRecord]), [['SP-1000', 'missing', null, true]]);
    assert.deepEqual(plan.add, []);
    assert.deepEqual(plan.skip, []);
  }
  const unparseable = planOf([entryFor('film', { hash: HASH_A, record: withHand(labelRecord('garbage'), { L4: handBody(930, 1200) }) })],
    withLocal('SP-1000', HASH_A, MISSING));
  assert.equal(unparseable.merge.length, 1, 'with no local record the bundle\'s time is not compared (PB8)');
  assert.equal(unparseable.merge[0].recordSavedAt, 'garbage', 'and the new file takes the bundle record\'s time as it is (P17)');
});

test('the newer comment wins; an equal, older or unparseable time keeps this library\'s; no record on either side is already in the library (P15)', () => {
  const cases = [
    ['newer', day(12), day(10), true],
    ['one second newer', '2026-10-10T10:00:01Z', '2026-10-10T10:00:00Z', true],
    ['equal', day(10), day(10), false],
    ['equal in another notation', '2026-10-10T10:00:00Z', '2026-10-10T10:00:00.000Z', false],
    ['older', day(9), day(10), false],
    ['bundle unparseable', 'garbage', day(10), false],
    ['local unparseable', day(12), 'garbage', false],
    ['both unparseable', 'x', 'y', false],
    ['bundle time missing', undefined, day(10), false],
    ['bundle time not a string', 12, day(10), false],
    ['local time missing', day(12), undefined, false],
  ];
  for (const [label, bundleAt, localAt, merges] of cases) {
    const plan = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(bundleAt, IMAGE_1, 'theirs') })],
      withLocal('SP-1000', HASH_A, localRecord(localAt, IMAGE_1, 'mine'), { labelComment: 'mine' }));
    assert.equal(plan.merge.length, merges ? 1 : 0, label);
    if (merges) assert.equal(plan.merge[0].comment, 'theirs', label);
    assert.deepEqual(plan.skip.map(skip => skip.reason), merges ? [] : [ALREADY], label);
    assert.equal(plan.add.length, 0, label);
  }

  const neither = planOf([entryFor('film', { hash: HASH_A })], withLocal('SP-1000', HASH_A, MISSING));
  assert.deepEqual(neither.skip, [{ fileName: 'film.png', reason: ALREADY }], 'neither side has a record');
  assert.deepEqual(neither.merge, []);
  const localOnly = planOf([entryFor('film', { hash: HASH_A })], withLocal('SP-1000', HASH_A, localRecord(day(10), IMAGE_1, 'mine'), { labelComment: 'mine' }));
  assert.deepEqual(localOnly.skip, [{ fileName: 'film.png', reason: ALREADY }], 'only the local study has a record: the bundle cannot improve it');
  assert.deepEqual(localOnly.merge, []);
});

test('a local annotation file that could not be read is damaged and skipped, while a missing one is written (S42, P14)', () => {
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  // The screen hands this for a record whose read was refused (locked, not permitted) or that does not parse.
  const unread = planOf([entry], withLocal('SP-1000', HASH_A, DAMAGED, { labelFile: 'film.label.json' }));
  assert.deepEqual(unread.skip, [{ fileName: 'film.png', reason: 'annotation file damaged' }]);
  assert.deepEqual(unread.merge, []);
  assert.deepEqual(unread.actions, [], 'nothing is placed over a record that could not be read');
  // A file that parses but holds a hand level with no geometry is damaged too (HW19, P4): hand work is never dropped.
  const broken = labelRecord(day(10));
  broken.levels.L2 = { ...broken.levels.L2, state: 'edited', source: 'annotator', corners: { sa: [1, 1] } };
  const holed = planOf([entry], withLocal('SP-1000', HASH_A, okRecord(broken), { labelFile: 'film.label.json' }));
  assert.deepEqual(holed.skip, [{ fileName: 'film.png', reason: 'annotation file damaged' }]);
  // A missing record: the merged one is written under the study's own name.
  const missing = planOf([entry], withLocal('SP-1000', HASH_A, MISSING, { labelFile: 'film.label.json' }));
  assert.deepEqual(missing.merge.map(item => [item.id, item.labelFile, item.studyLabelFile, item.expect]),
    [['SP-1000', 'film.label.json', 'film.label.json', 'missing']]);
  assert.deepEqual(missing.skip, []);
});

test('a merge carries the local id, the local label name, the planned study and the entry', () => {
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const facts = withLocal('SP-1000', HASH_A, localRecord(day(10)), { labelFile: 'mine.label.json' });
  const [item] = planOf([entry], facts).merge;
  assert.equal(item.id, 'SP-1000');
  assert.equal(item.addedAt, facts.studies[0].addedAt);
  assert.equal(item.fileName, 'SP-1000.png', 'the local study\'s file name');
  assert.equal(item.planned, facts.studies[0], 'the local study object the plan read');
  assert.equal(item.labelFile, 'mine.label.json', 'the merged record is written over the local one');
  assert.equal(item.studyLabelFile, 'mine.label.json', 'what the write expects the study to name');
  assert.equal(item.writeRecord, true);
  assert.equal(item.expect, 'present');
  assert.equal(item.expectedSavedAt, day(10));
  assert.equal(item.entry.dir, 'film');
  assert.equal(item.entry.record, entry.record);
  assert.equal(item.entry.study.region, 'lumbar', 'the normalized study (S7)');

  const fresh = planOf([entry], withLocal('SP-1000', HASH_A, MISSING, { fileName: 'scan.v2.png' })).merge[0];
  assert.equal(fresh.labelFile, 'scan.v2.label.json', 'a local study with no label file takes a fresh name from its own film');
  assert.equal(fresh.studyLabelFile, null);
  assert.equal(fresh.expectedSavedAt, null);
});

test('a matched study with unsaved edits is skipped as being edited (Review Focus 5)', () => {
  const newer = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const inEdit = planOf([newer], { ...withLocal('SP-1000', HASH_A, localRecord(day(10))), unsaved: new Set(['SP-1000']) });
  assert.deepEqual(inEdit.skip, [{ fileName: 'film.png', reason: 'being edited' }]);
  assert.deepEqual(inEdit.merge, []);
  assert.deepEqual(inEdit.actions, []);

  const noRecord = planOf([newer], { ...withLocal('SP-1000', HASH_A, MISSING), unsaved: new Set(['SP-1000']) });
  assert.deepEqual(noRecord.skip.map(skip => skip.reason), ['being edited'], 'the merge the rules would otherwise give');
  const older = planOf([entryFor('film', { hash: HASH_A })], { ...withLocal('SP-1000', HASH_A, MISSING), unsaved: new Set(['SP-1000']) });
  assert.deepEqual(older.skip.map(skip => skip.reason), ['being edited'], 'unsaved edits outrank already in the library');

  const other = planOf([newer], { ...withLocal('SP-1000', HASH_A, localRecord(day(10))), unsaved: new Set(['SP-1001']) });
  assert.equal(other.merge.length, 1, 'another study with unsaved edits changes nothing');
  const unset = planOf([newer], { ...withLocal('SP-1000', HASH_A, localRecord(day(10))), unsaved: undefined });
  assert.equal(unset.merge.length, 1, 'no unsaved set is no study with unsaved edits');

  const adds = planOf([entryFor('fresh', { hash: HASH_B })], { unsaved: new Set(['SP-1000']) });
  assert.equal(adds.add.length, 1, 'an add has no local study to be editing');
});

test('two entries matching one local study: the later-saved wins, the other is skipped as already in the library (S18)', () => {
  const facts = (record, over) => withLocal('SP-1000', HASH_A, record, over);
  // Each entry's record carries its folder name as its comment, so the winner brings a change.
  const entry = (dir, saved) => entryFor(dir, { hash: HASH_A, record: saved === null ? null : labelRecord(saved, IMAGE_1, dir) });

  let plan = planOf([entry('first', day(11)), entry('second', day(13))], facts(MISSING));
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['second']);
  assert.deepEqual(plan.skip, [{ fileName: 'first.png', reason: ALREADY }]);

  plan = planOf([entry('first', day(13)), entry('second', day(11))], facts(MISSING));
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['first']);
  assert.deepEqual(plan.skip, [{ fileName: 'second.png', reason: ALREADY }]);

  plan = planOf([entry('first', 'x'), entry('second', 'y')], facts(MISSING));
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['first'], 'neither parseable: the first in manifest order');
  assert.deepEqual(plan.skip, [{ fileName: 'second.png', reason: ALREADY }]);

  plan = planOf([entry('first', 'x'), entry('second', day(11))], facts(MISSING));
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['second'], 'a parseable time outranks one that is not');

  plan = planOf([entry('first', null), entry('second', 'x')], facts(MISSING));
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['second'], 'an entry with a record outranks one without');

  const mine = facts(localRecord(day(12), IMAGE_1, 'mine'), { labelComment: 'mine' });
  plan = planOf([entry('first', day(11)), entry('second', day(9))], mine);
  assert.deepEqual(plan.merge, [], 'both older than the local record: its comment stays');
  assert.deepEqual(plan.skip.map(skip => skip.reason), [ALREADY, ALREADY]);

  plan = planOf([entry('first', day(9)), entry('second', day(13)), entry('third', day(13))], mine);
  assert.deepEqual(plan.merge.map(item => item.entry.dir), ['second'], 'equal times: the first of them');
  assert.deepEqual(plan.skip.map(skip => skip.fileName), ['first.png', 'third.png'], 'skips stay in manifest order');
});

test('two entries matching a study with unsaved edits are both skipped as being edited', () => {
  const entries = [
    entryFor('first', { hash: HASH_A, record: labelRecord(day(12)) }),
    entryFor('second', { hash: HASH_A, record: labelRecord(day(13)) }),
  ];
  const plan = planOf(entries, { ...withLocal('SP-1000', HASH_A, MISSING), unsaved: new Set(['SP-1000']) });
  assert.deepEqual(plan.skip.map(skip => skip.reason), ['being edited', 'being edited']);
  assert.deepEqual(plan.merge, []);
});

test('ids and label names are assigned in manifest order without clashing with the library or each other', () => {
  const studies = [
    local('SP-1000', { fileName: 'film.png' }),
    local('SP-1005', { labelFile: 'Film.label.json' }),
    { id: 'SP-0030', source: 'demo', fileName: 'demo.png' },
  ];
  const entries = [
    entryFor('a', { fileName: 'film.png', hash: HASH_B, record: labelRecord(day(10)) }),                  // add
    entryFor('bad', { rawStudy: bundledStudy({ fileName: 'bad.png', id: undefined }) }),                   // malformed
    entryFor('b', { fileName: 'film.png', hash: HASH_C, record: labelRecord(day(10)) }),                  // matches SP-1005, nothing new: skipped
    entryFor('c', { fileName: 'film.png', hash: HASH_D }),                                                 // add, no record
    entryFor('d', { fileName: 'FILM.png', hash: HASH_E, record: labelRecord(day(10)) }),                   // add
    entryFor('u1', { fileName: 'film.png', hash: HASH_A, record: labelRecord(day(12)), prediction: true }), // merge into SP-1000
    entryFor('same', { fileName: 'same.png', hash: HASH_B }),                                              // matches entry a's hash only
  ];
  const plan = planOf(entries, {
    studies, localHashes: { 'SP-1000': HASH_A, 'SP-1005': HASH_C },
    localRecords: { 'SP-1000': localRecord(day(10)), 'SP-1005': localRecord(day(10)) },
  });
  assert.deepEqual(plan.skip.map(skip => [skip.fileName, skip.reason]), [['bad.png', 'malformed'], ['film.png', ALREADY]]);

  assert.deepEqual(plan.add.map(item => [item.entry.dir, item.id, item.labelFile]), [
    ['a', 'SP-1006', 'film-2.label.json'],
    ['c', 'SP-1007', null],
    ['d', 'SP-1008', 'FILM-3.label.json'],
    ['same', 'SP-1009', null],
  ], 'ids follow the manifest; a clash is settled ignoring case against the library and the names given so far');
  assert.deepEqual(plan.merge.map(item => [item.id, item.labelFile]), [['SP-1000', 'film-4.label.json']],
    'a merge with no label file of its own takes the next free name too');
  assert.deepEqual(plan.actions.map(action => [action.kind, action.id]), [
    ['add', 'SP-1006'], ['add', 'SP-1007'], ['add', 'SP-1008'], ['update', 'SP-1000'], ['add', 'SP-1009'],
  ], 'the action list is the manifest order too');
});

test('a skipped or malformed entry takes no id and no label name', () => {
  const plan = planOf([
    entryFor('x', { rawStudy: null, problems: ['study.json unreadable'] }),
    entryFor('y', { hash: HASH_B, record: labelRecord(day(10)) }),
  ]);
  assert.deepEqual(plan.add.map(item => [item.id, item.labelFile]), [['SP-1000', 'y.label.json']]);
});

test('actions are the placement list: adds, and merges that place a stored result or a calibration, in manifest order', () => {
  const studies = [
    local('SP-1000', { predictionId: 'old-a', labelFile: 'mine.label.json' }),
    local('SP-1001', { predictionId: 'old-b' }),
    local('SP-1002'),
  ];
  const entries = [
    entryFor('full', { hash: HASH_A, record: labelRecord(day(12)), prediction: true, calibration: true }),
    entryFor('handplaced', { hash: HASH_B, record: labelRecord(day(12), IMAGE_1, 'handplaced') }),
    entryFor('bare', { hash: HASH_C }),
    entryFor('model', { hash: HASH_D, record: labelRecord(day(12)), prediction: true }),
    entryFor('nothingold', {
      hash: HASH_E, record: labelRecord(day(12), IMAGE_1, 'nothingold'), calibration: true, study: { calibration: calibrationOf(HASH_E) },
    }),
    entryFor('older', { hash: HASH_B, record: labelRecord(day(1)) }),
  ];
  const plan = planOf(entries, {
    studies,
    localHashes: { 'SP-1000': HASH_B, 'SP-1001': HASH_D, 'SP-1002': HASH_E },
    localRecords: { 'SP-1000': localRecord(day(10)) },
  });

  assert.deepEqual(plan.actions, [
    {
      kind: 'add', dir: 'full', id: 'SP-1003', prediction: 'prediction.json', deleteLocalPrediction: false,
      label: { from: 'full.label.json', to: 'full.label.json' }, calibration: 'calibration.json',
    },
    { kind: 'add', dir: 'bare', id: 'SP-1004', prediction: null, deleteLocalPrediction: false, label: null, calibration: null },
    { kind: 'update', dir: 'model', id: 'SP-1001', prediction: 'prediction.json', deleteLocalPrediction: false, label: null, calibration: null },
    { kind: 'update', dir: 'nothingold', id: 'SP-1002', prediction: null, deleteLocalPrediction: false, label: null, calibration: 'calibration.json' },
  ], 'a merge places the bundle\'s stored result only for a bundle base, never deletes one, and never places a record (Task 10 writes it)');
  assert.deepEqual(plan.merge.map(item => [item.id, item.base]), [['SP-1000', 'none'], ['SP-1001', 'bundle'], ['SP-1002', 'none']],
    'the hand-placed merge places nothing, so it has no action');
  assert.deepEqual(plan.skip, [{ fileName: 'older.png', reason: ALREADY }], 'the older entry matches the study the newer one merges into');
});

test('a merge never deletes the local stored result, and places the bundle\'s only for a bundle base (HW13)', () => {
  const run = ({ localResult, sidecar, models = false }) => {
    const study = localResult ? segmentedLocal('SP-1000') : local('SP-1000');
    const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), prediction: sidecar });
    const plan = planOf([entry], {
      studies: [study], localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10)) },
      localFacts: localResult ? { 'SP-1000': factsOf(study) } : {}, options: { models },
    });
    assert.equal(plan.merge.length, 1);
    assert.ok(plan.actions.every(action => action.deleteLocalPrediction === false));
    return [plan.merge[0].base, plan.actions.map(action => action.prediction)];
  };
  assert.deepEqual(run({ localResult: true, sidecar: true }), ['local', []], 'a result here and in the bundle: this library\'s stays, nothing placed');
  assert.deepEqual(run({ localResult: true, sidecar: true, models: true }), ['bundle', ['prediction.json']], 'Model results from the bundle ticked');
  assert.deepEqual(run({ localResult: false, sidecar: true }), ['bundle', ['prediction.json']], 'no result here: the bundle\'s');
  assert.deepEqual(run({ localResult: true, sidecar: false }), ['local', []], 'no sidecar in the bundle: this library\'s is never deleted');
  assert.deepEqual(run({ localResult: false, sidecar: false }), ['none', []]);
});

test('planImport does not mutate what it is given, and the same input gives the same plan', () => {
  const entries = [
    entryFor('a', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L4: handBody(960, 1200, 900), L2: handBody(940, 600, 900) }), prediction: true }),
    entryFor('b', { hash: HASH_B, record: labelRecord(day(12)) }),
    entryFor('bad', { rawStudy: { id: 1 } }),
  ];
  const study = segmentedLocal('SP-1000', { labelFile: 'x.label.json', shows: lumbarResult({ moved: { L4: 30 } }) });
  const input = deepFreeze({
    bundle: bundleOf(...entries), studies: [study], localHashes: { 'SP-1000': HASH_A },
    localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), { L4: handBody(930, 1200, 900) })) },
    localFacts: { 'SP-1000': factsOf(study) }, options: { ...DEFAULT_IMPORT_OPTIONS, conflict: 'bundle' },
  });
  const snapshot = structuredClone(input);
  const first = planImport({ ...input, unsaved: new Set() });
  const second = planImport({ ...input, unsaved: new Set() });
  assert.deepEqual(input, snapshot);
  assert.deepEqual(second, first, 'the plan is a function of its input');
  assert.equal(first.merge.length, 1);
  assert.equal(first.add.length, 1);
  assert.equal(first.conflicts, 1, 'L4 on both sides');
});

test('planImport reads an absent bundle, library or hash map as empty', () => {
  const empty = { add: [], merge: [], flag: [], skip: [], actions: [], conflicts: 0, bundleLevelsRefused: [] };
  assert.deepEqual(planImport({ bundle: { manifest: {}, entries: [] }, studies: [], localHashes: {}, localRecords: {}, localFacts: {}, unsaved: new Set() }), empty);
  assert.deepEqual(planImport({ bundle: undefined }), empty, 'an absent unsaved set reads as empty');
  const plan = planImport({ bundle: bundleOf(entryFor('a', { hash: HASH_A })) });
  assert.deepEqual(plan.add.map(item => item.id), ['SP-1000']);
});

test('the same bundle planned twice against the library it produced adds and merges nothing (Review Focus 4)', () => {
  const library = [local('SP-1000', { fileName: 'old.png' })];
  const entries = [
    entryFor('u', { fileName: 'old.png', hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'from the bundle') }),
    entryFor('n1', { hash: HASH_B, record: labelRecord(day(11), IMAGE_2), prediction: true }),
    entryFor('n2', { hash: HASH_C }),
    entryFor('n3', { fileName: 'nofilm.png', film: false, record: labelRecord(day(9), IMAGE_3) }),
    entryFor('n4', { fileName: 'segmented.png', film: false, study: { calibration: calibrationOf(HASH_E) } }),
  ];
  const bundle = bundleOf(...entries);
  const facts = { localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10), IMAGE_1) }, localFacts: {} };

  const first = planImport({ bundle, studies: library, ...facts });
  assert.equal(first.add.length, 4);
  assert.equal(first.merge.length, 1);
  const done = confirmedMerge(first.merge[0], library[0]);
  const imported = applyImport(library, first, null, new Map([['SP-1000', done.patch]]));
  assert.equal(imported.length, 5);
  assert.equal(imported[0].labelComment, 'from the bundle');

  // What the screen reads back for the library the import produced: each study's film digest (its result's, else the
  // hash of the film it hashed), each label record and each stored result's facts.
  const byId = new Map(imported.map(study => [study.id, study]));
  const after = {
    localHashes: { ...facts.localHashes }, localRecords: { ...facts.localRecords, 'SP-1000': okRecord(done.record) }, localFacts: {},
  };
  for (const item of first.add) {
    after.localHashes[item.id] = localFilmHash(byId.get(item.id)) ?? item.entry.manifest.film_sha256;
    after.localRecords[item.id] = item.entry.record === null ? MISSING : okRecord(item.entry.record);
    if (item.entry.model) after.localFacts[item.id] = item.entry.model;
  }
  assert.equal(after.localHashes[first.add[3].id], HASH_E, 'the film-less segmented study is known by its calibration\'s digest (S20)');
  const second = planImport({ bundle, studies: imported, ...after });
  assert.deepEqual(second.add, []);
  assert.deepEqual(second.merge, []);
  assert.deepEqual(second.actions, []);
  assert.deepEqual(second.skip.map(skip => skip.reason), [ALREADY, ALREADY, ALREADY, ALREADY, ALREADY]);
  assert.deepEqual(applyImport(imported, second, null, new Map()), imported);
});

// ---------- the merge (plan 2026-12-12 Task 9; design §4.8, HW10, HW13-HW15, HW23, HW25; P13-P18, P22) ----------

const ONE = { 'SP-1000': HASH_A };
// The plan for one local film SP-1000 (hash A) and one bundle entry 'film' on it.
const mergeOf = (study, entry, over = {}) => planOf([entry], { studies: [study], localHashes: ONE, ...over });

test('the base is the bundle\'s only when asked, else this library\'s, else the bundle\'s, else none', () => {
  const states = {
    result: () => segmentedLocal('SP-1000'),
    failed: () => segmentedLocal('SP-1000', { processingError: 'boom', processingErrorAt: day(3) }),
    unsegmented: () => local('SP-1000'),
    handPlaced: () => local('SP-1000', { geometry: lumbarResult(), measurements: MEASURED }),
  };
  const planFor = (state, { models = false, sidecar = true } = {}) => {
    const study = states[state]();
    const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }), prediction: sidecar });
    const plan = mergeOf(study, entry, { localFacts: { 'SP-1000': factsOf(study) }, options: { models } });
    assert.equal(plan.merge.length, 1, state);
    return plan;
  };
  for (const [state, unticked, ticked, noSidecar] of [
    ['result', 'local', 'bundle', 'local'],
    // (Final review FW-7) A failed film keeps the earlier result it still holds, its own, when the bundle has none.
    ['failed', 'bundle', 'bundle', 'local'],
    ['unsegmented', 'bundle', 'bundle', 'none'],
    ['handPlaced', 'bundle', 'bundle', 'none'],
  ]) {
    assert.equal(planFor(state).merge[0].base, unticked, `${state}, Model results unticked`);
    assert.equal(planFor(state, { models: true }).merge[0].base, ticked, `${state}, Model results ticked`);
    assert.equal(planFor(state, { sidecar: false }).merge[0].base, noSidecar, `${state}, no stored result in the bundle`);
  }
  assert.deepEqual(planFor('unsegmented').actions, [
    { kind: 'update', dir: 'film', id: 'SP-1000', prediction: 'prediction.json', deleteLocalPrediction: false, label: null, calibration: null },
  ], 'a bundle base places the bundle\'s stored result, and nothing else');
  assert.deepEqual(planFor('result').actions, [], 'a local base places nothing');
});

// (2026-12-14, the owner's gate) The bundle's model result is the one its film shows (HW13: "the bundle film has one"):
// its study names that result. A bundle film placed by hand shows none, even when its folder still carries the
// prediction.json of an old run it never used (on the owner's bundle: an empty run, and cervical runs on lumbar films).
// The old run here has L1, L3 and L5 60 px off this library's result, so a level taken from it shows.
const OLD_RUN = () => bundleModel('old-run', { geometry: lumbarResult({ moved: { L1: 60, L3: 60, L5: 60 } }) });
// The same old run written before v1.0.10, with no prediction id: only the film being placed by hand (isHandPlaced)
// tells it apart from the film's own result (code review of the fix, 2026-12-14).
const OLD_RUN_NO_ID = () => bundleModel(null, { geometry: lumbarResult({ moved: { L1: 60, L3: 60, L5: 60 } }) });
// A bundle film placed by hand (isHandPlaced: no prediction id, no model record) with manual L2 and L4, carrying the
// old run's sidecar. `study` goes over the bundle's study.json.
const handPlacedWithOldRun = (study = {}, model = OLD_RUN()) => entryFor('film', {
  hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600), L4: handBody(950, 1200) }),
  prediction: true, model,
  study: {
    predictionId: null, qc: { manual_edits: { landmarks: true, femoral: false } },
    geometry: lumbarResult({ moved: { L2: 40, L4: 50 } }), measurements: MEASURED, ...study,
  },
});
// The bundle's hand levels came in over the base, and every other level is the base's (`baseResult`), not the old run's.
function assertHandOverBase(item, baseResult, label) {
  assert.equal(item.levels.L2.source, 'annotator', label);
  assert.deepEqual(item.levels.L2.geometry.superior, [[940, 600], [1140, 600]], `${label}: the bundle's L2`);
  assert.equal(item.levels.L4.source, 'annotator', label);
  assert.deepEqual(item.levels.L4.geometry.superior, [[950, 1200], [1150, 1200]], `${label}: the bundle's L4`);
  if (baseResult) {
    assert.deepEqual(item.levels.L3, { visible: true, source: 'model', geometry: levelsFromGeometry(baseResult).L3 }, `${label}: the base's L3`);
  }
}

test('Model results ticked: a bundle film placed by hand keeps this library\'s result as the base, never its file\'s old run', () => {
  const study = segmentedLocal('SP-1000');
  const entry = handPlacedWithOldRun();
  const options = { models: true };
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options });
  assert.equal(plan.merge.length, 1);
  const [item] = plan.merge;
  assert.equal(item.base, 'local', 'this library\'s own result stays');
  assert.deepEqual(plan.actions, [], 'the old run\'s prediction.json is not placed');
  assert.equal(Object.hasOwn(item.studyPatch, 'predictionId'), false, 'the study keeps its own prediction id');
  assert.equal(item.carrier.predictionId, study.predictionId);
  assert.deepEqual(item.qcBase, MODEL_QC, 'this library\'s qc, not the old run\'s');
  assert.ok(item.projected, 'the hand levels are measured over the base');
  assertHandOverBase(item, lumbarResult(), 'models ticked');

  // The same bundle again, over the library this import produced, changes nothing (HW15).
  const done = confirmedMerge(item, study);
  const again = mergeOf(done.study, entry, {
    localRecords: { 'SP-1000': okRecord(done.record) }, localFacts: { 'SP-1000': factsOf(study) }, options,
  });
  assert.deepEqual(again.skip, [{ fileName: 'film.png', reason: ALREADY }]);
  assert.deepEqual([again.merge, again.flag, again.actions], [[], [], []]);

  // An old run with no prediction id is not the film's either: the film was placed by hand.
  const noId = mergeOf(study, handPlacedWithOldRun({}, OLD_RUN_NO_ID()), {
    localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options,
  });
  assert.equal(noId.merge[0].base, 'local', 'an id-less old run');
  assert.deepEqual(noId.actions, [], 'an id-less old run: nothing placed');
  assertHandOverBase(noId.merge[0], lumbarResult(), 'an id-less old run');
});

test('Model results ticked: a bundle sidecar whose prediction id is not the one its study names is never the base', () => {
  // A model result in the bundle whose sidecar is another run's (a re-run's sidecar write that failed).
  const entry = handPlacedWithOldRun({ predictionId: 'p-newer', qc: MODEL_QC });
  const study = segmentedLocal('SP-1000');
  for (const models of [true, false]) {
    const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options: { models } });
    const [item] = plan.merge;
    assert.equal(item.base, 'local', `models ${models}`);
    assert.deepEqual(plan.actions, [], `models ${models}: nothing placed`);
    assert.equal(Object.hasOwn(item.studyPatch, 'predictionId'), false, `models ${models}`);
    assertHandOverBase(item, lumbarResult(), `models ${models}`);
  }
  // A film with no result here has no base either: hand levels only.
  const [none] = mergeOf(local('SP-1000'), entry, { localRecords: { 'SP-1000': MISSING }, options: { models: true } }).merge;
  assert.equal(none.base, 'none');
});

test('a bundle film placed by hand gives a film with no result here no base, never its file\'s old run', () => {
  const films = {
    unsegmented: () => local('SP-1000'),
    'failed, no stored result': () => local('SP-1000', { processingError: 'boom', processingErrorAt: day(3) }),
  };
  for (const [state, film] of Object.entries(films)) {
    for (const [options, oldRun, run] of [
      [DEFAULT_IMPORT_OPTIONS, OLD_RUN, 'old run'], [{ models: true }, OLD_RUN, 'old run'], [{ models: true }, OLD_RUN_NO_ID, 'id-less old run'],
    ]) {
      const label = `${state}, models ${options.models}, ${run}`;
      const plan = mergeOf(film(), handPlacedWithOldRun({}, oldRun()), { localRecords: { 'SP-1000': MISSING }, options });
      assert.equal(plan.merge.length, 1, label);
      const [item] = plan.merge;
      assert.equal(item.base, 'none', label);
      assert.deepEqual(plan.actions, [], `${label}: the old run's prediction.json is not placed`);
      assert.equal(item.carrier.predictionId, null, label);
      assert.deepEqual(item.studyPatch, { processingError: null, processingErrorAt: null, predictionId: null },
        `${label}: the film reads placed by hand, as it did in the bundle`);
      assert.equal(item.modelInfo.name, 'none', `${label}: no model record`);
      assertHandOverBase(item, null, label);
    }
  }
});

test('a bundle sidecar the study names is the base when Model results is ticked, a result from before v1.0.10 included', () => {
  // (The control for the three tests above; 'the base is the bundle\'s only when asked...' pins the same for p-film.)
  const study = segmentedLocal('SP-1000');
  const handRecord = withHand(labelRecord(day(12)), { L2: handBody(940, 600) });
  for (const [label, predictionId] of [['the same prediction id', 'old-run'], ['before v1.0.10: no id on either side, a model record', null]]) {
    const entry = entryFor('film', { hash: HASH_A, record: handRecord, prediction: true, model: bundleModel(predictionId) });
    assert.equal(entry.study.predictionId, predictionId, label);
    assert.deepEqual(entry.study.qc, MODEL_QC, label);
    const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options: { models: true } });
    const [item] = plan.merge;
    assert.equal(item.base, 'bundle', label);
    assert.deepEqual(plan.actions.map(action => action.prediction), ['prediction.json'], label);
    assert.equal(item.studyPatch.predictionId, predictionId, label);
    // With Model results unticked, a film with no result here still takes it.
    const fresh = mergeOf(local('SP-1000'), entry, { localRecords: { 'SP-1000': MISSING } });
    assert.equal(fresh.merge[0].base, 'bundle', `${label}, unticked, no result here`);
  }
});

test('a hand level on one side only is taken from that side', () => {
  const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }) });
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }) });
  const plan = mergeOf(study, entry, {
    localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), { L4: handBody(930, 1200, 900) })) },
    localFacts: { 'SP-1000': factsOf(study) },
  });
  const [item] = plan.merge;
  assert.equal(item.base, 'local');
  assert.equal(item.levels.L4.source, 'annotator');
  assert.deepEqual(item.levels.L4.geometry.superior, [[930, 1200], [1130, 1200]], 'this library\'s L4');
  assert.equal(item.levels.L2.source, 'annotator');
  assert.deepEqual(item.levels.L2.geometry.superior, [[940, 600], [1140, 600]], 'the bundle\'s L2');
  assert.equal(item.levels.L3.source, 'model', 'every other level from the base');
  assert.deepEqual(item.projected.vertebrae.L2.superior, [[940, 600], [1140, 600]], 'and the projection measured shows both');
  assert.deepEqual(item.projected.vertebrae.L4.superior, [[930, 1200], [1130, 1200]]);
  assert.deepEqual(item.conflicts, []);
  assert.equal(plan.conflicts, 0);
});

test('a bundle hide written through Mark reviewed is kept, and so is the bundle\'s mark (final review FW-2)', () => {
  // The bundle film shows L2 moved and no L5; its file, written by Mark reviewed with no record before, says L2 edited
  // and L5 not_placed, both with source model.
  const study = segmentedLocal('SP-1000');
  const shows = lumbarResult({ moved: { L2: 40 } });
  delete shows.vertebrae.L5;
  const record = withHand(labelRecord(day(12)), {
    L2: { ...handBody(940, 600, 900), source: 'model' }, L5: { state: 'not_placed', source: 'model', edited_points: [] },
  });
  const entry = entryFor('film', { hash: HASH_A, record, study: { reviewedAt: day(4), geometry: shows, measurements: MEASURED } });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) } });
  const [item] = plan.merge;
  assert.equal(item.base, 'local');
  assert.deepEqual(item.levels.L5, { visible: false, source: 'annotator', geometry: null }, 'the bundle\'s hide is kept');
  assert.equal(item.projected.vertebrae.L5, undefined);
  assert.deepEqual(item.projected.vertebrae.L2.superior, [[940, 600], [1140, 600]]);
  assert.deepEqual([item.reviewedAt, item.markLost, item.reviewMoved], [day(4), false, null], 'the bundle\'s mark survives');
  const done = confirmedMerge(item, study);
  assert.deepEqual([done.record.levels.L5.state, done.record.levels.L5.source], ['not_visible', 'annotator']);
});

test('a level edited on both sides is settled by the choice', () => {
  const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }) });
  const run = (conflict, bundleAt = day(12)) => {
    // The bundle also moved L2, so the film merges whichever L4 is kept.
    const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(bundleAt), { L4: handBody(960, 1200, 900), L2: handBody(940, 600, 900) }) });
    return mergeOf(study, entry, {
      localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), { L4: handBody(930, 1200, 900) })) },
      localFacts: { 'SP-1000': factsOf(study) }, options: { conflict },
    });
  };
  for (const [conflict, bundleAt, want] of [
    ['newer', day(12), 960], ['library', day(12), 930], ['bundle', day(12), 960], ['newer', day(9), 930], ['newer', day(10), 930],
  ]) {
    const plan = run(conflict, bundleAt);
    const [item] = plan.merge;
    assert.equal(item.levels.L4.geometry.superior[0][0], want, `${conflict}, the bundle saved ${bundleAt}`);
    assert.deepEqual(item.conflicts, ['L4'], conflict);
    assert.equal(plan.conflicts, 1, conflict);
    assert.equal(importPromptText(plan, 'b'), 'Import from b: 1 to merge (1 conflict).', conflict);
  }
});

test('the bundle comment comes in when the local film has none, else the newer wins', () => {
  const run = ({ studyComment = null, recordComment = null, localComment = null, bundleAt = day(12), comments = true }) => {
    const entry = entryFor('film', { hash: HASH_A, record: labelRecord(bundleAt, IMAGE_1, recordComment), study: { labelComment: studyComment } });
    const plan = planOf([entry], {
      ...withLocal('SP-1000', HASH_A, localRecord(day(10), IMAGE_1, localComment), { labelComment: localComment }), options: { comments },
    });
    if (plan.merge.length === 1) return plan.merge[0].comment;
    assert.deepEqual(plan.skip.map(skip => skip.reason), [ALREADY]);
    return 'unchanged';
  };
  assert.equal(run({ recordComment: 'theirs' }), 'theirs', 'none here: the bundle\'s');
  assert.equal(run({ recordComment: '  theirs  ' }), 'theirs', 'trimmed');
  assert.equal(run({ studyComment: 'study', recordComment: 'record' }), 'study', 'the study.json copy wins over the record\'s own (S17)');
  assert.equal(run({ recordComment: 'theirs', localComment: 'mine' }), 'theirs', 'the bundle saved later');
  assert.equal(run({ recordComment: 'theirs', localComment: 'mine', bundleAt: day(9) }), 'unchanged', 'this library\'s saved later: it stays');
  assert.equal(run({ recordComment: 'theirs', localComment: 'mine', bundleAt: day(10) }), 'unchanged', 'a tie keeps this library\'s (P15)');
  assert.equal(run({ recordComment: null, localComment: 'mine' }), 'unchanged', 'the bundle has none: the local one stays');
  assert.equal(run({ recordComment: '   ' }), 'unchanged', 'a blank comment is no comment');
  assert.equal(run({ recordComment: 'theirs', comments: false }), 'unchanged', 'Comments unticked: the local one stays');
});

test('this library\'s comment is read from its annotation file, not the study\'s display copy (final review FW-6)', () => {
  const study = segmentedLocal('SP-1000', { labelComment: null, labelFile: 'film.label.json' });
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }) });
  for (const comments of [true, false]) {
    const [item] = mergeOf(study, entry, {
      localRecords: { 'SP-1000': localRecord(day(10), IMAGE_1, 'local note') }, localFacts: { 'SP-1000': factsOf(study) }, options: { comments },
    }).merge;
    assert.equal(item.comment, 'local note', `Comments ${comments ? 'ticked' : 'unticked'}`);
    assert.equal(confirmedMerge(item, study).record.comment, 'local note', 'the rewritten file keeps it');
  }
  // With no annotation file read, the study's copy is the comment.
  const [fallback] = mergeOf(segmentedLocal('SP-1000', { labelComment: 'study copy' }), entry, {
    localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) },
  }).merge;
  assert.equal(fallback.comment, 'study copy');
});

test('a reviewed-only bundle film whose levels the new model moved lands in To Review with the import reason', () => {
  const study = segmentedLocal('SP-1000');
  const entry = entryFor('film', {
    hash: HASH_A, record: labelRecord(day(12)),
    study: { reviewedAt: day(4), geometry: lumbarResult({ moved: { L3: 5 } }), measurements: MEASURED },
  });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) } });
  const [item] = plan.merge;
  assert.equal(item.base, 'local');
  assert.equal(item.reviewedAt, null);
  assert.equal(item.markLost, true);
  assert.deepEqual(item.reviewMoved, { by: 'import', codes: ['L3'] });
  assert.equal(item.expect, 'missing');
  assert.equal(item.recordSavedAt, entry.record.saved_at, 'a new file takes the bundle record\'s time (P17)');
  assert.equal(item.recordAppVersion, entry.record.app_version);
  assert.ok(item.fast && item.projected === null, 'no hand level: nothing to measure');

  // With a record here, the bundle (whose mark was lost) contributed nothing: the file keeps this library's time.
  const [kept] = mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) } }).merge;
  assert.deepEqual(kept.reviewMoved, { by: 'import', codes: ['L3'] });
  assert.equal(kept.expect, 'present');
  assert.equal(kept.recordSavedAt, day(10), 'the bundle record is later, but brought nothing');
});

test('either surviving mark keeps the film reviewed, dated by the later', () => {
  const run = ({ localAt = null, bundleAt = null, bundleShows = lumbarResult(), marks = true }) => {
    const study = segmentedLocal('SP-1000', { reviewedAt: localAt });
    const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), study: { reviewedAt: bundleAt, geometry: bundleShows, measurements: MEASURED } });
    return mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) }, options: { marks } });
  };
  const later = run({ localAt: day(3), bundleAt: day(6) }).merge[0];
  assert.deepEqual([later.reviewedAt, later.markLost, later.reviewMoved], [day(6), false, null], 'both survive: the later date');
  const bundleOnly = run({ bundleAt: day(6) }).merge[0];
  assert.deepEqual([bundleOnly.reviewedAt, bundleOnly.markLost, bundleOnly.reviewMoved], [day(6), false, null], 'the bundle\'s mark comes in');
  assert.deepEqual(run({ localAt: day(6), bundleAt: day(3) }).skip.map(skip => skip.reason), [ALREADY], 'this library\'s mark is the later: nothing changes');
  assert.deepEqual(run({ localAt: day(3), bundleAt: day(6), bundleShows: lumbarResult({ moved: { L3: 5 } }) }).skip.map(skip => skip.reason), [ALREADY],
    'the bundle\'s mark failed and this library\'s survived: the film stays reviewed as it was');
  assert.deepEqual(run({ bundleAt: day(6), marks: false }).skip.map(skip => skip.reason), [ALREADY], 'Review marks unticked: the bundle\'s mark is not taken');
});

test('a bundle whose hand levels fall outside the base image brings only its comment and flags', () => {
  const study = segmentedLocal('SP-1000');
  const record = withHand(labelRecord(day(12), IMAGE_1, 'theirs'), { L2: handBody(940, 600, 900) });
  record.image.width_px = WIDTH + 1;
  const entry = entryFor('film', { hash: HASH_A, record, study: { flags: ['cement'] } });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) } });
  const [item] = plan.merge;
  assert.equal(item.bundleLevelsRefused, 'outside the image');
  assert.deepEqual(item.levels.L2, { visible: true, source: 'model', geometry: levelsFromGeometry(lumbarResult()).L2 }, 'the base\'s L2');
  assert.equal(item.projected, null, 'no hand level: nothing to measure');
  assert.equal(item.comment, 'theirs');
  assert.deepEqual(item.flags, ['cement']);
  assert.deepEqual(plan.bundleLevelsRefused, [{ fileName: 'SP-1000.png', reason: 'outside the image' }]);
});

test('a shorter local image with every hand point inside is accepted', () => {
  // Toolbar removal cut the stored image to 2600 px; the record was saved on the whole 2720 px film.
  const run = (y) => {
    const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }) });
    const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
    return mergeOf(study, entry, {
      localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), { L4: handBody(930, y, 900) })) },
      localFacts: { 'SP-1000': factsOf(study, lumbarResult(), { height: 2600 }) },
    });
  };
  assert.deepEqual(run(1200).merge.map(item => item.id), ['SP-1000'], 'every hand point inside the shorter image');
  assert.deepEqual(run(2450).skip, [{ fileName: 'film.png', reason: 'hand levels outside the image' }], 'L4\'s lower corners at 2650 px');
});

test('local hand levels outside the base image skip the film', () => {
  const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }) });
  const localRec = withHand(labelRecord(day(10)), { L4: handBody(930, 1200, 900) });
  localRec.image.width_px = WIDTH + 1;
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': okRecord(localRec) }, localFacts: { 'SP-1000': factsOf(study) } });
  assert.deepEqual(plan.skip, [{ fileName: 'film.png', reason: 'hand levels outside the image' }], 'as a re-run refuses it (P3)');
  assert.deepEqual([plan.merge, plan.actions, plan.bundleLevelsRefused], [[], [], []]);
});

test('the bundle calibration is placed only over a film with no reviewed reference', () => {
  const run = (status) => {
    const study = segmentedLocal('SP-1000', { calibration: { ...calibrationOf(HASH_A), status } });
    const entry = entryFor('film', {
      hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), prediction: true, calibration: true, study: { calibration: calibrationOf(HASH_D) },
    });
    return { study, plan: mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) } }) };
  };
  const automatic = run('not_found');
  assert.deepEqual(automatic.plan.actions, [
    { kind: 'update', dir: 'film', id: 'SP-1000', prediction: null, deleteLocalPrediction: false, label: null, calibration: 'calibration.json' },
  ]);
  const [item] = automatic.plan.merge;
  assert.equal(item.base, 'local');
  assert.deepEqual(item.calibration, item.entry.study.calibration, 'the measuring call uses the bundle\'s reference');
  assert.deepEqual(item.studyPatch, { calibration: item.entry.study.calibration });
  for (const status of ['corrected', 'cleared']) {
    const reviewed = run(status);
    assert.deepEqual(reviewed.plan.actions, [], status);
    assert.equal(reviewed.plan.merge[0].calibration, reviewed.study.calibration, `${status}: the film keeps its own`);
    assert.deepEqual(reviewed.plan.merge[0].studyPatch, {}, status);
  }
});

test('a stored result that is not the study\'s own is never merged over', () => {
  const study = segmentedLocal('SP-1000', { predictionId: 'p-old' });
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), prediction: true });
  // importBundleFrom keeps no facts whose predictionId is not the study's (Task 10), so none reach the planner.
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': null } });
  const [item] = plan.merge;
  assert.equal(item.base, 'bundle');
  assert.equal(item.studyPatch.predictionId, entry.model.predictionId);
  assert.deepEqual(plan.actions.map(action => action.prediction), ['prediction.json']);
});

test('a renumbered hidden head: the same bundle twice is already in the library', () => {
  // The stored result lists the femur the bundle showed first, then (P23: slots follow the base) second.
  for (const [circles, shownId, hiddenId] of [[[[301, 500, 40], [99, 499, 40]], 1, 2], [[[99, 499, 40], [301, 500, 40]], 2, 1]]) {
    const stored = lumbarResult({ circles });
    const study = segmentedLocal('SP-1000', { result: stored });
    const record = withHand(labelRecord(day(12)), { FH1: hiddenByHand(), FH2: segmentedHead([300, 500, 40]), L4: handBody(930, 1200, 900) });
    const entry = entryFor('film', {
      hash: HASH_A, record, study: { geometry: lumbarResult({ circles: [[300, 500, 40]] }), measurements: MEASURED_ONE_HEAD },
    });
    const facts = { localFacts: { 'SP-1000': factsOf(study, stored) } };

    const [item] = mergeOf(study, entry, { ...facts, localRecords: { 'SP-1000': MISSING } }).merge;
    const done = confirmedMerge(item, study);
    const head = id => done.record.femoral_heads.find(entry => entry.id === id);
    assert.deepEqual([head(shownId).state, head(shownId).center], ['segmented', [301, 500]],
      `the head the bundle did not hide is the stored result's FH${shownId}`);
    assert.deepEqual([head(hiddenId).state, head(hiddenId).source], ['not_visible', 'annotator'], 'the hidden head took the other femur\'s slot');
    assert.deepEqual(done.study.geometry.femoral_circles, [[301, 500, 40]], 'never empty');

    const again = mergeOf(done.study, entry, { ...facts, localRecords: { 'SP-1000': okRecord(done.record) } });
    assert.deepEqual(again.skip, [{ fileName: 'film.png', reason: ALREADY }], `FH${shownId} shown`);
    assert.deepEqual([again.merge, again.flag, again.actions], [[], [], []]);
  }
});

test('unsaved and damaged films are skipped and named', () => {
  const broken = labelRecord(day(10));
  broken.levels.L2 = { ...broken.levels.L2, state: 'edited', source: 'annotator', corners: { sa: [1, 1] } };
  const entries = ['one', 'two', 'three'].map((dir, i) => entryFor(dir, { hash: [HASH_A, HASH_B, HASH_C][i], record: labelRecord(day(12), IMAGE_1, 'theirs') }));
  const plan = planOf(entries, {
    studies: [local('SP-1000'), local('SP-1001'), local('SP-1002')],
    localHashes: { 'SP-1000': HASH_A, 'SP-1001': HASH_B, 'SP-1002': HASH_C },
    localRecords: { 'SP-1001': DAMAGED, 'SP-1002': okRecord(broken) },
    unsaved: new Set(['SP-1000']),
  });
  assert.deepEqual(plan.skip, [
    { fileName: 'one.png', reason: 'being edited' },
    { fileName: 'two.png', reason: 'annotation file damaged' },
    { fileName: 'three.png', reason: 'annotation file damaged' },
  ]);
  assert.deepEqual([plan.merge, plan.flag, plan.actions], [[], [], []]);
  assert.equal(importMessage({ added: 0, merged: 0, skipped: plan.skip }),
    'Imported 0 studies, merged 0, skipped 3 (being edited: one.png; annotation file damaged: two.png, three.png)');
});

test('the same bundle twice in a row is already in the library', () => {
  const study = segmentedLocal('SP-1000', {
    shows: lumbarResult({ moved: { L4: 30 } }), reviewedAt: day(3), labelComment: 'mine', flags: ['Hardware'], labelFile: 'film.label.json',
  });
  const localRec = withHand(labelRecord(day(10), IMAGE_1, 'mine'), { L4: handBody(930, 1200, 900) });
  const entry = entryFor('film', {
    hash: HASH_A, record: withHand(labelRecord(day(12), IMAGE_1, 'theirs'), { L2: handBody(940, 600, 900) }), study: { flags: ['cement'] },
  });
  const facts = { localFacts: { 'SP-1000': factsOf(study) } };

  const first = mergeOf(study, entry, { ...facts, localRecords: { 'SP-1000': okRecord(localRec) } });
  const [item] = first.merge;
  assert.equal(item.comment, 'theirs');
  assert.deepEqual([item.reviewedAt, item.markLost, item.reviewMoved], [null, true, { by: 'import', codes: ['L2'] }],
    'the bundle\'s L2 moved a level this library\'s reviewer saw');
  assert.deepEqual(item.flags, ['Hardware', 'cement']);
  assert.equal(item.recordSavedAt, day(12), 'the bundle contributed and saved later');
  const done = confirmedMerge(item, study);

  const second = mergeOf(done.study, entry, { ...facts, localRecords: { 'SP-1000': okRecord(done.record) } });
  assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }]);
  assert.deepEqual([second.merge, second.flag, second.actions], [[], [], []]);
});

test('the same bundle twice with Model results ticked is already in the library', () => {
  const study = segmentedLocal('SP-1000');
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }), prediction: true });
  const options = { models: true };
  const first = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options });
  const [item] = first.merge;
  assert.equal(item.base, 'bundle');
  assert.equal(first.actions.length, 1);
  const done = confirmedMerge(item, study);
  assert.equal(done.study.predictionId, entry.model.predictionId);

  // The placed sidecar is the bundle's now, so prediction-facts reads its facts.
  const second = mergeOf(done.study, entry, { localRecords: { 'SP-1000': okRecord(done.record) }, localFacts: { 'SP-1000': entry.model }, options });
  assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }]);
  assert.deepEqual([second.merge, second.actions], [[], []]);
});

test('the same bundle twice over a film whose local run failed is already in the library', () => {
  const study = segmentedLocal('SP-1000', { processingError: 'boom', processingErrorAt: day(3) });
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }), prediction: true });
  const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING } }).merge;
  assert.equal(item.base, 'bundle');
  const done = confirmedMerge(item, study);
  assert.equal(done.study.processingError, null);

  const second = mergeOf(done.study, entry, { localRecords: { 'SP-1000': okRecord(done.record) }, localFacts: { 'SP-1000': entry.model } });
  assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }]);
  assert.deepEqual([second.merge, second.actions], [[], []]);
});

test('a local base merges over the stored result, never over the study geometry', () => {
  const stored = lumbarResult();
  const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }) });
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const plan = mergeOf(study, entry, {
    localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), { L4: handBody(930, 1200, 900) })) },
    localFacts: { 'SP-1000': factsOf(study, stored) },
  });
  const [item] = plan.merge;
  assert.deepEqual(item.model.L4, levelsFromGeometry(stored).L4, 'the model behind the hand levels is the stored result (P16)');
  const l4 = confirmedMerge(item, study).record.levels.L4;
  assert.equal(l4.state, 'edited', 'the rewritten file keeps L4 as hand work');
  assert.deepEqual(l4.model_corners, corners(900, 1200));
});

test('a film whose stored result cannot be read takes the bundle\'s, else is skipped, else has no base', () => {
  const study = segmentedLocal('SP-1000');
  const handRecord = withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) });
  const run = (entry, localFacts = {}, film = study) => mergeOf(film, entry, { localRecords: { 'SP-1000': MISSING }, localFacts });

  assert.equal(run(entryFor('film', { hash: HASH_A, record: handRecord, prediction: true }), { 'SP-1000': null }).merge[0].base, 'bundle');
  assert.deepEqual(run(entryFor('film', { hash: HASH_A, record: handRecord })).skip,
    [{ fileName: 'film.png', reason: 'its saved segmentation is missing' }], 'a hand level the film shows and nothing to lay it over');
  // (Final review FW-4) No hand level, but an annotation file would be written over no base: skipped, not rewritten
  // with every level the film shows unplaced.
  assert.deepEqual(run(entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') })).skip,
    [{ fileName: 'film.png', reason: 'its saved segmentation is missing' }], 'a comment-only bundle file');
  // With no file to write (neither side has one), nothing about its levels changes.
  const [none] = run(entryFor('film', { hash: HASH_A, study: { labelComment: 'theirs' } })).merge;
  assert.equal(none.base, 'none', 'no hand level: nothing about its levels changes');
  assert.equal(none.writeRecord, false);
  assert.equal(none.comment, 'theirs');
  assert.equal(none.projected, null);
  assert.deepEqual(none.fast.geometry, study.geometry);
  assert.deepEqual(none.studyPatch, {});
  // A result from before v1.0.10 has no predictionId but has a sidecar, keyed by the study id.
  const old = local('SP-1000', { geometry: lumbarResult(), measurements: MEASURED, qc: MODEL_QC });
  assert.equal(run(entryFor('film', { hash: HASH_A, record: handRecord }), { 'SP-1000': factsOf(old) }, old).merge[0].base, 'local');
});

test('a film whose stored result could not be read is skipped by name, not given the bundle\'s (final review FW-5)', () => {
  const study = segmentedLocal('SP-1000');
  const handRecord = withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) });
  const unread = { 'SP-1000': { status: 'damaged' } };
  const run = (entry, options = {}) => mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: unread, options });
  const withModel = entryFor('film', { hash: HASH_A, record: handRecord, prediction: true });
  const skipped = run(withModel);
  assert.deepEqual(skipped.skip, [{ fileName: 'film.png', reason: 'its saved segmentation could not be read' }]);
  assert.deepEqual([skipped.merge, skipped.flag, skipped.actions], [[], [], []], 'nothing placed, the film\'s own result is not replaced');
  assert.deepEqual(run(entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') })).skip,
    [{ fileName: 'film.png', reason: 'its saved segmentation could not be read' }], 'no stored result in the bundle either');
  assert.equal(run(withModel, { models: true }).merge[0].base, 'bundle', 'Model results from the bundle ticked: the bundle\'s, as asked');
  // A film with no model result of its own never needed its stored result.
  const fresh = mergeOf(local('SP-1000'), withModel, { localRecords: { 'SP-1000': MISSING }, localFacts: unread });
  assert.equal(fresh.merge[0].base, 'bundle');
  assert.equal(importMessage({ added: 0, merged: 0, skipped: skipped.skip }),
    'Imported 0 studies, merged 0, skipped 1 (its saved segmentation could not be read: film.png)');
});

test('a film whose stored result is missing is not rewritten with nothing placed (final review FW-4)', () => {
  // The finding's probe: the film shows a model result and has its own annotation file; its stored result is not read;
  // the bundle's file holds only a comment and the bundle has no stored result.
  const study = segmentedLocal('SP-1000', { labelFile: 'film.label.json' });
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': null } });
  assert.deepEqual(plan.skip, [{ fileName: 'film.png', reason: 'its saved segmentation is missing' }]);
  assert.deepEqual([plan.merge, plan.flag, plan.actions], [[], [], []]);
  // A film the bundle changes only by its flags still takes them: no file is rewritten for that.
  const flagged = mergeOf(study, entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), study: { flags: ['cement'] } }), {
    localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': null },
  });
  assert.deepEqual(flagged.flag.map(item => item.id), ['SP-1000']);
});

test('each base writes the study patch its table row gives', () => {
  // bundle, over a film whose local run failed
  const failed = segmentedLocal('SP-1000', { processingError: 'boom', processingErrorAt: day(3) });
  const entry = entryFor('film', {
    hash: HASH_A, record: labelRecord(day(12)), prediction: true,
    study: { view: 'Supine lateral', anteriorSide: 'left', thumbnail: 'data:image/png;base64,AAAA' },
  });
  const [bundleItem] = mergeOf(failed, entry, { localRecords: { 'SP-1000': MISSING } }).merge;
  assert.equal(bundleItem.base, 'bundle');
  assert.deepEqual(bundleItem.studyPatch, {
    predictionId: 'p-film', region: 'lumbar', anteriorSide: 'left', thumbnail: 'data:image/png;base64,AAAA',
    processingError: null, processingErrorAt: null, view: 'Supine lateral',
  });
  const patched = { ...failed, ...bundleItem.studyPatch, ...bundleItem.fast };
  assert.equal(predictionMatchesStudy(patched, {
    prediction_id: entry.model.predictionId, geometry: entry.model.geometry, measurements: entry.model.measurements,
  }), true, 'the study matches the stored result placed for it');
  assert.notEqual(deriveStatus(patched), 'fail');

  // none, with something projected
  const fresh = local('SP-1000');
  const handPlaced = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L4: handBody(930, 1200) }) });
  const [noneItem] = mergeOf(fresh, handPlaced, { localRecords: { 'SP-1000': MISSING } }).merge;
  assert.equal(noneItem.base, 'none');
  assert.deepEqual(noneItem.studyPatch, { processingError: null, processingErrorAt: null, predictionId: null });
  const placed = { ...fresh, ...noneItem.studyPatch, geometry: noneItem.projected, measurements: MEASURED, qc: noneItem.qcBase };
  assert.equal(isHandPlaced(placed), true, 'it reads as placed by hand');
  assert.equal(hasStoredImage(placed), false, 'shown from its decoded original');
  assert.equal(placed.predictionId, null);

  // local
  const own = segmentedLocal('SP-1000');
  const [localItem] = mergeOf(own, entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') }), {
    localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(own) },
  }).merge;
  assert.equal(localItem.base, 'local');
  assert.deepEqual(localItem.studyPatch, {});
});

test('a failed lumbar film merges over the earlier result it still holds, and stays lumbar and failed (final review FW-7)', () => {
  // A failed re-run leaves the film's earlier result in place; its stored result is still its own.
  const study = local('SP-1000', {
    region: 'auto', processingError: 'boom', processingErrorAt: day(3), predictionId: 'p-old', qc: MODEL_QC,
    geometry: lumbarResult(), measurements: MEASURED,
  });
  const record = withHand(labelRecord(day(12)), { C3: handBody(900, 300), C4: handBody(900, 550), L2: handBody(940, 600, 900) });
  const [item] = mergeOf(study, entryFor('film', { hash: HASH_A, record }), {
    localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) },
  }).merge;
  assert.equal(item.base, 'local');
  assert.equal(item.region, 'lumbar', 'the region its earlier result resolved, not the bundle\'s cervical levels');
  assert.equal(item.projected.region, 'lumbar');
  assert.deepEqual(Object.keys(item.projected.vertebrae).sort(), ['L1', 'L2', 'L3', 'L4', 'L5'], 'the earlier levels kept');
  assert.deepEqual(item.projected.vertebrae.L2.superior, [[940, 600], [1140, 600]], 'the bundle\'s L2 over them');
  assert.deepEqual(item.projected.femoral_circles, lumbarResult().femoral_circles);
  assert.equal(item.carrier.predictionId, 'p-old');
  assert.deepEqual(item.qcBase.models, MODEL_QC.models, 'still a model result, not placed by hand');
  assert.deepEqual(item.studyPatch, {}, 'the failure mark stays as it is');
  assert.equal(confirmedMerge(item, study).study.processingError, 'boom');
});

test('a failed film with no stored result of its own and none in the bundle is hand levels only', () => {
  const study = local('SP-1000', {
    region: 'auto', processingError: 'boom', processingErrorAt: day(3), predictionId: 'p-old', qc: MODEL_QC,
    geometry: lumbarResult(), measurements: MEASURED,
  });
  const record = withHand(labelRecord(day(12)), { C3: handBody(900, 300), C4: handBody(900, 550), C5: handBody(900, 800) });
  const [item] = mergeOf(study, entryFor('film', { hash: HASH_A, record }), { localRecords: { 'SP-1000': MISSING } }).merge;
  assert.equal(item.base, 'none');
  assert.equal(item.region, 'cervical', 'an Auto film follows the levels it is given');
  assert.equal(item.projected.region, 'cervical');
  assert.deepEqual(Object.keys(item.projected.vertebrae).sort(), ['C3', 'C4', 'C5']);
  assert.equal(item.carrier.geometry, null, 'a result whose stored result is not readable as its own is not carried');
  assert.equal(item.carrier.predictionId, null);
  assert.equal(item.qcBase.models, undefined, 'placed by hand: no models');
  assert.deepEqual(item.studyPatch, { processingError: null, processingErrorAt: null, predictionId: null });
});

test('a none base with no hand level taken takes its record image from the bundle record', () => {
  const study = local('SP-1000');
  const noFile = labelRecord(day(12), IMAGE_2, 'theirs');
  delete noFile.image.file;
  for (const [label, record, options, file] of [
    ['Hand-edited levels unticked', withHand(labelRecord(day(12), IMAGE_2, 'theirs'), { L4: handBody(930, 1200) }), { levels: false }, 'lateral_lumbar_001.dcm'],
    ['a comment-only bundle record', labelRecord(day(12), IMAGE_2, 'theirs'), {}, 'lateral_lumbar_001.dcm'],
    ['a record image with no file name', noFile, {}, 'SP-1000.png'],
  ]) {
    const [item] = mergeOf(study, entryFor('film', { hash: HASH_A, record }), { localRecords: { 'SP-1000': MISSING }, options }).merge;
    assert.equal(item.base, 'none', label);
    assert.equal(item.writeRecord, true, label);
    assert.equal(item.projected, null, `${label}: no hand level taken`);
    assert.ok(Object.values(item.levels).every(level => level.source !== 'annotator'), label);
    assert.deepEqual(item.recordImage, { file, sha256: IMAGE_2, width: WIDTH, height: HEIGHT }, label);
  }
});

test('a none base takes its record image from the record whose hand levels were taken, this library\'s on a tie', () => {
  const study = local('SP-1000');
  const run = (localHand, bundleHand) => {
    const localRec = withHand(labelRecord(day(10), IMAGE_1), localHand);
    localRec.image.file = 'mine.png';
    const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12), IMAGE_2, 'theirs'), bundleHand) });
    const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': okRecord(localRec) } }).merge;
    assert.equal(item.base, 'none');
    return [item.recordImage.file, item.recordImage.sha256];
  };
  assert.deepEqual(run({}, { L4: handBody(930, 1200) }), ['lateral_lumbar_001.dcm', IMAGE_2], 'only the bundle\'s hand level was taken');
  assert.deepEqual(run({ L2: handBody(940, 600) }, { L4: handBody(930, 1200) }), ['mine.png', IMAGE_1], 'both sides\' levels: this library\'s');
  assert.deepEqual(run({ L2: handBody(940, 600) }, {}), ['mine.png', IMAGE_1], 'only this library\'s');
  assert.deepEqual(run({}, {}), ['mine.png', IMAGE_1], 'none taken: the usable local record');
});

test('a bundle base that changes only the region is a merge', () => {
  const study = segmentedLocal('SP-1000', { predictionId: 'p-film' });
  const run = region => mergeOf(study, entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), prediction: true, study: { region } }), {
    localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) }, options: { models: true },
  });
  assert.deepEqual(run('lumbar').skip.map(skip => skip.reason), [ALREADY], 'the same stored result, levels and region');
  const [item] = run('full_spine').merge;
  assert.equal(item.base, 'bundle');
  assert.equal(item.studyPatch.region, 'full_spine');
});

// (Task 9 fix round 1, I9-B1) The line a lost mark leaves (HW11) survives a repeat import (HW15): with no mark lost the
// film keeps this library's line, whatever the base; a mark lost again keeps the line when it already names every code.
test('a mark this import broke keeps its line through a repeat import, Model results ticked or not', () => {
  for (const models of [true, false]) {
    const study = segmentedLocal('SP-1000', { reviewedAt: day(3) });
    const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }), prediction: true });
    const options = { models };
    const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options }).merge;
    assert.equal(item.base, models ? 'bundle' : 'local');
    assert.deepEqual([item.reviewedAt, item.markLost, item.reviewMoved], [null, true, { by: 'import', codes: ['L2'] }], `models ${models}`);
    const done = confirmedMerge(item, study);
    assert.deepEqual(done.study.qc.review_moved, { by: 'import', codes: ['L2'] });

    const second = mergeOf(done.study, entry, {
      localRecords: { 'SP-1000': okRecord(done.record) }, localFacts: { 'SP-1000': models ? entry.model : factsOf(study) }, options,
    });
    assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }], `models ${models}: the stored line stays as it is`);
    assert.deepEqual([second.merge, second.flag, second.actions], [[], [], []]);
  }
});

test('both marks lost: a repeat import keeps the line the first import wrote, Model results ticked or not', () => {
  for (const models of [true, false]) {
    const study = segmentedLocal('SP-1000', { reviewedAt: day(3) });
    // The bundle's reviewer saw its own L2 edit and an L3 5 px from where this film's result has it.
    const entry = entryFor('film', {
      hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }), prediction: true,
      study: { reviewedAt: day(4), geometry: lumbarResult({ moved: { L2: 40, L3: 5 } }), measurements: MEASURED },
    });
    const options = { models };
    const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) }, options }).merge;
    assert.deepEqual([item.reviewedAt, item.markLost, item.reviewMoved], [null, true, { by: 'import', codes: ['L2', 'L3'] }], `models ${models}`);
    const done = confirmedMerge(item, study);

    // Only the bundle's mark is tested now, and it names L3 alone: the line already names it, so it stays.
    const second = mergeOf(done.study, entry, {
      localRecords: { 'SP-1000': okRecord(done.record) }, localFacts: { 'SP-1000': models ? entry.model : factsOf(study) }, options,
    });
    assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }], `models ${models}`);
    assert.deepEqual([second.merge, second.flag, second.actions], [[], [], []]);
    assert.deepEqual(done.study.qc.review_moved, { by: 'import', codes: ['L2', 'L3'] }, 'never narrowed');
  }

  // A line that does not name every code the lost mark gives is replaced.
  const study = segmentedLocal('SP-1000', { qc: { ...MODEL_QC, review_moved: { by: 'import', codes: ['L5'] } } });
  const entry = entryFor('film', {
    hash: HASH_A, record: labelRecord(day(12)), study: { reviewedAt: day(4), geometry: lumbarResult({ moved: { L3: 5 } }), measurements: MEASURED },
  });
  const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) } }).merge;
  assert.deepEqual(item.reviewMoved, { by: 'import', codes: ['L3'] });
  const rerun = segmentedLocal('SP-1000', { qc: { ...MODEL_QC, review_moved: { by: 'rerun', codes: ['L3', 'L4'] } } });
  const [again] = mergeOf(rerun, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(rerun) } }).merge;
  assert.deepEqual(again.reviewMoved, { by: 'import', codes: ['L3'] }, 'a re-run\'s line is not an import\'s');
});

// (Task 9 fix round 1, I9-B2; design call 5) A reviewed reference in the bundle comes in over a film with none, even
// when nothing else about the film changes.
test('a bundle\'s corrected calibration comes in over an automatic one when nothing else differs', () => {
  const study = segmentedLocal('SP-1000', { calibration: calibrationOf(HASH_A) });
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), calibration: true, study: { calibration: correctedOf(HASH_A) } });
  const inputs = { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) } };
  const first = mergeOf(study, entry, inputs);
  assert.deepEqual(first.merge.map(item => item.id), ['SP-1000']);
  assert.deepEqual(first.actions, [
    { kind: 'update', dir: 'film', id: 'SP-1000', prediction: null, deleteLocalPrediction: false, label: null, calibration: 'calibration.json' },
  ]);
  const [item] = first.merge;
  assert.equal(item.calibration.status, 'corrected');
  assert.deepEqual(item.studyPatch, { calibration: item.entry.study.calibration });

  const done = confirmedMerge(item, study);
  const second = mergeOf(done.study, entry, { ...inputs, localRecords: { 'SP-1000': okRecord(done.record) } });
  assert.deepEqual(second.skip, [{ fileName: 'film.png', reason: ALREADY }], 'placed once');
  assert.deepEqual([second.merge, second.actions], [[], []]);

  const same = mergeOf(study, entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), calibration: true, study: { calibration: calibrationOf(HASH_A) } }), inputs);
  assert.deepEqual(same.skip.map(skip => skip.reason), [ALREADY], 'the same reference: nothing to place');
  assert.deepEqual(same.actions, []);

  for (const own of [correctedOf(HASH_A, 20), { ...calibrationOf(HASH_A), status: 'cleared' }]) {
    const reviewed = segmentedLocal('SP-1000', { calibration: own });
    const kept = mergeOf(reviewed, entry, { ...inputs, localFacts: { 'SP-1000': factsOf(reviewed) } });
    assert.deepEqual(kept.skip.map(skip => skip.reason), [ALREADY], `${own.status}: this library's reference stays`);
    assert.deepEqual([kept.merge, kept.actions], [[], []]);
  }
});

test('applyImport applies a local-base merge that had no action', () => {
  const study = segmentedLocal('SP-1000');
  const other = local('SP-1001', { fileName: 'other.png' });
  const plan = planOf([
    entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') }),
    entryFor('film2', { hash: HASH_B, record: labelRecord(day(12), IMAGE_1, 'theirs too') }),
    entryFor('fresh', { hash: HASH_C }),
  ], {
    studies: [study, other], localHashes: { 'SP-1000': HASH_A, 'SP-1001': HASH_B },
    localRecords: { 'SP-1000': localRecord(day(10)), 'SP-1001': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) },
  });
  assert.deepEqual(plan.merge.map(item => [item.id, item.base]), [['SP-1000', 'local'], ['SP-1001', 'none']]);
  assert.deepEqual(plan.actions.map(action => action.id), ['SP-1002'], 'only the add places files');

  const result = applyImport([study, other], plan, [], new Map([['SP-1000', { labelComment: 'theirs' }]]));
  assert.equal(result.length, 2, 'an add whose id is not in placedIds is not added');
  assert.deepEqual(result[0], { ...study, labelComment: 'theirs' }, 'the merge in merged is applied, action or not');
  assert.equal(result[1], other, 'a merge not in merged is left as it was');
});

test('a bundle file with a problem brings no levels but its comment and flags still come', () => {
  const study = segmentedLocal('SP-1000');
  const broken = withHand(labelRecord(day(12), IMAGE_1, 'theirs'), { L4: handBody(930, 1200, 900) });
  broken.levels.L2 = { ...broken.levels.L2, state: 'edited', source: 'annotator', corners: { sa: [1, 1] } };
  const entry = entryFor('film', { hash: HASH_A, record: broken, study: { flags: ['cement'] } });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) } });
  const [item] = plan.merge;
  assert.equal(item.bundleLevelsRefused, 'its annotation file is damaged');
  assert.ok(Object.values(item.levels).every(level => level.source !== 'annotator'), 'not even its readable L4');
  assert.equal(item.projected, null);
  assert.equal(item.comment, 'theirs');
  assert.deepEqual(item.flags, ['cement']);
  assert.equal(item.writeRecord, false, 'no usable record on either side');
  assert.equal(item.labelFile, null);
  assert.deepEqual(plan.bundleLevelsRefused, [{ fileName: 'SP-1000.png', reason: 'its annotation file is damaged' }]);
});

test('a refused bundle is named even when the film ends flags only', () => {
  const study = segmentedLocal('SP-1000');
  const record = withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) });
  record.image.width_px = WIDTH + 1;
  const inputs = { localRecords: { 'SP-1000': localRecord(day(10)) }, localFacts: { 'SP-1000': factsOf(study) } };
  const flagsOnly = mergeOf(study, entryFor('film', { hash: HASH_A, record, study: { flags: ['cement'] } }), inputs);
  assert.deepEqual(flagsOnly.flag.map(item => item.id), ['SP-1000']);
  assert.deepEqual(flagsOnly.merge, []);
  assert.deepEqual(flagsOnly.bundleLevelsRefused, [{ fileName: 'SP-1000.png', reason: 'outside the image' }]);
  const already = mergeOf(study, entryFor('film', { hash: HASH_A, record }), inputs);
  assert.deepEqual(already.skip.map(skip => skip.reason), [ALREADY]);
  assert.deepEqual(already.bundleLevelsRefused, [{ fileName: 'SP-1000.png', reason: 'outside the image' }], 'and when it ends already in the library');
});

test('a local base with no hand heads keeps its own head numbering', () => {
  const study = segmentedLocal('SP-1000');
  const entry = entryFor('film', {
    hash: HASH_A, record: withHand(labelRecord(day(12)), { L2: handBody(940, 600, 900) }),
    study: { geometry: lumbarResult({ circles: [[820, 2310, 125], [700, 2300, 130]] }), measurements: MEASURED },
  });
  const [item] = mergeOf(study, entry, { localRecords: { 'SP-1000': MISSING }, localFacts: { 'SP-1000': factsOf(study) } }).merge;
  assert.deepEqual(item.levels.FH1.geometry.center, [700, 2300], 'the bundle study lists the heads the other way round');
  assert.deepEqual(item.levels.FH2.geometry.center, [820, 2310]);
  assert.deepEqual(item.projected.femoral_circles, [[700, 2300, 130], [820, 2310, 125]]);
});

test('a film the bundle changes only by flags is flags only', () => {
  const study = segmentedLocal('SP-1000', { shows: lumbarResult({ moved: { L4: 30 } }), flags: ['Hardware'] });
  const l4 = { L4: handBody(930, 1200, 900) };
  const entry = entryFor('film', { hash: HASH_A, record: withHand(labelRecord(day(12)), l4), study: { flags: ['cement'] } });
  const plan = mergeOf(study, entry, { localRecords: { 'SP-1000': okRecord(withHand(labelRecord(day(10)), l4)) }, localFacts: { 'SP-1000': factsOf(study) } });
  assert.deepEqual(plan.flag.map(item => item.id), ['SP-1000'], 'the bundle\'s record is newer, but brings nothing else');
  assert.deepEqual([plan.merge, plan.skip, plan.actions], [[], [], []]);
});

// ---------- applyImport ----------

const GEOMETRY = {
  vertebrae: Object.fromEntries(['L1', 'L2', 'L3', 'L4', 'L5'].map(level => [level, {
    superior: [[0, 0], [1, 1]], inferior: [[0, 2], [1, 3]], quadrilateral: [[0, 0], [1, 0], [1, 1], [0, 1]],
  }])),
  s1_superior: [[0, 4], [1, 5]], l1_center: [2, 2], hip_midpoint: [3, 3], femoral_circles: [[10, 10, 5], [20, 20, 6]],
};
const MEASUREMENTS = { PI: 50, PT: 20, SS: 30, L1PA: null, LL: { 'L1-S1': 40 } };

function applyFixture() {
  const demo = { id: 'SP-0030', source: 'demo', fileName: 'demo.png' };
  const mine = local('SP-1000', {
    fileName: 'film.png', name: 'My name', workspaceFolder: 'C:\\ws', subjectId: 'S-1', timepoint: 'pre-op',
    filmDate: '2026-01-02', note: 'a note', clinical: { age: 40 }, predictionId: 'old-pred', labelFile: 'mine.label.json',
    labelComment: 'old comment', reviewedAt: day(2), view: 'Standing lateral',
  });
  const other = local('SP-1001', { name: 'untouched' });
  const entries = [
    entryFor('new1', { hash: HASH_B, record: labelRecord(day(11), IMAGE_2, '  from the record  '), study: { addedAt: day(5), name: 'First' } }),
    entryFor('upd', {
      fileName: 'film.png', hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'record comment'), prediction: true,
      study: {
        id: 'SP-7777', filePath: 'D:\\exporter\\film.png', addedAt: day(9), view: 'Supine lateral', anteriorSide: 'left',
        thumbnail: 'data:image/png;base64,AAAA', reviewedAt: day(4), labelComment: 'from bundle',
        name: 'Bundle name', workspaceFolder: 'D:\\other', subjectId: 'B-9', timepoint: 'post-op', filmDate: '2020-05-06',
        note: 'bundle note', clinical: { age: 99 }, labelFile: 'exporter.label.json',
      },
    }),
    entryFor('new2', { hash: HASH_C, record: labelRecord(day(8), IMAGE_3, 'other'), study: { labelComment: 'study comment' } }),
    entryFor('new3', { film: false, hash: null, study: { reviewedAt: day(7) } }),
  ];
  const plan = planOf(entries, {
    studies: [demo, mine, other], localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10)) },
  });
  // What Task 10's confirm hands applyImport for the merge: its patch, built from the item.
  const patch = {
    ...plan.merge[0].studyPatch, geometry: GEOMETRY, measurements: MEASUREMENTS, qc: { framing: { whole: true } },
    reviewedAt: day(4), labelComment: 'merged comment', flags: ['cement'], labelFile: 'mine.label.json',
  };
  return { demo, mine, other, studies: [demo, mine, other], plan, patch, merged: new Map([['SP-1000', patch]]) };
}

test('applyImport appends adds, applies each merge\'s patch as Task 10 built it, never mutates its input', () => {
  const { demo, mine, other, studies, plan, patch, merged } = applyFixture();
  assert.equal(plan.merge.length, 1);
  assert.equal(plan.merge[0].base, 'bundle');
  assert.equal(plan.add.length, 3);
  deepFreeze(studies);
  deepFreeze(plan);
  const snapshot = structuredClone({ studies, plan });

  const result = applyImport(studies, plan, null, merged);

  assert.deepEqual({ studies, plan }, snapshot, 'neither input changed');
  assert.notEqual(result, studies);
  assert.equal(result.length, 6);
  assert.equal(result[0], demo, 'an untouched study keeps its reference');
  assert.equal(result[2], other);

  const updated = result[1];
  assert.notEqual(updated, mine, 'a merge is a new object');
  assert.deepEqual(updated, { ...mine, ...patch }, 'the local study with the patch over it, nothing else');
  for (const key of ['id', 'filePath', 'addedAt', 'name', 'workspaceFolder', 'subjectId', 'timepoint', 'filmDate', 'note', 'clinical', 'source', 'fileName']) {
    assert.deepEqual(updated[key], mine[key], `${key} stays the local study's`);
  }
  assert.equal(updated.predictionId, 'p-upd', 'a bundle base carries the bundle\'s stored result');
  assert.equal(updated.view, 'Supine lateral');
  assert.equal(updated.anteriorSide, 'left');
  assert.equal(updated.thumbnail, 'data:image/png;base64,AAAA');
  assert.equal(updated.labelFile, 'mine.label.json', 'the local label name, not the exporter\'s');
  assert.deepEqual(Object.keys(updated).sort(), Object.keys(mine).sort(), 'no field added or dropped');
  assert.ok(Object.keys(updated).filter(key => !isDeepStrictEqual(updated[key], mine[key])).every(key => Object.hasOwn(patch, key)),
    'nothing outside the patch changed');

  const [one, two, three] = result.slice(3);
  assert.deepEqual([one.id, two.id, three.id], ['SP-1002', 'SP-1003', 'SP-1004'], 'adds follow the library, in manifest order');
  assert.equal(one.source, 'real');
  assert.equal(one.filePath, 'C:\\bundle\\new1\\film\\new1.png');
  assert.equal(one.labelFile, 'new1.label.json');
  assert.equal(one.labelComment, 'from the record', 'no copy on the study: the record\'s comment, trimmed');
  assert.equal(one.addedAt, day(5), 'addedAt is kept');
  assert.equal(one.name, 'First', 'every other field comes from the bundle');
  assert.equal(one.region, 'lumbar');
  assert.equal(two.labelComment, 'study comment', 'the study.json copy wins over the record');
  assert.equal(three.filePath, null, 'a film that was not exported leaves no path');
  assert.equal(three.labelFile, null, 'no record, no label file, whatever study.json said');
  assert.equal(three.labelComment, null);
  assert.equal(three.reviewedAt, day(7));
});

test('applyImport gates adds by placedIds and merges by merged only (PB4, PB5)', () => {
  const { demo, mine, other, studies, plan, merged } = applyFixture();

  const some = applyImport(studies, plan, ['SP-1003'], new Map());
  assert.deepEqual(some.map(study => study.id), ['SP-0030', 'SP-1000', 'SP-1001', 'SP-1003']);
  assert.equal(some[1], mine, 'a merge with no patch in merged leaves the study as it was');

  const mergeOnly = applyImport(studies, plan, [], merged);
  assert.equal(mergeOnly.length, 3);
  assert.notEqual(mergeOnly[1], mine);
  assert.equal(mergeOnly[1].view, 'Supine lateral', 'a merge in merged is applied whatever was placed');

  const placedOnly = applyImport(studies, plan, new Set(['SP-1000']), new Map());
  assert.equal(placedOnly[1], mine, 'a placed action alone applies no merge: only its patch does');

  const none = applyImport(studies, plan, [], new Map());
  assert.deepEqual(none, studies);
  assert.equal(none[0], demo);
  assert.equal(none[1], mine);
  assert.equal(none[2], other);
  assert.notEqual(none, studies, 'still a new list');

  assert.equal(applyImport(studies, plan, undefined, merged).length, 6, 'every add by default');
  const noMap = applyImport(studies, plan, null);
  assert.equal(noMap.length, 6);
  assert.equal(noMap[1], mine, 'no merged map: no merge is applied');
});

test('a bundle base takes the bundle\'s view when it names one, and keeps the local one when it is Unknown', () => {
  const run = (bundleView, localView) => {
    const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12)), prediction: true, study: { view: bundleView } });
    const [item] = planOf([entry], withLocal('SP-1000', HASH_A, localRecord(day(10)), { view: localView })).merge;
    assert.equal(item.base, 'bundle');
    return { patch: Object.hasOwn(item.studyPatch, 'view') ? item.studyPatch.view : 'kept', carrier: item.carrier.view };
  };
  assert.deepEqual(run(null, 'Supine lateral'), { patch: 'kept', carrier: 'Supine lateral' }, 'an Unknown view in the bundle keeps the local one');
  assert.deepEqual(run(null, null), { patch: 'kept', carrier: null }, 'both Unknown: still Unknown');
  assert.deepEqual(run('Flexion lateral', 'Supine lateral'), { patch: 'Flexion lateral', carrier: 'Flexion lateral' }, 'a named view replaces the local one');
  assert.deepEqual(run('Flexion lateral', null), { patch: 'Flexion lateral', carrier: 'Flexion lateral' }, 'and fills an Unknown one');
});

test('applyImport of an empty plan, or one for a library that changed, applies what still applies', () => {
  const library = [local('SP-1000')];
  assert.deepEqual(applyImport(library, { add: [], merge: [], flag: [], skip: [], actions: [] }), library);
  assert.deepEqual(applyImport([], { add: [], merge: [], flag: [], skip: [], actions: [] }), []);
  const entry = entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs') });
  const plan = planOf([entry], withLocal('SP-1000', HASH_A, MISSING));
  assert.equal(plan.merge.length, 1);
  assert.deepEqual(applyImport([], plan, null, new Map([['SP-1000', { labelComment: 'theirs' }]])), [], 'a merge whose study is gone patches nothing');
});

// ---------- the texts ----------

test('importPromptText reads as ruling P8 writes it', () => {
  const tail = ' The films stay in this folder, so keep it where it is.';
  const plan = { add: Array(10), merge: Array(2), flag: [], skip: Array(3), conflicts: 0 };
  assert.equal(
    importPromptText(plan, 'C:\\Users\\me\\Exports\\spine-contour-export-2026-10-15-1432'),
    `Import from spine-contour-export-2026-10-15-1432: 2 to merge \u00b7 10 to add \u00b7 3 to skip.${tail}`,
  );
  assert.equal(importPromptText(plan, '/home/me/bundles/b1/'), `Import from b1: 2 to merge \u00b7 10 to add \u00b7 3 to skip.${tail}`,
    'any separator, a trailing one ignored');
  assert.equal(importPromptText({ add: [], merge: [1], flag: [], skip: [], conflicts: 1 }, 'b'), 'Import from b: 1 to merge (1 conflict).',
    'one conflict; nothing to add, so no folder sentence');
  assert.equal(importPromptText({ add: [1], merge: [], flag: [], skip: [1], conflicts: 0 }, 'b'), `Import from b: 1 to add \u00b7 1 to skip.${tail}`,
    'a clause only when its count is above 0; the counts take no plural');
});

test('importPromptText: merges with their conflicts, then flags only, adds and skips, and the keep-the-folder sentence', () => {
  assert.equal(importPromptText({ add: [], merge: Array(384), flag: Array(94), skip: [], conflicts: 0 }, 'G:/x/478 annotated'),
    'Import from 478 annotated: 384 to merge · 94 flags only.');
  assert.equal(importPromptText({ add: Array(2), merge: Array(1), flag: [], skip: Array(3), conflicts: 2 }, 'b'),
    'Import from b: 1 to merge (2 conflicts) · 2 to add · 3 to skip. The films stay in this folder, so keep it where it is.');
});

test('importMessage names what was imported, merged and skipped, grouping the skips by reason', () => {
  const skipped = [
    { fileName: 'a.png', reason: ALREADY },
    { fileName: 'm.png', reason: 'malformed' },
    { fileName: 'c.png', reason: 'being edited' },
    { fileName: 'b.png', reason: ALREADY },
  ];
  assert.equal(
    importMessage({ added: 10, merged: 2, skipped: skipped.filter(s => s.reason !== 'malformed'), withoutFilm: [], stoppedAt: null }),
    'Imported 10 studies, merged 2, skipped 3 (already in the library: a.png, b.png; being edited: c.png)',
  );
  assert.equal(
    importMessage({ added: 1, merged: 0, skipped, withoutFilm: [], stoppedAt: null }),
    'Imported 1 study, merged 0, skipped 4 (already in the library: a.png, b.png; being edited: c.png; malformed: m.png)',
    'the reasons keep their order whatever order the skips came in; study is singular at 1',
  );
  assert.equal(importMessage({ added: 0, merged: 0, skipped: [], withoutFilm: [], stoppedAt: null }), 'Imported 0 studies, merged 0, skipped 0');
  assert.equal(
    importMessage({ added: 2, merged: 1, skipped: [{ fileName: 'm.png', reason: 'malformed' }], withoutFilm: [], stoppedAt: null }),
    'Imported 2 studies, merged 1, skipped 1 (malformed: m.png)',
    'a reason with no names is left out',
  );
  assert.equal(
    importMessage({ added: 0, merged: 0, skipped: [
      { fileName: 'g.png', reason: 'its saved segmentation is missing' }, { fileName: 'f.png', reason: 'hand levels outside the image' },
      { fileName: 'm.png', reason: 'malformed' }, { fileName: 'd.png', reason: 'annotation file damaged' },
    ] }),
    'Imported 0 studies, merged 0, skipped 4 (annotation file damaged: d.png; hand levels outside the image: f.png; '
      + 'its saved segmentation is missing: g.png; malformed: m.png)',
    'the new reasons come before malformed (P9, P14, P16)',
  );
});

test('importMessage appends the films that came without a film and where an import stopped', () => {
  assert.equal(
    importMessage({ added: 3, merged: 0, skipped: [], withoutFilm: ['x.png', 'y.png'], stoppedAt: null }),
    'Imported 3 studies, merged 0, skipped 0 \u00b7 2 without film (x.png, y.png)',
  );
  assert.equal(
    importMessage({ added: 3, merged: 1, skipped: [{ fileName: 'a.png', reason: ALREADY }], withoutFilm: ['x.png'], stoppedAt: null }),
    'Imported 3 studies, merged 1, skipped 1 (already in the library: a.png) \u00b7 1 without film (x.png)',
  );
  assert.equal(
    importMessage({
      added: 2, merged: 0, skipped: [], withoutFilm: [],
      stoppedAt: { fileName: 'z.png', message: 'The sidecar for z could not be copied.' },
    }),
    'Imported 2 studies, merged 0, skipped 0 \u00b7 stopped at z.png: The sidecar for z could not be copied. Import the bundle again to continue.',
  );
  assert.equal(
    importMessage({
      added: 1, merged: 1, skipped: [{ fileName: 'm.png', reason: 'malformed' }], withoutFilm: ['x.png'],
      stoppedAt: { fileName: 'z.png', message: 'Disk full.' },
    }),
    'Imported 1 study, merged 1, skipped 1 (malformed: m.png) \u00b7 1 without film (x.png) \u00b7 stopped at z.png: Disk full. Import the bundle again to continue.',
  );
});

test('importMessage reads absent lists as empty and still names a reason it does not know', () => {
  assert.equal(importMessage({ added: 1, merged: 2 }), 'Imported 1 study, merged 2, skipped 0');
  assert.equal(
    importMessage({ added: 0, merged: 0, skipped: [{ fileName: 'q.png', reason: 'something new' }] }),
    'Imported 0 studies, merged 0, skipped 1 (something new: q.png)',
  );
});

test('importMessage: the merged, flagged and back-in-To-Review counts, then the not-merged and without-levels films', () => {
  assert.equal(importMessage({ added: 0, merged: 384, flagged: 94, unreviewed: 45, skipped: [] }),
    'Imported 0 studies, merged 384, flagged 94, skipped 0 · 45 back in To Review');
  assert.equal(importMessage({ added: 0, merged: 1, skipped: [],
    notMerged: [{ id: 'SP-1000', fileName: 'a.dcm', reason: 'changed during the import' }],
    bundleLevelsRefused: [{ fileName: 'b.dcm', reason: 'outside the image' }] }),
  'Imported 0 studies, merged 1, skipped 0 · 1 not merged: a.dcm (changed during the import) · 1 without the bundle\'s levels: b.dcm (outside the image)');
});

test('importMessage names the conflicts the choice settled, five films not merged and every film without the bundle\'s levels', () => {
  const head = 'Imported 0 studies, merged 3, skipped 0';
  assert.equal(importMessage({ added: 0, merged: 3, conflicts: 2, skipped: [] }), `${head} \u00b7 2 conflicts settled: kept the newer level`, 'newer by default');
  assert.equal(importMessage({ added: 0, merged: 3, conflicts: 1, choice: 'library' }), `${head} \u00b7 1 conflict settled: kept this library's`);
  assert.equal(importMessage({ added: 0, merged: 3, conflicts: 4, choice: 'bundle' }), `${head} \u00b7 4 conflicts settled: kept the bundle's`);
  assert.equal(importMessage({ added: 0, merged: 3, conflicts: 0, choice: 'bundle' }), head, 'none: no clause');

  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => ({ fileName: `${name}.png`, reason: 'it could not be merged' }));
  assert.equal(importMessage({ added: 0, merged: 3, notMerged: six }),
    `${head} \u00b7 6 not merged: ${six.slice(0, 5).map(film => `${film.fileName} (it could not be merged)`).join(', ')}, \u2026`);
  // (The ruling that reverses the five-name cap for this clause) Every film whose bundle levels were refused is named, as
  // the skips are: the person has to redo or check each of them.
  const refused = six.map(film => ({ fileName: film.fileName, reason: 'its annotation file is damaged' }));
  assert.equal(importMessage({ added: 0, merged: 3, bundleLevelsRefused: refused }),
    `${head} \u00b7 6 without the bundle's levels: ${refused.map(film => `${film.fileName} (its annotation file is damaged)`).join(', ')}`);

  assert.equal(importMessage({
    added: 1, merged: 2, flagged: 1, unreviewed: 1, conflicts: 1, notMerged: [six[0]], bundleLevelsRefused: [refused[1]],
    recordsFailed: 1, skipped: [{ fileName: 'm.png', reason: 'malformed' }], withoutFilm: ['x.png'], stoppedAt: { fileName: 'z.png', message: 'Disk full.' },
  }), 'Imported 1 study, merged 2, flagged 1, skipped 1 (malformed: m.png) \u00b7 1 back in To Review \u00b7 1 conflict settled: kept the newer level'
    + ' \u00b7 1 not merged: a.png (it could not be merged) \u00b7 1 without the bundle\'s levels: b.png (its annotation file is damaged)'
    + ' \u00b7 1 without film (x.png) \u00b7 the annotation file could not be updated for 1 film'
    + ' \u00b7 stopped at z.png: Disk full. Import the bundle again to continue.', 'every clause in its place');
});

test('nothingToImportMessage names the skip reasons without parentheses', () => {
  const skip = [
    { fileName: 'a.png', reason: ALREADY },
    { fileName: 'c.png', reason: 'being edited' },
    { fileName: 'b.png', reason: ALREADY },
    { fileName: 'm.png', reason: 'malformed' },
  ];
  assert.equal(
    nothingToImportMessage({ add: [], update: [], skip: skip.slice(0, 3), actions: [] }),
    'Nothing to import: already in the library: a.png, b.png; being edited: c.png',
  );
  assert.equal(
    nothingToImportMessage({ add: [], update: [], skip, actions: [] }),
    'Nothing to import: already in the library: a.png, b.png; being edited: c.png; malformed: m.png',
  );
  assert.equal(nothingToImportMessage({ add: [], update: [], skip: [], actions: [] }), 'Nothing to import', 'an empty bundle has no reasons to give');
});

test('nothingToImportMessage names every film whose bundle levels were refused', () => {
  assert.equal(nothingToImportMessage({ add: [], merge: [], flag: [], skip: [{ fileName: 'a.dcm', reason: 'already in the library' }],
    bundleLevelsRefused: [{ fileName: 'a.dcm', reason: 'outside the image' }] }),
  'Nothing to import: already in the library: a.dcm · 1 without the bundle\'s levels: a.dcm (outside the image)');
  const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(name => ({ fileName: `${name}.dcm`, reason: 'outside the image' }));
  assert.equal(nothingToImportMessage({ add: [], merge: [], flag: [], skip: seven.map(film => ({ fileName: film.fileName, reason: ALREADY })), bundleLevelsRefused: seven }),
    `Nothing to import: already in the library: ${seven.map(film => film.fileName).join(', ')} · 7 without the bundle's levels: `
    + seven.map(film => `${film.fileName} (outside the image)`).join(', '), 'uncapped, as the skips are');
});

// ---------- flags (study-flags spec 4.7, FL8, FL22) ----------

const flagged = (flags, over = {}) => withLocal('SP-1000', HASH_A, localRecord(day(5)), { flags, ...over });

test('planImport: a matched film the bundle changes only by its flags is flagged, not skipped', () => {
  const run = (entry, facts = flagged(['Hardware'])) => planOf([entry], facts);
  const older = labelRecord(day(3));

  const gains = run(entryFor('film', { hash: HASH_A, record: older, study: { flags: ['hardware', 'cement'] } }));
  assert.deepEqual(gains.flag.map(item => item.id), ['SP-1000']);
  assert.equal(gains.flag[0].entry.study.fileName, 'film.png');
  assert.deepEqual([gains.skip, gains.merge, gains.actions, gains.add], [[], [], [], []]);

  const nothing = run(entryFor('film', { hash: HASH_A, record: older, study: { flags: ['hardware'] } }));
  assert.deepEqual(nothing.flag, []);
  assert.deepEqual(nothing.skip, [{ fileName: 'film.png', reason: ALREADY }]);

  const fromRecord = run(entryFor('film', { hash: HASH_A, record: { ...older, flags: ['cement'] } }));
  assert.deepEqual(fromRecord.flag.map(item => item.id), ['SP-1000'], 'the record is the fallback');
  assert.deepEqual(fromRecord.skip, []);

  const noFlags = run(entryFor('film', { hash: HASH_A, record: older }));
  assert.deepEqual(noFlags.flag, []);
  assert.deepEqual(noFlags.skip.map(item => item.reason), [ALREADY], 'a bundle with no flags brings none');

  const unticked = run(entryFor('film', { hash: HASH_A, record: older, study: { flags: ['cement'] } }), { ...flagged(['Hardware']), options: { flags: false } });
  assert.deepEqual(unticked.flag, [], 'Flags unticked');
  assert.deepEqual(unticked.skip.map(item => item.reason), [ALREADY]);
});

test('planImport: a film with unsaved edits, a malformed entry and a losing duplicate bring no flags', () => {
  const facts = flagged(['Hardware']);
  const older = labelRecord(day(3));
  const gains = (dir, opts = {}) => entryFor(dir, { hash: HASH_A, record: older, study: { flags: ['cement'] }, ...opts });

  const inEdit = planOf([gains('film')], { ...facts, unsaved: new Set(['SP-1000']) });
  assert.deepEqual(inEdit.flag, []);
  assert.deepEqual(inEdit.skip.map(item => item.reason), ['being edited']);

  const bad = planOf([gains('film', { problems: ['study.json is damaged'] })], facts);
  assert.deepEqual(bad.flag, []);
  assert.deepEqual(bad.skip.map(item => item.reason), ['malformed']);

  const winner = gains('first', { record: labelRecord(day(4)), study: { flags: ['one'] } });
  const loser = gains('second', { study: { flags: ['two'] } });
  const duplicates = planOf([loser, winner], facts);
  assert.deepEqual(duplicates.flag.map(item => item.entry.dir), ['first'], 'only the winning entry brings flags');
  assert.deepEqual(duplicates.skip, [{ fileName: 'second.png', reason: ALREADY }]);
});

test('applyImport merges flags and never removes one', () => {
  const mine = local('SP-1000', { flags: ['Hardware', 'OLIF outcomes'], labelFile: 'mine.label.json' });
  const studies = [mine];
  const facts = { studies, localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10)) } };
  const patchOf = plan => new Map(plan.merge.map(item => [item.id, { flags: item.flags }]));

  const merge = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), study: { flags: ['cement', 'hardware'] } })], facts);
  assert.equal(merge.merge.length, 1);
  assert.deepEqual(merge.merge[0].flags, ['Hardware', 'OLIF outcomes', 'cement'], 'a merge carries the merged flags');
  assert.deepEqual(applyImport(studies, merge, null, patchOf(merge))[0].flags, ['Hardware', 'OLIF outcomes', 'cement']);
  const unticked = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), study: { flags: ['cement'] } })],
    { ...facts, options: { flags: false } });
  assert.deepEqual(unticked.merge[0].flags, ['Hardware', 'OLIF outcomes'], 'Flags unticked: the local flags');

  const add = planOf([entryFor('fresh', { hash: HASH_B, study: { flags: ['cement', 'Hardware'] } })], { studies });
  assert.deepEqual(applyImport(studies, add)[1].flags, ['cement', 'Hardware'], 'an add takes the entry\'s flags');

  const flagOnly = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(3)), study: { flags: ['cement'], name: 'Theirs' } })], facts);
  assert.equal(flagOnly.flag.length, 1);
  deepFreeze(studies);
  const patched = applyImport(studies, flagOnly)[0];
  assert.notEqual(patched, mine, 'a new object');
  assert.deepEqual(patched.flags, ['Hardware', 'OLIF outcomes', 'cement']);
  assert.deepEqual({ ...patched, flags: null }, { ...mine, flags: null }, 'only flags changed');

  const bare = { ...local('SP-1000') };
  delete bare.flags;
  const bareFacts = { studies: [bare], localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10)) } };
  const bareFlagItem = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(3)), study: { flags: ['cement'] } })], bareFacts);
  assert.equal(bareFlagItem.flag.length, 1);
  assert.deepEqual(applyImport(bareFacts.studies, bareFlagItem)[0].flags, ['cement'], 'a flag item onto a study with no flags key takes the entry\'s');
  const bareMerge = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), study: { flags: ['cement'] } })], bareFacts);
  assert.equal(bareMerge.merge.length, 1);
  assert.deepEqual(bareMerge.merge[0].flags, ['cement'], 'a merge onto a study with no flags key takes the entry\'s');

  const unplaced = applyImport(studies, { ...merge, add: [], flag: flagOnly.flag }, [], new Map());
  assert.deepEqual(unplaced[0].flags, ['Hardware', 'OLIF outcomes', 'cement'], 'a flag item needs no placement');
  assert.equal(applyImport(studies, merge, [], new Map())[0], mine, 'a merge with no patch is not applied');
});

// (2026-11-16, ruling 18; the final review) An incoming flag the library already uses takes the library's spelling, for
// an add as for a merge or a flag item, so an import never leaves two spellings of one flag (FL12's rule).
test('applyImport gives an incoming flag the library\'s spelling', () => {
  const mine = local('SP-1000', { flags: ['OLIF outcomes'], labelFile: 'mine.label.json' });
  const other = local('SP-1001', { fileName: 'other.png', flags: ['hardware'] });
  const studies = [mine, other];
  const facts = { studies, localHashes: { 'SP-1000': HASH_A }, localRecords: { 'SP-1000': localRecord(day(10)) } };

  const add = planOf([entryFor('fresh', { hash: HASH_B, study: { flags: ['Hardware', 'new one'] } })], { studies });
  assert.equal(add.add.length, 1);
  assert.deepEqual(applyImport(studies, add).at(-1).flags, ['hardware', 'new one'], 'an add takes the library\'s spelling');

  const merge = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(12), IMAGE_1, 'theirs'), study: { flags: ['HARDWARE', 'cement'] } })], facts);
  assert.equal(merge.merge.length, 1);
  assert.deepEqual(merge.merge[0].flags, ['OLIF outcomes', 'hardware', 'cement'], 'a merge too');

  const flagItem = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(3)), study: { flags: ['Hardware'] } })], facts);
  assert.equal(flagItem.flag.length, 1);
  assert.deepEqual(applyImport(studies, flagItem)[0].flags, ['OLIF outcomes', 'hardware'], 'and a flag item');

  const fresh = planOf([entryFor('fresh', { hash: HASH_B, study: { flags: ['Cement'] } })], { studies });
  assert.deepEqual(applyImport(studies, fresh).at(-1).flags, ['Cement'], 'no match: the bundle\'s spelling is kept');

  const ownSpelling = [local('SP-1000', { flags: ['HARDWARE'], labelFile: 'mine.label.json' }), other,
    local('SP-1002', { fileName: 'third.png', flags: ['hardware'] })];
  const own = planOf([entryFor('film', { hash: HASH_A, record: labelRecord(day(3)), study: { flags: ['Hardware', 'cement'] } })],
    { ...facts, studies: ownSpelling });
  assert.deepEqual(applyImport(ownSpelling, own)[0].flags, ['HARDWARE', 'cement'], 'a local film keeps its own spelling');
});

test('importPromptText and importMessage name the flagged films only when there are some', () => {
  const tail = 'The films stay in this folder, so keep it where it is.';
  assert.equal(
    importPromptText({ add: [1], merge: [], flag: [1, 2], skip: [1, 2, 3], conflicts: 0 }, 'b'),
    `Import from b: 2 flags only \u00b7 1 to add \u00b7 3 to skip. ${tail}`,
  );
  assert.equal(
    importPromptText({ add: [1], merge: [], flag: [], skip: [1, 2, 3], conflicts: 0 }, 'b'),
    `Import from b: 1 to add \u00b7 3 to skip. ${tail}`,
  );
  assert.equal(importMessage({ added: 1, merged: 0, flagged: 2, skipped: [] }), 'Imported 1 study, merged 0, flagged 2, skipped 0');
  assert.equal(importMessage({ added: 1, merged: 0, skipped: [] }), 'Imported 1 study, merged 0, skipped 0');
});

test('importMessage says when an annotation file could not take its flags, before the stopped-at clause', () => {
  const base = { added: 0, merged: 1, flagged: 2, skipped: [] };
  const head = 'Imported 0 studies, merged 1, flagged 2, skipped 0';
  // (Final review FW-12) The file is named as the rest of the toast names it.
  assert.equal(importMessage({ ...base, recordsFailed: 1 }), `${head} \u00b7 the annotation file could not be updated for 1 film`);
  assert.equal(importMessage({ ...base, recordsFailed: 3 }), `${head} \u00b7 the annotation file could not be updated for 3 films`);
  assert.equal(importMessage({ ...base, recordsFailed: 0 }), head);
  assert.equal(importMessage(base), head);
  assert.equal(
    importMessage({ ...base, recordsFailed: 2, stoppedAt: { fileName: 'x.png', message: 'Disk full.' } }),
    `${head} \u00b7 the annotation file could not be updated for 2 films \u00b7 stopped at x.png: Disk full. Import the bundle again to continue.`,
  );
});
