// Hand work through re-runs and imports (design docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md
// §2, §4.1; plan 2026-12-12 Tasks 2 and 3). A level the person moved, placed or hid keeps its place; every other level
// takes the current model's result. This module says what hand work is (HW8), reads it from a label record, merges it
// over a model result (§4.1, P23 for the femoral heads), projects the merge with the model's anchors (HW17), guards the
// frame (HW25), builds the rewritten record (§4.4), tests whether the reviewed levels moved (HW9), says whether a
// film holds unsaved edits (HW12, §4.6) and, for an import, combines the hand levels and comments of its two sides
// (§4.8, P13, P15; plan Task 9). The run core (screens/analysis.js segmentStudy), the Re-segment batch and the import
// planner (data/bundle.js) call it.
//
// Pure: no DOM, no store, no I/O. Nothing here mutates its arguments, and nothing it returns shares a point array with
// them. Points are [x, y] in pixels of the stored image, origin top-left.

import {
  LEVEL_CODES, kindOf, levelsFromGeometry, filmTypeDefaults, matchHeads, headsInStep, levelPoints, pointsWithin,
  sameGeometry, hasCentroid,
} from './levels.js';
import { recordLevels, recordHeadModels, toLabelRecord, isPlainRecord, normalizeComment } from './label-record.js';
import { projectGeometry, projectsLevel } from './level-projection.js';
import { levelContours } from './contours.js';
import { studyRegion } from './cervical.js';

const HEADS = ['FH1', 'FH2'];
const NOT_A_RECORD = 'not a label record';
const NO_GEOMETRY = 'a hand-edited level has no usable geometry';
const SHA256 = /^[a-f0-9]{64}$/;
// Two circles closer than this, centre and radius, are the same circle (levels.js SAME_EPS).
const SAME_EPS = 1e-6;

const isPoint = p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const copyPoint = p => [p[0], p[1]];
const copy = value => (value == null ? null : structuredClone(value));
const positiveInteger = value => Number.isInteger(value) && value > 0;

// The raw record entry for a code: a level by its key, a femoral head by its id (FH1 = 1).
function rawEntry(record, code) {
  if (kindOf(code) !== 'circle') return record?.levels?.[code];
  const heads = Array.isArray(record?.femoral_heads) ? record.femoral_heads : [];
  return heads.find(head => head?.id === HEADS.indexOf(code) + 1);
}

// ---------- what hand work is ----------

// (Final review FW-2) A level the model found that the film did not show when the file was written: source `model` and
// no geometry. Every edit in the editor stamps `annotator` (levels.js toggleVisible, toggleGroup, placing, moving,
// clearing, removing a part), and revertLevel gives `model` back with the model's geometry; the merge and the import
// write `model` only with geometry. So the one writer of this pair is openEditor with no saved record over a study
// that lacks a level its model has: a hide committed, then recorded by Mark reviewed (writeReviewRecord), or by Save
// edits after a restart lost the editor, as every version since 1.1 has written it.
const hiddenFromModel = raw => raw.source === 'model' && (raw.state === 'not_placed' || raw.state === 'not_visible');

/**
 * (HW8) Whether a raw record level or head is hand work: its state is `edited` or `manual`, whatever its source, or it
 * is hidden by hand: `not_visible` with source `annotator`, or (final review FW-2) `not_placed` or `not_visible` with
 * source `model`, the way a hide is written when the editor that held it was opened with no saved record.
 * `annotator` + `segmented` (switched off and on again), `annotator` + `not_placed` and any `film_type` level are not.
 */
export function isHandEntry(raw) {
  if (!raw || typeof raw !== 'object') return false;
  return raw.state === 'edited' || raw.state === 'manual' || (raw.state === 'not_visible' && raw.source === 'annotator')
    || hiddenFromModel(raw);
}

/**
 * (HW19, P4) What is wrong with a parsed annotation file, or null when it is a record this module can read.
 * `'not a label record'`: not a plain object, `levels` not a plain object, `femoral_heads` present but not a list, or
 * an `image` without positive integer `width_px` and `height_px` and a 64-character hex `sha256` (as the label schema
 * requires, and `toLabelRecord` always writes). `'a hand-edited level has no usable geometry'`: an `edited` or `manual`
 * entry that `recordLevels` does not read with geometry (hand work is never dropped silently). It never requires
 * `schema`: records older versions wrote may lack it, and `femoral_heads`, and a placed C7's `centroid`.
 * @returns {string|null}
 */
