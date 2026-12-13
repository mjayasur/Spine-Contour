import { regionRunReason } from './cervical.js';
/**
 * Pure logic for batch segmentation (docs/superpowers/specs/2026-09-08-batch-segmentation-design.md,
 * "the spec" below): which films a click on the Find tab's segment button runs and what the button
 * says (spec 7.3), the batch object's transitions (8.1), the progress and sidebar texts (7.4, 9),
 * the closing toast (9), and the driver loop over injected dependencies (8.2). No DOM.
 * renderer/batch.js is the one wiring of createBatchDriver to the real store; screens/studies.js
 * renders what planBatch returns; components/viewer.js reads isQueued; test/batch.test.js pins it.
 * (Plan 2026-12-12 Task 7; design §3, §4.7) The Re-segment button's planner, prompt and closing
 * toast live here too, and the driver runs it as a mode of the same loop.
 */
import { selectedVisible, isSegmented } from './parameters.js';
import { studyName } from './labels.js';
import { inferenceView, unsupportedViewReason } from './inference-view.js';
// (Plan 2026-12-12 Task 6) levels.js imports neither this module nor data/status.js. data/status.js is never imported
// here: it imports isQueued from this module, and the import would form a cycle.
import { rowName } from './levels.js';

// The toast's naming rule, as data/pairing.js applies it: up to five names, then an ellipsis.
const NAME_CAP = 5;
const ELLIPSIS = '\u2026';
const SEP = ' \u00B7 ';

export const STOPPING_TEXT = 'Stopping after this film\u2026';
export const WAIT_FOR_RUN = 'Wait for the current segmentation to finish';
export const WAIT_FOR_BATCH = 'Wait for the batch to finish';
export const UNSAVED_BATCH = 'Studies are not being saved this session; batch results will be lost when the app closes.';
// (HW21) What the Re-segment prompt says while it reads the ticked films' annotation files.
export const COUNTING_TEXT = 'Counting hand-edited films\u2026';

// What the segment button runs and says (spec 7.3). `visible` is the Find tab's rows after the
// search and the two filters, in table order; `selected` is state.paramSelected; `running` is
// state.running. Real, visible rows without results or with a failed attempt can be run; "ticked" means ticked AND
// visible (HANDOFF decision 38). A single run in flight disables the button whatever the rows say.
export function planBatch({ visible, selected, running }) {
  const real = (visible ?? []).filter((study) => study.source === 'real');
  const chosen = selectedVisible(real, selected);
  const pool = chosen.length > 0 ? chosen : real;
  const unsegmented = pool.filter((study) => !isSegmented(study) || study.processingError);
  const supported = unsegmented.filter((study) => inferenceView(study.view) && !regionRunReason(study));
  const unconfirmed = unsegmented.filter(study => inferenceView(study.view) && regionRunReason(study)).length;
  const unsupported = unsegmented.length - supported.length - unconfirmed;
  const ids = supported.map((study) => study.id);
  const already = pool.length - unsegmented.length;
  const label = chosen.length > 0 ? `Segment ${ids.length} selected` : `Segment ${ids.length} unsegmented`;
  let note = null;
  if (running) {
    note = WAIT_FOR_RUN;
  } else if (chosen.length > 0) {
    if (ids.length === 0) note = 'All selected studies are segmented';
    else if (already > 0) note = `${already} already segmented`;
  } else if (ids.length === 0) {
    note = real.length === 0 ? 'Nothing to segment' : 'All visible studies are segmented';
  }
  if (unsupported && !running) {
    note = `${unsupported} unsupported ${unsupported === 1 ? 'view' : 'views'} excluded — choose a lateral view`;
    if (already) note += ` · ${already} already segmented`;
  }
  if (unconfirmed && !running) note = `${note && (unsupported || already) ? `${note} · ` : ''}${unconfirmed} films excluded — choose their anterior image side`;
  return { ids, label, note, enabled: ids.length > 0 && !running };
}

// (Plan 2026-12-12 Task 7; design §3, §4.7, HW4) What the Find tab's Re-segment button runs and
// says: the ticked visible real rows in a view the models read, segmented ones included. Unlike
// planBatch there is no all-visible fallback and no "already segmented" filter. `title` is the
// button's tooltip: a run in flight disables it, nothing ticked disables it, and excluded
// unsupported views are named without disabling it.
export function planResegment({ visible, selected, running }) {
  const real = (visible ?? []).filter((study) => study.source === 'real');
  const chosen = selectedVisible(real, selected);
  const ids = chosen.filter((study) => inferenceView(study.view) && !regionRunReason(study)).map((study) => study.id);
  const unsupported = chosen.filter((study) => !inferenceView(study.view)).length;
  let title = null;
  if (running) title = WAIT_FOR_RUN;
  else if (chosen.length === 0) title = 'Tick the studies to re-segment';
  else if (unsupported) title = `${unsupported} unsupported ${unsupported === 1 ? 'view' : 'views'} excluded — choose a lateral view`;
  const label = chosen.length > 0 ? `Re-segment ${ids.length} selected` : 'Re-segment selected';
  return { ids, label, title, enabled: ids.length > 0 && !running };
}

