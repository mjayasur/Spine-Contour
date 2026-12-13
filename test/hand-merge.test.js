// Hand work through re-runs and imports (plan 2026-12-12 Tasks 2 and 3; design §2 HW8, HW9, HW12, HW17, HW25 and §4.1,
// §4.6; ruling P23): what hand work is, reading it from a label record, the merge over a new model result, the projection
// with the model's anchors, the frame guard, the rewritten record, the 2 px review test and the unsaved rule. Pure: every fixture is inline (the label record example is read
// from docs/, as test/label-record.test.js reads it). In the comments a circle is written [x, y, r]: inside
// `femoral_circles` that is the stored slot; a `modelCircle` or a hand head's circle is { center: [x, y], radius: r }.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  isHandEntry, recordProblem, handLevels, withHeadOrigins, mergeLevels, handShown, projectMerged, frameFits,
  mergedRecord, REVIEW_TOLERANCE, reviewMoves, hasCommittedEdits, hasUnsavedEdits, combineHand, mergeComment,
} from '../renderer/data/hand-merge.js';
import { LABEL_SCHEMA, recordLevels, recordHeadModels } from '../renderer/data/label-record.js';
import { matchHeads, headsInStep, levelsFromGeometry, levelPoints, revertLevel } from '../renderer/data/levels.js';
import { projectGeometry } from '../renderer/data/level-projection.js';
import { predictionMatchesStudy } from '../renderer/data/predictions.js';
import { studyRegion } from '../renderer/data/cervical.js';
import { validateAgainst } from './fixtures/schema-check.js';

const SCHEMA = JSON.parse(fs.readFileSync(new URL('../docs/design/level-editor/label-record.schema.json', import.meta.url), 'utf8'));
const EXAMPLE = JSON.parse(fs.readFileSync(new URL('../docs/design/level-editor/label-record.example.json', import.meta.url), 'utf8'));
const SHA = 'a'.repeat(64);

// ---------- fixtures ----------

function body(x, y) {
  return {
    superior: [[x, y], [x + 10, y]],
    inferior: [[x, y + 10], [x + 10, y + 10]],
    quadrilateral: [[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10]],
  };
}

// A lumbar film with L3 missing (as test/levels.test.js:31): L1, L2, L4, L5, S1 and both femoral heads.
function lumbarGeometry() {
  return {
    region: 'lumbar',
    vertebrae: { L1: body(10, 10), L2: body(10, 30), L4: body(10, 70), L5: body(10, 90) },
    s1_superior: [[10, 110], [20, 110]],
    femoral_circles: [[10, 140, 5], [20, 140, 5]],
  };
}

// The same film with L3 found too.
function lumbarWithL3() {
  const geometry = lumbarGeometry();
  geometry.vertebrae = { ...geometry.vertebrae, L3: body(10, 50) };
  return geometry;
}

const FILM_FIELDS = { image_width: 400, image_height: 600, source_sha256: SHA, coordinate_space: 'original_image', anterior_side: 'left' };

function cervicalBase() {
  return {
    ...FILM_FIELDS,
    region: 'cervical',
    vertebrae: {
      C2: { superior: null, inferior: [[40, 20], [50, 20]], quadrilateral: null },
      C3: body(10, 30), C4: body(10, 50), C5: body(10, 70), C6: body(10, 90), C7: body(10, 110),
    },
    c2_centroid: [45, 12],
    c7_centroid: [15, 115],
    t1_superior: [[10, 130], [20, 130]],
  };
}

function fullSpineBase() {
  const cervical = cervicalBase();
  const lumbar = lumbarWithL3();
  return {
    ...cervical, ...lumbar, region: 'full_spine', anterior_side: 'left',
    vertebrae: { ...cervical.vertebrae, ...lumbar.vertebrae },
    c7_centroid: [5, 5], l1_center: [7, 7], hip_midpoint: [15, 140],
  };
}

// The editor shape of a body moved by `dx` pixels.
const moved = (x, y, dx = 6) => ({ superior: [[x + dx, y], [x + 10 + dx, y]], inferior: [[x + dx, y + 10], [x + 10 + dx, y + 10]] });
const handBody = geometry => ({ visible: true, source: 'annotator', geometry });
const HIDDEN = Object.freeze({ visible: false, source: 'annotator', geometry: null });

const disc = ([x, y, r]) => ({ center: [x, y], radius: r });
const shownHead = (circle, modelCircle = null, rim = null) => ({
  visible: true, source: 'annotator', geometry: { ...disc(circle), rim }, ...(modelCircle ? { modelCircle: disc(modelCircle) } : {}),
});
const hiddenHead = (modelCircle = null) => ({ visible: false, source: 'annotator', geometry: null, ...(modelCircle ? { modelCircle: disc(modelCircle) } : {}) });
const heads = circles => ({ region: 'lumbar', femoral_circles: circles });
const centre = entry => entry?.geometry?.center ?? null;

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

// A record (the example's levels) with these femoral heads.
function recordWithHeads(femoralHeads) {
  const record = structuredClone(EXAMPLE);
  record.femoral_heads = femoralHeads;
  return record;
}
const hiddenEntry = id => ({ id, state: 'not_visible', source: 'annotator', edited_points: [] });
const manualEntry = (id, [x, y, r]) => ({
  id, state: 'manual', source: 'annotator', edited_points: ['center', 'radius'], center: [x, y], radius: r, rim: null, model_circle: null,
});

// mergedRecord's other arguments, for a lumbar film.
const RECORD_ARGS = {
  region: 'lumbar', comment: 'L5 sacralised', study: { fileName: 'film_001.png', view: 'Standing lateral' },
  image: { file: 'film_001.png', sha256: SHA, width: 400, height: 600 }, modelInfo: { name: 'hrnet', version: '2026-09-01' },
  appVersion: '1.8.0', savedAt: '2026-12-01T10:00:00.000Z', mask: null,
};

// ---------- what hand work is ----------

test('isHandEntry follows HW8 for every state and source', () => {
  // (Final review FW-2) A level with source `model` and no geometry (`not_placed` or `not_visible`) is a level the model
  // found that the film no longer showed when the file was written: a hide committed and recorded through Mark reviewed
  // (the editor opened with no saved record). It is hidden by hand.
  const cases = [
    ['edited', 'model', true], ['edited', 'annotator', true], ['manual', 'annotator', true],
    ['not_visible', 'annotator', true], ['not_visible', 'film_type', false], ['not_visible', 'model', true],
    ['not_placed', 'model', true], ['not_placed', 'film_type', false],
    ['segmented', 'annotator', false], ['segmented', 'model', false], ['not_placed', 'annotator', false],
  ];
  for (const [state, source, expected] of cases) assert.equal(isHandEntry({ state, source }), expected, `${state}/${source}`);
  assert.equal(isHandEntry(null), false);
  assert.equal(isHandEntry(undefined), false);
});

test('recordProblem accepts records older versions wrote', () => {
  const old = structuredClone(EXAMPLE); delete old.schema; delete old.femoral_heads;
  // the example's C7 is not_visible with no centroid key; make it a placed C7 that has none
  old.levels.C7 = { state: 'manual', source: 'annotator', edited_points: ['sa', 'sp', 'ia', 'ip'],
    corners: { sa: [900, 300], sp: [1000, 300], ia: [900, 380], ip: [1000, 380] }, model_corners: null, contour: null };
  assert.equal(recordProblem(old), null);
  assert.equal(recordLevels(old).C7.geometry.centroid, null);
  assert.equal(recordProblem(EXAMPLE), null, 'the example itself is a record');
});

test('recordProblem names a file that is not a record, and a hand level with no geometry', () => {
  assert.equal(recordProblem([]), 'not a label record');
  assert.equal(recordProblem(null), 'not a label record');
  assert.equal(recordProblem('text'), 'not a label record');
  assert.equal(recordProblem({ levels: 3 }), 'not a label record');
  const headsNotAList = structuredClone(EXAMPLE); headsNotAList.femoral_heads = {};
  assert.equal(recordProblem(headsNotAList), 'not a label record');
  const broken = structuredClone(EXAMPLE); broken.levels.L2.corners = { sa: [1, 1] };  // L2 is edited in the example
  assert.equal(recordProblem(broken), 'a hand-edited level has no usable geometry');
  const manualHead = recordWithHeads([EXAMPLE.femoral_heads[0], { ...manualEntry(2, [10, 10, 5]), radius: 0 }]);
  assert.equal(recordProblem(manualHead), 'a hand-edited level has no usable geometry', 'a placed head with radius 0');
  const strangeSource = structuredClone(EXAMPLE); strangeSource.levels.L3.source = 'somebody';
  assert.equal(recordProblem(strangeSource), 'a hand-edited level has no usable geometry', 'a hand level recordLevels cannot read');
  const noImage = structuredClone(EXAMPLE); delete noImage.image;
  assert.equal(recordProblem(noImage), 'not a label record');
  const zero = structuredClone(EXAMPLE); zero.image.width_px = 0;
  assert.equal(recordProblem(zero), 'not a label record');
  const fraction = structuredClone(EXAMPLE); fraction.image.height_px = 10.5;
  assert.equal(recordProblem(fraction), 'not a label record');
  const shortSha = structuredClone(EXAMPLE); shortSha.image.sha256 = 'abc';
  assert.equal(recordProblem(shortSha), 'not a label record');
  const notVisible = structuredClone(EXAMPLE); notVisible.levels.L4 = { state: 'not_visible', source: 'annotator', edited_points: [] };
  assert.equal(recordProblem(notVisible), null, 'a level hidden by hand holds no geometry, as it should');
});

