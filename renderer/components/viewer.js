import { segmentalValues } from '../data/segmental.js';
import { globalSvaMeasurements } from '../data/global-sva.js';
import { cervicalMeasurements, studyRegion, regionRunReason } from '../data/cervical.js';
import { el } from '../dom.js';
import { getState, setState } from '../store.js';
import { measure } from '../api.js';
import { showToast } from './toast.js';
import {
  createLayeredCanvases, sizeCanvases, drawStaticLayer, drawDynamicLayer, constructionLabel, colorFor, overlayCanvasFor, MASK_LEVELS,
} from '../viewer/canvas.js';
import { clientToImage } from '../viewer/geometry.js';
import { MARKS, EMPTY_MARKS, normalizeMarks, neckBox, s1Frame, addMarkPoint, marksSummary } from '../data/crop-marks.js';
import {
  zoomIn, zoomOut, zoomAbout, isChordHeld, isDoubleClick, exceedsSlop, vertebraAt, arrowKeyDelta,
} from '../viewer/interactions.js';
import { createMeasureQueue } from '../viewer/measure-queue.js';
import { isQueued, WAIT_FOR_BATCH, WAIT_FOR_RUN } from '../data/batch.js';
import { inferenceView, unsupportedViewReason } from '../data/inference-view.js';
import { progressTitle, progressDetail } from '../data/processing.js';
import { cancelProcessing } from '../processing.js';
import { kindOf, rowName, placementSteps, placingLabel, placingHelp, canFinishPlacing } from '../data/levels.js';
import { levelHandles, hitTestLevelHandles, moveHandle, nudgeHandle, nextLevelHandle, handleAt, handleRadiusImagePx, selectedLevelChips, aimedStep } from '../viewer/level-handles.js';
import { plateAnteriorSide, plateAt, plateOffset, movePlate, resetPlate } from '../viewer/level-labels.js';
import { dragWindow, windowText } from '../viewer/window-level.js';
import {
  enterLevelEditor, requestExit, keepEditing, placePoint, undoPlacedPoint, restorePlacing, selectPlacingStep, cancelPlace,
  aimHandle, cancelAim, placeAimedPoint, resumePlace, removeFocusedPart,
  fitPlacing, setFocusedHandle, selectLevelRow, commitHandleMove, resetLevelsToModel, hasStashedEditor,
} from '../level-editor.js';
import { REVIEW_IMPORTING } from '../data/status.js';
// (2026-10-11, gate feedback G3 and G4; plan D15-D17) The window / level belongs to the view, in every mode.
import { windowFor, openWindowPanel, ensureWindowLoaded, closeWindowPanel, setWindow, resetWindow } from '../film-window.js';

// Icons lifted verbatim from design-reference/template.html's Study Analysis toolbar.
// Same inline-SVG-through-innerHTML pattern plan 02 uses in components/sidebar.js and
// screens/landing.js. They replace the placeholder glyphs an earlier draft used, which
// also made every tooltip read as the glyph itself.
const SVG_OPEN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">';
const ICONS = {
  zoomOut: `${SVG_OPEN}<circle cx="11" cy="11" r="7"></circle><path d="M8 11 H14"></path><path d="M16.5 16.5 L21 21"></path></svg>`,
  zoomIn: `${SVG_OPEN}<circle cx="11" cy="11" r="7"></circle><path d="M8 11 H14"></path><path d="M11 8 V14"></path><path d="M16.5 16.5 L21 21"></path></svg>`,
  fit: `${SVG_OPEN}<path d="M9 4 H5 V8"></path><path d="M15 4 H19 V8"></path><path d="M9 20 H5 V16"></path><path d="M15 20 H19 V16"></path></svg>`,
  pan: `${SVG_OPEN}<path d="M12 3 V21"></path><path d="M3 12 H21"></path><path d="M9.5 5.5 L12 3 L14.5 5.5"></path><path d="M9.5 18.5 L12 21 L14.5 18.5"></path><path d="M5.5 9.5 L3 12 L5.5 14.5"></path><path d="M18.5 9.5 L21 12 L18.5 14.5"></path></svg>`,
  // (2026-10-10, level editor) The level-editor prototype's window / level glyph (docs/design/level-editor/
  // prototype/Main.dc.html): a circle with a vertical bar and three ticks.
  windowLevel: `${SVG_OPEN}<circle cx="12" cy="12" r="9"></circle><path d="M12 3 V21"></path><path d="M12 8 H17"></path><path d="M12 12 H18.5"></path><path d="M12 16 H17"></path></svg>`,
  // (2026-11-12) Mark crops: two crop corners.
  crop: `${SVG_OPEN}<path d="M6 2 V18 H22"></path><path d="M2 6 H18 V22"></path></svg>`,
  overlays: `${SVG_OPEN}<path d="M12 3 L21 8 L12 13 L3 8 Z"></path><path d="M3 14 L12 19 L21 14"></path></svg>`,
  edit: `${SVG_OPEN}<path d="M12 20 H21"></path><path d="M16.5 3.5 a2.1 2.1 0 0 1 3 3 L7 19 L3 20 L4 16 Z"></path></svg>`,
  rerun: `${SVG_OPEN}<path d="M21 4 V10 H15"></path><path d="M3 20 V14 H9"></path><path d="M20.5 9.5 A8 8 0 0 0 5.6 6.6 L3 9"></path><path d="M3.5 14.5 A8 8 0 0 0 18.4 17.4 L21 15"></path></svg>`,
};

const MEASURE_DEBOUNCE_MS = 150;

// The edit bar's copy while no placement is running (handoff §3, §6).
const EDIT_LABEL = 'EDITING SEGMENTATION';
const WINDOW_LABEL = 'WINDOW / LEVEL';
const WINDOW_PAUSED_LABEL = 'WINDOW / LEVEL \u00B7 PLACING PAUSED';
const WINDOW_HELP = 'Drag on the film: left\u2013right sets width, up\u2013down sets level. Press Done to go back to editing.';
// (Gate feedback G4, D16 and D17) The toolbar button's tooltip; its accessible name stays 'Window / level'.
const WINDOW_TOOL_TITLE = 'Window / level \u2014 or right-drag on the film; double right-click resets';
// A right-button drag on a film whose original cannot be decoded (ruling R31); the reason follows.
const WINDOW_UNAVAILABLE = 'Window / level is unavailable. ';
// The panel's hint outside edit mode, where no edit bar carries WINDOW_HELP.
const WINDOW_PANEL_HINT = 'Drag on the film: left\u2013right sets width, up\u2013down sets level. With the panel closed, right-drag; double right-click resets.';
const IDLE_HELP = 'Select a level in the panel to adjust it, or place one the model missed.';

// Keyboard: in edit mode only text entry keeps its keys (a checkbox or a slider still lets Escape and Tab
// through), and Tab stays ordinary focus movement inside the stage's own controls and the levels panel.
const TEXT_ENTRY = 'input:not([type="checkbox"]):not([type="range"]), select, textarea, [contenteditable="true"]';
const OWN_TAB_ORDER = '.viewer-editbar, .viewer-wl, .level-editor, .analysis-level-host';

// ---------------------------------------------------------------------------
// Transient interaction state. Module scope, NOT the store, per the architecture
// contract's viewer/interactions.js section: only committed geometry reaches the store.
//
// One `drag` for every kind of gesture -- pan, a level's handle, the window / level drag, the
// construction label, a level's label plate -- so two gestures can never be live at once and there is one place to
// look for what the pointer is doing. detach() resets all of it.
let drag = null;           // {kind:'pan'} | {kind:'levelHandle'} | {kind:'window'} | {kind:'label'} | {kind:'plate'} (each with more) | null
let suppressClick = false; // a pointerdown that started a gesture eats the click that follows it
// (Gate feedback G4, D17) The last right-button press that could begin a double right-click, as isDoubleClick reads
// it ({time, clientX, clientY, button}), or null. A chord forgets it: its right press was never a click.
let lastRightPress = null;
// Which pointer placed the newest placement point, so a chord that starts as a LEFT press while placing can
// take that point back: the press lands as a placement click before the second button makes it a chord.
// placePrior and placePressed are the editor's placing from before that press and the one it left; the take-back
// puts placePrior back (restorePlacing), so a press that re-placed a point returns the point to where it was.
let placePointer = null;
let placePrior = null;
let placePressed = null;

// Forgets the placement press: wherever a gesture ends or a new one begins.
function forgetPlacePress() {
  placePointer = null;
  placePrior = null;
  placePressed = null;
}

// Where the user has dragged each construction's label, in image pixels, for the open study.
let labelOffsets = new Map(); // construction key ('L3', 'PI', ...) -> {dx, dy}
let labelStudyId = null;

// (2026-10-13, gate feedback G7; plan D20, ruling R44) The level editor's label plates as the last redraw drew them,
// `[{code, x, y, width, height}]` in image pixels after their drag offsets (drawLevelEditor's return value); empty
// outside edit mode and without a film. What a press is hit-tested against, so the text is never measured twice.
let lastPlates = [];
// The last left press that started a plate drag ({time, clientX, clientY, button, code}), as isDoubleClick reads it:
// a second press on the same plate within its limits resets the plate instead of dragging it. Any other press, a
// chord and detach() forget it.
let lastPlatePress = null;

/**
 * The label plates the last redraw drew, in image pixels (see `lastPlates`). Read by the stage's own hit test and by
 * tools/smoke/smoke-levels.mjs, which checks where they sit; nothing else.
 * @returns {{code: string, x: number, y: number, width: number, height: number}[]}
 */
export function drawnPlates() {
  return lastPlates;
}

const measureQueue = createMeasureQueue({ measure, getState, setState, showToast, debounceMs: MEASURE_DEBOUNCE_MS });
// The level editor's projection reaches the store through here (renderer/level-editor.js, wired by
// screens/analysis.js): previewed as a draft, re-measured, then written to the study record. (The final review of
// round 2, I1) `replaceMeasured` too, for the screen's clearResult: a film placed by hand and emptied again orphans
// whatever /measure it has pending or in flight before its result is taken away.
export const { commitGeometry, replaceMeasured } = measureQueue;

// ---------------------------------------------------------------------------
// The raw /predict output per study: the target of RESET TO PREDICTION. Kept off the Study
// record (plan 05 persists and validates that record) and keyed by id, so a reset always
// returns to THIS study's own prediction, however many studies were opened in between.
const predictions = new Map();

export function recordPrediction(studyId, { measurements, geometry, qc }, measuredGeometry = geometry) {
  // A sidecar read back from disk is the one caller that can hand this an object missing
  // either half. structuredClone(undefined) stores undefined, and `predictions.has(id)` then
  // enables RESET TO PREDICTION over a snapshot that has nothing to reset to. No snapshot is
  // recorded, and nothing else is touched: the study keeps whatever it already had, and the
  // button stays disabled, which is what "there is no prediction to return to" looks like.
  if (measurements == null || geometry == null) return;
  const snapshot = { measurements: structuredClone(measurements), geometry: structuredClone(geometry), qc: structuredClone(qc ?? null) };
  predictions.set(studyId, snapshot);
  // A correction still pending or in flight belongs to the geometry this prediction just
  // replaced; only THIS study's is dropped. `measuredGeometry` is the geometry the study's
  // CURRENT measurements describe. It is the prediction's own for a fresh run; for a corrected
  // study restored from disk it is the stored geometry, so a failed /measure restores the
  // correction, never the prediction.
  measureQueue.replaceMeasured(studyId, measuredGeometry);
}

// (2026-10-10, level editor) The model's own output for a study, {measurements, geometry, qc}, or
// undefined: what the level editor compares each level against (renderer/level-editor.js).
export function getPrediction(studyId) {
  return predictions.get(studyId);
}

