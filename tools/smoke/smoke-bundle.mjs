// The annotation bundle (spec docs/superpowers/specs/2026-10-15-annotation-bundle-export-import-design.md; plan
// docs/superpowers/plans/2026-10-15-annotation-bundle-export-import.md, Task 7) against the real, running app: a
// library exported from one profile, imported into a second, edited there, exported again and imported back into the
// first; then (2026-12-12, hand work through re-runs and imports, plan Task 11) the merge itself. Five phases, each on
// its own launch, on four scratch profiles under %TEMP%:
//
//   a  profile A, fresh. Two synthetic films on disk under %TEMP%\spine-contour-bundle-films\ (ruling S35): SP-9400, a
//      segmented fixture (the level editor suite's geometry measured by the real /measure, a sidecar whose image_png
//      is the film's own bytes) and SP-9401, unsegmented. SP-9400's label record is written through the level editor
//      (Edit, the comment `from A`, Save edits, exit) and the film is marked reviewed with the Analysis screen's own
//      Mark reviewed button. Export all into %TEMP%\spine-contour-bundle-out: the toast, the manifest, each study.json,
//      the sidecar and the record in SP-9400's folder, both films' bytes against their `film_sha256`. The bundle's path
//      goes to tools/smoke/out/bundle-path.txt for phase b.
//   b  profile B, fresh. Import A's bundle: the prompt and its focus, the confirm's toast, two rows whose films stay in
//      the bundle, the segmented one Reviewed with its comment, its sidecar under its new id matching it, its film
//      restored from that sidecar, the search finding it by its comment; the same bundle again is Nothing to import.
//      Then the comment `from B` through the level editor and Export all into %TEMP%\spine-contour-bundle-out-b; that
//      bundle's path goes to tools/smoke/out/bundle-path-b.txt for phase c.
//   c  profile A again (SMOKE_KEEP_PROFILE=1). Import B's bundle: one merge (its comment only: B's record is newer) and
//      one flags only (the unsegmented film, which has no record on either side, gains B's flags); SP-9400's comment and
//      record read `from B` under its own label file, with A's levels and the later saved_at, and SP-9401 differs only
//      in its flags.
//   d  profile D, fresh (2026-12-12, the merge). Five segmented fixtures, each exported alone and changed locally:
//      SP-9402, a level edited on both sides, settled by `keep this library's` and then by `keep the bundle's` on two
//      fresh imports (the prompt's P21 boxes and labels, its Merging/Writing count), then the same bundle again is
//      Nothing to import; SP-9403, a reviewed-only bundle film over an unreviewed local film whose L3 sits 5 px off,
//      back in To Review with `L3 differs from the reviewed film — check it`, its import also the one the window
//      refuses to close during (beforeunload); SP-9404, a bundle-base film (Model results from the bundle ticked)
//      whose annotation file changes on disk before Import, named `not merged` with its own stored result back;
//      SP-9405, a film whose local run failed, taking the bundle's result; SP-9406, a film opened before an import
//      that leaves it no model result (a 'none' base), whose RESET TO PREDICTION is disabled after.
//   e  profile E, fresh (P19). SP-9407 open on the Analysis screen while the import lock is held (setFlagsBusy): the
//      toolbar's Re-run, Mark reviewed and Edit all wait for the import.
//
// The run sequence, as tools/smoke/README.md ("Running the bundle suite") gives it, from Git Bash with
// SPINE_CONTOUR_PYTHON (and on this workstation TESSERACT_CMD) set and ELECTRON_RUN_AS_NODE unset:
//
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a SMOKE_PHASE=a node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-a.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-b node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-b SMOKE_PHASE=b node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-b.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//   SMOKE_KEEP_PROFILE=1 SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a SMOKE_PHASE=c node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-c.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d SMOKE_PHASE=d node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-d.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e node tools/smoke/launch.mjs
//   SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e SMOKE_PHASE=e node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-e.txt 2>&1
//   node tools/smoke/cdp.mjs --quit
//
// The native folder pickers are bypassed (plan PB7): the suite calls the screen's own exportBundleTo, importBundleFrom
// and confirmImport. No model runs and no real film is read: /measure and /decode need no graphs. Every check is a DOM,
// store or file read; no screenshot is taken. Every selector is a data-find-key, a data-study-id, an aria-label or a
// class. The profile is SMOKE_USER_DATA, else SPINE_CONTOUR_USER_DATA, else the phase's own folder above. Ids
// SP-9400-SP-9407 are this suite's (SP-9402-SP-9406 phase d's, SP-9407 phase e's); B's imported studies take whatever
// nextId gives and are found by file name. Phases d and e import no new film, so they give out no id. Cleanup (ruling
// S34), in `finally` so a failing phase still runs its own: a leaves everything for b and c; b removes its profile's
// studies, sidecars and records but keeps its bundle for c; c removes profile A's studies, sidecars and records, the
// films folder, both bundle folders and both path files; d and e remove their own studies, sidecars, records, films
// and bundles. Exit code 1 on any failed check.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './cdp-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, 'out');
const PHASE = process.env.SMOKE_PHASE || 'a';
const TMP = os.tmpdir();
const PROFILE_A = path.join(TMP, 'spine-contour-bundle-a');
const PROFILE_B = path.join(TMP, 'spine-contour-bundle-b');
const PROFILE_D = path.join(TMP, 'spine-contour-bundle-d');
const PROFILE_E = path.join(TMP, 'spine-contour-bundle-e');
const PHASE_PROFILE = { b: PROFILE_B, d: PROFILE_D, e: PROFILE_E };
const USER_DATA = process.env.SMOKE_USER_DATA || process.env.SPINE_CONTOUR_USER_DATA || PHASE_PROFILE[PHASE] || PROFILE_A;
const LABELS = path.join(USER_DATA, 'labels');
const PREDICTIONS = path.join(USER_DATA, 'predictions');
const FILM_DIR = path.join(TMP, 'spine-contour-bundle-films');
const OUT_A = path.join(TMP, 'spine-contour-bundle-out');
const OUT_B = path.join(TMP, 'spine-contour-bundle-out-b');
// Phases d and e's own films and bundles.
const FILM_DIR_D = path.join(TMP, 'spine-contour-bundle-films-d');
const OUT_D = path.join(TMP, 'spine-contour-bundle-out-d');
const PATH_A = path.join(OUT, 'bundle-path.txt');
const PATH_B = path.join(OUT, 'bundle-path-b.txt');

const SEG = 'SP-9400';    // the segmented fixture, with a sidecar and (from phase a on) a label record
const UNSEG = 'SP-9401';  // the unsegmented film
const SEG_FILE = 'bundle-segmented.png';
const UNSEG_FILE = 'bundle-unsegmented.png';
const SEG_PATH = path.join(FILM_DIR, SEG_FILE);
const UNSEG_PATH = path.join(FILM_DIR, UNSEG_FILE);
const OUR_FILES = [SEG_FILE, UNSEG_FILE];
const SEG_RECORD = 'bundle-segmented.label.json';   // labelFileName of the stem, no clash
const PREDICTION_ID = 'smoke-bundle-fixture';
const BUNDLE_SCHEMA = 'spinecontour.bundle/1';
const FROM_A = 'from A';
const FROM_B = 'from B';
const SAVED_ONE = 'Saved 1 edit to the label record.';
const KEEP_FOLDER = 'The films stay in this folder, so keep it where it is.';
const REVIEW_BUTTON = '.analysis-review';
// (2026-11-16, study flags) The flags each side gives each film. B respells SEG's first flag, drops its second and adds
// one of its own; C's merge keeps the local spelling and order, never removes a local flag, and appends B's new ones.
const A_SEG_FLAGS = ['Hardware', 'olif outcomes'];
const A_UNSEG_FLAGS = ['unseg tag'];
const B_SEG_FLAGS = ['HARDWARE', 'b only'];
const B_UNSEG_FLAGS = ['unseg tag', 'b extra'];
const MERGED_SEG_FLAGS = ['Hardware', 'olif outcomes', 'b only'];
const MERGED_UNSEG_FLAGS = ['unseg tag', 'b extra'];
const WAIT_IMPORT = 'Wait for the import to finish.';
// (Final review FW-11) The same text as a title or a note: no closing period.
const WAIT_IMPORT_TITLE = 'Wait for the import to finish';
const WAIT_EXPORT = 'Wait for the export to finish.';

// The level editor suite's prototype geometry (corners [SA, SP, IA, IP]), measured by the real /measure.
const BODIES = {
  L1: [[289.5, 121.5], [396.9, 132.8], [283.1, 183.2], [390.5, 194.5]],
  L2: [[270.8, 211.1], [382.7, 217.0], [267.3, 277.0], [379.2, 282.9]],
  L4: [[252.3, 406.4], [369.4, 392.1], [260.6, 473.9], [377.7, 459.6]],
  L5: [[262.7, 508.2], [374.2, 476.2], [279.8, 567.8], [391.3, 535.8]],
};
const S1 = [[291, 603], [389, 547]];
const CIRCLES = [[214, 690, 40], [233, 677, 42]];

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

// Polls a node-side predicate (a file the main process writes).
async function untilNode(fn, timeoutMs = 5000, stepMs = 100) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { if (fn()) return true; } catch (_error) { /* not written yet: poll again */ }
    if (Date.now() >= deadline) return false;
    await cdp.settle(stepMs);
  }
}

const text = (selector) => ev(`document.querySelector(${js(selector)})?.textContent ?? null`);
const present = (selector) => ev(`Boolean(document.querySelector(${js(selector)}))`);
const focusedKey = () => ev(`document.activeElement?.getAttribute('data-find-key') ?? null`);
const row = (id) => `.studies-row[data-study-id="${id}"]`;
const PROMPT = '[data-find-key="import-prompt"]';
const PROMPT_TEXT = `${PROMPT} > span`;

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const readRecord = (name) => readJson(path.join(LABELS, name));
const isInside = (file, folder) => typeof file === 'string' && file.toLowerCase().startsWith(`${folder}${path.sep}`.toLowerCase());
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// `Exported 2 studies to <parent>\spine-contour-export-YYYY-MM-DD-HHMM`, exactly: no film missing, no sidecar unread.
const exportedToast = (parent) => new RegExp(`^Exported 2 studies to ${escapeRe(parent + path.sep)}spine-contour-export-\\d{4}-\\d{2}-\\d{2}-\\d{4}(-\\d+)?$`);

// The page-side helpers: store reads and a toast log fed by a store subscription that only reads (subscribers never
// call setState), as smoke-levels.mjs's window.__lv.
async function installHelpers() {
  await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const levels = await import('./renderer/data/levels.js');
    if (window.__bundle?.unsub) window.__bundle.unsub();
    const b = {
      // A study by its id, else by its file name (B's imported studies get their ids from nextId).
      study: (key) => store.getState().studies.find((s) => s.id === key) ?? store.getState().studies.find((s) => s.fileName === key) ?? null,
      editor: () => { const e = store.getState().levelEditor; return e ? { studyId: e.studyId, comment: e.comment, unsaved: levels.unsavedCount(e) } : null; },
      toasts: [],
    };
    let last = store.getState().toast;
    b.unsub = store.subscribe((s) => { if (s.toast && s.toast !== last) b.toasts.push(s.toast); last = s.toast; });
    window.__bundle = b;
    return true;
  })()`);
}

const studyOf = (key) => ev(`window.__bundle.study(${js(key)})`);
const toasts = () => ev('window.__bundle.toasts.slice()');
const clearToasts = () => ev('(() => { window.__bundle.toasts.length = 0; return true; })()');
const toastSeen = (exact, timeoutMs = 8000) => until(`window.__bundle.toasts.includes(${js(exact)})`, timeoutMs);
const realIds = () => ev(`import('./renderer/store.js').then((m) => m.getState().studies.filter((s) => s.source === 'real').map((s) => s.id))`);
const setStore = (patch) => ev(`import('./renderer/store.js').then((m) => { m.setState(${patch}); return true; })`);
// A call into the screen's own module (PB7) or the level editor's wiring, awaited.
const viaScreen = (call) => ev(`import('./renderer/screens/studies.js').then(async (m) => { await ${call}; return true; })`);
const viaWiring = (call) => ev(`import('./renderer/level-editor.js').then(async (m) => { await ${call}; return true; })`);

// The Find tab, with no search, no tick and the bar's Export button drawn.
async function findTab() {
  await setStore(`{ screen: 'studies', studiesTab: 'find', query: '', paramSelected: [] }`);
  return until(`Boolean(document.querySelector('[data-find-key="export-bundle"]'))`, 5000);
}

// Opens a study through its Find row's own handler and waits for its film restored from the sidecar: the level editor
// suite's precondition (the 600x800 dynamic canvas, the run card hidden), a record whose film is a model run's stored
// image (hasStoredImage), and the viewer's prediction snapshot, which with no run in this session only a sidecar
// restore records.
async function openFromRow(id) {
  await findTab();
  await until(`Boolean(document.querySelector(${js(row(id))}))`, 5000);
  await ev(`document.querySelector(${js(row(id))}).click()`);
  return until(`(async () => {
    const store = await import('./renderer/store.js');
    const viewer = await import('./renderer/components/viewer.js');
    const { hasStoredImage } = await import('./renderer/data/predictions.js');
    const s = store.getState();
    return s.screen === 'analysis' && s.openId === ${js(id)}
      && document.querySelector('.viewer-canvas-dynamic')?.width === 600
      && document.querySelector('.run-card')?.classList.contains('is-hidden') === true
      && hasStoredImage(s.studies.find((x) => x.id === ${js(id)})) && Boolean(viewer.getPrediction(${js(id)})?.geometry);
  })()`, 15000);
}

// Edit mode on the open study, the comment set, Save edits, out of edit mode: the record written through the real path.
async function saveComment(id, comment) {
  await viaWiring(`m.enterLevelEditor(${js(id)})`);
  const entered = await until(`window.__bundle.editor()?.studyId === ${js(id)}`, 10000);
  const before = await ev('window.__bundle.editor()');
  await viaWiring(`m.setLevelComment(${js(comment)})`);
  const typed = await ev('window.__bundle.editor()');
  await clearToasts();
  await viaWiring('m.saveLevelEdits()');
  const saved = await toastSeen(SAVED_ONE);
  await viaWiring('m.exitNow()');
  const left = await until(`(async () => { const s = (await import('./renderer/store.js')).getState(); return !s.editing && !s.levelEditor; })()`, 5000);
  return { entered, before, typed, saved, left, toasts: await toasts() };
}

// Export all from the Find tab into `parent`; the bundle's path read from the toast, or null.
async function exportAll(parent) {
  await findTab();
  await clearToasts();
  await viaScreen(`m.exportBundleTo(${js(parent)})`);
  await until('window.__bundle.toasts.length > 0', 30000);
  const seen = await toasts();
  const toast = seen.find((t) => exportedToast(parent).test(t)) ?? null;
  return { toast, seen, bundle: toast ? toast.slice('Exported 2 studies to '.length) : null };
}

// Import a bundle: the prompt or the toast it ends with. importBundleFrom resolves after its closing repaint, which
// draws the prompt (and focuses its Cancel) synchronously, so both are read at once.
async function importFrom(dir) {
  await findTab();
  await clearToasts();
  await viaScreen(`m.importBundleFrom(${js(dir)})`);
  return {
    prompt: await text(PROMPT_TEXT),
    focus: await focusedKey(),
    toasts: await toasts(),
  };
}

async function confirm() {
  await clearToasts();
  await viaScreen('m.confirmImport()');
  await until('window.__bundle.toasts.length > 0', 30000);
  return toasts();
}

// (2026-12-12, ruling P8) The prompt's counts: `Import from <dir>: `, then each clause above 0 in this order, joined with
// ` · `: `<m> to merge` (with ` (<c> conflict|conflicts)` when there are any), `<f> flags only`, `<a> to add`, `<s> to
// skip`; then `.`, and the keep-the-folder sentence only when films are added.
const promptText = (dir, { merge = 0, conflicts = 0, flags = 0, add = 0, skip = 0 } = {}) => {
  const clauses = [];
  if (merge > 0) clauses.push(`${merge} to merge${conflicts > 0 ? ` (${conflicts} ${conflicts === 1 ? 'conflict' : 'conflicts'})` : ''}`);
  if (flags > 0) clauses.push(`${flags} flags only`);
  if (add > 0) clauses.push(`${add} to add`);
  if (skip > 0) clauses.push(`${skip} to skip`);
  return `Import from ${path.basename(dir)}: ${clauses.join(' \u00B7 ')}.${add > 0 ? ` ${KEEP_FOLDER}` : ''}`;
};

