// Plan 05 Task 8 persistence smoke, in three phases. The controller drives it as:
//
//   node tools/smoke/launch.mjs
//   node tools/smoke/smoke-persist.mjs --phase run
//   node tools/smoke/cdp.mjs --quit
//   SMOKE_KEEP_PROFILE=1 node tools/smoke/launch.mjs
//   node tools/smoke/smoke-persist.mjs --phase restart
//
// There is a third phase, --phase measurefail, but it is PARKED and not part of the standard run.
// DO NOT KILL THE BACKEND TO TRY IT: main.js:253-256 raises a blocking dialog.showErrorBox when
// the backend exits under a live window, which wedges the main process and kills CDP -- measured,
// not theorised (the suite dies with "fetch failed / HeadersTimeoutError"). See the PARKED note
// below and tools/smoke/README.md.
//
// Phase 1 segments SP-9000 (about 9 s for the embedded 157x280 sample; capped at 400 s the way
// run-and-wait.js caps it) and records what it measured in out/persist-state.json. Phase 2 reads
// that back and asserts the record, the film and the prediction snapshot all survived the
// restart. Phase 3 would cover the one thing phases 1-2 cannot -- what a FAILED /measure restores
// -- but see PARKED below. The scratch profile is SPINE_CONTOUR_USER_DATA, as launch.mjs defaults.
// (2026-10-01, issue #39 port) Phase 1 also seeds a failure -- processingError and processingErrorAt --
// on a second, unsegmented film, FAILED_ID, which phase 2 expects to read Failed, dated, after the
// restart; phase 2 seeds one on SP-9000 before its re-run, which must clear both fields.
//
// WHY PHASE 3 IS ITS OWN APP SESSION. recordPrediction's third argument reaches nothing but the
// measure queue's `measured` map (via replaceMeasured), and that map is read in exactly one
// place: recalculate's catch branch (measure-queue.js:42-45). So the argument is observable only
// when a /measure FAILS on a corrected, restored study. Two constraints then collide: the
// SUCCESS branch overwrites the map (measure-queue.js:38), so the failure must be the FIRST
// /measure after the restore; and restoreFilm only re-seeds the map on a fresh mount that missed
// the imageCache. Phase 2 needs /measure working; this phase needs it dead.
//
// PARKED -- phase 3 CANNOT BE RUN TODAY, and the code below is kept only because it will work
// unchanged the day a lever exists. Every route into a genuinely failing /measure is blocked:
// stubbing the bridge in-page is impossible (contextBridge.exposeInMainWorld under
// contextIsolation makes window.spineContour non-configurable -- assignment silently no-ops,
// redefinition throws "Cannot redefine property"; api.js's exports are live bindings and
// createMeasureQueue's `measure` is a closure parameter); killing the backend after launch trips
// main.js:253-256's blocking dialog.showErrorBox and wedges CDP; and starting with a bogus
// SPINE_CONTOUR_PYTHON throws out of waitForBackend (main.js:224) before createWindow, so
// main.js:272-275's modal fires and no page target ever appears. The correction-vs-prediction
// restore semantics are covered by code review and the manual gate instead, not by this suite.
//
// Phase 1 deliberately ends on a CORRECTION, not on RESET TO PREDICTION. The study's stored
// geometry has to differ from the sidecar's for phase 2 to test anything: recordPrediction's
// third argument (the geometry the study's current numbers describe) collapses onto its default
// the moment the two are value-identical, and that argument is the riskiest semantic here -- it
// is what stops a failed /measure after a restart from silently reverting a correction to the
// prediction. Do not "tidy" the phase to end on the reset.
//
// The sample film is 157x280 -- NARROWER than the 300x150 canvases start at -- so "sized to the
// film" is checked against the base canvas (see sizedToFilm), never against a width threshold.
//
// ORDER NOTE for phase 2. The brief lists the missing-sidecar path last, after the successful
// restore. It cannot run there: screens/analysis.js keeps ONE study's decoded bitmaps across
// navigation on purpose (its imageCache, and teardown() says so explicitly), so once a restore
// has succeeded, leaving the study and coming back re-hands the cached bitmaps and never reads
// the sidecar again -- FILM UNAVAILABLE is unreachable without reloading the renderer. The
// missing-sidecar path therefore runs FIRST, while the cache is still empty, and a failed
// restore leaves it empty (cacheImages is never reached), so the successful restore that
// follows is the genuine article. Same checks, reachable order.
//
// The same cache decides where phase 2's RE-RUN (section E) can go: a completed run warms it, so
// a re-run anywhere before the successful restore would stop that restore from happening at all.
// The re-run therefore runs LAST, off the toolbar's Re-run segmentation button rather than the
// FILM UNAVAILABLE card's -- both are the one handler screens/analysis.js installs. Section E
// says so at length.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './cdp-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(HERE, 'out');
const STATE_FILE = path.join(OUT_DIR, 'persist-state.json');
const USER_DATA = process.env.SPINE_CONTOUR_USER_DATA || path.join(os.tmpdir(), 'spine-contour-smoke');
const STUDY_ID = 'SP-9000';
// (2026-10-01, issue #39 port) A real, unsegmented film carrying a stored failure, reserved for this
// suite (no other suite injects SP-9010), and the failure seeded on it in the two fields the record
// keeps (port spec 4): a real backend sentence (backend/film_detection.py) at a fixed time.
const FAILED_ID = 'SP-9010';
const SEEDED_FAILURE = { processingError: 'Automatic film detection was inconclusive. Choose cervical, lumbar or standing / full spine manually.', processingErrorAt: '2026-09-29T12:00:00.000Z' };
// (2026-12-12, hand work through re-runs, HW2) The review mark seeded with that failure, so section E's re-run of the same
// film with the same model can be seen to keep it: by phase restart the mark is already gone (the nudge settles through
// measure-queue's writeStudy, which writes reviewedAt: null).
const SEEDED_REVIEW = '2026-09-29T12:05:00.000Z';
const SIDECAR = path.join(USER_DATA, 'predictions', `${STUDY_ID}.json`);
// (2026-11-16, study-flags) The flags phase 1 puts on SP-9000: two spellings, one with a capital, in a chosen order.
const PERSIST_FLAGS = ['Hardware', 'olif outcomes'];
const JPEG_PREFIX = 'data:image/jpeg;base64,';

const PHASES = ['run', 'restart', 'measurefail'];
const phaseFlag = process.argv.indexOf('--phase');
const PHASE = phaseFlag === -1 ? 'run' : process.argv[phaseFlag + 1];
if (!PHASES.includes(PHASE)) {
  console.error(`usage: node tools/smoke/smoke-persist.mjs --phase ${PHASES.join('|')}`);
  process.exit(2);
}

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: Boolean(ok), detail });

// A section whose SETUP did not happen is skipped, never passed. An assertion that reports PASS
// because its precondition failed is worse than no assertion: it is a green tick certifying
// nothing. Same mechanism smoke-studies.mjs uses; a skip never affects the exit code, it just
// says out loud which coverage this run did not actually get.
const skips = [];
const skip = (name, why) => skips.push({ name, why });

// Deep equality with key order normalised: the store's geometry reaches us through
// structuredClone and the sidecar's through JSON.parse, and neither promises key order.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const FAILED_MEASURE = /correction was not applied|Could not update measurements/;

const cdp = await connect();

const openStudy = () => cdp.evaluate("import('./renderer/store.js').then((m) => { const s = m.getState(); return s.studies.find((x) => x.id === s.openId) ?? null; })");
const storedStudy = () => cdp.evaluate(`import('./renderer/store.js').then((m) => m.getState().studies.find((x) => x.id === ${JSON.stringify(STUDY_ID)}) ?? null)`);
const sidecarFromApp = () => cdp.evaluate(`window.spineContour.loadPrediction(${JSON.stringify(STUDY_ID)})`);
const text = (selector) => cdp.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); return e ? e.textContent : null; })()`);
const l1sa = (geometry) => (geometry && geometry.vertebrae && geometry.vertebrae.L1 ? geometry.vertebrae.L1.superior[0] : null);
// (2026-10-01, issue #39 port) A status pill as the page shows it: classes, label and title (null when
// it has none). A Failed pill's title is `Segmentation failed`, a middle dot and the date of
// processingErrorAt in reviewedLabel's format, a newline, then the reason (port spec 5). The date is
// formatted here, in Node, on the same machine and time zone as the app.
const statusPill = (selector) => cdp.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(selector)}); return b ? { cls: b.className, text: b.textContent.trim(), title: b.getAttribute('title') } : null; })()`);
const FAILED_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const SEEDED_TITLE = `Segmentation failed \u00B7 ${FAILED_DATE.format(new Date(SEEDED_FAILURE.processingErrorAt))}\n${SEEDED_FAILURE.processingError}`;
const isSeededFailedPill = (pill) => Boolean(pill) && pill.cls === 'badge badge-fail' && pill.text === 'Failed' && pill.title === SEEDED_TITLE;
const regionNote = () => cdp.evaluate(`(() => { const e = document.querySelector('.analysis-region-bar .meas-note'); return e ? { text: e.textContent, failed: e.classList.contains('is-failed') } : null; })()`);

