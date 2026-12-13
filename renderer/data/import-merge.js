// The import confirm's measure and write passes (design docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md
// §4.8; plan 2026-12-12 Task 10, P7, P10, P17, P19, P20). screens/studies.js confirmImport runs them in this order:
// measure every merge (geometry only, nothing on disk changes), back up and place the bundle's files, write each merged
// film's annotation file, then make ONE state change (PB4) and settle the backups. This module holds the parts that are
// pure over injected dependencies, as data/batch.js createBatchDriver is: no DOM, no store, no I/O of its own, and
// nothing here mutates the merge items, the studies or the state it is given.
//
// A merge item is planImport's (data/bundle.js): `{ id, addedAt, fileName, planned, labelFile, studyLabelFile,
// writeRecord, expect, expectedSavedAt, base, region, levels, model, projected, fast, qcBase, femoralHand, calibration,
// studyPatch, reviewedAt, markLost, reviewMoved, comment, flags, recordSavedAt, recordAppVersion, modelInfo, recordImage,
// ... }`.

import { measureRequest, measuredGeometry } from './measure-request.js';
import { mergedRecord as buildMergedRecord } from './hand-merge.js';
import { REVIEW_MOVED, withReviewMoved } from './status.js';

// (P19) Why a film the import planned is left as it was: it changed after the plan read it.
export const CHANGED_DURING_IMPORT = 'changed during the import';
// The fixed reasons writeMerges gives. Never an error's own message: a file error can carry a path.
const NOT_MERGED = 'it could not be merged';
const STORED_RESULT_UNREAD = 'its stored result could not be read';

const failure = (item, reason) => ({ id: item.id, fileName: item.fileName, reason });

/**
 * (P19) Whether the film `item` planned is still the one the plan read: the study with `item.id` in `state` still has
 * the planned study's `addedAt`, `predictionId`, `geometry`, `qc` and `calibration` (each the same reference),
 * `reviewedAt` and `labelFile` (absent read as null); no run holds it (`state.running`); and no editor holds its levels
 * (`held`, editorHoldsEdits for it). A subject or note typed meanwhile does not count.
 */
export function stillPlanned(item, state, { held }) {
  const planned = item?.planned;
  const live = state?.studies?.find((study) => study?.id === item?.id);
  if (!planned || !live || held || state.running === item.id) return false;
  return live.addedAt === planned.addedAt
    && (live.predictionId ?? null) === (planned.predictionId ?? null)
    && live.geometry === planned.geometry
    && live.qc === planned.qc
    && live.calibration === planned.calibration
    && (live.reviewedAt ?? null) === (planned.reviewedAt ?? null)
    && (live.labelFile ?? null) === (planned.labelFile ?? null);
}

/**
 * (HW11; ruling I9-B1) The qc a merged film ends with: `qc` with the planner's review_moved line written as it built it
 * (`by: 'import'` only for a mark lost here; a carried `by: 'rerun'` line stays as it is) when the item has one; without
 * the line when the film ends reviewed; else `qc` as it is. The line is never recomputed here, and never read from qc.
 */
export function mergedQc(item, qc) {
  const line = item?.reviewMoved;
  if (line) return withReviewMoved(qc, line.by, line.codes);
  if ((item?.reviewedAt ?? null) !== null && qc && Object.hasOwn(qc, REVIEW_MOVED)) {
    const { [REVIEW_MOVED]: _line, ...rest } = qc;
    return rest;
  }
  return qc;
}

// (P20) Whether a film's own stored result is safe to place over: it was copied aside ('saved') or it had none ('none').
const backedUp = (backups, id) => backups?.[id] === 'saved' || backups?.[id] === 'none';

/**
 * (P20) The placement list for importBundle: every add's action, and the action of each merge in `kept` (ids), in the
 * plan's order. A bundle-base merge's action, which places the bundle's stored result over the film's, is sent only when
 * the film's own result was backed up (`backups[id]` 'saved' or 'none', backupPredictions' answer). So a film dropped at
 * the measure or the backup never has the bundle's result placed over its own.
 */
