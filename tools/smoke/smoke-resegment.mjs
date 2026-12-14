// Re-runs keep hand work (spec docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md; plan
// docs/superpowers/plans/2026-12-12-hand-work-reruns-import.md, Task 11) against the real, running app and the real
// models. Two synthetic studies, SP-9350 (A) and SP-9351 (B), both the inject-study.js sample film (its bytes parked as
// the session's payload, no file on disk), are:
//
//   1  segmented by the Find tab's Segment button;
//   2  A's L4 moved 5 px through the level editor's wiring (enterLevelEditor, commitHandleMove) and saved (Save edits);
//   3  both marked reviewed with the Analysis screen's own Mark reviewed button (B gets its zero-change record);
//   4  both ticked: `Re-segment 2 selected`, its prompt (Counting hand-edited films…, then the counts), Cancel giving the
//      button back, a changed tick withdrawing the prompt, and the prompt again;
//   5  re-segmented: an import refused while the batch runs; A's hand L4 kept on the study and in its record with the
//      same saved_at, both films still reviewed, and the closing toast;
//   6  A's editor stashed with an unsaved change: the toolbar's Re-run disabled for it, and a Re-segment of A alone
//      skipping it by name;
//   7  B's annotation file damaged: the toolbar's Re-run refused with its toast, B's result untouched;
//   8  a review_moved line seeded on B shown in the Measurements panel and cleared by Mark reviewed;
//   9  the Re-segment button refused while a bundle import runs (disabled, and a forced click opens no prompt);
//  10  no console errors.
//
// The run sequence, from Git Bash with SPINE_CONTOUR_PYTHON (and on this workstation TESSERACT_CMD) set and
// ELECTRON_RUN_AS_NODE unset, the ONNX graphs in backend/onnx:
//
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-resegment node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-resegment node tools/smoke/smoke-resegment.mjs > tools/smoke/out/smoke-resegment.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//
// Every check is a DOM, store or file read; no screenshot is taken. The profile is SMOKE_USER_DATA, else
// SPINE_CONTOUR_USER_DATA, else %TEMP%\spine-contour-resegment. Ids SP-9350-SP-9359 are this suite's (SP-9352-SP-9359
// unused). Cleanup, in `finally`: the two studies, their stashed editor, sidecars and records, and the empty folder the
// refused import read. Exit code 1 on any failed check.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './cdp-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = os.tmpdir();
const USER_DATA = process.env.SMOKE_USER_DATA || process.env.SPINE_CONTOUR_USER_DATA || path.join(TMP, 'spine-contour-resegment');
const LABELS = path.join(USER_DATA, 'labels');
const PREDICTIONS = path.join(USER_DATA, 'predictions');
const NOT_A_BUNDLE = path.join(TMP, 'spine-contour-resegment-not-a-bundle');

const A = 'SP-9350';
const B = 'SP-9351';
const OURS = [A, B];
const FILE_A = 'reseg-a.jpg';
const FILE_B = 'reseg-b.jpg';
// The inject-study.js sample (157x280 JPEG), read from that file so both suites drive the same film.
const SAMPLE_BASE64 = /atob\('([^']+)'\)/.exec(fs.readFileSync(path.join(HERE, 'inject-study.js'), 'utf8'))?.[1] ?? null;

const COUNTING = 'Counting hand-edited films…';
const PROMPT_TWO = 'Re-segment 2 films with the current models? Your hand-edited levels on 1 film are kept. Films stay reviewed unless the model moves a level you didn\'t edit.';
// (Final review M8-4) A's hand-edited levels are not "kept": it is skipped with its unsaved edits, and counted there alone.
const PROMPT_A_UNSAVED = 'Re-segment 1 film with the current models? Films stay reviewed unless the model moves a level you didn\'t edit. 1 film with unsaved edits will be skipped.';
const DONE_TWO = 'Re-segmented 2 of 2 films. · 2 kept their review mark';
const SAVED_ONE = 'Saved 1 edit to the label record.';
const DAMAGED = 'Could not re-run: its annotation file is damaged.';
const STASHED_TITLE = 'Save or discard this film\'s edits before re-running';
const WAIT_DELETE = 'Wait for the segmentation to finish before deleting this study.';
const WAIT_EXPORT_TITLE = 'Wait for the export to finish';
const WAIT_IMPORT_TITLE = 'Wait for the import to finish';
const NOT_BUNDLE_TOAST = 'This folder is not a Spine Contour bundle.';
const MOVED_LINE = 'Re-run moved L3 since the review — check it';
const REVIEW_BUTTON = '.analysis-review';
const RERUN_TOOL = 'button.viewer-tool[aria-label="Re-run segmentation"]';
const RESEGMENT = '[data-find-key="resegment"]';
const RESEGMENT_PROMPT = '[data-find-key="resegment-prompt"]';
const RUN_TIMEOUT = 600000;

