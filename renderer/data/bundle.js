// The annotation bundle's planner (spec 2026-10-15-annotation-bundle-export-import-design.md; plan Tasks 1 and 4): the
// names of a bundle's folders, the plan of which studies an export writes where, and the plan of which studies an
// import adds, merges, flags and skips. (Plan 2026-12-12 Task 9, design §4.8) A film the library already holds is
// merged by the hand-work rule (hand-merge.js), never replaced whole. Pure: no DOM, no store, no I/O, and nothing here
// mutates the records it is given. The main process does the reading, hashing and writing; the screen hands this
// module what it read and applies what it returns.
//
// An export is a folder, `spine-contour-export-YYYY-MM-DD-HHMM`, holding one subfolder per real study (its film, its
// sidecar, its label record) and a manifest. Every name below is a file or folder name the main process accepts, and
// a clash is settled the way Windows and macOS file names are compared: ignoring case.

import { STORE_VERSION, nextId, validate } from './persistence.js';
import { labelFileName, normalizeComment, recordFlags } from './label-record.js';
import { cleanFlags, mergeFlags, flagsInUse, librarySpelling } from './flags.js';
import { fileStem, lastSegment, safeStem } from './labels.js';
import {
  recordProblem, handLevels, withHeadOrigins, mergeLevels, handShown, projectMerged, frameFits, reviewMoves, combineHand,
  mergeComment,
} from './hand-merge.js';
import { hasModelResult, hasStoredImage, isHandPlaced } from './predictions.js';
import { isReviewed } from './status.js';
import { studyRegion, requestedRegion } from './cervical.js';
import { projectionRegion } from './level-projection.js';
import { LEVEL_CODES, kindOf, sameGeometry } from './levels.js';

export const BUNDLE_SCHEMA = 'spinecontour.bundle/1';

const SHA256_HEX = /^[a-f0-9]{64}$/;

const isHash = value => typeof value === 'string' && SHA256_HEX.test(value);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The names a set of file names compares by: lower case, as Windows and macOS compare them.
const lowerCased = names => new Set([...(names ?? [])].map(name => String(name).toLowerCase()));

