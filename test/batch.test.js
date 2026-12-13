import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planBatch, newBatch, advance, withStopping, isQueued, progressText, sidebarText, batchMessage,
  createBatchDriver, STOPPING_TEXT, WAIT_FOR_RUN, WAIT_FOR_BATCH, UNSAVED_BATCH, rerunToastText,
  COUNTING_TEXT, planResegment, newResegmentBatch, resegmentMessage, resegmentPromptText,
} from '../renderer/data/batch.js';

// A real, unsegmented film. `n` gives each a distinct addedAt, which is the record's identity.
function film(id, overrides = {}) {
  return {
    id, source: 'real', filePath: `C:\\films\\${id}.png`, fileName: `${id}.png`, name: null, workspaceFolder: null,
    subjectId: null, timepoint: null, filmDate: null, addedAt: `2026-09-08T00:00:00.000Z`, view: 'Standing lateral',
    thumbnail: null, measurements: null, geometry: null, qc: null, clinical: {}, ...overrides,
  };
}
const segmented = (id, overrides = {}) => film(id, { measurements: { PI: 50, PT: 12, SS: 38, LL: { 'L1-S1': 49 } }, ...overrides });
const demo = (id) => film(id, { source: 'demo', filePath: null, measurements: { PI: 50, PT: 12, SS: 38, LL: { 'L1-S1': 49 } } });
const seg = (id) => segmented(id);
const unseg = (id) => film(id);
const ap = (id) => film(id, { view: 'AP' });

// ---------------------------------------------------------------------------
// planBatch (spec 7.3)
// ---------------------------------------------------------------------------

test('planBatch with nothing ticked offers every visible real unsegmented film, in table order', () => {
  const visible = [segmented('SP-1'), film('SP-2'), demo('SP-0042'), film('SP-3')];
  const plan = planBatch({ visible, selected: [], running: null });
  assert.deepEqual(plan, { ids: ['SP-2', 'SP-3'], label: 'Segment 2 unsegmented', note: null, enabled: true });
});

test('planBatch with nothing ticked and every visible real film segmented is disabled and says so', () => {
  const plan = planBatch({ visible: [segmented('SP-1'), demo('SP-0042')], selected: [], running: null });
  assert.deepEqual(plan, { ids: [], label: 'Segment 0 unsegmented', note: 'All visible studies are segmented', enabled: false });
});

test('planBatch offers failed attempts again, including a failed rerun with prior measurements', () => {
  const rows = [film('SP-1', { processingError: 'Orientation uncertain' }),
    segmented('SP-2', { processingError: 'Detector failed' })];
  assert.deepEqual(planBatch({ visible: rows, selected: [], running: null }).ids, ['SP-1', 'SP-2']);
});

test('planBatch with no visible real row is disabled with Nothing to segment', () => {
  assert.deepEqual(planBatch({ visible: [demo('SP-0042')], selected: [], running: null }),
    { ids: [], label: 'Segment 0 unsegmented', note: 'Nothing to segment', enabled: false });
  assert.deepEqual(planBatch({ visible: [], selected: null, running: null }),
    { ids: [], label: 'Segment 0 unsegmented', note: 'Nothing to segment', enabled: false });
});

test('planBatch with ticked rows runs the unsegmented ticked ones and notes the segmented ones', () => {
  const visible = [film('SP-1'), segmented('SP-2'), film('SP-3'), segmented('SP-4'), film('SP-5')];
  const plan = planBatch({ visible, selected: ['SP-5', 'SP-2', 'SP-1', 'SP-4'], running: null });
  assert.deepEqual(plan, { ids: ['SP-1', 'SP-5'], label: 'Segment 2 selected', note: '2 already segmented', enabled: true });
});

test('planBatch with only unsegmented rows ticked has no note', () => {
  const plan = planBatch({ visible: [film('SP-1'), film('SP-2')], selected: ['SP-2'], running: null });
  assert.deepEqual(plan, { ids: ['SP-2'], label: 'Segment 1 selected', note: null, enabled: true });
});

test('planBatch with only segmented rows ticked is disabled and says so', () => {
  const plan = planBatch({ visible: [film('SP-1'), segmented('SP-2')], selected: ['SP-2'], running: null });
  assert.deepEqual(plan, { ids: [], label: 'Segment 0 selected', note: 'All selected studies are segmented', enabled: false });
});