// Flags through the app's own setStudyFlags (the store, then each film's label record); the changes are {id, flags}.
const setFlags = (changes) => ev(`import('./renderer/study-flags.js').then((m) => m.setStudyFlags(${js(changes)}))`);
const rawRecord = (name) => fs.readFileSync(path.join(LABELS, name), 'utf8');
const savedAtLine = (raw) => raw.match(/"saved_at":\s*"[^"]*"/)?.[0] ?? null;
const withoutFlags = (record) => { const copy = { ...(record ?? {}) }; delete copy.flags; return copy; };
const flagsOfStudy = async (key) => (await studyOf(key))?.flags ?? null;

// The lock (study flags spec 4.3, `flagsRefusal`), read the instant an import or export has started: the operation is
// called but not awaited, and everything below is read synchronously in the same turn, before its first await can
// resolve, so the operation is genuinely in flight (its in-flight flag and the busy lock are set before its first
// await, and refreshTable repaints synchronously). Reads: the refusal sentence, the Find list's Flag button (its
// disabled flag and title), a click on the film's FLAGS cell (no editor opens; the store's toast is the sentence) and a
// direct setStudyFlags (changes nothing, toasts the sentence). `startCall` is a studies.js export call, as `m.fn(...)`.
async function lockProbe(startCall, id) {
  return ev(`(async () => {
    const m = await import('./renderer/screens/studies.js');
    const flags = await import('./renderer/study-flags.js');
    const store = await import('./renderer/store.js');
    const study = () => store.getState().studies.find((x) => x.id === ${js(id)});
    const before = JSON.stringify(study().flags);
    store.setState({ toast: '' });
    const running = ${startCall};
    const during = { refusal: flags.flagsRefusal(), busy: store.getState().flagsBusy };
    const button = document.querySelector('[data-find-key="flag-selected"]');
    during.button = button ? { disabled: button.disabled, title: button.title } : null;
    const cell = document.querySelector('[data-find-key="flags-${id}"]');
    during.cellTitle = cell ? cell.title : null;
    store.setState({ toast: '' });
    if (cell) cell.click();
    during.cellOpened = Boolean(document.querySelector('[data-find-key="flags-${id}-input"]'));
    during.cellToast = store.getState().toast;
    store.setState({ toast: '' });
    const set = await flags.setStudyFlags([{ id: ${js(id)}, flags: ['must not land'] }]);
    during.set = { changed: set.changed, toast: store.getState().toast, unchanged: JSON.stringify(study().flags) === before };
    await running;
    during.busyAfter = store.getState().flagsBusy;
    return during;
  })()`);
}

const busyNow = () => ev(`import('./renderer/store.js').then((m) => m.getState().flagsBusy)`);

// The Flag button and a FLAGS cell once an operation has ended: the button enabled with an empty title (a row ticked),
// a click on the cell opening its editor, Escape closing it again.
async function lockReleased(id) {
  return ev(`(async () => {
    const button = document.querySelector('[data-find-key="flag-selected"]');
    const out = { button: button ? { disabled: button.disabled, title: button.title } : null };
    const cell = document.querySelector('[data-find-key="flags-${id}"]');
    out.cellTitle = cell ? cell.title : null;
    if (cell) cell.click();
    out.cellOpened = Boolean(document.querySelector('[data-find-key="flags-${id}-input"]'));
    const input = document.querySelector('[data-find-key="flags-${id}-input"]');
    if (input) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    out.closed = !document.querySelector('[data-find-key="flags-${id}-input"]');
    return out;
  })()`);
}


// The bundle folder's manifest from disk, its rows in manifest order and by source id.
function readBundleFolder(bundle) {
  const manifest = readJson(path.join(bundle, 'manifest.json'));
  const rows = Array.isArray(manifest.studies) ? manifest.studies : [];
  const bySource = Object.fromEntries(rows.map((r) => [r.source_id, r]));
  return { manifest, rows, bySource };
}

// ---------------------------------------------------------------------------
// Phase a: profile A, fresh. Two films, a record through the level editor, Mark reviewed, Export all.

async function phaseA() {
  // Phase a owns the films folder and A's bundle parent: a rerun starts from neither.
  fs.rmSync(FILM_DIR, { recursive: true, force: true });
  fs.rmSync(OUT_A, { recursive: true, force: true });
  fs.mkdirSync(FILM_DIR, { recursive: true });
  fs.mkdirSync(OUT_A, { recursive: true });
  fs.rmSync(PATH_A, { force: true });

  const before = await realIds();
  check(`a. precondition: profile A (${USER_DATA}) is fresh, no real study in the library`, Array.isArray(before) && before.length === 0, before);

  // Two synthetic 600x800 films: SP-9400's grey one (the sidecar's image_png and the file on disk are the same bytes,
  // ruling S35) with an all-zero mask, and SP-9401's gradient.
  const films = await ev(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 800;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#777777'; ctx.fillRect(0, 0, 600, 800);
    ctx.fillStyle = '#a0a0a0'; ctx.font = '18px sans-serif'; ctx.fillText('SYNTHETIC TEST IMAGE', 24, 40);
    const image = canvas.toDataURL('image/png').split(',')[1];
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 600, 800);
    const mask = canvas.toDataURL('image/png').split(',')[1];
    const gradient = ctx.createLinearGradient(0, 0, 600, 0);
    gradient.addColorStop(0, '#000000'); gradient.addColorStop(1, '#ffffff');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 600, 800);
    ctx.fillStyle = '#808080'; ctx.font = '18px sans-serif'; ctx.fillText('SYNTHETIC TEST IMAGE', 24, 40);
    const unseg = canvas.toDataURL('image/png').split(',')[1];
    return { image, mask, unseg };
  })()`);
  fs.writeFileSync(SEG_PATH, Buffer.from(films.image, 'base64'));
  fs.writeFileSync(UNSEG_PATH, Buffer.from(films.unseg, 'base64'));

  await installHelpers();
  const injected = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const { newStudy } = await import('./renderer/screens/studies.js');
    const quad = (c) => ({ superior: [c[0], c[1]], inferior: [c[2], c[3]], quadrilateral: [c[0], c[1], c[3], c[2]] });
    const vertebrae = Object.fromEntries(Object.entries(${js(BODIES)}).map(([code, c]) => [code, quad(c)]));
    const result = await api.measure({ vertebrae, s1_superior: ${js(S1)}, femoral_circles: ${js(CIRCLES)} });
    // A model result in every respect the app checks (a prediction id, a sidecar that matches). Its region is Lumbar,
    // as the level editor suite's fixture reads with no region at all: /measure's geometry names none, so an 'auto'
    // study (newStudy's default) would not match its own sidecar (predictionMatchesStudy compares the regions).
    await api.savePrediction(${js(SEG)}, { ...result, image_png: ${js(films.image)}, mask_png: ${js(films.mask)},
      labels: { L1: 20, L2: 21, L3: 22, L4: 23, L5: 24 }, prediction_id: ${js(PREDICTION_ID)} });
    const seg = { ...newStudy({ id: ${js(SEG)}, fileName: ${js(SEG_FILE)}, filePath: ${js(SEG_PATH)} }), labelFile: null,
      view: 'Standing lateral', region: 'lumbar', predictionId: ${js(PREDICTION_ID)}, measurements: result.measurements, geometry: result.geometry, qc: result.qc ?? null };
    const unseg = { ...newStudy({ id: ${js(UNSEG)}, fileName: ${js(UNSEG_FILE)}, filePath: ${js(UNSEG_PATH)} }), labelFile: null };
    const ours = new Set([${js(SEG)}, ${js(UNSEG)}]);
    store.setState((s) => ({ ack: true, studies: [seg, unseg, ...s.studies.filter((x) => !ours.has(x.id))], screen: 'studies',
      studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null, selection: null,
      measurementDrafts: {}, running: null, batch: null }));
    return { measured: Boolean(result.measurements && result.geometry) };
  })()`);

  check('a. precondition: SP-9400 opens on its film restored from its sidecar (600x800, the run card hidden)', await openFromRow(SEG), injected);

  // The record through the real path: a changed comment is an unsaved change, saved into the record.
  const saved = await saveComment(SEG, FROM_A);
  check(`a. Edit, the comment "${FROM_A}" (1 unsaved change), Save edits toasts "${SAVED_ONE}", and edit mode ends`,
    saved.entered && saved.before?.unsaved === 0 && saved.typed?.comment === FROM_A && saved.typed?.unsaved === 1 && saved.saved && saved.left, saved);
  const seg = await studyOf(SEG);
  check(`a. SP-9400 names ${SEG_RECORD} and shows the comment "${FROM_A}"`, seg?.labelFile === SEG_RECORD && seg?.labelComment === FROM_A,
    seg && { labelFile: seg.labelFile, labelComment: seg.labelComment });
  let recordA = null;
  try { recordA = readRecord(SEG_RECORD); } catch (error) { recordA = { error: error.message }; }
  check(`a. the record on disk (labels/${SEG_RECORD}) has comment "${FROM_A}"`, recordA?.comment === FROM_A, recordA && { comment: recordA.comment, error: recordA.error });

  // Mark reviewed, the Analysis screen's own button: the film already has a record, so the mark writes nothing.
  await clearToasts();
  const reviewReady = await until(`(() => { const b = document.querySelector(${js(REVIEW_BUTTON)}); return b && !b.disabled && b.getBoundingClientRect().width > 0; })()`, 10000);
  const button = await cdp.rect(REVIEW_BUTTON);
  if (reviewReady && button) await cdp.click(button.cx, button.cy);
  const reviewed = await until(`typeof window.__bundle.study(${js(SEG)})?.reviewedAt === 'string'`, 5000);
  await cdp.settle(300);   // a toast's absence cannot be polled for: the review write would have said something by now
  const marked = await ev(`(() => { const s = window.__bundle.study(${js(SEG)}); return { reviewedAt: s?.reviewedAt ?? null, labelFile: s?.labelFile ?? null, pressed: document.querySelector(${js(REVIEW_BUTTON)})?.getAttribute('aria-pressed') ?? null }; })()`);
  check('a. Mark reviewed (.analysis-review) stamps reviewedAt on SP-9400, its record unchanged and nothing toasted',
    reviewReady && reviewed && marked.pressed === 'true' && marked.labelFile === SEG_RECORD && (await toasts()).length === 0, { marked, toasts: await toasts() });

  // (2026-11-16, study flags) Flags on both films, set through the app's own path. SP-9400 has a record: only its `flags`
  // are rewritten (saved_at untouched); SP-9401 has none and none is created.
  const savedAtBefore = savedAtLine(rawRecord(SEG_RECORD));
  const setA = await setFlags([{ id: SEG, flags: A_SEG_FLAGS }, { id: UNSEG, flags: A_UNSEG_FLAGS }]);
  const recordFlagged = await untilNode(() => js(readRecord(SEG_RECORD).flags) === js(A_SEG_FLAGS));
  const labelsAfterFlags = fs.readdirSync(LABELS).sort();
  check("a. (flags) setStudyFlags puts the flags on both studies and rewrites SP-9400's record flags, saved_at byte-identical; SP-9401 gets no record",
    js([...setA.changed].sort()) === js([SEG, UNSEG]) && js(setA.failed) === '[]' && js(await flagsOfStudy(SEG)) === js(A_SEG_FLAGS) && js(await flagsOfStudy(UNSEG)) === js(A_UNSEG_FLAGS)
      && recordFlagged && savedAtLine(rawRecord(SEG_RECORD)) === savedAtBefore && js(withoutFlags(readRecord(SEG_RECORD))) === js(withoutFlags(recordA))
      && js(labelsAfterFlags) === js([SEG_RECORD]) && (await studyOf(UNSEG))?.labelFile === null,
    { setA, flags: readRecord(SEG_RECORD).flags, savedAt: [savedAtBefore, savedAtLine(rawRecord(SEG_RECORD))], labels: labelsAfterFlags });

  // Export all into A's bundle parent.
  const exported = await exportAll(OUT_A);
  const bundle = exported.bundle;
  check(`a. Export all toasts "Exported 2 studies to ${OUT_A}${path.sep}spine-contour-export-<date>-<time>"`,
    Boolean(exported.toast) && exported.seen.length === 1 && fs.existsSync(bundle ?? ''), exported.seen);
  if (!bundle) return;

  let read = null;
  try { read = readBundleFolder(bundle); } catch (error) { read = { error: error.message }; }
  const sources = (read?.rows ?? []).map((r) => r.source_id).sort();
  check(`a. manifest.json has schema ${BUNDLE_SCHEMA} and two entries, SP-9400 and SP-9401`,
    read?.manifest?.schema === BUNDLE_SCHEMA && read.rows.length === 2 && js(sources) === js([SEG, UNSEG]), read?.error ?? { schema: read?.manifest?.schema, sources });

  for (const [id, fileName] of [[SEG, SEG_FILE], [UNSEG, UNSEG_FILE]]) {
    const entry = read?.bySource?.[id];
    let study = null;
    try { study = readJson(path.join(bundle, entry.dir, 'study.json')); } catch (error) { study = { error: error.message }; }
    check(`a. ${id}'s study.json has filePath null and fileName ${fileName}`,
      study?.id === id && study.filePath === null && study.fileName === fileName, study && { id: study.id, filePath: study.filePath, fileName: study.fileName, error: study.error });
    const film = entry ? path.join(bundle, entry.dir, 'film', fileName) : null;
    const source = id === SEG ? SEG_PATH : UNSEG_PATH;
    const filmHash = film && fs.existsSync(film) ? sha256(film) : null;
    check(`a. ${id}'s film/${fileName} hashes to its manifest film_sha256, the source film's own digest`,
      entry?.film === `film/${fileName}` && Boolean(filmHash) && filmHash === entry.film_sha256 && filmHash === sha256(source),
      { film: entry?.film, film_sha256: entry?.film_sha256, filmHash });
  }

  const segEntry = read?.bySource?.[SEG];
  let sidecar = null;
  let bundled = null;
  try { sidecar = readJson(path.join(bundle, segEntry.dir, 'prediction.json')); } catch (error) { sidecar = { error: error.message }; }
  try { bundled = readJson(path.join(bundle, segEntry.dir, SEG_RECORD)); } catch (error) { bundled = { error: error.message }; }
  check(`a. SP-9400's folder has prediction.json (its sidecar) and ${SEG_RECORD} with comment "${FROM_A}"; the manifest names both`,
    segEntry?.prediction === 'prediction.json' && sidecar?.prediction_id === PREDICTION_ID && segEntry?.label === SEG_RECORD && bundled?.comment === FROM_A,
    { prediction: segEntry?.prediction, label: segEntry?.label, sidecarId: sidecar?.prediction_id ?? sidecar?.error, comment: bundled?.comment ?? bundled?.error });
  // (2026-11-16, study flags spec 4.7) The flags travel: each study.json carries them, and so does SP-9400's bundled record.
  const studyJsonOf = (id) => { try { return readJson(path.join(bundle, read.bySource[id].dir, 'study.json')); } catch (error) { return { error: error.message }; } };
  check("a. (flags) each exported study.json carries its flags, in order, and SP-9400's bundled record carries its own",
    js(studyJsonOf(SEG).flags) === js(A_SEG_FLAGS) && js(studyJsonOf(UNSEG).flags) === js(A_UNSEG_FLAGS) && js(bundled?.flags) === js(A_SEG_FLAGS),
    { seg: studyJsonOf(SEG).flags, unseg: studyJsonOf(UNSEG).flags, record: bundled?.flags });
  const unsegEntry = read?.bySource?.[UNSEG];
  check("a. the manifest's prediction and label are null for SP-9401", unsegEntry?.prediction === null && unsegEntry?.label === null,
    unsegEntry && { prediction: unsegEntry.prediction, label: unsegEntry.label });

  // Phase c relaunches on this profile: the library must be on disk before the quit.
  const persisted = await untilNode(() => {
    const stored = readJson(path.join(USER_DATA, 'studies.json')).studies ?? [];
    const s = stored.find((x) => x.id === SEG);
    return s?.labelFile === SEG_RECORD && s.labelComment === FROM_A && typeof s.reviewedAt === 'string' && stored.some((x) => x.id === UNSEG)
      && js(s.flags) === js(A_SEG_FLAGS) && js(stored.find((x) => x.id === UNSEG).flags) === js(A_UNSEG_FLAGS);
  });
  check("a. profile A's studies.json holds SP-9400 (its record, comment, review mark and flags) and SP-9401 (its flags) for phase c", persisted, null);

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(PATH_A, bundle);
  check("a. the bundle's path is written to tools/smoke/out/bundle-path.txt for phase b",
    fs.readFileSync(PATH_A, 'utf8') === bundle, bundle);
}