// `base`, or `base-2`, `base-3`, ... when `used` (a Set of lower-cased names) already holds it. The first free suffix
// wins: a gap left by a name taken out of order is not filled. The caller adds the name it chooses to `used`.
function clashFree(base, used) {
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base}-${n}`;
  return name;
}

const pad = (value, width = 2) => String(value).padStart(width, '0');

/**
 * 'spine-contour-export-2026-10-15-1432' for 14:32 on 15 October 2026 in local time (the person's clock, not UTC),
 * suffixed '-2', '-3', ... when `taken` (the names already in the chosen parent folder; none by default) holds it.
 */
export function bundleFolderName(now, taken = []) {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  return clashFree(`spine-contour-export-${date}-${time}`, lowerCased(taken));
}

// A study folder's name before any clash: the film's stem made safe (safeStem), without the trailing dots and spaces
// Windows cannot keep on a folder name (ruling S10), and `film` when nothing is left.
function folderBase(stem) {
  const base = safeStem(stem).replace(/[. ]+$/, '');
  return base === '' ? 'film' : base;
}

/** A study's folder inside the bundle: its film's stem made safe (safeStem), suffixed '-2', '-3', ... on a clash. */
export function studyFolderName(stem, taken = []) {
  return clashFree(folderBase(stem), lowerCased(taken));
}

/**
 * The digest of the film this study was read from, or null: the calibration's `source_sha256`, else the geometry's
 * (the two name the same bytes). Only a 64-character lower-case hex string counts, so a damaged value neither
 * matches a film nor hides the other source's good one.
 */
export function localFilmHash(study) {
  for (const digest of [study?.calibration?.source_sha256, study?.geometry?.source_sha256]) {
    if (isHash(digest)) return digest;
  }
  return null;
}

// The two names in the bundle's root that no study folder may take: the manifest and the temporary file it is written
// through (an atomic write renames `manifest.json.tmp` over `manifest.json`).
const ROOT_FILES = ['manifest.json', 'manifest.json.tmp'];

/**
 * What an export writes. `studies` is the library; a demo study (not `source: 'real'`) has no film and is left out.
 * Each entry, in the order given:
 *   dir               the study's subfolder in the bundle, clash-free among the entries and the root files
 *   sourceId          the library id it came from (the manifest records it; an import assigns a new one)
 *   fileName          the film's file name
 *   filePath          where the film is read from now; the bundle itself never records it
 *   study             the record with `filePath: null` and every other field as given (a copy: nothing is mutated)
 *   labelFile         the name of the study's label record in userData/labels, or null
 *   calibrationDigest the film digest the calibration was made on, or null (anything but 64 lower-case hex is null:
 *                     one damaged digest must not block a whole export, ruling S13)
 * `name` is the bundle's folder name, clash-free among `takenFolderNames` (the chosen parent folder's contents).
 */
export function planExport(studies, now, takenFolderNames = []) {
  const used = lowerCased(ROOT_FILES);
  const entries = [];
  for (const study of studies ?? []) {
    if (study?.source !== 'real') continue;
    const dir = clashFree(folderBase(fileStem(study.fileName ?? '')), used);
    used.add(dir.toLowerCase());
    const digest = study.calibration?.source_sha256;
    entries.push({
      dir,
      sourceId: study.id,
      fileName: study.fileName,
      filePath: study.filePath,
      study: { ...study, filePath: null },
      labelFile: typeof study.labelFile === 'string' && study.labelFile !== '' ? study.labelFile : null,
      calibrationDigest: isHash(digest) ? digest : null,
    });
  }
  return { name: bundleFolderName(now, takenFolderNames), entries };
}

const plural = (count, one, many) => (count === 1 ? one : many);

/**
 * The toast an export ends with: what was written and where, then, only when non-zero, the films that were not
 * found (left out of the bundle) and the files that could not be read. `filmsMissing` and `notRead` list names;
 * `notRead` holds sidecars, label records and calibration references (`<file name> sidecar`, the record's own name,
 * `<file name> calibration`), so its clause says files (ruling S40).
 */
export function exportMessage({ path, written, filmsMissing = [], notRead = [] }) {
  const parts = [`Exported ${written} ${plural(written, 'study', 'studies')} to ${path}`];
  if (filmsMissing.length > 0) {
    const n = filmsMissing.length;
    parts.push(`${n} ${plural(n, 'film was', 'films were')} not found and ${plural(n, 'was', 'were')} left out (${filmsMissing.join(', ')})`);
  }
  if (notRead.length > 0) {
    const n = notRead.length;
    parts.push(`${n} ${plural(n, 'file', 'files')} could not be read (${notRead.join(', ')})`);
  }
  return parts.join(' · ');
}

// ---------- import ----------

// The reasons an entry is skipped, in the order a toast names them.
const ALREADY_IN_LIBRARY = 'already in the library';
const BEING_EDITED = 'being edited';
const RECORD_DAMAGED = 'annotation file damaged';
const OUTSIDE_IMAGE = 'hand levels outside the image';
const SEGMENTATION_MISSING = 'its saved segmentation is missing';
const SEGMENTATION_UNREAD = 'its saved segmentation could not be read';
const MALFORMED = 'malformed';
const SKIP_REASONS = [ALREADY_IN_LIBRARY, BEING_EDITED, RECORD_DAMAGED, OUTSIDE_IMAGE, SEGMENTATION_MISSING, SEGMENTATION_UNREAD, MALFORMED];

// (HW25, P22) Why a matched film takes none of the bundle's levels.
const BUNDLE_OUTSIDE = 'outside the image';
const BUNDLE_DAMAGED = 'its annotation file is damaged';

// The only names placeImport (bundle-io.js) accepts for a study's sidecar and calibration inside the bundle.
const PREDICTION_FILE = 'prediction.json';
const CALIBRATION_FILE = 'calibration.json';

/**
 * (Plan 2026-12-12 Task 9; design §3) The import prompt's options: `levels` takes the bundle's hand-edited levels,
 * `marks` its review marks, `comments` its comments, `flags` its flags; `models` makes the bundle's stored result the
 * base wherever its film shows one (replacing this library's; planMatched: a film placed by hand shows none);
 * `conflict` settles a level edited on both sides: `'newer'`,
 * `'library'` (this library's, P21) or `'bundle'`.
 */
export const DEFAULT_IMPORT_OPTIONS = Object.freeze({ levels: true, marks: true, comments: true, flags: true, models: false, conflict: 'newer' });

// When the record was saved, as a time, or null when it has no `saved_at` or it does not parse (PB8: unparseable counts
// as absent). Date.parse is handed strings only: it would read a number as a year.
function savedAt(record) {
  const saved = record?.saved_at;
  const time = typeof saved === 'string' ? Date.parse(saved) : Number.NaN;
  return Number.isNaN(time) ? null : time;
}

// (P15) Whether the bundle's record is the newer: both times parse and the bundle's is strictly later.
function bundleSavedLater(bundleRecord, localRecord) {
  const incoming = savedAt(bundleRecord);
  const existing = savedAt(localRecord);
  return incoming !== null && existing !== null && incoming > existing;
}

// The entry's study as `load-studies` would accept it: the record validate normalizes (ruling S7), or null when the
// entry cannot be trusted. An entry with problems is never trusted (nothing of it is used), and a study.json that
// validate rejects, the checks load-studies applies, is malformed (spec §5.4's first row).
function trustedStudy(entry) {
  if (!isObject(entry) || entry.problems?.length > 0 || !isObject(entry.study)) return null;
  try {
    return validate({ version: STORE_VERSION, studies: [entry.study] })[0];
  } catch (_error) {
    return null;
  }
}

// The local real study the entry's film is, or null (spec §5.3). Local studies are searched in library order and the
// first match is the study: two copies of one film in the library are not told apart. File name alone never matches.
// A bundle film hash matches a local study whose hash is the same 64-hex digest, so null never equals null. With no
// film hash (the film was not exported) the digest of the film its result or calibration was made on stands in for it
// (ruling S20: localFilmHash of the entry's study, the same digest the local side matches on), so a segmented or
// calibrated study whose film was left out still finds its local copy. Failing that, the entry's record carries the
// stored image's hash, which matches the same hash in the record of a local study of the same file name. An entry with
// none of these matches nothing: file name alone never does.
function findLocal(entry, study, locals, localHashes, localRecords) {
  const withHash = hash => locals.find(local => localHashes?.[local.id] === hash) ?? null;
  const filmHash = entry.manifest?.film_sha256;
  if (isHash(filmHash)) return withHash(filmHash);
  const resultHash = localFilmHash(study);
  const byResult = resultHash === null ? null : withHash(resultHash);
  if (byResult !== null) return byResult;
  const imageHash = entry.record?.image?.sha256;
  if (!isHash(imageHash)) return null;
  return locals.find(local => local.fileName === study.fileName && localRecords?.[local.id]?.record?.image?.sha256 === imageHash) ?? null;
}

// Of two entries on one local study, whether `a` is the one to apply (ruling S18): an entry with a record before one
// without, then the later-saved (an unparseable time is the earliest), and on a tie the earlier in manifest order (the
// caller holds the earlier as `b`, and a tie is not outranking).
function outranks(a, b) {
  const aHasRecord = isObject(a.record);
  if (aHasRecord !== isObject(b.record)) return aHasRecord;
  return (savedAt(a.record) ?? -Infinity) > (savedAt(b.record) ?? -Infinity);
}

// (2026-11-16, study flags FL22) The flags an entry carries: its study's, else its label record's, the way `commentOf`
// falls back to the record. Cleaned by the flag rules; an entry with none gives [].
const flagsOf = (study, record) => {
  const own = cleanFlags(study?.flags);
  return own.length > 0 ? own : recordFlags(record);
};

// (HW19, P14) Whether the local annotation file is damaged: it could not be read (refused, or it does not parse), or it
// parses but recordProblem names something wrong with it.
const localRecordDamaged = read => read?.status === 'damaged' || (read?.status === 'ok' && recordProblem(read.record) !== null);

// What each entry is, before ids and names are given out: skipped (malformed, being edited, a damaged local file, or a
// losing duplicate, already in the library), an add, or a match with one local study that planMatched settles.
function decide(entries, locals, { localHashes, localRecords, unsaved }) {
  const found = entries.map(entry => {
    const study = trustedStudy(entry);
    if (study === null) return { malformed: true };
    const local = findLocal(entry, study, locals, localHashes, localRecords);
    return { study, local };
  });

  // One local study is merged from one entry: the one that outranks the others matched to it.
  const winners = new Map();
  found.forEach((item, index) => {
    if (!item.local) return;
    const held = winners.get(item.local.id);
    if (held === undefined || outranks(entries[index], entries[held])) winners.set(item.local.id, index);
  });

  return found.map((item, index) => {
    if (item.malformed) return { skip: MALFORMED };
    if (!item.local) return { add: item.study };
    // A study with unsaved edits, or whose annotation file is damaged, is left alone whatever the bundle holds; every
    // entry on it says so, rather than naming all but one as already in the library.
    if (unsaved.has(item.local.id)) return { skip: BEING_EDITED };
    if (localRecordDamaged(localRecords?.[item.local.id])) return { skip: RECORD_DAMAGED };
    if (winners.get(item.local.id) !== index) return { skip: ALREADY_IN_LIBRARY };
    return { match: item.local, study: item.study };
  });
}

// What a toast calls a skipped entry, so every skip can be named: its study's file name, else the manifest row's, else
// its folder, else its place in the manifest. An entry with problems is not trusted, so its study is not read; the row
// is only a string to show, never a path to build.
function skipName(entry, index) {
  const row = isObject(entry?.manifest) ? entry.manifest : {};
  const own = entry?.problems?.length > 0 || !isObject(entry?.study) ? undefined : entry.study.fileName;
  for (const name of [own, row.file_name, row.dir]) {
    if (typeof name === 'string' && name !== '') return name;
  }
  return String(index);
}

// One add's action for placeImport (bundle-io.js): which of the entry's files go where. `labelFile` is the name the
// record is written under in the library, or null when the entry has no record to place.
function placement(id, entry, labelFile) {
  return {
    kind: 'add',
    dir: entry.dir,
    id,
    prediction: entry.has?.prediction ? PREDICTION_FILE : null,
    deleteLocalPrediction: false,
    label: labelFile === null ? null : { from: entry.manifest.label, to: labelFile },
    calibration: entry.has?.calibration ? CALIBRATION_FILE : null,
  };
}

// The comment a study shows (spec §5.6, §5.7, ruling S17): the copy study.json carries, else the record's own.
const commentOf = (study, record) => study.labelComment ?? normalizeComment(record?.comment);

// (2026-10-19, final review) The view is taken only when the bundle names one: an Unknown view (null) in the bundle says
// nothing about the patient position, so it keeps the view the local study has rather than wiping it.
const namesView = view => typeof view === 'string' && view.trim() !== '';

// (2026-11-16, ruling 18; the final review) Flags, each in the spelling the library already uses for it (`inUse`:
// flagsInUse over the library as it was before the import), else the bundle's.
const spelled = (flags, inUse) => flags.map(flag => librarySpelling(flag, inUse));
const incomingFlags = (entry, inUse) => spelled(flagsOf(entry.study, entry.record), inUse);

// The fields of a study a fast merge (no hand level to measure) keeps as they are.
const resultOf = holder => ({ geometry: holder?.geometry ?? null, measurements: holder?.measurements ?? null, qc: holder?.qc ?? null });

// qc with no model record: a film placed by hand (isHandPlaced) carries none.
function withoutModels(qc) {
  if (!isObject(qc)) return qc ?? null;
  const { models: _models, model_versions: _versions, ...rest } = qc;
  return rest;
}

// Two hand levels are the same when their visibility is and their geometry is (sameGeometry, 1e-6).
const sameHandLevel = (a, b) => a.visible === b.visible && sameGeometry(a.geometry ?? null, b.geometry ?? null);

// (Task 9 step 9) Whether the local record already holds every combined hand level: the other codes exactly, by code;
// the heads as a set, each combined head matching a distinct local head of the same visibility and, when shown, the
// same circle (1e-6), with the counts equal (a head's number may have changed).
function recordHolds(held, combined) {
  for (const code of LEVEL_CODES) {
    if (kindOf(code) === 'circle') continue;
    if (Boolean(held[code]) !== Boolean(combined[code])) return false;
    if (held[code] && !sameHandLevel(held[code], combined[code])) return false;
  }
  const heads = levels => ['FH1', 'FH2'].filter(code => levels[code]).map(code => levels[code]);
  const mine = heads(held);
  const theirs = heads(combined);
  if (mine.length !== theirs.length) return false;
  const pairs = (from, into, taken = new Set(), i = 0) => i === from.length
    || into.some((head, j) => !taken.has(j) && sameHandLevel(from[i], head) && pairs(from, into, new Set([...taken, j]), i + 1));
  return pairs(theirs, mine);
}

const sameLine = (a, b) => (a ?? null) === null ? (b ?? null) === null
  : isObject(b) && a.by === b.by && Array.isArray(a.codes) && Array.isArray(b.codes)
    && a.codes.length === b.codes.length && a.codes.every((code, i) => code === b.codes[i]);

// (Task 9 fix round 1, I9-B1) The review_moved line a merged film ends with (HW11, HW15): when this import loses a mark,
// the new `lost` line, unless the film already carries a line by the same cause naming every code of it, which is kept;
// when the film ends reviewed, none; otherwise the line the film already carries, whatever the base.
function mergedLine({ lost, reviewed, carried }) {
  const line = isObject(carried) ? structuredClone(carried) : null;
  if (lost) {
    const covers = line !== null && line.by === lost.by && Array.isArray(line.codes) && lost.codes.every(code => line.codes.includes(code));
    return covers ? line : lost;
  }
  return reviewed ? null : line;
}

// Two JSON values (as a calibration reference is) are the same: equal primitives, or arrays and plain objects with the
// same keys holding the same values.
function sameJson(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}

// The later of two review dates (the first on a tie or when one does not parse).
const laterMark = marks => marks.reduce((best, mark) => {
  const time = Date.parse(mark.at);
  return !Number.isNaN(time) && time > Date.parse(best.at) ? mark : best;
});

/**
 * One matched film (design §4.8; plan Task 9 steps 2-9): a skip, an unchanged film (`already`, or flags only), or a
 * merge item. `read` is the local record's read status, `facts` its stored result's facts (or null), `inUse` the
 * library's flags. Returns `{ skip }`, `{ flag: true }` or `{ merge }`, each with `refused` (null, or why the bundle's
 * levels were not taken) and, for a merge, `placesCalibration`.
 */
function planMatched({ entry, study, local, read, facts, options, inUse }) {
  const localRecord = read?.status === 'ok' ? read.record : null;
  const bundleRecord = isObject(entry.record) ? entry.record : null;
  const bundleUsable = bundleRecord !== null && recordProblem(bundleRecord) === null;
  // (2026-12-14, the owner's gate; HW13 "the bundle film has one") The bundle's model result is the one its film shows:
  // its stored result counts only when the bundle's study names it (the prediction id equal, absent read as null on both
  // sides, as P16 reads this library's). A film placed by hand in the bundle shows none, even when its folder still
  // carries the prediction.json of an old run it never used.
  const sidecar = isObject(entry.model) ? entry.model : null;
  const model = sidecar !== null && !isHandPlaced(study) && (sidecar.predictionId ?? null) === (study.predictionId ?? null)
    ? sidecar : null;
  const stored = facts?.status === 'damaged' ? null : facts?.geometry ?? null;

  // Step 3's hand levels, each side's heads with the circle each hidden one hid (P13).
  const localHand = localRecord ? withHeadOrigins(handLevels(localRecord), localRecord, stored) : {};
  let bundleHand = options.levels && bundleUsable ? withHeadOrigins(handLevels(bundleRecord), bundleRecord, model?.geometry ?? null) : {};
  let refused = options.levels && bundleRecord !== null && !bundleUsable ? BUNDLE_DAMAGED : null;

  // Step 2: the base (HW13, P16). (Final review FW-7) A film whose last run failed still holds the earlier result that
  // run left, and when the bundle has no stored result, that result is the base, as long as it is the film's own: the
  // failure mark stays, and no measured result is thrown away.
  const failedWithResult = Boolean(local.processingError) && hasStoredImage(local);
  // (Final review FW-5) A film whose base would be its own stored result, which could not be read (the read refused, or
  // not a stored result), is skipped by name: P16's fallback is for a stored result that is missing or not the study's
  // own, never for one that is there and was not read. Model results from the bundle ticked never needed it.
  const wantsOwn = !(options.models && model) && (hasModelResult(local) || (failedWithResult && !model));
  if (facts?.status === 'damaged' && wantsOwn) return { skip: SEGMENTATION_UNREAD, refused };
  let base;
  if (options.models && model) base = 'bundle';
  else if (hasModelResult(local) && stored) base = 'local';
  else if (model) base = 'bundle';
  else if (failedWithResult && stored) base = 'local';
  else {
    if (hasModelResult(local)) {
      const region = studyRegion(local);
      const shows = hand => handShown({ hand, region, carrier: local }).length > 0;
      if (shows(localHand) || shows(bundleHand)) return { skip: SEGMENTATION_MISSING, refused };
    }
    base = 'none';
  }

  const named = namesView(study.view);
  let baseGeometry = null;
  let carrier;
  let region = null;
  let qcBase;
  let studyPatch = {};
  let image = null;
  if (base === 'local') {
    baseGeometry = stored;
    carrier = local;
    region = studyRegion(local);
    qcBase = local.qc ?? null;
    image = { width: facts.width, height: facts.height };
  } else if (base === 'bundle') {
    baseGeometry = model.geometry ?? null;
    carrier = {
      ...local, geometry: baseGeometry, predictionId: model.predictionId ?? null, qc: model.qc ?? null, region: study.region,
      view: named ? study.view : local.view, anteriorSide: study.anteriorSide,
    };
    region = studyRegion(carrier);
    qcBase = model.qc ?? null;
    studyPatch = {
      predictionId: model.predictionId ?? null, region: study.region, anteriorSide: study.anteriorSide, thumbnail: study.thumbnail,
      processingError: null, processingErrorAt: null, ...(named ? { view: study.view } : {}),
    };
    image = { width: model.width, height: model.height };
  } else {
    qcBase = withoutModels(local.qc);
    carrier = { ...local, predictionId: null, qc: qcBase, geometry: isHandPlaced(local) ? local.geometry : null };
  }

  // The frame guard (HW25, P3), against the base's image, for a side with a hand level the film would show. With no
  // base it always passes.
  if (image) {
    const refusedBy = (hand, record) => handShown({ hand, region, carrier }).length > 0
      && !frameFits({ hand, recorded: { width: record.image.width_px, height: record.image.height_px }, image });
    if (localRecord && refusedBy(localHand, localRecord)) return { skip: OUTSIDE_IMAGE, refused };
    if (bundleUsable && refusedBy(bundleHand, bundleRecord)) {
      bundleHand = {};
      refused = BUNDLE_OUTSIDE;
    }
  }

  const combined = combineHand({
    local: localHand, bundle: bundleHand, choice: options.conflict, localSavedAt: localRecord?.saved_at,
    bundleSavedAt: bundleRecord?.saved_at, basePool: baseGeometry?.femoral_circles ?? [], localStudy: local.geometry ?? null,
    bundleStudy: study.geometry ?? null,
  });
  if (base === 'none') {
    const requested = requestedRegion(local);
    region = requested !== 'auto' ? requested : projectionRegion({ region: 'auto', levels: combined.hand }, carrier);
  }

  // Step 4: the merge, over the heads' own previous film (P23).
  const handHeads = ['FH1', 'FH2'].filter(code => combined.hand[code]);
  const previous = handHeads.length > 0
    ? (handHeads.some(code => combined.from[code] === 'local') ? local.geometry : study.geometry)
    : (base === 'bundle' ? study.geometry : local.geometry);
  const merged = mergeLevels({ base: baseGeometry, region, hand: combined.hand, previous: previous ?? null });
  const shown = handShown({ hand: merged.hand, region, carrier });
  const projected = shown.length > 0
    ? projectMerged({ levels: merged.levels, model: merged.model, region, carrier, base: baseGeometry, hand: merged.hand })
    : null;
  const fast = projected ? null : resultOf(base === 'bundle' ? model : local);
  const after = projected ?? fast.geometry;
  if (base === 'none' && projected) studyPatch = { processingError: null, processingErrorAt: null, predictionId: null };

  // Step 5: the bundle's calibration reference, only over a film with none a person reviewed (HW14).
  const placesCalibration = Boolean(entry.has?.calibration) && !['corrected', 'cleared'].includes(local.calibration?.status);
  if (placesCalibration) studyPatch = { ...studyPatch, calibration: study.calibration ?? null };
  const calibration = placesCalibration ? study.calibration ?? null : local.calibration ?? null;

  // Step 6: each side's review mark (HW10), tested without the levels that side's hand put there.
  const sideCodes = side => LEVEL_CODES.filter(code => Object.keys(combined.from)
    .some(old => combined.from[old] === side && (merged.rekey[old] ?? old) === code));
  const moves = (side, before, beforeRegion) => {
    const codes = sideCodes(side);
    const exclude = shown.filter(code => codes.includes(code));
    const heads = exclude.filter(code => kindOf(code) === 'circle').map(code => merged.hand[code]?.geometry).filter(Boolean);
    return reviewMoves({ before: before ?? null, after, beforeRegion, afterRegion: region, exclude, handHeads: heads });
  };
  const marks = [];
  if (isReviewed(local)) marks.push({ at: local.reviewedAt, side: 'local', moved: moves('local', local.geometry, studyRegion(local)) });
  if (options.marks && isReviewed(study)) marks.push({ at: study.reviewedAt, side: 'bundle', moved: moves('bundle', study.geometry, studyRegion(study)) });
  const surviving = marks.filter(mark => mark.moved.length === 0);
  const reviewedAt = surviving.length > 0 ? laterMark(surviving).at : null;
  const markLost = marks.length > 0 && surviving.length === 0;
  const reviewMoved = mergedLine({
    lost: markLost ? { by: 'import', codes: LEVEL_CODES.filter(code => marks.some(mark => mark.moved.includes(code))) } : null,
    reviewed: reviewedAt !== null, carried: local.qc?.review_moved,
  });

  // Step 7: the comment and the flags. (Final review FW-6) This library's comment is its annotation file's when one was
  // read (spec §3.3: the file is the comment's source, `labelComment` its display copy), else the study's copy.
  const localComment = localRecord ? normalizeComment(localRecord.comment) : local.labelComment ?? null;
  const comment = options.comments
    ? mergeComment({ local: localComment, bundle: commentOf(study, bundleRecord), localSavedAt: localRecord?.saved_at, bundleSavedAt: bundleRecord?.saved_at })
    : localComment;
  const localFlags = cleanFlags(local.flags);
  const flags = options.flags ? mergeFlags(local.flags, incomingFlags({ study, record: bundleRecord }, inUse)) : localFlags;
  const flagsChange = flags.length > localFlags.length;

  // Step 9: a film the bundle leaves as it is. (I9-B2) A reference the bundle would place that differs from the film's
  // own is a change: a corrected one comes in over an automatic one even when nothing else differs (design call 5).
  const unchanged = studyRegion({ ...local, ...studyPatch, geometry: after }) === studyRegion(local)
    && !(placesCalibration && !sameJson(study.calibration ?? null, local.calibration ?? null))
    && reviewMoves({ before: local.geometry ?? null, after, beforeRegion: studyRegion(local), afterRegion: studyRegion(local), tolerance: 1e-6 }).length === 0
    && recordHolds(localRecord ? handLevels(localRecord) : {}, combined.hand)
    && comment === localComment && reviewedAt === (local.reviewedAt ?? null) && sameLine(reviewMoved, local.qc?.review_moved)
    && (base !== 'bundle' || (local.predictionId ?? null) === (model.predictionId ?? null));
  if (unchanged) return flagsChange ? { flag: true, refused } : { skip: ALREADY_IN_LIBRARY, refused };

  // Steps 7-8: what the rewritten annotation file says (HW23, P10, P17).
  const sides = Object.values(combined.from);
  const writeRecord = localRecord !== null || bundleUsable;
  // (Final review FW-4) A film showing a model result with no base to lay its levels over is never given a file that
  // says nothing is placed: when one would be written it is skipped, as it is when a hand level shows (P16).
  if (base === 'none' && hasModelResult(local) && writeRecord) return { skip: SEGMENTATION_MISSING, refused };
  const contributed = base === 'bundle' || sides.includes('bundle') || (comment !== null && comment !== normalizeComment(localComment))
    || surviving.some(mark => mark.side === 'bundle');
  const recordFrom = localRecord === null ? (bundleUsable ? bundleRecord : null)
    : (bundleUsable && contributed && bundleSavedLater(bundleRecord, localRecord) ? bundleRecord : localRecord);
  let imageRecord = null;
  if (base === 'none' && writeRecord) {
    imageRecord = sides.includes('local') ? localRecord : sides.includes('bundle') ? bundleRecord : (localRecord ?? bundleRecord);
  }
  return {
    refused,
    placesCalibration,
    merge: {
      id: local.id, addedAt: local.addedAt, fileName: local.fileName, entry: { ...entry, study }, planned: local,
      studyLabelFile: local.labelFile ?? null, writeRecord, expect: localRecord !== null ? 'present' : 'missing',
      expectedSavedAt: localRecord !== null ? (localRecord.saved_at ?? null) : null,
      base, region, carrier, levels: merged.levels, model: merged.model, projected, fast, qcBase,
      femoralHand: shown.includes('FH1') || shown.includes('FH2'), calibration, studyPatch,
      reviewedAt, markLost, reviewMoved, comment, flags,
      recordSavedAt: recordFrom?.saved_at ?? null, recordAppVersion: recordFrom?.app_version ?? null,
      modelInfo: { name: qcBase?.models?.vertebrae ?? 'none', version: qcBase?.model_versions?.vertebrae ?? 'unknown' },
      recordImage: imageRecord === null ? null : {
        file: imageRecord.image.file ?? local.fileName, sha256: imageRecord.image.sha256,
        width: imageRecord.image.width_px, height: imageRecord.image.height_px,
      },
      bundleLevelsRefused: refused,
      conflicts: combined.conflicts,
    },
  };
}

/**
 * Which of a bundle's studies an import adds, merges, flags and skips (spec §5.3; design §4.8; plan 2026-12-12 Task 9),
 * in manifest order. A film the library already holds is never replaced whole: it is merged.
 *   bundle       readBundle's result, `{ manifest, entries }` (each entry's `model` the facts of its stored result)
 *   studies      the library (demo studies are never matched)
 *   localHashes  `{ [id]: sha256|null }` the film digest of each local study the screen could read one for
 *   localRecords `{ [id]: { status: 'ok', record } | { status: 'missing' } | { status: 'damaged' } }` the label
 *                records of the local studies; a study with none read reads as missing
 *   localFacts   `{ [id]: facts|null|{ status: 'damaged' } }` the facts of a local film's stored result, its own (P16);
 *                null when it is missing or not the study's own; `{ status: 'damaged' }` when it could not be read
 *   unsaved      a Set of local ids with unsaved edits (HW12); absent reads as empty
 *   options      DEFAULT_IMPORT_OPTIONS, or some of its keys over it
 * Returns `{ add, merge, flag, skip, actions, conflicts, bundleLevelsRefused }`:
 *   add     `{ id, labelFile, entry }` per study to add: its new id (nextId over the library and the ids given so far),
 *           the label name its record is written under (null when it has no record) and the entry, whose `study` is the
 *           normalized record (S7)
 *   merge   per film to merge, everything the confirm (Task 10) needs: `{ id, addedAt, fileName, entry, planned,
 *           labelFile, studyLabelFile, writeRecord, expect, expectedSavedAt, base, region, carrier, levels, model,
 *           projected, fast, qcBase, femoralHand, calibration, studyPatch, reviewedAt, markLost, reviewMoved, comment,
 *           flags, recordSavedAt, recordAppVersion, modelInfo, recordImage, bundleLevelsRefused, conflicts }`
 *   flag    `{ id, entry }` per matched film the bundle changes only by flags (FL22): no files, no measure
 *   skip    `{ fileName, reason }` per entry left out, reason one of SKIP_REASONS
 *   actions the placement list for bundle-io.js placeImport, in manifest order: an action per add, and per merge
 *           that places the bundle's stored result (a bundle base) or its calibration reference
 *   conflicts            the number of codes the conflict choice settled, over the merges
 *   bundleLevelsRefused  `{ fileName, reason }` per matched film whose bundle levels were refused, whatever it ended as
 * Matching is by film hash and never by file name alone. Nothing in the arguments is changed.
 */
export function planImport({ bundle, studies, localHashes, localRecords, localFacts, unsaved = new Set(), options = DEFAULT_IMPORT_OPTIONS } = {}) {
  const entries = Array.isArray(bundle?.entries) ? bundle.entries : [];
  const library = Array.isArray(studies) ? studies : [];
  const locals = library.filter(study => study?.source === 'real');
  const chosen = { ...DEFAULT_IMPORT_OPTIONS, ...(options ?? {}) };
  const inUse = flagsInUse(library);
  const decisions = decide(entries, locals, { localHashes, localRecords, unsaved: unsaved ?? new Set() });

  const given = [...library]; // for nextId: the library, then a stub per id given out
  const taken = new Set(library.map(study => study?.labelFile).filter(name => typeof name === 'string' && name !== ''));
  const plan = { add: [], merge: [], flag: [], skip: [], actions: [], conflicts: 0, bundleLevelsRefused: [] };

  decisions.forEach((decision, index) => {
    const entry = entries[index];
    if (decision.skip) {
      plan.skip.push({ fileName: skipName(entry, index), reason: decision.skip });
      return;
    }
    if (decision.add) {
      const id = nextId(given);
      given.push({ id, source: 'real' });
      const labelFile = isObject(entry.record) ? labelFileName(fileStem(decision.add.fileName), taken) : null;
      if (labelFile !== null) taken.add(labelFile);
      plan.add.push({ id, labelFile, entry: { ...entry, study: decision.add } });
      plan.actions.push(placement(id, entry, labelFile));
      return;
    }
    const local = decision.match;
    const outcome = planMatched({
      entry, study: decision.study, local, read: localRecords?.[local.id], facts: localFacts?.[local.id] ?? null, options: chosen, inUse,
    });
    if (outcome.refused) plan.bundleLevelsRefused.push({ fileName: local.fileName, reason: outcome.refused });
    if (outcome.skip) {
      plan.skip.push({ fileName: skipName(entry, index), reason: outcome.skip });
    } else if (outcome.flag) {
      plan.flag.push({ id: local.id, entry: { ...entry, study: decision.study } });
    } else {
      const item = outcome.merge;
      // The merged record goes over the study's own record file; a study with none is given a fresh name (PB9) when a
      // record will be written.
      const own = typeof local.labelFile === 'string' && local.labelFile !== '' ? local.labelFile : null;
      const labelFile = own ?? (item.writeRecord ? labelFileName(fileStem(local.fileName), taken) : null);
      if (labelFile !== null) taken.add(labelFile);
      plan.merge.push({ ...item, labelFile });
      plan.conflicts += item.conflicts.length;
      const prediction = item.base === 'bundle' ? PREDICTION_FILE : null;
      const calibration = outcome.placesCalibration ? CALIBRATION_FILE : null;
      if (prediction !== null || calibration !== null) {
        plan.actions.push({ kind: 'update', dir: entry.dir, id: local.id, prediction, deleteLocalPrediction: false, label: null, calibration });
      }
    }
  });
  return plan;
}

function addedStudy({ id, labelFile, entry }, inUse) {
  // The bundle's record with the new id, the film in the bundle (none when it was not exported) and the label name its
  // record was written under; addedAt and everything else is the bundle's.
  return { ...entry.study, id, filePath: entry.filmPath ?? null, labelFile, labelComment: commentOf(entry.study, entry.record),
    flags: cleanFlags(incomingFlags(entry, inUse)) };
}

/**
 * The library after an import: each merge's patch (built by the confirm, Task 10) over its local study, each flag
 * item's flags merged in, and each add appended at the end (§5.6), as new objects; a study the plan does not touch
 * keeps its reference. Adds are gated by `placedIds`, the ids placeImport reported placed (PB5; every add by default).
 * Merges are gated by `merged` only, a Map from id to the study patch: a merge item in it is applied whether or not it
 * had an action (most local-base merges have none), and one not in it is not applied. A `flag` item (FL22) patches only
 * the film's `flags`, the local list then the bundle's new ones, and needs no placement; no local flag is removed.
 * (2026-11-16, ruling 18) An incoming flag that matches one in use in the library before the import takes the library's
 * spelling; a local film's own spelling still wins for that film (mergeFlags keeps the local list's).
 */
export function applyImport(studies, plan, placedIds, merged) {
  const placed = placedIds == null ? null : new Set(placedIds);
  const inUse = flagsInUse(studies ?? []);
  const patches = merged instanceof Map ? merged : new Map();
  const merging = new Set((plan?.merge ?? []).map(item => item.id).filter(id => patches.has(id)));
  const flagItems = new Map((plan?.flag ?? []).map(item => [item.id, item]));
  const patched = (studies ?? []).map(study => {
    if (merging.has(study?.id)) return { ...study, ...patches.get(study.id) };
    const item = flagItems.get(study?.id);
    return item === undefined ? study
      : { ...study, flags: mergeFlags(study.flags, incomingFlags(item.entry, inUse)) };
  });
  const adds = (plan?.add ?? []).filter(item => placed === null || placed.has(item.id));
  return [...patched, ...adds.map(item => addedStudy(item, inUse))];
}

const count = list => (Array.isArray(list) ? list.length : 0);

/**
 * (Ruling P8) The line the import prompt shows: `Import from <folder>: ` and its clauses, each only when its count is
 * above 0, joined with ` · `: `<m> to merge` (with ` (<c> conflict|conflicts)` when c > 0), `<f> flags only`,
 * `<a> to add`, `<s> to skip`; then `.`, and, when there are films to add, that the films stay in the folder (S16).
 */
export function importPromptText(plan, dir) {
  const merging = count(plan.merge);
  const conflicts = plan.conflicts ?? 0;
  const adding = count(plan.add);
  const clauses = [];
  if (merging > 0) clauses.push(`${merging} to merge${conflicts > 0 ? ` (${conflicts} ${plural(conflicts, 'conflict', 'conflicts')})` : ''}`);
  if (count(plan.flag) > 0) clauses.push(`${plan.flag.length} flags only`);
  if (adding > 0) clauses.push(`${adding} to add`);
  if (count(plan.skip) > 0) clauses.push(`${plan.skip.length} to skip`);
  return `Import from ${lastSegment(dir)}: ${clauses.join(' · ')}.${adding > 0 ? ' The films stay in this folder, so keep it where it is.' : ''}`;
}

// 'already in the library: a, b; being edited: c': the skipped names grouped by reason, the known reasons in their
// order and any other after them, so a count and its names always agree.
function skipSummary(skipped) {
  const byReason = new Map();
  for (const { fileName, reason } of skipped) {
    if (!byReason.has(reason)) byReason.set(reason, []);
    byReason.get(reason).push(fileName);
  }
  const reasons = [...SKIP_REASONS, ...[...byReason.keys()].filter(reason => !SKIP_REASONS.includes(reason))];
  return reasons.filter(reason => byReason.has(reason)).map(reason => `${reason}: ${byReason.get(reason).join(', ')}`).join('; ');
}

// ` · <n> <label>: a (reason), b (reason)`, `listed` names then `, …` (five by default; Infinity names them all); '' for
// an empty list.
const LISTED = 5;
function namedClause(list, label, listed = LISTED) {
  if (!Array.isArray(list) || list.length === 0) return '';
  const names = list.slice(0, listed).map(({ fileName, reason }) => `${fileName} (${reason})`);
  return ` · ${list.length} ${label}: ${names.join(', ')}${list.length > listed ? ', …' : ''}`;
}
// (The final review's ruling, reversing the five-name cap here) Every film whose bundle levels were refused is named, as
// skipSummary names every skip: each is a film the person has to check.
const refusedClause = list => namedClause(list, 'without the bundle\'s levels', Infinity);

// What the conflict clause says each choice kept (P21).
const KEPT = { newer: 'the newer level', library: 'this library\'s', bundle: 'the bundle\'s' };

/**
 * The toast an import ends with (spec §5.8, plan 2026-12-12 Task 9): `Imported 10 studies, merged 2, skipped 3
 * (already in the library: a, b; being edited: c)`, `flagged F` after the merged count when above 0, then, each only
 * when present: the films back in To Review, the conflicts the choice settled, the films not merged (`{ fileName,
 * reason }` each, five named) and those without the bundle's levels (each named), the studies that came without a film,
 * the touched films whose annotation file could not take their flags (ruling 14; final review FW-12) and where an import
 * stopped (ruling S19).
 */
export function importMessage({
  added, merged, flagged = 0, unreviewed = 0, conflicts = 0, choice = 'newer', notMerged = [], bundleLevelsRefused = [],
  recordsFailed = 0, skipped = [], withoutFilm = [], stoppedAt = null,
}) {
  let text = `Imported ${added} ${plural(added, 'study', 'studies')}, merged ${merged}${flagged > 0 ? `, flagged ${flagged}` : ''}, skipped ${skipped.length}`;
  if (skipped.length > 0) text += ` (${skipSummary(skipped)})`;
  if (unreviewed > 0) text += ` · ${unreviewed} back in To Review`;
  if (conflicts > 0) text += ` · ${conflicts} ${plural(conflicts, 'conflict', 'conflicts')} settled: kept ${KEPT[choice] ?? KEPT.newer}`;
  text += namedClause(notMerged, 'not merged');
  text += refusedClause(bundleLevelsRefused);
  if (withoutFilm.length > 0) text += ` · ${withoutFilm.length} without film (${withoutFilm.join(', ')})`;
  if (recordsFailed > 0) text += ` · the annotation file could not be updated for ${recordsFailed} ${plural(recordsFailed, 'film', 'films')}`;
  if (stoppedAt) text += ` · stopped at ${stoppedAt.fileName}: ${stoppedAt.message} Import the bundle again to continue.`;
  return text;
}

/**
 * The toast for a plan with nothing to add, merge or flag (spec §5.5): `Nothing to import: already in the library: a,
 * b`, then the films whose bundle levels were refused, as importMessage names them.
 */
export function nothingToImportMessage(plan) {
  const reasons = skipSummary(plan.skip);
  const text = reasons === '' ? 'Nothing to import' : `Nothing to import: ${reasons}`;
  return text + refusedClause(plan.bundleLevelsRefused);
}