test('planBatch ignores a tick that is not visible and a tick on a demo row (decision 38, decision 16)', () => {
  const visible = [film('SP-1'), demo('SP-0042')];
  const plan = planBatch({ visible, selected: ['SP-9', 'SP-0042'], running: null });
  // Nothing VISIBLE and real is ticked, so it is the nothing-ticked case over the visible rows.
  assert.deepEqual(plan, { ids: ['SP-1'], label: 'Segment 1 unsegmented', note: null, enabled: true });
});

test('planBatch is disabled with the wait note while a single run is in flight, whatever the rows say', () => {
  const visible = [film('SP-1'), film('SP-2')];
  assert.deepEqual(planBatch({ visible, selected: [], running: 'SP-1' }),
    { ids: ['SP-1', 'SP-2'], label: 'Segment 2 unsegmented', note: WAIT_FOR_RUN, enabled: false });
  assert.deepEqual(planBatch({ visible, selected: ['SP-2'], running: 'SP-1' }),
    { ids: ['SP-2'], label: 'Segment 1 selected', note: WAIT_FOR_RUN, enabled: false });
  assert.equal(WAIT_FOR_RUN, 'Wait for the current segmentation to finish');
  assert.equal(WAIT_FOR_BATCH, 'Wait for the batch to finish');
});

test('planBatch never mutates its inputs', () => {
  const visible = [film('SP-1')];
  const selected = ['SP-1'];
  planBatch({ visible, selected, running: null });
  assert.deepEqual(visible, [film('SP-1')]);
  assert.deepEqual(selected, ['SP-1']);
});

test('batch excludes unsupported views without falling back from an unsupported selection to other rows', () => {
  const visible = [film('AP', { view: 'AP' }), film('LAT'), film('OBL', { view: 'oblique' })];
  const plan = planBatch({ visible, selected: [], running: null });
  assert.deepEqual(plan.ids, ['LAT']);
  assert.match(plan.note, /2 unsupported views excluded/);
  const selected = planBatch({ visible, selected: ['AP'], running: null });
  assert.deepEqual(selected.ids, []);
  assert.equal(selected.enabled, false);
  assert.match(selected.note, /1 unsupported view excluded/);
});

// (2026-10-19) An Unknown view is the backend's to classify during the run, so the planner offers the
// film and counts it nowhere among the unsupported views.
test('planBatch offers a film whose view is unknown and never counts it unsupported', () => {
  const plan = planBatch({ visible: [film('SP-1', { view: null })], selected: [], running: null });
  assert.deepEqual(plan.ids, ['SP-1']);
  assert.equal(plan.note, null);
});

// ---------------------------------------------------------------------------
// the batch object (spec 8.1)
// ---------------------------------------------------------------------------

test('newBatch copies the ids and starts at zero', () => {
  const ids = ['SP-1', 'SP-2'];
  const batch = newBatch(ids);
  assert.deepEqual(batch, { ids: ['SP-1', 'SP-2'], done: 0, failed: [], warnings: [], skipped: 0, stopping: false });
  assert.notEqual(batch.ids, ids);
});

test('advance counts every kind of outcome in done and files each where it belongs, as a new object', () => {
  const b0 = newBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4']);
  const b1 = advance(b0, { ok: true, id: 'SP-1', name: 'SP-1' });
  const b2 = advance(b1, { ok: false, id: 'SP-2', name: 'S002', reason: 'file not found' });
  const b3 = advance(b2, { skipped: true });
  const b4 = advance(b3, { ok: true, id: 'SP-4', name: 'S004', warning: 'the segmentation images could not be stored: disk full' });
  assert.equal(b0.done, 0);
  assert.equal(b4.done, 4);
  assert.deepEqual(b4.failed, [{ id: 'SP-2', name: 'S002', reason: 'file not found' }]);
  assert.deepEqual(b4.warnings, [{ id: 'SP-4', name: 'S004', reason: 'the segmentation images could not be stored: disk full' }]);
  assert.equal(b4.skipped, 1);
  assert.notEqual(b4, b3);
  assert.notEqual(b4.failed, b3.failed);
  assert.deepEqual(b3.failed, b2.failed, 'an earlier batch is never mutated');
});

test('withStopping sets the flag on a new object', () => {
  const b = newBatch(['SP-1']);
  const stopped = withStopping(b);
  assert.equal(stopped.stopping, true);
  assert.equal(b.stopping, false);
  assert.notEqual(stopped, b);
});