// The batch object (spec 8.1). Every transition returns a NEW object: the store's gates compare
// by reference. `done` counts every turn that ended, so the count always reaches the total.
export function newBatch(ids) {
  return { ids: [...ids], done: 0, failed: [], warnings: [], skipped: 0, stopping: false };
}

// (Task 7) A Re-segment batch: today's batch, marked with its mode.
export function newResegmentBatch(ids) {
  return { ...newBatch(ids), mode: 'resegment' };
}

// One turn ended. `outcome` is { skipped: true }, { ok: true, id, name, warning? } or
// { ok: false, id, name, reason }, or one of the run core's (segmentStudy's) newer outcomes.
// (Ruling P6) Those are folded into fields added to the batch only when they first occur, so a
// batch that meets none keeps newBatch's shape: `unsaved` [{ id, name }] for
// { skipped, unsaved } and `notRun` [{ id, name, reason }] for { skipped, reason }, both also
// counted in `skipped`; `reviewKept` and `reviewLost` counts for an ok outcome's `review`; and
// `recordWarnings` [{ id, name, reason }] for its `recordWarning`. Its `kept` is not folded.
export function advance(batch, outcome) {
  const next = { ...batch, done: batch.done + 1, failed: [...batch.failed], warnings: [...batch.warnings] };
  if (outcome.skipped) {
    next.skipped = batch.skipped + 1;
    if (outcome.cancelled) next.cancelled = (batch.cancelled ?? 0) + 1;
    else if (outcome.unsaved) next.unsaved = [...(batch.unsaved ?? []), { id: outcome.id, name: outcome.name }];
    else if (outcome.reason) next.notRun = [...(batch.notRun ?? []), { id: outcome.id, name: outcome.name, reason: outcome.reason }];
  } else if (outcome.ok) {
    if (outcome.warning) next.warnings.push({ id: outcome.id, name: outcome.name, reason: outcome.warning });
    if (outcome.review === 'kept') next.reviewKept = (batch.reviewKept ?? 0) + 1;
    else if (outcome.review === 'lost') next.reviewLost = (batch.reviewLost ?? 0) + 1;
    if (outcome.recordWarning) {
      next.recordWarnings = [...(batch.recordWarnings ?? []), { id: outcome.id, name: outcome.name, reason: outcome.recordWarning }];
    }
  } else {
    next.failed.push({ id: outcome.id, name: outcome.name, reason: outcome.reason });
  }
  return next;
}

export function withStopping(batch) {
  return { ...batch, stopping: true };
}

// A film is "waiting in the batch" (spec 9) from the one whose turn is starting -- index `done`;
// state.running is what says it is in flight -- to the last. A film whose turn has ended sits
// below `done` and is not waiting.
export function isQueued(batch, studyId) {
  if (!batch) return false;
  return batch.ids.indexOf(studyId) >= batch.done;
}

// The filter bar's progress text (spec 7.4) and the Studies nav row's sublabel (spec 9).
export function progressText(batch) {
  return batch.stopping ? STOPPING_TEXT : `${batch.done} of ${batch.ids.length} done`;
}

export function sidebarText(batch) {
  return batch.stopping ? 'STOPPING' : `${batch.done} OF ${batch.ids.length} DONE`;
}

function names(entries) {
  return entries.slice(0, NAME_CAP).map((entry) => `${entry.name} (${entry.reason})`).join(', ')
    + (entries.length > NAME_CAP ? `, ${ELLIPSIS}` : '');
}

// (Task 7) The same cap and ellipsis for a list with no reasons: names only.
function plainNames(entries) {
  return entries.slice(0, NAME_CAP).map((entry) => entry.name).join(', ')
    + (entries.length > NAME_CAP ? `, ${ELLIPSIS}` : '');
}

const filmCount = (n) => `${n} ${n === 1 ? 'film' : 'films'}`;