// ---------------------------------------------------------------------------
// Phase b: profile B, fresh. Import A's bundle, check it, import it again, edit the comment, Export all.

async function phaseB() {
  // Phase b owns B's bundle parent: a rerun starts from none.
  fs.rmSync(OUT_B, { recursive: true, force: true });
  fs.mkdirSync(OUT_B, { recursive: true });
  fs.rmSync(PATH_B, { force: true });

  const before = await realIds();
  check(`b. precondition: profile B (${USER_DATA}) is fresh, no real study in the library`, Array.isArray(before) && before.length === 0, before);
  const bundle = fs.existsSync(PATH_A) ? fs.readFileSync(PATH_A, 'utf8').trim() : null;
  let read = null;
  try { read = readBundleFolder(bundle); } catch (error) { read = { error: error.message }; }
  check("b. precondition: phase a's bundle (out/bundle-path.txt) is on disk with its manifest", Boolean(bundle) && read?.rows?.length === 2, { bundle, error: read?.error });
  if (!bundle || !read?.rows) return;
  const names = read.rows.map((r) => r.file_name);   // manifest order

  await setStore(`{ ack: true, screen: 'studies', studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null }`);
  await installHelpers();

  const first = await importFrom(bundle);
  check(`b. importBundleFrom: the prompt reads "${promptText(bundle, { add: 2 })}"`, first.prompt === promptText(bundle, { add: 2 }), first);
  check('b. the prompt has the focus on its Cancel ([data-find-key="import-cancel"])', first.focus === 'import-cancel', first.focus);

  const confirmed = await confirm();
  check('b. confirmImport toasts "Imported 2 studies, merged 0, skipped 0"', js(confirmed) === js(['Imported 2 studies, merged 0, skipped 0']), confirmed);

  await until(`${js(OUR_FILES)}.every((name) => { const s = window.__bundle.study(name); return s && document.querySelector('.studies-row[data-study-id="' + s.id + '"]'); })`, 5000);
  const seg = await studyOf(SEG_FILE);
  const unseg = await studyOf(UNSEG_FILE);
  const rows = await ev(`[...document.querySelectorAll('.studies-row[data-study-id]')].map((r) => r.dataset.studyId)`);
  const real = await realIds();
  check('b. two real studies, one per film, each with its own .studies-row, its film in the bundle (filePath inside it, on disk)',
    real.length === 2 && Boolean(seg && unseg) && seg.id !== unseg.id && rows.includes(seg.id) && rows.includes(unseg.id)
      && [seg, unseg].every((s) => isInside(s.filePath, bundle) && fs.existsSync(s.filePath)),
    { real, rows, seg: seg && { id: seg.id, filePath: seg.filePath }, unseg: unseg && { id: unseg.id, filePath: unseg.filePath } });
  if (!seg || !unseg) return;
  // (2026-11-16, study flags) The import carried the flags: onto both studies, and into SP-9400's placed record. With no
  // film to flag, the prompt and the toast above name no flags (no "flags only", no "flagged").
  let importedRecord = null;
  try { importedRecord = readRecord(seg.labelFile); } catch (error) { importedRecord = { error: error.message }; }
  check("b. (flags) the imported studies hold A's flags, and the placed record holds the segmented film's",
    js(seg.flags) === js(A_SEG_FLAGS) && js(unseg.flags) === js(A_UNSEG_FLAGS) && js(importedRecord?.flags) === js(A_SEG_FLAGS),
    { seg: seg.flags, unseg: unseg.flags, record: importedRecord?.flags ?? importedRecord?.error });
  const badge = await text(`${row(seg.id)} .badge`);
  check(`b. the segmented film's row reads Reviewed and its labelComment is "${FROM_A}"`, badge === 'Reviewed' && seg.labelComment === FROM_A,
    { badge, labelComment: seg.labelComment, reviewedAt: seg.reviewedAt });

  const sidecarFile = path.join(PREDICTIONS, `${seg.id}.json`);
  const matches = await ev(`(async () => {
    const api = await import('./renderer/api.js');
    const { predictionMatchesStudy } = await import('./renderer/data/predictions.js');
    const sidecar = await api.loadPrediction(${js(seg.id)});
    return { matches: predictionMatchesStudy(window.__bundle.study(${js(seg.id)}), sidecar), predictionId: sidecar?.prediction_id ?? null };
  })()`);
  check(`b. its sidecar is at predictions/${seg.id}.json in profile B and predictionMatchesStudy holds for it`,
    fs.existsSync(sidecarFile) && matches.matches === true && matches.predictionId === PREDICTION_ID, { sidecarFile, exists: fs.existsSync(sidecarFile), ...matches });

  check('b. opened, it shows its film restored from that sidecar (600x800, the run card hidden, the prediction snapshot)', await openFromRow(seg.id), null);

  await findTab();
  await setStore(`{ query: ${js(FROM_A)} }`);
  const searched = await until(`(() => { const ids = [...document.querySelectorAll('.studies-row[data-study-id]')].map((r) => r.dataset.studyId); return ids.length === 1 && ids[0] === ${js(seg.id)}; })()`, 5000);
  check(`b. the search "${FROM_A}" leaves exactly the segmented film's row`, searched,
    await ev(`[...document.querySelectorAll('.studies-row[data-study-id]')].map((r) => r.dataset.studyId)`));
  await setStore(`{ query: '' }`);

  const again = await importFrom(bundle);
  const nothing = `Nothing to import: already in the library: ${names.join(', ')}`;
  check(`b. importBundleFrom again toasts "${nothing}" and shows no prompt`,
    js(again.toasts) === js([nothing]) && again.prompt === null && !(await present(PROMPT)), again);

  // (2026-11-16, study flags) B gives its copies other flags: the segmented film's respelled, one dropped and one added,
  // the other film one more. Its record's flags follow with saved_at untouched; Save edits below writes them again.
  const importedAt = savedAtLine(rawRecord(seg.labelFile));
  await setFlags([{ id: seg.id, flags: B_SEG_FLAGS }, { id: unseg.id, flags: B_UNSEG_FLAGS }]);
  await untilNode(() => js(readRecord(seg.labelFile).flags) === js(B_SEG_FLAGS));
  check("b. (flags) B's own flag changes reach the studies and the segmented film's record, saved_at byte-identical",
    js(await flagsOfStudy(seg.id)) === js(B_SEG_FLAGS) && js(await flagsOfStudy(unseg.id)) === js(B_UNSEG_FLAGS)
      && js(readRecord(seg.labelFile).flags) === js(B_SEG_FLAGS) && savedAtLine(rawRecord(seg.labelFile)) === importedAt,
    { seg: await flagsOfStudy(seg.id), record: readRecord(seg.labelFile).flags, savedAt: [importedAt, savedAtLine(rawRecord(seg.labelFile))] });

  // B's own edit: the comment `from B` through the level editor, on the imported record.
  check(`b. precondition: the segmented film opens again on its restored film`, await openFromRow(seg.id), null);
  const saved = await saveComment(seg.id, FROM_B);
  check(`b. Edit reads the imported record's comment "${FROM_A}"; "${FROM_B}" typed, Save edits toasts "${SAVED_ONE}", edit mode ends`,
    saved.entered && saved.before?.comment === FROM_A && saved.before?.unsaved === 0 && saved.typed?.comment === FROM_B && saved.typed?.unsaved === 1
      && saved.saved && saved.left, saved);
  const edited = await studyOf(seg.id);
  let recordB = null;
  try { recordB = readRecord(edited.labelFile); } catch (error) { recordB = { error: error.message }; }
  check(`b. the study shows "${FROM_B}" and its record in profile B (labels/${edited?.labelFile}) has comment "${FROM_B}"`,
    edited?.labelComment === FROM_B && recordB?.comment === FROM_B, { labelFile: edited?.labelFile, labelComment: edited?.labelComment, comment: recordB?.comment ?? recordB?.error });

  const exported = await exportAll(OUT_B);
  check(`b. Export all toasts "Exported 2 studies to ${OUT_B}${path.sep}spine-contour-export-<date>-<time>"`,
    Boolean(exported.toast) && exported.seen.length === 1 && fs.existsSync(exported.bundle ?? ''), exported.seen);
  if (!exported.bundle) return;
  let readB = null;
  let bundledB = null;
  try {
    readB = readBundleFolder(exported.bundle);
    const entry = readB.rows.find((r) => r.file_name === SEG_FILE);
    bundledB = readJson(path.join(exported.bundle, entry.dir, entry.label));
  } catch (error) { bundledB = { error: error.message }; }
  const studyJsonB = (file) => { try { return readJson(path.join(exported.bundle, readB.rows.find((r) => r.file_name === file).dir, 'study.json')); } catch (error) { return { error: error.message }; } };
  check("b. (flags) B's bundle carries B's flags in both study.json files and in the record Save edits wrote",
    js(studyJsonB(SEG_FILE).flags) === js(B_SEG_FLAGS) && js(studyJsonB(UNSEG_FILE).flags) === js(B_UNSEG_FLAGS) && js(bundledB?.flags) === js(B_SEG_FLAGS)
      && js(readRecord(edited.labelFile).flags) === js(B_SEG_FLAGS),
    { seg: studyJsonB(SEG_FILE).flags, unseg: studyJsonB(UNSEG_FILE).flags, record: bundledB?.flags });
  check(`b. B's bundle holds both films and the segmented film's record with comment "${FROM_B}"`,
    readB?.rows?.length === 2 && readB.rows.every((r) => typeof r.film_sha256 === 'string') && bundledB?.comment === FROM_B,
    { rows: readB?.rows?.map((r) => ({ file_name: r.file_name, film_sha256: r.film_sha256, label: r.label })), comment: bundledB?.comment ?? bundledB?.error });

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(PATH_B, exported.bundle);
  check('b. the bundle\'s path is written to tools/smoke/out/bundle-path-b.txt for phase c', fs.readFileSync(PATH_B, 'utf8') === exported.bundle, exported.bundle);

  // (2026-11-16, ruling 18; the final review) An imported flag takes the library's spelling, for a film the import ADDS.
  // B's bundle for phase c is already written, so this changes nothing phase c reads. The unsegmented film leaves B's
  // library (it has no sidecar and no record, so only the study goes) and the segmented one is given `UNSEG TAG`, B's
  // spelling of A's `unseg tag`; A's bundle imported again then adds the unsegmented film back, with the library's
  // spelling, and flags the segmented one with A's `olif outcomes` (local order and spelling first).
  await findTab();
  await setFlags([{ id: seg.id, flags: [...B_SEG_FLAGS, 'UNSEG TAG'] }]);
  await ev(`import('./renderer/store.js').then((m) => { m.setState((s) => ({ studies: s.studies.filter((x) => x.id !== ${js(unseg.id)}) })); return true; })`);
  const readd = await importFrom(bundle);
  check(`b. (ruling 18) with the unsegmented film gone, A's bundle again is offered as "${promptText(bundle, { flags: 1, add: 1 })}"`, readd.prompt === promptText(bundle, { flags: 1, add: 1 }), readd);
  const readdToast = await confirm();
  const readded = await studyOf(UNSEG_FILE);
  const segNow = await studyOf(seg.id);
  check('b. (ruling 18) the film the import adds takes the library\'s spelling "UNSEG TAG", not the bundle\'s "unseg tag"',
    readdToast.length === 1 && readdToast[0].startsWith('Imported 1 study, merged 0, flagged 1') && js(readded?.flags) === js(['UNSEG TAG']),
    { readdToast, flags: readded?.flags });
  check('b. (ruling 18) and the film it flags keeps its own spelling and order, the new flag after them',
    js(segNow?.flags) === js([...B_SEG_FLAGS, 'UNSEG TAG', 'olif outcomes']), segNow?.flags);
}