test('handLevels carries an edited head\'s model circle beside its geometry', () => {
  const hand = handLevels(EXAMPLE);
  assert.deepEqual(hand.FH2.modelCircle, { center: [792, 2302], radius: 143 });
  assert.deepEqual(hand.FH2.geometry, recordLevels(EXAMPLE).FH2.geometry);
  assert.equal('modelCircle' in hand.FH2.geometry, false);
  assert.equal('modelCircle' in hand.L2, false, 'only a head carries one');
  assert.equal(recordHeadModels(EXAMPLE).FH1.state, 'segmented');
  assert.equal(recordHeadModels(EXAMPLE).FH1.modelCircle, null);
});

test('headsInStep says whether the file was written against this stored result', () => {
  const step = {
    FH1: { state: 'segmented', circle: disc([100, 500, 40]), modelCircle: null },
    FH2: { state: 'edited', circle: disc([300, 500, 40]), modelCircle: disc([301, 500, 40]) },
  };
  assert.equal(headsInStep(step, heads([[100, 500, 40], [301, 500, 40]])), true);
  assert.equal(headsInStep(step, heads([[301, 500, 40], [100, 500, 40]])), false);
  const placed = {
    FH1: { state: 'not_visible', circle: null, modelCircle: null },
    FH2: { state: 'manual', circle: disc([150, 400, 20]), modelCircle: null },
  };
  assert.equal(headsInStep(placed, heads([[140, 400, 20]])), true);
  assert.equal(headsInStep(placed, heads([[140, 400, 20], [150, 400, 20]])), false, 'a placed head\'s slot holds a circle');
  assert.equal(headsInStep(placed, null), false);
  assert.equal(headsInStep(placed, { region: 'lumbar' }), false, 'no femoral_circles array');
});

test('withHeadOrigins gives a hidden head the circle it hid, only when the file is in step', () => {
  const record = recordWithHeads([hiddenEntry(1), manualEntry(2, [150, 400, 20])]);
  const hand = deepFreeze(handLevels(record));
  assert.equal('modelCircle' in hand.FH1, false, 'precondition: a hidden head carries no model circle');
  const origins = withHeadOrigins(hand, record, heads([[140, 400, 20]]));
  assert.deepEqual(origins.FH1.modelCircle, { center: [140, 400], radius: 20 });
  assert.equal(origins.FH1.visible, false);
  assert.equal(origins.FH2, hand.FH2, 'the placed head is left as it is');
  assert.equal(withHeadOrigins(hand, record, heads([[140, 400, 20], [150, 400, 20]])), hand, 'out of step: unchanged');
  assert.equal(withHeadOrigins(hand, record, null), hand, 'no stored result: unchanged');
  assert.equal('modelCircle' in hand.FH1, false, 'the input hand is not mutated');
});

test('matchHeads keeps the most pairs, then the smallest total distance', () => {
  const pool = [{ center: [300, 500], radius: 50 }, { center: [320, 505], radius: 48 }];
  assert.deepEqual(matchHeads(pool, pool), [0, 1]);
  assert.deepEqual(matchHeads(pool, [{ center: [315, 500], radius: 50 }]), [1]);  // alone, nearest wins
  assert.deepEqual(matchHeads(pool, [{ center: [315, 500], radius: 50 }, { center: [320, 505], radius: 48 }]), [0, 1]);
  assert.deepEqual(matchHeads(pool, [{ center: [900, 500], radius: 40 }]), [null]);  // outside both radii
});

test('matchHeads breaks a tie by reference order, then pool order', () => {
  const one = [{ center: [100, 100], radius: 20 }];
  assert.deepEqual(matchHeads(one, [{ center: [110, 100], radius: 20 }, { center: [90, 100], radius: 20 }]), [0, null]);
  const twins = [{ center: [100, 100], radius: 20 }, { center: [100, 100], radius: 20 }];
  assert.deepEqual(matchHeads(twins, [{ center: [105, 100], radius: 20 }]), [0]);
  assert.deepEqual(matchHeads([], [{ center: [1, 1], radius: 1 }]), [null]);
  assert.deepEqual(matchHeads(one, []), []);
  // most pairs beats a smaller total
  const spread = [{ center: [0, 0], radius: 10 }, { center: [15, 0], radius: 10 }];
  assert.deepEqual(matchHeads(spread, [{ center: [6, 0], radius: 10 }, { center: [-3, 0], radius: 10 }]), [1, 0],
    'two pairs (9 + 3) beat one nearer pair (6) that would leave the second reference out');
});

test('handLevels keeps moved, placed and hidden-by-hand levels and nothing else', () => {
  assert.deepEqual(Object.keys(handLevels(EXAMPLE)).sort(), ['FH2', 'L2', 'L3']);  // the example's edited, manual, edited head
  const hiding = structuredClone(EXAMPLE);
  hiding.levels.L5 = { state: 'not_visible', source: 'annotator', edited_points: [] };
  hiding.levels.L4 = { ...hiding.levels.L4, source: 'annotator' };  // switched off and on again: still segmented
  const hand = handLevels(hiding);
  assert.deepEqual(hand.L5, { visible: false, source: 'annotator', geometry: null });
  assert.equal(hand.L4, undefined);
  assert.deepEqual(hand.L3, recordLevels(EXAMPLE).L3);
});

test('handLevels reads a model level the file holds with no geometry as hidden by hand (final review FW-2)', () => {
  // What Mark reviewed writes for a film whose committed edits hid L5 (shown by default) and C3 (hidden by default on a
  // lumbar film, but the model found it) and the second head, with no annotation file before.
  const record = structuredClone(EXAMPLE);
  record.levels.L5 = { state: 'not_placed', source: 'model', edited_points: [] };
  record.levels.C3 = { state: 'not_visible', source: 'model', edited_points: [] };
  record.femoral_heads = [EXAMPLE.femoral_heads[0], { id: 2, state: 'not_placed', source: 'model', edited_points: [] }];
  const hand = handLevels(record);
  assert.deepEqual(hand.L5, HIDDEN);
  assert.deepEqual(hand.C3, HIDDEN);
  assert.deepEqual(hand.FH2, HIDDEN);
  assert.equal(hand.L4, undefined, 'a segmented level is not hand work');
  assert.equal(hand.C4, undefined, 'a level the film type hides is not hand work');
  assert.equal(recordProblem(record), null, 'a hide holds no geometry, as it should');
});

// ---------- the merge ----------

test('mergeLevels: a hand level wins, others take the base, a dropped level is not resurrected', () => {
  const base = lumbarGeometry(); delete base.vertebrae.L5;
  const placedL5 = { superior: [[10, 90], [20, 90]], inferior: [[10, 100], [20, 100]] };
  const hand = { L4: handBody(moved(10, 70)), L5: handBody(placedL5) };
  const { levels, model } = mergeLevels({ base, region: 'lumbar', hand, previous: null });
  assert.deepEqual(levels.L4.geometry, hand.L4.geometry);
  assert.equal(levels.L4.source, 'annotator');
  assert.deepEqual(levels.L1, { visible: true, source: 'model', geometry: model.L1 });
  assert.deepEqual(levels.L1.geometry, levelsFromGeometry(base).L1);
  assert.deepEqual(levels.L5, hand.L5);
  assert.equal(model.L5, null);
  assert.deepEqual(levels.C3, { visible: false, source: 'film_type', geometry: null }, 'a lumbar film hides the cervical levels');
  const dropped = mergeLevels({ base, region: 'lumbar', hand: { L4: hand.L4 }, previous: null });
  assert.equal(dropped.levels.L5.geometry, null);
  assert.equal(dropped.levels.L5.source, 'film_type');
  assert.equal(Object.keys(dropped.levels).length, 16);
});

test('mergeLevels: hidden by hand stays hidden where the model finds the level', () => {
  const { levels, model } = mergeLevels({ base: lumbarGeometry(), region: 'lumbar', hand: { L5: HIDDEN }, previous: null });
  assert.equal(levels.L5.visible, false);
  assert.equal(levels.L5.geometry, null);
  assert.ok(model.L5, 'the model still has its L5');
});

test('mergeLevels keeps T1 and T4 hand levels on a lumbar film', () => {
  const hand = {
    T1: handBody({ superior: [[10, 2], [20, 2]] }),
    T4: { visible: true, source: 'annotator', geometry: { centroid: [15, 1] } },
  };
  const { levels } = mergeLevels({ base: lumbarGeometry(), region: 'lumbar', hand, previous: null });
  assert.deepEqual(levels.T1, hand.T1);
  assert.deepEqual(levels.T4, hand.T4);
});

test('mergeLevels with no base takes the hand levels and the film type\'s defaults', () => {
  const { levels, model } = mergeLevels({ base: null, region: 'lumbar', hand: { L4: handBody(moved(10, 70)) }, previous: null });
  assert.equal(Object.values(model).every(value => value === null), true);
  assert.deepEqual(levels.L4.geometry, moved(10, 70));
  assert.deepEqual(levels.L1, { visible: true, source: 'film_type', geometry: null });
  assert.deepEqual(levels.FH1, { visible: true, source: 'film_type', geometry: null });
});