export function recordProblem(record) {
  if (!isPlainRecord(record) || !isPlainRecord(record.levels)) return NOT_A_RECORD;
  if (record.femoral_heads !== undefined && !Array.isArray(record.femoral_heads)) return NOT_A_RECORD;
  const image = record.image;
  if (!isPlainRecord(image) || !positiveInteger(image.width_px) || !positiveInteger(image.height_px)
    || typeof image.sha256 !== 'string' || !SHA256.test(image.sha256)) return NOT_A_RECORD;
  const read = recordLevels(record);
  const placedByHand = code => ['edited', 'manual'].includes(rawEntry(record, code)?.state);
  return LEVEL_CODES.some(code => placedByHand(code) && (read[code]?.geometry ?? null) === null) ? NO_GEOMETRY : null;
}

/**
 * The hand levels of a record (HW8), read through `recordLevels`, keyed by code (heads by their id, FH1 = 1):
 * `{ visible, source, geometry }`; a level hidden by hand is `{ visible: false, source: 'annotator', geometry: null }`,
 * a `model` level the file holds with no geometry (`not_placed` too: FW-2) among them.
 * A head the record calls `edited` also carries `modelCircle` (`{ center, radius }`, from `recordHeadModels`): the
 * circle it was edited from, a sibling of `geometry`, never inside it. Every other code is left out.
 * @returns {Object<string, {visible: boolean, source: string, geometry: object|null, modelCircle?: object}>}
 */
export function handLevels(record) {
  const read = recordLevels(record);
  const heads = recordHeadModels(record);
  const hand = {};
  for (const code of LEVEL_CODES) {
    const raw = rawEntry(record, code);
    if (!isHandEntry(raw) || !read[code]) continue;
    const { visible, source, geometry } = read[code];
    const entry = visible && !hiddenFromModel(raw) ? { visible, source, geometry } : { visible: false, source: 'annotator', geometry: null };
    const modelCircle = kindOf(code) === 'circle' && raw.state === 'edited' ? heads[code]?.modelCircle : null;
    hand[code] = modelCircle ? { ...entry, modelCircle } : entry;
  }
  return hand;
}

// A stored `[x, y, r]` slot as `{ center, radius }`, read the way levels.js circleFrom reads one, or null.
const slotDisc = slot => (Array.isArray(slot) && slot.length >= 3 && slot.slice(0, 3).every(Number.isFinite)
  ? { center: [slot[0], slot[1]], radius: slot[2] } : null);

// A head geometry or model circle as `{ center, radius }`, copied, when it has a numeric centre and a radius above 0.
const discOf = circle => (circle && isPoint(circle.center) && Number.isFinite(circle.radius) && circle.radius > 0
  ? { center: copyPoint(circle.center), radius: circle.radius } : null);

const sameDisc = (a, b) => Math.abs(a.center[0] - b.center[0]) <= SAME_EPS && Math.abs(a.center[1] - b.center[1]) <= SAME_EPS
  && Math.abs(a.radius - b.radius) <= SAME_EPS;
const centreDistance = (a, b) => Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]);

/**
 * (P23) The circle each head hidden by hand hid: when the record was written against `stored` (`headsInStep`), a
 * hidden hand head at slot k gets `modelCircle` = `stored.femoral_circles[k]` as `{ center, radius }`, when that slot
 * holds one. Otherwise, and when nothing changes, `hand` itself is returned. Never mutates.
 */
export function withHeadOrigins(hand, record, stored) {
  if (!headsInStep(recordHeadModels(record), stored)) return hand;
  let out = hand;
  HEADS.forEach((code, k) => {
    const entry = hand?.[code];
    const hid = slotDisc(stored.femoral_circles[k]);
    if (!entry || entry.visible !== false || !hid) return;
    if (out === hand) out = { ...hand };
    out[code] = { ...entry, modelCircle: hid };
  });
  return out;
}

// ---------- the merge ----------

// An entry as the editor holds it, copied: no `modelCircle` ever reaches the levels.
const levelEntry = ({ visible, source, geometry }) => ({ visible, source, geometry: copy(geometry) });

/**
 * The femoral heads of the merge (design §4.1 as amended by P23; plan Task 2 step 3). Each head is matched to the new
 * model's circles by where it came from, all at once, never by where it sits now: the two heads usually overlap on a
 * lateral. Slots then follow the pool (the base's own order), so the study, the stored result and the rewritten file
 * agree slot by slot. Returns the two head levels, and each hand head's new code.
 */