// The card as it reads on screen, plus the two toolbar buttons the film's state gates.
const stageState = () => cdp.evaluate(`(() => {
  const card = document.querySelector('.run-card');
  const button = document.querySelector('.run-button');
  const edit = document.querySelector('.viewer-tool[aria-label="Edit segmentation"], .viewer-tool[aria-label="Done editing"]');
  const rerun = document.querySelector('.viewer-tool[aria-label="Re-run segmentation"]');
  const canvas = document.querySelector('.viewer-canvas-dynamic');
  // The FIRST .viewer-canvas is the static layer, which drawStaticLayer paints the radiograph
  // onto 1:1. sizeCanvases sets both layers together, so the static layer is the reference the
  // dynamic layer has to match.
  const base = document.querySelector('.viewer-canvas');
  return {
    base: base ? [base.width, base.height] : null,
    cardVisible: Boolean(card) && !card.classList.contains('is-hidden'),
    eyebrow: document.querySelector('.run-eyebrow')?.textContent ?? null,
    buttonVisible: Boolean(button) && !button.classList.contains('is-hidden'),
    buttonText: button ? button.textContent : null,
    buttonDisabled: button ? button.disabled : null,
    editDisabled: edit ? edit.disabled : null,
    rerunDisabled: rerun ? rerun.disabled : null,
    canvas: canvas ? [canvas.width, canvas.height] : null,
  };
})()`);

// "Sized to the film" means the dynamic layer matches the static layer sizeCanvases set from the
// bitmap AND is not the untouched 300x150 default both canvases start at. Derived from the base
// canvas, never from a literal: the embedded sample is 157x280, so it is NARROWER than the
// default canvas and no `width > 300` predicate can ever hold for a correctly sized stage.
const DEFAULT_CANVAS = [300, 150];
const sizedToFilm = (stage) => Boolean(stage && stage.canvas && stage.base)
  && stage.canvas[0] === stage.base[0] && stage.canvas[1] === stage.base[1]
  && !(stage.canvas[0] === DEFAULT_CANVAS[0] && stage.canvas[1] === DEFAULT_CANVAS[1]);

// An edit-bar button by its label, with its live rect and disabled flag.
const editBarButton = (label) => cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.viewer-editbar button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return null; const r = b.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, disabled: b.disabled }; })()`);

async function waitFor(fn, timeoutMs = 5000, stepMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    last = await fn();
    if (last) return last;
    if (Date.now() >= deadline) return null;
    await cdp.settle(stepMs);
  }
}

async function openFromStudies() {
  await cdp.setState('{ ack: true, screen: "studies", query: "" }');
  await cdp.settle(120);
  const row = await cdp.rect(`.studies-row[data-study-id="${STUDY_ID}"]`);
  if (!row) return null;
  await cdp.click(row.cx, row.cy);
  await cdp.settle(150);
  return row;
}

async function backToStudies() {
  const back = await cdp.rect('.icon-btn[aria-label="Back to studies"]');
  if (!back) return false;
  await cdp.click(back.cx, back.cy);
  await cdp.settle(150);
  return true;
}

async function enterEditMode() {
  const edit = await cdp.rect('.viewer-tool[aria-label="Edit segmentation"]');
  if (!edit) return false;
  await cdp.click(edit.cx, edit.cy);
  await cdp.settle(250);
  return (await cdp.state()).editing === true;
}

// (2026-10-10, level editor) Leaving edit mode with level edits unsaved shows the panel's exit prompt (plan D7),
// and the prompt's Discard would put the correction back. So a phase that ends its edit session on a correction
// saves first: Save edits writes userData/labels/<stem>.label.json and resets the baseline (D2), the corrected
// geometry stays on the record, and DONE then leaves at once. Resolves with the study's labelFile, or null.
async function saveLevelEdits() {
  const save = await cdp.rect('.lv-save');
  const enabled = await cdp.evaluate(`(() => { const b = document.querySelector('.lv-save'); return Boolean(b) && !b.disabled; })()`);
  if (save && enabled) {
    await cdp.click(save.cx, save.cy);
    await waitFor(async () => (await cdp.evaluate(`(() => document.querySelector('.lv-unsaved')?.textContent === 'NOTHING TO SAVE')()`)), 8000);
  }
  return (await storedStudy())?.labelFile ?? null;
}

// Focus L1 SA, nudge it right `times`, and return the SETTLED state after the round trip.
//
// Why settling matters: ArrowRight commits the nudged geometry to the store SYNCHRONOUSLY
// (measure-queue's commitGeometry -> writeStudy) and only then SCHEDULES /measure, behind a
// 150 ms debounce. So polling the geometry alone resolves on the local optimistic write and
// says nothing about whether /measure succeeded, failed, or ran at all. Only a successful
// /measure writes `measurements`, so a changed measurements object is the settled signal --
// and reading the geometry before it would capture a value /measure is about to replace.
// A failure instead toasts and restores the last measured geometry, which is why the poll
// watches the toast too.
// The key sequence only, returning the handle the level editor focused. Split out from nudgeAndSettle
// because a successful /measure and a forced failure settle on different signals: success writes
// `measurements`, failure only rewrites `geometry` and toasts. Both start from the same keys.
// (2026-10-10, level editor) The focused handle is state.levelEditor.handle, set through the page's own
// renderer/level-editor.js: selecting the L1 row focuses its first handle, SA, and setFocusedHandle names it
// outright, so the landing handle never depends on what the previous section left focused. (Before the level
// editor this pressed Tab from a cleared selection and relied on the old fixed Tab order's first stop.)
async function selectAndNudge(times) {
  // Focus must not be inside the edit bar or the levels panel: viewer.js's handleKeyDown leaves Tab there as
  // ordinary focus movement (BD-11 d), and arrows on a focused slider are the slider's.
  await cdp.evaluate('(() => { const a = document.activeElement; if (a && a.blur) a.blur(); return true; })()');
  await cdp.evaluate("import('./renderer/level-editor.js').then((m) => { m.selectLevelRow('L1'); m.setFocusedHandle({ code: 'L1', handle: 'SA' }); return true; })");
  await cdp.settle(60);
  const selection = (await cdp.state()).levelEditor?.handle ?? null;
  for (let i = 0; i < times; i += 1) {
    await cdp.key('ArrowRight');
    await cdp.settle(30);
  }
  await cdp.settle(400);
  return selection;
}

async function nudgeAndSettle(times, timeoutMs = 20000) {
  const before = await openStudy();
  if (!before) return { before: null, selection: null, after: null, failed: null };
  // Clear the toast first: this helper treats a failure toast as the failure signal, and toasts
  // linger 2.2 s to 8 s by length (toastDuration in components/toast.js). Without this, a nudge issued shortly after the forced
  // failure in section D1 would read that stale toast and report its own /measure as failed.
  await cdp.setState('{ toast: "" }');
  const selection = await selectAndNudge(times);
  const settled = await waitFor(async () => {
    const state = await cdp.state();
    if (FAILED_MEASURE.test(state.toast || '')) return { failed: state.toast };
    const study = await openStudy();
    return study && !same(study.measurements, before.measurements) ? { study } : null;
  }, timeoutMs);
  return {
    before,
    selection,
    after: settled && settled.study ? settled.study : null,
    failed: settled && settled.failed ? settled.failed : null,
  };
}

// Arms an in-page listener for a toast containing `needle` BEFORE the action meant to raise it,
// and returns a collector that resolves with the toast text, or null on timeout. Polling would be
// racy: showToast clears the message after 2.2 s to 8 s by length (toastDuration in components/toast.js), so a slow poll could
// miss a toast that really did fire and report the opposite of the truth. Same subscribe-then-act
// shape run-and-wait.js uses. The timeout is inside the page, so a toast that never comes fails
// this section loudly instead of hanging it.
async function armToastWait(needle, timeoutMs = 15000) {
  await cdp.setState('{ toast: "" }');
  await cdp.evaluate(`(async () => {
    const m = await import('./renderer/store.js');
    window.__toastWait = new Promise((resolve) => {
      let un = null;
      const timer = setTimeout(() => { if (un) un(); resolve(null); }, ${timeoutMs});
      un = m.subscribe((s) => {
        if (s.toast && s.toast.includes(${JSON.stringify(needle)})) { clearTimeout(timer); un(); resolve(s.toast); }
      });
    });
    return true;
  })()`);
  return () => cdp.evaluate('window.__toastWait.finally(() => { delete window.__toastWait; })');
}


// The saver writes on every reference change, but it writes asynchronously. Phase 2 compares the
// restored record against what phase 1 recorded, so phase 1 must not exit until studies.json
// actually holds the geometry it is about to write to persist-state.json.
const persistedMatches = (geometry) => waitFor(async () => {
  const raw = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)}) ?? null)`);
  return raw && same(raw.geometry, geometry) ? raw : null;
}, 5000);