test('isQueued is true from the film whose turn is starting to the last, false before and for a null batch', () => {
  const b = advance(advance(newBatch(['SP-1', 'SP-2', 'SP-3']), { ok: true, id: 'SP-1', name: 'SP-1' }), { skipped: true });
  assert.equal(b.done, 2);
  assert.equal(isQueued(b, 'SP-1'), false);
  assert.equal(isQueued(b, 'SP-2'), false);
  assert.equal(isQueued(b, 'SP-3'), true);
  assert.equal(isQueued(b, 'SP-9'), false);
  assert.equal(isQueued(null, 'SP-3'), false);
  assert.equal(isQueued(newBatch(['SP-3']), 'SP-3'), true);
});

// ---------------------------------------------------------------------------
// texts (spec 7.4, 9)
// ---------------------------------------------------------------------------

test('progressText and sidebarText count attempts, and say STOPPING once Stop is pressed', () => {
  const b = advance(advance(newBatch(new Array(12).fill(0).map((_, i) => `SP-${i}`)), { ok: true, id: 'SP-0', name: 'a' }),
    { ok: false, id: 'SP-1', name: 'b', reason: 'x' });
  assert.equal(progressText(b), '2 of 12 done');
  assert.equal(sidebarText(b), '2 OF 12 DONE');
  assert.equal(progressText(withStopping(b)), STOPPING_TEXT);
  assert.equal(STOPPING_TEXT, 'Stopping after this film\u2026');
  assert.equal(sidebarText(withStopping(b)), 'STOPPING');
  assert.equal(progressText(newBatch(['SP-1'])), '0 of 1 done');
});

test('batchMessage for a clean run, the singular, and a stopped run', () => {
  let b = newBatch(['SP-1', 'SP-2']);
  b = advance(b, { ok: true, id: 'SP-1', name: 'a' });
  b = advance(b, { ok: true, id: 'SP-2', name: 'b' });
  assert.equal(batchMessage(b), 'Segmented 2 of 2 films.');
  assert.equal(batchMessage(advance(newBatch(['SP-1']), { ok: true, id: 'SP-1', name: 'a' })), 'Segmented 1 of 1 film.');
  const stopped = withStopping(advance(newBatch(['SP-1', 'SP-2']), { ok: true, id: 'SP-1', name: 'a' }));
  assert.equal(batchMessage(stopped), 'Segmented 1 of 2 films, then stopped.');
  // Stop pressed during the last film: every film ran, so nothing was stopped.
  assert.equal(batchMessage(withStopping(b)), 'Segmented 2 of 2 films.');
});

test('batchMessage adds one clause per thing left out, only when nonzero, names capped at five then an ellipsis', () => {
  let b = newBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5', 'SP-6', 'SP-7', 'SP-8', 'SP-9']);
  b = advance(b, { ok: true, id: 'SP-1', name: 'S001' });
  for (const n of [2, 3, 4, 5, 6, 7]) b = advance(b, { ok: false, id: `SP-${n}`, name: `S00${n}`, reason: n === 2 ? 'file not found' : 'Segmentation failed with status 500.' });
  b = advance(b, { ok: true, id: 'SP-8', name: 'S008', warning: 'the segmentation images could not be stored: EACCES' });
  b = advance(b, { skipped: true });
  assert.equal(batchMessage(b),
    'Segmented 2 of 9 films.'
    + ' \u00B7 6 could not be segmented: S002 (file not found), S003 (Segmentation failed with status 500.), S004 (Segmentation failed with status 500.), S005 (Segmentation failed with status 500.), S006 (Segmentation failed with status 500.), \u2026'
    + ' \u00B7 1 segmented without stored images: S008 (the segmentation images could not be stored: EACCES)'
    + ' \u00B7 1 skipped (deleted, or segmented meanwhile)');
});

// ---------------------------------------------------------------------------
// createBatchDriver (spec 8.2)
// ---------------------------------------------------------------------------

// A fake store with the getState/setState contract of renderer/store.js, and a segment() whose
// promises the test resolves or rejects by hand. `inFlight` proves the loop is strictly serial.
function harness({ studies, persistence = null, running = null }) {
  let state = { studies, running, batch: null, deletingStudies: false };
  const calls = [];
  const toasts = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const driver = createBatchDriver({
    segment: (id) => new Promise((resolve, reject) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      calls.push({
        id,
        resolve: (value) => { inFlight -= 1; resolve(value); },
        reject: (error) => { inFlight -= 1; reject(error); },
      });
    }),
    getState: () => state,
    setState: (patchOrFn) => { state = { ...state, ...(typeof patchOrFn === 'function' ? patchOrFn(state) : patchOrFn) }; },
    showToast: (message) => toasts.push(message),
    persistenceDisabledReason: () => persistence,
  });
  return {
    driver, calls, toasts,
    get state() { return state; },
    get maxInFlight() { return maxInFlight; },
    patch: (patch) => { state = { ...state, ...patch }; },
  };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('driver rejects direct unsupported ids and rechecks a queued film whose view changed', async () => {
  const h = harness({ studies: [film('AP', { view: 'AP' }), film('A'), film('B')] });
  const started = h.driver.startBatch(['AP', 'A', 'B']);
  await tick();
  assert.deepEqual(h.calls.map((call) => call.id), ['A']);
  h.patch({ studies: h.state.studies.map((s) => s.id === 'B' ? { ...s, view: 'oblique' } : s) });
  h.calls[0].resolve({ ok: true });
  await started;
  assert.deepEqual(h.calls.map((call) => call.id), ['A']);
  assert.match(h.toasts[0], /2 could not be segmented/);
  assert.match(h.toasts[0], /Unsupported view "AP"/);
  assert.match(h.toasts[0], /Unsupported view "oblique"/);
});