function mergeHeads({ pool, model, defaults, hand, previous }) {
  const handCodes = HEADS.filter(code => hand?.[code]);
  const shownCircles = handCodes.filter(code => hand[code].visible).map(code => discOf(hand[code].geometry)).filter(Boolean);
  const nonHand = HEADS.length - handCodes.length;

  // 1. References: a shown hand head its model circle (else its own), a hidden one the circle it hid (else none); the
  //    heads that are not hand work the previous film's circles that are not a shown hand head's, unless there are
  //    more of those than such heads (an import's `previous` can still show a model head where a hand head now is).
  const refs = [];
  for (const code of handCodes) {
    const entry = hand[code];
    const circle = entry.visible ? (discOf(entry.modelCircle) ?? discOf(entry.geometry)) : discOf(entry.modelCircle);
    if (circle) refs.push({ owner: code, circle });
  }
  const previousCircles = (Array.isArray(previous?.femoral_circles) ? previous.femoral_circles : [])
    .map(slotDisc).filter(Boolean)
    .filter(circle => !shownCircles.some(shown => sameDisc(shown, circle)));
  if (previousCircles.length <= nonHand) refs.push(...previousCircles.map(circle => ({ owner: null, circle })));

  // 2-3. Match them all at once; a hand head's counterpart is the pool circle its reference matched.
  const poolSlots = pool.map((circle, k) => (circle ? k : -1)).filter(k => k >= 0);
  const matched = matchHeads(poolSlots.map(k => pool[k]), refs.map(ref => ref.circle));
  const counterpart = {};
  const nonHandMatches = [];
  const claimed = new Set();
  refs.forEach((ref, i) => {
    if (matched[i] === null) return;
    const k = poolSlots[matched[i]];
    claimed.add(k);
    if (ref.owner) counterpart[ref.owner] = k;
    else nonHandMatches.push({ k, d: centreDistance(ref.circle, pool[k]) });
  });

  // 4. The heads that are not hand work keep the circles their references matched (smallest distance first), then
  //    unclaimed circles farthest from every shown hand head (pool order on a tie). A circle still left is the
  //    counterpart of a head hidden by hand that has none yet, in FH1, FH2 order; any other is dropped.
  const kept = nonHandMatches.sort((a, b) => a.d - b.d || a.k - b.k).slice(0, nonHand).map(({ k }) => k);
  const nearestShown = k => (shownCircles.length ? Math.min(...shownCircles.map(circle => centreDistance(circle, pool[k]))) : Infinity);
  const unclaimed = poolSlots.filter(k => !claimed.has(k))
    .sort((a, b) => (nearestShown(b) === nearestShown(a) ? a - b : nearestShown(b) - nearestShown(a)));
  while (kept.length < nonHand && unclaimed.length) kept.push(unclaimed.shift());
  const owned = new Set([...kept, ...Object.values(counterpart)]);
  const hiddenWaiting = handCodes.filter(code => !hand[code].visible && counterpart[code] === undefined);
  for (const k of poolSlots.filter(slot => !owned.has(slot))) {
    const code = hiddenWaiting.shift();
    if (!code) break;
    counterpart[code] = k;
    owned.add(k);
  }

  // 5. Slots follow the pool; heads without a circle fill the remaining slots in FH1, FH2 order, hand heads first.
  const owner = HEADS.map(() => null);
  for (const k of kept) owner[k] = { model: true };
  for (const [code, k] of Object.entries(counterpart)) owner[k] = { hand: code };
  const free = HEADS.map((_, k) => k).filter(k => owner[k] === null);
  for (const code of handCodes) if (counterpart[code] === undefined) owner[free.shift()] = { hand: code };

  const levels = {};
  const rekey = {};
  HEADS.forEach((code, k) => {
    const slot = owner[k];
    if (slot?.hand) {
      levels[code] = levelEntry(hand[slot.hand]);
      rekey[slot.hand] = code;
    } else if (slot?.model) {
      levels[code] = { visible: true, source: 'model', geometry: copy(model[code]) };
    } else {
      levels[code] = { visible: defaults.has(code), source: 'film_type', geometry: null };
    }
  });
  return { levels, rekey };
}