// Puts the sidecar copy that was moved aside back -- but NEVER over a sidecar that exists. A
// re-run recreates the sidecar from the film, and renaming the old copy over that freshly
// written one would silently let the stale sidecar win, which is the whole thing section E is
// checking. When the live sidecar is back, the copy is simply dropped. Idempotent, so it is
// safe in a `finally` that may run after the copy was already dealt with.
function restoreSidecarFromBak() {
  const bak = `${SIDECAR}.bak`;
  if (!fs.existsSync(bak)) return;
  if (fs.existsSync(SIDECAR)) fs.rmSync(bak);
  else fs.renameSync(bak, SIDECAR);
}

try {
  if (PHASE === 'run') {
    // 1. SP-9000, unsegmented, open on Analysis. inject-study.js prepends it and replaces any
    // copy an earlier suite left in this profile, so it both creates and reuses.
    const injected = await cdp.evaluate(fs.readFileSync(path.join(HERE, 'inject-study.js'), 'utf8'));
    check('inject-study.js parks SP-9000 and opens Analysis', injected && injected.screen === 'analysis' && injected.openId === STUDY_ID, injected);
    // Read the card itself, not inject-study.js's `runButton`: that is only a querySelector
    // existence test, and .run-button is in the DOM from mount onward whatever the card shows.
    const queued = await stageState();
    check('the run card is visible, UNSEGMENTED, offering Run segmentation',
      queued.cardVisible === true && queued.eyebrow === 'UNSEGMENTED' && queued.buttonVisible === true
      && queued.buttonText === 'Run segmentation' && queued.buttonDisabled === false, queued);

    // 2. Run segmentation and wait for it, exactly as run-and-wait.js does (<= 400 s).
    const run = await cdp.evaluate(fs.readFileSync(path.join(HERE, 'run-and-wait.js'), 'utf8'));
    check('segmentation completed', run && run.result === 'done', run && { result: run.result, seconds: run.seconds, toast: run.toast });

    const study = await openStudy();
    check('the study carries measurements and geometry', Boolean(study && study.measurements && study.geometry), study && { measurements: Boolean(study.measurements), geometry: Boolean(study.geometry) });
    const lordosis = study && study.measurements && study.measurements.LL ? study.measurements.LL['L1-S1'] : null;
    check('lumbar lordosis L1-S1 is a number', typeof lordosis === 'number' && Number.isFinite(lordosis), lordosis);

    // 3. The thumbnail: a JPEG data URI that decodes to at most 128 px on its long edge.
    const thumb = await cdp.evaluate(`(async () => {
      const m = await import('./renderer/store.js');
      const st = m.getState().studies.find((x) => x.id === ${JSON.stringify(STUDY_ID)});
      const uri = st ? st.thumbnail : null;
      if (typeof uri !== 'string') return { uri: null };
      const size = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve([img.naturalWidth, img.naturalHeight]);
        img.onerror = () => resolve(null);
        img.src = uri;
      });
      return { prefix: uri.slice(0, ${JPEG_PREFIX.length}), length: uri.length, size };
    })()`);
    check('study.thumbnail is a base64 JPEG data URI', thumb && thumb.prefix === JPEG_PREFIX && thumb.length > JPEG_PREFIX.length, thumb);
    check('the thumbnail decodes to a long edge of at most 128 px', Boolean(thumb && thumb.size) && Math.max(...thumb.size) <= 128 && Math.min(...thumb.size) > 0, thumb && thumb.size);

    // 4. The sidecar on disk, read back through the app's own bridge.
    const sidecar = await sidecarFromApp();
    const wanted = ['image_png', 'mask_png', 'femoral_mask_png', 'labels', 'measurements', 'geometry'];
    const missingKeys = sidecar ? wanted.filter((k) => sidecar[k] == null) : wanted;
    check('loadPrediction returns the raw /predict response', missingKeys.length === 0, { missingKeys, keys: sidecar ? Object.keys(sidecar) : null });
    check('the sidecar geometry matches the study record', Boolean(sidecar && study) && same(sidecar.geometry, study.geometry), null);

    // 5. The record round-trips through studies.json.
    const persisted = await cdp.evaluate(`(async () => {
      const start = Date.now();
      while (Date.now() - start < 5000) {
        const raw = await window.spineContour.loadStudies();
        const found = (raw.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)});
        if (found && found.measurements) {
          return { found: true, measurements: found.measurements, hasGeometry: Boolean(found.geometry), thumbnailPrefix: typeof found.thumbnail === 'string' ? found.thumbnail.slice(0, ${JPEG_PREFIX.length}) : null };
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      return { found: false };
    })()`);
    check('loadStudies() shows the record with measurements, geometry and thumbnail',
      persisted.found === true && persisted.hasGeometry === true && persisted.thumbnailPrefix === JPEG_PREFIX,
      { found: persisted.found, hasGeometry: persisted.hasGeometry, thumbnailPrefix: persisted.thumbnailPrefix });
    check('the persisted measurements match the store', persisted.found === true && Boolean(study) && same(persisted.measurements, study.measurements), null);

    // 6. Back on Studies the row is segmented, never Processing, and still names itself after
    // its file. The list no longer carries a lordosis cell -- it is for finding a study, not for
    // reading its numbers -- so the measurement itself is asserted against the store above.
    check('back button returns to Studies', await backToStudies(), null);
    const row = await cdp.evaluate(`(() => {
      const r = document.querySelector('.studies-row[data-study-id="${STUDY_ID}"]');
      if (!r) return null;
      const badge = r.querySelector('.badge');
      return {
        badge: badge ? badge.textContent.trim() : null,
        name: r.querySelector('.studies-cell-id')?.textContent ?? null,
        folder: r.querySelector('.studies-cell-folder')?.textContent ?? null,
      };
    })()`);
    check('the row badge reads Segmented or Needs review', Boolean(row) && (row.badge === 'Segmented' || row.badge === 'Needs review'), row);
    check('the row still shows the name derived from the film, not the id',
      Boolean(row) && row.name === '13462cd9-a59f-4aab-9256-cbd723fb978c', row && row.name);
    check('the row derives its FOLDER cell from the film path that survived the restart',
      Boolean(row) && row.folder === 'design_src', row && row.folder);
    // Read the STORE, not the cell: studyName() falls back to the filename stem, so a rendered
    // name would look right even if validateStudy had silently dropped the stored field. This
    // round-trips through the saver and back out of validateStudy, which is what proves `name`
    // and `workspaceFolder` are on the whitelist -- without them a rename would work all session
    // and be gone at the next launch. (`in` and not a truthiness test: workspaceFolder is
    // legitimately null here, and a dropped key would read as null too.)
    const storedFields = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => {
      const s = (r.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)});
      return s ? { hasNameKey: 'name' in s, name: s.name, hasWorkspaceKey: 'workspaceFolder' in s, workspaceFolder: s.workspaceFolder } : null;
    })`);
    check('the stored record kept `name` through validateStudy',
      Boolean(storedFields) && storedFields.hasNameKey === true && storedFields.name === '13462cd9-a59f-4aab-9256-cbd723fb978c', storedFields);
    check('the stored record kept `workspaceFolder`, null for a film added by hand',
      Boolean(storedFields) && storedFields.hasWorkspaceKey === true && storedFields.workspaceFolder === null, storedFields);

    // 7. Re-opening the row shows the film: the dynamic canvas is sized to it, not left at 300x150.
    check('the row re-opens the study', Boolean(await openFromStudies()), null);
    const stage = await stageState();
    check('the dynamic canvas matches the film-sized base canvas and is not the 300x150 default', sizedToFilm(stage), { canvas: stage.canvas, base: stage.base });
    check('the run card is hidden for a study with a film', stage.cardVisible === false, stage);

    // 8. Editing: RESET TO PREDICTION is armed by the prediction snapshot this run recorded.
    check('the edit toggle enters edit mode', await enterEditMode(), null);
    const resetArmed = await editBarButton('RESET TO PREDICTION');
    check('RESET TO PREDICTION is enabled once editing', Boolean(resetArmed) && resetArmed.disabled === false, resetArmed);

    // 9. Focus L1 SA, nudge it right three times, and confirm the saver wrote the correction.
    const predictedSA = study ? l1sa(study.geometry) : null;
    const firstNudge = await nudgeAndSettle(3);
    check('the level editor focuses L1 SA', firstNudge.selection && firstNudge.selection.code === 'L1' && firstNudge.selection.handle === 'SA', firstNudge.selection);
    check('/measure settled after the nudge (measurements changed)', Boolean(firstNudge.after) && !firstNudge.failed, { failed: firstNudge.failed, settled: Boolean(firstNudge.after) });
    const correction = await waitFor(async () => {
      const raw = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)}) ?? null)`);
      const point = raw ? l1sa(raw.geometry) : null;
      return point && predictedSA && point[0] !== predictedSA[0] ? point : null;
    }, 5000);
    check('loadStudies() shows the changed L1 SA x', Boolean(correction), { correction, predictedSA });
    const liveSA = firstNudge.after ? l1sa(firstNudge.after.geometry) : null;
    check('the persisted L1 SA matches the live store', Boolean(correction && liveSA) && correction[0] === liveSA[0], { correction, liveSA });

    // 10. RESET TO PREDICTION puts the sidecar's geometry back, with no /measure.
    const reset = await editBarButton('RESET TO PREDICTION');
    check('RESET TO PREDICTION is still enabled', Boolean(reset) && reset.disabled === false, reset);
    if (reset) {
      await cdp.click(reset.cx, reset.cy);
      await cdp.settle(250);
    }
    const afterReset = await openStudy();
    check('RESET TO PREDICTION restores the sidecar geometry', Boolean(sidecar && afterReset) && same(afterReset.geometry, sidecar.geometry), null);

    // 10b. End the phase CORRECTED, not reset. This is what makes phase 2 mean anything: the
    // third argument to recordPrediction (the geometry the study's CURRENT numbers describe)
    // only differs from the prediction's own for a study whose stored geometry is a correction.
    // If phase 1 ended on the reset, `study.geometry` and the sidecar's would be value-identical
    // at restart and either argument would supply the same numbers -- the riskiest semantic in
    // this task would go untested. resetToPrediction clears the focused handle, so focus L1 SA again.
    const secondNudge = await nudgeAndSettle(3);
    check('the study can be corrected again after a reset', Boolean(secondNudge.after) && !secondNudge.failed, { failed: secondNudge.failed, settled: Boolean(secondNudge.after) });
    check('the phase ends with a geometry that differs from the prediction',
      Boolean(secondNudge.after && sidecar) && !same(secondNudge.after.geometry, sidecar.geometry), null);

    // 11. Save edits keeps the correction and writes the label record (plan D2); then DONE leaves edit mode.
    const labelFile = await saveLevelEdits();
    check('Save edits writes the label record and the corrected geometry stays',
      typeof labelFile === 'string' && fs.existsSync(path.join(USER_DATA, 'labels', labelFile))
      && Boolean(secondNudge.after) && same((await storedStudy())?.geometry, secondNudge.after.geometry), labelFile);
    const done = await editBarButton('DONE');
    check('DONE is present', Boolean(done), done);
    if (done) {
      await cdp.click(done.cx, done.cy);
      await cdp.settle(150);
    }
    check('DONE leaves edit mode', (await cdp.state()).editing === false, null);

    // 11b. (2026-09-10, studies-table spec 8, spec 7) Mark the study reviewed from the Analysis panel
    // and give it a subject through the store, so phase 2 can prove both survive the restart. After
    // the last nudge on purpose: a correction clears the mark (spec 8.4), and phase 2's section E proves
    // the re-run clears it too.
    const reviewBefore = await cdp.evaluate(`(() => { const b = document.querySelector('.analysis-review'); return b ? { text: b.textContent.trim(), disabled: b.disabled, pressed: b.getAttribute('aria-pressed') } : null; })()`);
    check('the panel offers Mark reviewed, enabled, on a segmented study', Boolean(reviewBefore) && reviewBefore.text === 'Mark reviewed' && reviewBefore.disabled === false && reviewBefore.pressed === 'false', reviewBefore);
    const reviewRect = await cdp.rect('.analysis-review');
    if (reviewRect) await cdp.click(reviewRect.cx, reviewRect.cy);
    const marked = await waitFor(async () => { const x = await storedStudy(); return x && typeof x.reviewedAt === 'string' ? x : null; }, 3000);
    check('clicking it stamps reviewedAt on the record', Boolean(marked) && !Number.isNaN(Date.parse(marked.reviewedAt)), marked ? marked.reviewedAt : null);
    const reviewAfter = await cdp.evaluate(`(() => { const b = document.querySelector('.analysis-review'); const badge = document.querySelector('.analysis-status .badge'); return { text: b ? b.textContent.trim() : null, pressed: b ? b.getAttribute('aria-pressed') : null, badge: badge ? badge.className : null, badgeText: badge ? badge.textContent.trim() : null }; })()`);
    check('the button reads Reviewed with the date and the header badge reads Reviewed', String(reviewAfter.text).startsWith('Reviewed') && reviewAfter.pressed === 'true' && reviewAfter.badge === 'badge badge-ok' && reviewAfter.badgeText === 'Reviewed', reviewAfter);
    await cdp.evaluate(`import('./renderer/store.js').then((m) => m.setState((st) => ({ studies: st.studies.map((x) => (x.id === ${JSON.stringify(STUDY_ID)} ? { ...x, subjectId: 'PERSIST-01' } : x)) })))`);
    await cdp.settle(150);
    check('the subject is on the record', (await storedStudy())?.subjectId === 'PERSIST-01', null);

    // 11c. (2026-10-01, issue #39 port, port spec 4) A real unsegmented film carrying a failure and its
    // time, seeded through the store beside SP-9000: this suite tests that both fields survive a
    // restart; smoke-studies.mjs drives the real failure path. newStudy gives it the app's own record
    // shape; lumbar, so opening it after the restart starts no original-preview read, and no file, so
    // nothing can run it. Phase 2 expects it Failed, dated, on the list and on the Analysis header.
    await cdp.evaluate(`(async () => {
      const { newStudy } = await import('./renderer/screens/studies.js');
      const store = await import('./renderer/store.js');
      const record = { ...newStudy({ id: ${JSON.stringify(FAILED_ID)}, fileName: 'persist-failed.png', filePath: null }), region: 'lumbar', ...${JSON.stringify(SEEDED_FAILURE)} };
      store.setState((st) => ({ studies: [record, ...st.studies.filter((x) => x.id !== record.id)] }));
      return true;
    })()`);
    const failedSaved = await waitFor(async () => {
      const raw = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(FAILED_ID)}) ?? null)`);
      return raw && raw.measurements === null && raw.processingError === SEEDED_FAILURE.processingError && raw.processingErrorAt === SEEDED_FAILURE.processingErrorAt ? raw : null;
    }, 5000);
    check(`studies.json holds ${FAILED_ID} unsegmented, with its seeded processingError and processingErrorAt`, Boolean(failedSaved),
      failedSaved ? { processingError: failedSaved.processingError, processingErrorAt: failedSaved.processingErrorAt } : null);

    // 11d. (2026-11-16, study-flags spec 4.2 and 4.7) Flags survive a quit. SP-9000 is flagged through the app's own
    // setStudyFlags (the path the Find list and the Analysis screen take), which also brings its label record in step;
    // SP-9010 is flagged through the store only, and its entry's `flags` key is then deleted from studies.json on disk,
    // so phase 2 meets a library file written without flags (what a library saved before this feature looks like).
    const labelOf = (file) => JSON.parse(fs.readFileSync(path.join(USER_DATA, 'labels', file), 'utf8'));
    const labelBefore = (await storedStudy())?.labelFile;
    const labelSavedAt = labelBefore ? labelOf(labelBefore).saved_at : null;
    await cdp.evaluate(`import('./renderer/study-flags.js').then((m) => m.setStudyFlags([{ id: ${JSON.stringify(STUDY_ID)}, flags: ${JSON.stringify(PERSIST_FLAGS)} }]))`);
    const flagsSaved = await waitFor(async () => {
      const raw = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)}) ?? null)`);
      return raw && JSON.stringify(raw.flags) === JSON.stringify(PERSIST_FLAGS) ? raw : null;
    }, 5000);
    check('studies.json holds the flags set on SP-9000, in the order given', Boolean(flagsSaved), flagsSaved ? flagsSaved.flags : null);
    const labelFlagsOk = await waitFor(async () => (labelBefore && JSON.stringify(labelOf(labelBefore).flags) === JSON.stringify(PERSIST_FLAGS) ? true : null), 5000);
    check('the label record on disk holds the same flags and its saved_at is unchanged', Boolean(labelFlagsOk) && labelOf(labelBefore).saved_at === labelSavedAt, labelBefore ? { flags: labelOf(labelBefore).flags, saved_at: labelOf(labelBefore).saved_at, was: labelSavedAt } : null);
    await cdp.evaluate(`import('./renderer/store.js').then((m) => m.setState((st) => ({ studies: st.studies.map((x) => (x.id === ${JSON.stringify(FAILED_ID)} ? { ...x, flags: ['stripped on disk'] } : x)) })))`);
    const strippedSaved = await waitFor(async () => {
      const raw = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(FAILED_ID)}) ?? null)`);
      return raw && JSON.stringify(raw.flags) === JSON.stringify(['stripped on disk']) ? raw : null;
    }, 5000);
    check(`studies.json holds the flag set on ${FAILED_ID} before it is stripped`, Boolean(strippedSaved), strippedSaved ? strippedSaved.flags : null);
    await cdp.settle(500);
    const storeFile = path.join(USER_DATA, 'studies.json');
    const library = JSON.parse(fs.readFileSync(storeFile, 'utf8'));
    for (const entry of library.studies) if (entry.id === FAILED_ID) delete entry.flags;
    fs.writeFileSync(storeFile, JSON.stringify(library));
    const strippedOnDisk = JSON.parse(fs.readFileSync(storeFile, 'utf8')).studies.find((x) => x.id === FAILED_ID);
    check(`${FAILED_ID}'s entry in studies.json now has no flags key (phase 2 loads it so)`, Boolean(strippedOnDisk) && !('flags' in strippedOnDisk), strippedOnDisk ? Object.keys(strippedOnDisk) : null);

    // 12. Hand phase 2 the CORRECTED study, once studies.json has actually caught up with it.
    const final = await openStudy();
    check('the study is still open at the end of the phase', Boolean(final), null);
    check('studies.json holds the corrected geometry before the phase exits', Boolean(final) && Boolean(await persistedMatches(final.geometry)), null);
    if (final) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify({
        id: STUDY_ID, measurements: final.measurements, geometry: final.geometry, thumbnail: final.thumbnail,
        subjectId: final.subjectId, reviewedAt: final.reviewedAt, flags: PERSIST_FLAGS, labelFile: final.labelFile, labelSavedAt,
      }, null, 2));
    }
    check('wrote out/persist-state.json for the restart phase', fs.existsSync(STATE_FILE), STATE_FILE);
  }

  if (PHASE === 'restart') {
    if (!fs.existsSync(STATE_FILE)) {
      console.error(`missing ${STATE_FILE} -- run "--phase run" first`);
      process.exit(2);
    }
    const before = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));

    // A. The record itself survived the restart, numbers and thumbnail intact.
    const restored = await waitFor(async () => (await storedStudy()) || null, 5000);
    check(`${STUDY_ID} is in the store after the restart`, Boolean(restored), restored ? restored.id : null);
    check('the measurements are deep-equal to what phase 1 measured', Boolean(restored) && same(restored.measurements, before.measurements), null);
    check('the thumbnail is the same data URI', Boolean(restored) && restored.thumbnail === before.thumbnail, restored ? { length: restored.thumbnail ? restored.thumbnail.length : null } : null);
    check('the geometry survived the restart', Boolean(restored) && same(restored.geometry, before.geometry), null);
    check('the subject survived the restart (studies-table spec 7)', Boolean(restored) && restored.subjectId === 'PERSIST-01' && restored.subjectId === before.subjectId, restored ? restored.subjectId : null);
    check('the review mark survived the restart (studies-table spec 8.1)', Boolean(restored) && typeof before.reviewedAt === 'string' && restored.reviewedAt === before.reviewedAt, restored ? restored.reviewedAt : null);

    // The correction, not the prediction. Read before section B moves the sidecar aside. Phase 1
    // deliberately ends on a nudge rather than the reset, so these two geometries differ; that
    // difference is the whole reason recordPrediction takes a third argument, and without it the
    // restore path would look identical whichever geometry it passed.
    const sidecarAtStart = await sidecarFromApp();
    check('the sidecar reads back through the bridge after the restart', Boolean(sidecarAtStart && sidecarAtStart.geometry), sidecarAtStart ? Object.keys(sidecarAtStart) : null);
    check('the restored geometry is the CORRECTION, not the prediction', Boolean(restored && sidecarAtStart) && !same(restored.geometry, sidecarAtStart.geometry), null);
    check('the sidecar still holds the model\'s own geometry', Boolean(sidecarAtStart && before) && !same(sidecarAtStart.geometry, before.geometry), null);

    // A1. (2026-11-16, study-flags spec 4.2 and 4.7) Flags came back with the library, in order and spelling, and the label
    // record on disk still holds them with the saved_at phase 1 saw. A library file written without `flags` loads with none.
    check('the flags survived the restart, in order and spelling', Boolean(restored) && JSON.stringify(restored.flags) === JSON.stringify(PERSIST_FLAGS) && JSON.stringify(before.flags) === JSON.stringify(PERSIST_FLAGS), restored ? restored.flags : null);
    const rawLoaded = await cdp.evaluate(`window.spineContour.loadStudies().then((r) => (r.studies || []).find((x) => x.id === ${JSON.stringify(STUDY_ID)}) ?? null)`);
    check('the bridge reads the same flags from studies.json', Boolean(rawLoaded) && JSON.stringify(rawLoaded.flags) === JSON.stringify(PERSIST_FLAGS), rawLoaded ? rawLoaded.flags : null);
    const labelRec = before.labelFile && fs.existsSync(path.join(USER_DATA, 'labels', before.labelFile)) ? JSON.parse(fs.readFileSync(path.join(USER_DATA, 'labels', before.labelFile), 'utf8')) : null;
    check('the label record holds the flags and its saved_at is the one from before the flag change', Boolean(labelRec) && JSON.stringify(labelRec.flags) === JSON.stringify(PERSIST_FLAGS) && labelRec.saved_at === before.labelSavedAt, labelRec ? { flags: labelRec.flags, saved_at: labelRec.saved_at, was: before.labelSavedAt } : null);
    const legacy = await cdp.evaluate(`import('./renderer/store.js').then((m) => m.getState().studies.find((x) => x.id === ${JSON.stringify(FAILED_ID)}) ?? null)`);
    check(`${FAILED_ID}, whose entry was written without flags, loads with an empty list`, Boolean(legacy) && Array.isArray(legacy.flags) && legacy.flags.length === 0, legacy ? legacy.flags : null);
    const legacyFile = JSON.parse(fs.readFileSync(path.join(USER_DATA, 'studies.json'), 'utf8')).studies.find((x) => x.id === FAILED_ID);
    check('the library file kept loading: the same entry is present and the library has more than one film', Boolean(legacyFile) && JSON.parse(fs.readFileSync(path.join(USER_DATA, 'studies.json'), 'utf8')).studies.length > 1, legacyFile ? Object.keys(legacyFile) : null);

    // A2. (2026-10-01, issue #39 port, port spec 4) The failure phase 1 seeded on FAILED_ID came back
    // through validateStudy with its time, and the film reads Failed on the list and on the Analysis
    // header, the dated reason one hover away. Before section B on purpose: this film has no result,
    // so opening it reads no sidecar and leaves the film cache empty, as section B needs (the ORDER
    // NOTE at the top).
    const failedRestored = await cdp.evaluate(`import('./renderer/store.js').then((m) => m.getState().studies.find((x) => x.id === ${JSON.stringify(FAILED_ID)}) ?? null)`);
    check(`${FAILED_ID} kept processingError and processingErrorAt through the restart and is still unsegmented`,
      Boolean(failedRestored) && failedRestored.measurements === null
      && failedRestored.processingError === SEEDED_FAILURE.processingError && failedRestored.processingErrorAt === SEEDED_FAILURE.processingErrorAt,
      failedRestored ? { processingError: failedRestored.processingError, processingErrorAt: failedRestored.processingErrorAt } : null);
    await cdp.setState('{ ack: true, screen: "studies", query: "" }');
    await cdp.settle(120);
    const failedRowPill = await statusPill(`.studies-row[data-study-id="${FAILED_ID}"] .badge`);
    check('its row reads Failed, titled with the dated line and the reason', isSeededFailedPill(failedRowPill), failedRowPill);
    const failedRow = await cdp.rect(`.studies-row[data-study-id="${FAILED_ID}"]`);
    if (failedRow) {
      await cdp.click(failedRow.cx, failedRow.cy);
      await cdp.settle(150);
    }
    const failedOpenId = (await cdp.state()).openId;
    const failedHeaderPill = await statusPill('.analysis-status .badge');
    check('opening it, the Analysis header pill is badge badge-fail, Failed, with the same title',
      failedOpenId === FAILED_ID && isSeededFailedPill(failedHeaderPill), { failedOpenId, failedHeaderPill });
    check('back button returns to Studies from the failed film', await backToStudies(), null);

    // B. Missing sidecar FIRST (see the ORDER NOTE at the top): the film cache is still empty,
    // so this open really does read the sidecar, and a failed read leaves the cache empty.
    const sidecarOnDisk = fs.existsSync(SIDECAR);
    check('the prediction sidecar is on disk', sidecarOnDisk, SIDECAR);
    if (sidecarOnDisk) fs.renameSync(SIDECAR, `${SIDECAR}.bak`);
    // try/finally around the whole section: a throw between the move and the restore would
    // leave the scratch profile permanently without its sidecar, poisoning every later run of
    // this suite against the same SMOKE_KEEP_PROFILE directory.
    try {
      check('the row opens with the sidecar moved aside', Boolean(await openFromStudies()), null);
      const missing = await waitFor(async () => {
        const s = await stageState();
        // cardVisible, like every sibling wait: applyCard(null) hides the card without clearing
        // its text, so a stale eyebrow from a previous state satisfies the string test alone.
        return s.cardVisible === true && s.eyebrow === 'FILM UNAVAILABLE' ? s : null;
      }, 5000);
      check('the card shows FILM UNAVAILABLE', Boolean(missing), missing ?? (await stageState()));
      check('it offers a Re-run segmentation button', Boolean(missing) && missing.buttonVisible === true && missing.buttonText === 'Re-run segmentation' && missing.buttonDisabled === false, missing);
      check('the edit toggle is disabled while the film is missing', Boolean(missing) && missing.editDisabled === true, missing);
      check('the re-run toolbar button stays enabled -- that is the remedy', Boolean(missing) && missing.rerunDisabled === false, missing);
    } finally {
      restoreSidecarFromBak();
    }

    // C. The sidecar is back: leaving and re-entering restores the film.
    check('back button returns to Studies', await backToStudies(), null);
    check('the row re-opens the study', Boolean(await openFromStudies()), null);
    const shown = await waitFor(async () => {
      const s = await stageState();
      return s.cardVisible === false && sizedToFilm(s) ? s : null;
    }, 5000);
    check('within 5 s the run card is hidden and the canvas matches the film-sized base canvas', Boolean(shown), shown ?? (await stageState()));
    const stageText = await cdp.evaluate("(() => { const e = document.querySelector('.analysis-screen'); return e ? e.innerText : null; })()");
    check('no LOADING text remains on the stage', typeof stageText === 'string' && !/LOADING/.test(stageText), stageText ? stageText.slice(0, 120) : stageText);

    const ll = before.measurements.LL['L1-S1'];
    const llText = (await text('[data-row-key="LL"] .meas-value') || '').trim();
    check('the measurements panel LL row shows the persisted value', llText === `${ll.toFixed(1)}°`, { llText, expected: `${ll.toFixed(1)}°` });

    // D. The prediction snapshot came back from the sidecar, so editing is fully armed.
    check('the edit toggle enters edit mode', await enterEditMode(), null);
    const resetArmed = await editBarButton('RESET TO PREDICTION');
    check('RESET TO PREDICTION is enabled after a restart', Boolean(resetArmed) && resetArmed.disabled === false, resetArmed);
    // (2026-10-10, level editor) Phase 1 saved its correction as the label record; reopening reads it back as the
    // baseline, so the restored correction is not an unsaved change.
    await waitFor(async () => Boolean(await text('.lv-unsaved')), 5000);
    check('reopening after the restart reads the saved label record: nothing unsaved', (await text('.lv-unsaved')) === 'NOTHING TO SAVE', await text('.lv-unsaved'));

    // A nudge that SUCCEEDS. The mirror case -- what a FAILED /measure restores -- needs the
    // backend dead and so lives in `--phase measurefail`, on its own app session.
    const nudge = await nudgeAndSettle(1);
    const startSA = nudge.before ? l1sa(nudge.before.geometry) : null;
    check('the open study has geometry to nudge', Boolean(startSA), startSA);
    // The settled state, not the optimistic one: nudgeAndSettle waits for `measurements` to
    // change, which only a successful /measure writes. Asserting the geometry first would pass
    // whether the round trip succeeded, failed or never ran.
    check('/measure settled after the nudge (measurements changed)', Boolean(nudge.after) && !nudge.failed, { failed: nudge.failed, settled: Boolean(nudge.after) });
    const nudgedSA = nudge.after ? l1sa(nudge.after.geometry) : null;
    check('the correction held -- /measure did not revert it to the prediction', Boolean(nudgedSA && startSA) && nudgedSA[0] !== startSA[0], { startSA, nudgedSA });
    const toast = (await cdp.state()).toast || '';
    check('no failed-measure toast', !FAILED_MEASURE.test(toast), toast);

    const sidecar = await sidecarFromApp();
    check('the sidecar is back on disk after section B', Boolean(sidecar && sidecar.geometry), sidecar ? Object.keys(sidecar) : null);
    const reset = await editBarButton('RESET TO PREDICTION');
    check('RESET TO PREDICTION is still enabled', Boolean(reset) && reset.disabled === false, reset);
    if (reset) {
      await cdp.click(reset.cx, reset.cy);
      await cdp.settle(250);
    }
    const afterReset = await openStudy();
    check('RESET TO PREDICTION restores the sidecar geometry', Boolean(sidecar && afterReset) && same(afterReset.geometry, sidecar.geometry), null);

    // The reset differs from the saved record (phase 1's correction), so DONE would ask; Save edits records it.
    await saveLevelEdits();
    check('Save edits after the reset leaves nothing unsaved', (await text('.lv-unsaved')) === 'NOTHING TO SAVE', await text('.lv-unsaved'));
    const done = await editBarButton('DONE');
    check('DONE is present', Boolean(done), done);
    if (done) {
      await cdp.click(done.cx, done.cy);
      await cdp.settle(150);
    }
    check('DONE leaves edit mode', (await cdp.state()).editing === false, null);

    // E. THE RE-RUN FROM DISK (plan 05 task 10). After a restart this session's film-payload map
    // is empty -- it is module scope in screens/analysis.js, written only by screens/studies.js's
    // add/drop path and by inject-study.js, and NEITHER ran in this app session -- so
    // runSegmentation can obtain the film's bytes only from api.readFile(study.filePath). A
    // recreated sidecar therefore proves the run really did read the film off disk.
    //
    // WHY THIS RUNS LAST, and not off section B's FILM UNAVAILABLE card. A completed run calls
    // cacheImages, and screens/analysis.js deliberately keeps ONE study's decoded bitmaps across
    // navigation (the ORDER NOTE at the top of this file). Re-running inside section B would warm
    // that cache, and section C's SUCCESSFUL sidecar restore -- the path this phase exists to
    // cover -- would silently stop running: the re-open would re-hand the cached bitmaps and
    // never read the sidecar. The two are mutually exclusive inside one app session. So the
    // restore keeps the card, and the re-run is driven from the toolbar's Re-run segmentation
    // button, which is the SAME handler (components/viewer.js assigns both runButton.onclick and
    // the toolbar button's callback from the one setRunHandler); phase 1 clicks .run-button itself.
    const SECTION_E = 'a re-run after a restart reads the film from filePath and recreates the sidecar';
    const openBeforeRerun = await openStudy();
    const filmPath = openBeforeRerun ? openBeforeRerun.filePath : null;
    // inject-study.js parks a RELATIVE filePath (design-reference/design_src/....jpg), and
    // main.js's read-file handler resolves it against the ELECTRON PROCESS CWD; launch.mjs spawns
    // Electron with cwd set to the repo root, so it resolves. Do not "fix" that path to an
    // absolute one, and do not change launch.mjs's cwd, without changing the other -- this
    // section and the re-run it drives are what break.
    const filmOnDisk = typeof filmPath === 'string' && filmPath.length > 0
      // byteLength ?? length: the bridge hands back a Node Buffer, which structured-clones into
      // the renderer as a Uint8Array. Falling back keeps a shape change from reporting -3 and
      // skipping the section silently.
      ? await cdp.evaluate(`window.spineContour.readFile(${JSON.stringify(filmPath)}).then((b) => (b ? (b.byteLength ?? b.length ?? -3) : -1), () => -2)`)
      : -1;
    check('the study still carries the filePath the re-run needs', typeof filmPath === 'string' && filmPath.length > 0, filmPath);
    check('the film reads back from filePath through the bridge', filmOnDisk > 0, { filePath: filmPath, bytes: filmOnDisk });

    // Skip, never pass, when the film is not there: runSegmentation would fall through to
    // relocateFilm, which opens a NATIVE file dialog that CDP cannot dismiss and that would wedge
    // every section after it. A skip names the coverage this run did not get.
    if (!(filmOnDisk > 0)) {
      skip(SECTION_E, `the film did not read back from ${filmPath}, and a re-run would open a native relocate dialog and wedge the suite`);
    } else {
      const sidecarBeforeRerun = fs.existsSync(SIDECAR);
      check('the prediction sidecar is on disk before the re-run', sidecarBeforeRerun, SIDECAR);
      let bakMtimeMs = null;
      if (sidecarBeforeRerun) {
        fs.renameSync(SIDECAR, `${SIDECAR}.bak`);
        // renameSync preserves the file's timestamps, so this is the OLD sidecar's mtime, and a
        // newer one at SIDECAR afterwards can only have been written by the re-run.
        bakMtimeMs = fs.statSync(`${SIDECAR}.bak`).mtimeMs;
      }
      // The copy is put back by restoreSidecarFromBak, which refuses to overwrite a sidecar that
      // exists -- a throw anywhere below must not leave the profile without one, and must not let
      // the stale copy clobber the one the re-run wrote.
      try {
        const stageBefore = await stageState();
        check('the toolbar Re-run segmentation button is enabled before the re-run', stageBefore.rerunDisabled === false, stageBefore);

        // (2026-10-01, issue #39 port, P6 and port spec 4) A successful run writes processingError: null
        // and processingErrorAt: null. Seeded through the store on this MEASURED study, which then reads
        // Failed -- 1.0.13's rule: a failure outranks measurements -- with the red region note; only the
        // re-run below can clear it. (2026-12-12, HW2) The review mark is seeded with it: the re-run of
        // the same film with the same model moves no level, so it keeps the mark.
        await cdp.evaluate(`import('./renderer/store.js').then((m) => m.setState((st) => ({ studies: st.studies.map((x) => (x.id === ${JSON.stringify(STUDY_ID)} ? { ...x, ...${JSON.stringify(SEEDED_FAILURE)}, reviewedAt: ${JSON.stringify(SEEDED_REVIEW)} } : x)) })))`);
        await cdp.settle(150);
        const seeded = await storedStudy();
        const seededPill = await statusPill('.analysis-status .badge');
        const seededNote = await regionNote();
        check('a failure seeded on the measured study reads Failed in the header, dated, over a red Last run failed note',
          Boolean(seeded) && seeded.processingError === SEEDED_FAILURE.processingError && seeded.processingErrorAt === SEEDED_FAILURE.processingErrorAt
          && isSeededFailedPill(seededPill) && Boolean(seededNote) && seededNote.text === `Last run failed: ${SEEDED_FAILURE.processingError}` && seededNote.failed === true,
          { seeded: seeded ? [seeded.processingError, seeded.processingErrorAt] : null, seededPill, seededNote });

        // Arm the completion watcher BEFORE the click, the way run-and-wait.js does: `running`
        // goes to the study id and back to null inside the run, and a poll could miss both edges.
        // Bounded IN THE PAGE at 400 s, the cap run-and-wait.js uses for this film, so a run that
        // never finishes fails this section instead of hanging the suite.
        await cdp.setState('{ toast: "" }');
        await cdp.evaluate(`(async () => {
          const store = await import('./renderer/store.js');
          const id = ${JSON.stringify(STUDY_ID)};
          const started = Date.now();
          let sawRunning = false;
          window.__rerunWait = new Promise((resolve) => {
            const timer = setTimeout(() => resolve('timeout'), 400000);
            const un = store.subscribe((s) => {
              if (s.running === id) { sawRunning = true; return; }
              if (sawRunning && !s.running) { clearTimeout(timer); un(); resolve('done'); }
              // Fail FAST rather than sitting out the 400 s cap when the run never starts: a
              // read that threw toasts "Could not read ...", and a film the run could not find
              // toasts the relocate prompt and parks on a native dialog. Both are diagnoses.
              if (!sawRunning && s.toast && s.toast.startsWith('Could not')) { clearTimeout(timer); un(); resolve('failed: ' + s.toast); }
              if (!sawRunning && s.toast && s.toast.includes('Choose its new location')) { clearTimeout(timer); un(); resolve('relocate prompt: ' + s.toast); }
            });
          }).then(async (result) => {
            // A failed run clears running and only THEN toasts, so settle before reading the
            // toast -- otherwise a failure would be reported back as a clean finish.
            await new Promise((r) => setTimeout(r, 300));
            const s = store.getState();
            return { result, seconds: Math.round((Date.now() - started) / 1000), running: s.running, toast: s.toast };
          });
          return true;
        })()`);

        const rerunControl = await cdp.rect('.viewer-tool[aria-label="Re-run segmentation"]');
        check('the toolbar Re-run segmentation button is on screen', Boolean(rerunControl), rerunControl);
        if (rerunControl) await cdp.click(rerunControl.cx, rerunControl.cy);
        const rerun = await cdp.evaluate('window.__rerunWait.finally(() => { delete window.__rerunWait; })');
        // A run that had to ASK for the film would be parked on a native dialog and would have hit
        // the 400 s cap, so 'done' is itself the evidence that filmBytes read the file from disk.
        check('the re-run completed within 400 s', Boolean(rerun) && rerun.result === 'done', rerun);
        check('the re-run left no run in flight and raised no failure toast',
          Boolean(rerun) && rerun.running === null && !/^Could not/.test(rerun.toast || ''),
          rerun && { running: rerun.running, toast: rerun.toast });

        const stageAfter = await waitFor(async () => {
          const s = await stageState();
          return s.cardVisible === false && sizedToFilm(s) ? s : null;
        }, 5000);
        check('after the re-run the run card is hidden and the canvas matches the film-sized base canvas', Boolean(stageAfter), stageAfter ?? (await stageState()));

        const afterRerun = await openStudy();
        check('the study still carries measurements and geometry after the re-run', Boolean(afterRerun && afterRerun.measurements && afterRerun.geometry), null);
        check('the re-run kept the review mark (HW2: same film, same model)', Boolean(afterRerun) && afterRerun.reviewedAt === SEEDED_REVIEW, afterRerun ? afterRerun.reviewedAt : null);
        check('the re-run cleared the seeded processingError and processingErrorAt (port spec 4, the success commit)',
          Boolean(afterRerun) && afterRerun.processingError === null && afterRerun.processingErrorAt === null,
          afterRerun ? [afterRerun.processingError, afterRerun.processingErrorAt] : null);

        const recreated = fs.existsSync(SIDECAR);
        check('the re-run recreated the prediction sidecar on disk', recreated, SIDECAR);
        // Identity by MTIME, not by value: the same film through the same models yields the same
        // geometry, so comparing the two sidecars' contents would be vacuous. The rename kept the
        // old copy's timestamp, so a newer one here was written by this run.
        const sidecarMtimeMs = recreated ? fs.statSync(SIDECAR).mtimeMs : null;
        check('the sidecar on disk is the one the re-run wrote, not the copy moved aside',
          recreated && bakMtimeMs !== null && sidecarMtimeMs > bakMtimeMs, { sidecarMtimeMs, bakMtimeMs });

        const sidecarAfter = await sidecarFromApp();
        check('loadPrediction is non-null again after the re-run', Boolean(sidecarAfter && sidecarAfter.geometry), sidecarAfter ? Object.keys(sidecarAfter) : null);
        check('the recreated sidecar holds the geometry the re-run measured',
          Boolean(sidecarAfter && afterRerun) && same(sidecarAfter.geometry, afterRerun.geometry), null);
      } finally {
        restoreSidecarFromBak();
      }
    }

    // F. The moved-film branch, as far as automation reaches. selectFile opens a NATIVE dialog,
    // which CDP cannot drive and which would wedge the suite, so the toast-and-picker flow itself
    // is Gate 2's. What IS checkable here is the outcome runSegmentation branches on: a film that
    // is not there resolves null rather than throwing, and null is what sends it to relocateFilm.
    const missingFilm = await cdp.evaluate("window.spineContour.readFile('C:/does/not/exist/film.jpg').then((b) => (b === null ? 'null' : typeof b), (e) => 'threw: ' + e.message)");
    check('readFile resolves null for a film that is not there (the relocate branch)', missingFilm === 'null', missingFilm);
  }

  // PARKED (see the header). This phase is correct and self-gating, but there is currently no way
  // to make /measure fail without wedging the app, so it cannot be exercised and is not part of
  // the standard run. Do NOT kill the backend to try: main.js:253-256's blocking modal takes CDP
  // down with it. If you run it against a live backend the precondition check FAILS and every
  // assertion below is reported as SKIP -- never PASS -- so it cannot certify coverage it missed.
  if (PHASE === 'measurefail') {
    if (!fs.existsSync(STATE_FILE)) {
      console.error(`missing ${STATE_FILE} -- run "--phase run" first`);
      process.exit(2);
    }
    const before = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    const SECTION = 'a failed /measure restores the correction (recordPrediction\'s third argument)';

    // 1. The corrected record is back from disk, exactly as phase 2 finds it.
    const restored = await waitFor(async () => (await storedStudy()) || null, 5000);
    check(`${STUDY_ID} is in the store after the restart`, Boolean(restored), restored ? restored.id : null);
    check('the restored geometry equals the correction phase 1 recorded', Boolean(restored) && same(restored.geometry, before.geometry), null);

    const sidecarAtStart = await sidecarFromApp();
    check('the sidecar reads back through the bridge', Boolean(sidecarAtStart && sidecarAtStart.geometry), sidecarAtStart ? Object.keys(sidecarAtStart) : null);
    // Not vacuous: if the stored geometry were value-identical to the sidecar's, both assertions
    // at the end would hold whichever geometry the queue restored, and prove nothing.
    const corrected = Boolean(restored && sidecarAtStart) && !same(restored.geometry, sidecarAtStart.geometry);
    check('the restored study is a CORRECTION, not the prediction (section is not vacuous)', corrected, null);

    // 2. Open it. The restore is what calls recordPrediction(studyId, sidecar, study.geometry) and
    // so seeds the queue's `measured` map with the argument under test. loadPrediction is a file
    // read and loadStudyImages is a renderer-side decode, so neither needs the backend.
    check('the row opens the study', Boolean(await openFromStudies()), null);
    const shown = await waitFor(async () => {
      const s = await stageState();
      return s.cardVisible === false && sizedToFilm(s) ? s : null;
    }, 15000);
    check('the film was restored from the sidecar with the backend down', Boolean(shown), shown ?? (await stageState()));

    // 3. THE SETUP GATE. Prove the backend is actually dead before trusting anything below, by
    // calling /measure straight through the bridge -- this bypasses the measure queue entirely,
    // so it neither touches `measured` nor writes the store. A live backend means the phase can
    // force no failure and must not report its assertions as passing.
    const probe = await cdp.evaluate(`(async () => {
      const m = await import('./renderer/store.js');
      const st = m.getState().studies.find((x) => x.id === ${JSON.stringify(STUDY_ID)});
      if (!st || !st.geometry) return { ran: false, reason: 'no geometry to probe with' };
      try {
        await window.spineContour.measure({ vertebrae: st.geometry.vertebrae, s1_superior: st.geometry.s1_superior, femoral_circles: st.geometry.femoral_circles });
        return { ran: true, rejected: false };
      } catch (error) {
        return { ran: true, rejected: true, message: String(error && error.message ? error.message : error) };
      }
    })()`);
    const backendDown = Boolean(probe && probe.ran && probe.rejected);
    check('PRECONDITION: /measure rejects, so the backend really is down', backendDown,
      backendDown ? probe : { ...probe, hint: 'the backend answered /measure, so this phase can force no failure. There is no supported way to make /measure fail today -- do NOT kill the backend to try, main.js:253-256 shows a blocking modal and wedges CDP. This phase is parked; see the header.' });

    // 4. Force the failure, but only if the setup actually held. Every assertion below depends on
    // a failure having been handled; without one they would pass while proving nothing, which is
    // the false green this phase exists to avoid. Skip, never pass.
    if (!backendDown) {
      skip(SECTION, 'the backend answered /measure, so no failure could be forced');
    } else if (!corrected) {
      skip(SECTION, 'the restored study was not a correction, so a restore-to-correction check would be vacuous');
    } else if (!(await enterEditMode())) {
      skip(SECTION, 'could not enter edit mode, so no nudge could be made');
    } else {
      const collectToast = await armToastWait('The correction was not applied');
      await selectAndNudge(1);
      const failToast = await collectToast();
      check('a failed /measure toasts "The correction was not applied"', Boolean(failToast), failToast);

      if (!failToast) {
        // The toast IS the signal that the catch branch ran and rewrote the geometry. Without it
        // nothing handled the failure, so the two assertions below would read an untouched store.
        skip(SECTION, 'the failure toast never arrived, so no failure was handled');
      } else {
        const afterFailStudy = await openStudy();
        const afterFail = afterFailStudy ? afterFailStudy.geometry : null;
        check('a failed /measure restores the CORRECTION, not the prediction',
          Boolean(afterFail) && same(afterFail, before.geometry), null);
        check('a failed /measure did not fall back to the sidecar geometry',
          Boolean(afterFail && sidecarAtStart) && !same(afterFail, sidecarAtStart.geometry), null);
      }
    }
  }

  check('no console errors or exceptions during the run', cdp.errors.length === 0, cdp.errors);
} finally {
  cdp.close();
}

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  -> ${JSON.stringify(r.detail)}`}`);
// A skip is not a failure and never affects the exit code; it names the coverage this run did not
// actually get, so a green exit is never mistaken for an assertion that ran.
for (const sk of skips) console.log(`SKIP  ${sk.name}  -> ${sk.why}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed (phase ${PHASE})${skips.length ? `, ${skips.length} section(s) skipped` : ''}`);
process.exit(failed ? 1 : 0);