test('startBatch sets state.batch before its first await, runs the ids one at a time in order, folds each outcome, then clears the batch and toasts once', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2'), film('SP-3')] });
  const started = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3']);
  assert.deepEqual(h.state.batch, { ids: ['SP-1', 'SP-2', 'SP-3'], done: 0, failed: [], warnings: [], skipped: 0, stopping: false });
  await tick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].id, 'SP-1');
  h.calls[0].resolve({ ok: true });
  await tick();
  assert.equal(h.state.batch.done, 1);
  assert.equal(h.calls.length, 2, 'the second film starts only after the first outcome');
  h.calls[1].resolve({ ok: false, reason: 'file not found' });
  await tick();
  assert.deepEqual(h.state.batch.failed, [{ id: 'SP-2', name: 'SP-2', reason: 'file not found' }]);
  h.calls[2].resolve({ ok: true, warning: 'the segmentation images could not be stored: EACCES' });
  await tick();
  assert.equal(await started, true);
  assert.equal(h.state.batch, null);
  assert.equal(h.maxInFlight, 1);
  assert.deepEqual(h.toasts, ['Segmented 2 of 3 films. \u00B7 1 could not be segmented: SP-2 (file not found) \u00B7 1 segmented without stored images: SP-3 (the segmentation images could not be stored: EACCES)']);
});

test('startBatch refuses while a batch or a single run is up, and for an empty list', async () => {
  const h = harness({ studies: [film('SP-1')] });
  assert.equal(await h.driver.startBatch([]), false);
  h.patch({ running: 'SP-1' });
  assert.equal(await h.driver.startBatch(['SP-1']), false);
  h.patch({ running: null });
  const first = h.driver.startBatch(['SP-1']);
  await tick();
  assert.equal(await h.driver.startBatch(['SP-1']), false, 'a second batch is refused while one runs');
  assert.equal(h.calls.length, 1);
  h.calls[0].resolve({ ok: true });
  await first;
  assert.equal(h.state.batch, null);
  assert.deepEqual(h.toasts, ['Segmented 1 of 1 film.']);
});

test('startBatch refuses while a bulk delete is clearing the library', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2')] });
  h.patch({ deletingStudies: true });
  assert.equal(await h.driver.startBatch(['SP-1', 'SP-2']), false);
  assert.equal(h.calls.length, 0, 'no film is segmented');
  assert.equal(h.state.batch, null, 'no batch was ever started');
  assert.deepEqual(h.toasts, []);
});

test('stopBatch ends the loop after the film in flight; the toast says so', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2'), film('SP-3')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3']);
  await tick();
  h.driver.stopBatch();
  assert.equal(h.state.batch.stopping, true);
  assert.equal(h.calls.length, 1, 'nothing new starts');
  h.calls[0].resolve({ ok: true });
  await run;
  assert.equal(h.calls.length, 1);
  assert.equal(h.state.batch, null);
  assert.deepEqual(h.toasts, ['Segmented 1 of 3 films, then stopped.']);
  h.driver.stopBatch();
  assert.equal(h.state.batch, null, 'stopBatch with no batch is a no-op');
});

test('a film deleted, reused under its id, or segmented before its turn is skipped and counted', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2'), film('SP-3'), film('SP-4')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4']);
  await tick();
  // While SP-1 runs: SP-2 deleted; SP-3 deleted and its id reused by a new film; SP-4 segmented.
  h.patch({
    studies: [
      film('SP-1'), film('SP-3', { addedAt: '2026-09-08T00:00:01.000Z' }), segmented('SP-4'),
    ],
  });
  h.calls[0].resolve({ ok: true });
  await run;
  assert.equal(h.calls.length, 1, 'only SP-1 was segmented');
  assert.deepEqual(h.toasts, ['Segmented 1 of 4 films. \u00B7 3 skipped (deleted, or segmented meanwhile)']);
});