/**
 * The merge (design §4.1, P23). `base` is the model result's study geometry or null; `region` the resolved region;
 * `hand` is shaped like `handLevels`' result; `previous` is the geometry of the film the hand heads' annotation file
 * describes, or null (read for the heads only). Returns:
 * - `levels`: editor-shaped levels for all 16 codes. A hand level wins as it is (hidden by hand stays hidden); any
 *   other takes the base's level, visible when the base has it or the film type shows it, and a level the model dropped
 *   is not brought back. The heads are re-slotted to follow the base's own order (mergeHeads).
 * - `model`: `levelsFromGeometry(base)`, the stored result read by slot, exactly as the level editor reads it.
 * - `hand`: `hand` re-keyed to the slots its heads took, each head's `modelCircle` its new model circle (dropped when
 *   it has none). Every later step (handShown, frameFits, the review test, projectMerged) takes this one.
 * - `rekey`: each hand head's old code to its new one (`{ FH1: 'FH2' }` when it moved).
 */
export function mergeLevels({ base, region, hand, previous }) {
  const model = levelsFromGeometry(base ?? null);
  const defaults = filmTypeDefaults(region);
  const levels = {};
  for (const code of LEVEL_CODES) {
    if (kindOf(code) === 'circle') continue;
    levels[code] = hand?.[code]
      ? levelEntry(hand[code])
      : { visible: defaults.has(code) || model[code] != null, source: model[code] ? 'model' : 'film_type', geometry: copy(model[code]) };
  }
  const pool = HEADS.map(code => (model[code] ? { center: model[code].center, radius: model[code].radius } : null));
  const heads = mergeHeads({ pool, model, defaults, hand, previous });
  Object.assign(levels, heads.levels);
  const merged = Object.fromEntries(LEVEL_CODES.map(code => [code, levels[code]]));
  const handOut = {};
  for (const code of LEVEL_CODES) {
    if (kindOf(code) !== 'circle') {
      if (hand?.[code]) handOut[code] = levelEntry(hand[code]);
      continue;
    }
    const from = Object.keys(heads.rekey).find(old => heads.rekey[old] === code);
    if (!from) continue;
    const circle = model[code];
    handOut[code] = { ...levelEntry(hand[from]), ...(circle ? { modelCircle: { center: copyPoint(circle.center), radius: circle.radius } } : {}) };
  }
  return { levels: merged, model, hand: handOut, rekey: heads.rekey };
}

/**
 * The hand codes the projection covers (`projectsLevel` against an editor `{ region }` and `carrier`, the study-shaped
 * object that carries the base), visible or hidden, in LEVEL_CODES order.
 * @returns {string[]}
 */
export function handShown({ hand, region, carrier }) {
  const editor = { region };
  return LEVEL_CODES.filter(code => hand?.[code] && projectsLevel(code, editor, carrier));
}

/**
 * The merged levels as a study geometry: `projectGeometry({ region, levels, model }, carrier)`, which keeps the
 * carrier's image size, source hash, coordinate space and anterior side, plus HW17's anchors: the base's `c7_centroid`
 * on a cervical or full-spine film when C7 is not in `hand`, and its `l1_center` on a full-spine film when L1 is not
 * in `hand`. A lumbar film keeps the projection's own L1 centre (HW18).
 */
export function projectMerged({ levels, model, region, carrier, base, hand }) {
  const projected = projectGeometry({ region, levels, model }, carrier);
  if (!projected || !base) return projected;
  const anchors = {};
  if (isPoint(base.c7_centroid) && !hand?.C7 && ['cervical', 'full_spine'].includes(projected.region)) {
    anchors.c7_centroid = copyPoint(base.c7_centroid);
  }
  if (isPoint(base.l1_center) && !hand?.L1 && projected.region === 'full_spine') anchors.l1_center = copyPoint(base.l1_center);
  return { ...projected, ...anchors };
}

/**
 * (HW25) Whether hand points recorded on an image of `recorded` size belong on an image of `image` size (each
 * `{ width, height }`). The width must be the same. A shorter image fits only when every point of every visible hand
 * level (levelPoints: absent parts skipped, a head by its centre) lies inside it: toolbar removal cuts only a bottom
 * strip and keeps the x/y origin. Callers run it only for a side with a hand level the film shows.
 */
export function frameFits({ hand, recorded, image }) {
  if (recorded?.width !== image?.width) return false;
  if (image.height >= recorded.height) return true;
  const inside = ([x, y]) => x >= 0 && x < image.width && y >= 0 && y < image.height;
  return LEVEL_CODES.every(code => !hand?.[code]?.visible || levelPoints(code, hand[code].geometry).every(inside));
}