// ---------------------------------------------------------------------------
// Phase c: profile A again, kept. Import B's bundle: one merge (the comment), one flags only.

async function phaseC() {
  await setStore(`{ ack: true, screen: 'studies', studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null }`);
  await installHelpers();
  const start = await studyOf(SEG);
  const unsegStart = await studyOf(UNSEG);
  check(`c. precondition: profile A (${USER_DATA}) reloads SP-9400 (${SEG_RECORD}, "${FROM_A}", reviewed, A's flags) and SP-9401 (A's flags) from phase a`,
    start?.labelFile === SEG_RECORD && start.labelComment === FROM_A && typeof start.reviewedAt === 'string' && unsegStart?.labelFile === null
      && js(start.flags) === js(A_SEG_FLAGS) && js(unsegStart.flags) === js(A_UNSEG_FLAGS),
    { seg: start && { labelFile: start.labelFile, labelComment: start.labelComment, reviewedAt: start.reviewedAt }, unseg: unsegStart && { labelFile: unsegStart.labelFile } });
  const bundle = fs.existsSync(PATH_B) ? fs.readFileSync(PATH_B, 'utf8').trim() : null;
  check("c. precondition: phase b's bundle (out/bundle-path-b.txt) is on disk with its manifest",
    Boolean(bundle) && fs.existsSync(path.join(bundle, 'manifest.json')), bundle);
  if (!bundle || !start) return;

  const offered = await importFrom(bundle);
  // (2026-11-16, study flags) SP-9401 used to be a skip (no record either side); B's copy has a flag A lacks, so it is now a
  // fourth outcome, "flags only", and the film is not among the skipped. (2026-12-12) SP-9400 is a merge: neither side has
  // a hand level, and B's newer record brings its comment.
  check(`c. importBundleFrom B's bundle: the prompt reads "${promptText(bundle, { merge: 1, flags: 1 })}" (one merge, one flags only, none skipped)`, offered.prompt === promptText(bundle, { merge: 1, flags: 1 }), offered);
  check('c. the prompt has the focus on its Cancel ([data-find-key="import-cancel"])', offered.focus === 'import-cancel', offered.focus);

  // SP-9401's record as it stands, to tell "untouched" by reference: applyImport keeps a study the plan leaves alone.
  await ev(`(() => { window.__bundle.unsegBefore = window.__bundle.study(${js(UNSEG)}); return true; })()`);
  // (2026-12-12) SP-9400's record before the merge: its levels are what the merged record must keep (A's), its
  // saved_at one of the two the merged record takes the later of.
  let recordBefore = null;
  try { recordBefore = readRecord(SEG_RECORD); } catch (error) { recordBefore = { error: error.message }; }
  const confirmed = await confirm();
  const expected = 'Imported 0 studies, merged 1, flagged 1, skipped 0';
  check(`c. confirmImport toasts "${expected}"`, js(confirmed) === js([expected]), confirmed);

  const seg = await studyOf(SEG);
  let record = null;
  try { record = readRecord(SEG_RECORD); } catch (error) { record = { error: error.message }; }
  check(`c. SP-9400 shows "${FROM_B}" under its own label file ${SEG_RECORD}, and that record on disk has comment "${FROM_B}"`,
    seg?.labelComment === FROM_B && seg.labelFile === start.labelFile && seg.labelFile === SEG_RECORD && record?.comment === FROM_B,
    { labelComment: seg?.labelComment, labelFile: seg?.labelFile, comment: record?.comment ?? record?.error });
  const sidecar = await ev(`(async () => {
    const api = await import('./renderer/api.js');
    const { predictionMatchesStudy } = await import('./renderer/data/predictions.js');
    return predictionMatchesStudy(window.__bundle.study(${js(SEG)}), await api.loadPrediction(${js(SEG)}));
  })()`);
  check('c. SP-9400 stays reviewed and the sidecar under its id still matches it (predictionMatchesStudy)', typeof seg?.reviewedAt === 'string' && sidecar === true, { reviewedAt: seg?.reviewedAt, sidecar });
  const untouched = await ev(`(() => { const s = window.__bundle.study(${js(UNSEG)}); return { same: s === window.__bundle.unsegBefore, labelFile: s ? s.labelFile : 'missing' }; })()`);
  const real = await realIds();
  // (2026-11-16, study flags) SP-9401 is no longer the same record by reference: it gained B's flag. It is the same in
  // every other field, still has no label record, and none was created.
  const unsegNow = await studyOf(UNSEG);
  check('c. SP-9401 differs from before only in its flags (labelFile still null, no record created) and the library still holds exactly the two films',
    untouched.labelFile === null && js(withoutFlags(unsegNow)) === js(withoutFlags(unsegStart)) && js([...real].sort()) === js([SEG, UNSEG])
      && !fs.readdirSync(LABELS).some((name) => name.includes('unsegmented')),
    { untouched, real, labels: fs.readdirSync(LABELS) });

  // --- flags on import (spec 4.7): the flags merged, the record.
  check("c. (flags) the merge is local order and spelling first, never removes a local flag, then the bundle's new ones",
    js(seg?.flags) === js(MERGED_SEG_FLAGS) && js(unsegNow?.flags) === js(MERGED_UNSEG_FLAGS), { seg: seg?.flags, unseg: unsegNow?.flags });
  let bundledSeg = null;
  try {
    const manifest = readBundleFolder(bundle);
    const entry = manifest.rows.find((r) => r.file_name === SEG_FILE);
    bundledSeg = readJson(path.join(bundle, entry.dir, entry.label));
  } catch (error) { bundledSeg = { error: error.message }; }
  // (2026-12-12, the merge) The record is rebuilt to describe the merged film, never copied from the bundle: B's comment,
  // A's levels (each level's state, source and corners, and the heads, as A's record had them), and saved_at the later of
  // the two records' (B's, saved after A's), since the bundle contributed its comment.
  const levelsOf = (r) => (r?.levels ? Object.fromEntries(Object.entries(r.levels).map(([code, l]) => [code, { state: l.state, source: l.source, corners: l.corners ?? null }])) : null);
  const headsOf = (r) => (Array.isArray(r?.femoral_heads) ? r.femoral_heads.map((h) => ({ id: h.id, state: h.state, source: h.source, center: h.center ?? null, radius: h.radius ?? null })) : null);
  const later = [recordBefore?.saved_at, bundledSeg?.saved_at].filter((t) => typeof t === 'string').sort((x, y) => Date.parse(x) - Date.parse(y)).pop() ?? null;
  check("c. (merge) SP-9400's record holds B's comment, A's levels and the later saved_at of the two (B's)",
    record?.comment === FROM_B && Boolean(levelsOf(recordBefore)) && js(levelsOf(record)) === js(levelsOf(recordBefore)) && js(headsOf(record)) === js(headsOf(recordBefore))
      && Boolean(later) && record?.saved_at === later && later === bundledSeg?.saved_at && Date.parse(bundledSeg.saved_at) > Date.parse(recordBefore.saved_at),
    { comment: record?.comment, savedAt: { merged: record?.saved_at, a: recordBefore?.saved_at, b: bundledSeg?.saved_at }, levelsSame: js(levelsOf(record)) === js(levelsOf(recordBefore)), headsSame: js(headsOf(record)) === js(headsOf(recordBefore)) });
  check("c. (flags) the record's flags now equal the merged list on the study",
    js(record?.flags) === js(MERGED_SEG_FLAGS) && js(record?.flags) === js(seg?.flags), { record: record?.flags, bundle: bundledSeg?.flags, study: seg?.flags });
  const persistedC = await untilNode(() => {
    const stored = readJson(path.join(USER_DATA, 'studies.json')).studies ?? [];
    return js(stored.find((x) => x.id === SEG)?.flags) === js(MERGED_SEG_FLAGS) && js(stored.find((x) => x.id === UNSEG)?.flags) === js(MERGED_UNSEG_FLAGS);
  });
  check('c. (flags) studies.json holds the merged flags', persistedC, null);

  // --- a bundle whose only effect is flags (nothing to add or merge): export A as it is now, then give A's films other
  // flags (SP-9400 loses one and gains one, SP-9401 respelled), so the bundle's films are "already in the library" and
  // only their flags differ.
  await findTab();
  await setStore(`{ paramSelected: [] }`);
  const exportedC = await exportAll(OUT_A);
  check('c. Export all from A (the merged library) toasts the bundle path', Boolean(exportedC.toast) && fs.existsSync(exportedC.bundle ?? ''), exportedC.seen);
  if (!exportedC.bundle) return;
  const LOCAL_SEG = ['Hardware', 'local only'];
  const LOCAL_UNSEG = ['UNSEG TAG'];
  // (2026-11-16, the final review, I1) The flag change and the import start in the same turn: the import takes its lock and
  // waits for the record write the change set going (recordWritesSettled) before it reads the local records for its plan.
  // The record is read before the change (its flags are compared apart from every other field).
  const segRawBefore = rawRecord(SEG_RECORD);
  const segRecordBefore = readRecord(SEG_RECORD);
  const sidecarFile = path.join(PREDICTIONS, `${SEG}.json`);
  const sidecarBefore = fs.readFileSync(sidecarFile);
  const labelsBefore = fs.readdirSync(LABELS).sort();
  await findTab();
  await clearToasts();
  const raced = await ev(`(async () => {
    const flags = await import('./renderer/study-flags.js');
    const screen = await import('./renderer/screens/studies.js');
    const lvl = await import('./renderer/level-editor.js');
    const setting = flags.setStudyFlags(${js([{ id: SEG, flags: LOCAL_SEG }, { id: UNSEG, flags: LOCAL_UNSEG }])});
    let settled = false;
    lvl.recordWritesSettled().then(() => { settled = true; });
    const importing = screen.importBundleFrom(${js(exportedC.bundle)});
    const busyAtStart = (await import('./renderer/store.js')).getState().flagsBusy;
    await importing;
    const settledBeforeThePrompt = settled;
    const set = await setting;
    return { changed: set.changed, busyAtStart, settledBeforeThePrompt };
  })()`);
  const flagOnly = { prompt: await text(PROMPT_TEXT), focus: await focusedKey(), toasts: await toasts() };
  check('c. (I1) a flag change and an import started in the same turn: the record write ends before the import has its plan, and the record holds the new flags',
    js(raced.changed) === js([SEG, UNSEG]) && raced.busyAtStart === 'import' && raced.settledBeforeThePrompt === true && js(readRecord(SEG_RECORD).flags) === js(LOCAL_SEG), { raced, record: readRecord(SEG_RECORD).flags });
  check(`c. (flags) a bundle with nothing to add or merge is offered: "${promptText(exportedC.bundle, { flags: 2 })}"`,
    flagOnly.prompt === promptText(exportedC.bundle, { flags: 2 }) && flagOnly.focus === 'import-cancel', flagOnly);
  const flagToast = await confirm();
  check('c. (flags) confirming toasts "Imported 0 studies, merged 0, flagged 2, skipped 0" and nothing else (no error, no record-failure clause)',
    js(flagToast) === js(['Imported 0 studies, merged 0, flagged 2, skipped 0']), flagToast);
  // Local first: SP-9400 had Hardware, local only; the bundle adds olif outcomes and b only. SP-9401 keeps its local
  // spelling of the same flag and gains b extra.
  const segFlagged = await studyOf(SEG);
  const unsegFlagged = await studyOf(UNSEG);
  check("c. (flags) the flags merged: local order and spelling first, no local flag removed, the bundle's new ones after",
    js(segFlagged?.flags) === js(['Hardware', 'local only', 'olif outcomes', 'b only']) && js(unsegFlagged?.flags) === js(['UNSEG TAG', 'b extra']),
    { seg: segFlagged?.flags, unseg: unsegFlagged?.flags });
  const segRawAfter = rawRecord(SEG_RECORD);
  const segRecordAfter = readRecord(SEG_RECORD);
  check("c. (flags) SP-9400's record: flags equal the study's, saved_at byte-identical, every other field equal",
    js(segRecordAfter.flags) === js(segFlagged?.flags) && savedAtLine(segRawAfter) === savedAtLine(segRawBefore) && Boolean(savedAtLine(segRawAfter))
      && js(withoutFlags(segRecordAfter)) === js(withoutFlags(segRecordBefore)),
    { flags: segRecordAfter.flags, savedAt: [savedAtLine(segRawBefore), savedAtLine(segRawAfter)] });
  check('c. (flags) a flags-only import placed nothing: the sidecar is byte-identical, no label record was added for SP-9401, the labels folder holds the same files',
    Buffer.compare(sidecarBefore, fs.readFileSync(sidecarFile)) === 0 && (await studyOf(UNSEG))?.labelFile === null && js(fs.readdirSync(LABELS).sort()) === js(labelsBefore),
    { labels: fs.readdirSync(LABELS) });
  const againC = await importFrom(exportedC.bundle);
  check('c. (flags) the same bundle again is Nothing to import (the flags are in the library now)',
    againC.toasts.length === 1 && againC.toasts[0].startsWith("Nothing to import: already in the library: ") && js(againC.toasts[0].slice("Nothing to import: already in the library: ".length).split(", ").sort()) === js([SEG_FILE, UNSEG_FILE].sort()) && againC.prompt === null, againC);

  // --- the lock. A row is ticked so the Flag button is enabled when nothing holds it; each operation is started and the
  // lock read in the same turn (see lockProbe). Idle first, so a disabled button below means the lock and nothing else.
  await findTab();
  await setStore(`{ paramSelected: [${js(SEG)}] }`);
  const idle = await lockReleased(UNSEG);
  check('c. (flags) idle: the Flag button is enabled with no title, and a FLAGS cell opens its editor and Escape closes it',
    idle.button?.disabled === false && idle.button?.title === '' && idle.cellOpened === true && idle.closed === true, idle);
  const readingDuring = await lockProbe(`m.importBundleFrom(${js(exportedC.bundle)})`, UNSEG);
  check(`c. (flags) while an import is reading: the refusal is "${WAIT_IMPORT}", the Flag button is disabled with that title, a FLAGS cell does not open and toasts it, and setStudyFlags changes nothing and toasts it`,
    readingDuring.refusal === WAIT_IMPORT && readingDuring.button?.disabled === true && readingDuring.button?.title === WAIT_IMPORT
      && readingDuring.cellTitle === WAIT_IMPORT && readingDuring.cellOpened === false && readingDuring.cellToast === WAIT_IMPORT
      && readingDuring.set?.changed.length === 0 && readingDuring.set?.toast === WAIT_IMPORT && readingDuring.set?.unchanged === true,
    readingDuring);
  check("c. (flags) the store's flagsBusy is 'import' while the import reads and null once it ends (a nothing-to-import result)",
    readingDuring.busy === 'import' && readingDuring.busyAfter === null && (await busyNow()) === null, { during: readingDuring.busy, after: readingDuring.busyAfter });
  const afterReading = await lockReleased(UNSEG);
  check('c. (flags) after the reading import ends (nothing to import): the Flag button is enabled again and a FLAGS cell opens',
    afterReading.button?.disabled === false && afterReading.button?.title === '' && afterReading.cellOpened === true && afterReading.closed === true, afterReading);

  // Placing: a plan of flags alone has no files to place, but the confirm still holds the lock while it awaits the record
  // sync. Give SP-9400 fewer flags so the bundle has something to merge, offer it, then confirm.
  await setFlags([{ id: SEG, flags: ['Hardware'] }]);
  const offeredAgain = await importFrom(exportedC.bundle);
  check('c. (flags) a flags-only plan is offered again once local flags are gone: "1 flags only", the other film (nothing to gain) still skipped', offeredAgain.prompt === promptText(exportedC.bundle, { flags: 1, skip: 1 }), offeredAgain);
  await setStore(`{ paramSelected: [${js(SEG)}] }`);
  const placingDuring = await lockProbe('m.confirmImport()', UNSEG);
  check(`c. (flags) while an import is placing: the refusal is "${WAIT_IMPORT}", the Flag button is disabled with that title, a FLAGS cell does not open and toasts it, and setStudyFlags changes nothing`,
    placingDuring.refusal === WAIT_IMPORT && placingDuring.button?.disabled === true && placingDuring.button?.title === WAIT_IMPORT
      && placingDuring.cellOpened === false && placingDuring.cellToast === WAIT_IMPORT && placingDuring.set?.changed.length === 0 && placingDuring.set?.unchanged === true,
    placingDuring);
  check("c. (flags) flagsBusy is 'import' while the confirmed import places and null once it ends",
    placingDuring.busy === 'import' && placingDuring.busyAfter === null && (await busyNow()) === null, { during: placingDuring.busy, after: placingDuring.busyAfter });
  const afterPlacing = await lockReleased(UNSEG);
  check('c. (flags) after the placing import ends: the flags merged back, the Flag button is enabled and a FLAGS cell opens',
    afterPlacing.button?.disabled === false && afterPlacing.cellOpened === true && afterPlacing.closed === true
      && js(await flagsOfStudy(SEG)) === js(['Hardware', 'olif outcomes', 'b only']),
    { afterPlacing, seg: await flagsOfStudy(SEG) });

  await setStore(`{ paramSelected: [${js(SEG)}] }`);
  const exportingDuring = await lockProbe(`m.exportBundleTo(${js(OUT_A)})`, UNSEG);
  check(`c. (flags) while an export is writing: the refusal is "${WAIT_EXPORT}", the Flag button is disabled with that title, a FLAGS cell does not open and toasts it, and setStudyFlags changes nothing`,
    exportingDuring.refusal === WAIT_EXPORT && exportingDuring.button?.disabled === true && exportingDuring.button?.title === WAIT_EXPORT
      && exportingDuring.cellTitle === WAIT_EXPORT && exportingDuring.cellOpened === false && exportingDuring.cellToast === WAIT_EXPORT
      && exportingDuring.set?.changed.length === 0 && exportingDuring.set?.toast === WAIT_EXPORT && exportingDuring.set?.unchanged === true,
    exportingDuring);
  check("c. (flags) flagsBusy is 'export' while the export writes and null once it ends",
    exportingDuring.busy === 'export' && exportingDuring.busyAfter === null && (await busyNow()) === null, { during: exportingDuring.busy, after: exportingDuring.busyAfter });
  const afterExport = await lockReleased(UNSEG);
  check('c. (flags) after the export ends: the Flag button is enabled again and a FLAGS cell opens',
    afterExport.button?.disabled === false && afterExport.button?.title === '' && afterExport.cellOpened === true && afterExport.closed === true, afterExport);
  const afterSet = await setFlags([{ id: UNSEG, flags: ['edit works again'] }]);
  check('c. (flags) and a flag edit works again once both have ended', js(afterSet.changed) === js([UNSEG]) && js(await flagsOfStudy(UNSEG)) === js(['edit works again']), afterSet);

  // The Analysis screen's + Add flag follows the same lock. Opened on SP-9401 while an export is in flight (the screen
  // is opened in the same turn the export starts).
  const addButton = () => ev(`(() => { const b = document.querySelector('[data-flags-key="analysis-flags-add"]'); return b ? { disabled: b.disabled, title: b.title } : null; })()`);
  await setStore(`{ screen: 'analysis', openId: ${js(UNSEG)} }`);
  const analysisIdle = await until(`Boolean(document.querySelector('[data-flags-key="analysis-flags-add"]'))`, 5000);
  const addIdle = await addButton();
  await findTab();
  const analysisDuring = await ev(`(async () => {
    const screen = await import('./renderer/screens/studies.js');
    const store = await import('./renderer/store.js');
    const running = screen.exportBundleTo(${js(OUT_A)});
    store.setState({ screen: 'analysis', openId: ${js(UNSEG)} });
    const b = document.querySelector('[data-flags-key="analysis-flags-add"]');
    const during = b ? { disabled: b.disabled, title: b.title } : null;
    await running;
    return during;
  })()`);
  const addAfter = await addButton();
  await setStore(`{ paramSelected: [] }`);
  const addAfterRepaint = await addButton();
  check(`c. (flags) the Analysis screen's + Add flag is enabled when idle and disabled with "${WAIT_EXPORT}" when the screen opens during an export`,
    analysisIdle && addIdle?.disabled === false && analysisDuring?.disabled === true && analysisDuring?.title === WAIT_EXPORT, { addIdle, analysisDuring });
  check("c. (flags) and the Analysis screen's + Add flag is enabled again after that export ends",
    addAfter?.disabled === false, { afterEnd: addAfter, afterTheNextStoreChange: addAfterRepaint });
  // flagsBusy through a cancelled prompt: the import reads (busy), the prompt waits (not busy), Cancel leaves it null.
  await setFlags([{ id: SEG, flags: ['Hardware'] }]);
  await findTab();
  const prompted = await importFrom(exportedC.bundle);
  const busyAtPrompt = await busyNow();
  await ev(`document.querySelector('[data-find-key="import-cancel"]')?.click()`);
  await cdp.settle(150);
  check('c. (flags) a prompt waiting for Import or Cancel holds no lock, and after Cancel flagsBusy is null and no prompt is left',
    Boolean(prompted.prompt) && busyAtPrompt === null && (await busyNow()) === null && !(await present(PROMPT)), { prompted: Boolean(prompted.prompt), busyAtPrompt });
  // The Analysis screen during an import: opened in the same turn the import starts, + Add flag is disabled with the import
  // sentence and, once the import ends (nothing to import after the merge below), enabled again with no other store change.
  const importAnalysis = await ev(`(async () => {
    const screen = await import('./renderer/screens/studies.js');
    const store = await import('./renderer/store.js');
    const running = screen.importBundleFrom(${js(exportedC.bundle)});
    store.setState({ screen: 'analysis', openId: ${js(UNSEG)} });
    const b = document.querySelector('[data-flags-key="analysis-flags-add"]');
    const during = { busy: store.getState().flagsBusy, button: b ? { disabled: b.disabled, title: b.title } : null };
    await running;
    const a = document.querySelector('[data-flags-key="analysis-flags-add"]');
    during.after = { busy: store.getState().flagsBusy, button: a ? { disabled: a.disabled, title: a.title } : null };
    return during;
  })()`);
  check(`c. (flags) the Analysis screen's + Add flag is disabled with "${WAIT_IMPORT}" while an import reads, and enabled again when it ends`,
    importAnalysis.busy === 'import' && importAnalysis.button?.disabled === true && importAnalysis.button?.title === WAIT_IMPORT
      && importAnalysis.after?.busy === null && importAnalysis.after?.button?.disabled === false, importAnalysis);
  // Set through the store hook (the screens' reaction to the key itself, with no operation running).
  await ev(`import('./renderer/store.js').then((m) => m.setState({ flagsBusy: 'import' }))`);
  const hooked = await ev(`(() => { const b = document.querySelector('[data-flags-key="analysis-flags-add"]'); return b ? { disabled: b.disabled, title: b.title } : null; })()`);
  await ev(`import('./renderer/store.js').then((m) => m.setState({ flagsBusy: null }))`);
  const unhooked = await ev(`(() => { const b = document.querySelector('[data-flags-key="analysis-flags-add"]'); return b ? { disabled: b.disabled, title: b.title } : null; })()`);
  check('c. (flags) setting flagsBusy in the store disables the Analysis + Add flag at once, and clearing it enables it again',
    hooked?.disabled === true && hooked?.title === WAIT_IMPORT && unhooked?.disabled === false, { hooked, unhooked });
  await setStore(`{ screen: 'studies', studiesTab: 'find', openId: null, paramSelected: [] }`);
}