// ---------------------------------------------------------------------------
// Collect-and-report.

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${JSON.stringify(detail)}`}`);
}

const cdp = await connect();
const ev = (source) => cdp.evaluate(source);
const js = (value) => JSON.stringify(value);

// Polls a page expression until it is truthy; false on timeout (never throws, so later checks still run).
async function until(expression, timeoutMs = 10000, stepMs = 100) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { if (await ev(expression)) return true; } catch (_error) { /* a transient page exception: poll again */ }
    if (Date.now() >= deadline) return false;
    await cdp.settle(stepMs);
  }
}

const text = (selector) => ev(`document.querySelector(${js(selector)})?.textContent ?? null`);
const present = (selector) => ev(`Boolean(document.querySelector(${js(selector)}))`);
const row = (id) => `.studies-row[data-study-id="${id}"]`;
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const rawRecord = (name) => fs.readFileSync(path.join(LABELS, name), 'utf8');
const savedAtLine = (raw) => raw.match(/"saved_at":\s*"[^"]*"/)?.[0] ?? null;

// The page-side helpers: store reads and a toast log fed by a store subscription that only reads.
async function installHelpers() {
  await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const levels = await import('./renderer/data/levels.js');
    const wiring = await import('./renderer/level-editor.js');
    if (window.__rs?.unsub) window.__rs.unsub();
    const rs = {
      study: (id) => store.getState().studies.find((s) => s.id === id) ?? null,
      editor: () => { const e = store.getState().levelEditor; return e ? { studyId: e.studyId, unsaved: levels.unsavedCount(e), L4: e.levels?.L4?.geometry ?? null } : null; },
      settled: (id) => !store.getState().measurementDrafts?.[id],
      stashed: (id) => wiring.hasStashedEditor(id),
      toasts: [],
    };
    let last = store.getState().toast;
    rs.unsub = store.subscribe((s) => { if (s.toast && s.toast !== last) rs.toasts.push(s.toast); last = s.toast; });
    window.__rs = rs;
    return true;
  })()`);
}

const studyOf = (id) => ev(`window.__rs.study(${js(id)})`);
const toasts = () => ev('window.__rs.toasts.slice()');
const clearToasts = () => ev('(() => { window.__rs.toasts.length = 0; return true; })()');
const toastSeen = (exact, timeoutMs = 8000) => until(`window.__rs.toasts.includes(${js(exact)})`, timeoutMs);
const setStore = (patch) => ev(`import('./renderer/store.js').then((m) => { m.setState(${patch}); return true; })`);
const viaWiring = (call) => ev(`import('./renderer/level-editor.js').then(async (m) => { await ${call}; return true; })`);
const settled = (id, timeoutMs = 15000) => until(`window.__rs.settled(${js(id)})`, timeoutMs);
const batchDone = (timeoutMs = RUN_TIMEOUT) => until(`(async () => { const s = (await import('./renderer/store.js')).getState(); return s.batch === null && s.running === null; })()`, timeoutMs, 500);

// The Find tab with no search, `ticked` ticked.
async function findTab(ticked = []) {
  await setStore(`{ screen: 'studies', studiesTab: 'find', query: '', paramSelected: ${js(ticked)} }`);
  return until(`Boolean(document.querySelector('[data-find-key="segment"]') || document.querySelector('[data-find-key="progress"]'))`, 5000);
}

// Opens a study through its Find row's own handler and waits for its film on the stage: the run card hidden and the
// viewer's prediction snapshot recorded (the run of this session, or a restore from the sidecar).
async function openFromRow(id) {
  await findTab();
  await until(`Boolean(document.querySelector(${js(row(id))}))`, 5000);
  await ev(`document.querySelector(${js(row(id))}).click()`);
  return until(`(async () => {
    const store = await import('./renderer/store.js');
    const viewer = await import('./renderer/components/viewer.js');
    const s = store.getState();
    return s.screen === 'analysis' && s.openId === ${js(id)}
      && document.querySelector('.run-card')?.classList.contains('is-hidden') === true
      && Boolean(viewer.getPrediction(${js(id)})?.geometry);
  })()`, 20000);
}

// A geometry with every [x, y] point moved `dx` px right (smoke-levels.mjs section 20's shift).
const shiftedL4 = (dx) => ev(`(() => {
  const shift = (v) => (Array.isArray(v) ? (v.length === 2 && v.every((n) => typeof n === 'number') ? [v[0] + ${dx}, v[1]] : v.map(shift))
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, shift(inner)])) : v);
  return shift(window.__rs.editor()?.L4 ?? null);
})()`);

// Two geometries (objects and nested arrays of [x, y]) equal within 1e-6.
function samePoints(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => samePoints(v, b[i]));
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => samePoints(a[key], b[key]));
  }
  return a === b;
}
const endplates = (l4) => (l4 ? { superior: l4.superior ?? null, inferior: l4.inferior ?? null } : null);

// Mark reviewed with the Analysis screen's own button, on the open study; resolves once reviewedAt is stamped.
async function markReviewed(id) {
  const ready = await until(`(() => { const b = document.querySelector(${js(REVIEW_BUTTON)}); return b && !b.disabled && b.getBoundingClientRect().width > 0; })()`, 15000);
  if (ready) await ev(`document.querySelector(${js(REVIEW_BUTTON)}).click()`);
  return ready && until(`typeof window.__rs.study(${js(id)})?.reviewedAt === 'string'`, 5000);
}

const resegmentButton = () => ev(`(() => { const b = document.querySelector(${js(RESEGMENT)}); return b ? { label: b.textContent, disabled: b.disabled, title: b.title } : null; })()`);
const promptText = () => text(`${RESEGMENT_PROMPT} > span`);

// ---------------------------------------------------------------------------

async function run() {
  check('precondition: the inject-study.js sample was read', typeof SAMPLE_BASE64 === 'string' && SAMPLE_BASE64.length > 1000, SAMPLE_BASE64?.length ?? null);
  await installHelpers();
  const fresh = await ev(`import('./renderer/store.js').then((m) => m.getState().studies.filter((s) => ${js(OURS)}.includes(s.id)).length)`);
  check(`precondition: profile ${USER_DATA} holds neither ${A} nor ${B}`, fresh === 0, fresh);

  // The two films: the sample's bytes parked as each study's payload (no file on disk), as smoke-studies.mjs's injectFilm.
  await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const analysis = await import('./renderer/screens/analysis.js');
    const bin = atob(${js(SAMPLE_BASE64)}); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const film = (id, fileName) => ({ id, source: 'real', filePath: null, fileName, name: null, workspaceFolder: null, subjectId: null,
      timepoint: null, filmDate: null, addedAt: new Date().toISOString(), view: 'Standing lateral', thumbnail: null,
      measurements: null, geometry: null, qc: null, clinical: {} });
    analysis.setFilePayload(${js(A)}, bytes);
    analysis.setFilePayload(${js(B)}, bytes.slice());
    const ours = new Set(${js(OURS)});
    store.setState((s) => ({ ack: true, studies: [film(${js(A)}, ${js(FILE_A)}), film(${js(B)}, ${js(FILE_B)}), ...s.studies.filter((x) => !ours.has(x.id))],
      screen: 'studies', studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null, selection: null }));
    return true;
  })()`);

  // 1. Segment both.
  await findTab(OURS);
  await until(`document.querySelector('[data-find-key="segment"]')?.textContent === 'Segment 2 selected'`, 5000);
  await clearToasts();
  await ev(`document.querySelector('[data-find-key="segment"]').click()`);
  const segmented = await batchDone();
  const segA = await studyOf(A);
  const segB = await studyOf(B);
  check('1. Segment 2 selected segments both films with the real models (a prediction id, measurements, L4 on each)',
    segmented && [segA, segB].every((s) => typeof s?.predictionId === 'string' && s.measurements && s.geometry?.vertebrae?.L4),
    { segmented, toasts: await toasts(), a: segA && { predictionId: segA.predictionId, L4: Boolean(segA.geometry?.vertebrae?.L4) }, b: segB && { predictionId: segB.predictionId } });
  if (!segA?.geometry?.vertebrae?.L4 || !segB?.geometry) return;

  // 2. A's L4 moved 5 px through the wiring, then Save edits.
  check('2. precondition: A opens on its film (run card hidden, the prediction snapshot)', await openFromRow(A), null);
  await viaWiring(`m.enterLevelEditor(${js(A)})`);
  const entered = await until(`window.__rs.editor()?.studyId === ${js(A)}`, 10000);
  const moved = await shiftedL4(5);
  await viaWiring(`m.commitHandleMove('L4', ${js(moved)})`);
  await settled(A);
  const unsaved = await ev('window.__rs.editor()?.unsaved ?? null');
  await clearToasts();
  await viaWiring('m.saveLevelEdits()');
  const saved = await toastSeen(SAVED_ONE);
  await viaWiring('m.exitNow()');
  await until(`(async () => { const s = (await import('./renderer/store.js')).getState(); return !s.editing && !s.levelEditor; })()`, 5000);
  const afterSave = await studyOf(A);
  const handL4 = endplates(afterSave?.geometry?.vertebrae?.L4);
  let recordA = null;
  try { recordA = readJson(path.join(LABELS, afterSave.labelFile)); } catch (error) { recordA = { error: error.message }; }
  const savedAtA = afterSave?.labelFile ? savedAtLine(rawRecord(afterSave.labelFile)) : null;
  check(`2. L4 moved 5 px (1 unsaved change) and Save edits toasts "${SAVED_ONE}"; the study shows the moved L4 and its record has L4 edited`,
    entered && unsaved === 1 && saved && samePoints(handL4, endplates(moved)) && recordA?.levels?.L4?.state === 'edited' && Boolean(savedAtA),
    { entered, unsaved, saved, handL4, moved: endplates(moved), L4: recordA?.levels?.L4?.state ?? recordA?.error, toasts: await toasts() });

  // 3. Mark both reviewed.
  const reviewedA = await markReviewed(A);
  check('3. precondition: B opens on its film', await openFromRow(B), null);
  const reviewedB = await markReviewed(B);
  const writtenB = await until(`typeof window.__rs.study(${js(B)})?.labelFile === 'string'`, 5000);
  const markA = (await studyOf(A))?.reviewedAt;
  const markB = (await studyOf(B))?.reviewedAt;
  const labelB = (await studyOf(B))?.labelFile;
  check('3. Mark reviewed stamps both films; B, which had no record, gets its zero-change record',
    reviewedA && reviewedB && writtenB && typeof markA === 'string' && typeof markB === 'string' && fs.existsSync(path.join(LABELS, labelB ?? '-')),
    { reviewedA, reviewedB, writtenB, labelB });

  // 4. The button and its prompt.
  await findTab(OURS);
  await until(`Boolean(document.querySelector(${js(RESEGMENT)}))`, 5000);
  const button = await resegmentButton();
  check('4. with both ticked the Find tab offers "Re-segment 2 selected", enabled', button?.label === 'Re-segment 2 selected' && button.disabled === false, button);
  const clicked = await ev(`(() => { document.querySelector(${js(RESEGMENT)}).click();
    return { prompt: document.querySelector(${js(`${RESEGMENT_PROMPT} > span`)})?.textContent ?? null, focus: document.activeElement?.getAttribute('data-find-key') ?? null }; })()`);
  check(`4. the click shows the prompt at once reading "${COUNTING}", focus on its Cancel`, clicked.prompt === COUNTING && clicked.focus === 'resegment-cancel', clicked);
  const counted = await until(`document.querySelector(${js(`${RESEGMENT_PROMPT} > span`)})?.textContent === ${js(PROMPT_TWO)}`, 10000);
  check(`4. then the counts: "${PROMPT_TWO}"`, counted, await promptText());
  await ev(`document.querySelector('[data-find-key="resegment-cancel"]').click()`);
  await cdp.settle(150);
  const afterCancel = { prompt: await present(RESEGMENT_PROMPT), button: await resegmentButton(), focus: await ev(`document.activeElement?.getAttribute('data-find-key') ?? null`) };
  check('4. Cancel takes the prompt away and gives the button back, with the focus', afterCancel.prompt === false && afterCancel.button?.label === 'Re-segment 2 selected' && afterCancel.focus === 'resegment', afterCancel);
  // (Final review FW-10) Disabled by an export or an import holding the flags lock, the button's title says which.
  const lockedBy = async (busy) => {
    await ev(`import('./renderer/study-flags.js').then((m) => { m.setFlagsBusy(${js(busy)}); return true; })`);
    await cdp.settle(150);
    return resegmentButton();
  };
  const byExport = await lockedBy('export');
  const byImport = await lockedBy('import');
  const unlocked = await lockedBy(null);
  check(`4. (FW-10) while an export holds the flags lock the button is disabled, titled "${WAIT_EXPORT_TITLE}"; while an import does, "${WAIT_IMPORT_TITLE}"; then enabled with no title`,
    byExport?.disabled === true && byExport.title === WAIT_EXPORT_TITLE && byImport?.disabled === true && byImport.title === WAIT_IMPORT_TITLE
      && unlocked?.disabled === false && unlocked.title === '', { byExport, byImport, unlocked });
  await ev(`document.querySelector(${js(RESEGMENT)}).click()`);
  const promptedAgain = await present(RESEGMENT_PROMPT);
  await setStore(`{ paramSelected: ${js([A])} }`);
  await cdp.settle(200);
  const withdrawn = { prompt: await present(RESEGMENT_PROMPT), button: await resegmentButton() };
  check('4. unticking B while the prompt waits withdraws it (the button reads Re-segment 1 selected)',
    promptedAgain && withdrawn.prompt === false && withdrawn.button?.label === 'Re-segment 1 selected', { promptedAgain, withdrawn });
  await setStore(`{ paramSelected: ${js(OURS)} }`);
  await until(`document.querySelector(${js(RESEGMENT)})?.textContent === 'Re-segment 2 selected'`, 5000);
  await ev(`document.querySelector(${js(RESEGMENT)}).click()`);
  const back = await until(`document.querySelector(${js(`${RESEGMENT_PROMPT} > span`)})?.textContent === ${js(PROMPT_TWO)}`, 10000);
  check('4. B ticked again and the button clicked: the prompt is back with the same counts', back, await promptText());

  // 5. Confirm. In the same turn the batch has started, an import is refused: barBlocked, so it returns before reading
  // the folder (which is not a bundle, so a read would toast).
  fs.rmSync(NOT_A_BUNDLE, { recursive: true, force: true });
  fs.mkdirSync(NOT_A_BUNDLE, { recursive: true });
  await clearToasts();
  const during = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const screen = await import('./renderer/screens/studies.js');
    document.querySelector('[data-find-key="resegment-confirm"]').click();
    const started = store.getState().batch;
    store.setState({ toast: '' });
    await screen.importBundleFrom(${js(NOT_A_BUNDLE)});
    const importButton = document.querySelector('[data-find-key="import-bundle"]');
    return { mode: started?.mode ?? null, ids: started?.ids ?? null, prompt: Boolean(document.querySelector('[data-find-key="import-prompt"]')),
      toast: store.getState().toast, busy: store.getState().flagsBusy, importDisabled: importButton ? importButton.disabled : null };
  })()`);
  check('5. Re-segment starts a re-segment batch over both films', during.mode === 'resegment' && js([...(during.ids ?? [])].sort()) === js(OURS), during);
  check('5. while it runs, Import bundle… is disabled and importBundleFrom is refused: no prompt, no toast, no lock taken',
    during.importDisabled === true && during.prompt === false && during.toast === '' && during.busy === null, during);
  // (Final review FW-8) The row's own Delete of the film still waiting in the batch is refused before anything is deleted:
  // the wait toast, and its stored result and annotation file stay on disk.
  await clearToasts();
  const queuedDelete = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const s = store.getState();
    const queued = s.batch ? s.batch.ids.find((id) => id !== s.running && s.batch.ids.indexOf(id) >= s.batch.done) ?? null : null;
    if (!queued) return { queued: null };
    const row = '.studies-row[data-study-id="' + queued + '"]';
    document.querySelector(row + ' .studies-delete')?.click();
    const confirmButton = document.querySelector(row + ' .studies-delete-confirm');
    confirmButton?.click();
    const after = store.getState();
    return { queued, prompted: Boolean(confirmButton), batch: Boolean(after.batch), running: after.running,
      labelFile: after.studies.find((x) => x.id === queued)?.labelFile ?? null };
  })()`);
  const deleteRefused = await toastSeen(WAIT_DELETE, 3000);
  await cdp.settle(300);
  const queuedFiles = queuedDelete.queued ? {
    study: Boolean(await studyOf(queuedDelete.queued)),
    sidecar: fs.existsSync(path.join(PREDICTIONS, `${queuedDelete.queued}.json`)),
    record: Boolean(queuedDelete.labelFile) && fs.existsSync(path.join(LABELS, queuedDelete.labelFile)),
  } : null;
  check(`5. (FW-8) Delete on the film still queued in the batch is refused with "${WAIT_DELETE}": the study, its stored result and its annotation file stay`,
    queuedDelete.prompted === true && queuedDelete.batch === true && queuedDelete.running !== queuedDelete.queued && deleteRefused
      && queuedFiles?.study === true && queuedFiles.sidecar === true && queuedFiles.record === true, { queuedDelete, queuedFiles, toasts: await toasts() });
  const resegmented = await batchDone();
  const doneToast = await toastSeen(DONE_TWO, 5000);
  const reA = await studyOf(A);
  const reB = await studyOf(B);
  let recordAfter = null;
  try { recordAfter = readJson(path.join(LABELS, reA.labelFile)); } catch (error) { recordAfter = { error: error.message }; }
  check('5. the batch ends', resegmented, null);
  check("5. A's L4 on the study is still the hand corners", samePoints(endplates(reA?.geometry?.vertebrae?.L4), handL4),
    { now: endplates(reA?.geometry?.vertebrae?.L4), hand: handL4 });
  check("5. A's record on disk keeps its saved_at byte-identical and L4 edited, with the hand corners",
    reA?.labelFile === afterSave.labelFile && savedAtLine(rawRecord(reA.labelFile)) === savedAtA && recordAfter?.levels?.L4?.state === 'edited'
      && js(recordAfter?.levels?.L4?.corners) === js(recordA?.levels?.L4?.corners),
    { savedAt: [savedAtA, reA?.labelFile ? savedAtLine(rawRecord(reA.labelFile)) : null], L4: recordAfter?.levels?.L4?.state ?? recordAfter?.error });
  check('5. both films are still reviewed, their marks unchanged (same film, same model)', reA?.reviewedAt === markA && reB?.reviewedAt === markB,
    { a: [markA, reA?.reviewedAt], b: [markB, reB?.reviewedAt] });
  check(`5. the closing toast reads "${DONE_TWO}"`, doneToast, await toasts());

  // 6. A stashed editor: one more unsaved change on A, then B opened from the list.
  check('6. precondition: A opens again', await openFromRow(A), null);
  await viaWiring(`m.enterLevelEditor(${js(A)})`);
  await until(`window.__rs.editor()?.studyId === ${js(A)}`, 10000);
  await viaWiring(`m.commitHandleMove('L4', ${js(await shiftedL4(3))})`);
  await settled(A);
  const unsavedA = await ev('window.__rs.editor()?.unsaved ?? null');
  await openFromRow(B);
  const stash = await ev(`(async () => ({ editor: (await import('./renderer/store.js')).getState().levelEditor, stashed: window.__rs.stashed(${js(A)}) }))()`);
  check('6. one unsaved change on A, then B opened from the list: no editor, and A\'s is stashed', unsavedA === 1 && stash.editor === null && stash.stashed === true, { unsavedA, stash });
  await openFromRow(A);
  const rerunA = await ev(`(() => { const b = document.querySelector(${js(RERUN_TOOL)}); return b ? { disabled: b.disabled, title: b.title } : null; })()`);
  check(`6. A open again, not in edit mode: the toolbar's Re-run is disabled, titled "${STASHED_TITLE}"`, rerunA?.disabled === true && rerunA.title === STASHED_TITLE, rerunA);
  await findTab([A]);
  await until(`document.querySelector(${js(RESEGMENT)})?.textContent === 'Re-segment 1 selected'`, 5000);
  await ev(`document.querySelector(${js(RESEGMENT)}).click()`);
  const promptA = await until(`document.querySelector(${js(`${RESEGMENT_PROMPT} > span`)})?.textContent === ${js(PROMPT_A_UNSAVED)}`, 10000);
  check(`6. Re-segment of A alone asks "${PROMPT_A_UNSAVED}"`, promptA, await promptText());
  const nameA = await ev(`import('./renderer/data/labels.js').then((m) => m.studyName(window.__rs.study(${js(A)})))`);
  const skippedToast = `Re-segmented 0 of 1 film. · 1 skipped with unsaved edits: ${nameA}`;
  await clearToasts();
  await ev(`document.querySelector('[data-find-key="resegment-confirm"]').click()`);
  const skippedDone = await batchDone(60000);
  const skipped = await toastSeen(skippedToast, 5000);
  const stillA = await studyOf(A);
  check(`6. the batch skips A by name: "${skippedToast}"; A keeps its result and its stash`,
    skippedDone && skipped && stillA?.predictionId === reA?.predictionId && (await ev(`window.__rs.stashed(${js(A)})`)) === true,
    { toasts: await toasts(), predictionId: [reA?.predictionId, stillA?.predictionId] });

  // 7. B's annotation file damaged: the toolbar's Re-run is refused.
  fs.writeFileSync(path.join(LABELS, reB.labelFile), '{');
  check('7. precondition: B opens again', await openFromRow(B), null);
  const before7 = await studyOf(B);
  await until(`(() => { const b = document.querySelector(${js(RERUN_TOOL)}); return b && !b.disabled; })()`, 10000);
  await clearToasts();
  await ev(`document.querySelector(${js(RERUN_TOOL)}).click()`);
  const refused = await toastSeen(DAMAGED, 30000);
  await until(`(async () => (await import('./renderer/store.js')).getState().running === null)()`, 10000);
  const after7 = await studyOf(B);
  check(`7. with "{" in B's record the toolbar's Re-run toasts "${DAMAGED}"`, refused, await toasts());
  check('7. and B keeps its result: the same prediction id, geometry and measurements, still reviewed',
    after7?.predictionId === before7?.predictionId && js(after7?.geometry) === js(before7?.geometry) && js(after7?.measurements) === js(before7?.measurements)
      && after7?.reviewedAt === before7?.reviewedAt,
    { predictionId: [before7?.predictionId, after7?.predictionId], reviewedAt: [before7?.reviewedAt, after7?.reviewedAt] });

  // 8. A review_moved line seeded on B (unreviewed), shown, then cleared by Mark reviewed.
  await ev(`import('./renderer/store.js').then((m) => { m.setState((s) => ({ studies: s.studies.map((x) => (x.id === ${js(B)}
    ? { ...x, reviewedAt: null, qc: { ...(x.qc ?? {}), review_moved: { by: 'rerun', codes: ['L3'] } } } : x)) })); return true; })`);
  const shown = await until(`[...document.querySelectorAll('.meas-warning')].some((e) => e.textContent === ${js(MOVED_LINE)})`, 5000);
  const marked = await markReviewed(B);
  const after8 = await studyOf(B);
  await cdp.settle(150);
  const gone = await ev(`![...document.querySelectorAll('.meas-warning')].some((e) => e.textContent === ${js(MOVED_LINE)})`);
  check(`8. a seeded review_moved line shows "${MOVED_LINE}" in the Measurements panel`, shown,
    await ev(`[...document.querySelectorAll('.meas-warning')].map((e) => e.textContent)`));
  check('8. Mark reviewed stamps B and clears the line from its qc and the panel',
    marked && typeof after8?.reviewedAt === 'string' && after8?.qc && !Object.hasOwn(after8.qc, 'review_moved') && gone,
    { reviewedAt: after8?.reviewedAt, qcKeys: after8?.qc ? Object.keys(after8.qc) : null, gone });

  // 9. The Re-segment button while a bundle import reads: disabled, and a forced click opens no prompt.
  await findTab([B]);
  await until(`document.querySelector(${js(RESEGMENT)})?.textContent === 'Re-segment 1 selected'`, 5000);
  await clearToasts();
  const importing = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const screen = await import('./renderer/screens/studies.js');
    const idle = (() => { const b = document.querySelector(${js(RESEGMENT)}); return { disabled: b.disabled }; })();
    const running = screen.importBundleFrom(${js(NOT_A_BUNDLE)});
    const b = document.querySelector(${js(RESEGMENT)});
    const during = { busy: store.getState().flagsBusy, disabled: b ? b.disabled : null };
    if (b) { b.disabled = false; b.click(); }
    during.prompt = Boolean(document.querySelector(${js(RESEGMENT_PROMPT)}));
    await running;
    const a = document.querySelector(${js(RESEGMENT)});
    return { idle, during, after: { busy: store.getState().flagsBusy, disabled: a ? a.disabled : null, prompt: Boolean(document.querySelector(${js(RESEGMENT_PROMPT)})) } };
  })()`);
  const readToast = await toastSeen(NOT_BUNDLE_TOAST, 5000);
  check('9. while an import reads, the Re-segment button is disabled and a forced click opens no prompt',
    importing.idle.disabled === false && importing.during.busy === 'import' && importing.during.disabled === true && importing.during.prompt === false, importing);
  check(`9. once the import ends ("${NOT_BUNDLE_TOAST}") the button is enabled again, no prompt`,
    readToast && importing.after.busy === null && importing.after.disabled === false && importing.after.prompt === false, { importing, toasts: await toasts() });
}

// ---------------------------------------------------------------------------
// Cleanup: the two studies, their stash, sidecars and records; the store keys this suite touched.

async function cleanup() {
  const removed = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const wiring = await import('./renderer/level-editor.js');
    const ids = ${js(OURS)};
    const labels = store.getState().studies.filter((s) => ids.includes(s.id)).map((s) => s.labelFile).filter((n) => typeof n === 'string' && n !== '');
    store.setState({ editing: false, levelEditor: null, selection: null, screen: 'studies', studiesTab: 'find', openId: null, query: '', paramSelected: [] });
    for (const id of ids) { wiring.forgetLevelEditor(id); try { await api.deletePrediction(id); } catch (_e) {} }
    for (const name of labels) { try { await api.deleteLabelRecord(name); } catch (_e) {} }
    store.setState((s) => ({ studies: s.studies.filter((x) => !ids.includes(x.id)) }));
    if (window.__rs?.unsub) window.__rs.unsub();
    delete window.__rs;
    return { ids, labels };
  })()`);
  for (const id of OURS) fs.rmSync(path.join(PREDICTIONS, `${id}.json`), { force: true });
  for (const name of removed?.labels ?? []) fs.rmSync(path.join(LABELS, name), { force: true });
  fs.rmSync(NOT_A_BUNDLE, { recursive: true, force: true });
}

let crashed = null;
try {
  await until(`document.querySelector('#app')?.childElementCount > 0`, 30000);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.bringToFront');
  await run();
} catch (error) {
  crashed = error;
  check('the suite ran to the end without throwing', false, String(error?.stack ?? error));
} finally {
  try {
    await cleanup();
  } catch (error) {
    check('the cleanup ran', false, String(error?.stack ?? error));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  check('10. no console errors or exceptions during the run', cdp.errors.length === 0, cdp.errors);
  cdp.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exit(failed || crashed ? 1 : 0);