/**
 * (§4.4) The rewritten annotation file: `toLabelRecord` over the merged `levels` and the new `model`, so every hand
 * level's state is re-derived against the new model and every untouched level reads `segmented`. `comment` is the old
 * record's, `study` supplies the file name, view and flags, `image` is `{ file, sha256, width, height }`, `modelInfo`
 * `{ name, version }`, and `savedAt` and `appVersion` are written as given (HW23). `mask` (`{ pixels, width, height,
 * labels }`, the decoded `mask_png`) gives the untouched bodies their outlines; with null every contour is null.
 */
export function mergedRecord({ levels, model, region, comment, study, image, modelInfo, appVersion, savedAt, mask }) {
  const editor = { region, levels, model, comment };
  const contours = mask
    ? levelContours(mask.pixels, mask.width, mask.height, mask.labels, { levels, model })
    : Object.fromEntries(LEVEL_CODES.map(code => [code, null]));
  return toLabelRecord({ editor, study, image, model: modelInfo, appVersion, savedAt, contours });
}

// ---------- the review test (HW9) ----------

/** (HW9) How far a reviewed point, or a head's radius, may move and still be where it was reviewed, in pixels. */
export const REVIEW_TOLERANCE = 2;

// The circles of a levels map's two heads (as levelsFromGeometry or recordLevels give them) as `{ center, radius }`.
const headCircles = levels => HEADS.map(code => levels[code]).filter(Boolean).map(({ center, radius }) => ({ center, radius }));

// Whether every circle of `from` pairs with a distinct circle of `into`, its centre within `tolerance` (Euclidean) and
// its radius too, over every assignment (there are at most two of each), so the better pairing is taken.
function pairsInto(from, into, tolerance, taken = new Set(), i = 0) {
  if (i === from.length) return true;
  return into.some((circle, j) => !taken.has(j) && centreDistance(from[i], circle) <= tolerance
    && Math.abs(from[i].radius - circle.radius) <= tolerance && pairsInto(from, into, tolerance, new Set([...taken, j]), i + 1));
}

// (HW9) Whether the heads the reviewer saw are still where they were, as a set, never by slot: every shown head that is
// not a hand head pairs with a distinct reviewed head, and no more reviewed heads are left over than there are hand
// heads the reviewed heads do not hold. Each hand circle takes out one shown circle equal to it (1e-6), and one reviewed
// circle equal to it, so an untouched head can never pair with the spot where the hand head was reviewed (final review
// FW-1); a hand head the reviewer did not see where it is now (it moved since) leaves one reviewed head unpaired.
function headsStayed({ was, now, hands, tolerance }) {
  const shown = headCircles(now);
  const reviewed = headCircles(was);
  let found = 0;
  for (const hand of hands) {
    const k = shown.findIndex(circle => sameDisc(circle, hand));
    if (k >= 0) shown.splice(k, 1);
    const j = reviewed.findIndex(circle => sameDisc(circle, hand));
    if (j >= 0) {
      reviewed.splice(j, 1);
      found += 1;
    }
  }
  return pairsInto(shown, reviewed, tolerance) && reviewed.length - shown.length <= hands.length - found;
}

/**
 * (HW9) The codes whose levels moved between the film a reviewer saw (`before`) and the film now (`after`), both study
 * geometries read as the study reads them (`levelsFromGeometry`), in LEVEL_CODES order. `exclude` is the hand codes the
 * film shows, left out; `handHeads` the shown hand heads' circles (`{ center, radius }`).
 * - A change of region moves every code placed on either side.
 * - Otherwise each code that is not a head is moved unless its two levels agree within `tolerance` (`pointsWithin`: a
 *   level or a part present on one side only is moved).
 * - The heads are compared as a set (`headsStayed`); when they fail, FH1 and FH2 are moved.
 * @returns {string[]}
 */
export function reviewMoves({ before, after, beforeRegion, afterRegion, exclude = [], handHeads = [], tolerance = REVIEW_TOLERANCE }) {
  const was = levelsFromGeometry(before ?? null);
  const now = levelsFromGeometry(after ?? null);
  const counted = LEVEL_CODES.filter(code => !exclude.includes(code));
  if (beforeRegion !== afterRegion) return counted.filter(code => was[code] != null || now[code] != null);
  const moved = new Set(counted.filter(code => kindOf(code) !== 'circle' && !pointsWithin(code, was[code], now[code], tolerance)));
  const hands = handHeads.map(discOf).filter(Boolean);
  if (!headsStayed({ was, now, hands, tolerance })) HEADS.forEach(code => moved.add(code));
  return counted.filter(code => moved.has(code));
}