// ---------------------------------------------------------------------------
// Phases d and e's fixtures (2026-12-12, hand work through re-runs and imports, plan Task 11).

const X = 'SP-9402';   // d: a level edited on both sides
const Y = 'SP-9403';   // d: a reviewed-only bundle film over an unreviewed local film
const Z = 'SP-9404';   // d: a bundle-base film whose record is not written
const W = 'SP-9405';   // d: a film whose local run failed
const V = 'SP-9406';   // d: a film left with no model result (a 'none' base)
const E = 'SP-9407';   // e: the film open while the import lock is held
const D_FILES = { [X]: 'merge-conflict.png', [Y]: 'merge-reviewed.png', [Z]: 'merge-restored.png', [W]: 'merge-failed.png', [V]: 'merge-no-base.png', [E]: 'import-lock.png' };
const D_IDS = [X, Y, Z, W, V];
const filmPathD = (id) => path.join(FILM_DIR_D, D_FILES[id]);
const SEEDED_FAILURE_D = { processingError: 'Automatic film detection was inconclusive. Choose cervical, lumbar or standing / full spine manually.', processingErrorAt: '2026-12-12T12:00:00.000Z' };
const RESET_TOOL = 'RESET TO PREDICTION';
const RERUN_TOOL = 'button.viewer-tool[aria-label="Re-run segmentation"]';
const EDIT_TOOL = 'button.viewer-tool[aria-label="Edit segmentation"]';
// L3 for the fixtures that need it, between the prototype's L2 and L4 (corners [SA, SP, IA, IP]).
const L3_BODY = [[261, 309], [375, 301], [262, 371], [376, 363]];
const BODIES_L3 = { L1: BODIES.L1, L2: BODIES.L2, L3: L3_BODY, L4: BODIES.L4, L5: BODIES.L5 };
const shiftBody = (corners, dx) => corners.map(([x, y]) => [x + dx, y]);
const MOVED_L3 = 'L3 differs from the reviewed film — check it';

// A synthetic 600x800 film of its own shade and caption (so each hashes apart), written to `file`, and the all-zero mask.
async function writeFilm(file, shade, caption) {
  const out = await ev(`(() => {
    const canvas = document.createElement('canvas'); canvas.width = 600; canvas.height = 800;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = ${js(shade)}; ctx.fillRect(0, 0, 600, 800);
    ctx.fillStyle = '#a0a0a0'; ctx.font = '18px sans-serif'; ctx.fillText(${js(`SYNTHETIC TEST IMAGE ${caption}`)}, 24, 40);
    const image = canvas.toDataURL('image/png').split(',')[1];
    ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, 600, 800);
    const mask = canvas.toDataURL('image/png').split(',')[1];
    return { image, mask };
  })()`);
  fs.writeFileSync(file, Buffer.from(out.image, 'base64'));
  return out;
}

// Phase a's segmented fixture for `id`: `bodies` measured by the real /measure, a sidecar under `predictionId` whose
// image_png is the film's own bytes, a Lumbar study; `patch` laid over the study. A study already under the id is
// replaced as a fresh one: its prediction snapshot, cached film and editor go first (the Find tab is on screen).
async function injectSegmented({ id, film, predictionId, bodies = BODIES, patch = {} }) {
  return ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const viewer = await import('./renderer/components/viewer.js');
    const analysis = await import('./renderer/screens/analysis.js');
    const { newStudy } = await import('./renderer/screens/studies.js');
    const quad = (c) => ({ superior: [c[0], c[1]], inferior: [c[2], c[3]], quadrilateral: [c[0], c[1], c[3], c[2]] });
    const vertebrae = Object.fromEntries(Object.entries(${js(bodies)}).map(([code, c]) => [code, quad(c)]));
    const result = await api.measure({ vertebrae, s1_superior: ${js(S1)}, femoral_circles: ${js(CIRCLES)} });
    if (${js(predictionId)} !== null) {
      await api.savePrediction(${js(id)}, { ...result, image_png: ${js(film.image)}, mask_png: ${js(film.mask)},
        labels: { L1: 20, L2: 21, L3: 22, L4: 23, L5: 24 }, prediction_id: ${js(predictionId)} });
    }
    viewer.forgetPrediction(${js(id)});
    analysis.releaseStudy(${js(id)});
    const study = { ...newStudy({ id: ${js(id)}, fileName: ${js(D_FILES[id])}, filePath: ${js(filmPathD(id))} }), labelFile: null,
      view: 'Standing lateral', region: 'lumbar', predictionId: ${js(predictionId)}, measurements: result.measurements, geometry: result.geometry,
      qc: result.qc ?? null, ...${js(patch)} };
    store.setState((s) => ({ openId: s.openId === ${js(id)} ? null : s.openId, studies: [study, ...s.studies.filter((x) => x.id !== ${js(id)})] }));
    return Boolean(result.measurements && result.geometry);
  })()`);
}

// Export one film (its row ticked) into OUT_D: the bundle's path, or null.
async function exportOne(id) {
  await findTab();
  await setStore(`{ paramSelected: [${js(id)}] }`);
  await clearToasts();
  await viaScreen(`m.exportBundleTo(${js(OUT_D)})`);
  await until('window.__bundle.toasts.length > 0', 30000);
  const seen = await toasts();
  const pattern = new RegExp(`^Exported 1 study to ${escapeRe(OUT_D + path.sep)}spine-contour-export-\\d{4}-\\d{2}-\\d{2}-\\d{4}(-\\d+)?$`);
  const toast = seen.find((t) => pattern.test(t)) ?? null;
  await setStore(`{ paramSelected: [] }`);
  return { toast, seen, bundle: toast ? toast.slice('Exported 1 study to '.length) : null };
}

// The one entry's record in a one-film bundle, or { error }.
function bundledRecord(bundle) {
  try {
    const entry = readBundleFolder(bundle).rows[0];
    return readJson(path.join(bundle, entry.dir, entry.label));
  } catch (error) {
    return { error: error.message };
  }
}

// Moves `code` `dx` px right in the open editor through the wiring (a handle drag's commit) and waits for its measure.
async function moveLevel(id, code, dx) {
  const shifted = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const shift = (v) => (Array.isArray(v) ? (v.length === 2 && v.every((n) => typeof n === 'number') ? [v[0] + ${dx}, v[1]] : v.map(shift))
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, inner]) => [k, shift(inner)])) : v);
    return shift(store.getState().levelEditor?.levels?.[${js(code)}]?.geometry ?? null);
  })()`);
  await viaWiring(`m.commitHandleMove(${js(code)}, ${js(shifted)})`);
  await measured(id);
  return shifted;
}