test('a rejecting segment() is counted as a failure with its message, and the batch goes on', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2']);
  await tick();
  h.calls[0].reject(new Error('backend gone'));
  await tick();
  assert.equal(h.calls.length, 2);
  h.calls[1].resolve({ ok: true });
  await run;
  assert.deepEqual(h.toasts, ['Segmented 1 of 2 films. \u00B7 1 could not be segmented: SP-1 (backend gone)']);
});

test('with persistence disabled the driver toasts the warning once, at the start, and nothing per film', async () => {
  const h = harness({ studies: [film('SP-1'), film('SP-2')], persistence: 'the saved studies could not be read' });
  const run = h.driver.startBatch(['SP-1', 'SP-2']);
  assert.deepEqual(h.toasts, [UNSAVED_BATCH]);
  assert.equal(UNSAVED_BATCH, 'Studies are not being saved this session; batch results will be lost when the app closes.');
  await tick();
  h.calls[0].resolve({ ok: true });
  await tick();
  h.calls[1].resolve({ ok: true });
  await run;
  assert.deepEqual(h.toasts, [UNSAVED_BATCH, 'Segmented 2 of 2 films.']);
});

test('a failure names the study by its display name', async () => {
  const h = harness({ studies: [film('SP-1', { name: 'Smith pre-op' })] });
  const run = h.driver.startBatch(['SP-1']);
  await tick();
  h.calls[0].resolve({ ok: false, reason: 'file not found' });
  await run;
  assert.deepEqual(h.toasts, ['Segmented 0 of 1 film. \u00B7 1 could not be segmented: Smith pre-op (file not found)']);
});

// ---------------------------------------------------------------------------
// rerunToastText (plan 2026-12-12 Task 6; design HW22, ruling P12): what an interactive re-run says
// ---------------------------------------------------------------------------

test('rerunToastText: the kept hand levels, the mark kept or lost with what moved, and why the annotation file was not updated', () => {
  assert.equal(rerunToastText({ kept: 2, review: 'kept' }), 'Re-ran segmentation. Your 2 hand-edited levels were kept; the film stays reviewed.');
  assert.equal(rerunToastText({ kept: 1, review: 'lost', moved: ['L3'] }), 'Re-ran segmentation. Your 1 hand-edited level was kept; L3 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0, review: 'lost', moved: ['L3', 'L4'] }), 'Re-ran segmentation. L3, L4 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0, review: 'lost', moved: ['FH1'] }), 'Re-ran segmentation. Head 1 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0 }), null);
  assert.equal(rerunToastText({ kept: 1, recordWarning: 'it changed during the run' }),
    'Re-ran segmentation. Your 1 hand-edited level was kept. The annotation file was not updated: it changed during the run.');
  assert.equal(rerunToastText({ recordWarning: 'it changed during the run' }),
    'Re-ran segmentation. The annotation file was not updated: it changed during the run.');
  // The cases between the pins: a kept mark with no hand level, a plain run (the outcome segmentStudy gives a film with
  // no file and no mark), and a lost mark with a warning. It never starts with `Could not`.
  assert.equal(rerunToastText({ kept: 0, review: 'kept' }), 'Re-ran segmentation. The film stays reviewed.');
  assert.equal(rerunToastText({ ok: true }), null);
  assert.equal(rerunToastText({ kept: 3, review: 'lost', moved: ['L1', 'FH2'], recordWarning: 'its annotation file could not be written' }),
    'Re-ran segmentation. Your 3 hand-edited levels were kept; L1, Head 2 moved, so the film is back in To Review. '
    + 'The annotation file could not be written.');
  // (Final review M6-5) A reason about the file itself is said once, not after "The annotation file was not updated".
  assert.equal(rerunToastText({ kept: 1, recordWarning: 'its annotation file could not be written' }),
    'Re-ran segmentation. Your 1 hand-edited level was kept. The annotation file could not be written.');
});

// ---------------------------------------------------------------------------
// Re-segment (plan 2026-12-12 Task 7; design §3, §4.7, HW4, HW12, HW21; ruling P6): the planner, the batch mode, the
// run outcomes folded into a batch, and the texts
// ---------------------------------------------------------------------------

test('planResegment offers every ticked visible real film, segmented ones included', () => {
  const visible = [seg('SP-1'), unseg('SP-2'), demo('SP-3'), ap('SP-4')];
  assert.deepEqual(planResegment({ visible, selected: ['SP-1', 'SP-2', 'SP-3', 'SP-4'], running: null }),
    { ids: ['SP-1', 'SP-2'], label: 'Re-segment 2 selected', title: '1 unsupported view excluded — choose a lateral view', enabled: true });
});