// ---------- the unsaved rule (HW12, §4.6) ----------

// A level as the unsaved test compares it: a centroid body (C7) without its centroid part, since the study never holds a
// placed one (levels.js bodyFrom) while the record keeps it; one left with no part at all is null.
function withoutCentroid(code, geometry) {
  if (geometry == null || !hasCentroid(code)) return geometry ?? null;
  const { centroid: _centroid, ...parts } = geometry;
  return Object.values(parts).every(part => part == null) ? null : parts;
}

// Two lists of head circles are one set: as many of each, paired one to one within 1e-6.
const sameHeadSet = (a, b) => a.length === b.length && pairsInto(a, b, SAME_EPS);

/**
 * (§4.6) Whether edits were committed to the film after its last save: some level the study's projection covers
 * (`projectsLevel` against an editor `{ region: studyRegion(study) }`) shows something other than both the old model's
 * level (`oldModel`, a study geometry or null) and the annotation file's (`record`, parsed, or null; its level counts
 * when visible and placed, else null). Null equals null. C7 is compared without its centroid part. The heads are
 * compared as sets (1e-6), never by slot. A study showing the model an old re-run left is not unsaved. Only
 * `hasUnsavedEdits` calls it.
 */
export function hasCommittedEdits({ study, oldModel, record }) {
  const shown = levelsFromGeometry(study?.geometry ?? null);
  const model = levelsFromGeometry(oldModel ?? null);
  const read = recordLevels(record);
  const saved = Object.fromEntries(LEVEL_CODES.map(code => [code, read[code]?.visible && read[code].geometry ? read[code].geometry : null]));
  const editor = { region: studyRegion(study) };
  const covered = LEVEL_CODES.filter(code => projectsLevel(code, editor, study));
  const edited = covered.some((code) => {
    if (kindOf(code) === 'circle') return false;
    const now = withoutCentroid(code, shown[code]);
    return !sameGeometry(now, withoutCentroid(code, model[code])) && !sameGeometry(now, withoutCentroid(code, saved[code]));
  });
  if (edited) return true;
  if (!covered.some(code => kindOf(code) === 'circle')) return false;
  const heads = headCircles(shown);
  return !sameHeadSet(heads, headCircles(model)) && !sameHeadSet(heads, headCircles(saved));
}

/**
 * (HW12) THE unsaved rule, for re-runs, the Re-segment batch and imports: the film's editor holds edits (`held`), or its
 * qc says landmark edits were committed and some were committed after the last save (`hasCommittedEdits`). A
 * discarded, never-saved film shows the old model, so it is not unsaved.
 */
export function hasUnsavedEdits({ held, study, oldModel, record }) {
  return Boolean(held) || (study?.qc?.manual_edits?.landmarks === true && hasCommittedEdits({ study, oldModel, record }));
}

// ---------- an import's two sides (design §4.8; P13, P15, P21; plan Task 9) ----------

// When a record was saved, as a time, or null when `saved_at` is absent or does not parse. Date.parse is handed strings
// only: it would read a number as a year.
const timeOf = (value) => {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? null : time;
};

// (P15) Whether the bundle's side is the newer: both times parse and the bundle's is strictly later. A tie, or a time
// that does not parse, keeps the local side.
const bundleIsNewer = (localSavedAt, bundleSavedAt) => {
  const local = timeOf(localSavedAt);
  const bundle = timeOf(bundleSavedAt);
  return local !== null && bundle !== null && bundle > local;
};

// Two hand levels are the same when their visibility is and their geometry is (sameGeometry, 1e-6; a circle by its
// centre and radius).
const sameHandLevel = (a, b) => a.visible === b.visible && sameGeometry(a.geometry ?? null, b.geometry ?? null);