const measured = (id) => until(`(async () => !(await import('./renderer/store.js')).getState().measurementDrafts?.[${js(id)}])()`, 15000);

// Edit mode on the open study, `steps` inside it, Save edits, out of edit mode.
async function editAndSave(id, steps) {
  await viaWiring(`m.enterLevelEditor(${js(id)})`);
  const entered = await until(`window.__bundle.editor()?.studyId === ${js(id)}`, 10000);
  await steps();
  const unsaved = await ev('window.__bundle.editor()?.unsaved ?? null');
  await clearToasts();
  await viaWiring('m.saveLevelEdits()');
  const saved = await until(`window.__bundle.toasts.some((t) => t.startsWith('Saved '))`, 8000);
  await viaWiring('m.exitNow()');
  const left = await until(`(async () => { const s = (await import('./renderer/store.js')).getState(); return !s.editing && !s.levelEditor; })()`, 5000);
  return { entered, unsaved, saved, left, toasts: await toasts() };
}

// Mark reviewed with the Analysis screen's own button on the open study; resolves once reviewedAt is stamped and, for a
// film that had no record, its zero-change record is named on the study.
async function markReviewedD(id) {
  const ready = await until(`(() => { const b = document.querySelector(${js(REVIEW_BUTTON)}); return b && !b.disabled && b.getBoundingClientRect().width > 0; })()`, 15000);
  if (ready) await ev(`document.querySelector(${js(REVIEW_BUTTON)}).click()`);
  return ready && until(`(() => { const s = window.__bundle.study(${js(id)}); return typeof s?.reviewedAt === 'string' && typeof s.labelFile === 'string'; })()`, 8000);
}

// The two endplates of a level body, for comparing a study's geometry with an editor's.
const endplates = (body) => (body ? { superior: body.superior ?? null, inferior: body.inferior ?? null } : null);
function samePoints(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => samePoints(v, b[i]));
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => samePoints(a[key], b[key]));
  }
  return a === b;
}
const studyBody = async (id, code) => endplates((await studyOf(id))?.geometry?.vertebrae?.[code]);

// The prompt's option boxes and conflict choice (P21): each box's key, checked state and label; each choice's key,
// label and aria-pressed; the choice's heading.
const promptControls = () => ev(`(() => ({
  boxes: ['import-levels', 'import-marks', 'import-comments', 'import-flags', 'import-models'].map((key) => {
    const input = document.querySelector('[data-find-key="' + key + '"]');
    return { key, checked: input ? input.checked : null, label: input?.closest('label')?.querySelector('.param-check-label')?.textContent ?? null };
  }),
  heading: document.querySelector('#studies-import-conflict')?.textContent ?? null,
  choices: ['import-conflict-newer', 'import-conflict-library', 'import-conflict-bundle'].map((key) => {
    const b = document.querySelector('[data-find-key="' + key + '"]');
    return { key, label: b ? b.textContent : null, pressed: b ? b.getAttribute('aria-pressed') : null };
  }),
  confirm: (() => { const b = document.querySelector('[data-find-key="import-confirm"]'); return b ? { label: b.textContent, disabled: b.disabled } : null; })(),
}))()`);

const P21 = {
  boxes: [
    { key: 'import-levels', checked: true, label: 'Hand-edited levels from the bundle' },
    { key: 'import-marks', checked: true, label: 'Review marks' },
    { key: 'import-comments', checked: true, label: 'Comments' },
    { key: 'import-flags', checked: true, label: 'Flags' },
    { key: 'import-models', checked: false, label: 'Model results from the bundle (replace this library\'s)' },
  ],
  heading: 'Same level edited on both sides:',
  choices: [
    { key: 'import-conflict-newer', label: 'keep the newer', pressed: 'true' },
    { key: 'import-conflict-library', label: 'keep this library\'s', pressed: 'false' },
    { key: 'import-conflict-bundle', label: 'keep the bundle\'s', pressed: 'false' },
  ],
  confirm: { label: 'Import', disabled: false },
};

// Every text the import's count shows while a confirm runs, read from the nodes each repaint adds: a MutationObserver
// keeps them all, however quickly the next repaint replaces them.
const watchProgress = () => ev(`(() => {
  const b = window.__bundle;
  b.progress = [];
  const take = (node) => {
    if (!(node instanceof Element)) return;
    const hits = node.matches('[data-find-key="import-progress"]') ? [node] : [...node.querySelectorAll('[data-find-key="import-progress"]')];
    for (const hit of hits) b.progress.push((hit.querySelector('.studies-progress-text') ?? hit).textContent);
  };
  b.progressObserver?.disconnect();
  b.progressObserver = new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach(take)));
  b.progressObserver.observe(document.body, { childList: true, subtree: true });
  return true;
})()`);
const progressSeen = () => ev('(() => { window.__bundle.progressObserver?.disconnect(); return window.__bundle.progress.slice(); })()');

// Opens a study through its Find row's own handler and waits for the viewer's prediction snapshot (a restore from its
// sidecar): for a film whose run failed, whose run card shows FAILED.
async function openSnapshot(id) {
  await findTab();
  await until(`Boolean(document.querySelector(${js(row(id))}))`, 5000);
  await ev(`document.querySelector(${js(row(id))}).click()`);
  return until(`(async () => {
    const store = await import('./renderer/store.js');
    const viewer = await import('./renderer/components/viewer.js');
    const s = store.getState();
    return s.screen === 'analysis' && s.openId === ${js(id)} && Boolean(viewer.getPrediction(${js(id)})?.geometry);
  })()`, 15000);
}

// Clicks a prompt control by its key and returns the controls as redrawn.
async function pressControl(key) {
  await ev(`document.querySelector('[data-find-key="${key}"]').click()`);
  await cdp.settle(100);
  return { controls: await promptControls(), prompt: await text(PROMPT_TEXT), focus: await focusedKey() };
}

// ---------------------------------------------------------------------------
// Phase d: profile D, fresh. The merge: five films, each exported alone and changed in this library, then imported.

async function phaseD() {
  fs.rmSync(FILM_DIR_D, { recursive: true, force: true });
  fs.rmSync(OUT_D, { recursive: true, force: true });
  fs.mkdirSync(FILM_DIR_D, { recursive: true });
  fs.mkdirSync(OUT_D, { recursive: true });
  const before = await realIds();
  check(`d. precondition: profile D (${USER_DATA}) is fresh, no real study in the library`, Array.isArray(before) && before.length === 0, before);
  await setStore(`{ ack: true, screen: 'studies', studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null }`);
  await installHelpers();
  await conflictCase();
  await reviewedOnlyCase();
  await restoredResultCase();
  await failedLocalCase();
  await noBaseCase();
}

// d1, d2. SP-9402: L4 and L2 moved 6 px and saved, exported; then here L2 reverted and L4 moved 6 px more, saved later. L4 is a
// conflict, L2 the bundle's alone. Imported once keeping this library's L4, once (after L2 is reverted here again)
// keeping the bundle's, then the same bundle a third time is Nothing to import.
async function conflictCase() {
  const film = await writeFilm(filmPathD(X), '#6f6f6f', 'X');
  await injectSegmented({ id: X, film, predictionId: 'smoke-d-x' });
  check('d1. precondition: SP-9402 opens on its film restored from its sidecar', await openFromRow(X), null);
  const model = { L2: await studyBody(X, 'L2'), L4: await studyBody(X, 'L4') };
  let bundleL2 = null;
  let bundleL4 = null;
  const first = await editAndSave(X, async () => { bundleL4 = await moveLevel(X, 'L4', 6); bundleL2 = await moveLevel(X, 'L2', 6); });
  const exported = await exportOne(X);
  const bundle = exported.bundle;
  const bundled = bundle ? bundledRecord(bundle) : { error: 'no bundle' };
  check('d1. L4 and L2 moved 6 px and saved (2 unsaved changes), exported alone: the bundle\'s record has both edited',
    first.entered && first.unsaved === 2 && first.saved && first.left && Boolean(bundle) && bundled?.levels?.L4?.state === 'edited' && bundled?.levels?.L2?.state === 'edited',
    { first, exported: exported.seen, L4: bundled?.levels?.L4?.state ?? bundled?.error, L2: bundled?.levels?.L2?.state });
  if (!bundle) return;

  // This library's later save: L2 back to the model, L4 6 px further.
  check('d1. precondition: SP-9402 opens again', await openFromRow(X), null);
  let localL4 = null;
  const second = await editAndSave(X, async () => {
    await viaWiring(`m.revertPlacedLevel('L2')`);
    await measured(X);
    localL4 = await moveLevel(X, 'L4', 6);
  });
  const labelX = (await studyOf(X))?.labelFile;
  const localRecord = readRecord(labelX);
  check("d1. here, L2 reverted and L4 moved 6 px further, saved later: L2 segmented and L4 edited in this library's record",
    second.saved && localRecord.levels?.L2?.state === 'segmented' && localRecord.levels?.L4?.state === 'edited'
      && samePoints(await studyBody(X, 'L2'), model.L2) && Date.parse(localRecord.saved_at) > Date.parse(bundled.saved_at),
    { second, L2: localRecord.levels?.L2?.state, L4: localRecord.levels?.L4?.state, savedAt: [bundled.saved_at, localRecord.saved_at] });

  // The first import: the prompt, its P21 controls, `keep this library's`, then Import with its count watched.
  const offered = await importFrom(bundle);
  const conflictPrompt = promptText(bundle, { merge: 1, conflicts: 1 });
  check(`d1. importBundleFrom: the prompt reads "${conflictPrompt}" with the focus on its Cancel`, offered.prompt === conflictPrompt && offered.focus === 'import-cancel', offered);
  const controls = await promptControls();
  check('d1. (P21) the prompt\'s four boxes start ticked and Model results unticked, each with its label, under the choice "Same level edited on both sides:" with keep the newer pressed, and Import enabled',
    js(controls) === js(P21), controls);
  const library = await pressControl('import-conflict-library');
  check("d1. pressing keep this library's presses it alone, keeps the counts and the focus on it",
    js(library.controls.choices.map((c) => c.pressed)) === js(['false', 'true', 'false']) && library.prompt === conflictPrompt && library.focus === 'import-conflict-library', library);
  await watchProgress();
  const keptLibrary = await confirm();
  const progress = await progressSeen();
  const libraryToast = "Imported 0 studies, merged 1, skipped 0 · 1 conflict settled: kept this library's";
  check(`d1. Import toasts "${libraryToast}"`, js(keptLibrary) === js([libraryToast]), keptLibrary);
  check('d1. while it ran the bar counted "Merging N of 1…" then "Writing N of 1…" (P7), and nothing else',
    progress.length > 0 && progress.every((t) => /^(Merging|Writing) [01] of 1…$/.test(t)) && progress.some((t) => t.startsWith('Merging')) && progress.some((t) => t.startsWith('Writing'))
      && progress.findIndex((t) => t.startsWith('Writing')) > progress.findLastIndex((t) => t.startsWith('Merging')) && !(await present('[data-find-key="import-progress"]')),
    progress);
  const afterLibrary = readRecord(labelX);
  check("d1. SP-9402 shows this library's L4 and the bundle's L2, and its record says so (both edited, each side's corners)",
    samePoints(await studyBody(X, 'L4'), endplates(localL4)) && samePoints(await studyBody(X, 'L2'), endplates(bundleL2))
      && afterLibrary.levels?.L4?.state === 'edited' && samePoints(afterLibrary.levels?.L4?.corners, localRecord.levels?.L4?.corners)
      && afterLibrary.levels?.L2?.state === 'edited' && samePoints(afterLibrary.levels?.L2?.corners, bundled.levels?.L2?.corners),
    { L4: await studyBody(X, 'L4'), localL4: endplates(localL4), L2: await studyBody(X, 'L2'), bundleL2: endplates(bundleL2), record: { L4: afterLibrary.levels?.L4, L2: afterLibrary.levels?.L2 } });

  // A fresh import: L2 reverted here again (so the bundle brings it once more), then `keep the bundle's`.
  check('d1. precondition: SP-9402 opens again', await openFromRow(X), null);
  const third = await editAndSave(X, async () => { await viaWiring(`m.revertPlacedLevel('L2')`); await measured(X); });
  const again = await importFrom(bundle);
  check(`d1. with L2 reverted here again, the same bundle is offered again: "${conflictPrompt}"`, third.saved && again.prompt === conflictPrompt, { third, again });
  const bundleChoice = await pressControl('import-conflict-bundle');
  check("d1. pressing keep the bundle's presses it alone", js(bundleChoice.controls.choices.map((c) => c.pressed)) === js(['false', 'false', 'true']), bundleChoice);
  const keptBundle = await confirm();
  const bundleToast = "Imported 0 studies, merged 1, skipped 0 · 1 conflict settled: kept the bundle's";
  check(`d1. Import toasts "${bundleToast}"`, js(keptBundle) === js([bundleToast]), keptBundle);
  const afterBundle = readRecord(labelX);
  check("d1. SP-9402 shows the bundle's L4 and L2, and its record has the bundle's corners for both",
    samePoints(await studyBody(X, 'L4'), endplates(bundleL4)) && samePoints(await studyBody(X, 'L2'), endplates(bundleL2))
      && samePoints(afterBundle.levels?.L4?.corners, bundled.levels?.L4?.corners) && samePoints(afterBundle.levels?.L2?.corners, bundled.levels?.L2?.corners),
    { L4: await studyBody(X, 'L4'), bundleL4: endplates(bundleL4), record: { L4: afterBundle.levels?.L4, L2: afterBundle.levels?.L2 } });

  // HW15: the same bundle straight after is a no-op.
  const repeat = await importFrom(bundle);
  const nothing = `Nothing to import: already in the library: ${D_FILES[X]}`;
  check(`d2. the same bundle imported again toasts "${nothing}" and shows no prompt (HW15)`,
    js(repeat.toasts) === js([nothing]) && repeat.prompt === null && !(await present(PROMPT)), repeat);
}