test('planResegment with nothing ticked is disabled and says to tick', () => {
  assert.deepEqual(planResegment({ visible: [seg('SP-1')], selected: [], running: null }),
    { ids: [], label: 'Re-segment selected', title: 'Tick the studies to re-segment', enabled: false });
});

test('planResegment never falls back to the visible rows, waits for a run, and counts only lateral views', () => {
  const visible = [seg('SP-1'), unseg('SP-2'), film('SP-5', { view: null })];
  // A tick that is not visible, or on a demo row, is no tick: there is no all-visible fallback.
  assert.deepEqual(planResegment({ visible: [...visible, demo('SP-0042')], selected: ['SP-9', 'SP-0042'], running: null }),
    { ids: [], label: 'Re-segment selected', title: 'Tick the studies to re-segment', enabled: false });
  assert.deepEqual(planResegment({ visible, selected: null, running: null }),
    { ids: [], label: 'Re-segment selected', title: 'Tick the studies to re-segment', enabled: false });
  // Ticked rows in table order, an unknown view included (the backend classifies it), no title.
  assert.deepEqual(planResegment({ visible, selected: ['SP-5', 'SP-1', 'SP-2'], running: null }),
    { ids: ['SP-1', 'SP-2', 'SP-5'], label: 'Re-segment 3 selected', title: null, enabled: true });
  assert.deepEqual(planResegment({ visible, selected: ['SP-1'], running: 'SP-9' }),
    { ids: ['SP-1'], label: 'Re-segment 1 selected', title: WAIT_FOR_RUN, enabled: false });
  // Only unsupported views ticked: nothing to run, and the title says why.
  assert.deepEqual(planResegment({ visible: [ap('SP-1'), film('SP-2', { view: 'oblique' }), seg('SP-3')], selected: ['SP-1', 'SP-2'], running: null }),
    { ids: [], label: 'Re-segment 0 selected', title: '2 unsupported views excluded — choose a lateral view', enabled: false });
  assert.equal(COUNTING_TEXT, 'Counting hand-edited films\u2026');
});

test('a re-segment batch is today\'s batch plus its mode', () => {
  assert.deepEqual(newResegmentBatch(['SP-1']), { ids: ['SP-1'], done: 0, failed: [], warnings: [], skipped: 0, stopping: false, mode: 'resegment' });
});

test('advance folds the run core\'s new outcomes, each added to the batch only when it first occurs', () => {
  const plain = advance(advance(advance(newBatch(['SP-1', 'SP-2', 'SP-3']), { ok: true, id: 'SP-1', name: 'a' }),
    { skipped: true }), { ok: true, id: 'SP-3', name: 'c', kept: 2 });
  assert.deepEqual(Object.keys(plain).sort(), ['done', 'failed', 'ids', 'skipped', 'stopping', 'warnings']);
  let b = newBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5', 'SP-6']);
  b = advance(b, { skipped: true, unsaved: true, id: 'SP-1', name: 'a' });
  const afterUnsaved = b;
  b = advance(b, { skipped: true, reason: 'its annotation file is damaged', id: 'SP-2', name: 'b' });
  b = advance(b, { ok: true, id: 'SP-3', name: 'c', kept: 2, review: 'kept' });
  b = advance(b, { ok: true, id: 'SP-4', name: 'd', review: 'lost', moved: ['L3'], recordWarning: 'it changed during the run' });
  b = advance(b, { skipped: true, cancelled: true, id: 'SP-5', name: 'e' });
  b = advance(b, { skipped: true, unsaved: true, id: 'SP-6', name: 'f' });
  assert.equal(b.done, 6);
  assert.equal(b.skipped, 4, 'unsaved and not-run turns are skips too');
  assert.equal(b.cancelled, 1);
  assert.deepEqual(b.unsaved, [{ id: 'SP-1', name: 'a' }, { id: 'SP-6', name: 'f' }]);
  assert.deepEqual(b.notRun, [{ id: 'SP-2', name: 'b', reason: 'its annotation file is damaged' }]);
  assert.deepEqual(b.recordWarnings, [{ id: 'SP-4', name: 'd', reason: 'it changed during the run' }]);
  assert.equal(b.reviewKept, 1);
  assert.equal(b.reviewLost, 1);
  assert.equal('kept' in b, false, 'kept stays on the single-run outcome');
  assert.deepEqual(afterUnsaved.unsaved, [{ id: 'SP-1', name: 'a' }], 'an earlier batch is never mutated');
  assert.equal('notRun' in afterUnsaved, false);
});