// The inverse of recordPrediction, for a deleted study. Drop its snapshot so RESET TO
// PREDICTION cannot write the deleted study's numbers onto a record that later reuses the
// id, and orphan any correction of it still pending or in flight so a late /measure
// response cannot land on that reused id either (HANDOFF plan-04 item 3).
export function forgetPrediction(studyId) {
  predictions.delete(studyId);
  measureQueue.replaceMeasured(studyId, null);
}

// Real <button>s, not <div>s: the toolbar has to be keyboard-reachable and
// screen-reader-nameable, and `title` has to be a sentence rather than the icon.
function toolButton(label, icon, onClick, props = {}) {
  return el('button', {
    type: 'button',
    class: 'viewer-tool',
    title: label,
    'aria-label': label,
    onClick,
    innerHTML: icon,
    ...props,
  });
}

// Text variant for the edit bar. Chivo Mono eyebrow, same 30px row as the icons.
function textButton(label, onClick, props = {}) {
  return el('button', { type: 'button', class: 'viewer-tool viewer-tool-text', onClick, ...props }, label);
}

// Writes only on a change: these run on every store notification, pan frames included.
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function footerText(study) {
  // `study.pt` is the demo-set PATIENT label. It is not the PT pelvic-tilt measurement,
  // which lives at study.measurements.PT. Do not "fix" this to a number.
  const patient = study.pt ?? '\u2014';
  const sex = study.sex ?? '\u2014';
  const age = study.age ?? '\u2014';
  return `${study.id} \u00B7 ${patient} \u00B7 ${sex} \u00B7 ${age} \u2014 NOT FOR CLINICAL USE`;
}