// d3. SP-9403: reviewed (its zero-change record) and exported; here it becomes a newer model's film with L3 5 px off, not
// reviewed, with no annotation file. The bundle's mark fails on L3 and none survives: back in To Review, with the
// reason. Its import is also the one the window refuses to close during.
async function reviewedOnlyCase() {
  const film = await writeFilm(filmPathD(Y), '#757575', 'Y');
  await injectSegmented({ id: Y, film, predictionId: 'smoke-d-y', bodies: BODIES_L3 });
  check('d3. precondition: SP-9403 opens on its film', await openFromRow(Y), null);
  const marked = await markReviewedD(Y);
  const exported = await exportOne(Y);
  const bundle = exported.bundle;
  check('d3. SP-9403 marked reviewed (its zero-change record written) and exported alone', marked && Boolean(bundle), { marked, exported: exported.seen });
  if (!bundle) return;
  const label = (await studyOf(Y))?.labelFile;
  await ev(`import('./renderer/api.js').then(async (api) => { await api.deleteLabelRecord(${js(label)}); return true; })`);
  await findTab();
  await injectSegmented({ id: Y, film, predictionId: 'smoke-d-y-2', bodies: { ...BODIES_L3, L3: shiftBody(L3_BODY, 5) } });
  const local = await studyOf(Y);
  check('d3. here SP-9403 is a newer result with L3 5 px right, not reviewed and with no annotation file',
    local?.predictionId === 'smoke-d-y-2' && local.reviewedAt == null && local.labelFile === null && !fs.existsSync(path.join(LABELS, label)), { predictionId: local?.predictionId, reviewedAt: local?.reviewedAt });

  const offered = await importFrom(bundle);
  check(`d3. importBundleFrom: the prompt reads "${promptText(bundle, { merge: 1 })}"`, offered.prompt === promptText(bundle, { merge: 1 }), offered);
  // Closing the window during the confirm (P7): one evaluate, so the event lands while the import is in flight.
  await clearToasts();
  const close = await ev(`(async () => {
    const m = await import('./renderer/screens/studies.js');
    const store = await import('./renderer/store.js');
    const p = m.confirmImport();
    const e = new Event('beforeunload', { cancelable: true });
    dispatchEvent(e);
    const r = { prevented: e.defaultPrevented, toast: store.getState().toast };
    await p;
    const after = new Event('beforeunload', { cancelable: true });
    dispatchEvent(after);
    r.afterPrevented = after.defaultPrevented;
    r.finalToast = store.getState().toast;
    return r;
  })()`);
  check(`d3. (P7) a beforeunload during the confirm is refused (defaultPrevented) with the toast "${WAIT_IMPORT}"`, close.prevented === true && close.toast === WAIT_IMPORT, close);
  const reviewToast = 'Imported 0 studies, merged 1, skipped 0 · 1 back in To Review';
  check(`d3. the import still completes ("${reviewToast}"), and a beforeunload after it is not refused (the listener is gone)`,
    close.finalToast === reviewToast && close.afterPrevented === false, close);
  const merged = await studyOf(Y);
  check("d3. SP-9403 is not reviewed and carries the import's review_moved line for L3",
    merged?.reviewedAt == null && js(merged?.qc?.review_moved) === js({ by: 'import', codes: ['L3'] }), { reviewedAt: merged?.reviewedAt, line: merged?.qc?.review_moved });
  check('d3. precondition: SP-9403 opens after the import', await openFromRow(Y), null);
  const warnings = await ev(`[...document.querySelectorAll('.meas-warning')].map((e) => e.textContent)`);
  check(`d3. its Measurements panel reads "${MOVED_L3}"`, warnings.includes(MOVED_L3), warnings);
  const badge = await (async () => { await findTab(); return text(`${row(Y)} .badge`); })();
  check('d3. its Find row reads Needs review (back in To Review)', badge === 'Needs review', badge);
}

// d4. SP-9404: a comment saved and a flag set, exported; here the flag is gone and its stored result re-saved under a new
// id. Offered as flags only; with Model results from the bundle ticked it is a bundle-base merge. Its annotation file is
// rewritten on disk (a new saved_at) before Import, so the write is skipped: the film is not merged and gets its own
// stored result back.
async function restoredResultCase() {
  const film = await writeFilm(filmPathD(Z), '#7b7b7b', 'Z');
  await injectSegmented({ id: Z, film, predictionId: 'smoke-d-z' });
  check('d4. precondition: SP-9404 opens on its film', await openFromRow(Z), null);
  const saved = await saveComment(Z, 'z note');
  await setFlags([{ id: Z, flags: ['bundle flag'] }]);
  const exported = await exportOne(Z);
  const bundle = exported.bundle;
  check('d4. SP-9404 saved with a comment and a flag, exported alone', saved.saved && Boolean(bundle), { saved: saved.saved, exported: exported.seen });
  if (!bundle) return;
  await setFlags([{ id: Z, flags: [] }]);
  const labelZ = (await studyOf(Z))?.labelFile;
  const cleared = await untilNode(() => js(readRecord(labelZ).flags) === '[]');
  const localId = 'smoke-d-z-2';
  await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const viewer = await import('./renderer/components/viewer.js');
    const analysis = await import('./renderer/screens/analysis.js');
    store.setState({ screen: 'studies', studiesTab: 'find', openId: null });
    const sidecar = await api.loadPrediction(${js(Z)});
    await api.savePrediction(${js(Z)}, { ...sidecar, prediction_id: ${js(localId)} });
    viewer.forgetPrediction(${js(Z)});
    analysis.releaseStudy(${js(Z)});
    store.setState((s) => ({ studies: s.studies.map((x) => (x.id === ${js(Z)} ? { ...x, predictionId: ${js(localId)} } : x)) }));
    return true;
  })()`);
  const sidecarFile = path.join(PREDICTIONS, `${Z}.json`);
  check("d4. here SP-9404's flag is gone (from its annotation file too) and its stored result is re-saved under a new id",
    cleared && readJson(sidecarFile).prediction_id === localId && (await studyOf(Z))?.predictionId === localId, { cleared });

  const offered = await importFrom(bundle);
  check(`d4. importBundleFrom: the prompt reads "${promptText(bundle, { flags: 1 })}"`, offered.prompt === promptText(bundle, { flags: 1 }), offered);
  const models = await pressControl('import-models');
  check(`d4. ticking Model results from the bundle re-plans it as "${promptText(bundle, { merge: 1 })}" (the bundle's result is the base)`,
    models.prompt === promptText(bundle, { merge: 1 }) && models.controls.boxes.find((b) => b.key === 'import-models')?.checked === true && models.focus === 'import-models', models);
  // The annotation file changes on disk between the plan and Import.
  const raw = readRecord(labelZ);
  const changedAt = new Date(Math.max(Date.now(), Date.parse(raw.saved_at)) + 1000).toISOString();
  fs.writeFileSync(path.join(LABELS, labelZ), `${JSON.stringify({ ...raw, saved_at: changedAt }, null, 2)}\n`);
  const toastsZ = await confirm();
  const notMerged = `Imported 0 studies, merged 0, skipped 0 · 1 not merged: ${D_FILES[Z]} (changed during the import)`;
  check(`d4. Import toasts "${notMerged}"`, js(toastsZ) === js([notMerged]), toastsZ);
  const after = await studyOf(Z);
  check('d4. a bundle-base film whose record is not written gets its own stored result back: its sidecar carries its old prediction_id, its study\'s predictionId is unchanged, no copy is left aside',
    readJson(sidecarFile).prediction_id === localId && after?.predictionId === localId && !fs.existsSync(`${sidecarFile}.import-backup`),
    { sidecar: readJson(sidecarFile).prediction_id, study: after?.predictionId, backup: fs.existsSync(`${sidecarFile}.import-backup`) });
  check('d4. the annotation file on disk is the one written meanwhile (the import did not write over it)', readRecord(labelZ).saved_at === changedAt, readRecord(labelZ).saved_at);
}