// The closing toasts' shared pieces. `verb` is 'Segmented' or 'Re-segmented'.
function opening(batch, verb) {
  const total = batch.ids.length;
  const ok = batch.done - batch.failed.length - batch.skipped;
  const stopped = batch.stopping && batch.done < total;
  return `${verb} ${ok} of ${filmCount(total)}${stopped ? ', then stopped' : ''}.`;
}

// Today's failed, warnings and cancelled clauses.
function leftOutClauses(batch) {
  let text = '';
  if (batch.failed.length > 0) text += `${SEP}${batch.failed.length} could not be segmented: ${names(batch.failed)}`;
  if (batch.warnings.length > 0) text += `${SEP}${batch.warnings.length} segmented without stored images: ${names(batch.warnings)}`;
  if (batch.cancelled) text += `${SEP}${batch.cancelled} cancelled`;
  return text;
}

// The skips that are none of the named kinds: the film was deleted, its id reused, or (Segment
// mode only) it was segmented meanwhile.
function otherSkips(batch) {
  return batch.skipped - (batch.cancelled ?? 0) - (batch.unsaved ?? []).length - (batch.notRun ?? []).length;
}

function unsavedClause(batch) {
  const list = batch.unsaved ?? [];
  return list.length > 0 ? `${SEP}${list.length} skipped with unsaved edits: ${plainNames(list)}` : '';
}

// `verb` is 'not run' (Segment) or 'not re-run' (Re-segment).
function notRunClause(batch, verb) {
  const list = batch.notRun ?? [];
  return list.length > 0 ? `${SEP}${list.length} ${verb}: ${names(list)}` : '';
}

function recordWarningsClause(batch) {
  const list = batch.recordWarnings ?? [];
  return list.length > 0 ? `${SEP}${list.length} annotation ${list.length === 1 ? 'file' : 'files'} not updated: ${names(list)}` : '';
}

// The closing toast (spec 9): what was segmented, then one clause per thing that was not, each
// only when nonzero. "then stopped" only when Stop ended the batch before its last film.
// (Task 7, ruling P6) The run core's newer outcomes are appended after today's clauses, only when
// they occur, so a batch that meets none reads exactly as before.
export function batchMessage(batch) {
  let text = opening(batch, 'Segmented') + leftOutClauses(batch);
  const other = otherSkips(batch);
  if (other > 0) text += `${SEP}${other} skipped (deleted, or segmented meanwhile)`;
  return text + unsavedClause(batch) + notRunClause(batch, 'not run') + recordWarningsClause(batch);
}

// (Task 7; design §3) A Re-segment batch's closing toast: how many were re-segmented, what became
// of their review marks, the films left alone and why, today's clauses, the deleted ones, and the
// annotation files that were not updated -- each clause only when nonzero.
export function resegmentMessage(batch) {
  let text = opening(batch, 'Re-segmented');
  const kept = batch.reviewKept ?? 0;
  if (kept > 0) text += `${SEP}${kept} kept ${kept === 1 ? 'its' : 'their'} review mark`;
  const lost = batch.reviewLost ?? 0;
  if (lost > 0) text += `${SEP}${lost} back in To Review`;
  text += unsavedClause(batch) + notRunClause(batch, 'not re-run') + leftOutClauses(batch);
  const other = otherSkips(batch);
  if (other > 0) text += `${SEP}${other} skipped (deleted meanwhile)`;
  return text + recordWarningsClause(batch);
}

// (Task 7; design §3, HW21) The Re-segment prompt, once the ticked films' annotation files are
// read: `handFilms` show hand levels, `unsaved` hold unsaved edits, `damaged` have a damaged file.
export function resegmentPromptText({ total, handFilms, unsaved, damaged }) {
  let text = `Re-segment ${filmCount(total)} with the current models?`;
  if (handFilms > 0) text += ` Your hand-edited levels on ${filmCount(handFilms)} are kept.`;
  text += ' Films stay reviewed unless the model moves a level you didn\'t edit.';
  if (unsaved > 0) text += ` ${filmCount(unsaved)} with unsaved edits will be skipped.`;
  if (damaged > 0) {
    text += ` ${damaged} ${damaged === 1 ? 'film\'s annotation file is' : 'films\' annotation files are'} damaged and will be skipped.`;
  }
  return text;
}