// Redraw gating compares by REFERENCE, not by JSON.stringify: the dynamic key contains
// study.geometry, and stringifying a full geometry object on every pointermove frame is
// exactly the per-frame cost the layered design exists to avoid. Reference equality holds
// because nothing mutates the store's geometry or the level editor in place: /predict and
// /measure replace the geometry wholesale, every level-editor action builds a new editor
// (renderer/level-editor.js), and a handle drag works on a copy until its release.
function sameKey(a, b) {
  return a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

function currentStudy() {
  const state = getState();
  const study = state.studies.find((s) => s.id === state.openId) ?? null;
  const draft = state.measurementDrafts?.[state.openId];
  return study && draft ? { ...study, geometry: draft } : study;
}

// (2026-10-10) The level editor of the study on the stage while editing, else null.
function editorFor(state, study) {
  const editor = state.levelEditor;
  return state.editing && editor && study && editor.studyId === study.id ? editor : null;
}

// The edit bar's help line (handoff §3; the prototype's renderVals): the W/L instruction, the placement step,
// the selected placed level, or the idle prompt.
function editHelpText(editor, windowOpen) {
  if (!editor) return '';
  if (windowOpen) return WINDOW_HELP;
  if (editor.placing) return placingHelp(editor) ?? '';
  // (2026-10-21) An armed point: the click it waits for, and the way out.
  const aimed = aimedStep(editor);
  if (aimed) return `${aimed.help} Escape keeps the point where it is.`;
  const code = editor.selected;
  const entry = code ? editor.levels[code] : null;
  if (!entry?.visible || !entry.geometry) return IDLE_HELP;
  const name = rowName(code).replace('Head', 'Femoral head');
  // (2026-10-20) The level's points are listed as chips beside this line: one can be picked there and nudged.
  return kindOf(code) === 'circle'
    ? `${name} selected \u2014 drag a rim point to refit it, or pick one and nudge it with the arrow keys.`
    : `${name} selected \u2014 drag a handle to adjust it, or pick a point and nudge it with the arrow keys.`;
}

export function mountViewer(container) {
  const stage = el('div', { class: 'viewer-stage' });
  const host = el('div', { class: 'viewer-host' });
  const { staticCanvas, dynamicCanvas, staticCtx, dynamicCtx } = createLayeredCanvases(host);
  // createLayeredCanvases already appended both canvases to `host`. Do not append again.

  // The selected construction's label is a DOM chip INSIDE the transformed host, so the
  // host's own translate/scale pans and zooms it with the film, it may sit in the black
  // space around the film, and it drags by itself. Positioned in host coordinates at zoom 1.
  const labelChip = el('div', { class: 'viewer-label is-hidden', 'aria-hidden': 'true' });
  host.append(labelChip);

  // The study chip; once the film is decoded for window / level it also reads the window, in every mode (handoff §3;
  // gate feedback G3, D15).
  const chipId = el('div', { class: 'viewer-chip-id' });
  const chipDivider = el('span', { class: 'viewer-chip-divider is-hidden', 'aria-hidden': 'true' });
  const chipWindow = el('span', { class: 'viewer-chip-window is-hidden' });
  const chip = el('div', { class: 'viewer-chip' }, chipId, chipDivider, chipWindow);

  const zoomLabel = el('div', { class: 'viewer-zoom' }, '100%');
  const panButton = toolButton('Pan', ICONS.pan, () => setState((s) => ({ panMode: !s.panMode })), { 'aria-pressed': 'false' });
  // (Gate feedback G3, D15) Shown in every mode; disabled for a demo study and while there is no film (updateWindow).
  // Opens and closes the window / level panel. The tooltip names the right-button shortcuts (D16, D17).
  const windowButton = toolButton('Window / level', ICONS.windowLevel, () => {
    if (windowFor(getState(), currentStudy())?.open) closeWindowPanel();
    else openWindowPanel();
  }, { 'aria-pressed': 'false', title: WINDOW_TOOL_TITLE });
  const overlayButton = toolButton('Toggle segmentation overlay', ICONS.overlays, () => setState((s) => ({ overlays: !s.overlays })), { 'aria-pressed': 'false' });
  const editButton = toolButton('Edit segmentation', ICONS.edit, () => {
    // Entering edit mode drops the pan toggle (renderer/level-editor.js enterLevelEditor): with it on, a
    // primary-button drag pans and the handle press underneath never happens. Panning is not taken away --
    // the middle button and the left+right chord both still pan in every mode, edit included.
    //
    // ONE-WAY on purpose. Pressing Pan while already editing must keep pan winning: that is a
    // signed-off behaviour asserted by tools/smoke/smoke-gate1.mjs and stated in the gesture
    // comment on handlePointerDown. Leaving edit mode does not restore the toggle.
    const state = getState();
    if (state.editing) requestExit();
    else if (state.openId) { if (state.cropMarks) setState({ cropMarks: null }); enterLevelEditor(state.openId); }
  }, { 'aria-pressed': 'false', disabled: true });
  let runHandler = null;
  // (2026-11-12) Mark crops: click S1's superior corners and/or C2's top and C7's bottom, and the film is segmented
  // again with crops framed from those marks instead of the region detector's boxes (renderer/data/crop-marks.js).
  let marksHandler = null;
  const markButton = toolButton('Mark crops', ICONS.crop, () => toggleMarks(), { 'aria-pressed': 'false', disabled: true,
    title: 'Mark crops \u2014 place S1 or C2\u2013C7 so the models read the crop you mean' });
  const rerunButton = toolButton('Re-run segmentation', ICONS.rerun, () => { if (runHandler) runHandler(); }, { disabled: true });
  const fillSlider = el('input', {
    type: 'range',
    min: '0',
    max: '100',
    value: String(getState().overlayOpacity),
    class: 'viewer-fill-slider',
    'aria-label': 'Segmentation overlay opacity',
    onInput: (e) => setState({ overlayOpacity: Number(e.target.value) }),
  });

  const toolbar = el('div', { class: 'viewer-toolbar' },
    toolButton('Zoom out', ICONS.zoomOut, () => setState((s) => ({ zoom: zoomOut(s.zoom) }))),
    zoomLabel,
    toolButton('Zoom in', ICONS.zoomIn, () => setState((s) => ({ zoom: zoomIn(s.zoom) }))),
    toolButton('Fit to view', ICONS.fit, () => setState({ zoom: 1, panX: 0, panY: 0 })),
    el('div', { class: 'viewer-divider' }),
    panButton,
    windowButton,
    overlayButton,
    el('div', { class: 'viewer-divider' }),
    el('div', { class: 'viewer-fill' },
      el('div', { class: 'viewer-fill-label' }, 'FILL'),
      fillSlider),
    el('div', { class: 'viewer-divider' }),
    markButton,
    editButton,
    rerunButton);

  // The edit bar (handoff §3): the label, the help line, then -- while placing, and not while the window
  // / level panel is open -- the step chips, FIT (femoral heads), FINISH (a body or C2 with a whole part; 2026-10-22,
  // the final review, M5), UNDO and CANCEL; then RESET TO PREDICTION
  // (D14) and DONE, always. (2026-10-20) With no placement in progress the same chip row lists the selected
  // placed level's points instead (selectedLevelChips), so a level the model found reads like one placed by hand.
  const editLabel = el('div', { class: 'viewer-editbar-label' }, EDIT_LABEL);
  const editHelp = el('div', { class: 'viewer-edit-help' });
  const steps = el('div', { class: 'viewer-steps is-hidden' });
  const fitButton = textButton('FIT', () => fitPlacing(imageSize()), { 'aria-label': 'Fit the circle to the rim points', class: 'viewer-tool viewer-tool-text is-active is-hidden' });
  // (2026-10-21, partial endplates, spec §4) FINISH: a body or C2 placement ends with the points placed (a whole
  // endplate, or C2's one part); the rest are not on this film. Shown only while a body or C2 is being placed.
  const finishButton = textButton('FINISH', () => fitPlacing(imageSize()), {
    'aria-label': 'Finish with the points placed; the rest are not on this film',
    title: 'Finish with the points placed; the rest are not on this film',
    class: 'viewer-tool viewer-tool-text is-active is-hidden',
  });
  const undoButton = textButton('UNDO', () => undoPlacedPoint(), { class: 'viewer-tool viewer-tool-text is-hidden' });
  const placeCancelButton = textButton('CANCEL', () => cancelPlace(), { class: 'viewer-tool viewer-tool-text is-hidden' });
  const placeDivider = el('div', { class: 'viewer-divider is-hidden' });
  const resetButton = textButton('RESET TO PREDICTION', () => resetToPrediction(), { disabled: true });
  const doneButton = textButton('DONE', () => requestExit());
  const editBar = el('div', { class: 'viewer-editbar is-hidden' },
    editLabel,
    editHelp,
    steps,
    fitButton,
    finishButton,
    undoButton,
    placeCancelButton,
    placeDivider,
    resetButton,
    doneButton);

  // The window / level panel (handoff §3, §6): display only. The slider bounds are the film's own
  // (window-level.js windowRange); the note says why there is nothing to window. (2026-10-11, gate feedback G3, D15)
  // In every mode: it reads and writes the view's window (renderer/film-window.js), never the level editor.
  const wlWidth = el('input', {
    type: 'range', class: 'viewer-wl-slider', min: '64', max: '256', step: '1', 'aria-label': 'Window width', disabled: true,
    onInput: (e) => setWindow({ width: Number(e.target.value), level: windowFor(getState(), currentStudy())?.level }),
  });
  const wlLevel = el('input', {
    type: 'range', class: 'viewer-wl-slider', min: '0', max: '255', step: '1', 'aria-label': 'Window level', disabled: true,
    onInput: (e) => setWindow({ width: windowFor(getState(), currentStudy())?.width, level: Number(e.target.value) }),
  });
  const wlWidthValue = el('span', { class: 'viewer-wl-value' }, '\u2014');
  const wlLevelValue = el('span', { class: 'viewer-wl-value' }, '\u2014');
  // (Gate feedback G3) Outside edit mode no edit bar carries WINDOW_HELP, so the panel says it, with the shortcuts.
  const wlHint = el('p', { class: 'viewer-wl-copy viewer-wl-hint is-hidden' }, WINDOW_PANEL_HINT);
  const wlNote = el('p', { class: 'viewer-wl-note is-hidden' });
  const wlPanel = el('div', { class: 'viewer-wl is-hidden', role: 'group', 'aria-label': 'Window and level' },
    el('div', { class: 'viewer-wl-head' },
      el('span', { class: 'viewer-wl-title' }, WINDOW_LABEL),
      textButton('RESET', () => resetWindow(), { title: "Reset to the file's default window", 'aria-label': "Reset to the file's default window" }),
      textButton('DONE', () => closeWindowPanel())),
    el('label', { class: 'viewer-wl-row' }, el('span', { class: 'viewer-wl-label' }, 'WIDTH'), wlWidth, wlWidthValue),
    el('label', { class: 'viewer-wl-row' }, el('span', { class: 'viewer-wl-label' }, 'LEVEL'), wlLevel, wlLevelValue),
    wlHint,
    el('p', { class: 'viewer-wl-copy' }, "Display only. Measurements and the label record don't change."),
    wlNote);

  const markHelp = el('div', { class: 'viewer-edit-help' });
  const markChips = el('div', { class: 'viewer-steps' });
  const markRun = textButton('RUN WITH MARKS', () => runMarks(), { class: 'viewer-tool viewer-tool-text is-active' });
  const markBar = el('div', { class: 'viewer-editbar viewer-markbar is-hidden', role: 'group', 'aria-label': 'Mark crops' },
    el('div', { class: 'viewer-editbar-label' }, 'MARK CROPS'),
    markHelp,
    markChips,
    textButton('CLEAR', () => updateMarks((m) => ({ ...m, marks: { ...EMPTY_MARKS }, target: 's1' }))),
    el('div', { class: 'viewer-divider' }),
    textButton('CANCEL', () => setState({ cropMarks: null })),
    markRun);

  const footer = el('div', { class: 'viewer-footer' });

  // Stages and counts come from the backend; elapsed time is not a percentage.
  const runEyebrow = el('div', { class: 'run-eyebrow' });
  const runTitle = el('div', { class: 'run-title' });
  const runBody = el('div', { class: 'run-body' });
  const runSpinner = el('div', { class: 'run-spinner is-hidden' });
  const runButton = el('button', { type: 'button', class: 'run-button' }, 'Run segmentation');
  const cancelButton = el('button', { type: 'button', class: 'run-button is-hidden', onClick: cancelProcessing }, 'Cancel processing');
  const runCard = el('div', { class: 'run-card is-hidden' },
    el('div', { class: 'run-card-inner' }, runEyebrow, runTitle, runBody, runSpinner, runButton, cancelButton));

  stage.append(host, chip, toolbar, editBar, markBar, wlPanel, footer, runCard);
  container.append(stage);

  let currentImages = null;
  // (2026-10-22, round 2, Task 17: the owner's report) The overlay filtered to the levels the study holds, cached by
  // that level set beside currentImages; the cached images object is never changed.
  let levelOverlay = { levelsKey: null, canvas: null };
  let lastStatic = null;
  let lastDynamic = null;
  let lastSteps = null;

  // 'loading' | 'missing' | null -- what this mount knows about the film for the open study.
  // A study restored from disk has numbers before it has bitmaps; screens/analysis.js drives
  // this while it reads the prediction sidecar. Closure state, not the store: it describes
  // this mount's progress, not the Study record, and plan 05 persists that record.
  let filmStatus = null;

  // Image pixels per CSS pixel at the current fit and zoom. Read from layout, so it is
  // right after a zoom, a resize or a sidebar collapse without anything having to say so.
  function pixelRatio() {
    const rect = dynamicCanvas.getBoundingClientRect();
    return rect.width > 0 ? dynamicCanvas.width / rect.width : 1;
  }

  // The stored image's size, which every placement click and handle point is clamped to.
  // The Mark crops state for the study on the stage, or null.
  function marksFor(state, study) {
    return state.cropMarks && study && state.cropMarks.studyId === study.id ? state.cropMarks : null;
  }
  function updateMarks(change) {
    const live = getState();
    const marking = marksFor(live, currentStudy());
    if (marking) setState({ cropMarks: change(marking) });
  }
  function toggleMarks() {
    const live = getState();
    const study = currentStudy();
    if (!study) return;
    if (marksFor(live, study)) { setState({ cropMarks: null }); return; }
    const saved = normalizeMarks(study.regionHints);
    // Start on S1 unless the film is already marked there; a cervical film starts on the neck.
    const target = studyRegion(study) === 'cervical' || saved?.s1 ? 'neck' : 's1';
    setState({ cropMarks: { studyId: study.id, target, marks: { s1: saved?.s1 ?? null, neck: saved?.neck ?? null } },
      selectedLevel: null });
  }
  function runMarks() {
    const marking = marksFor(getState(), currentStudy());
    const marks = marking && normalizeMarks(marking.marks);
    if (!marks || !marksHandler) return;
    setState({ cropMarks: null });
    marksHandler(marks);
  }
  // The crops the last run read (dashed), each mark's points and the crop it will give (solid).
  function drawMarks(marking, study) {
    const pr = pixelRatio();
    const { width, height } = imageSize();
    const ctx = dynamicCtx;
    ctx.save();
    const framing = study?.qc?.framing ?? {};
    ctx.setLineDash([8 * pr, 6 * pr]);
    ctx.lineWidth = 1.5 * pr;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    for (const box of [framing.cervical_window, framing.lumbar_window, framing.window]) {
      if (Array.isArray(box) && box.length === 4) ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    }
    ctx.setLineDash([]);
    const accent = '#E0703F';
    for (const [name, points] of Object.entries(marking.marks)) {
      if (!points?.length) continue;
      ctx.strokeStyle = accent;
      ctx.fillStyle = accent;
      ctx.lineWidth = 2 * pr;
      if (points.length === 2) {
        ctx.beginPath(); ctx.moveTo(...points[0]); ctx.lineTo(...points[1]); ctx.stroke();
        const box = name === 's1' ? s1Frame(points, width, height) : neckBox(points, width, height);
        if (box) ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
      for (const point of points) { ctx.beginPath(); ctx.arc(point[0], point[1], 5 * pr, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.restore();
  }
  function updateMarkBar(state, study, busy) {
    const marking = marksFor(state, study);
    markBar.classList.toggle('is-hidden', !marking);
    stage.classList.toggle('is-marking', Boolean(marking));
    markButton.setAttribute('aria-pressed', String(Boolean(marking)));
    markButton.classList.toggle('is-active', Boolean(marking));
    markButton.disabled = busy || state.editing || Boolean(state.batch) || study.source !== 'real' || filmStatus !== null
      || !currentImages;
    if (!marking) return;
    const summary = marksSummary(marking.marks);
    setText(markHelp, marking.target ? MARKS[marking.target].help
      : summary ? `Run to segment again with the ${summary}.` : 'Choose S1 or C2\u2013C7, then click on the film.');
    markChips.replaceChildren(...Object.entries(MARKS).map(([name, { label }]) => {
      const count = marking.marks[name]?.length ?? 0;
      return el('button', {
        type: 'button', class: `viewer-step${count === 2 ? ' is-done' : ''}${marking.target === name ? ' is-current' : ''}`,
        'aria-pressed': String(marking.target === name), 'data-mark': name, disabled: busy,
        title: count === 2 ? `Place ${label} again` : `Place ${label}`,
        onClick: () => updateMarks((m) => ({ ...m, target: name, marks: { ...m.marks, [name]: m.marks[name]?.length === 2 ? null : m.marks[name] } })),
      }, `${label} ${count}/2`);
    }));
    markRun.disabled = busy || Boolean(state.running) || Boolean(state.batch) || !normalizeMarks(marking.marks);
  }

  function imageSize() {
    return { width: dynamicCanvas.width, height: dynamicCanvas.height };
  }

  function clampToImage(point) {
    return [
      Math.max(0, Math.min(dynamicCanvas.width - 1, point[0])),
      Math.max(0, Math.min(dynamicCanvas.height - 1, point[1])),
    ];
  }

  // The geometry the stage should show: the store's (a level-handle drag travels separately, as
  // dragGeometry, because the editor draws levels, not study.geometry).
  function liveGeometry() {
    const study = currentStudy();
    return study ? study.geometry : null;
  }

  // A live handle drag's working copy of one level, for drawLevelEditor's `dragGeometry`.
  function dragGeometryFor(editor) {
    return drag && drag.kind === 'levelHandle' && drag.studyId === editor.studyId
      ? { code: drag.code, geometry: drag.geometry } : null;
  }

  // The ONE place the dynamic layer is drawn from. Store-driven redraws reach it through
  // updateViewer's reference-keyed gate; per-frame drag redraws call it directly. Both compose
  // the same options, so there is exactly one notion of what the dynamic layer shows.
  function redrawDynamic(geometry) {
    // Geometry is in the FILM's pixel space, and without the film there is nothing to draw it
    // on -- the canvases keep their default 300x150 until setImages sizes them, so painting
    // here would scatter image-space lines across a stub. A study restored from disk has its
    // geometry before its bitmaps, so this is the ordinary path, not an edge case.
    if (!currentImages) {
      dynamicCtx.clearRect(0, 0, dynamicCanvas.width, dynamicCanvas.height);
      labelChip.classList.add('is-hidden');
      lastPlates = [];
      return;
    }
    const state = getState();
    const study = currentStudy();
    const editor = editorFor(state, study);
    // The plates drawn are kept for the hit test (none outside edit mode).
    lastPlates = drawDynamicLayer(dynamicCtx, dynamicCanvas, geometry, {
      selectedLevel: state.selectedLevel,
      measurements: study && !state.measurementDrafts?.[study.id]
        ? { ...segmentalValues(study), ...(studyRegion(study) === 'cervical' ? cervicalMeasurements(study)
          : studyRegion(study) === 'full_spine' ? { ...study.measurements, ...cervicalMeasurements(study), ...globalSvaMeasurements(study) } : study.measurements) } : null,
      editing: state.editing,
      selection: state.selection,
      pixelRatio: pixelRatio(),
      // (2026-10-10) In edit mode the level editor draws every level, its handles and the placement.
      ...(editor ? {
        editor,
        handle: editor.handle,
        dragGeometry: dragGeometryFor(editor),
        overlays: state.overlays,
        overlayOpacity: state.overlayOpacity,
        // (Gate feedback G7, D20) The plates' fallback side (R43) and their drag offsets (R44).
        anteriorSide: plateAnteriorSide(study, editor),
        platePositions: state.platePositions,
      } : {}),
    }) ?? [];
    const marking = marksFor(state, study);
    if (marking) drawMarks(marking, study);
    placeLabel(geometry);
  }

  // Chip text sized with the film as laid out at zoom 1 (the host's scale does the rest),
  // clamped so a tiny film still reads and a huge one does not get a banner.
  function labelFontPx() {
    return Math.max(8, Math.min(13, dynamicCanvas.offsetHeight / 45));
  }

  function placeLabel(geometry) {
    const state = getState();
    const study = currentStudy();
    const label = constructionLabel(geometry, state.selectedLevel,
      study && !state.measurementDrafts?.[study.id]
        ? { ...segmentalValues(study), ...(studyRegion(study) === 'cervical' ? cervicalMeasurements(study)
          : studyRegion(study) === 'full_spine' ? { ...study.measurements, ...cervicalMeasurements(study), ...globalSvaMeasurements(study) } : study.measurements) } : null);
    labelChip.classList.toggle('is-hidden', !label);
    if (!label) return;
    const offset = labelOffsets.get(state.selectedLevel) ?? { dx: 0, dy: 0 };
    // The canvas's untransformed layout box maps image px to host px at zoom 1.
    const scale = dynamicCanvas.offsetWidth / dynamicCanvas.width || 1;
    const x = dynamicCanvas.offsetLeft + (label.anchor[0] + offset.dx) * scale;
    const y = dynamicCanvas.offsetTop + (label.anchor[1] + offset.dy) * scale;
    labelChip.textContent = label.text;
    labelChip.style.fontSize = `${labelFontPx()}px`;
    labelChip.style.transform = `translate(${x}px, ${y}px) translate(${label.side < 0 ? '-100%' : '0'}, -50%)`;
  }

  // Handles and construction labels are sized in CSS pixels, so a stage resize (window,
  // sidebar collapse) changes their image-space size in every mode. drawDynamicLayer copes
  // with a null geometry, so this is safe before a study is open.
  const resizeObserver = new ResizeObserver(() => {
    redrawDynamic(liveGeometry());
  });
  resizeObserver.observe(stage);

  // The grab radius in CSS pixels: 14, or the drawn disc when that is wider. Past 1:1 the disc grows with the square
  // root of the zoom (gate feedback G9, decision D22: 12 CSS px at 4x, 17 at 8x), so the grab area follows it and a
  // press anywhere on the disc is inside; on a zoomed-out film the disc shrinks to 3 CSS px (G8, D21) and the grab
  // radius keeps its 14 px floor, so a drag target does not shrink with the picture.
  const HANDLE_GRAB_PX = 14;
  function grabRadius() {
    const ratio = pixelRatio();
    return Math.max(HANDLE_GRAB_PX, handleRadiusImagePx(ratio) / ratio);
  }

  // The selected level's handle under the pointer, or null. Only the selected level has handles (handoff
  // §5), and none while it is being placed. Hit-tested in client space with grabRadius().
  function selectedHandleAt(editor, event) {
    const code = editor.selected;
    const entry = code ? editor.levels[code] : null;
    if (!entry?.visible || !entry.geometry || editor.placing?.code === code) return null;
    const handle = hitTestLevelHandles(levelHandles(code, entry.geometry), event.clientX, event.clientY, dynamicCanvas, grabRadius());
    return handle ? { code, handle, geometry: entry.geometry } : null;
  }

  // (Gate feedback G7, ruling R44) The label plate under the pointer, as the last redraw drew it, or null: the plates
  // are hit-tested in image space against their drawn rects. Not while placing (a press places a point).
  function plateAtPointer(editor, event) {
    if (!editor || editor.placing || lastPlates.length === 0) return null;
    return plateAt(lastPlates, clientToImage(event, dynamicCanvas));
  }

  // The grab cursor over a handle, and over a label plate where no handle is (handles win, as a press does). No
  // redraw: the editor draws no hover state.
  function updateHover(event) {
    const state = getState();
    const study = currentStudy();
    const editor = editorFor(state, study);
    const live = Boolean(editor && currentImages && !editor.placing && !windowFor(state, study)?.open
      && state.running !== editor.studyId);
    const overHandle = live && Boolean(selectedHandleAt(editor, event));
    stage.classList.toggle('is-over-handle', overHandle);
    stage.classList.toggle('is-over-plate', live && !overHandle && Boolean(plateAtPointer(editor, event)));
  }

  // NOTE ON COORDINATES, because this looks like a missing correction and is not.
  // clientToImage() derives its scale from canvas.getBoundingClientRect(), and the rect
  // ALREADY reflects the CSS `transform: translate(panX, panY) scale(zoom)` applied to the
  // canvases' shared host. Zoom and pan are therefore accounted for exactly once. Do not
  // "fix" a hit test by subtracting panX/panY or dividing by zoom -- that double-counts the
  // transform and every hit drifts further from the cursor the more you pan.

  function handleWheel(event) {
    event.preventDefault();
    // deltaY === 0 (shift+wheel, a horizontal trackpad swipe, a tilt wheel) used to fall into
    // the zoom-OUT branch of the old ternary. That was harmless while only `zoom` was written;
    // now it would also yank the pan sideways, so bail before anything is computed.
    if (event.deltaY === 0) return;
    // .viewer-host is inset:0 in a stage with NO border and NO padding, so the stage's rect IS
    // the host's untransformed box and its centre is the transform origin. Adding a border or
    // padding to .viewer-stage would break this silently.
    const rect = stage.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const offsetX = event.clientX - rect.left - rect.width / 2;
    const offsetY = event.clientY - rect.top - rect.height / 2;
    // A live pan drag baselines its pan at pointerdown and recomputes ABSOLUTELY from it. A
    // wheel is not a pointer event, so pointer capture does not withhold it and the `if (drag)
    // return` guard on pointerdown does not apply -- this DOES fire mid-drag. Without the
    // re-baseline below, the next pointermove would silently discard the pan this wheel just
    // wrote and the film would snap back.
    const before = drag && drag.kind === 'pan' ? getState() : null;
    setState((s) => zoomAbout(s, event.deltaY < 0 ? 1 : -1, offsetX, offsetY));
    if (before && drag && drag.kind === 'pan') {
      const after = getState();
      // Shift the baseline by exactly what the wheel changed, so `drag.panX + mouse delta`
      // keeps yielding the anchored pan. Deliberately does NOT touch drag.clientX/clientY: the
      // wheel may come from a different device than the pointer holding the drag.
      drag.panX += after.panX - before.panX;
      drag.panY += after.panY - before.panY;
    }
  }

  // Electron ships no default context menu -- main.js never requires Menu and nothing handles
  // webContents 'context-menu' -- so nothing pops today and the chord works without this. It is
  // a guard: on Windows `contextmenu` fires on the RIGHT BUTTON'S RELEASE, which for a chord is
  // the exact moment the pan ends (verified: it arrives with buttons=1, while the primary is
  // still held). The day anyone adds a context menu, it would otherwise appear at the end of
  // every chord pan. On `stage`, not the canvas: contextmenu is NOT retargeted by pointer
  // capture, so it lands on whatever the cursor is actually over -- canvas, chip, or the black
  // surround. That also covers the toolbar, edit bar and footer, which are stage children.
  function handleContextMenu(event) {
    event.preventDefault();
  }

  function startPan(event, chord = false) {
    const state = getState();
    drag = { kind: 'pan', chord, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, panX: state.panX, panY: state.panY };
    suppressClick = true;
    stage.classList.add('is-panning');
    if (!dynamicCanvas.hasPointerCapture(event.pointerId)) dynamicCanvas.setPointerCapture(event.pointerId);
  }

  // A chord outranks every other gesture, so starting one has to dismantle whatever was
  // running. Mouse-only and same-pointer: a pen in contact reports buttons=1 and its barrel
  // button adds 2, so contact+barrel would otherwise pan; a second pointer is ignored the same
  // way handlePointerDown ignores one.
  function chordStarts(event) {
    return event.pointerType === 'mouse'
      && isChordHeld(event.buttons)
      && (!drag || drag.pointerId === event.pointerId);
  }

  function startChordPan(event) {
    const previous = drag;
    if (previous && previous.kind === 'pan' && previous.chord) return; // idempotent: fires every move
    if (previous && previous.kind === 'label' && labelChip.hasPointerCapture(event.pointerId)) {
      labelChip.releasePointerCapture(event.pointerId);
      labelChip.classList.remove('is-dragging');
    }
    // (Gate feedback G4) A RIGHT-first chord began as a right press: still pending when the left button joins before
    // the pointer moves (ruling R37: nothing was decoded and the film stays as it is), or a window drag once it moved.
    // Either way the chord takes over, the window keeps whatever the drag set before the left button joined, and the
    // right press is no double right-click's first.
    if (previous && previous.kind === 'window') endWindowDragClasses();
    // (Gate feedback G7, R44) A plate drag ends where the chord found it: the offset it set stays (display only, like a
    // label drag), and its press is no double-click's first. Its capture is on the canvas, where the pan keeps it.
    stage.classList.remove('is-dragging-plate', 'is-over-plate');
    lastPlatePress = null;
    lastRightPress = null;
    // A LEFT-first chord while placing has already placed a point with its first press. Take that press back by
    // putting the placing from before it back (restorePlacing), not by UNDO: UNDO clears the slot (R27), so a press
    // that re-placed a point would lose the point's earlier position. A press that finished the placement is not
    // taken back (placeAt keeps nothing for it): the level is placed and can be adjusted.
    if (placePointer === event.pointerId) restorePlacing(placePrior, placePressed);
    forgetPlacePress();
    startPan(event, true);
    stage.classList.remove('is-dragging-handle');
    stage.classList.remove('is-over-handle');
    // Load-bearing: panX/panY are absent from dynamicKey, so nothing else repaints and an
    // abandoned handle drag's working copy would stay painted. dragGeometryFor() returns null
    // here because drag.kind is already 'pan'.
    redrawDynamic(liveGeometry());
  }

  function endChordPan() {
    drag = null;
    stage.classList.remove('is-panning');
    // Capture and suppressClick stay: releasing the primary while the secondary is held fires
    // a real click on the canvas, and suppressClick is what stops it reselecting.
    // handlePointerDown resets suppressClick at the top of the next gesture, which is what
    // makes both the click-fires and no-click-fires orders safe.
  }

  // A window / level drag (handoff §6; gate feedback G3, G4): a LEFT press with the panel open, in every mode, Pan on or
  // off (R36), on a ready window. `start` is the window at the press, and the drag windows from the press point.
  function startWindowDrag(event, wl) {
    drag = {
      kind: 'window', pending: false, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      start: wl?.status === 'ready' ? { width: wl.width, level: wl.level } : null, told: false,
    };
    if (!dynamicCanvas.hasPointerCapture(event.pointerId)) dynamicCanvas.setPointerCapture(event.pointerId);
    stage.classList.add('is-windowing', 'is-window-drag');
  }

  // (Ruling R37) A RIGHT press in every mode, panel open or not (D16), starts nothing yet: the drag is PENDING. It holds
  // the pointer (capture, so no other gesture starts and the moves come here) and the press point, and becomes a window
  // drag only once the pointer has moved 3 CSS px from the press (exceedsSlop, in handlePointerMove). Released where it
  // began -- a stray right click, or the first press of a double right-click -- or taken over by a chord before any
  // movement, it decodes nothing and the film layer keeps what it shows.
  function startPendingWindowDrag(event) {
    drag = {
      kind: 'window', pending: true, pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      start: null, told: false,
    };
    if (!dynamicCanvas.hasPointerCapture(event.pointerId)) dynamicCanvas.setPointerCapture(event.pointerId);
  }

  // The move that takes a pending right press past the slop. A ready window is the drag's start and the press point its
  // origin, so the move that crossed the slop already windows. Otherwise the film's original is decoded now
  // (ensureWindowLoaded: only when the film has no window yet, R30) and `start` stays null until it is ready: the first
  // move after that takes the window and the pointer there as its start. Pending goes before the decode's write, so the
  // stage's update sees a live window drag.
  function activateWindowDrag() {
    const wl = windowFor(getState(), currentStudy());
    drag.pending = false;
    drag.start = wl?.status === 'ready' ? { width: wl.width, level: wl.level } : null;
    stage.classList.add('is-windowing', 'is-window-drag');
    if (wl?.status !== 'ready') ensureWindowLoaded();
  }

  // A window drag's classes once it ends (released, cancelled, or taken over by a chord): `is-windowing` stays only
  // while the panel is open, which is what it means between drags.
  function endWindowDragClasses() {
    stage.classList.remove('is-window-drag');
    stage.classList.toggle('is-windowing', Boolean(windowFor(getState(), currentStudy())?.open));
  }

  // (Gate feedback G4; plan D16, D17) A RIGHT-button press on the film or the black surround, in every mode and with
  // the pan toggle on or off: a pending window drag that windows once it moves (R37), or -- the second of two presses
  // isDoubleClick accepts, which compares presses only -- the film's default window back and no drag. The first move
  // past the slop on a film with no window yet decodes its original (ensureWindowLoaded); a press alone decodes nothing.
  // Not on a demo study and not without a film. A chord (the left button joining) outranks it.
  function handleRightPress(event) {
    const study = currentStudy();
    if (!study || study.source === 'demo' || !currentImages) return;
    event.preventDefault();
    suppressClick = true;
    const press = { time: event.timeStamp, clientX: event.clientX, clientY: event.clientY, button: event.button };
    if (isDoubleClick(lastRightPress, press)) {
      lastRightPress = null;
      resetWindow();
      return;
    }
    lastRightPress = press;
    startPendingWindowDrag(event);
  }

  // One placement click, at the pointer, clamped to the film by clientToImage and addPoint. The press is remembered
  // for a chord's take-back (the pointer, and the placing before and after it) only when it set a point and left the
  // placement open: a press addPoint dropped (within 1 px of another point of the placement, R26) leaves the placement
  // alone, and a press that finished it is not taken back.
  function placeAt(event) {
    event.preventDefault();
    suppressClick = true;
    const prior = getState().levelEditor?.placing ?? null;
    placePoint(clientToImage(event, dynamicCanvas), imageSize());
    const pressed = getState().levelEditor?.placing ?? null;
    forgetPlacePress();
    if (prior && pressed && pressed !== prior) {
      placePointer = event.pointerId;
      placePrior = prior;
      placePressed = pressed;
    }
  }

  // Gesture precedence: a LEFT+RIGHT chord pans in every mode and outranks everything below
  // it, including a handle drag while editing; the RIGHT button alone windows the film in every mode,
  // pan toggle on or off, once it moves (gate feedback G4, D16; ruling R37), and a double right-click
  // resets the window (D17); the middle button pans in every mode; with the window / level panel open a
  // primary press drags the window in every mode, the pan toggle on or off (gate feedback G3: outside edit
  // mode it outranks construction selection; ruling R36: the open panel outranks Pan for the primary
  // button); the primary button pans when the pan toggle is on; while editing (level editor, handoff §6)
  // a press while placing places the next point, and a press on the selected level's handle starts a
  // handle drag; past the handles (they win), a press on a level's label plate drags the plate (gate feedback G7,
  // ruling R44), and the second press of a double-click on it puts it back. A second pointer while a gesture is live
  // is ignored. The construction label has its own drag -- see handleLabelPointerDown below.
  //
  // The chord test is FIRST, above `if (drag) return`, because outranking a live handle drag
  // is the point. It is also, for a real mouse, dead code: Chromium fires pointerdown only on
  // the transition from no buttons to some button, so the second button of a chord arrives as
  // a pointermove and handlePointerMove is where the chord is actually born. It stays here so
  // that a pointerdown which DOES carry both bits -- a synthesised one, a future input
  // backend -- cannot be swallowed by the `if (drag) return` guard below.
  function handlePointerDown(event) {
    if (chordStarts(event)) {
      event.preventDefault();
      startChordPan(event);
      return;
    }
    if (drag) return;
    suppressClick = false;
    forgetPlacePress();
    // Only the press straight after a plate press can make a double-click on that plate.
    const platePress = lastPlatePress;
    lastPlatePress = null;
    const state = getState();
    if (event.button === 2) {
      handleRightPress(event);
      return;
    }
    if (event.button === 1) {
      event.preventDefault();
      startPan(event);
      return;
    }
    if (event.button !== 0) return;
    const study = currentStudy();
    // Without the film there is nothing to window or place on: the canvas is still its 300x150 stub.
    const wl = study && currentImages ? windowFor(state, study) : null;
    if (wl?.open) {
      // Placement clicks, handle drags and construction selection pause while the window / level panel is open.
      // (Ruling R36) So does the pan toggle: with the panel open the primary button windows, Pan on or off; the
      // middle button and the chord still pan, and closing the panel gives the primary button back to Pan.
      event.preventDefault();
      suppressClick = true;
      if (wl.status === 'ready') startWindowDrag(event, wl);
      return;
    }
    if (state.panMode) {
      event.preventDefault();
      startPan(event);
      return;
    }
    if (!study || !currentImages) return;
    const editor = editorFor(state, study);
    // Busy means THIS study's /predict is in flight. A run on a different study must not
    // freeze this one's handles (state.running is that study's id, not a boolean).
    if (!editor || state.running === study.id) return;
    if (editor.placing) {
      placeAt(event);
      return;
    }
    // (2026-10-21) An armed point outranks the handles and the plates: no drag starts, and the click that follows
    // places it (handleClick). A chord that begins with this press pans instead and eats the click, so nothing moves.
    if (editor.aiming) {
      event.preventDefault();
      return;
    }
    const hit = selectedHandleAt(editor, event);
    if (!hit) {
      // (Gate feedback G7, R44) No handle under the press: a label plate there is dragged, or reset by a double-click.
      const plate = plateAtPointer(editor, event);
      if (plate) startPlateDrag(event, plate.code, platePress);
      return;
    }
    event.preventDefault();
    suppressClick = true;
    // Drag a WORKING COPY. The editor is never mutated in place: the copy is committed as a
    // new level geometry on release (commitHandleMove), which this file's reference-keyed redraw
    // gate and router.js's key sets both require.
    drag = { kind: 'levelHandle', pointerId: event.pointerId, studyId: editor.studyId, code: hit.code, handle: hit.handle, geometry: structuredClone(hit.geometry), moved: false };
    dynamicCanvas.setPointerCapture(event.pointerId);
    stage.classList.add('is-dragging-handle');
    setFocusedHandle({ code: hit.code, handle: hit.handle });
  }

  // (2026-10-13, gate feedback G7; plan D20, ruling R44) A left press on a level's label plate in edit mode, once
  // handlePointerDown has ruled out the window / level panel, Pan, a placement and the selected level's handles (which
  // win over a plate on top of them). The plate's offset follows the pointer in image pixels from the press (movePlate,
  // read unclamped so it follows past the film's edge and through a zoom), written to state.platePositions on each
  // move as a new object -- this file is its only writer -- and repainted through dynamicKey. Nothing is committed,
  // measured or recorded: the plates are display only. The second press of a double-click on the same plate
  // (isDoubleClick, as the double right-click of D17) puts the plate back (resetPlate) and starts no drag.
  function startPlateDrag(event, code, previousPress) {
    event.preventDefault();
    suppressClick = true;
    const press = { time: event.timeStamp, clientX: event.clientX, clientY: event.clientY, button: event.button };
    const positions = getState().platePositions;
    if (previousPress?.code === code && isDoubleClick(previousPress, press)) {
      const next = resetPlate(positions, code);
      if (next !== positions) setState({ platePositions: next });
      return;
    }
    lastPlatePress = { ...press, code };
    drag = {
      kind: 'plate', code, pointerId: event.pointerId, start: plateOffset(positions, code),
      origin: clientToImage(event, dynamicCanvas, { clamp: false }), clientX: event.clientX, clientY: event.clientY,
    };
    dynamicCanvas.setPointerCapture(event.pointerId);
    stage.classList.add('is-dragging-plate');
  }

  // A placement click on the black surround around the film (handoff §11: clamped to the image bounds), and
  // (gate feedback G4) a right-button press there, which windows the film as one on the film does. The film's own
  // presses reach handlePointerDown on the canvas and bubble here; they are skipped. So is a press on the
  // construction label that its own handler took (a left press starts the label drag).
  function handleHostPointerDown(event) {
    if (event.target === dynamicCanvas || drag) return;
    if (event.button === 2) {
      suppressClick = false;
      forgetPlacePress();
      handleRightPress(event);
      return;
    }
    if (event.button !== 0) return;
    const state = getState();
    if (state.panMode) return;
    const study = currentStudy();
    const editor = editorFor(state, study);
    if (!editor || !editor.placing || windowFor(state, study)?.open || state.running === study.id || !currentImages) return;
    suppressClick = false;
    placeAt(event);
  }

  function handlePointerMove(event) {
    // THIS is where a chord is born and where it dies. Chromium fires pointerdown only on the
    // transition from no buttons to some button and pointerup only on the transition back to
    // zero; every intermediate press or release arrives here as a pointermove carrying
    // `button` = the button that changed and `buttons` = the new mask. Verified on Electron 44
    // / Chrome 152, both press orders. Do NOT move this test into pointerdown -- there it never
    // runs for a real mouse. And do not add an early return above it: anything that bails
    // before this line silently kills the whole feature.
    if (chordStarts(event)) {
      event.preventDefault();
      startChordPan(event); // no-op once the chord pan is running
    } else if (drag && drag.kind === 'pan' && drag.chord) {
      endChordPan();
      return;
    }
    if (!drag) {
      updateHover(event);
      return;
    }
    if (event.pointerId !== drag.pointerId) return;
    if (drag.kind === 'pan') {
      setState({
        panX: drag.panX + (event.clientX - drag.clientX),
        panY: drag.panY + (event.clientY - drag.clientY),
      });
      return;
    }
    if (drag.kind === 'window') {
      if (drag.pending) {
        // (Ruling R37) A right press windows nothing until the pointer has moved 3 CSS px from it; this move begins
        // the drag (and, on a film with no window yet, its decode) and is applied below like any other.
        if (!exceedsSlop(drag, event)) return;
        activateWindowDrag();
      }
      const wl = windowFor(getState(), currentStudy());
      if (!wl || wl.status !== 'ready' || !wl.range) {
        // (Ruling R31) A right-button drag on a film whose original cannot be decoded says why, once per drag, at the
        // move that begins it: with the panel closed nothing else would. The panel's note says it while it is open.
        if (wl?.status === 'unavailable' && !wl.open && !drag.told) {
          drag.told = true;
          showToast(`${WINDOW_UNAVAILABLE}${wl.reason ?? ''}`);
        }
        return;
      }
      if (!drag.start) {
        // The film finished decoding during a right-button drag: the window and the pointer here are its start.
        drag.start = { width: wl.width, level: wl.level };
        drag.clientX = event.clientX;
        drag.clientY = event.clientY;
        return;
      }
      // Four per screen pixel: left-right for width, up-down for level (dragWindow), clamped.
      setWindow(dragWindow(drag.start, event.clientX - drag.clientX, event.clientY - drag.clientY, wl.range));
      return;
    }
    if (drag.kind === 'plate') {
      // (G7, R44) The offset at the press plus the pointer's travel since, in image px; the write repaints (dynamicKey).
      const { code, start, origin } = drag;
      const to = clientToImage(event, dynamicCanvas, { clamp: false });
      setState((s) => ({ platePositions: movePlate(s.platePositions, code, start, origin, to) }));
      return;
    }
    if (drag.kind !== 'levelHandle') return;
    // moveHandle does not clamp; the stage does, to the stored image (rim points refit the head live).
    drag.geometry = moveHandle(drag.code, drag.geometry, drag.handle, clampToImage(clientToImage(event, dynamicCanvas)));
    drag.moved = true;
    redrawDynamic(liveGeometry());
  }

  function handlePointerLeave() {
    if (!drag) stage.classList.remove('is-over-handle', 'is-over-plate');
  }

  function handlePointerUp(event) {
    if (drag && event.pointerId !== drag.pointerId) return;
    if (dynamicCanvas.hasPointerCapture(event.pointerId)) dynamicCanvas.releasePointerCapture(event.pointerId);
    const ended = drag;
    drag = null;
    forgetPlacePress();
    stage.classList.remove('is-dragging-handle');
    // (G7, R44) A plate drag keeps the offset it set, released or cancelled: display only, nothing to discard.
    stage.classList.remove('is-dragging-plate');
    // Covers the ordinary pan, a chord released as one simultaneous pointerup, and pointercancel.
    stage.classList.remove('is-panning');
    // A window drag keeps what it set, released or cancelled (display only; nothing to discard). A right press released
    // while still pending (R37) set nothing and decoded nothing.
    if (ended?.kind === 'window') endWindowDragClasses();
    if (!ended || ended.kind !== 'levelHandle') return;
    // A cancelled gesture (pen lifted out of range, window lost the pointer) discards the
    // working copy: the editor still holds the pre-drag geometry, so redraw from it. So does a
    // drag whose editor has gone (a run finished under it).
    if (event.type === 'pointercancel' || !ended.moved || getState().levelEditor?.studyId !== ended.studyId) {
      redrawDynamic(liveGeometry());
      return;
    }
    commitHandleMove(ended.code, ended.geometry);
  }

  // The chip drags itself. Deltas are converted to image px through the live canvas rect so
  // the offset stays anchored to the film at any zoom; nothing is committed and no /measure
  // is scheduled. The shared `drag` keeps the canvas gestures and keyboard out while it runs.
  function handleLabelPointerDown(event) {
    // Outside pan and edit mode the chip is a live pointer target, so with a construction
    // selected it swallows a chord two ways: right-first is dropped by the button bail below,
    // and left-first starts a label drag whose capture retargets every later move here. Both
    // hand off to the same chord pan.
    if (chordStarts(event)) { event.preventDefault(); startChordPan(event); return; }
    if (event.button !== 0 || drag) return;
    const state = getState();
    event.preventDefault();
    const rect = dynamicCanvas.getBoundingClientRect();
    const perPx = dynamicCanvas.width / rect.width;
    const startOffset = labelOffsets.get(state.selectedLevel) ?? { dx: 0, dy: 0 };
    drag = { kind: 'label', pointerId: event.pointerId, key: state.selectedLevel, start: [event.clientX, event.clientY], startOffset, perPx };
    labelChip.setPointerCapture(event.pointerId);
    labelChip.classList.add('is-dragging');
  }

  function handleLabelPointerMove(event) {
    // A chord that began on the chip reaches the film ONLY here: the chip holds pointer
    // capture, so the second button's pointermove is retargeted to the chip, not the canvas.
    // After the hand-off capture lives on dynamicCanvas and later moves go to handlePointerMove.
    if (chordStarts(event)) { event.preventDefault(); startChordPan(event); return; }
    if (!drag || drag.kind !== 'label' || event.pointerId !== drag.pointerId) return;
    labelOffsets.set(drag.key, {
      dx: drag.startOffset.dx + (event.clientX - drag.start[0]) * drag.perPx,
      dy: drag.startOffset.dy + (event.clientY - drag.start[1]) * drag.perPx,
    });
    placeLabel(liveGeometry());
  }

  function handleLabelPointerUp(event) {
    if (!drag || drag.kind !== 'label' || event.pointerId !== drag.pointerId) return;
    if (labelChip.hasPointerCapture(event.pointerId)) labelChip.releasePointerCapture(event.pointerId);
    drag = null;
    labelChip.classList.remove('is-dragging');
  }

  labelChip.addEventListener('pointerdown', handleLabelPointerDown);
  labelChip.addEventListener('pointermove', handleLabelPointerMove);
  labelChip.addEventListener('pointerup', handleLabelPointerUp);
  labelChip.addEventListener('pointercancel', handleLabelPointerUp);

  // Coarse click-select: the vertebra under the pointer becomes the construction target.
  // A click that ended a gesture is not a selection, and in edit mode a click selects nothing:
  // the levels panel selects a level.
  function handleClick(event) {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const live = getState();
    // (2026-10-21) An armed point (its chip clicked) is placed where the film is clicked, clamped to the image and
    // committed like a drag release; not under this study's own run, and not without the film on the stage.
    const editor = editorFor(live, currentStudy());
    if (editor?.aiming) {
      if (live.running !== editor.studyId && currentImages) placeAimedPoint(clampToImage(clientToImage(event, dynamicCanvas)));
      return;
    }
    // (2026-11-12) Mark crops: a click places the current mark's next point, clamped to the film.
    const marking = marksFor(live, currentStudy());
    if (marking) {
      if (marking.target && currentImages && live.running !== marking.studyId) {
        const point = clampToImage(clientToImage(event, dynamicCanvas)).map((v) => Math.round(v * 10) / 10);
        const marks = addMarkPoint(marking.marks, marking.target, point);
        setState({ cropMarks: { ...marking, marks, target: marks[marking.target].length === 2 ? null : marking.target } });
      }
      return;
    }
    if (live.editing) return;
    const study = currentStudy();
    if (!study || !study.geometry) return;
    const level = vertebraAt(study.geometry, clientToImage(event, dynamicCanvas));
    // Clicking the selected vertebra again, or empty stage, clears the construction.
    const state = getState();
    const next = level && level !== state.selectedLevel ? level : null;
    if (next !== state.selectedLevel) setState({ selectedLevel: next });
  }

  // RESET TO PREDICTION (D14): the whole study back to the model's output -- the prediction's own
  // numbers on the record, and every level of the editor back to the model's geometry.
  function resetToPrediction() {
    const study = currentStudy();
    const predicted = study ? predictions.get(study.id) : null;
    if (!predicted) return;
    // No /measure: the snapshot IS the prediction's own numbers. Orphan anything in flight.
    measureQueue.replaceMeasured(study.id, predicted.geometry);
    setState((current) => ({
      selection: null,
      studies: current.studies.map((item) => (item.id === study.id
        // The prediction's own numbers replace the corrected ones (studies-table spec 8.4, site 3).
        // A snapshot recorded without qc keeps the study's own rather than erasing every review reason.
        ? { ...item, measurements: structuredClone(predicted.measurements), geometry: structuredClone(predicted.geometry), qc: predicted.qc ? structuredClone(predicted.qc) : item.qc, reviewedAt: null }
        : item)),
    }));
    resetLevelsToModel();
  }

  // The step chips of the placement in progress: done (filled dot), current (accent ground), pending (outline dot); a
  // placed step chosen again is both. (Gate feedback G2, 2026-10-11) For a body, C2, an endplate or a centroid each
  // chip is a button that makes its step the one the next film click sets, in any order, a placed one included (the
  // click re-places it); disabled while this study's run is in flight, like UNDO. A femoral head's rim points are
  // unordered, so its chips stay plain progress (the owner's choice).
  function buildSteps(editor, busy) {
    const { code, points, current } = editor.placing;
    const circle = kindOf(code) === 'circle';
    const next = circle ? points.indexOf(null) : current;
    return placementSteps(code).steps.map((step, index) => {
      const dot = el('span', { class: 'viewer-step-dot' });
      dot.style.setProperty('--step-color', colorFor(step.colorKey, code));
      const done = points[index] != null;
      const className = `viewer-step${done ? ' is-done' : ''}${index === next ? ' is-current' : ''}`;
      if (circle) return el('span', { class: className }, dot, step.label);
      return el('button', {
        type: 'button',
        class: className,
        title: done ? `Re-place ${step.label}` : `Place ${step.label} next`,
        'aria-current': index === next ? 'step' : undefined,
        disabled: busy,
        onClick: () => selectPlacingStep(index),
      }, dot, step.label);
    });
  }

  // (2026-10-20) The chips of the selected placed level, in the placement's chip row while nothing is being placed:
  // one per handle, every dot filled (the point is there), the focused handle on the accent ground. (2026-10-21, the
  // owner) Each is a button that ARMS its point: the next film click places it there (renderer/level-editor.js
  // aimHandle / placeAimedPoint), the armed chip's dot hollow until then, as a placement's current empty step is;
  // the chip clicked again, Escape, Tab or a handle press disarms, and the focus stays so the arrow keys nudge it.
  // Disabled while this study's run is in flight, like the placement's chips. `aria-current` marks the focused one.
  // (2026-10-21, partial endplates, spec §4) A missing point of a partial body or C2 reads as a hollow chip: clicked, the
  // placement resumes with that step current (resumePlace). A placed chip of a whole body or C2 says Delete removes its part.
  function buildHandleChips({ code, chips }, busy) {
    const kind = kindOf(code);
    const partKind = kind === 'body' || kind === 'c2';
    return chips.map(({ handle, label, colorKey, focused, aiming, placed }, index) => {
      const dot = el('span', { class: 'viewer-step-dot' });
      dot.style.setProperty('--step-color', colorFor(colorKey, code));
      if (placed === false) {
        return el('button', {
          type: 'button',
          class: 'viewer-step is-missing',
          title: `Place ${label}: click here, then on the film`,
          disabled: busy,
          onClick: () => resumePlace(code, index),
        }, dot, label);
      }
      // (2026-10-22, the final review, M3) Only a whole level offers Delete: on a partial one it would remove the last
      // part, which the level model refuses.
      // (2026-10-22, round 2) C7 and C2 carry an optional centroid, so a whole level can have a hollow CENTROID chip:
      // count parts (a placed pair, or the centroid) instead of chips; Delete needs a second part to leave behind.
      const on = (h) => chips.some((c) => c.handle === h && c.placed);
      const parts = (on('SA') && on('SP') ? 1 : 0) + (on('IA') && on('IP') ? 1 : 0) + (on('CENTROID') ? 1 : 0);
      const removable = partKind && parts >= 2;
      const removes = !removable ? '' : handle === 'CENTROID' ? '; Delete removes it' : '; Delete removes its endplate';
      return el('button', {
        type: 'button',
        class: `viewer-step is-done${focused ? ' is-current' : ''}${aiming ? ' is-aiming' : ''}`,
        title: aiming ? `Click the film to place ${label}; click again to keep it where it is` : `Place ${label}: click here, then on the film${removes}`,
        'aria-current': focused ? 'true' : undefined,
        'aria-pressed': String(aiming),
        disabled: busy,
        onClick: () => (aiming ? cancelAim() : aimHandle(code, handle)),
      }, dot, label);
    });
  }

  // Edit-bar contents and button states (handoff §3). Called from updateViewer on every
  // notification; it only writes DOM, never the store.
  function updateEditBar(state, study) {
    const editor = editorFor(state, study);
    // Only a run on THIS study disables the edit bar; a run on another study leaves it alone.
    const busy = Boolean(study) && state.running === study.id;
    // The view's window / level panel (gate feedback G3, D15): while editing, the edit bar reads it.
    const windowOpen = Boolean(editor) && Boolean(windowFor(state, study)?.open);
    const placing = editor?.placing ?? null;
    const showPlacement = Boolean(placing) && !windowOpen;
    // (2026-10-20) With nothing being placed, the selected placed level's points take the chip row; the window /
    // level panel hides them as it hides the placement's.
    const handleChips = !showPlacement && !windowOpen ? selectedLevelChips(editor) : null;
    const showChips = showPlacement || Boolean(handleChips);
    // (2026-10-21) An armed point reads as a placement of that one point.
    const aimed = handleChips ? aimedStep(editor) : null;
    setText(editLabel, windowOpen ? (placing ? WINDOW_PAUSED_LABEL : WINDOW_LABEL)
      : placing ? placingLabel(editor) : aimed ? aimed.title : EDIT_LABEL);
    setText(editHelp, editHelpText(editor, windowOpen));
    // Rebuilt on every placing change (a new object per step), when the selected level, its geometry, the focused
    // handle or its armed state changes (the level's chips), and when a run starts or ends (the chips' disabled state).
    const stepsKey = [showPlacement ? placing : null, handleChips?.code ?? null,
      handleChips ? editor.levels[handleChips.code].geometry : null, handleChips ? editor.handle : null, handleChips ? editor.aiming : null, busy];
    if (!sameKey(stepsKey, lastSteps)) {
      lastSteps = stepsKey;
      // A chip chosen from the keyboard is replaced by the rebuild; its successor at the same place keeps the focus.
      const focused = [...steps.children].indexOf(document.activeElement);
      steps.replaceChildren(...(showPlacement ? buildSteps(editor, busy) : handleChips ? buildHandleChips(handleChips, busy) : []));
      const successor = focused >= 0 ? steps.children[focused] : null;
      if (successor instanceof HTMLButtonElement && !successor.disabled) successor.focus();
    }
    const circle = showPlacement && kindOf(placing.code) === 'circle';
    steps.classList.toggle('is-hidden', !showChips);
    fitButton.classList.toggle('is-hidden', !circle);
    // (R22) FIT follows finishPlacing's own rule: enough rim points, and a fit with a radius of at least 0.5 px.
    fitButton.disabled = busy || !circle || !canFinishPlacing(editor, imageSize());
    // (2026-10-21, partial endplates, spec §4) FINISH: a body or C2 placement with a whole part and no half part.
    const partialKind = showPlacement && ['body', 'c2'].includes(kindOf(placing.code));
    finishButton.classList.toggle('is-hidden', !partialKind);
    finishButton.disabled = busy || !partialKind || !canFinishPlacing(editor, imageSize());
    undoButton.classList.toggle('is-hidden', !showPlacement);
    // (G2) UNDO clears the most recently set point, so it is live while any point is set.
    undoButton.disabled = busy || !placing || placing.history.length === 0;
    placeCancelButton.classList.toggle('is-hidden', !showPlacement);
    placeCancelButton.disabled = busy;
    placeDivider.classList.toggle('is-hidden', !showChips);
    resetButton.disabled = busy || !study || !predictions.has(study.id);
    doneButton.disabled = busy;
  }

  // The window / level panel, its toolbar tool and the chip's window readout, in every mode (gate feedback G3, D15):
  // the button is always shown, and disabled for a demo study and while there is no film on the stage. The chip reads
  // the window whenever the open film's is ready. `is-windowing` is the panel open or a window drag live (a right press
  // still pending, R37, is not one yet).
  function updateWindow(state, study) {
    const wl = windowFor(state, study);
    const open = Boolean(wl?.open);
    windowButton.disabled = !study || study.source === 'demo' || !currentImages;
    windowButton.classList.toggle('is-active', open);
    windowButton.setAttribute('aria-pressed', String(open));
    wlPanel.classList.toggle('is-hidden', !open);
    wlHint.classList.toggle('is-hidden', Boolean(state.editing));
    stage.classList.toggle('is-windowing', open || (drag?.kind === 'window' && !drag.pending));
    const ready = wl?.status === 'ready' && Boolean(wl.range);
    chipDivider.classList.toggle('is-hidden', !ready);
    chipWindow.classList.toggle('is-hidden', !ready);
    if (ready) setText(chipWindow, windowText(wl));
    if (!open) return;
    wlWidth.disabled = !ready;
    wlLevel.disabled = !ready;
    if (ready) {
      setSlider(wlWidth, wl.range.widthMin, wl.range.widthMax, wl.width);
      setSlider(wlLevel, wl.range.levelMin, wl.range.levelMax, wl.level);
    }
    setText(wlWidthValue, ready ? String(wl.width) : '\u2014');
    setText(wlLevelValue, ready ? String(wl.level) : '\u2014');
    const unavailable = wl.status === 'unavailable';
    wlNote.classList.toggle('is-hidden', !unavailable);
    setText(wlNote, unavailable ? (wl.reason ?? '') : '');
  }

  // Bounds before the value: a range input clamps an assigned value to its current min and max.
  function setSlider(input, min, max, value) {
    if (input.min !== String(min)) input.min = String(min);
    if (input.max !== String(max)) input.max = String(max);
    if (input.value !== String(value)) input.value = String(value);
  }

  // What the stage card shows for this study right now, or null when the film stands alone.
  // The demo branch comes FIRST. A demo study has measurements but neither geometry nor a
  // film, so every other branch would read it as an unprocessed real study and offer a Run
  // segmentation button whose only possible outcome is a "file is no longer available" toast.
  function describeCard(study, state, hasResult) {
    if (study.source === 'demo') {
      return {
        eyebrow: 'DEMO STUDY',
        title: 'No film for a demo study',
        body: 'Demo studies carry fabricated measurements for exploring the interface. There is no radiograph or segmentation to display.',
        spinner: false,
        button: null,
      };
    }
    // (2026-10-10, level editor) Edit mode keeps the stage clear: an unsegmented or failed film is
    // where levels are placed by hand (handoff §11), so no card covers it.
    if (state.editing) return null;
    // `busy` is THIS study's run; `otherRunning` is somebody else's. Everything the card SAYS
    // follows busy, so opening study B while A runs never claims B is running. Only the
    // button's `disabled` looks at any run at all, because only one run is allowed at a time,
    // and at a batch (batch spec 9): while one is up no single run starts. `queued` is this
    // study's place in the running batch -- QUEUED means that and nothing else; a film in no
    // batch reads UNSEGMENTED (spec decision 7), or FAILED when its last attempt failed (below).
    const busy = state.running === study.id;
    const otherRunning = Boolean(state.running) && !busy;
    const batch = state.batch ?? null;
    const queued = !busy && isQueued(batch, study.id);
    const waitTitle = batch ? WAIT_FOR_BATCH : (otherRunning ? WAIT_FOR_RUN : '');
    // (2026-10-21) A cervical, full-spine or Auto detect film with the backend's preview on the stage used to return
    // null here (no card, Run segmentation on the region bar), so the same action sat in two places depending on the
    // region. It now takes the strip below like a lumbar film with its decoded X-ray: `currentImages` is either.
    if (!hasResult && !busy && regionRunReason(study)) {
      return { eyebrow: studyRegion(study) === 'full_spine' ? 'FULL SPINE SETUP' : 'CERVICAL SETUP', title: 'Confirm image orientation',
        body: regionRunReason(study), spinner: false, button: null };
    }
    if (!hasResult && !busy && !inferenceView(study.view)) {
      return {
        eyebrow: 'UNSUPPORTED VIEW', title: 'Choose a lateral view',
        body: unsupportedViewReason(study.view), spinner: false, button: null,
      };
    }
    // (2026-10-01, issue #39; port spec 6) The last attempt failed: the stored reason, and
    // UNSEGMENTED's Run segmentation button under the same disabled rules and title. RUNNING and
    // QUEUED win -- a Failed film in a batch waits like any other. A film with results shows them;
    // the header pill and the region note carry its failure. (2026-10-21) With the film on the stage
    // this is a STRIP too, like UNSEGMENTED below: the full card's scrim covers the toolbar, and a
    // failed film is exactly the one to open in edit mode and place by hand (R16); the strip hides
    // the body, and the region note already reads the reason in red (failedRunNote).
    if (!hasResult && !busy && !queued && study.processingError) {
      return {
        eyebrow: 'FAILED', title: 'Segmentation failed', body: study.processingError, spinner: false, strip: Boolean(currentImages),
        button: { text: 'Run segmentation', disabled: Boolean(state.running) || Boolean(batch), title: waitTitle },
      };
    }
    // (2026-10-19) An unsegmented film whose film is on the stage -- a lumbar film's decoded X-ray (screens/analysis.js
    // showOriginal) or, since 2026-10-21, a cervical, full-spine or Auto detect film's backend preview (previewOriginal)
    // -- keeps its card, but as a STRIP along the bottom of the stage: the same eyebrow, title and Run segmentation
    // button, no scrim over the film. The header pill says Unsegmented above; this says it below. Running and queued
    // films keep the full card, so the spinner and Cancel stay where they always were. The strip is the one place
    // Run segmentation lives for an unsegmented film; the region bar keeps View original and the two selects.
    if (!hasResult && !busy && !queued && currentImages) {
      return {
        eyebrow: 'UNSEGMENTED', title: 'No segmentation yet', body: 'Run segmentation to generate measurements.',
        spinner: false, strip: true,
        button: { text: 'Run segmentation', disabled: Boolean(state.running) || Boolean(batch), title: waitTitle },
      };
    }
    if (!hasResult || busy) {
      return {
        eyebrow: busy ? 'RUNNING' : (queued ? 'QUEUED' : 'UNSEGMENTED'),
        title: busy ? progressTitle(state.runStage) : (queued ? 'Waiting for its turn in the batch' : 'No segmentation yet'),
        // Only backend-reported stages are shown.
        body: busy
          ? progressDetail(state.runStage)
          : (queued
            ? 'This study is in the running batch and will be segmented in turn.'
            : 'This study was uploaded but has not been processed. Run segmentation to generate measurements.'),
        spinner: busy,
        button: {
          text: busy ? 'Working…' : 'Run segmentation',
          disabled: Boolean(state.running) || Boolean(batch),
          title: waitTitle,
        },
      };
    }
    if (filmStatus === 'loading') {
      return { eyebrow: 'LOADING', title: 'Loading the film…', body: 'Reading the saved segmentation for this study.', spinner: true, button: null };
    }
    if (filmStatus === 'missing') {
      return {
        eyebrow: 'FILM UNAVAILABLE',
        title: 'The saved segmentation was not found',
        body: 'The film and overlay for this study are missing from this profile. Re-run segmentation to restore them; the measurements are unchanged.',
        spinner: false,
        button: {
          text: 'Re-run segmentation',
          disabled: Boolean(state.running) || Boolean(batch),
          title: waitTitle,
        },
      };
    }
    return null;
  }

  // The ONLY writer of the card's nodes. Writes every property on every call.
  function applyCard(card) {
    runCard.classList.toggle('is-hidden', !card);
    // (2026-10-19) The strip form, for an unsegmented film with its X-ray on the stage (describeCard).
    runCard.classList.toggle('run-card-strip', Boolean(card?.strip));
    if (!card) return;
    runEyebrow.textContent = card.eyebrow;
    runTitle.textContent = card.title;
    runBody.textContent = card.body;
    runSpinner.classList.toggle('is-hidden', !card.spinner);
    cancelButton.classList.toggle('is-hidden', !card.spinner);
    const progress = getState().runStage;
    cancelButton.disabled = Boolean(progress?.cancelling) || progress?.stage === 'saving';
    runButton.classList.toggle('is-hidden', !card.button);
    runButton.textContent = card.button ? card.button.text : '';
    runButton.disabled = card.button ? card.button.disabled : true;
    runButton.title = card.button ? card.button.title : '';
  }

  // Keyboard lives on window: the canvas is not focusable and the shortcuts must work
  // wherever focus happens to be on the Analysis screen, except inside a text control.
  function handleKeyDown(event) {
    const state = getState();
    // The study is resolved up here, not at the arrow branch, because the busy check below
    // needs it: `running` is the running study's id, so a run on another study must not
    // swallow this study's keys. A null study is never busy.
    const study = currentStudy();
    const busy = Boolean(study) && state.running === study.id;
    const target = event.target instanceof Element ? event.target : null;
    const windowOpen = Boolean(windowFor(state, study)?.open);
    if (!state.editing) {
      // (Gate feedback G3) Outside edit mode Escape closes the window / level panel first, as it does in edit mode;
      // a focused W/L slider lets it through, like the edit-mode rule (TEXT_ENTRY).
      if (event.key === 'Escape' && windowOpen && !drag && !(target && target.closest(TEXT_ENTRY))) {
        event.preventDefault();
        closeWindowPanel();
        return;
      }
      if (target && target.closest('input, select, textarea, [contenteditable="true"]')) return;
      // Outside edit mode Escape clears the construction -- the keyboard's way to get a
      // label plate off the stage. Inside edit mode Escape belongs to the level editor (below).
      if (event.key === 'Escape' && state.selectedLevel !== null && !drag) setState({ selectedLevel: null });
      return;
    }
    if (target && target.closest(TEXT_ENTRY)) return;
    if (busy || drag) return;
    const editor = editorFor(state, study);
    if (event.key === 'Escape') {
      // One thing at a time: the exit prompt (Keep editing), a placement, the window / level panel, then
      // edit mode itself -- which asks first when something is unsaved (D7).
      event.preventDefault();
      if (editor?.exitPrompt) keepEditing();
      else if (editor?.placing) cancelPlace();
      else if (editor?.aiming) cancelAim();
      else if (windowOpen) closeWindowPanel();
      else requestExit();
      return;
    }
    // Handles are disabled while placing or while the window / level panel is open (handoff §6). (2026-10-22, the
    // final review, I3) And while the exit prompt shows: nothing on the stage changes under it (Tab, Delete, arrows).
    if (!editor || editor.placing || windowOpen || editor.exitPrompt) return;
    if (event.key === 'Tab') {
      // Inside the edit bar, the window / level panel and the levels panel, Tab stays ordinary focus
      // movement so their controls remain keyboard-operable once focus is there (BD-11 d).
      if (target && target.closest(OWN_TAB_ORDER)) return;
      const next = nextLevelHandle(editor, event.shiftKey ? -1 : 1);
      if (!next) return;
      event.preventDefault();
      if (editor.selected !== next.code) selectLevelRow(next.code);
      setFocusedHandle(next);
      return;
    }
    // (2026-10-21, partial endplates, spec §4) Delete and Backspace remove the focused point's part (its endplate, or
    // C2's centroid), committed like a drag; the level model refuses the last part and a one-part kind.
    if (event.key === 'Delete' || event.key === 'Backspace') {
      // (2026-10-22, the final review, I2) A focused slider (the overlay opacity keeps focus after a drag) is not the
      // stage: TEXT_ENTRY lets a range input through, so the Delete branch guards it as the arrow branch does.
      if (target && target.matches('input[type="range"]')) return;
      if (!editor.handle || !currentImages) return;
      event.preventDefault();
      removeFocusedPart();
      return;
    }
    // Arrows nudge the focused handle by 1 px (Shift: 10), clamped to the film. A focused slider keeps
    // its own arrows.
    const delta = arrowKeyDelta(event.key, event.shiftKey);
    if (!delta || !editor.handle || !currentImages) return;
    if (target && target.matches('input[type="range"]')) return;
    const { code, handle } = editor.handle;
    const entry = editor.levels[code];
    const from = entry?.visible && entry.geometry ? handleAt(code, entry.geometry, handle) : null;
    if (!from) return;
    event.preventDefault();
    const [x, y] = clampToImage([from[0] + delta.dx, from[1] + delta.dy]);
    if (x === from[0] && y === from[1]) return;
    commitHandleMove(code, nudgeHandle(code, entry.geometry, handle, x - from[0], y - from[1]));
  }

  stage.addEventListener('wheel', handleWheel, { passive: false });
  stage.addEventListener('contextmenu', handleContextMenu);
  host.addEventListener('pointerdown', handleHostPointerDown);
  dynamicCanvas.addEventListener('pointerdown', handlePointerDown);
  dynamicCanvas.addEventListener('pointermove', handlePointerMove);
  dynamicCanvas.addEventListener('pointerleave', handlePointerLeave);
  dynamicCanvas.addEventListener('pointerup', handlePointerUp);
  dynamicCanvas.addEventListener('pointercancel', handlePointerUp);
  dynamicCanvas.addEventListener('click', handleClick);
  window.addEventListener('keydown', handleKeyDown);

  function detach() {
    stage.removeEventListener('wheel', handleWheel);
    stage.removeEventListener('contextmenu', handleContextMenu);
    host.removeEventListener('pointerdown', handleHostPointerDown);
    dynamicCanvas.removeEventListener('pointerdown', handlePointerDown);
    dynamicCanvas.removeEventListener('pointermove', handlePointerMove);
    dynamicCanvas.removeEventListener('pointerleave', handlePointerLeave);
    dynamicCanvas.removeEventListener('pointerup', handlePointerUp);
    dynamicCanvas.removeEventListener('pointercancel', handlePointerUp);
    dynamicCanvas.removeEventListener('click', handleClick);
    window.removeEventListener('keydown', handleKeyDown);
    labelChip.removeEventListener('pointerdown', handleLabelPointerDown);
    labelChip.removeEventListener('pointermove', handleLabelPointerMove);
    labelChip.removeEventListener('pointerup', handleLabelPointerUp);
    labelChip.removeEventListener('pointercancel', handleLabelPointerUp);
    resizeObserver.disconnect();
    // Every gesture kind ends with the mount: pan, level handle, window drag, label, plate.
    drag = null;
    suppressClick = false;
    forgetPlacePress();
    lastRightPress = null;
    lastPlatePress = null;
    lastPlates = [];
    stage.classList.remove('is-panning', 'is-windowing', 'is-window-drag', 'is-dragging-handle', 'is-over-handle',
      'is-dragging-plate', 'is-over-plate');
    labelOffsets = new Map();
    labelStudyId = null;
  }

  function applyTransform(state) {
    // The two per-frame node writes BD-3 sanctions. Everything else below is a class.
    host.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    fillSlider.value = String(state.overlayOpacity);

    zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
    stage.classList.toggle('is-pan-mode', state.panMode);
    panButton.classList.toggle('is-active', state.panMode);
    overlayButton.classList.toggle('is-active', state.overlays);
    panButton.setAttribute('aria-pressed', String(state.panMode));
    overlayButton.setAttribute('aria-pressed', String(state.overlays));
  }

  // Stores the decoded bitmaps and sizes the canvases to them. Deliberately does NOT
  // dispose the outgoing set: screens/analysis.js owns image lifetime and caches one
  // study's images across navigation, so disposing here would close bitmaps that are
  // still owned elsewhere. See BD-6.
  function setImages(images) {
    if (images === currentImages) return;
    currentImages = images;
    levelOverlay = { levelsKey: null, canvas: null };
    if (images) {
      // A film in hand ends whatever the sidecar read was reporting. The contract's sidecar
      // section says a re-run recreates a missing film; without this the FILM UNAVAILABLE card
      // and the disabled edit toggle would survive the re-run that fixed them, because a run
      // completing is not a restore and never calls setFilmStatus. restoreFilm still clears the
      // status explicitly before it gets here, so its path reads the same either way.
      filmStatus = null;
      sizeCanvases({ staticCanvas, dynamicCanvas }, images.width, images.height);
    }
    lastStatic = null;
    lastDynamic = null;
  }

  // 'loading' while the prediction sidecar is being read, 'missing' when it is not there, null
  // once the film is in hand. Repaints immediately so the card and the toolbar follow it: the
  // whole transition happens inside one mount, with no store change to ride on.
  function setFilmStatus(status) {
    filmStatus = status;
    const study = currentStudy();
    if (study) updateViewer(study);
  }

  function updateViewer(study) {
    const state = getState();
    // state.running is the id of the study whose /predict is in flight, so "busy" is only
    // true for the study on screen. A run on another study leaves this one alone.
    const busy = state.running === study.id;
    const editor = editorFor(state, study);
    applyTransform(state);
    if (study.id !== labelStudyId) {
      labelStudyId = study.id;
      labelOffsets = new Map();
    }
    setText(chipId, study.id);
    setText(footer, footerText(study));

    const hasResult = Boolean(study.measurements && study.geometry);
    applyCard(describeCard(study, state, hasResult));

    // Edit mode must not start under THIS study's own running prediction, nor while the saved film
    // is loading or missing (the levels are drawn in the stored film's pixel space; re-run is the
    // remedy for a missing one). It needs a film: the stored image, one already on the stage, or a
    // source file the level editor can decode (an unsegmented or failed film, handoff §11) -- entering
    // edit mode loads it. Re-run is the one control that answers to ANY run in flight, because only
    // one run is allowed at a time. A demo study has no film, no geometry and no source file.
    const canDecode = Boolean(study.filePath);
    editButton.disabled = busy || filmStatus !== null || (!hasResult && !currentImages && !canDecode);
    // Re-run answers to ANY run in flight and to a batch, because only one run is allowed at a time.
    // (2026-10-10, ruling R17) And not while editing: a run would replace the levels under the editor and
    // drop its unsaved edits without the exit prompt, and edit mode hides the RUNNING card and its Cancel.
    // (Plan 2026-12-12 Task 6) Nor while a bundle import runs (P19: it may rewrite this film), nor for a film whose
    // editor is stashed with unsaved changes (P11, HW12: a run would replace the levels the person is working on).
    const importing = state.flagsBusy === 'import';
    const stashed = hasStashedEditor(study.id);
    rerunButton.disabled = !hasResult || Boolean(state.running) || Boolean(state.batch) || filmStatus === 'loading' || !inferenceView(study.view) || Boolean(regionRunReason(study))
      || state.editing || importing || stashed;
    rerunButton.title = state.editing ? 'Finish editing before re-running segmentation'
      : importing ? REVIEW_IMPORTING
        : stashed ? 'Save or discard this film\'s edits before re-running'
          : inferenceView(study.view) ? 'Re-run segmentation' : unsupportedViewReason(study.view);
    editButton.setAttribute('aria-pressed', String(state.editing));
    editButton.classList.toggle('is-active', state.editing);
    const editButtonLabel = state.editing ? 'Done editing' : 'Edit segmentation';
    editButton.title = editButtonLabel;
    editButton.setAttribute('aria-label', editButtonLabel);
    editBar.classList.toggle('is-hidden', !state.editing);
    stage.classList.toggle('is-editing', state.editing);
    if (!editor) stage.classList.remove('is-over-handle', 'is-over-plate');
    updateEditBar(state, study);
    updateMarkBar(state, study, busy);
    updateWindow(state, study);

    // (2026-10-10) The film layer shows the decoded original at the view's window once it is ready (display only,
    // D1/D11), in every mode since gate feedback G3 (D15): outside edit mode the mask overlay is drawn over it as
    // over the stored image; while editing the overlay stays off, the editor draws the levels.
    const wl = windowFor(state, study);
    // (2026-10-22, round 2, Task 17: the owner's report) Outside edit mode a level's label is painted only while the
    // study's geometry holds that level; no geometry keeps the full overlay.
    const levelsKey = study.geometry?.vertebrae ? Object.keys(study.geometry.vertebrae).sort().join(',') : null;
    const staticKey = [state.overlays, state.overlayOpacity, currentImages, state.editing, wl?.width, wl?.level, wl?.status, levelsKey];
    if (!sameKey(staticKey, lastStatic)) {
      lastStatic = staticKey;
      let filtered = null;
      // A study holding every level the mask labels draws the stored overlay: no duplicate canvas, no second getImageData.
      const held = levelsKey ? levelsKey.split(',') : [];
      const coversAll = Object.keys(currentImages?.labels ?? {}).every((code) => !MASK_LEVELS.includes(code) || held.includes(code));
      if (levelsKey !== null && state.overlays && !state.editing && currentImages?.mask && !coversAll) {
        if (levelOverlay.levelsKey !== levelsKey || !levelOverlay.canvas) {
          levelOverlay = { levelsKey, canvas: overlayCanvasFor(currentImages, held) };
        }
        filtered = levelOverlay.canvas;
      }
      drawStaticLayer(staticCtx, staticCanvas, currentImages, {
        overlays: state.overlays,
        overlayOpacity: state.overlayOpacity,
        editing: state.editing,
        overlayCanvas: filtered,
        window: wl?.status === 'ready' ? { width: wl.width, level: wl.level } : null,
      });
    }

    // editing, selection and zoom are in the key: handles appear and disappear with
    // editing, follow selection, and are sized in CSS pixels so zoom changes their image-
    // space size. panX/panY are deliberately NOT here -- a pan moves the host, not the pixels.
    // The level editor is in it (every action builds a new one), and so are the overlay toggle
    // and the fill while editing: the editor's level fills follow both. So are the plates' drag offsets
    // (gate feedback G7, R44): a plate drag writes a new map on every move, and this is what repaints it.
    const dynamicKey = [study.calibration, study.geometry, state.measurementDrafts?.[study.id], state.selectedLevel, study.measurements, state.editing, state.selection, state.zoom,
      state.levelEditor, editor ? state.overlays : null, editor ? state.overlayOpacity : null, state.platePositions, state.cropMarks, study.qc];
    if (!sameKey(dynamicKey, lastDynamic)) {
      lastDynamic = dynamicKey;
      redrawDynamic(liveGeometry());
    }
  }

  function setRunHandler(handler) {
    runHandler = handler;
    runButton.onclick = handler;
  }

  function setMarksHandler(handler) {
    marksHandler = handler;
  }

  return { updateViewer, setImages, setFilmStatus, setRunHandler, setMarksHandler, detach };
}