// d5. SP-9405: exported with its stored result and no annotation file; here its run failed (no result, no stored result).
// The bundle's result is the base: the film reads the bundle's status and its stored result is its own.
async function failedLocalCase() {
  const film = await writeFilm(filmPathD(W), '#818181', 'W');
  await injectSegmented({ id: W, film, predictionId: 'smoke-d-w' });
  await findTab();
  await until(`Boolean(document.querySelector(${js(row(W))}))`, 5000);
  const badgeBefore = await text(`${row(W)} .badge`);
  const exported = await exportOne(W);
  const bundle = exported.bundle;
  const read = bundle ? readBundleFolder(bundle).rows[0] : null;
  check('d5. SP-9405 exported alone with its stored result and no annotation file', Boolean(bundle) && read?.prediction === 'prediction.json' && read?.label === null,
    { exported: exported.seen, prediction: read?.prediction, label: read?.label });
  if (!bundle) return;
  await ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const viewer = await import('./renderer/components/viewer.js');
    const analysis = await import('./renderer/screens/analysis.js');
    await api.deletePrediction(${js(W)});
    viewer.forgetPrediction(${js(W)});
    analysis.releaseStudy(${js(W)});
    store.setState((s) => ({ studies: s.studies.map((x) => (x.id === ${js(W)}
      ? { ...x, predictionId: null, measurements: null, geometry: null, qc: null, ...${js(SEEDED_FAILURE_D)} } : x)) }));
    return true;
  })()`);
  await until(`document.querySelector(${js(`${row(W)} .badge`)})?.textContent === 'Failed'`, 5000);
  const sidecarFile = path.join(PREDICTIONS, `${W}.json`);
  check('d5. here SP-9405\'s run failed: its row reads Failed and it has no stored result', (await text(`${row(W)} .badge`)) === 'Failed' && !fs.existsSync(sidecarFile), null);

  // (Final review FW-9) First opened, so its decoded original is the cached film (the screen's single cache entry, kept
  // while the Find tab is shown); then opened again in the same tick the import starts. The mount hands the viewer that
  // cached original at once and starts no load, so the film is on the stage before the import's one state change gives
  // it the bundle's stored result: the open viewer must be handed that result in place (its prediction snapshot
  // recorded, its run card hidden), with no reopen.
  await setStore(`{ screen: 'analysis', openId: ${js(W)} }`);
  const original = await until(`(async () => {
    const viewer = await import('./renderer/components/viewer.js');
    return document.querySelector('.viewer-canvas-dynamic')?.width === 600 && !viewer.getPrediction(${js(W)});
  })()`, 15000);
  const offered = await importFrom(bundle);
  check(`d5. importBundleFrom: the prompt reads "${promptText(bundle, { merge: 1 })}"`, offered.prompt === promptText(bundle, { merge: 1 }), offered);
  await clearToasts();
  const openDuring = await ev(`(async () => {
    const studies = await import('./renderer/screens/studies.js');
    const store = await import('./renderer/store.js');
    const viewer = await import('./renderer/components/viewer.js');
    const pending = studies.confirmImport();
    store.setState({ screen: 'analysis', openId: ${js(W)} });
    const onStage = document.querySelector('.viewer-canvas-dynamic')?.width === 600 && !viewer.getPrediction(${js(W)});
    await pending;
    return { original: ${js(original)}, onStage, open: store.getState().screen === 'analysis' && store.getState().openId === ${js(W)} };
  })()`);
  await until('window.__bundle.toasts.length > 0', 30000);
  const toastsW = await toasts();
  check('d5. Import toasts "Imported 0 studies, merged 1, skipped 0"', js(toastsW) === js(['Imported 0 studies, merged 1, skipped 0']), toastsW);
  const handed = await until(`(async () => {
    const viewer = await import('./renderer/components/viewer.js');
    const store = await import('./renderer/store.js');
    const s = store.getState();
    return s.screen === 'analysis' && s.openId === ${js(W)} && Boolean(viewer.getPrediction(${js(W)})?.geometry)
      && document.querySelector('.viewer-canvas-dynamic')?.width === 600
      && document.querySelector('.run-card')?.classList.contains('is-hidden') === true;
  })()`, 15000);
  check('d5. (FW-9) on the Analysis screen on its decoded original when the import\'s state change lands, the film is handed the bundle\'s stored result in place (its snapshot recorded, no reopen)',
    openDuring?.original === true && openDuring.onStage === true && openDuring.open === true && handed, { openDuring, handed });
  await findTab();
  const after = await studyOf(W);
  const badgeAfter = await text(`${row(W)} .badge`);
  check(`d5. SP-9405 reads the bundle's status (${badgeBefore}), not Failed: the bundle's prediction id, no failure`,
    badgeAfter === badgeBefore && badgeAfter !== 'Failed' && after?.predictionId === 'smoke-d-w' && after?.processingError === null,
    { badgeBefore, badgeAfter, predictionId: after?.predictionId, processingError: after?.processingError });
  check("d5. its sidecar's prediction_id equals its study's predictionId, and no copy is left aside",
    fs.existsSync(sidecarFile) && readJson(sidecarFile).prediction_id === after?.predictionId && !fs.existsSync(`${sidecarFile}.import-backup`),
    { sidecar: fs.existsSync(sidecarFile) ? readJson(sidecarFile).prediction_id : null, backup: fs.existsSync(`${sidecarFile}.import-backup`) });
  check('d5. opened, it shows its film restored from that sidecar (not FILM UNAVAILABLE)', await openFromRow(W), null);
}

// d6. SP-9406: placed by hand and marked reviewed (its record: every level manual), exported with no stored result; here it
// becomes a film whose run failed over an older model result, opened (its prediction snapshot recorded), and whose stored
// result is then gone from disk. Neither side has a model result it can read, so the merge has no base: afterwards the
// film is placed by hand again and RESET TO PREDICTION has nothing to return to. (Final review FW-7: a failed film that
// still holds its earlier result merges over it instead, keeping its levels and its failure; test/bundle.test.js pins it.)
async function noBaseCase() {
  const film = await writeFilm(filmPathD(V), '#878787', 'V');
  await injectSegmented({ id: V, film, predictionId: null });
  await setStore(`{ screen: 'analysis', openId: ${js(V)} }`);
  await until(`(() => { const b = document.querySelector(${js(EDIT_TOOL)}); return Boolean(b) && !b.disabled; })()`, 15000);
  const handPlaced = await ev(`import('./renderer/data/predictions.js').then((m) => m.isHandPlaced(window.__bundle.study(${js(V)})))`);
  const marked = await markReviewedD(V);
  const label = (await studyOf(V))?.labelFile;
  let record = null;
  try { record = readRecord(label); } catch (error) { record = { error: error.message }; }
  check('d6. SP-9406 placed by hand and marked reviewed: its record has every placed level manual, no model',
    handPlaced === true && marked && ['L1', 'L2', 'L4', 'L5', 'S1'].every((code) => record?.levels?.[code]?.state === 'manual'),
    { handPlaced, marked, states: record?.levels ? Object.fromEntries(Object.entries(record.levels).map(([k, l]) => [k, l.state])) : record?.error });
  const exported = await exportOne(V);
  const bundle = exported.bundle;
  const read = bundle ? readBundleFolder(bundle).rows[0] : null;
  check('d6. exported alone with its record and no stored result', Boolean(bundle) && read?.prediction === null && typeof read?.label === 'string', { exported: exported.seen, prediction: read?.prediction });
  if (!bundle) return;

  // Here: an older model result (L4 10 px off), its run failed since, no record and no mark.
  await ev(`import('./renderer/api.js').then(async (api) => { await api.deleteLabelRecord(${js(label)}); return true; })`);
  await injectSegmented({
    id: V, film, predictionId: 'smoke-d-v-old', bodies: { ...BODIES, L4: shiftBody(BODIES.L4, 10) },
    patch: { ...SEEDED_FAILURE_D, qc: { models: { vertebrae: 'smoke-fixture' } } },
  });
  const opened = await openSnapshot(V);
  const snapshot = await ev(`import('./renderer/components/viewer.js').then((m) => Boolean(m.getPrediction(${js(V)})?.geometry))`);
  await ev(`import('./renderer/api.js').then(async (api) => { await api.deletePrediction(${js(V)}); return true; })`);
  const sidecarV = path.join(PREDICTIONS, `${V}.json`);
  check('d6. here SP-9406 is a failed run over an older result, opened on that result (its prediction snapshot recorded), its stored result then gone',
    opened && snapshot && !fs.existsSync(sidecarV), { opened, snapshot, sidecar: fs.existsSync(sidecarV) });

  const offered = await importFrom(bundle);
  check(`d6. importBundleFrom: the prompt reads "${promptText(bundle, { merge: 1 })}"`, offered.prompt === promptText(bundle, { merge: 1 }), offered);
  const toastsV = await confirm();
  check('d6. Import toasts "Imported 0 studies, merged 1, skipped 0"', js(toastsV) === js(['Imported 0 studies, merged 1, skipped 0']), toastsV);
  const after = await studyOf(V);
  const afterHand = await ev(`import('./renderer/data/predictions.js').then((m) => m.isHandPlaced(window.__bundle.study(${js(V)})))`);
  check('d6. SP-9406 is placed by hand again (no prediction id, no models), reviewed, with no failure',
    afterHand === true && after?.predictionId === null && typeof after?.reviewedAt === 'string' && after?.processingError === null,
    { afterHand, predictionId: after?.predictionId, reviewedAt: after?.reviewedAt, processingError: after?.processingError });
  await setStore(`{ screen: 'analysis', openId: ${js(V)} }`);
  await until(`(() => { const b = document.querySelector(${js(EDIT_TOOL)}); return Boolean(b) && !b.disabled; })()`, 15000);
  await viaWiring(`m.enterLevelEditor(${js(V)})`);
  const editing = await until(`window.__bundle.editor()?.studyId === ${js(V)}`, 10000);
  const reset = await ev(`(() => { const b = [...document.querySelectorAll('button.viewer-tool-text')].find((x) => x.textContent === ${js(RESET_TOOL)}); return b ? { disabled: b.disabled } : null; })()`);
  const gone = await ev(`import('./renderer/components/viewer.js').then((m) => m.getPrediction(${js(V)}) === undefined)`);
  check(`d6. in edit mode after the import, ${RESET_TOOL} is disabled: the old snapshot was dropped`, editing && reset?.disabled === true && gone === true, { editing, reset, gone });
  await viaWiring('m.exitNow()');
  await until(`(async () => { const s = (await import('./renderer/store.js')).getState(); return !s.editing && !s.levelEditor; })()`, 5000);
}

// ---------------------------------------------------------------------------
// Phase e: profile E, fresh (P19). With a film open, the import lock taken by setFlagsBusy('import'): the toolbar's
// Re-run, Mark reviewed and Edit wait for the import; once it is released they are back.

async function phaseE() {
  fs.rmSync(FILM_DIR_D, { recursive: true, force: true });
  fs.mkdirSync(FILM_DIR_D, { recursive: true });
  const before = await realIds();
  check(`e. precondition: profile E (${USER_DATA}) is fresh, no real study in the library`, Array.isArray(before) && before.length === 0, before);
  await setStore(`{ ack: true, screen: 'studies', studiesTab: 'find', query: '', paramSelected: [], openId: null, editing: false, levelEditor: null }`);
  await installHelpers();
  const film = await writeFilm(filmPathD(E), '#737373', 'E');
  await injectSegmented({ id: E, film, predictionId: 'smoke-e' });
  check('e. precondition: SP-9407 opens on its film', await openFromRow(E), null);
  const controls = () => ev(`(() => {
    const rerun = document.querySelector(${js(RERUN_TOOL)});
    const review = document.querySelector(${js(REVIEW_BUTTON)});
    const note = document.querySelector('.analysis-review-note');
    return { rerun: rerun ? { disabled: rerun.disabled, title: rerun.title } : null, review: review ? { disabled: review.disabled } : null,
      note: note ? { text: note.textContent, hidden: note.hidden } : null };
  })()`);
  const idle = await controls();
  check('e. idle: the toolbar\'s Re-run is enabled (titled Re-run segmentation) and Mark reviewed is enabled with no note',
    idle.rerun?.disabled === false && idle.rerun.title === 'Re-run segmentation' && idle.review?.disabled === false && idle.note?.hidden === true, idle);
  await ev(`import('./renderer/study-flags.js').then((m) => { m.setFlagsBusy('import'); return true; })`);
  await cdp.settle(150);
  const locked = await controls();
  check(`e. with the import lock held, the toolbar's Re-run is disabled, titled "${WAIT_IMPORT_TITLE}"`, locked.rerun?.disabled === true && locked.rerun.title === WAIT_IMPORT_TITLE, locked);
  check(`e. and Mark reviewed is disabled, its note reading "${WAIT_IMPORT_TITLE}"`, locked.review?.disabled === true && locked.note?.text === WAIT_IMPORT_TITLE && locked.note.hidden === false, locked);
  await clearToasts();
  await ev(`document.querySelector(${js(EDIT_TOOL)})?.click()`);
  const refused = await toastSeen(WAIT_IMPORT, 3000);
  const editing = await ev(`(async () => { const s = (await import('./renderer/store.js')).getState(); return { editing: s.editing, editor: Boolean(s.levelEditor) }; })()`);
  check(`e. and Edit refuses with the toast "${WAIT_IMPORT}", edit mode not entered`, refused && editing.editing === false && editing.editor === false, { toasts: await toasts(), editing });
  // The handlers refuse too, not only the disabled flags: each button clicked with its disabled flag lifted.
  await clearToasts();
  const forced = await ev(`(async () => {
    const store = await import('./renderer/store.js');
    store.setState({ toast: '' });   // Edit's toast was this same sentence: cleared, so the log sees it again
    const review = document.querySelector(${js(REVIEW_BUTTON)});
    review.disabled = false;
    review.click();
    const rerun = document.querySelector(${js(RERUN_TOOL)});
    rerun.disabled = false;
    rerun.click();
    await new Promise((r) => setTimeout(r, 300));
    const s = store.getState();
    const study = s.studies.find((x) => x.id === ${js(E)});
    return { reviewedAt: study?.reviewedAt ?? null, labelFile: study?.labelFile ?? null, running: s.running, batch: s.batch };
  })()`);
  const forcedToasts = await toasts();
  check(`e. forced past their disabled flags, Mark reviewed leaves the film unreviewed with no record, and Re-run starts no run and toasts "${WAIT_IMPORT}"`,
    forced.reviewedAt === null && forced.labelFile === null && forced.running === null && forced.batch === null && js(forcedToasts) === js([WAIT_IMPORT]),
    { forced, toasts: forcedToasts });
  await ev(`import('./renderer/study-flags.js').then((m) => { m.setFlagsBusy(null); return true; })`);
  await cdp.settle(150);
  const released = await controls();
  check('e. once the lock is released the toolbar\'s Re-run and Mark reviewed are enabled again, the note hidden',
    released.rerun?.disabled === false && released.rerun.title === 'Re-run segmentation' && released.review?.disabled === false && released.note?.hidden === true, released);
}

// ---------------------------------------------------------------------------
// Cleanup (ruling S34). Every phase resets the store keys it touched and drops its helper.

const RESET = `{ editing: false, levelEditor: null, selection: null, screen: 'studies', studiesTab: 'find', openId: null, query: '', paramSelected: [] }`;

// Removes, in the running app, the real studies whose film is one of ours: their stashed editor, their sidecar, their
// label record and the record itself. Returns what it removed.
async function removeOurStudies() {
  return ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const wiring = await import('./renderer/level-editor.js');
    const names = ${js(OUR_FILES)};
    const ours = store.getState().studies.filter((s) => s.source === 'real' && names.includes(s.fileName));
    const ids = ours.map((s) => s.id);
    const labels = ours.map((s) => s.labelFile).filter((name) => typeof name === 'string' && name !== '');
    store.setState(${RESET});
    for (const id of ids) { wiring.forgetLevelEditor(id); try { await api.deletePrediction(id); } catch (_e) {} }
    for (const name of labels) { try { await api.deleteLabelRecord(name); } catch (_e) {} }
    store.setState((st) => ({ studies: st.studies.filter((x) => !ids.includes(x.id)) }));
    return { ids, labels };
  })()`);
}

// (2026-12-12) Phases d and e: removes, in the running app, the studies under `ids` (their editor, prediction snapshot,
// cached film, sidecar and label record) and the studies themselves. Returns what it removed.
async function removeStudiesById(ids) {
  return ev(`(async () => {
    const store = await import('./renderer/store.js');
    const api = await import('./renderer/api.js');
    const wiring = await import('./renderer/level-editor.js');
    const viewer = await import('./renderer/components/viewer.js');
    const analysis = await import('./renderer/screens/analysis.js');
    const flags = await import('./renderer/study-flags.js');
    const ids = ${js(ids)};
    if (store.getState().flagsBusy === 'import') flags.setFlagsBusy(null);
    const ours = store.getState().studies.filter((s) => ids.includes(s.id));
    const labels = ours.map((s) => s.labelFile).filter((name) => typeof name === 'string' && name !== '');
    store.setState(${RESET});
    for (const id of ids) {
      wiring.forgetLevelEditor(id); viewer.forgetPrediction(id); analysis.releaseStudy(id);
      try { await api.deletePrediction(id); } catch (_e) {}
    }
    for (const name of labels) { try { await api.deleteLabelRecord(name); } catch (_e) {} }
    store.setState((st) => ({ studies: st.studies.filter((x) => !ids.includes(x.id)) }));
    return { ids, labels };
  })()`);
}

const dropHelpers = () => ev('(() => { if (window.__bundle?.unsub) window.__bundle.unsub(); delete window.__bundle; return true; })()');

async function cleanup() {
  if (PHASE === 'a') {
    // Everything stays for phases b and c: the studies, the sidecar, the record, the films and the bundle.
    await ev(`import('./renderer/level-editor.js').then((m) => { m.forgetLevelEditor(${js(SEG)}); return true; })`);
    await setStore(RESET);
  } else if (PHASE === 'b') {
    // B's studies, sidecars and records go; B's bundle and its path file stay for phase c.
    const removed = await removeOurStudies();
    for (const id of removed?.ids ?? []) fs.rmSync(path.join(PREDICTIONS, `${id}.json`), { force: true });
    for (const name of removed?.labels ?? []) fs.rmSync(path.join(LABELS, name), { force: true });
  } else if (PHASE === 'c') {
    // A's studies, sidecars and records, the films, both bundles and both path files.
    const removed = await removeOurStudies();
    for (const id of [SEG, UNSEG, ...(removed?.ids ?? [])]) fs.rmSync(path.join(PREDICTIONS, `${id}.json`), { force: true });
    for (const name of [SEG_RECORD, ...(removed?.labels ?? [])]) fs.rmSync(path.join(LABELS, name), { force: true });
    for (const folder of [FILM_DIR, OUT_A, OUT_B]) fs.rmSync(folder, { recursive: true, force: true });
    for (const file of [PATH_A, PATH_B]) fs.rmSync(file, { force: true });
  } else if (PHASE === 'd' || PHASE === 'e') {
    // The phase's own studies, their sidecars (and any copy an import left aside), their records, films and bundles.
    const ids = PHASE === 'd' ? D_IDS : [E];
    const removed = await removeStudiesById(ids);
    for (const id of ids) {
      for (const file of [`${id}.json`, `${id}.json.import-backup`]) fs.rmSync(path.join(PREDICTIONS, file), { force: true });
    }
    const stems = ids.map((id) => path.parse(D_FILES[id]).name);
    const records = fs.existsSync(LABELS) ? fs.readdirSync(LABELS).filter((name) => stems.some((stem) => name.startsWith(stem))) : [];
    for (const name of [...(removed?.labels ?? []), ...records]) fs.rmSync(path.join(LABELS, name), { force: true });
    for (const folder of [FILM_DIR_D, OUT_D]) fs.rmSync(folder, { recursive: true, force: true });
  }
  await dropHelpers();
}

// ---------------------------------------------------------------------------

let crashed = null;
try {
  if (!['a', 'b', 'c', 'd', 'e'].includes(PHASE)) throw new Error(`SMOKE_PHASE must be a, b, c, d or e, not ${PHASE}`);
  await until(`document.querySelector('#app')?.childElementCount > 0`, 30000);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.bringToFront');
  if (PHASE === 'a') await phaseA();
  else if (PHASE === 'b') await phaseB();
  else if (PHASE === 'c') await phaseC();
  else if (PHASE === 'd') await phaseD();
  else await phaseE();
} catch (error) {
  crashed = error;
  check('the suite ran to the end without throwing', false, String(error?.stack ?? error));
} finally {
  try {
    await cleanup();
  } catch (error) {
    check(`phase ${PHASE}'s cleanup ran`, false, String(error?.stack ?? error));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  check('no console errors or exceptions during the run', cdp.errors.length === 0, cdp.errors);
  cdp.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} checks passed (phase ${PHASE})`);
process.exit(failed || crashed ? 1 : 0);