test('non-hand heads follow the base\'s slot order, so the study, the stored result and the file agree', () => {
  const base = heads([[302, 501, 40], [99, 499, 40]]);
  const { levels, model, hand, rekey } = mergeLevels({ base, region: 'lumbar', hand: {}, previous: heads([[100, 500, 40], [300, 500, 40]]) });
  assert.deepEqual(centre(levels.FH1), [302, 501]);
  assert.deepEqual(centre(levels.FH2), [99, 499]);
  assert.equal(levels.FH1.source, 'model');
  assert.deepEqual(model.FH1, levelsFromGeometry(base).FH1);
  assert.deepEqual(model.FH2, levelsFromGeometry(base).FH2);
  assert.deepEqual(hand, {});
  assert.deepEqual(rekey, {});
  const record = mergedRecord({ ...RECORD_ARGS, levels, model });
  assert.equal(record.femoral_heads[0].state, 'segmented');
  assert.equal(record.femoral_heads[1].state, 'segmented');
});

test('an edited head dragged toward the other femur keeps its own femur', () => {
  const base = heads([[300, 500, 50], [320, 505, 48]]);
  const previous = heads([[315, 500, 50], [320, 505, 48]]);
  const hand = { FH1: shownHead([315, 500, 50], [300, 500, 50]) };
  const merged = mergeLevels({ base, region: 'lumbar', hand, previous });
  assert.deepEqual(merged.levels.FH1, { visible: true, source: 'annotator', geometry: hand.FH1.geometry });
  assert.deepEqual(merged.model.FH1.center, [300, 500]);
  assert.deepEqual(centre(merged.levels.FH2), [320, 505]);
  assert.equal(merged.levels.FH2.source, 'model');
  assert.deepEqual(merged.rekey, { FH1: 'FH1' });
  assert.deepEqual(merged.hand.FH1.modelCircle, { center: [300, 500], radius: 50 });
  // With no previous film to place the other head, the hand head still finds its femur by the circle it was edited
  // from, not by where it sits (7 px from the other femur's circle, 15 px from its own).
  const alone = mergeLevels({ base, region: 'lumbar', hand, previous: null });
  assert.deepEqual(alone.levels.FH1.geometry, hand.FH1.geometry);
  assert.deepEqual(alone.model.FH1.center, [300, 500]);
  assert.deepEqual(centre(alone.levels.FH2), [320, 505]);
  assert.deepEqual(alone.rekey, { FH1: 'FH1' });
});

test('a hand head takes the slot of its model counterpart', () => {
  const rim = [[260, 500], [340, 500], [300, 460]];
  const hand = { FH1: shownHead([300, 500, 40], [301, 500, 40], rim) };  // an older run listed it first
  const base = heads([[100, 500, 40], [301, 500, 40]]);
  for (const previous of [heads([[300, 500, 40], [100, 500, 40]]), null]) {
    const merged = mergeLevels({ base, region: 'lumbar', hand, previous });
    assert.deepEqual(merged.levels.FH2.geometry, { center: [300, 500], radius: 40, rim });
    assert.equal(merged.levels.FH2.source, 'annotator');
    assert.deepEqual(merged.model.FH2.center, [301, 500]);
    assert.deepEqual(centre(merged.levels.FH1), [100, 500]);
    assert.equal(merged.levels.FH1.source, 'model');
    assert.deepEqual(Object.keys(merged.hand), ['FH2']);
    assert.deepEqual(merged.hand.FH2.modelCircle, { center: [301, 500], radius: 40 });
    assert.deepEqual(merged.rekey, { FH1: 'FH2' });
    const record = mergedRecord({ ...RECORD_ARGS, levels: merged.levels, model: merged.model });
    assert.equal(record.femoral_heads.find(head => head.id === 2).state, 'edited');
    assert.equal(record.femoral_heads.find(head => head.id === 1).state, 'segmented');
  }
});

test('a lone hand head is not read as the other head\'s previous position', () => {
  const hand = { FH2: shownHead([300, 500, 40]) };
  const previous = heads([[300, 500, 40]]);  // the study showed only the hand head
  const first = mergeLevels({ base: heads([[100, 500, 40], [350, 500, 40]]), region: 'lumbar', hand, previous });
  assert.deepEqual(centre(first.levels.FH1), [100, 500]);
  assert.equal(first.levels.FH1.source, 'model');
  assert.deepEqual(first.levels.FH2.geometry, hand.FH2.geometry);
  assert.deepEqual(first.model.FH2.center, [350, 500]);
  assert.deepEqual(first.rekey, { FH2: 'FH2' });
  const second = mergeLevels({ base: heads([[350, 500, 40], [100, 500, 40]]), region: 'lumbar', hand, previous });
  assert.deepEqual(second.levels.FH1.geometry, hand.FH2.geometry);
  assert.deepEqual(second.model.FH1.center, [350, 500]);
  assert.deepEqual(centre(second.levels.FH2), [100, 500]);
  assert.equal(second.levels.FH2.source, 'model');
  assert.deepEqual(second.rekey, { FH2: 'FH1' });
  for (const { levels } of [first, second]) {
    const shown = [levels.FH1, levels.FH2].filter(entry => entry.visible && entry.geometry).map(centre);
    assert.equal(shown.some(([x]) => x === 350), false, 'never a second head 50 px from the hand head');
  }
});

test('the untouched head follows its own previous position, never the hand head\'s', () => {
  // The study showed both heads: the hand FH2 at [300,500] and the untouched one at [100,500]. The hand head's own
  // circle is no reference for the other head, so the untouched head takes the circle beside [100,500], not the one
  // farthest from the hand head.
  const hand = { FH2: shownHead([300, 500, 40]) };
  const merged = mergeLevels({ base: heads([[110, 500, 40], [600, 500, 40]]), region: 'lumbar', hand, previous: heads([[300, 500, 40], [100, 500, 40]]) });
  assert.deepEqual(centre(merged.levels.FH1), [110, 500]);
  assert.equal(merged.levels.FH1.source, 'model');
  assert.deepEqual(merged.levels.FH2.geometry, hand.FH2.geometry);
});

test('an identical re-run keeps a hidden head and a placed head beside it as they are', () => {
  // SP-9575's layout
  const hand = { FH1: hiddenHead([140, 400, 20]), FH2: shownHead([150, 400, 20]) };
  const merged = mergeLevels({ base: heads([[140, 400, 20]]), region: 'lumbar', hand, previous: heads([[150, 400, 20]]) });
  assert.deepEqual(merged.levels.FH1, { visible: false, source: 'annotator', geometry: null });
  assert.deepEqual(merged.model.FH1.center, [140, 400]);
  assert.deepEqual(merged.levels.FH2.geometry, hand.FH2.geometry);
  assert.equal(merged.model.FH2, null, 'manual');
  assert.deepEqual(merged.rekey, { FH1: 'FH1', FH2: 'FH2' });
  assert.deepEqual(merged.hand.FH1.modelCircle, { center: [140, 400], radius: 20 });
  assert.equal('modelCircle' in merged.hand.FH2, false);
});

test('at an import with hand heads from both sides, a stale model head in previous takes nothing', () => {
  const base = heads([[300, 500, 50], [320, 505, 48]]);
  const hand = { FH1: hiddenHead([300, 500, 50]), FH2: shownHead([325, 505, 48], [322, 506, 48]) };
  const merged = mergeLevels({ base, region: 'lumbar', hand, previous: heads([[320, 505, 48]]) });
  assert.equal(merged.levels.FH1.visible, false);
  assert.deepEqual(merged.model.FH1.center, [300, 500]);
  assert.deepEqual(merged.levels.FH2.geometry, hand.FH2.geometry);
  assert.deepEqual(merged.model.FH2.center, [320, 505]);
  const editor = { levels: merged.levels, model: merged.model, placing: null, handle: null };
  assert.deepEqual(revertLevel(editor, 'FH2').levels.FH2.geometry.center, [320, 505], 'Revert gives the new model\'s head');
  // Where a stale circle would win a match, it is still not used: here, taking [300,500] would leave the hidden head
  // nearer [360,500] and push the edited head onto the other femur's circle.
  const wide = heads([[300, 500, 50], [360, 500, 50]]);
  const both = { FH1: hiddenHead([340, 500, 50]), FH2: shownHead([386, 500, 30], [385, 500, 30]) };
  const kept = mergeLevels({ base: wide, region: 'lumbar', hand: both, previous: heads([[300, 500, 50]]) });
  assert.equal(kept.levels.FH1.visible, false);
  assert.deepEqual(kept.model.FH1.center, [300, 500]);
  assert.deepEqual(kept.levels.FH2.geometry, both.FH2.geometry);
  assert.deepEqual(kept.model.FH2.center, [360, 500], 'the edited head keeps the circle it was edited from');
  assert.deepEqual(kept.rekey, { FH1: 'FH1', FH2: 'FH2' });
});

test('a head hidden by hand stays hidden when the base finds both heads, in either order', () => {
  const hand = { FH1: { visible: false, source: 'annotator', geometry: null } };
  const previous = heads([[300, 500, 40]]);  // the untouched head
  const first = mergeLevels({ base: heads([[99, 499, 40], [301, 500, 40]]), region: 'lumbar', hand, previous });
  assert.equal(first.levels.FH2.visible, true);
  assert.deepEqual(centre(first.levels.FH2), [301, 500]);
  assert.equal(first.levels.FH2.source, 'model');
  assert.equal(first.levels.FH1.visible, false);
  assert.deepEqual(first.model.FH1.center, [99, 499]);
  const second = mergeLevels({ base: heads([[301, 500, 40], [99, 499, 40]]), region: 'lumbar', hand, previous });
  assert.deepEqual(centre(second.levels.FH1), [301, 500]);
  assert.equal(second.levels.FH1.visible, true);
  assert.equal(second.levels.FH2.visible, false);
  assert.deepEqual(second.model.FH2.center, [99, 499]);
  assert.deepEqual(second.rekey, { FH1: 'FH2' });
  for (const { levels } of [first, second]) {
    const shown = [levels.FH1, levels.FH2].filter(entry => entry.visible);
    assert.equal(shown.length, 1, 'exactly one visible head');
    assert.deepEqual(centre(shown[0]), [301, 500]);
  }
});