test('batchMessage names unsaved and not-run films only when present', () => {
  const damaged = advance(newBatch(['SP-1']), { skipped: true, reason: 'its annotation file is damaged', id: 'SP-1', name: 'a.dcm' });
  assert.equal(batchMessage(damaged), 'Segmented 0 of 1 film. \u00B7 1 not run: a.dcm (its annotation file is damaged)');
  // Every new clause, after today's; the deleted clause counts only the skips that are none of the named kinds.
  let b = newBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5', 'SP-6', 'SP-7', 'SP-8']);
  b = advance(b, { ok: true, id: 'SP-1', name: 'a.dcm', recordWarning: 'its annotation file could not be written' });
  b = advance(b, { ok: false, id: 'SP-2', name: 'b.dcm', reason: 'file not found' });
  b = advance(b, { skipped: true, unsaved: true, id: 'SP-3', name: 'c.dcm' });
  b = advance(b, { skipped: true, unsaved: true, id: 'SP-4', name: 'd.dcm' });
  b = advance(b, { skipped: true, reason: 'its hand levels fall outside the new image', id: 'SP-5', name: 'e.dcm' });
  b = advance(b, { skipped: true, cancelled: true, id: 'SP-6', name: 'f.dcm' });
  b = advance(b, { skipped: true });
  b = advance(b, { ok: true, id: 'SP-8', name: 'h.dcm', review: 'kept', recordWarning: 'it changed during the run' });
  assert.equal(batchMessage(b),
    'Segmented 2 of 8 films.'
    + ' \u00B7 1 could not be segmented: b.dcm (file not found)'
    + ' \u00B7 1 cancelled'
    + ' \u00B7 1 skipped (deleted, or segmented meanwhile)'
    + ' \u00B7 2 skipped with unsaved edits: c.dcm, d.dcm'
    + ' \u00B7 1 not run: e.dcm (its hand levels fall outside the new image)'
    + ' \u00B7 2 annotation files not updated: a.dcm (its annotation file could not be written), h.dcm (it changed during the run)');
  const one = advance(newBatch(['SP-1']), { ok: true, id: 'SP-1', name: 'a.dcm', recordWarning: 'it changed during the run' });
  assert.equal(batchMessage(one), 'Segmented 1 of 1 film. \u00B7 1 annotation file not updated: a.dcm (it changed during the run)');
});

test('resegmentMessage: its opening, then each clause in order, only when nonzero', () => {
  assert.equal(resegmentMessage(advance(newResegmentBatch(['SP-1']), { ok: true, id: 'SP-1', name: 'a' })), 'Re-segmented 1 of 1 film.');
  let b = newResegmentBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5', 'SP-6', 'SP-7', 'SP-8', 'SP-9', 'SP-10']);
  b = advance(b, { ok: true, id: 'SP-1', name: 'a', review: 'kept' });
  b = advance(b, { ok: true, id: 'SP-2', name: 'b', review: 'kept', kept: 1, recordWarning: 'it changed during the run' });
  b = advance(b, { ok: true, id: 'SP-3', name: 'c', review: 'lost', moved: ['L3'] });
  b = advance(b, { skipped: true, unsaved: true, id: 'SP-4', name: 'd' });
  b = advance(b, { skipped: true, reason: 'its annotation file is damaged', id: 'SP-5', name: 'e' });
  b = advance(b, { ok: false, id: 'SP-6', name: 'f', reason: 'Segmentation failed with status 500.' });
  b = advance(b, { ok: true, id: 'SP-7', name: 'g', warning: 'the segmentation images could not be stored: EACCES' });
  b = advance(b, { skipped: true, cancelled: true, id: 'SP-8', name: 'h' });
  b = advance(b, { skipped: true });
  assert.equal(resegmentMessage(withStopping(b)),
    'Re-segmented 4 of 10 films, then stopped.'
    + ' \u00B7 2 kept their review mark'
    + ' \u00B7 1 back in To Review'
    + ' \u00B7 1 skipped with unsaved edits: d'
    + ' \u00B7 1 not re-run: e (its annotation file is damaged)'
    + ' \u00B7 1 could not be segmented: f (Segmentation failed with status 500.)'
    + ' \u00B7 1 segmented without stored images: g (the segmentation images could not be stored: EACCES)'
    + ' \u00B7 1 cancelled'
    + ' \u00B7 1 skipped (deleted meanwhile)'
    + ' \u00B7 1 annotation file not updated: b (it changed during the run)');
  // The unsaved list names films only, five then an ellipsis.
  let u = newResegmentBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5', 'SP-6']);
  for (const n of [1, 2, 3, 4, 5, 6]) u = advance(u, { skipped: true, unsaved: true, id: `SP-${n}`, name: `S00${n}` });
  assert.equal(resegmentMessage(u), 'Re-segmented 0 of 6 films. \u00B7 6 skipped with unsaved edits: S001, S002, S003, S004, S005, \u2026');
});