// One side's hand heads, each with the femur it came from (P13): the index of a base circle, or null when unknown.
// A shown head's reference is its model circle, else its own circle; a hidden one's the circle it hid (withHeadOrigins).
// The side's referenced heads find their femurs in one matchHeads call. A hidden head with no reference finds its femur
// by elimination: the one usable base circle left unmatched by the side's shown hand heads' references plus its study's
// circles less those heads' own circles (1e-6); unknown when none or two are left. `elimination` is kept for pairing.
function sideHeads(side, hand, pool, study) {
  const heads = HEADS.filter(code => hand?.[code]).map((code) => {
    const entry = hand[code];
    const shown = entry.visible !== false;
    const own = shown ? discOf(entry.geometry) : null;
    const ref = shown ? (discOf(entry.modelCircle) ?? own) : discOf(entry.modelCircle);
    return { side, code, entry, shown, own, ref, femur: null };
  });
  const referenced = heads.filter(head => head.ref);
  matchHeads(pool, referenced.map(head => head.ref)).forEach((k, i) => { referenced[i].femur = k; });

  const shownHeads = heads.filter(head => head.shown);
  const studyCircles = (Array.isArray(study?.femoral_circles) ? study.femoral_circles : []).map(slotDisc).filter(Boolean)
    .filter(circle => !shownHeads.some(head => head.own && sameDisc(head.own, circle)));
  const elimination = [...shownHeads.map(head => head.ref).filter(Boolean), ...studyCircles];
  const unreferenced = heads.filter(head => !head.shown && !head.ref);
  if (unreferenced.length > 0) {
    const taken = new Set(matchHeads(pool, elimination).filter(k => k !== null));
    const left = pool.map((circle, k) => (circle && !taken.has(k) ? k : -1)).filter(k => k >= 0);
    for (const head of unreferenced) head.femur = left.length === 1 ? left[0] : null;
  }
  return { heads, elimination };
}

// (P13) The pairs of hand heads from the two sides, in this order: shown with shown (the same known femur, then the
// unknown ones through one matchHeads call over their own circles), hidden with shown (the local side's hidden heads
// first), hidden with hidden (the same femur or either unknown, then any two left over, a pair that is a conflict).
function pairHeads(local, bundle) {
  const pairs = [];
  const paired = new Set();
  const free = head => !paired.has(head);
  const pair = (a, b, forced = false) => {
    const [l, d] = a.side === 'local' ? [a, b] : [b, a];
    pairs.push({ local: l, bundle: d, forced });
    paired.add(l);
    paired.add(d);
  };

  for (const l of local.heads.filter(head => head.shown && head.femur !== null)) {
    const b = bundle.heads.find(head => head.shown && free(head) && head.femur === l.femur);
    if (b) pair(l, b);
  }
  const unknownShown = side => side.heads.filter(head => head.shown && free(head) && head.femur === null && head.own);
  const localUnknown = unknownShown(local);
  const bundleUnknown = unknownShown(bundle);
  matchHeads(bundleUnknown.map(head => head.own), localUnknown.map(head => head.own))
    .forEach((j, i) => { if (j !== null) pair(localUnknown[i], bundleUnknown[j]); });

  for (const [hiding, other] of [[local, bundle], [bundle, local]]) {
    for (const head of hiding.heads.filter(h => !h.shown && free(h))) {
      const candidates = other.heads.filter(h => h.shown && free(h)
        && (head.femur === null || h.femur === null || h.femur === head.femur));
      let mate = candidates.length === 1 ? candidates[0] : null;
      if (candidates.length > 1) {
        const taken = new Set(matchHeads(candidates.map(h => h.own), hiding.elimination).filter(k => k !== null));
        const left = candidates.filter((_, k) => !taken.has(k));
        if (left.length === 1) mate = left[0];
      }
      if (mate) pair(head, mate);
    }
  }

  const hidden = side => side.heads.filter(head => !head.shown && free(head));
  for (const l of hidden(local)) {
    const b = hidden(bundle).find(head => l.femur === null || head.femur === null || head.femur === l.femur);
    if (b) pair(l, b);
  }
  for (const l of hidden(local)) {
    const b = hidden(bundle)[0];
    if (b) pair(l, b, true);
  }
  return { pairs, unpaired: { local: local.heads.filter(free), bundle: bundle.heads.filter(free) } };
}

/**
 * (Design §4.8; P13, P15, P21) The hand levels an import keeps for a film the library holds, from this library's
 * (`local`) and the bundle's (`bundle`), each shaped like `handLevels` (heads with `withHeadOrigins` applied).
 * - A code that is hand work on one side takes that side's level. On both sides, a code whose visibility or geometry
 *   differs (sameGeometry, 1e-6) is a conflict, settled by `choice`: `'library'` takes this library's, `'bundle'` the
 *   bundle's, `'newer'` the side whose `saved_at` (`localSavedAt`, `bundleSavedAt`) is the later that parses, this
 *   library's on a tie or when a time does not parse.
 * - Heads pair by femur, never by id or plain distance (P13): `basePool` is the base's `femoral_circles`, `localStudy`
 *   and `bundleStudy` the two sides' study geometries, their `[x, y, r]` slots read as `{ center, radius }`. Paired
 *   heads that differ (visibility or circle), and two hidden heads on different femurs, are a conflict; a paired head
 *   takes the local code. Unpaired heads come in, local ones first, each under its own code when free, else the first
 *   free one; when more than two would, the preferred side keeps all its heads, the other side's fill the free codes
 *   (a head on a femur no kept head has, then shown before hidden, then FH1 before FH2) and the rest are dropped, each
 *   adding its own code to `conflicts`.
 * Returns `{ hand, from, conflicts }`: `hand` shaped like `handLevels` (copies), `from` each code's side (`'local'` or
 * `'bundle'`), `conflicts` the codes the choice settled (a code can appear twice). Never mutates its arguments.
 */