export function actionsToPlace(plan, kept, backups) {
  const adds = new Set((plan?.add ?? []).map((item) => item.id));
  const merges = new Map((plan?.merge ?? []).map((item) => [item.id, item]));
  const keep = new Set(kept ?? []);
  return (plan?.actions ?? []).filter((action) => {
    if (action?.kind === 'add') return adds.has(action.id);
    const item = merges.get(action?.id);
    if (!item || !keep.has(item.id)) return false;
    return item.base !== 'bundle' || backedUp(backups, item.id);
  });
}

/**
 * (P20) The films whose own stored result goes back: each bundle-base merge whose action was placed (`placedIds`), whose
 * patch is not in `applied` (a Map or Set of ids), and whose own result was backed up ('saved', or 'none': the placed
 * one is then removed). A sidecar placed without a backup is never unlinked. Each id once, in the items' order.
 */
export function restoreIds(items, placedIds, applied, backups) {
  const placed = new Set(placedIds ?? []);
  const done = applied ?? new Set();
  const out = [];
  for (const item of items ?? []) {
    if (item?.base !== 'bundle' || !placed.has(item.id) || done.has(item.id) || !backedUp(backups, item.id)) continue;
    if (!out.includes(item.id)) out.push(item.id);
  }
  return out;
}

/**
 * (P20) The one request that settles an import's backups (settlePredictionBackups): `restore` is restoreIds', `discard`
 * every other film whose own result was copied aside ('saved'). The two lists are disjoint, and no id is in either twice.
 */
export function settleRequest(items, placedIds, applied, backups) {
  const restore = restoreIds(items, placedIds, applied, backups);
  const discard = Object.keys(backups ?? {}).filter((id) => backups[id] === 'saved' && !restore.includes(id));
  return { restore, discard };
}

/**
 * (Ruling S28 (a); Task 10 fix I10-1) The adds the library can no longer take: each of `plan.add` whose files were placed
 * (`placedIds`) and whose planned id a study in `studies` now holds (a Workspace load on another screen took it while the
 * import ran). Such an add is not applied, so no two studies share an id; its placed files stay on disk as orphans that
 * a re-import replaces. A merge is never named: its film is the library's own. confirmImport calls this inside the one
 * synchronous block that ends in the state change, against the store as it is then. Never mutates its arguments.
 * @returns {object[]} the add items, as the plan holds them, in the plan's order
 */
export function lostAdds(plan, placedIds, studies) {
  const placed = new Set(placedIds ?? []);
  const taken = new Set((studies ?? []).map((study) => study?.id));
  return (plan?.add ?? []).filter((item) => placed.has(item.id) && taken.has(item.id));
}

/**
 * (P7) The measure pass: each item in order, one at a time.
 * - An item that is no longer as planned (stillPlanned, `held(state, id)` its editor test) fails at once,
 *   `changed during the import`.
 * - An item with `fast` takes its geometry, numbers and qc, its qc through mergedQc: no measuring call.
 * - An item with `projected` makes one `measure(measureRequest(projected, item.calibration))`: its geometry is
 *   measuredGeometry's, and its qc is mergedQc over `{ ...qcBase, coverage?, manual_edits: { landmarks: true, femoral:
 *   femoralHand } }`. A rejection fails the item with the error's message as its reason.
 * `onProgress(done, total)` follows each item.
 * @returns {Promise<{measured: Map<string, {geometry, measurements, qc}>, failed: {id, fileName, reason}[]}>}
 */
export async function measureMerges(items, { measure, getState, held, onProgress = () => {} }) {
  const measured = new Map();
  const failed = [];
  const list = items ?? [];
  for (const [index, item] of list.entries()) {
    const state = getState();
    if (!stillPlanned(item, state, { held: held(state, item.id) })) {
      failed.push(failure(item, CHANGED_DURING_IMPORT));
    } else if (item.projected) {
      try {
        const result = await measure(measureRequest(item.projected, item.calibration));
        const coverage = result?.qc?.coverage ? { coverage: result.qc.coverage } : {};
        measured.set(item.id, {
          geometry: measuredGeometry(item.projected.region, result),
          measurements: result.measurements,
          qc: mergedQc(item, { ...(item.qcBase ?? {}), ...coverage, manual_edits: { landmarks: true, femoral: Boolean(item.femoralHand) } }),
        });
      } catch (error) {
        failed.push(failure(item, error?.message || NOT_MERGED));
      }
    } else {
      const fast = item.fast ?? {};
      measured.set(item.id, { geometry: fast.geometry ?? null, measurements: fast.measurements ?? null, qc: mergedQc(item, fast.qc ?? null) });
    }
    onProgress(index + 1, list.length);
  }
  return { measured, failed };
}