test('a base with one circle and no hand heads fills FH1, as the stored result reads it', () => {
  const { levels, model } = mergeLevels({ base: heads([[301, 500, 40]]), region: 'lumbar', hand: {}, previous: heads([[100, 500, 40], [300, 500, 40]]) });
  assert.deepEqual(centre(levels.FH1), [301, 500]);
  assert.equal(levels.FH2.geometry, null);
  assert.equal(levels.FH2.source, 'film_type');
  assert.equal(model.FH2, null);
});

// ---------- the projection ----------

test('handShown lists the hand codes the projection covers, hidden ones too', () => {
  const carrier = { id: 'carrier', region: 'auto', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: lumbarGeometry() };
  const hand = { C3: handBody(moved(10, 30)), L5: HIDDEN, FH2: shownHead([20, 140, 5]), T4: { visible: true, source: 'annotator', geometry: { centroid: [5, 5] } } };
  assert.deepEqual(handShown({ hand, region: 'lumbar', carrier }), ['T4', 'L5', 'FH2']);
  const cervical = { ...carrier, geometry: cervicalBase() };
  assert.deepEqual(handShown({ hand, region: 'cervical', carrier: cervical }), ['C3', 'T4']);
  assert.deepEqual(handShown({ hand: {}, region: 'lumbar', carrier }), []);
});

test('projectMerged keeps the base image fields and anterior side, and the stored result still matches', () => {
  const base = cervicalBase();
  const carrier = { id: 'carrier', region: 'auto', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: base };
  const region = studyRegion(carrier);
  assert.equal(region, 'cervical');
  const merged = mergeLevels({ base, region, hand: { C4: handBody(moved(10, 50)) }, previous: base });
  const geometry = projectMerged({ ...merged, region, carrier, base });
  for (const key of ['image_width', 'image_height', 'source_sha256', 'coordinate_space', 'anterior_side']) {
    assert.equal(geometry[key], base[key], key);
  }
  assert.deepEqual(geometry.vertebrae.C4.superior, moved(10, 50).superior);
  assert.ok(predictionMatchesStudy({ ...carrier, geometry, measurements: {} }, { prediction_id: 'p1', geometry: base, measurements: {} }));
});

test('projectMerged carries the model anchors where C7 and L1 are untouched', () => {
  const base = fullSpineBase();
  const carrier = { id: 'carrier', region: 'full_spine', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: base };
  const project = hand => {
    const merged = mergeLevels({ base, region: 'full_spine', hand, previous: base });
    return {
      merged: projectMerged({ ...merged, region: 'full_spine', carrier, base }),
      own: projectGeometry({ region: 'full_spine', levels: merged.levels, model: merged.model }, carrier),
    };
  };
  const untouched = project({ L4: handBody(moved(10, 70)) });
  assert.deepEqual(untouched.merged.c7_centroid, [5, 5]);
  assert.deepEqual(untouched.merged.l1_center, [7, 7]);
  const c7 = project({ C7: handBody(moved(10, 110)) });
  assert.deepEqual(c7.merged.c7_centroid, c7.own.c7_centroid, 'a hand C7 keeps the projection\'s own');
  assert.notDeepEqual(c7.merged.c7_centroid, [5, 5]);
  assert.deepEqual(c7.merged.l1_center, [7, 7]);
  const l1 = project({ L1: handBody(moved(10, 10)) });
  assert.deepEqual(l1.merged.l1_center, l1.own.l1_center, 'a hand L1 keeps the projection\'s own');
  assert.deepEqual(l1.merged.c7_centroid, [5, 5]);
  // a cervical film takes the model's C7 anchor too
  const cervical = cervicalBase();
  const cervicalCarrier = { ...carrier, region: 'cervical', geometry: cervical };
  const cervicalMerged = mergeLevels({ base: cervical, region: 'cervical', hand: {}, previous: cervical });
  assert.deepEqual(projectMerged({ ...cervicalMerged, region: 'cervical', carrier: cervicalCarrier, base: cervical }).c7_centroid, [15, 115]);
  // a lumbar film keeps the projection's own L1 centre (HW18)
  const lumbar = { ...lumbarGeometry(), l1_center: [7, 7] };
  const lumbarCarrier = { ...carrier, region: 'lumbar', geometry: lumbar };
  const lumbarMerged = mergeLevels({ base: lumbar, region: 'lumbar', hand: {}, previous: lumbar });
  const lumbarProjected = projectMerged({ ...lumbarMerged, region: 'lumbar', carrier: lumbarCarrier, base: lumbar });
  assert.deepEqual(lumbarProjected.l1_center, [15, 15]);
  assert.equal(lumbarProjected.c7_centroid, undefined);
});

test('projectMerged with no base projects the hand levels alone', () => {
  const carrier = { id: 'carrier', region: 'lumbar', predictionId: null, qc: null, geometry: null };
  const merged = mergeLevels({ base: null, region: 'lumbar', hand: { L4: handBody(moved(10, 70)) }, previous: null });
  const geometry = projectMerged({ ...merged, region: 'lumbar', carrier, base: null });
  assert.deepEqual(Object.keys(geometry.vertebrae), ['L4']);
  assert.deepEqual(geometry.femoral_circles, []);
});

// ---------- the frame guard ----------

test('frameFits: same width; a shorter image only when every hand point is inside', () => {
  const hand = { L4: { visible: true, source: 'annotator', geometry: { superior: [[10, 100], [20, 100]], inferior: [[10, 150], [20, 150]] } } };
  assert.equal(frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 400, height: 600 } }), true);
  assert.equal(frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 401, height: 600 } }), false);
  assert.equal(frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 400, height: 700 } }), true, 'a taller image');
});

test('frameFits accepts a shorter image when every hand point is inside', () => {
  const hand = { L4: { visible: true, source: 'annotator', geometry: { superior: [[10, 100], [20, 100]], inferior: [[10, 150], [20, 150]] } } };
  const recorded = { width: 400, height: 600 };
  assert.equal(frameFits({ hand, recorded, image: { width: 400, height: 200 } }), true);
  assert.equal(frameFits({ hand, recorded, image: { width: 400, height: 150 } }), false);  // y = 150 is outside
  const head = { FH1: shownHead([100, 190, 40]) };
  assert.equal(frameFits({ hand: head, recorded, image: { width: 400, height: 191 } }), true, 'a head counts by its centre');
  assert.equal(frameFits({ hand: head, recorded, image: { width: 400, height: 190 } }), false);
  assert.equal(frameFits({ hand: { ...hand, L5: HIDDEN }, recorded, image: { width: 400, height: 200 } }), true, 'a hidden level has no points');
  const partial = { L3: handBody({ superior: [[10, 100], [20, 100]], inferior: null }) };
  assert.equal(frameFits({ hand: partial, recorded, image: { width: 400, height: 101 } }), true, 'an absent part is skipped');
});

// ---------- the rewritten record ----------

test('mergedRecord re-derives states against the new model and keeps the date it is given', () => {
  const base = lumbarWithL3();
  const hand = { L4: handBody(moved(10, 70)), L5: HIDDEN };
  const { levels, model } = mergeLevels({ base, region: 'lumbar', hand, previous: base });
  const record = mergedRecord({ ...RECORD_ARGS, levels, model });
  assert.equal(record.schema, LABEL_SCHEMA);
  assert.equal(record.levels.L4.state, 'edited');
  assert.deepEqual(record.levels.L4.model_corners, { sa: [10, 70], sp: [20, 70], ia: [10, 80], ip: [20, 80] });
  assert.equal(record.levels.L3.state, 'segmented');
  assert.equal(record.levels.L3.contour, null, 'no mask: no contour');
  assert.equal(record.levels.L5.state, 'not_visible');
  assert.equal(record.levels.L5.source, 'annotator');
  assert.equal(record.saved_at, RECORD_ARGS.savedAt);
  assert.equal(record.app_version, RECORD_ARGS.appVersion);
  assert.deepEqual(record.model, { name: 'hrnet', version: '2026-09-01' });
  assert.deepEqual(record.image, { file: 'film_001.png', sha256: SHA, width_px: 400, height_px: 600 });
  assert.equal(record.comment, 'L5 sacralised');
  assert.equal(record.film.region, 'lumbar');
  assert.deepEqual(validateAgainst(SCHEMA, record).errors, []);
  assert.equal(validateAgainst(SCHEMA, record).ok, true);
  assert.equal(recordProblem(record), null);
});

test('mergedRecord outlines the untouched body levels from the mask', () => {
  const base = lumbarWithL3();
  const { levels, model } = mergeLevels({ base, region: 'lumbar', hand: { L4: handBody(moved(10, 70)) }, previous: base });
  const width = 40, height = 120;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const paint = (labelId, x0, y0) => {
    for (let y = y0; y < y0 + 10; y += 1) for (let x = x0; x < x0 + 10; x += 1) pixels[(y * width + x) * 4] = labelId;
  };
  paint(22, 10, 50);  // L3
  paint(23, 10, 70);  // L4
  const record = mergedRecord({ ...RECORD_ARGS, levels, model, mask: { pixels, width, height, labels: { L3: 22, L4: 23 } } });
  assert.ok(Array.isArray(record.levels.L3.contour) && record.levels.L3.contour.length >= 3, 'a segmented level takes its outline');
  assert.equal(record.levels.L4.contour, null, 'an edited level does not');
});