test('the re-segment driver runs already-segmented films and still skips a deleted one', async () => {
  const h = harness({ studies: [seg('SP-1'), seg('SP-2'), seg('SP-3'), unseg('SP-4'), unseg('SP-5')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5'], { mode: 'resegment' });
  assert.deepEqual(h.state.batch, newResegmentBatch(['SP-1', 'SP-2', 'SP-3', 'SP-4', 'SP-5']), 'set before the first await');
  await tick();
  assert.equal(h.calls[0].id, 'SP-1', 'a segmented film runs');
  // While SP-1 runs: SP-2 deleted; SP-3 deleted and its id reused by a new film; SP-4 segmented.
  h.patch({ studies: [seg('SP-1'), segmented('SP-3', { addedAt: '2026-09-08T00:00:01.000Z' }), seg('SP-4'), unseg('SP-5')] });
  h.calls[0].resolve({ ok: true });
  await tick();
  assert.equal(h.calls[1].id, 'SP-4', 'a film segmented meanwhile still runs');
  h.calls[1].resolve({ ok: true });
  await tick();
  h.calls[2].resolve({ ok: true });
  await run;
  assert.deepEqual(h.calls.map((call) => call.id), ['SP-1', 'SP-4', 'SP-5']);
  assert.equal(h.state.batch, null);
  assert.deepEqual(h.toasts, ['Re-segmented 3 of 5 films. \u00B7 2 skipped (deleted meanwhile)']);
});

test('the re-segment driver folds unsaved turns and names them', async () => {
  const h = harness({ studies: [seg('SP-1'), seg('SP-2'), seg('SP-3')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3'], { mode: 'resegment' });
  await tick();
  h.calls[0].resolve({ ok: true, review: 'kept' });
  await tick();
  h.calls[1].resolve({ skipped: true, unsaved: true });
  await tick();
  assert.deepEqual(h.state.batch.unsaved, [{ id: 'SP-2', name: 'SP-2' }]);
  h.calls[2].resolve({ ok: true, review: 'lost', moved: ['L3'] });
  await run;
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.toasts, ['Re-segmented 2 of 3 films. \u00B7 1 kept its review mark \u00B7 1 back in To Review \u00B7 1 skipped with unsaved edits: SP-2']);
});

test('Stop ends a re-segment batch after the film in flight', async () => {
  const h = harness({ studies: [seg('SP-1'), seg('SP-2'), seg('SP-3')] });
  const run = h.driver.startBatch(['SP-1', 'SP-2', 'SP-3'], { mode: 'resegment' });
  await tick();
  h.driver.stopBatch();
  assert.equal(h.state.batch.stopping, true);
  h.calls[0].resolve({ ok: true });
  await run;
  assert.equal(h.calls.length, 1, 'nothing new starts');
  assert.equal(h.state.batch, null);
  assert.deepEqual(h.toasts, ['Re-segmented 1 of 3 films, then stopped.']);
});

test('resegmentPromptText: the count, the kept hand-edited films, the review rule, then the unsaved and damaged films skipped', () => {
  assert.equal(resegmentPromptText({ total: 40, handFilms: 15, unsaved: 2, damaged: 0 }),
    'Re-segment 40 films with the current models? Your hand-edited levels on 15 films are kept. Films stay reviewed unless the model moves a level you didn\'t edit. 2 films with unsaved edits will be skipped.');
  assert.equal(resegmentPromptText({ total: 1, handFilms: 0, unsaved: 0, damaged: 1 }),
    'Re-segment 1 film with the current models? Films stay reviewed unless the model moves a level you didn\'t edit. 1 film\'s annotation file is damaged and will be skipped.');
  assert.equal(resegmentPromptText({ total: 3, handFilms: 1, unsaved: 1, damaged: 2 }),
    'Re-segment 3 films with the current models? Your hand-edited levels on 1 film are kept. Films stay reviewed unless the model moves a level you didn\'t edit. 1 film with unsaved edits will be skipped. 2 films\' annotation files are damaged and will be skipped.');
});