/**
 * (P10, P17) The write pass: each item in order, each inside its own try, so a throw fails that film alone
 * (`it could not be merged`) and the loop goes on.
 * - Before each item, and again just before its annotation file is written, stillPlanned; else it fails
 *   (`changed during the import`).
 * - An item with `writeRecord` gets its image facts: `await imageFacts(id)` (storedImageFacts) when it has a base (a
 *   rejection fails it, `its stored result could not be read`), else its planned `recordImage` with no mask (P10). The
 *   record is `mergedRecord` over the merge with the item's `recordSavedAt` and `recordAppVersion` (the app's own
 *   version when the record named none, the time now when it named no date) and `study: { ...live study, ...studyPatch
 *   }`, written by `replaceLabelRecord` with the expectations the plan chose; anything but `written` fails the item with
 *   its reason.
 * - The patch is `{ ...studyPatch, geometry, measurements, qc, reviewedAt, labelComment, flags }`, plus `labelFile` only
 *   when the record was written (P17): a film with no record on either side keeps its own.
 * `onProgress(done, total)` follows each item. `mergedRecord` is injected so a test can pass a fake.
 * @returns {Promise<{patches: Map<string, object>, failed: {id, fileName, reason}[]}>}
 */
export async function writeMerges(items, measured, {
  imageFacts, replaceLabelRecord, getState, held, onProgress = () => {}, mergedRecord = buildMergedRecord,
}) {
  const patches = new Map();
  const failed = [];
  const list = items ?? [];
  const asPlanned = (item) => {
    const state = getState();
    return stillPlanned(item, state, { held: held(state, item.id) });
  };
  for (const [index, item] of list.entries()) {
    try {
      if (!asPlanned(item)) {
        failed.push(failure(item, CHANGED_DURING_IMPORT));
        continue;
      }
      const result = measured.get(item.id);
      if (!result) throw new Error('not measured');
      const patch = {
        ...item.studyPatch, geometry: result.geometry, measurements: result.measurements, qc: result.qc,
        reviewedAt: item.reviewedAt, labelComment: item.comment, flags: item.flags,
      };
      if (item.writeRecord) {
        let image;
        let mask = null;
        if (item.base !== 'none') {
          let facts;
          try {
            facts = await imageFacts(item.id);
          } catch {
            failed.push(failure(item, STORED_RESULT_UNREAD));
            continue;
          }
          if (!asPlanned(item)) {
            failed.push(failure(item, CHANGED_DURING_IMPORT));
            continue;
          }
          image = { sha256: facts.sha256, width: facts.width, height: facts.height };
          mask = { pixels: facts.maskPixels, width: facts.width, height: facts.height, labels: facts.labels };
        } else {
          image = { sha256: item.recordImage.sha256, width: item.recordImage.width, height: item.recordImage.height };
        }
        const live = getState().studies.find((study) => study.id === item.id);
        const studyNow = { ...live, ...item.studyPatch };
        const record = mergedRecord({
          levels: item.levels, model: item.model, region: item.region, comment: item.comment, study: studyNow,
          image: { file: item.base === 'none' ? item.recordImage.file : live.fileName, ...image },
          modelInfo: item.modelInfo, appVersion: item.recordAppVersion ?? undefined,
          savedAt: item.recordSavedAt ?? new Date().toISOString(), mask,
        });
        const written = await replaceLabelRecord({
          studyId: item.id, addedAt: item.addedAt, file: item.labelFile, studyLabelFile: item.studyLabelFile,
          expect: item.expect, savedAt: item.expectedSavedAt, record, changed: CHANGED_DURING_IMPORT,
        });
        if (written?.status !== 'written') {
          failed.push(failure(item, written?.reason ?? NOT_MERGED));
          continue;
        }
        patch.labelFile = item.labelFile;
      }
      patches.set(item.id, patch);
    } catch {
      failed.push(failure(item, NOT_MERGED));
    } finally {
      onProgress(index + 1, list.length);
    }
  }
  return { patches, failed };
}