test('the merge never mutates its inputs', () => {
  const base = deepFreeze(lumbarWithL3());
  const previous = deepFreeze(heads([[10, 140, 5], [20, 140, 5]]));
  const hand = deepFreeze({ L4: handBody(moved(10, 70)), L5: { ...HIDDEN }, FH1: shownHead([11, 141, 5], [10, 140, 5]), FH2: hiddenHead([20, 140, 5]) });
  const before = structuredClone({ base, previous, hand });
  const merged = mergeLevels({ base, region: 'lumbar', hand, previous });
  const carrier = deepFreeze({ id: 'carrier', region: 'lumbar', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: base });
  handShown({ hand: merged.hand, region: 'lumbar', carrier });
  projectMerged({ ...merged, region: 'lumbar', carrier, base });
  frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 400, height: 100 } });
  mergedRecord({ ...RECORD_ARGS, levels: merged.levels, model: merged.model });
  const record = deepFreeze(structuredClone(EXAMPLE));
  recordProblem(record);
  withHeadOrigins(handLevels(record), record, base);
  recordHeadModels(record);
  matchHeads(deepFreeze([disc([1, 1, 5])]), deepFreeze([disc([2, 2, 5])]));
  headsInStep(recordHeadModels(record), base);
  levelPoints('L4', hand.L4.geometry);
  assert.deepEqual({ base, previous, hand }, before);
  // and nothing the merge returns shares a point array with its inputs
  assert.notEqual(merged.levels.L4.geometry, hand.L4.geometry);
  assert.notEqual(merged.levels.L1.geometry.superior, base.vertebrae.L1.superior);
  assert.notEqual(merged.levels.FH1.geometry, hand.FH1.geometry);
  assert.equal(Object.values(merged.levels).some(entry => 'modelCircle' in entry), false, 'no model circle reaches the levels');
});

// ---------- the review test (HW9) ----------

// `geometry` with L3's corners shifted by (dx, dy).
function shiftL3(geometry, dx, dy = 0) {
  const out = structuredClone(geometry);
  const shift = ([x, y]) => [x + dx, y + dy];
  const l3 = out.vertebrae.L3;
  out.vertebrae.L3 = { ...l3, superior: l3.superior.map(shift), inferior: l3.inferior.map(shift) };
  return out;
}
const review = (before, after, more = {}) => reviewMoves({ before, after, beforeRegion: 'lumbar', afterRegion: 'lumbar', ...more });

test('reviewMoves: 1.9 px kept, 2.1 px moved, a 1.5/1.5 diagonal moved', () => {
  const before = lumbarWithL3();
  assert.equal(REVIEW_TOLERANCE, 2);
  assert.deepEqual(review(before, structuredClone(before)), []);
  assert.deepEqual(review(before, shiftL3(before, 1.9)), []);
  assert.deepEqual(review(before, shiftL3(before, 0, -2)), [], 'exactly 2 px is kept');
  assert.deepEqual(review(before, shiftL3(before, 2.1)), ['L3']);
  assert.deepEqual(review(before, shiftL3(before, 1.5, 1.5)), ['L3'], 'Euclidean: 2.12 px');
  assert.deepEqual(review(before, shiftL3(before, 1.5, 1.5), { tolerance: 3 }), [], 'the tolerance is a parameter');
});

test('reviewMoves: a level that appears or disappears is moved, a partial endplate gaining a part too', () => {
  assert.deepEqual(review(lumbarGeometry(), lumbarWithL3()), ['L3'], 'appears');
  assert.deepEqual(review(lumbarWithL3(), lumbarGeometry()), ['L3'], 'disappears');
  const partial = lumbarWithL3();
  partial.vertebrae.L3 = { ...partial.vertebrae.L3, inferior: null, quadrilateral: null };
  assert.deepEqual(review(partial, lumbarWithL3()), ['L3'], 'gains its inferior endplate');
  assert.deepEqual(review(lumbarWithL3(), partial), ['L3'], 'loses it');
  const noS1 = lumbarWithL3();
  noS1.s1_superior = null;
  assert.deepEqual(review(lumbarWithL3(), noS1), ['S1']);
  assert.deepEqual(review(lumbarWithL3(), { ...lumbarWithL3(), t4_centroid: [5, 5] }), ['T4'], 'T4 counts on a lumbar film');
});

test('reviewMoves: excluded hand codes are left out', () => {
  const before = lumbarWithL3();
  const after = structuredClone(before);
  after.vertebrae.L4 = { ...after.vertebrae.L4, ...moved(10, 70) };
  assert.deepEqual(review(before, after), ['L4']);
  assert.deepEqual(review(before, after, { exclude: ['L4'] }), []);
  delete after.vertebrae.L3;
  assert.deepEqual(review(before, after, { exclude: ['L4'] }), ['L3'], 'only the excluded code is left out');
});

test('a head swap is not a move', () => {
  const before = heads([[100, 500, 40], [300, 500, 40]]);
  assert.deepEqual(review(before, heads([[300, 501, 40], [101, 500, 40]])), []);
  assert.deepEqual(review(before, heads([[300, 501, 41.5], [101, 500, 40]])), [], 'a radius within 2 px');
  assert.deepEqual(review(before, heads([[300, 501, 42.5], [101, 500, 40]])), ['FH1', 'FH2'], 'a radius 2.5 px off');
  assert.deepEqual(review(before, heads([[303, 500, 40], [100, 500, 40]])), ['FH1', 'FH2'], 'a centre 3 px off');
});

test('a hand head dragged toward the other femur is not a move', () => {
  // Task 2's fixture ('an edited head dragged toward the other femur keeps its own femur'), re-run on the same model.
  const base = heads([[300, 500, 50], [320, 505, 48]]);
  const previous = heads([[315, 500, 50], [320, 505, 48]]);
  const hand = { FH1: shownHead([315, 500, 50], [300, 500, 50]) };
  const carrier = { id: 'carrier', region: 'lumbar', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: base };
  const run = (model) => {
    const merged = mergeLevels({ base: model, region: 'lumbar', hand, previous });
    const projected = projectMerged({ ...merged, region: 'lumbar', carrier: { ...carrier, geometry: model }, base: model });
    const exclude = handShown({ hand: merged.hand, region: 'lumbar', carrier });
    const handHeads = exclude.filter(code => merged.hand[code].visible)
      .map(code => ({ center: merged.hand[code].geometry.center, radius: merged.hand[code].geometry.radius }));
    return { exclude, handHeads, moves: reviewMoves({ before: previous, after: projected, beforeRegion: 'lumbar', afterRegion: 'lumbar', exclude, handHeads }) };
  };
  const same = run(base);
  assert.deepEqual(same.exclude, ['FH1']);
  assert.deepEqual(same.handHeads, [{ center: [315, 500], radius: 50 }]);
  assert.deepEqual(same.moves, []);
  // The untouched head still counts: 5 px on the next run is a move
  assert.deepEqual(run(heads([[300, 500, 50], [325, 505, 48]])).moves, ['FH2']);
});

test('an untouched head that moves onto the reviewed spot of the hand head is a move (final review FW-1)', () => {
  // The reviewer saw FH1 moved by hand from [480, 600, 50] to [500, 600, 50] and FH2 untouched at `farHead`; the next
  // model finds both heads superimposed, so the untouched FH2 lands 1 px from where the hand FH1 was reviewed.
  const hand = { FH1: shownHead([500, 600, 50], [480, 600, 50]) };
  const run = (farHead, model) => {
    const previous = heads([[500, 600, 50], farHead]);
    const carrier = { id: 'carrier', region: 'lumbar', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: model };
    const merged = mergeLevels({ base: model, region: 'lumbar', hand, previous });
    const projected = projectMerged({ ...merged, region: 'lumbar', carrier, base: model });
    const exclude = handShown({ hand: merged.hand, region: 'lumbar', carrier });
    const handHeads = exclude.filter(code => merged.hand[code].visible)
      .map(code => ({ center: merged.hand[code].geometry.center, radius: merged.hand[code].geometry.radius }));
    return { projected, moves: reviewMoves({ before: previous, after: projected, beforeRegion: 'lumbar', afterRegion: 'lumbar', exclude, handHeads }) };
  };
  const near = run([520, 600, 50], heads([[499, 600, 50], [501, 600, 50]]));
  assert.deepEqual(near.projected.femoral_circles, [[500, 600, 50], [501, 600, 50]], 'precondition: the hand FH1 kept, FH2 at 501');
  assert.deepEqual(near.moves, ['FH2'], 'FH2 moved 19 px');
  const far = run([700, 600, 50], heads([[480, 600, 50], [501, 600, 50]]));
  assert.deepEqual(far.moves, ['FH2'], 'FH2 moved 199 px');
  // A control: the untouched head where it was reviewed is still no move.
  assert.deepEqual(run([520, 600, 50], heads([[480, 600, 50], [521, 600, 50]])).moves, []);
});

test('a hand head is left out and the model head still counts', () => {
  const handHeads = [{ center: [100, 500], radius: 40 }];
  const before = heads([[100, 500, 40], [300, 500, 40]]);
  assert.deepEqual(review(before, heads([[100, 500, 40], [301, 500, 40]]), { exclude: ['FH1'], handHeads }), []);
  assert.deepEqual(review(before, heads([[100, 500, 40], [305, 500, 40]]), { exclude: ['FH1'], handHeads }), ['FH2']);
  assert.deepEqual(review(before, heads([[305, 500, 40], [100, 500, 40]]), { exclude: ['FH2'], handHeads }), ['FH1']);
  // The hand head moved since the review (it is excluded): only the model head is compared.
  assert.deepEqual(review(before, heads([[150, 500, 40], [300, 500, 40]]), { exclude: ['FH1'], handHeads: [{ center: [150, 500], radius: 40 }] }), []);
  // A model head the reviewer saw is gone: more reviewed heads left over than hand heads.
  assert.deepEqual(review(before, heads([[100, 500, 40]]), { exclude: ['FH1'], handHeads }), ['FH2']);
  // A new model head is not a hand head.
  assert.deepEqual(review(heads([[100, 500, 40]]), before, { exclude: ['FH1'], handHeads }), ['FH2']);
});