/**
 * (Hand work through re-runs and imports, plan 2026-12-12 Task 6; design HW22, ruling P12) What an interactive re-run
 * says, from its outcome: `kept` the hand levels the film shows, `review` 'kept' or 'lost' when it was reviewed,
 * `moved` the codes that cost it the mark (named as the level panel names its rows: FH1 reads Head 1), and
 * `recordWarning` the bare reason its annotation file was not updated (`its annotation file could not be written` reads
 * `The annotation file could not be written.`). Null when there is nothing to say (no hand
 * level kept, not reviewed, the file updated or none): a first segmentation stays silent, as today. Never starts with
 * `Could not` (tools/smoke/run-and-wait.js reads that prefix as a failed run).
 * @returns {string|null}
 */
export function rerunToastText({ kept = 0, review, moved = [], recordWarning } = {}) {
  const reviewed = review === 'kept' || review === 'lost';
  if (kept === 0 && !reviewed && !recordWarning) return null;
  const names = moved.map(rowName).join(', ');
  let text = 'Re-ran segmentation.';
  if (kept > 0) {
    text += ` Your ${kept} hand-edited ${kept === 1 ? 'level was' : 'levels were'} kept`;
    if (review === 'kept') text += '; the film stays reviewed.';
    else if (review === 'lost') text += `; ${names} moved, so the film is back in To Review.`;
    else text += '.';
  } else if (review === 'kept') {
    text += ' The film stays reviewed.';
  } else if (review === 'lost') {
    text += ` ${names} moved, so the film is back in To Review.`;
  }
  if (recordWarning) {
    // (Final review M6-5) A reason about the file itself ('its annotation file could not be written') is said once.
    const own = /^its annotation file (.+)$/.exec(recordWarning);
    text += own ? ` The annotation file ${own[1]}.` : ` The annotation file was not updated: ${recordWarning}.`;
  }
  return text;
}

// The loop (spec 8.2), over injected dependencies so it is tested without a DOM, the way
// viewer/measure-queue.js takes an injected `measure`. `segment(studyId)` is the analysis screen's
// run core in batch mode: it resolves { ok: true, warning? } or { ok: false, reason } (or one of
// the outcomes `advance` folds) and promises never to reject; a rejection is still counted as a
// failure so state.batch can never be left stuck. Strictly serial: the next film starts only
// after the previous outcome is folded in.
// (Task 7) `mode` 'resegment' is the Re-segment button's batch: it starts from newResegmentBatch,
// runs films that already have measurements (only the deleted and reused-id skip stays), and
// closes with resegmentMessage. The run core itself checks each turn for unsaved edits.
export function createBatchDriver({ segment, getState, setState, showToast, persistenceDisabledReason }) {
  // Each id's addedAt at the click. Ids are max+1, so a deleted id is reused by the next film
  // added; the record's identity is addedAt, which a reused id never carries.
  const identity = new Map();

  async function startBatch(ids, { mode = 'segment' } = {}) {
    const resegment = mode === 'resegment';
    const state = getState();
    // deletingStudies as well: a bulk delete is removing the records these ids name, and the
    // first turn's segmentStudy would refuse anyway -- every film would be counted as a failure
    // and named in the closing toast. Refusing here means no batch was ever started.
    if (state.batch || state.running || state.deletingStudies || !Array.isArray(ids) || ids.length === 0) return false;
    identity.clear();
    for (const id of ids) {
      const study = state.studies.find((item) => item.id === id);
      identity.set(id, study ? study.addedAt : null);
    }
    // Before the first await, so nothing can start a run or a second batch in between.
    setState({ batch: resegment ? newResegmentBatch(ids) : newBatch(ids) });
    if (persistenceDisabledReason()) showToast(UNSAVED_BATCH);
    for (const id of ids) {
      const study = getState().studies.find((item) => item.id === id);
      let outcome;
      if (!study || study.addedAt !== identity.get(id) || (!resegment && study.measurements != null)) {
        outcome = { skipped: true };
      } else if (!inferenceView(study.view)) {
        outcome = { ok: false, id, name: studyName(study), reason: unsupportedViewReason(study.view) };
      } else if (regionRunReason(study)) {
        outcome = { ok: false, id, name: studyName(study), reason: regionRunReason(study) };
      } else {
        let result;
        try {
          result = await segment(id);
        } catch (error) {
          result = { ok: false, reason: error && error.message ? error.message : String(error) };
        }
        outcome = { ...result, id, name: studyName(study) };
      }
      setState((current) => ({ batch: advance(current.batch, outcome) }));
      if (getState().batch.stopping) break;
    }
    const finished = getState().batch;
    setState({ batch: null });
    showToast(resegment ? resegmentMessage(finished) : batchMessage(finished));
    return true;
  }

  function stopBatch() {
    if (!getState().batch) return;
    setState((current) => ({ batch: withStopping(current.batch) }));
  }

  return { startBatch, stopBatch };
}
