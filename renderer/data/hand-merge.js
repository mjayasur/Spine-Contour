// Hand work through re-runs and imports (design docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md
// §2, §4.1; plan 2026-12-12 Task 2). A level the person moved, placed or hid keeps its place; every other level takes
// the current model's result. This module says what hand work is (HW8), reads it from a label record, merges it over a
// model result (§4.1, P23 for the femoral heads), projects the merge with the model's anchors (HW17), guards the frame
// (HW25) and builds the rewritten record (§4.4). The run core (screens/analysis.js segmentStudy) and the import planner
// (data/bundle.js) both call it.
//
// Pure: no DOM, no store, no I/O. Nothing here mutates its arguments, and nothing it returns shares a point array with
// them. Points are [x, y] in pixels of the stored image, origin top-left.

import {
  LEVEL_CODES, kindOf, levelsFromGeometry, filmTypeDefaults, matchHeads, headsInStep, levelPoints,
} from './levels.js';
import { recordLevels, recordHeadModels, toLabelRecord, isPlainRecord } from './label-record.js';
import { projectGeometry, projectsLevel } from './level-projection.js';
import { levelContours } from './contours.js';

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

/**
 * (HW8) Whether a raw record level or head is hand work: its state is `edited` or `manual`, whatever its source, or it
 * is `not_visible` with source `annotator` (hidden by hand). `annotator` + `segmented` (switched off and on again) and
 * `annotator` + `not_placed` are not.
 */
export function isHandEntry(raw) {
  if (!raw || typeof raw !== 'object') return false;
  return raw.state === 'edited' || raw.state === 'manual' || (raw.state === 'not_visible' && raw.source === 'annotator');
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
 * `{ visible, source, geometry }`; a level hidden by hand is `{ visible: false, source: 'annotator', geometry: null }`.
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
    const entry = visible ? { visible, source, geometry } : { visible: false, source: 'annotator', geometry: null };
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