test('reviewMoves: a region change moves every code shown', () => {
  const geometry = lumbarGeometry();
  assert.deepEqual(reviewMoves({ before: geometry, after: structuredClone(geometry), beforeRegion: 'lumbar', afterRegion: 'full_spine' }),
    ['L1', 'L2', 'L4', 'L5', 'S1', 'FH1', 'FH2']);
  assert.deepEqual(reviewMoves({ before: geometry, after: cervicalBase(), beforeRegion: 'lumbar', afterRegion: 'cervical', exclude: ['L4', 'C3'] }),
    ['C2', 'C4', 'C5', 'C6', 'C7', 'T1', 'L1', 'L2', 'L5', 'S1', 'FH1', 'FH2']);
});

test('an unchanged cervical film has no moves, and neither has an unchanged full-spine film', () => {
  for (const [region, base] of [['cervical', cervicalBase()], ['full_spine', fullSpineBase()]]) {
    assert.equal(levelsFromGeometry(base).C7.centroid, null, 'precondition: the study never reads C7\'s centroid');
    assert.deepEqual(reviewMoves({ before: base, after: structuredClone(base), beforeRegion: region, afterRegion: region }), [], region);
    // The same film after a run that kept a hand level elsewhere: projected, with the model's anchors.
    const carrier = { id: 'carrier', region, predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' } }, geometry: base };
    const merged = mergeLevels({ base, region, hand: { C4: handBody(moved(10, 50)) }, previous: base });
    const projected = projectMerged({ ...merged, region, carrier, base });
    assert.deepEqual(reviewMoves({ before: base, after: projected, beforeRegion: region, afterRegion: region }), ['C4'], region);
    assert.deepEqual(reviewMoves({ before: base, after: projected, beforeRegion: region, afterRegion: region, exclude: ['C4'] }), [], region);
  }
});

// ---------- the unsaved rule (§4.6) ----------

const cornersOf = g => ({ sa: g.superior[0], sp: g.superior[1], ia: g.inferior[0], ip: g.inferior[1] });
const segmentedHead = (id, [x, y, r]) => ({ id, state: 'segmented', source: 'model', edited_points: [], center: [x, y], radius: r, rim: null, model_circle: null });
// A lumbar study over lumbarWithL3's film (the old model), its L4 showing `l4` (the editor shape).
function editedStudy(l4, { landmarks = true, circles = null } = {}) {
  const geometry = lumbarWithL3();
  geometry.vertebrae = { ...geometry.vertebrae, L4: { ...l4, quadrilateral: null } };
  if (circles) geometry.femoral_circles = circles;
  return { id: 'SP-9001', region: 'lumbar', predictionId: 'p1', qc: { models: { vertebrae: 'hrnet' }, manual_edits: { landmarks, femoral: false } }, geometry };
}
// The annotation file, its L4 saved at `l4` (edited from the model's) and its heads the model's.
const savedL4 = l4 => ({
  levels: { L4: { state: 'edited', source: 'annotator', edited_points: ['sa', 'sp', 'ia', 'ip'], corners: cornersOf(l4), model_corners: cornersOf(body(10, 70)), contour: null } },
  femoral_heads: [segmentedHead(1, [10, 140, 5]), segmentedHead(2, [20, 140, 5])],
});
const MODEL_L4 = moved(10, 70, 0);
const SAVED_L4 = moved(10, 70, 6);
const COMMITTED_L4 = moved(10, 70, 12);

test('hasCommittedEdits: an edit committed after the last save is unsaved', () => {
  const oldModel = lumbarWithL3();
  assert.equal(hasCommittedEdits({ study: editedStudy(COMMITTED_L4), oldModel, record: savedL4(SAVED_L4) }), true);
  assert.equal(hasCommittedEdits({ study: editedStudy(COMMITTED_L4), oldModel, record: null }), true, 'never saved');
  const headMoved = editedStudy(SAVED_L4, { circles: [[10, 140, 5], [26, 140, 5]] });
  assert.equal(hasCommittedEdits({ study: headMoved, oldModel, record: savedL4(SAVED_L4) }), true, 'a head moved after the save');
});

test('hasCommittedEdits: a study showing the saved hand level, or a model left by an old re-run, is not', () => {
  const oldModel = lumbarWithL3();
  const record = savedL4(SAVED_L4);
  assert.equal(hasCommittedEdits({ study: editedStudy(SAVED_L4), oldModel, record }), false, 'the saved hand level');
  assert.equal(hasCommittedEdits({ study: editedStudy(MODEL_L4), oldModel, record }), false, 'the model, left by an old re-run');
  assert.equal(hasCommittedEdits({ study: editedStudy(SAVED_L4, { circles: [[20, 140, 5], [10, 140, 5]] }), oldModel, record }), false,
    'heads compare as a set: the other slot order is no edit');
  const outside = editedStudy(SAVED_L4);
  outside.geometry.vertebrae.C3 = body(10, 30);
  assert.equal(hasCommittedEdits({ study: outside, oldModel, record }), false, 'a level the lumbar projection does not cover');
});

test('a saved C7 with a placed centroid is not unsaved', () => {
  const study = { id: 'SP-9002', region: 'cervical', predictionId: 'p1', qc: { models: { vertebrae: 'cervical_hrnet' }, manual_edits: { landmarks: true } }, geometry: cervicalBase() };
  const c7 = body(10, 110);
  const oldModel = cervicalBase();
  oldModel.vertebrae.C7 = body(16, 110);  // the model's C7 elsewhere
  const placed = { levels: { C7: { state: 'manual', source: 'annotator', edited_points: ['sa', 'sp', 'ia', 'ip', 'centroid'],
    corners: cornersOf(c7), model_corners: null, centroid: [15, 20], model_centroid: null, contour: null } } };
  assert.equal(levelsFromGeometry(study.geometry).C7.centroid, null, 'precondition: the study never shows the placed centroid');
  assert.equal(hasCommittedEdits({ study, oldModel, record: placed }), false);
  const untouched = { levels: { C7: { state: 'segmented', source: 'model', edited_points: [], corners: cornersOf(c7), model_corners: null, contour: null } } };
  assert.equal(hasCommittedEdits({ study, oldModel: cervicalBase(), record: untouched }), false, 'an untouched model C7 with no record centroid');
  // A C7 placed as its centroid alone: the study holds no C7 corners, and the record's C7 without its centroid is null.
  const centroidOnly = { ...study, geometry: { ...cervicalBase(), c7_centroid: [15, 20],
    vertebrae: { ...cervicalBase().vertebrae, C7: { superior: null, inferior: null, quadrilateral: null } } } };
  const placedCentroid = { levels: { C7: { state: 'manual', source: 'annotator', edited_points: ['centroid'],
    corners: { sa: null, sp: null, ia: null, ip: null }, model_corners: null, centroid: [15, 20], model_centroid: null, contour: null } } };
  assert.equal(hasCommittedEdits({ study: centroidOnly, oldModel, record: placedCentroid }), false, 'a centroid-only C7');
  const later = { ...study, geometry: { ...cervicalBase(), vertebrae: { ...cervicalBase().vertebrae, C7: body(13, 110) } } };
  assert.equal(hasCommittedEdits({ study: later, oldModel, record: placed }), true, 'a C7 corner moved after the save still counts');
});

test('a hide recorded through Mark reviewed is saved, not unsaved (final review FW-2)', () => {
  // The film shows L4 moved and no L5; the file Mark reviewed wrote says L4 edited, L5 not_placed, both source model.
  const oldModel = lumbarWithL3();
  const study = editedStudy(SAVED_L4);
  delete study.geometry.vertebrae.L5;
  const record = savedL4(SAVED_L4);
  record.levels.L4.source = 'model';
  record.levels.L5 = { state: 'not_placed', source: 'model', edited_points: [] };
  assert.deepEqual(Object.keys(handLevels(record)).sort(), ['L4', 'L5']);
  assert.equal(hasCommittedEdits({ study, oldModel, record }), false);
  assert.equal(hasUnsavedEdits({ held: false, study, oldModel, record }), false);
  // The same answers as for the file Save edits writes for that hide (not_visible, annotator).
  const saved = { ...record, levels: { ...record.levels, L5: { state: 'not_visible', source: 'annotator', edited_points: [] } } };
  assert.deepEqual(handLevels(record), handLevels(saved));
  assert.equal(hasCommittedEdits({ study, oldModel, record: saved }), false);
  const placedL5 = editedStudy(SAVED_L4);
  placedL5.geometry.vertebrae.L5 = body(16, 90);
  assert.equal(hasCommittedEdits({ study: placedL5, oldModel, record }), true, 'an L5 placed after that save is unsaved');
  assert.equal(hasCommittedEdits({ study: placedL5, oldModel, record: saved }), true);
});

test('hasUnsavedEdits: a held editor; a committed edit; a discarded never-saved film is not', () => {
  const oldModel = lumbarWithL3();
  assert.equal(hasUnsavedEdits({ held: true, study: editedStudy(MODEL_L4, { landmarks: false }), oldModel, record: null }), true, 'a held editor');
  assert.equal(hasUnsavedEdits({ held: false, study: editedStudy(COMMITTED_L4), oldModel, record: null }), true, 'a committed edit');
  assert.equal(hasUnsavedEdits({ held: false, study: editedStudy(MODEL_L4), oldModel, record: null }), false, 'discarded: the old model shows');
  assert.equal(hasUnsavedEdits({ held: false, study: editedStudy(COMMITTED_L4, { landmarks: false }), oldModel, record: null }), false,
    'no committed edits: whatever the levels');
  assert.equal(hasUnsavedEdits({ held: false, study: { ...editedStudy(COMMITTED_L4), qc: null }, oldModel, record: null }), false, 'no qc');
});

// ---------- combining the two sides of an import (plan 2026-12-12 Task 9; rulings P13, P15, P21) ----------

const EARLIER = '2026-12-01T10:00:00.000Z';
const LATER = '2026-12-05T10:00:00.000Z';
// combineHand with the bundle saved later and nothing on either side unless given.
const combine = over => combineHand({ local: {}, bundle: {}, choice: 'newer', localSavedAt: EARLIER, bundleSavedAt: LATER, ...over });
const centreOf = (out, code) => out.hand[code]?.geometry?.center ?? null;

test('hidden heads on both sides with different numbers are one hidden head', () => {
  // Base [100,500,40] and [300,500,40]. Both studies show only [300,500,40], so each side's hidden head (local FH2,
  // bundle FH1, neither knowing the circle it hid) finds the femur [100,500] by elimination.
  const base = [[100, 500, 40], [300, 500, 40]];
  const out = combine({
    local: { FH2: hiddenHead() }, bundle: { FH1: hiddenHead() },
    basePool: base, localStudy: heads([[300, 500, 40]]), bundleStudy: heads([[300, 500, 40]]),
  });
  assert.deepEqual(Object.keys(out.hand), ['FH2'], 'one hidden head, under the local code');
  assert.equal(out.hand.FH2.visible, false);
  assert.deepEqual(out.from, { FH2: 'local' });
  assert.deepEqual(out.conflicts, []);

  // Hidden on different femurs: a conflict, and the choice keeps one.
  for (const [choice, side] of [['library', 'local'], ['bundle', 'bundle']]) {
    const apart = combine({
      local: { FH2: hiddenHead() }, bundle: { FH1: hiddenHead() }, choice,
      basePool: base, localStudy: heads([[300, 500, 40]]), bundleStudy: heads([[100, 500, 40]]),
    });
    assert.deepEqual(Object.keys(apart.hand), ['FH2'], choice);
    assert.deepEqual(apart.from, { FH2: side }, choice);
    assert.deepEqual(apart.conflicts, ['FH2'], choice);
  }
});

test('a head hidden on one side and edited on the other, same femur, is one conflict', () => {
  const base = heads([[100, 500, 40], [300, 500, 40]]);
  const localStudy = heads([[100, 500, 40]]);                    // the local film hid the head on the femur [300,500]
  const bundleStudy = heads([[100, 500, 40], [305, 500, 40]]);
  for (const [choice, side] of [['library', 'local'], ['bundle', 'bundle'], ['newer', 'bundle']]) {
    const out = combine({
      local: { FH2: hiddenHead() }, bundle: { FH1: shownHead([305, 500, 40], [300, 500, 40]) }, choice,
      basePool: base.femoral_circles, localStudy, bundleStudy,
    });
    assert.deepEqual(out.conflicts, ['FH2'], choice);
    assert.deepEqual(out.from, { FH2: side }, choice);
    const merged = mergeLevels({ base, region: 'lumbar', hand: out.hand, previous: side === 'local' ? localStudy : bundleStudy });
    const shown = ['FH1', 'FH2'].map(code => merged.levels[code]).filter(level => level.visible && level.geometry);
    assert.ok(shown.some(level => level.source === 'model' && level.geometry.center[0] === 100), `${choice}: the [100,500] model head stays visible`);
    assert.equal(shown.length, side === 'local' ? 1 : 2, choice);
  }
});

test('a hidden head keeps its femur when the same side dragged the other head toward it', () => {
  // The local file hid FH1 and dragged FH2 from [320,505,48] to [305,500,48], over the femur FH1 hid.
  const record = recordWithHeads([hiddenEntry(1), {
    id: 2, state: 'edited', source: 'annotator', edited_points: ['center'], center: [305, 500], radius: 48, rim: null,
    model_circle: { center: [320, 505], radius: 48 },
  }]);
  const localStudy = heads([[305, 500, 48]]);
  const bundle = { FH1: shownHead([298, 500, 50], [300, 500, 50]) };
  const run = (stored) => {
    const read = withHeadOrigins(handLevels(record), record, heads(stored));
    const out = combine({ local: { FH1: read.FH1, FH2: read.FH2 }, bundle, basePool: stored, localStudy,
      bundleStudy: heads([[298, 500, 50], [320, 505, 48]]) });
    return { read, out, merged: mergeLevels({ base: heads(stored), region: 'lumbar', hand: out.hand, previous: localStudy }) };
  };

  const inStep = run([[300, 500, 50], [320, 505, 48]]);
  assert.deepEqual(inStep.read.FH1.modelCircle, { center: [300, 500], radius: 50 }, 'precondition: in step, FH1 hid [300,500]');
  assert.deepEqual(inStep.out.conflicts, ['FH1'], 'the hidden FH1 pairs with the bundle\'s FH1');
  assert.deepEqual(centreOf(inStep.out, 'FH1'), [298, 500], 'the bundle saved later: its circle');
  assert.deepEqual(centreOf(inStep.out, 'FH2'), [305, 500], 'the local FH2 comes in at FH2');
  assert.deepEqual(inStep.out.from, { FH1: 'bundle', FH2: 'local' });
  assert.ok(inStep.merged.levels.FH1.visible && inStep.merged.levels.FH2.visible, 'both heads visible');
  assert.deepEqual(inStep.merged.levels.FH1.geometry.center, [298, 500]);
  assert.deepEqual(inStep.merged.levels.FH2.geometry.center, [305, 500]);

  // Out of step: elimination with FH2's reference [320,505] still gives FH1 the femur [300,500].
  const outOfStep = run([[320, 505, 48], [300, 500, 50]]);
  assert.equal('modelCircle' in outOfStep.read.FH1, false, 'precondition: out of step, FH1 knows no circle');
  assert.deepEqual(outOfStep.out.conflicts, ['FH1']);
  assert.deepEqual(centreOf(outOfStep.out, 'FH1'), [298, 500]);
  assert.deepEqual(centreOf(outOfStep.out, 'FH2'), [305, 500]);
  assert.deepEqual(outOfStep.merged.levels.FH1.geometry.center, [305, 500], 'numbered in the base\'s order (P23)');
  assert.deepEqual(outOfStep.merged.levels.FH2.geometry.center, [298, 500]);
});

test('heads with no base circle pair all at once, nearest first', () => {
  const out = combine({
    local: { FH1: shownHead([300, 500, 50]), FH2: shownHead([320, 505, 48]) }, bundle: { FH1: shownHead([319, 505, 48]) },
    basePool: [], localStudy: heads([[300, 500, 50], [320, 505, 48]]), bundleStudy: heads([[319, 505, 48]]),
  });
  assert.deepEqual(centreOf(out, 'FH1'), [300, 500], 'local FH1 is not the bundle head\'s pair');
  assert.deepEqual(centreOf(out, 'FH2'), [319, 505], 'the bundle head pairs with local FH2, 1 px away, and is newer');
  assert.deepEqual(out.from, { FH1: 'local', FH2: 'bundle' });
  assert.deepEqual(out.conflicts, ['FH2']);
});

test('overlapping heads, each side edited a different femur: both come in, no conflict', () => {
  const out = combine({
    local: { FH1: shownHead([312, 500, 50], [300, 500, 50]) }, bundle: { FH2: shownHead([330, 505, 48], [320, 505, 48]) },
    basePool: [[300, 500, 50], [320, 505, 48]],
    localStudy: heads([[312, 500, 50], [320, 505, 48]]), bundleStudy: heads([[300, 500, 50], [330, 505, 48]]),
  });
  assert.deepEqual(out.conflicts, [], 'their own circles overlap, but they came from different femurs');
  assert.deepEqual(centreOf(out, 'FH1'), [312, 500]);
  assert.deepEqual(centreOf(out, 'FH2'), [330, 505]);
  assert.deepEqual(out.from, { FH1: 'local', FH2: 'bundle' });
});

test('hand heads from both sides: a hidden head and an edited one are one conflict', () => {
  const both = (choice, over = {}) => combine({
    local: { FH1: hiddenHead([100, 500, 40]) }, bundle: { FH1: shownHead([104, 500, 40], [100, 500, 40]) }, choice,
    basePool: [[100, 500, 40], [300, 500, 40]], localStudy: heads([[300, 500, 40]]),
    bundleStudy: heads([[104, 500, 40], [300, 500, 40]]), ...over,
  });
  const kept = both('library');
  assert.deepEqual(kept.conflicts, ['FH1']);
  assert.equal(kept.hand.FH1.visible, false, 'this library\'s: hidden');
  assert.deepEqual(kept.from, { FH1: 'local' });
  const taken = both('bundle');
  assert.deepEqual(taken.conflicts, ['FH1']);
  assert.deepEqual(centreOf(taken, 'FH1'), [104, 500], 'the bundle\'s: the circle');
  assert.deepEqual(taken.from, { FH1: 'bundle' });
  assert.deepEqual(both('newer').from, { FH1: 'bundle' }, 'newer: the bundle saved later');
  assert.deepEqual(both('newer', { bundleSavedAt: EARLIER }).from, { FH1: 'local' }, 'newer on a tie: this library\'s (P15)');
  assert.deepEqual(both('newer', { bundleSavedAt: 'garbage' }).from, { FH1: 'local' }, 'a time that does not parse keeps this library\'s');
  assert.deepEqual(both('newer', { localSavedAt: undefined }).from, { FH1: 'local' }, 'so does a missing one');
});

test('hand heads from both sides: more than two come in, the losing side\'s are dropped and counted', () => {
  // No base circle (every femur unknown), and no two heads within a radius of each other: four unpaired heads.
  const sides = {
    local: { FH1: shownHead([100, 500, 40]), FH2: shownHead([300, 500, 40]) },
    bundle: { FH1: shownHead([500, 500, 40]), FH2: shownHead([700, 500, 40]) },
    basePool: [], localStudy: heads([[100, 500, 40], [300, 500, 40]]), bundleStudy: heads([[500, 500, 40], [700, 500, 40]]),
  };
  const tie = combine({ ...sides, bundleSavedAt: EARLIER });
  assert.deepEqual([centreOf(tie, 'FH1'), centreOf(tie, 'FH2')], [[100, 500], [300, 500]], 'newer on a tie: the two local heads');
  assert.deepEqual(tie.from, { FH1: 'local', FH2: 'local' });
  assert.deepEqual(tie.conflicts, ['FH1', 'FH2'], 'each dropped bundle head counts its own code');

  const newer = combine(sides);
  assert.deepEqual([centreOf(newer, 'FH1'), centreOf(newer, 'FH2')], [[500, 500], [700, 500]], 'the bundle saved later: its two heads');
  assert.deepEqual(newer.from, { FH1: 'bundle', FH2: 'bundle' });
  assert.deepEqual(newer.conflicts, ['FH1', 'FH2']);

  assert.deepEqual(combine({ ...sides, choice: 'library' }).from, { FH1: 'local', FH2: 'local' }, 'keep this library\'s');
  assert.deepEqual(combine({ ...sides, choice: 'bundle', bundleSavedAt: EARLIER }).from, { FH1: 'bundle', FH2: 'bundle' }, 'keep the bundle\'s');

  // One local head and two bundle heads, the local side preferred, none of them paired (a known and an unknown femur
  // never pair; a hidden head on another femur has no candidate): the bundle head on a femur no kept head has comes in
  // first, hidden or not, and the other is dropped.
  const femurs = combine({
    local: { FH1: shownHead([300, 500, 40], [300, 500, 40]) },
    bundle: { FH1: hiddenHead([700, 500, 40]), FH2: shownHead([1500, 500, 40]) },
    choice: 'library', basePool: [[300, 500, 40], [700, 500, 40]],
  });
  assert.deepEqual(centreOf(femurs, 'FH1'), [300, 500], 'the local head keeps its code');
  assert.equal(femurs.hand.FH2.visible, false, 'the bundle\'s hidden head on the other femur takes the free code');
  assert.deepEqual(femurs.from, { FH1: 'local', FH2: 'bundle' });
  assert.deepEqual(femurs.conflicts, ['FH2'], 'the bundle head on no known femur is dropped, under its own code');
});

// (Task 9 fix round 1, I9-A1) P13's elimination: a hidden head that knows no circle finds its femur from its own side's
// shown hand heads' references and its study's circles, less those heads' own circles; two femurs left is unknown; and
// a hidden head with several shown candidates on the other side takes the one its side's circles do not account for.
test('a hidden head with no circle finds its femur by elimination, never by its study\'s circles alone (P13)', () => {
  // Out of step: the local file hid FH1 (no circle known) and dragged FH2 from [320,505,48] over FH1's femur to
  // [305,500,48]. FH2's reference [320,505] accounts for one femur, so FH1 hid [300,500], the head the bundle hid too.
  // The local study's circle alone would point at [300,500] as the femur FH2 is on, and give FH1 [320,505].
  const out = combine({
    local: { FH1: hiddenHead(), FH2: shownHead([305, 500, 48], [320, 505, 48]) },
    bundle: { FH1: hiddenHead([300, 500, 50]) },
    basePool: [[320, 505, 48], [300, 500, 50]], localStudy: heads([[305, 500, 48]]), bundleStudy: heads([[320, 505, 48]]),
  });
  assert.deepEqual(out.conflicts, [], 'both sides hid the head on [300,500]: one hidden head');
  assert.deepEqual(out.from, { FH1: 'local', FH2: 'local' });
  assert.equal(out.hand.FH1.visible, false);
  assert.deepEqual(centreOf(out, 'FH2'), [305, 500]);
});

test('a shown hand head\'s own circle is not a femur its side\'s hidden head can be eliminated by (P13)', () => {
  // Base [100,500] and [300,500]. The local file dragged FH2 from the femur [100,500] to [290,500] and hid FH1, so FH1
  // hid [300,500]: FH2's reference takes [100,500], and FH2's own circle (the study's only one) is left out. The bundle
  // edited FH1 on [300,500] and placed FH2 at [700,500], on no femur: two candidates for the hidden head, and nothing
  // on the local side tells them apart, so it pairs with neither and four heads compete for two codes.
  const sides = {
    local: { FH1: hiddenHead(), FH2: shownHead([290, 500, 40], [100, 500, 40]) },
    bundle: { FH1: shownHead([305, 500, 40], [300, 500, 40]), FH2: shownHead([700, 500, 40]) },
    basePool: [[100, 500, 40], [300, 500, 40]], localStudy: heads([[290, 500, 40]]),
    bundleStudy: heads([[305, 500, 40], [700, 500, 40]]),
  };
  const bundle = combine({ ...sides, choice: 'bundle' });
  assert.deepEqual([centreOf(bundle, 'FH1'), centreOf(bundle, 'FH2')], [[305, 500], [700, 500]], 'the bundle\'s two heads, as numbered');
  assert.deepEqual(bundle.from, { FH1: 'bundle', FH2: 'bundle' });
  assert.deepEqual(bundle.conflicts, ['FH2', 'FH1'], 'both local heads dropped, the one on a femur no kept head has first');

  const library = combine({ ...sides, choice: 'library' });
  assert.equal(library.hand.FH1.visible, false);
  assert.deepEqual(centreOf(library, 'FH2'), [290, 500]);
  assert.deepEqual(library.from, { FH1: 'local', FH2: 'local' });
  assert.deepEqual(library.conflicts, ['FH1', 'FH2'], 'both bundle heads dropped, each under its own code');
});

test('a hidden head with both femurs left is unknown, and pairs with the other side\'s hidden head (P13)', () => {
  // The local study has no geometry to eliminate with, so FH1's femur is unknown; it pairs with the bundle's hidden head
  // on [300,500] whatever its number, with no conflict.
  const out = combine({
    local: { FH1: hiddenHead() }, bundle: { FH2: hiddenHead([300, 500, 40]) },
    basePool: [[100, 500, 40], [300, 500, 40]], localStudy: null, bundleStudy: heads([[100, 500, 40]]),
  });
  assert.deepEqual(out.conflicts, []);
  assert.deepEqual(out.from, { FH1: 'local' });
  assert.equal(out.hand.FH1.visible, false);
});

test('a hidden head with two shown candidates takes the one its own study does not show (P13)', () => {
  // No base. The local file hid FH1 and its study still shows a head at [300,500,40]; the bundle placed heads at
  // [298,500] and [102,500]. [298,500] is the head the local film still shows, so the hidden head is [102,500].
  const out = combine({
    local: { FH1: hiddenHead() }, bundle: { FH1: shownHead([298, 500, 40]), FH2: shownHead([102, 500, 40]) },
    choice: 'library', basePool: [], localStudy: heads([[300, 500, 40]]), bundleStudy: heads([[298, 500, 40], [102, 500, 40]]),
  });
  assert.equal(out.hand.FH1.visible, false, 'this library\'s hidden head');
  assert.deepEqual(centreOf(out, 'FH2'), [298, 500], 'the head both films show comes in');
  assert.deepEqual(out.from, { FH1: 'local', FH2: 'bundle' });
  assert.deepEqual(out.conflicts, ['FH1'], 'hidden here, placed at [102,500] there');
});

test('mergeComment: the bundle\'s when the local one is blank, else the newer (P15)', () => {
  const at = { localSavedAt: EARLIER, bundleSavedAt: LATER };
  assert.equal(mergeComment({ local: null, bundle: ' theirs ', ...at }), 'theirs');
  assert.equal(mergeComment({ local: '   ', bundle: 'theirs', localSavedAt: LATER, bundleSavedAt: EARLIER }), 'theirs', 'a blank comment is none');
  assert.equal(mergeComment({ local: 'mine', bundle: 'theirs', ...at }), 'theirs', 'the bundle saved later');
  assert.equal(mergeComment({ local: 'mine', bundle: 'theirs', localSavedAt: LATER, bundleSavedAt: EARLIER }), 'mine');
  assert.equal(mergeComment({ local: 'mine', bundle: 'theirs', localSavedAt: LATER, bundleSavedAt: LATER }), 'mine', 'a tie keeps the local one');
  assert.equal(mergeComment({ local: 'mine', bundle: 'theirs', localSavedAt: EARLIER, bundleSavedAt: 'x' }), 'mine', 'so does a time that does not parse');
  assert.equal(mergeComment({ local: 'mine', bundle: null, ...at }), 'mine', 'the bundle has none: the local one stays');
  assert.equal(mergeComment({ local: null, bundle: undefined, ...at }), null);
});