export function combineHand({ local, bundle, choice, localSavedAt, bundleSavedAt, basePool = [], localStudy = null, bundleStudy = null }) {
  const preferred = choice === 'library' ? 'local'
    : choice === 'bundle' ? 'bundle'
      : (bundleIsNewer(localSavedAt, bundleSavedAt) ? 'bundle' : 'local');
  const sides = { local: local ?? {}, bundle: bundle ?? {} };
  const taken = {};
  const conflicts = [];

  for (const code of LEVEL_CODES) {
    if (kindOf(code) === 'circle') continue;
    const mine = sides.local[code];
    const theirs = sides.bundle[code];
    if (!mine && !theirs) continue;
    if (!theirs) taken[code] = { side: 'local', entry: mine };
    else if (!mine) taken[code] = { side: 'bundle', entry: theirs };
    else if (sameHandLevel(mine, theirs)) taken[code] = { side: 'local', entry: mine };
    else {
      conflicts.push(code);
      taken[code] = { side: preferred, entry: preferred === 'local' ? mine : theirs };
    }
  }

  const pool = (Array.isArray(basePool) ? basePool : []).map(slotDisc);
  const { pairs, unpaired } = pairHeads(sideHeads('local', sides.local, pool, localStudy),
    sideHeads('bundle', sides.bundle, pool, bundleStudy));
  const heads = {};
  for (const { local: l, bundle: b, forced } of pairs) {
    const differs = forced || l.shown !== b.shown || (l.shown && !sameGeometry(l.entry.geometry ?? null, b.entry.geometry ?? null));
    if (differs) conflicts.push(l.code);
    heads[l.code] = differs && preferred === 'bundle' ? b : l;
  }
  const place = (head) => {
    const code = heads[head.code] ? HEADS.find(c => !heads[c]) : head.code;
    if (!code) return false;
    heads[code] = head;
    return true;
  };
  if (pairs.length + unpaired.local.length + unpaired.bundle.length <= HEADS.length) {
    [...unpaired.local, ...unpaired.bundle].forEach(place);
  } else {
    const [kept, other] = preferred === 'local' ? [unpaired.local, unpaired.bundle] : [unpaired.bundle, unpaired.local];
    kept.forEach(place);
    const keptFemurs = new Set(pairs.flatMap(p => [p.local.femur, p.bundle.femur]).concat(kept.map(head => head.femur))
      .filter(femur => femur !== null));
    const rank = head => [head.femur !== null && !keptFemurs.has(head.femur) ? 0 : 1, head.shown ? 0 : 1, HEADS.indexOf(head.code)];
    const order = [...other].sort((a, b) => {
      const [ra, rb] = [rank(a), rank(b)];
      return ra[0] - rb[0] || ra[1] - rb[1] || ra[2] - rb[2];
    });
    for (const head of order) if (!place(head)) conflicts.push(head.code);
  }
  for (const [code, head] of Object.entries(heads)) taken[code] = { side: head.side, entry: head.entry };

  const hand = {};
  const from = {};
  for (const code of LEVEL_CODES) {
    if (!taken[code]) continue;
    hand[code] = structuredClone(taken[code].entry);
    from[code] = taken[code].side;
  }
  return { hand, from, conflicts };
}

/**
 * (Design §4.8, P15) The comment an import leaves: the bundle's when the local one is null or blank, else the newer
 * side's (the later `saved_at` that parses; this library's on a tie or when a time does not parse). Trimmed; null when
 * neither side has one.
 */
export function mergeComment({ local, bundle, localSavedAt, bundleSavedAt }) {
  const mine = normalizeComment(local);
  const theirs = normalizeComment(bundle);
  if (mine === null || theirs === null) return mine ?? theirs;
  return bundleIsNewer(localSavedAt, bundleSavedAt) ? theirs : mine;
}
