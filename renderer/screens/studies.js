/**
 * Studies screen (spec 9.4). Heading, the {n} STUDIES · {m} UNSEGMENTED summary, search, the
 * dropzone (click, drop, Choose radiograph), the Find tab's filter bar with Delete and the segment button
 * (batch spec 7), and the table with row ticks, derived status pills and the DEMO pill.
 * render(state) builds the shell; the summary, the bar and the table update in place from a
 * module-scope subscription, because router.js remounts this host only on screen/calibrationRequest.
 * (2026-09-10, studies-table spec) Sortable headers, the SUBJECT column with its in-place editor, Delete over the ticked visible rows, and the summary's TO REVIEW count.
 * (2026-10-15, annotation bundle spec) The bar's Export N selected / Export all writes a bundle folder of the ticked
 * or visible real rows; the dropzone's Import bundle… reads one, plans adds, updates and skips, and confirms them in
 * the bar's inline prompt before the files are placed and the store patched once (exportBundleTo, importBundleFrom,
 * confirmImport).
 * (2026-10-19, header filters spec F1, section 3) The list filters from its headers: a funnel in each filterable
 * header cell opens that column's menu (components/filter-menu.js) of multi-select ticks and its two sort directions,
 * and the bar lost its Workspace, Folder and Status dropdowns.
 * (2026-11-16, study flags spec sections 3 and 4.3) The FLAGS column: its chips, the in-row editor that copies the SUBJECT
 * editor's shape (flagsCell, beginFlagsEdit, commitFlags), and its header menu with the any / every choice.
 * (2026-12-12, hand work through re-runs, plan Task 8; design sections 3 and 4.7) Re-segment N selected beside the
 * segment button, and its confirm in the bar, which counts the ticked films' hand-edited, unsaved and damaged annotation
 * files before it offers to start the batch (askToResegment, countResegment, confirmResegment).
 */

import { deleteStudyBatch } from '../data/delete-studies.js';
import { el, mount } from '../dom.js';
import { getState, setState, subscribe } from '../store.js';
import {
  selectFile, pathForFile, deletePrediction, deleteLabelRecord, persistenceDisabledReason, chooseFolder, exportBundle,
  readBundle, hashFilms, importBundle, readLabelRecord, predictionFacts, measure, backupPredictions,
  settlePredictionBackups,
} from '../api.js';
import { showToast } from '../components/toast.js';
import { displayStatus, REVIEW_IMPORTING, WAIT_FOR_EXPORT } from '../data/status.js';
import { failureTitle } from '../data/failure.js';
import { inferenceView } from '../data/inference-view.js';
import { regionKey, regionLabel, studyRegion } from '../data/cervical.js';
import { defaultName, studyName, workspaceLabel, folderLabel, pathTitle, subjectLabel } from '../data/labels.js';
import { nextId } from '../data/persistence.js';
import { seedFields } from '../data/seeding.js';
import { withIds, toggleId, selectedVisible, rowsToExport } from '../data/parameters.js';
import {
  planExport, exportMessage, localFilmHash, planImport, applyImport, importPromptText, importMessage,
  nothingToImportMessage, DEFAULT_IMPORT_OPTIONS,
} from '../data/bundle.js';
import {
  CHANGED_DURING_IMPORT, stillPlanned, actionsToPlace, settleRequest, lostAdds, measureMerges, writeMerges,
} from '../data/import-merge.js';
import { hasStoredImage } from '../data/predictions.js';
import { appVersion } from '../data/label-record.js';
import {
  planBatch, progressText, WAIT_FOR_BATCH, WAIT_FOR_RUN, planResegment, resegmentPromptText, COUNTING_TEXT, isQueued,
} from '../data/batch.js';
import { recordProblem, handLevels, handShown, hasUnsavedEdits } from '../data/hand-merge.js';
import {
  toggleFindSort, summaryCounts, matchesQuery, findVisible, findFilterOptions, normaliseFindFilters, patchFindFilters,
  activeColumns,
} from '../data/find.js';
import { progressTitle, progressDetail } from '../data/processing.js';
import {
  cleanFlags, flagsInUse, flagChoices, FLAGS_MAX, startFlagEdit, flagEditText, flagEditAdd, flagEditRemove,
  flagEditActive, flagEditResult, bulkState, bulkChange, librarySpelling, flagKey, cleanFlag, flagTextProblem,
} from '../data/flags.js';
import { setStudyFlags, flagsRefusal, setFlagsBusy } from '../study-flags.js';
import { flagChips, flagEditor, revealActiveChoice } from '../components/flag-editor.js';
import { checkbox } from '../components/checkbox.js';
import { filterMenu } from '../components/filter-menu.js';
import { statusBadge, unsupportedViewBadge } from '../components/status-badge.js';
import { startBatch, stopBatch, startResegment } from '../batch.js';
import { setFilePayload, releaseStudy, storedImageFacts, refreshOpenFilm } from './analysis.js';
import { forgetPrediction, getPrediction, replaceMeasured } from '../components/viewer.js';
import {
  forgetLevelEditor, syncRecordFlags, recordWritesSettled, editorHoldsEdits, replaceLabelRecord,
} from '../level-editor.js';
import { mountParameters } from './parameters.js';
import { REGION_CHOICES, planRegionChange, applyRegionChange, regionChangePrompt, regionChangeToast } from '../data/region-change.js';

const DASH = '\u2014';

const UPLOAD_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16 V4"></path><path d="M7.5 8.5 L12 4 L16.5 8.5"></path><path d="M4.5 19.5 H19.5"></path></svg>';

// Same 24-unit stroke-icon convention as UPLOAD_SVG and components/viewer.js's toolbar.
const TRASH_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7 H20"></path><path d="M9 7 V4 H15 V7"></path><path d="M6 7 L7 20 H17 L18 7"></path><path d="M10 11 V16"></path><path d="M14 11 V16"></path></svg>';

// The header cells' filter funnel (2026-10-19, header filters), in the same convention.
const FUNNEL_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5 H20 L14 12.5 V19 L10 21 V12.5 Z"></path></svg>';

const dateFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function formatDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter.format(date);
}

// The search box's match (2026-10-19: now data/find.js matchesQuery, so the Analysis screen's previous / next can apply
// the same search without importing this screen); re-exported here for its callers and test/studies.test.js.
export { matchesQuery };

// An unsegmented real Study. Bytes are NOT on the record (screens/analysis.js's payload map);
// measurements, geometry, qc and thumbnail arrive when the run completes.
// `name` is what a human reads; `id` stays the record's identity -- it names the sidecar on
// disk, keys the delete and the CSV join, and must keep matching main.js's /^SP-\d{4,}$/.
// `workspaceFolder` is set by the workspace load; a film added with the picker or dropped on
// the list has none, and that em dash in the table is how you tell the two apart.
export function newStudy({ id, fileName, filePath, workspaceFolder = null }) {
  return {
    id, source: 'real', filePath: filePath ?? null, fileName,
    name: defaultName(fileName), workspaceFolder,
    // Pre-op/post-op spec §7.1: set by a workspace load, the CSV or the drawer; null until then.
    subjectId: null, timepoint: null, filmDate: null,
    // (2026-09-11) the note: read from the filename by studyFromFile or the workspace load, or
    // typed in the drawer; null until then.
    note: null,
    // (annotation round 2, spec §3.3) the display copy of the label record's comment; null until a save writes one.
    labelComment: null,
    // (2026-11-16, study-flags spec) the film's free-text flags; always a list, empty until a person adds one.
    flags: [],
    // (2026-09-10, studies-table spec 8.1) the review mark; set on the Analysis screen, cleared by every write that changes the numbers.
    reviewedAt: null,
    // (2026-10-19) the view is Unknown (null) until the film's name, a workspace load or the drawer says otherwise.
    addedAt: new Date().toISOString(), view: null, thumbnail: null,
    region: 'auto', anteriorSide: null,
    measurements: null, geometry: null, qc: null, clinical: {},
    // (1.0.13) the last failed attempt's reason; (2026-10-01, issue #39) and when it failed.
    processingError: null, processingErrorAt: null,
  };
}

// A picked or dropped film's record: newStudy plus the fields its own name supplies (spec §8.1
// rule 3, user decision 2026-09-11). No root and no folder table, so only the stem is read and
// the view stays Unknown unless the name says one; a workspace load builds its records itself, with both.
export function studyFromFile({ id, fileName, filePath }) {
  const { fields } = seedFields({ filePath: filePath ?? fileName, root: null });
  return { ...newStudy({ id, fileName, filePath }), ...fields };
}

// Every path that changes openId resets the per-study view state, so a study never inherits
// the previous one's zoom, pan, selection, edit mode, window / level or dragged level plates (handoff item 6; the
// window since 2026-10-11, plan D15; the plates since 2026-10-13, plan D20, ruling R44). Exported only so
// test/demo-visibility.test.js can pin it equal to data/demo-visibility.js's copy: data/ never imports from screens/,
// so the ten keys are written out twice and must not drift. `platePositions` is one shared empty object: nothing
// writes into it (components/viewer.js replaces it wholesale).
export const FRESH_VIEW = {
  selectedLevel: null, zoom: 1, panX: 0, panY: 0, panMode: false, editing: false, selection: null, levelEditor: null, filmWindow: null,
  platePositions: {}, cropMarks: null,
};

function openStudy(study) {
  setState({ screen: 'analysis', openId: study.id, ...FRESH_VIEW });
}

// Ruling S28 (b): no film is added here while an import reads or places files. Its plan has already given out the
// next ids, and a film added under one of them would share it with an imported study. True (and the toast) when
// refused; the picker, a drop, the zone's click and Enter/Space all come through handleChoose or handleDrop.
function refusedWhileImporting() {
  if (!importing) return false;
  showToast(`${REVIEW_IMPORTING}.`);
  return true;
}

// The one entry point for the picker and a drop. Inserts at the front. Checked again here: an import can start while
// the picker is open or a dropped file is being read.
function addStudy({ name, data, path }) {
  if (refusedWhileImporting()) return;
  const id = nextId(getState().studies);
  setFilePayload(id, data);
  setState((state) => ({
    studies: [studyFromFile({ id, fileName: name, filePath: path ?? null }), ...state.studies],
    openId: id,
    screen: 'analysis',
    ...FRESH_VIEW,
  }));
}

async function handleChoose() {
  if (refusedWhileImporting()) return;
  try {
    const chosen = await selectFile();
    if (!chosen) return;
    addStudy(chosen);
  } catch (error) {
    showToast(`Could not open file: ${error.message}`);
  }
}

// The same extensions the native picker offers (main.js's select-file filter).
const FILM_EXTENSIONS = /\.(dcm|dicom|png|jpe?g|tiff?|bmp|webp)$/i;

async function handleDrop(files) {
  if (refusedWhileImporting()) return;
  if (files.length > 1) {
    showToast('Drop one film at a time.');
    return;
  }
  const file = files[0];
  if (!FILM_EXTENSIONS.test(file.name)) {
    showToast(`${file.name} is not a radiograph file type.`);
    return;
  }
  try {
    const path = pathForFile(file);
    const buffer = await file.arrayBuffer();
    addStudy({ name: file.name, data: new Uint8Array(buffer), path });
  } catch (error) {
    showToast(`Could not open file: ${error.message}`);
  }
}

function dropzone() {
  const chooseButton = el('button', {
    type: 'button', class: 'btn btn-primary btn-small',
    onClick: (event) => { event.stopPropagation(); handleChoose(); },
  }, 'Choose radiograph');
  // Import bundle… (bundle spec 5.1): the folder picker, then importBundleFrom. Its click stops at the button as
  // Choose's does, so the zone underneath does not open the film picker too. The zone is built once per mount and
  // update() does not rebuild it, so update() keeps this button's disabled state and title current through the
  // module-scope reference.
  importButton = el('button', {
    type: 'button', class: 'btn btn-small studies-import-bundle', 'data-find-key': 'import-bundle',
    onClick: (event) => {
      event.stopPropagation();
      chooseFolder().then((dir) => dir && importBundleFrom(dir))
        .catch((error) => showToast(error?.message || 'The import failed.'));
    },
  }, 'Import bundle…');
  const zone = el('div', {
    class: 'dropzone dropzone-clickable', tabindex: '0', 'aria-label': 'Choose a radiograph, or drop one here',
    onClick: () => handleChoose(),
    onKeydown: (event) => {
      if (event.target !== zone) return;
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); handleChoose(); }
    },
  },
    el('div', { class: 'dropzone-icon', innerHTML: UPLOAD_SVG }),
    el('div', { class: 'dropzone-text' },
      el('div', { class: 'dropzone-title' }, 'Drop a DICOM series or lateral radiograph'),
      el('div', { class: 'dropzone-subtitle' }, 'De-identified files only. Segmentation runs locally on the workstation.')),
    chooseButton, importButton);
  zone.addEventListener('dragover', (event) => { event.preventDefault(); zone.classList.add('dropzone-active'); });
  // dragleave also fires when the pointer crosses onto a child; the next dragover re-adds the
  // class, so the flicker is one frame and accepted.
  zone.addEventListener('dragleave', () => zone.classList.remove('dropzone-active'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('dropzone-active');
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) handleDrop(files);
  });
  return zone;
}

// The trailing cell of a row: a delete button for a real study, the two-step prompt while
// that study is the one being confirmed, an empty cell for a demo study (compiled in, never
// written -- there is nothing to delete). Every click inside stops at the cell so the row's
// own click cannot open the study underneath the prompt.
function actionCell(study, confirming) {
  if (study.source !== 'real') return el('div', { class: 'studies-cell-actions' });
  if (!confirming) {
    return el('div', { class: 'studies-cell-actions' },
      el('button', {
        type: 'button', class: 'icon-btn studies-delete',
        // Keyed so update()'s focus snapshot can give it back after a rebuild: Tab out of a
        // SUBJECT editor lands here, and the commit's rebuild would otherwise drop focus to
        // <body>. refreshTable() still finds it by its class selector.
        'data-find-key': `row-delete-${study.id}`,
        'aria-label': `Delete ${studyName(study)}`, title: 'Delete study', innerHTML: TRASH_SVG,
        onClick: (event) => { event.stopPropagation(); askToDelete(study.id); },
      }));
  }
  return el('div', {
    class: 'studies-cell-actions studies-cell-actions-confirming',
    onClick: (event) => event.stopPropagation(),
  },
    el('span', { class: 'studies-delete-prompt' }, 'Delete this study?'),
    el('button', {
      type: 'button', class: 'btn btn-small studies-delete-confirm', onClick: () => deleteStudy(study.id),
    }, 'Delete'),
    el('button', {
      type: 'button', class: 'btn btn-small studies-delete-cancel', onClick: () => cancelDelete(),
    }, 'Cancel'));
}

// The SUBJECT cell (studies-table spec 2026-09-10, section 7). Demo rows show the demo label and the DEMO
// pill and are not editable (never saved). A real row's cell is a click-to-edit target: a SINGLE
// click, because the row underneath opens the study on the first click of a double-click. The
// click stops at the cell, as the tick's and the trash button's do. While this row is the one
// being edited the cell IS the editor, pre-filled with the draft so a rebuild mid-word (a batch
// finishing, a run ending) loses nothing; update() restores its focus and caret by data-find-key.
function subjectCell(study) {
  const label = subjectLabel(study);
  if (study.source !== 'real') {
    return el('div', { class: 'studies-cell-subject' }, label, el('span', { class: 'pill-demo' }, 'DEMO'));
  }
  const name = studyName(study);
  if (editingSubject && editingSubject.id === study.id) {
    const input = el('input', {
      type: 'text', class: 'studies-subject-input', value: editingSubject.draft, spellcheck: false,
      'data-find-key': `subject-input-${study.id}`, 'aria-label': `Subject for ${name}`,
      onClick: (event) => event.stopPropagation(),
      onInput: (event) => { if (editingSubject && editingSubject.id === study.id) editingSubject = { id: study.id, draft: event.target.value }; },
      onKeydown: (event) => {
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commitSubject(study.id, 'next'); }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelSubjectEdit(); }
      },
      // Deferred: Chromium can fire this while the node is being replaced, and setState notifies
      // synchronously -- the name field and the drawer defer their commits for the same reason.
      // relatedTarget is where the browser is sending focus (Tab: this row's trash button). It is
      // read HERE, not from update()'s snapshot, because a blur listener runs mid-transition:
      // document.activeElement is <body> until the browser finishes, so the snapshot sees nothing
      // to restore, and the commit's rebuild then detaches the very node focus was headed for.
      // Focusing its rebuilt twin also makes Chromium abandon that pending move, which is what
      // keeps Tab out of the editor on the keyboard path instead of dropping it to <body>.
      // A rebuild's REMOVAL blur is not a user blur: mount() detaches the focused input and
      // Chromium blurs it, but update() has already re-created the editor with the draft, the
      // focus and the caret. The node is still IN the tree as it blurs, so it is tested in the
      // microtask instead: only a removal leaves it disconnected there -- Tab, a click elsewhere
      // and the window losing focus all leave it connected -- so skipping the commit on that one
      // path is what keeps a batch finishing mid-word from committing half a subject (spec 7.3).
      onBlur: (event) => {
        const key = event.relatedTarget instanceof Element ? event.relatedTarget.getAttribute('data-find-key') : null;
        queueMicrotask(() => {
          if (!input.isConnected && editingSubject && editingSubject.id === study.id) return;
          commitSubject(study.id, 'blur', key);
        });
      },
    });
    return el('div', { class: 'studies-cell-subject studies-subject-editing', onClick: (event) => event.stopPropagation() }, input);
  }
  const empty = label === DASH;
  return el('div', {
    class: `studies-cell-subject studies-subject-editable${empty ? ' studies-subject-empty' : ''}`,
    role: 'button', tabindex: '0', title: 'Click to edit subject', 'data-find-key': `subject-${study.id}`,
    'aria-label': `Subject for ${name}: ${empty ? 'none' : label}. Press Enter to edit`,
    onClick: (event) => { event.stopPropagation(); beginSubjectEdit(study.id); },
    onKeydown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); beginSubjectEdit(study.id); }
    },
  }, label);
}

// The FLAGS cell (2026-11-16, study flags spec section 4.3). A demo row shows the muted dash and is not editable (never
// saved). A real row at rest is a click-to-edit target exactly as the SUBJECT cell is: a SINGLE click that stops at the
// cell so the row underneath does not open the study. While this row is the one being edited the cell IS the editor,
// built from the draft in `editingFlags` so a rebuild mid-word (a batch finishing, a run ending) loses nothing; update()
// restores its focus and caret by data-find-key. Each callback replaces `editingFlags` through one of data/flags.js's
// pure transitions and repaints, and the editor's suggestion popup, which the table would clip, is kept in `flagsPopup`
// for update() to mount on the table's host (placeFlagsPopup). The row is rebuilt from the saved flags until the editor
// closes, so a row under a `No flags` filter stays where it is while it is edited (spec 4.3).
function flagsCell(study) {
  if (study.source !== 'real') return el('div', { class: 'studies-cell-flags' }, flagChips([]));
  const id = study.id;
  const name = studyName(study);
  if (editingFlags && editingFlags.id === id) {
    const live = getState();
    const { draft, text, active } = editingFlags;
    const choices = flagChoices({ inUse: flagsInUse(live.studies), draft, text });
    const { field, popup } = flagEditor({
      keyAttr: 'data-find-key', keyPrefix: `flags-${id}`, ariaLabel: `Flags for ${name}`,
      draft, text, choices, active, full: draft.length >= FLAGS_MAX,
      onText: (value) => changeFlagsEdit(id, (edit) => flagEditText(edit, value)),
      // (2026-11-16, the final review, I2) `rest`: the typed pieces that were not flags stay in the box.
      onAdd: (flags, rest) => changeFlagsEdit(id, (edit) => flagEditAdd(edit, flags, flagsInUse(getState().studies), rest)),
      onRemove: (index) => changeFlagsEdit(id, (edit) => flagEditRemove(edit, index)),
      onActive: (index) => changeFlagsEdit(id, (edit) => flagEditActive(edit, index, choices.length)),
      onDone: () => commitFlags(id, `flags-${id}`),
      onCancel: () => cancelFlagsEdit(),
      onLeave: (key) => commitFlags(id, key),
    });
    flagsPopup = popup;
    return el('div', { class: 'studies-cell-flags studies-flags-editing', 'data-flags-editing': id }, field);
  }
  const flags = cleanFlags(study.flags);
  return el('div', {
    class: 'studies-cell-flags studies-flags-editable',
    role: 'button', tabindex: '0', title: flagsRefusal() || 'Click to edit flags', 'data-find-key': `flags-${id}`,
    onPointerdown: (event) => { if (event.button === 0) flagsPressed = id; },
    'aria-label': `Flags for ${name}: ${flags.join(', ') || 'none'}. Press Enter to edit`,
    onClick: (event) => { event.stopPropagation(); beginFlagsEdit(id); },
    onKeydown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); beginFlagsEdit(id); }
    },
  }, flagChips(flags));
}

// `runningId` is state.running and `batch` is state.batch. displayStatus (data/status.js) applies
// spec 13.1's "or currently running" rule and (2026-10-01, issue #39) the batch's waiting films, so
// deriveStatus stays a pure function of the record.
function buildRow(study, runningId, selected, batch) {
  const status = displayStatus(study, runningId, batch);
  const unsupported = study.source === 'real' && study.measurements == null
    && runningId !== study.id && !inferenceView(study.view);
  // While this row is confirming a delete, the prompt takes every cell from WORKSPACE rightwards
  // (see .studies-cell-actions-confirming); the study, subject, region and view cells stay visible.
  // (2026-11-16, study flags) FLAGS joined the cells the prompt covers, so it is five cells now: WORKSPACE, FOLDER,
  // DATE, STATUS and FLAGS. All five are nulled together and the prompt's grid-column start is the 5th track, so the
  // placement cursor is still at 5 when the action cell is laid out (2026-10-19: the REGION cell
  // moved it from 4). Adding a VISIBLE cell before the prompt without moving that start line
  // would push the cursor past it and wrap the prompt onto a second row.
  const confirming = confirmingId === study.id;
  const row = el('div', {
    class: 'studies-row', role: 'button', tabindex: '0', 'data-study-id': study.id,
    onClick: () => openStudy(study),
    onKeydown: (event) => {
      // Escape anywhere in the row (its prompt buttons included) withdraws the prompt.
      if (event.key === 'Escape' && confirmingId === study.id) { event.preventDefault(); cancelDelete(); return; }
      // Enter/Space on the row itself opens the study. On one of the action buttons, the tick or
      // the subject cell they are that control's own activation and must reach it.
      if (event.target !== row) return;
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openStudy(study); }
    },
  },
    // No title: the SP-nnnn id keys the row (data-study-id) but is never shown to a person
    // (user decision 2026-09-12).
    el('div', { class: 'studies-cell-id' },
      // The tick (batch spec 7.2), on real rows only: a demo study has no film to segment, as it
      // has no delete control. The label's click stops at the label, so the row's own click does
      // not open the study; Space on the box is the box's own activation and already bypasses
      // the row's keydown handler (event.target !== row). toggleId returns a new array: the
      // store's selection -- the same paramSelected the Parameters grid ticks -- is replaced,
      // never mutated.
      study.source === 'real'
        ? checkbox({
          key: `row-${study.id}`, keyAttr: 'data-find-key', label: null, checked: selected.includes(study.id),
          ariaLabel: `Select ${studyName(study)}`,
          onClick: (event) => event.stopPropagation(),
          onChange: () => setState((s) => ({ paramSelected: toggleId(s.paramSelected, study.id) })),
        })
        : null,
      el('span', { class: 'studies-name study-name' }, studyName(study))),
    subjectCell(study),
    // The region a person set on the Analysis screen, else the one the run detected, else `Unknown`,
    // muted like an Unknown view (2026-10-19). cervical.js's regionKey owns the rule.
    el('div', { class: `studies-cell-region${regionKey(study) === 'unknown' ? ' studies-cell-unknown' : ''}` }, regionLabel(regionKey(study))),
    // A film with no view reads `Unknown`, muted (2026-10-19).
    el('div', { class: `studies-cell-view${study.view == null ? ' studies-cell-unknown' : ''}` }, study.view ?? 'Unknown'),
    confirming ? null : el('div', { class: 'studies-cell-workspace' }, workspaceLabel(study)),
    confirming ? null : el('div', { class: 'studies-cell-folder', ...(pathTitle(study) ? { title: pathTitle(study) } : {}) }, folderLabel(study)),
    confirming ? null : el('div', { class: 'studies-cell-date' }, formatDate(study.addedAt)),
    confirming ? null : el('div', {}, unsupported ? unsupportedViewBadge(study.view)
      : statusBadge(status, status === 'fail' ? failureTitle(study.processingError, study.processingErrorAt) : undefined)),
    confirming ? null : flagsCell(study),
    actionCell(study, confirming));
  return row;
}

// Why the table is empty (batch spec 7.5). 'search' and 'none' are what the file carried: they used
// to be one sentence, because the nine demo studies made a genuinely empty library unreachable, and
// now that an installed app opens with nothing, "No studies match that search." over a library the
// user has not filled yet would blame a search they never made. 'filters' is new -- a workspace or
// folder set with nothing left; (2026-10-19, header filters) now any header menu active, since only a combination
// of ticks can leave nothing. The search wording is pinned by tools/smoke/smoke-studies.mjs --
// keep it exactly. The 'none' string is byte-identical to the one the file always carried.
const EMPTY_COPY = {
  search: 'No studies match that search.',
  filters: 'No studies match these filters.',
  none: 'No studies yet — choose or drop a radiograph above, or load a workspace folder.',
};

// One header cell (studies-table spec 2026-09-10, section 6.3): the grid's sort control -- a button
// carrying the label and the up/down mark -- keyed for focus restore. `lead` goes before
// the button (the STUDY column's select-all). Clicking the active key flips the direction;
// another key sorts ascending (data/find.js toggleFindSort). The header cells stay plain divs,
// as the list's always were (ROADMAP section 5's accessibility pass owns the table semantics), so the
// state is on the button's title rather than an aria-sort the role would need.
function sortableHeader(key, label, sort, lead) {
  const active = sort.key === key;
  const button = el('button', {
    type: 'button', class: `param-sort${active ? ' is-active' : ''}`, 'data-find-key': `sort-${key}`,
    title: active
      ? (sort.dir === 'asc' ? 'Sorted ascending. Click to reverse' : 'Sorted descending. Click to reverse')
      : `Sort by ${label.toLowerCase()}`,
    onClick: () => setState((s) => ({ findSort: toggleFindSort(s.findSort, key) })),
  }, label, el('span', { class: 'param-sort-mark', 'aria-hidden': 'true' }, active ? (sort.dir === 'asc' ? ' \u25B4' : ' \u25BE') : ''));
  return el('div', { class: key === 'study' ? 'studies-head-study' : 'studies-th' }, lead ?? null, button);
}

// The words each menu's sort items read (spec section 3.2): the text columns sort A to Z, STATUS in workflow order.
const SORT_LABELS = Object.freeze({ status: Object.freeze(['Workflow order', 'Reverse']) });
const TEXT_SORT_LABELS = Object.freeze(['A to Z', 'Z to A']);

// What an active funnel's title says it keeps (spec section 3.2): the ticked labels in the menu's order, or the
// SUBJECT text as the contains rule applies it.
function filteredTitle(column, filters, options) {
  if (column === 'subject') return `Filtered: "${filters.subject.trim()}"`;
  const labels = (options[column] ?? []).filter((option) => filters[column].includes(option.value)).map((option) => option.label);
  return `Filtered: ${labels.join(', ')}`;
}

// A filterable header cell (2026-10-19, header filters; spec F1, section 3.2): the sort button exactly as
// sortableHeader builds it, then the funnel that opens the column's menu. `filters` is normaliseFindFilters' output
// and `options` findFilterOptions'. An active column (activeColumns: any tick, or SUBJECT text) reads in the accent
// with the number of its ticks, or a dot for the text. The menu itself is not mounted here but on the table's host
// (update()), because the table clips anything that hangs below its header row.
function filterHeader(column, label, sort, filters, options) {
  const cell = sortableHeader(column, label, sort);
  cell.classList.add('studies-th-filter');
  const name = label.toLowerCase();
  const active = activeColumns(filters).includes(column);
  const open = openMenu === column;
  cell.append(el('button', {
    type: 'button', class: `studies-funnel${active ? ' is-active' : ''}${open ? ' is-open' : ''}`,
    'data-find-key': `filter-${column}`, 'aria-haspopup': 'dialog', 'aria-expanded': String(open),
    'aria-label': `Filter by ${name}`, title: active ? filteredTitle(column, filters, options) : `Filter by ${name}`,
    onClick: () => toggleMenu(column),
  },
    el('span', { class: 'studies-funnel-icon', 'aria-hidden': 'true', innerHTML: FUNNEL_SVG }),
    active ? el('span', { class: 'studies-filter-count', 'aria-hidden': 'true' },
      column === 'subject' ? '\u2022' : String(filters[column].length)) : null));
  return cell;
}

// `emptyKind` is null (the library is empty), 'search' or 'filters'. `selected` is paramSelected.
// `sort` is state.findSort; the rows arrive already sorted by it. `batch` is state.batch. `filters` and `options` are
// the header menus' normalised ticks and offered values, for the funnels.
function buildTable(studies, runningId, emptyKind, selected, sort, batch, filters, options) {
  // An explicit arrow, not `studies.map(buildRow)`: map passes the index as the second
  // argument, so every row would receive its own position as `runningId` and the running
  // study would silently never be badged Processing. The arrow is load-bearing.
  const body = studies.length > 0
    ? studies.map((study) => buildRow(study, runningId, selected, batch))
    : [el('div', { class: 'studies-empty' }, EMPTY_COPY[emptyKind ?? 'none'])];
  // Select-all (batch spec 7.2) is about the VISIBLE real rows only, so it never ticks a film the
  // filter is hiding, and it is built only when there is one: the fresh dev library of demo
  // studies shows the plain heading. `ids` is this render's own array, captured by the handler;
  // withIds leaves ticks outside it alone. `checked` is read before setState: the rebuild it
  // triggers replaces this input.
  const ids = studies.filter((study) => study.source === 'real').map((study) => study.id);
  const picked = ids.filter((id) => selected.includes(id)).length;
  const selectAll = ids.length > 0
    ? checkbox({
      key: 'select-all', keyAttr: 'data-find-key', label: null, ariaLabel: 'Select all visible studies',
      checked: picked === ids.length, indeterminate: picked > 0 && picked < ids.length,
      onChange: (event) => {
        const on = event.target.checked;
        setState((s) => ({ paramSelected: withIds(s.paramSelected, ids, on) }));
      },
    })
    : null;
  return el('div', { class: 'studies-table card' },
    el('div', { class: 'studies-table-head' },
      // STUDY and DATE have no menu (spec section 3.1): the search box covers the name.
      sortableHeader('study', 'STUDY', sort, selectAll),
      filterHeader('subject', 'SUBJECT', sort, filters, options),
      filterHeader('region', 'REGION', sort, filters, options),
      filterHeader('view', 'VIEW', sort, filters, options),
      filterHeader('workspace', 'WORKSPACE', sort, filters, options),
      filterHeader('folder', 'FOLDER', sort, filters, options),
      sortableHeader('date', 'DATE', sort),
      filterHeader('status', 'STATUS', sort, filters, options),
      filterHeader('flags', 'FLAGS', sort, filters, options),
      el('div', {})),
    ...body);
}

function sameKey(a, b) {
  return a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]);
}

// The Find table's rows from a store snapshot: searched, filtered, then sorted (studies-table spec 2026-09-10,
// section 6), so `visible` is in the order the table shows it and the bar's buttons act in. One computation for
// update() and the export (bundle spec 4.2), so a bundle holds exactly the rows the person is looking at.
// (2026-10-19) The rows themselves come from data/find.js findVisible -- the one definition of the list's order,
// which the Analysis screen's previous / next steps through. `queried` (the search alone) is what the Parameters grid
// takes. (2026-10-19, header filters) The filters are the header menus' ticks, findFilters, normalised against the
// library as the menus show them; the list no longer reads the grid's paramFilters.
function findRows(live) {
  const studies = live.studies || [];
  const query = (live.query || '').trim().toLowerCase();
  const queried = studies.filter((study) => matchesQuery(study, query));
  const filters = normaliseFindFilters(live.findFilters, studies);
  const visible = findVisible(live);
  return { studies, query, queried, filters, visible };
}

// What refuses the bar's Delete and Export alike: a run, a batch or a bulk delete in flight, or studies not being
// saved (studies-table spec 2026-09-10, section 5; bundle spec 4.1). An import reading or placing files refuses them
// as a bulk delete does (ruling S25): its placement rewrites the sidecars and records they read.
function barBlocked(live) {
  return Boolean(live.running || live.batch || live.deletingStudies || importing || persistenceDisabledReason());
}

// Why Delete, Export and Import bundle… are refused, on their titles (ruling S23), in this order; '' when none of
// these is the reason. Each button then names its own empty case.
function waitTitle(live) {
  return live.batch ? WAIT_FOR_BATCH
    : live.running ? WAIT_FOR_RUN
    : persistenceDisabledReason() ? `Studies are not being saved: ${persistenceDisabledReason()}` : '';
}

// The live mount, or null when this screen is not on screen. See screens/analysis.js for why
// the subscription is module-scope and registered once: render() runs on every navigation.
// `host` is the table's container, so the delete helpers can hand focus back after a repaint.
let mounted = null;

// The id of the real study whose row shows the two-step delete prompt, or null. Module scope,
// not the store: it is one screen's transient UI, and a new key would change the contract's
// state shape. The store cannot see it, so update() lists it in its key explicitly and every
// change to it below repaints through refreshTable().
let confirmingId = null;
// The ids the bar's Delete prompt is confirming (studies-table spec 2026-09-10, section 5.3), or null.
// Captured at the click; update() withdraws it the moment the ticked visible set no longer
// matches them, so the prompt can never delete a set the user cannot see.
let confirmingSelected = null;
// The bar's pending Set region change ({ plan, region }) while its prompt is up, or null. Only a change that would
// clear saved results asks first.
let confirmingRegion = null;
// (2026-12-12, plan Task 8; design sections 3 and 4.7, HW21) The bar's Re-segment confirm while it is up, or null:
// { ids, phase: 'counting' | 'ready', counts?, token }. `ids` are the films the click captured (planResegment's),
// `phase` is 'counting' while their annotation files are read and 'ready' once `counts` ({ total, handFilms, unsaved,
// damaged }) are in, and `token` is the click's own number (resegmentToken), so a count that ends after its prompt was
// withdrawn or replaced is thrown away. Replaced, never mutated, and listed in update()'s key before bulkFlags. Reset
// wherever confirmingRegion is, and withdrawn when the ticked visible films no longer match `ids`.
let confirmingResegment = null;
let resegmentToken = 0;
// The SUBJECT cell being edited in place (spec 7.2): { id, draft }, or null. `draft` is the text typed
// so far, kept current by the input's own handler, so a rebuild mid-word re-creates the editor
// with it. Replaced, never mutated: it is compared by reference in update()'s key. Named
// `editingSubject`, not `editing`: the store has its own `editing` key (the viewer's edit mode),
// which this file spreads through FRESH_VIEW, and one name for the two would read as the other.
let editingSubject = null;
// (2026-11-16, study flags spec 4.3) The FLAGS cell being edited in place: { id, draft: string[], text: string,
// active: number } (the shape data/flags.js startFlagEdit returns, plus the row's id), or null. `draft` is the flags as
// edited so far, `text` what is typed in the box, `active` the highlighted suggestion (-1 for none). Replaced, never
// mutated -- every change is one of data/flags.js's pure transitions -- and compared by reference in update()'s key,
// which lists it right after editingSubject. Cleared on navigation with editingSubject. `flagsPopup` is the open
// editor's suggestion list, built with its cell and mounted by update() on the table's host (placeFlagsPopup).
let editingFlags = null;
let flagsPopup = null;
// (2026-11-16, study flags; ruling 9) The id whose resting FLAGS cell the pointer last pressed, or null: noted on the
// cell's pointerdown, which fires before an open editor's blur, so the commit that blur triggers can tell a press on the
// cell (open its editor) from Tab landing on it (leave it at rest). Replaced, never mutated, transient, and NOT in
// update()'s key. Cleared by whoever reads it, by beginFlagsEdit and on navigation, so a stale note never opens an
// editor on a later keyboard move. (2026-11-16, Task 7 review) Only a primary-button press is noted (a right-click fires
// pointerdown too but never a click), and beginSubjectEdit clears the note as beginFlagsEdit does: a press dragged off
// the cell before release fires no click either, and its note would otherwise open a flags editor when Tab later left a
// SUBJECT editor for that cell. (Ruling 12) The note names either target: a row id (a resting FLAGS cell) or BULK_BUTTON
// (the bar's Flag button, noted on its own primary-button pointerdown). The blur that makes an open editor commit
// repaints before mouseup and swallows that press's click, so commitFlags and commitSubject open what was pressed;
// Tab onto the button notes nothing and opens nothing. toggleBulkFlags clears it with the ordinary click.
let flagsPressed = null;
const BULK_BUTTON = 'flag-selected';
// (2026-11-16, study flags spec 4.3; FL18) The bar's flag list for the ticked films: { ids: string[], text: string,
// active: number }, or null when closed. `ids` is captured when the list opens and acts for as long as it stays open --
// under a filter by the flag being removed the rows leave the list as they lose it, and the open list must go on acting
// on the films it started with (update() only drops an id whose film left the library). `text` is the box, `active` the
// highlighted choice (-1 for none). Replaced, never mutated, listed in update()'s key before openMenu, cleared on
// navigation, and closed by Escape, a second click of the button or a press outside it (closeBulkOnOutsidePress).
let bulkFlags = null;
// True while an export writes its bundle (bundle spec 4.1): the button reads Exporting… and refuses a second one.
// Listed in update()'s key like the three above, but navigation does NOT clear it: the export carries on without
// the screen, and only its own `finally` may end it.
let exporting = false;
// True while an import reads the bundle and the local films and records, or places the confirmed files (bundle spec
// 5.3–5.8); like `exporting`, only the flow's own `finally` ends it. `pendingImport` is the plan the inline prompt
// confirms, `{ dir, inputs, options, plan, studies }`, or null: `inputs` are what importBundleFrom read (planImport's
// arguments but the options), `options` the prompt's boxes and conflict choice, `plan` planImport over both, and
// `studies` the library list the plan was computed against; update() withdraws the prompt once the store holds another
// (ruling S26), because the plan's new ids and its matches were made against that list. (Plan 2026-12-12 Task 10) Every
// toggle assigns a NEW pendingImport, re-planned from `inputs` without reading anything again: the repaint gate
// compares it by reference. `importButton` is the dropzone's Import bundle…, which update() does not rebuild.
let importing = false;
let pendingImport = null;
let importButton = null;
// (Plan 2026-12-12 Task 10; design section 3) The confirm's progress while it measures and writes the merged films,
// `{ phase: 'measuring' | 'writing', done, total }`, else null. A NEW object at each step, listed in update()'s key
// BEFORE bulkFlags (the key's last two slots are rewritten in place by position). Only confirmImport sets it.
let importProgress = null;
// (2026-10-19, header filters; spec section 3.2) The column whose header menu is open, or null: one menu at a time.
// Module scope like confirmingId and listed in update()'s key with it. `menuShows` is what the open menu was last
// drawn from (its column's offered values and ticks, as JSON), so update() can close it when something else changes
// what it shows; `menuWriting` is true across the menu's own store write, whose change the redrawn menu shows anyway.
let openMenu = null;
let menuShows = null;
let menuWriting = false;

subscribe((state) => {
  // Navigation withdraws an open prompt, an open editor and an open header menu along with the mount (opening a film
  // closes the menu, spec 3.2). The import prompt goes too: a plan left pending while a study is opened in edit mode
  // would merge over it on return (its `unsaved` set is the click's).
  if (state.screen !== 'studies') {
    mounted = null; confirmingId = null; confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
    editingSubject = null; editingFlags = null;
    flagsPopup = null; flagsPressed = null; bulkFlags = null;
    pendingImport = null; openMenu = null; menuShows = null; listenOutside(false); listenBulk(false);
    return;
  }
  if (mounted) mounted.update(state);
});

// ---- The header menus (2026-10-19, header filters; spec F1, section 3.2) ------------------------------------------

// The funnel's click: opens its column's menu, closing any other, with focus on the menu's first control; on the
// open menu's own funnel it closes it.
function toggleMenu(column) {
  if (openMenu === column) { closeMenu(column); return; }
  openMenu = column;
  menuShows = null;
  // (2026-11-16, the final review, T8) One popup at a time: a funnel opened by keyboard while the bar's flag list is open
  // closes the list (opening the list already closes a menu). Two open popups meant one Escape fired both document
  // listeners and two repaints fought over focus.
  bulkFlags = null;
  refreshTable(`[data-filter-menu="${column}"] [data-find-key]`);
}

// Escape, the close button and a sort item: the menu goes and focus returns to its funnel.
function closeMenu(column) {
  openMenu = null;
  menuShows = null;
  refreshTable(`[data-find-key="filter-${column}"]`);
}

// The menu's own writes to findFilters, merged over the normalised ticks (patchFindFilters' rule). `patch` receives
// the store state and returns the columns to replace.
function writeFindFilters(patch) {
  menuWriting = true;
  try {
    setState((s) => ({ findFilters: patchFindFilters(s.findFilters, s.studies, patch(s)) }));
  } finally {
    menuWriting = false;
  }
}

// A press outside the open menu closes it. A press on a funnel is left to that funnel's click, so another column's
// funnel opens its own menu in one click. Captured, so nothing on the page can stop it first.
// A press on the table's rows closes the menu and does NOT also open the row (ruling R9), but only because of how this
// works: the refreshTable() below rebuilds the table on the pointerdown, so the row the press landed on is replaced
// before its click arrives and the click finds nothing to open. Nothing else here guards the row; if the rebuild ever
// stopped replacing the row, that click would open it as well. smoke-reviewer.mjs section 2 pins the behaviour.
// (2026-10-19, final review; ruling R16) Only a press on the rows is swallowed that way. A press anywhere else -- the
// bar's Delete, Export or Segment, a column header's sort button or the select-all box, the search box, the tabs --
// closes the menu without a rebuild (its node goes, its funnel reads closed) and its click proceeds to its control, so
// one click both closes the menu and does what it says. The rebuilt header the click would otherwise land on is a new
// node, which is why the header is excluded from the rebuild along with everything outside the table.
function closeMenuOnOutsidePress(event) {
  if (openMenu === null) { listenOutside(false); return; }
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('.studies-filter-menu, .studies-funnel')) return;
  const column = openMenu;
  openMenu = null;
  menuShows = null;
  const onRows = Boolean(target && mounted?.host.contains(target) && !target.closest('.studies-table-head'));
  if (onRows) { refreshTable(); return; }
  listenOutside(false);
  if (!mounted) return;
  mounted.host.querySelectorAll('.studies-filter-menu').forEach((menu) => menu.remove());
  const funnel = mounted.host.querySelector(`[data-find-key="filter-${column}"]`);
  funnel?.setAttribute('aria-expanded', 'false');
  funnel?.classList.remove('is-open');
  mounted.menuClosedInPlace();
}

// Escape closes the open menu from wherever focus is (ruling R11): the menu's own Escape handler covers focus inside it
// and stops the event there, so this one, on the document in the bubble phase, takes the rest -- focus that left the
// menu by Shift+Tab from All, a click on its padding, the search box. It goes the menu's own way, closeMenu(), so focus
// lands on the funnel.
function closeMenuOnEscape(event) {
  if (openMenu === null) { listenOutside(false); return; }
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closeMenu(openMenu);
}

// Both listeners are registered only while a menu is open, together: update() keeps them in step with openMenu, and
// navigation removes them.
let listeningOutside = false;
function listenOutside(on) {
  if (on === listeningOutside) return;
  listeningOutside = on;
  if (on) {
    document.addEventListener('pointerdown', closeMenuOnOutsidePress, true);
    document.addEventListener('keydown', closeMenuOnEscape);
  } else {
    document.removeEventListener('pointerdown', closeMenuOnOutsidePress, true);
    document.removeEventListener('keydown', closeMenuOnEscape);
  }
}

// The open menu for `column`, its callbacks writing the store. A tick toggles over the NORMALISED column, so a stale
// tick for a value no longer offered never rides back in; All and None both clear the column (spec 3.1). A sort item
// sets the list's sort wholesale and closes the menu.
function buildMenu(column, live, filters, options) {
  return filterMenu({
    column, label: column, options: options[column] ?? [], ticked: column === 'subject' ? [] : filters[column],
    subjectText: filters.subject, match: column === 'flags' ? filters.flagsMatch : undefined, sortKey: live.findSort?.key, sortDir: live.findSort?.dir,
    sortLabels: SORT_LABELS[column] ?? TEXT_SORT_LABELS,
    onToggle: (value) => writeFindFilters((s) => ({ [column]: toggleId(normaliseFindFilters(s.findFilters, s.studies)[column], value) })),
    onAll: () => writeFindFilters(() => ({ [column]: [] })),
    onNone: () => writeFindFilters(() => ({ [column]: [] })),
    onSubject: (subject) => writeFindFilters(() => ({ subject })),
    // (2026-11-16, study flags; FL17) The FLAGS menu's any / every choice, written like a tick.
    onMatch: (value) => writeFindFilters(() => ({ flagsMatch: value })),
    // Closed before the write, so the sort's own repaint already draws the list without the menu.
    onSort: (dir) => {
      openMenu = null;
      setState({ findSort: { key: column, dir } });
      closeMenu(column);
    },
    onClose: () => closeMenu(column),
  });
}

// Mounts the menu as the table host's last child, just below the header row and from its column's header cell. Inside
// the table it would be clipped: .studies-table scrolls sideways and so clips below its header row. Positioned against
// the host, it scrolls with the list; it is kept inside the host's width, so the STATUS menu opens leftwards from the
// right edge.
function placeMenu(host, menu, column) {
  host.append(menu);
  const cell = host.querySelector(`[data-find-key="filter-${column}"]`)?.closest('.studies-th');
  const head = cell?.closest('.studies-table-head');
  if (!cell || !head) return;
  const hostRect = host.getBoundingClientRect();
  const left = Math.max(0, Math.min(cell.getBoundingClientRect().left - hostRect.left, hostRect.width - menu.offsetWidth));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(head.getBoundingClientRect().bottom - hostRect.top + 4)}px`;
}

// (2026-11-16, study flags spec 4.3) The open flags editor's suggestion list, mounted as the table host's last child
// under its cell and positioned as placeMenu positions a menu: inside the table it would be clipped, because
// .studies-table scrolls sideways and so clips below its rows (the last row's list included). Left edge on the cell,
// kept inside the host's width, top at the cell's bottom plus 4px. Called after every repaint and after refreshTable's
// focus move, which can scroll the table sideways. Nothing is mounted when the row is not on screen (a search or filter
// has hidden it; the draft is kept and the list returns with the row).
function placeFlagsPopup() {
  if (!mounted || !flagsPopup || !editingFlags) return;
  const host = mounted.host;
  const cell = host.querySelector(`.studies-flags-editing[data-flags-editing="${CSS.escape(editingFlags.id)}"]`);
  if (!cell) return;
  host.append(flagsPopup);
  const hostRect = host.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const left = Math.max(0, Math.min(cellRect.left - hostRect.left, hostRect.width - flagsPopup.offsetWidth));
  flagsPopup.style.left = `${Math.round(left)}px`;
  flagsPopup.style.top = `${Math.round(cellRect.bottom - hostRect.top + 4)}px`;
  // (2026-11-16, the final review, M2) The highlighted suggestion stays in view inside the list.
  revealActiveChoice(flagsPopup);
}

// Repaint the bar and the table from the current store after module-scope UI state changes.
// Called from DOM event handlers only, never from inside a subscriber. The repaint replaces the
// nodes, which drops keyboard focus onto the body; `focusSelector` names the node that gets it
// back -- in the table, on the bar or in the dropzone (Import bundle…). A text input that gets it
// also gets its text selected: that is how a fresh SUBJECT editor opens (spec 7.2).
function refreshTable(focusSelector) {
  if (!mounted) return;
  mounted.update(getState());
  if (focusSelector) {
    const target = mounted.host.querySelector(focusSelector) ?? mounted.bar.querySelector(focusSelector)
      ?? mounted.zone.querySelector(focusSelector);
    if (target) {
      target.focus();
      if (target instanceof HTMLInputElement && target.type === 'text') target.select();
    }
  }
  placeFlagsPopup();
}

// Focus lands on CANCEL, not Delete. The repaint drops focus to <body>, so something must
// take it; the safe half of a destructive pair is the one that may be triggered by a stray
// Enter or Space. Delete is one Tab (or one click) away, and its own :focus-visible ring
// makes the difference visible before it is pressed. An import in flight refuses it as a bulk delete does (ruling
// S25): its placement may be writing this study's sidecar and record.
function askToDelete(id) {
  if (getState().deletingStudies || importing) return;
  confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
  confirmingId = id;
  refreshTable('.studies-delete-cancel');
}

function cancelDelete() {
  const id = confirmingId;
  confirmingId = null;
  refreshTable(id ? `.studies-row[data-study-id="${id}"] .studies-delete` : null);
}

// Confirmed. The order is load-bearing: refuse a study whose run is in flight; the sidecar
// first, so a failure there leaves the record, its film and every cache exactly as they were;
// then the renderer caches keyed by this id (the viewer's snapshot and /measure bookkeeping,
// then bytes and bitmaps); then ONE setState that removes the record -- the persistence
// subscriber in renderer/main.js writes the new list, nothing here calls saveStudies. With
// persistence disabled the sidecar is left alone on purpose: a sidecar under this id may
// belong to the newer library this build cannot read, and the disabled saver writes nothing.
async function deleteStudy(id) {
  if (getState().deletingStudies || importing) return;
  confirmingId = null;
  // Read the name before the record leaves the list -- the toast below fires after the setState
  // that removes it, and the user knows this study by its name, not by SP-nnnn.
  const study = getState().studies.find((s) => s.id === id);
  const label = studyName(study ?? { id });
  // (Final review FW-8) Its own run, or a turn still to come in a live batch: a Re-segment batch reaches segmented films,
  // whose turn reads the annotation file this delete would remove (and a delete refused later has already removed it).
  if (getState().running === id || isQueued(getState().batch, id)) {
    showToast('Wait for the segmentation to finish before deleting this study.');
    // The row is still there, so hand focus back to its trash button, as cancelDelete does;
    // a bare refreshTable() would drop the keyboard user onto <body>.
    refreshTable(`.studies-row[data-study-id="${id}"] .studies-delete`);
    return;
  }
  if (!persistenceDisabledReason()) {
    try {
      await deletePrediction(id);
      // (2026-10-10, level editor) the film's label record goes with its sidecar, inside the same try. A failed
      // sidecar delete leaves the record, its film and every cache as they were. A failed label-record delete
      // comes after the sidecar's has succeeded: the record, its label file and the caches stay, but the sidecar
      // is gone, so once the cached film is dropped its stored image cannot be restored (FILM UNAVAILABLE) until
      // the film is run again.
      // (2026-11-16, the final review, I1) Every label-record write in flight ends first (a flag update walking a bulk
      // change, a Save edits, a Mark reviewed write), and the file is read from the live study after it: a write that
      // ended meanwhile may have given the study its first record. Awaited here, directly before the record is removed,
      // so a flag update that starts after the removal finds no file and writes none. This delete takes no flag lock:
      // `deletingStudies` would also make a running batch's next film fail ("Wait for study deletion to finish."), and a
      // single-row delete is allowed during a batch; see the final fix report.
      await recordWritesSettled();
      const file = getState().studies.find((s) => s.id === id && s.addedAt === study?.addedAt)?.labelFile ?? study?.labelFile;
      if (file) await deleteLabelRecord(file);
    } catch (error) {
      showToast(`Could not delete the saved segmentation: ${error.message}`);
      refreshTable(`.studies-row[data-study-id="${id}"] .studies-delete`);
      return;
    }
  }
  // The check above is stale: the awaits open a window in which a batch started meanwhile (the delete holds no lock)
  // can reach this study, pass segmentStudy's own identity check and start its run (batch spec 8.2/11). Tearing the
  // record down now would leave the finished run's sidecar and prediction snapshot behind under an id the next film can
  // reuse. So refuse late, exactly as the early check does: the record stays and the run segments it. (Final review
  // FW-8) A film already queued when the delete began is refused by the early check, before anything is deleted; only a
  // batch started during these awaits can still find its files gone here.
  if (getState().running === id) {
    showToast('Wait for the segmentation to finish before deleting this study.');
    refreshTable(`.studies-row[data-study-id="${id}"] .studies-delete`);
    return;
  }
  forgetPrediction(id);
  releaseStudy(id);
  // The screen is already 'studies'. Naming it again is a no-op for the router (same value,
  // no remount) and covers the one gap the await above opens: the open study deleted from
  // the list must not stay on an Analysis screen that has no record behind it.
  setState((s) => ({
    studies: s.studies.filter((x) => x.id !== id),
    // nextId is max+1 over the surviving records, so deleting the highest-numbered study puts
    // its id straight back in circulation; a tick left behind here would land on the next film
    // added, which would arrive on the Parameters grid already selected. withIds returns a new
    // array -- the selection is replaced, never mutated.
    paramSelected: withIds(s.paramSelected, [id], false),
    ...(s.openId === id ? { openId: null, screen: 'studies', ...FRESH_VIEW } : {}),
  }));
  showToast(`Deleted ${label}`);
}

// The bar's Delete (studies-table spec 2026-09-10, section 5): the ticked VISIBLE real rows, captured
// here so the prompt names exactly what the button said. Focus lands on Cancel, as the row
// prompt's does; the open subject editor closes uncommitted only if it was on one of these rows,
// which the rebuild handles by dropping the row.
function askToDeleteSelected(ids) {
  if (getState().deletingStudies || ids.length === 0) return;
  confirmingId = null;
  confirmingSelected = ids;
  refreshTable('[data-find-key="delete-cancel"]');
}

// The bar's Set region (the bulk form of the Analysis screen's Region select). `targets` are the ticked visible real
// studies. A change that clears saved results waits for the prompt; one that clears nothing applies at once.
function askToSetRegion(targets, region) {
  const plan = planRegionChange(targets, region);
  if (plan.ids.length === 0) { showToast(regionChangeToast(plan, region)); return; }
  if (plan.cleared === 0) { applyRegion(plan, region); return; }
  confirmingId = null; confirmingSelected = null;
  confirmingRegion = { plan, region };
  refreshTable('[data-find-key="region-cancel"]');
}

function applyRegion(plan, region) {
  confirmingRegion = null; confirmingResegment = null;
  const live = getState();
  // The prompt captured its ids; a run or batch that started since must not have its film's record changed under it.
  if (barBlocked(live)) { refreshTable(); showToast(waitTitle(live) || 'Wait for the current work to finish.'); return; }
  for (const id of plan.ids) { forgetPrediction(id); forgetLevelEditor(id); }
  setState((s) => ({ studies: applyRegionChange(s.studies, plan.ids, region) }));
  refreshTable();
  showToast(regionChangeToast(plan, region));
}

function cancelDeleteSelected() {
  confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
  refreshTable('[data-find-key="delete"]');
}

// ---- Re-segment (2026-12-12, hand work through re-runs, plan Task 8; design sections 3 and 4.7) ---------------------

// What refuses the confirm's Re-segment, re-checked at its click: a run, a batch, a bulk delete, or a bundle import or
// export in flight (`importing` while one reads or places files, flagsBusy while either holds the flags lock).
// startBatch itself does not refuse during an import, and every turn of a batch started then would be skipped as
// 'wait for the import to finish'. Not barBlocked: a session whose studies are not being saved may re-segment, as it
// may segment.
function resegmentBlocked(live) {
  return Boolean(live.running || live.batch || importing || live.flagsBusy || live.deletingStudies);
}

// The bar's Re-segment N selected: `ids` are planResegment's, captured at the click. The prompt takes the bar's place
// at once, reading COUNTING_TEXT, while countResegment reads the films' annotation files; focus lands on its Cancel.
// Refused silently while an import or export holds the flags lock (the button is disabled then too).
function askToResegment(ids) {
  if (importing || getState().flagsBusy || !Array.isArray(ids) || ids.length === 0) return;
  confirmingId = null; confirmingSelected = null; confirmingRegion = null;
  const token = ++resegmentToken;
  confirmingResegment = { ids, phase: 'counting', token };
  refreshTable('[data-find-key="resegment-cancel"]');
  countResegment(ids, token);
}

// (HW21, design section 4.7) The prompt's counts, read the way the run core (screens/analysis.js segmentStudy) reads
// each film at its turn, so the prompt says what the batch will do:
// - damaged: the film names an annotation file whose read is damaged (a rejected read is damaged), or what it read is
//   not a record this app reads (recordProblem). A damaged film is counted nowhere else;
// - unsaved: hasUnsavedEdits with the unsaved reads (plan Task 3): the editor holding the film's levels, and, only when
//   its qc says landmark edits were committed, the old model (the prediction snapshot, else the stored result; a
//   rejected read gives null) and the parsed file (null when the study names none or it is missing);
// - handFilms: the file read whole and some hand level of it in the film's own region (handShown, the film as carrier),
//   for a film that is not unsaved (final review M8-4: an unsaved film is skipped, so its levels are not "kept").
// The films are read one after another; once the prompt was withdrawn or replaced (its token no longer matches) the
// count stops and its result is thrown away. A film deleted or re-added meanwhile is counted nowhere: its turn skips
// it.
async function countResegment(ids, token) {
  const ours = () => confirmingResegment !== null && confirmingResegment.token === token;
  const counts = { total: ids.length, handFilms: 0, unsaved: 0, damaged: 0 };
  for (const id of ids) {
    if (!ours()) return;
    const study = getState().studies.find((item) => item.id === id);
    if (!study) continue;
    let record = null;
    if (study.labelFile) {
      let read;
      try {
        read = await readLabelRecord(study.labelFile);
      } catch {
        read = { status: 'damaged' };
      }
      if (read?.status === 'ok' && recordProblem(read.record) === null) record = read.record;
      else if (read?.status !== 'missing') { counts.damaged += 1; continue; }
    }
    let oldModel = null;
    if (study.qc?.manual_edits?.landmarks) {
      oldModel = getPrediction(id)?.geometry ?? null;
      if (!oldModel) {
        try {
          const read = await predictionFacts(id);
          oldModel = read?.status === 'ok' ? read.facts?.geometry ?? null : null;
        } catch {
          oldModel = null;
        }
      }
    }
    const live = getState();
    const film = live.studies.find((item) => item.id === id && item.addedAt === study.addedAt);
    if (!film) continue;
    // (Final review M8-4) A film skipped with unsaved edits is counted there alone, so the prompt's counts add up.
    if (hasUnsavedEdits({ held: editorHoldsEdits(live, id), study: film, oldModel, record })) {
      counts.unsaved += 1;
      continue;
    }
    const shown = record ? handShown({ hand: handLevels(record), region: studyRegion(film), carrier: film }) : [];
    if (shown.length > 0) counts.handFilms += 1;
  }
  if (!ours() || confirmingResegment.phase !== 'counting') return;
  confirmingResegment = { ...confirmingResegment, phase: 'ready', counts };
  refreshTable();
}

// Cancel and Escape: the prompt goes and focus returns to the button.
function cancelResegment() {
  confirmingResegment = null;
  refreshTable('[data-find-key="resegment"]');
}

// The confirm's Re-segment: refused silently while resegmentBlocked holds (the button is disabled then too); otherwise
// the prompt goes and the batch starts over the captured ids. startResegment sets the batch before its first await, so
// the bar already shows the progress group, and focus lands on its Stop when the replaced button dropped it.
function confirmResegment() {
  const pending = confirmingResegment;
  if (!pending || pending.phase !== 'ready' || resegmentBlocked(getState())) return;
  confirmingResegment = null;
  startResegment(pending.ids);
  refreshTable(ifFocusDropped('[data-find-key="stop"]'));
}

// The old deleteAllStudies with two differences (spec 5.4): the targets are the captured ids, re-read
// from the live store so a study deleted meanwhile is simply absent, and the search is NOT cleared
// (delete-all cleared it because nothing was left to search). Everything else is kept exactly:
// deletingStudies is set before the first await, so run, batch and bulk delete stay mutually
// exclusive (startBatch and segmentStudy both refuse on it); the sidecars go through
// deleteStudyBatch, which never deletes a source film; the caches keyed by each deleted id are
// dropped; ONE setState removes the records, prunes their ticks (nextId reuses a freed id at
// once, so a tick left behind would land on the next film added) and closes a deleted open or
// compared study. The persistence subscriber in renderer/main.js writes the new list.
async function deleteSelectedStudies(ids) {
  // The ids are the prompt's, captured at the click; update() can withdraw confirmingSelected
  // between that click and this call, so the confirm handler can arrive holding null and
  // `new Set(null)` would throw. Withdraw the prompt and hand focus back to Delete, exactly as an
  // empty target set below does.
  if (!Array.isArray(ids) || ids.length === 0) { confirmingSelected = null; confirmingRegion = null; confirmingResegment = null; refreshTable('[data-find-key="delete"]'); return; }
  const live = getState();
  if (barBlocked(live)) return;
  const wanted = new Set(ids);
  const targets = live.studies.filter((study) => study.source === 'real' && wanted.has(study.id));
  confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
  confirmingId = null;
  if (targets.length === 0) { refreshTable('[data-find-key="delete"]'); return; }
  setState({ deletingStudies: true });
  try {
    // (2026-11-16, the final review, I1) deletingStudies now refuses every new flag change; a flag update already
    // walking its films, or a Save edits or Mark reviewed write, ends before any record is removed. The targets are read
    // again after it, so a record a write in flight gave a study is the one removed.
    await recordWritesSettled();
    const settled = getState().studies.filter((study) => study.source === 'real' && wanted.has(study.id));
    const { deleted, failed } = await deleteStudyBatch(settled, { deletePrediction, deleteLabelRecord });
    const removed = new Set(deleted);
    for (const id of removed) { forgetPrediction(id); releaseStudy(id); }
    setState((current) => ({
      studies: current.studies.filter((study) => !removed.has(study.id)),
      deletingStudies: false,
      paramSelected: withIds(current.paramSelected, [...removed], false),
      ...(removed.has(current.openId) ? { openId: null, screen: 'studies', ...FRESH_VIEW } : {}),
      ...(removed.has(current.compareId) ? { compareId: null } : {}),
    }));
    const count = `${deleted.length} ${deleted.length === 1 ? 'study' : 'studies'}`;
    showToast(failed.length
      ? `Deleted ${count}. ${failed.length} could not be deleted and remain in the library: ${failed[0].message}`
      : `Deleted ${count}. Original image files were kept.`);
  } finally {
    if (getState().deletingStudies) setState({ deletingStudies: false });
  }
}

// ---- Export (annotation bundle spec 2026-10-15, section 4) -------------------------------------------

// `selector` when the repaint in flight dropped focus to <body> (a disabled or replaced button cannot hold it), else
// null: the closing rule of the export and the import, so a person who moved on to the search box keeps their caret.
function ifFocusDropped(selector) {
  return !document.activeElement || document.activeElement === document.body ? selector : null;
}

// The export minus the folder picker, exported so the smoke suite can drive it without the native dialog (PB7).
// The rows are read again from the live store when the picker closes: the ticked visible real rows, else every
// visible real row (rowsToExport, B6; planExport drops demo studies as well). Silent when blocked, already exporting
// or with nothing to export -- the button is disabled in all three. `exporting` is set before the first await, so a
// second call cannot start a second export. The api's rejection is a display-ready sentence, toasted as is. The
// closing repaint hands focus back to the button only when the in-flight repaint dropped it to <body> (a disabled
// button cannot hold it); a person who moved on to the search box meanwhile keeps their caret.
export async function exportBundleTo(parentDir) {
  const live = getState();
  if (exporting || barBlocked(live)) return;
  const rows = rowsToExport(findRows(live).visible.filter((study) => study.source === 'real'), live.paramSelected);
  if (rows.length === 0) return;
  // (2026-11-16, the final review, M6) The locks are set inside the try: a subscriber throwing on the first repaint
  // must not leave flags refused for the session, and only this finally releases them.
  try {
    exporting = true;
    setFlagsBusy('export'); // flag edits are refused while the export runs; the same finally releases it
    refreshTable('[data-find-key="export-bundle"]');
    // (2026-11-16, the final review, I1) The lock stops new flag changes; a flag update still walking its films (or a
    // Save edits) ends before the records are copied, so every bundled record carries its study's flags.
    await recordWritesSettled();
    const { name, entries } = planExport(rows, new Date());
    const result = await exportBundle({ parent: parentDir, name, entries, appVersion: appVersion() });
    showToast(exportMessage(result));
  } catch (error) {
    showToast(error?.message || 'The export failed.');
  } finally {
    exporting = false;
    setFlagsBusy(null);
    refreshTable(ifFocusDropped('[data-find-key="export-bundle"]'));
  }
}

// ---- Import (annotation bundle spec 2026-10-15, section 5) -------------------------------------------

// The file names and film digests a bundle's entries carry (ruling S27): a name is the entry study's, else its
// manifest row's; a digest is the row's film_sha256, else the one the entry study's result was made on.
function bundleKeys(entries) {
  const names = new Set();
  const hashes = new Set();
  for (const entry of entries) {
    const name = entry?.study?.fileName ?? entry?.manifest?.file_name;
    if (typeof name === 'string') names.add(name);
    for (const digest of [entry?.manifest?.film_sha256, localFilmHash(entry?.study)]) {
      if (typeof digest === 'string') hashes.add(digest);
    }
  }
  return { names, hashes };
}

// PB3's first read: each local real study's film digest, `{ [id]: sha256|null }`. A study whose result names none and
// that shares a bundle entry's file name has its film hashed by the main process, at most 500 paths a call (the
// channel's limit); a film that cannot be read stays null, which matches nothing.
async function readLocalHashes(locals, names) {
  const hashes = {};
  const idsByPath = new Map();
  for (const study of locals) {
    hashes[study.id] = localFilmHash(study);
    const unread = hashes[study.id] === null && typeof study.filePath === 'string' && study.filePath !== '';
    if (!unread || !names.has(study.fileName)) continue;
    idsByPath.set(study.filePath, [...(idsByPath.get(study.filePath) ?? []), study.id]);
  }
  const paths = [...idsByPath.keys()];
  for (let start = 0; start < paths.length; start += 500) {
    const batch = paths.slice(start, start + 500);
    const read = await hashFilms(batch);
    for (const file of batch) for (const id of idsByPath.get(file)) hashes[id] = read?.[file] ?? null;
  }
  return hashes;
}

// Whether a local real study may be one of the bundle's films: its film digest or its file name is one a bundle entry
// carries (ruling S27, a superset of what planImport's matching needs). Only these are read for the plan.
const importCandidate = (study, { names, hashes }, localHashes) => hashes.has(localHashes[study.id]) || names.has(study.fileName);

// PB3's second read (plan 2026-12-12 Task 10): the label record of every candidate study with one, read whole through
// read-label-record, `{ [id]: { status: 'ok', record } | { status: 'missing' } | { status: 'damaged' } }`. A read that
// REJECTS (the file locked or not permitted) is damaged for that film alone (P14, HW19): the planner skips it as
// `annotation file damaged` rather than merging over a record nobody could read.
async function readLocalRecords(locals, keys, localHashes) {
  const records = {};
  for (const study of locals) {
    if (typeof study.labelFile !== 'string' || study.labelFile === '') continue;
    if (!importCandidate(study, keys, localHashes)) continue;
    try {
      const read = await readLabelRecord(study.labelFile);
      records[study.id] = ['ok', 'missing', 'damaged'].includes(read?.status) ? read : { status: 'damaged' };
    } catch (_error) {
      records[study.id] = { status: 'damaged' };
    }
  }
  return records;
}

// (Plan 2026-12-12 Task 10, P16) The facts of each candidate's stored result (prediction-facts: its id, image size and
// geometry), for the films with a model result (one whose last run failed included: final review FW-7) or committed
// landmark edits, `{ [id]: facts|null|{ status: 'damaged' } }`.
// Facts are kept only when the sidecar is the study's own (`predictionId` equal, absent read as null on both sides): a
// stored result that is not the study's (a cut-off import, a failed save), like a missing one, is null, so the planner
// takes the bundle's instead. (Final review FW-5) A read that was refused or rejects, or a sidecar that is not a stored
// result, is `{ status: 'damaged' }` for that film alone, and the planner skips the film by name rather than replace a
// result it could not read.
async function readLocalFacts(locals, keys, localHashes) {
  const facts = {};
  for (const study of locals) {
    if (!importCandidate(study, keys, localHashes)) continue;
    if (!hasStoredImage(study) && study.qc?.manual_edits?.landmarks !== true) continue;
    let read;
    try {
      read = await predictionFacts(study.id);
    } catch (_error) {
      read = { status: 'damaged' };
    }
    if (read?.status === 'ok' && read.facts) {
      facts[study.id] = (read.facts.predictionId ?? null) === (study.predictionId ?? null) ? read.facts : null;
    } else {
      facts[study.id] = read?.status === 'missing' ? null : { status: 'damaged' };
    }
  }
  return facts;
}

// (HW12, design section 4.6) The candidates with unsaved edits, read the way the Re-segment confirm reads them: an
// editor holding the film's levels, or committed landmark edits made after its last save, tested against the old model
// (the prediction snapshot, else the stored result's facts) and the parsed annotation file. Against `state`, the store
// as it is once every read is in.
function unsavedIds(state, locals, keys, localHashes, { localRecords, localFacts }) {
  const ids = new Set();
  for (const study of locals) {
    if (!importCandidate(study, keys, localHashes)) continue;
    const read = localRecords[study.id];
    const oldModel = getPrediction(study.id)?.geometry ?? localFacts[study.id]?.geometry ?? null;
    const record = read?.status === 'ok' ? read.record : null;
    if (hasUnsavedEdits({ held: editorHoldsEdits(state, study.id), study, oldModel, record })) ids.add(study.id);
  }
  return ids;
}

// The import minus the folder picker, exported so the smoke suite can drive it without the native dialog (PB7). Silent
// when an import or export is in flight, a plan is already waiting, or the bar is blocked: the button is disabled in
// each. `importing` is set before the first await (the button reads Importing…, S30) and refuses the bar's other
// actions and the film add paths meanwhile (S25, S28); both Delete prompts are withdrawn. The bundle is read, then the
// local digests and records PB3 names, then planImport over the library as it was at the click. A library that changed
// during the reads makes the plan stale and says so (S29); otherwise a plan with nothing to add, merge or flag is a
// toast, anything else waits in the bar's inline prompt for Import or Cancel. The api's rejections are display-ready
// sentences, toasted as is. (Plan 2026-12-12 Task 10) The reads for the merge come before the plan: the candidates'
// records whole, their stored results' facts (their own only, P16), and which of them hold unsaved edits (HW12). None of
// these rejects the whole import: a read that fails is damaged, or null, for that film alone. The prompt opens with
// DEFAULT_IMPORT_OPTIONS. A run, a batch (Segment or Re-segment) or a bulk delete refuses the import (barBlocked), as
// the button is disabled for them.
export async function importBundleFrom(dir) {
  const state = getState();
  if (exporting || pendingImport || barBlocked(state)) return; // barBlocked holds `importing` (S25)
  // (2026-11-16, the final review, M6) The locks are set inside the try, so only its finally can be the one to end them.
  try {
    importing = true;
    setFlagsBusy('import');
    confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
    confirmingId = null;
    refreshTable();
    // (2026-11-16, the final review, I1) Label-record writes in flight end before the local records are read for the
    // plan: a record read mid-write would be planned against a state about to change.
    await recordWritesSettled();
    const bundle = await readBundle(dir);
    const locals = state.studies.filter((study) => study.source === 'real');
    const keys = bundleKeys(bundle.entries);
    const localHashes = await readLocalHashes(locals, keys.names);
    const localRecords = await readLocalRecords(locals, keys, localHashes);
    const localFacts = await readLocalFacts(locals, keys, localHashes);
    // A film with unsaved edits is left alone (HW12; spec 5.4): its levels are not yet on disk, and a merge would
    // release them.
    const unsaved = unsavedIds(getState(), locals, keys, localHashes, { localRecords, localFacts });
    const inputs = { bundle, studies: state.studies, localHashes, localRecords, localFacts, unsaved };
    const options = { ...DEFAULT_IMPORT_OPTIONS };
    const plan = planImport({ ...inputs, options });
    // Ruling S29: its ids and matches were made against the list read at the click; one changed meanwhile (a subject
    // typed in place) is not offered, and the person is told why nothing appeared.
    if (getState().studies !== state.studies) {
      showToast('The library changed while the bundle was being read. Import it again.');
    } else if (nothingToImport(plan)) {
      showToast(nothingToImportMessage(plan));
    } else {
      pendingImport = { dir, inputs, options, plan, studies: state.studies };
      confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
      confirmingId = null;
      refreshTable('[data-find-key="import-cancel"]');
    }
  } catch (error) {
    showToast(error?.message || 'The import failed.');
  } finally {
    importing = false;
    setFlagsBusy(null);
    refreshTable(pendingImport ? '[data-find-key="import-cancel"]' : ifFocusDropped('[data-find-key="import-bundle"]'));
  }
}

// (Plan 2026-12-12 Task 10) A plan with nothing to add, merge or flag. importBundleFrom never offers one (its toast is
// nothingToImportMessage), and a toggle that leaves nothing shows that message in the prompt and disables Import:
// importPromptText has no all-zero sentence.
function nothingToImport(plan) {
  return plan.add.length + plan.merge.length + plan.flag.length === 0;
}

function cancelImport() {
  pendingImport = null;
  refreshTable('[data-find-key="import-bundle"]');
}

// (Plan 2026-12-12 Task 10; design section 3, HW5) An option box or the conflict choice changed: a NEW pendingImport,
// re-planned from what importBundleFrom read (planImport over `inputs` with the new options; nothing is read again),
// then the prompt is redrawn with focus on the control that changed.
function setImportOption(patch, key) {
  if (!pendingImport) return;
  const options = { ...pendingImport.options, ...patch };
  pendingImport = { ...pendingImport, options, plan: planImport({ ...pendingImport.inputs, options }) };
  refreshTable(`[data-find-key="${key}"]`);
}

// The confirm's fixed sentences and reasons. Never an error's own message: a file error can carry a path.
const BACKUP_FAILED = 'its saved segmentation could not be read';
const NOT_PLACED = 'its files could not be placed';
const RESTORE_FAILED = 'its own stored result could not be put back';
const IMPORT_STOPPED = 'The import stopped part-way. Import the bundle again to finish it.';
// The least time between two redraws of the import's count (see confirmImport's progress).
const PROGRESS_PAINT_MS = 200;

// The prompt's Import, exported for the smoke suite (PB7). (Plan 2026-12-12 Task 10; design section 4.8, P7, P19, P20,
// PB4) In this order:
// 1. The locks (`importing`, the flags lock, which also locks the Analysis screen), and a beforeunload listener that
//    refuses to close the window while the import runs, then every label-record write in flight ends.
// 2. Every merge is measured (data/import-merge.js measureMerges): geometry only, nothing on disk changes. A film that
//    fails is named and goes no further.
// 3. Each bundle-base merge still in has its own stored result copied aside by the main process. A film whose copy
//    failed is named and goes no further: the bundle's result is never placed over a result that cannot be put back.
// 4. The files are placed (actionsToPlace: the adds' actions and those of the merges still in). A merge whose sent
//    action was not placed is named and goes no further; a merge that had no action (most local-base ones) goes on.
//    Ruling S38: an add whose bundle files were gone or damaged by then is skipped whole and counted under skipped as
//    malformed.
// 5. Each merge still in has its annotation file written (writeMerges, with the stored result's image facts).
// 6. ONE synchronous block: the patches whose film is still as planned are applied (one that changed is named); each
//    applied film's editor goes, and its prediction snapshot and cached film go (a bundle or no base) or its measured
//    geometry is replaced (a local base); then ONE setState patches the library as it is now (a subject typed
//    meanwhile is kept), so the store never names a file that is not on disk. Ruling S28 (a), checked in this block
//    against the store as it is just before the state change (Task 10 fix I10-1; workspace.js takes ids with no
//    import guard, so a Workspace load during step 5's awaits can take one): a placed add whose planned id the library
//    took meanwhile (lostAdds) is not applied, so no two studies share an id, and the toast names it. Its placed files
//    stay on disk as orphans that a re-import replaces: the add is planned again under a new id and the same record
//    name, and its calibration reference is saved again. Until then the sidecar under the taken id is never read for
//    the film-only study holding that id (predictionMatchesStudy needs a result), and that study's own run overwrites
//    it.
// 7. The backups are settled once: the bundle-base films placed but not applied get their own stored result back (or
//    the placed one removed when they had none); every other copy is dropped. A film whose result could not be put
//    back is named.
// 8. Every film the import touched has its label record's flags brought in line with its study.
// 9. The closing toast.
// Steps 4-8 run inside a try that never rethrows: on a throw the backups are settled once (unless step 7 already
// started), with nothing counted applied before the state change, then a fixed sentence is toasted and step 9 is not
// reached. The finally removes the listener and releases the locks. Persistence off refuses the import before step 1
// (barBlocked), and a backup request that rejects counts every bundle-base film's copy as failed (step 3); any other
// throw before step 4 places nothing and is toasted with its own message.
export async function confirmImport() {
  const live = getState();
  if (!pendingImport || exporting || barBlocked(live)) return; // barBlocked holds `importing` (S25)
  // A choice that leaves nothing to import keeps the prompt up with Import disabled (its text says so).
  if (nothingToImport(pendingImport.plan)) return;
  const { dir, plan, options } = pendingImport;
  pendingImport = null;
  const merges = plan.merge;
  const notMerged = [];
  const drop = (item, reason) => { notMerged.push({ id: item.id, fileName: item.fileName, reason }); };
  let placedIds = [];
  let applied = new Map();
  let backups = {};
  let stateApplied = false;
  let settled = false;
  // Electron cancels a close whose beforeunload is cancelled: the import's files and its one state change must not be
  // cut off half-way (main.js stops the backend only on will-quit, once a quit has gone ahead).
  const holdClose = (event) => {
    event.preventDefault();
    event.returnValue = false;
    showToast(`${REVIEW_IMPORTING}.`);
  };
  // A new importProgress at every step; the bar is redrawn at most every PROGRESS_PAINT_MS and at each pass's last step,
  // because each redraw rebuilds the whole Find list (2300 rows in the owner's library) and a pass of films that need
  // no measuring call steps without yielding.
  let paintedAt = 0;
  const progress = (phase) => (done, total) => {
    importProgress = { phase, done, total };
    const now = Date.now();
    if (done < total && now - paintedAt < PROGRESS_PAINT_MS) return;
    paintedAt = now;
    refreshTable();
  };
  // (2026-11-16, the final review, M6) The locks are set inside the try, so only its finally can be the one to end them.
  try {
    importing = true;
    setFlagsBusy('import');
    window.addEventListener('beforeunload', holdClose);
    if (merges.length > 0) importProgress = { phase: 'measuring', done: 0, total: merges.length };
    refreshTable();
    // (2026-11-16, the final review, I1) A flag update still walking its films ends before the placement replaces any
    // record, so no older local record plus new flags can be written over a record the bundle has just placed.
    await recordWritesSettled();

    const { measured, failed: measureFailed } = await measureMerges(merges, {
      measure, getState, held: editorHoldsEdits, onProgress: progress('measuring'),
    });
    notMerged.push(...measureFailed);
    const kept = new Set(merges.filter((item) => measured.has(item.id)).map((item) => item.id));

    const bundleBase = merges.filter((item) => item.base === 'bundle' && kept.has(item.id)).map((item) => item.id);
    if (bundleBase.length > 0) {
      try {
        backups = (await backupPredictions(bundleBase)) ?? {};
      } catch (_error) {
        backups = {};
      }
    }
    for (const item of merges) {
      if (item.base !== 'bundle' || !kept.has(item.id) || ['saved', 'none'].includes(backups[item.id])) continue;
      kept.delete(item.id);
      drop(item, BACKUP_FAILED);
    }

    let result = null;
    let lost = [];
    let added = [];
    let synced = { failed: [] };
    try {
      // (2026-11-16, study flags) A plan of flags alone has no files to place: nothing is sent, nothing is placed.
      const actions = actionsToPlace(plan, kept, backups);
      result = actions.length === 0 ? { placed: [] } : await importBundle({ dir, actions });
      placedIds = Array.isArray(result?.placed) ? [...result.placed] : [];
      // Ruling S28 (a), a first time: an add whose id was taken by now stays lost, even if that study is gone again by
      // step 6 (its delete took the files placed under the id). Step 6 checks again against the store as it is then.
      lost = lostAdds(plan, placedIds, getState().studies);
      placedIds = placedIds.filter((id) => !lost.some((item) => item.id === id));
      const placed = new Set(placedIds);
      const sent = new Set(actions.map((action) => action.id));
      for (const item of merges) {
        if (!kept.has(item.id) || !sent.has(item.id) || placed.has(item.id)) continue;
        kept.delete(item.id);
        drop(item, NOT_PLACED);
      }

      const toWrite = merges.filter((item) => kept.has(item.id));
      importProgress = toWrite.length > 0 ? { phase: 'writing', done: 0, total: toWrite.length } : null;
      refreshTable();
      const written = await writeMerges(toWrite, measured, {
        imageFacts: storedImageFacts, replaceLabelRecord, getState, held: editorHoldsEdits, onProgress: progress('writing'),
      });
      notMerged.push(...written.failed);
      importProgress = null;

      // Step 6: one synchronous block, no await (PB4).
      const now = getState();
      const ready = new Map();
      for (const item of toWrite) {
        if (!written.patches.has(item.id)) continue;
        if (stillPlanned(item, now, { held: editorHoldsEdits(now, item.id) })) ready.set(item.id, written.patches.get(item.id));
        else drop(item, CHANGED_DURING_IMPORT);
      }
      applied = ready;
      for (const item of toWrite) {
        if (!applied.has(item.id)) continue;
        forgetLevelEditor(item.id);
        if (item.base === 'local') {
          replaceMeasured(item.id, applied.get(item.id).geometry);
        } else {
          forgetPrediction(item.id);
          releaseStudy(item.id);
        }
      }
      // Ruling S28 (a), against the store the state change patches (Task 10 fix I10-1): a Workspace load during the
      // write pass's awaits may have taken a placed add's planned id. That add is not applied, and the toast names it.
      const library = getState().studies;
      const takenLate = lostAdds(plan, placedIds, library);
      if (takenLate.length > 0) {
        lost = [...lost, ...takenLate];
        placedIds = placedIds.filter((id) => !takenLate.some((item) => item.id === id));
      }
      setState({ studies: applyImport(library, plan, placedIds, applied) });
      stateApplied = true;
      // (Final review FW-9) A film open on the Analysis screen that took another stored result, or none, is shown again
      // from what is on disk now: its cached images went with its old result above.
      const openItem = toWrite.find((item) => item.id === getState().openId);
      if (openItem && applied.has(openItem.id) && openItem.base !== 'local') refreshOpenFilm(openItem.id);

      // Step 7: the backups settle once. A restore whose backup is gone deletes the sidecar, so never twice.
      const request = settleRequest(merges, placedIds, applied, backups);
      settled = true;
      if (request.restore.length + request.discard.length > 0) {
        const outcome = (await settlePredictionBackups(request)) ?? {};
        for (const id of request.restore) {
          if (outcome[id] !== 'failed') continue;
          const at = notMerged.findIndex((entry) => entry.id === id);
          if (at >= 0) notMerged[at] = { ...notMerged[at], reason: RESTORE_FAILED };
          else drop(merges.find((item) => item.id === id), RESTORE_FAILED);
        }
      }

      // Step 8: every film the import touched has its label record's flags brought in line with its study: a merged
      // record was written with the live flags, an add's is the sender's. This is syncRecordFlags, not setStudyFlags,
      // which refuses while the import lock is held, and not syncFlagsAndReport, whose own toast the closing toast below
      // would replace at once (ruling 14): the count of records that failed goes into the import's own message. The
      // adds are those applied, from placedIds as the state change took it: never a lost add, whose id is another
      // study's.
      const appliedAdds = new Set(placedIds);
      added = plan.add.filter((item) => appliedAdds.has(item.id));
      synced = await syncRecordFlags([...applied.keys(), ...added.map((item) => item.id), ...plan.flag.map((item) => item.id)]);
    } catch (_error) {
      if (!settled) {
        settled = true;
        try {
          const request = settleRequest(merges, placedIds, stateApplied ? applied : new Map(), backups);
          if (request.restore.length + request.discard.length > 0) await settlePredictionBackups(request);
        } catch (_settleError) {
          // Dropped: the fixed sentence below is what the person reads.
        }
      }
      showToast(IMPORT_STOPPED);
      return;
    }

    const mergedItems = merges.filter((item) => applied.has(item.id));
    const failed = result?.failed ?? null;
    // Never the SP-nnnn id: the record id is shown nowhere a person looks (user rule 2026-09-12; ruling S31). A merge is
    // named by the library's own file name, an add by the bundle's.
    const filmName = (item) => item?.fileName ?? item?.entry?.study?.fileName ?? 'a study';
    const stoppedOn = failed ? [...plan.add, ...merges].find((item) => item.id === failed.id) : null;
    // Ruling S38: placeImport never reports a skipped action as placed, so it is in neither count above.
    const skippedIds = new Set((Array.isArray(result?.skipped) ? result.skipped : []).map((item) => item?.id));
    const skippedAtPlacement = plan.add.filter((item) => skippedIds.has(item.id))
      .map((item) => ({ fileName: filmName(item), reason: 'malformed' }));
    const message = importMessage({
      added: added.length,
      merged: mergedItems.length,
      flagged: plan.flag.length,
      // HW10: a film whose bundle mark failed counts even when it was not reviewed here.
      unreviewed: mergedItems.filter((item) => item.markLost).length,
      conflicts: mergedItems.reduce((sum, item) => sum + (item.conflicts?.length ?? 0), 0),
      choice: options?.conflict ?? DEFAULT_IMPORT_OPTIONS.conflict,
      notMerged,
      bundleLevelsRefused: plan.bundleLevelsRefused ?? [],
      recordsFailed: synced.failed.length,
      skipped: [...plan.skip, ...skippedAtPlacement],
      withoutFilm: added.filter((item) => item.entry.filmPath == null).map((item) => item.entry.study.fileName),
      stoppedAt: failed ? { fileName: filmName(stoppedOn), message: failed.message } : null,
    });
    const lostNames = lost.map((item) => item.entry.study.fileName).join(', ');
    showToast(lost.length === 0 ? message
      : `${message} · ${lost.length} not added because the library changed (${lostNames}); import the bundle again`);
  } catch (error) {
    showToast(error?.message || 'The import failed.');
  } finally {
    window.removeEventListener('beforeunload', holdClose);
    importProgress = null;
    importing = false;
    setFlagsBusy(null);
    refreshTable(ifFocusDropped('[data-find-key="import-bundle"]'));
  }
}

// ---- SUBJECT in place (studies-table spec 2026-09-10, section 7.2) ----------------------------------

// The stored subject as the editor's starting text. subjectLabel's em dash is a display value,
// not a subject, so the editor opens empty for a study with none.
function subjectDraft(study) {
  return typeof study?.subjectId === 'string' ? study.subjectId : '';
}

function beginSubjectEdit(id) {
  flagsPressed = null;
  const live = getState();
  const study = live.studies.find((s) => s.id === id);
  if (!study || study.source !== 'real' || live.deletingStudies) return;
  // An editor still open on another row is committed first. Chromium fires that input's blur --
  // and so its deferred commit -- before the click that lands here, so this is belt and braces;
  // but an editor a rebuild destroyed while focused got no blur, and this is what keeps its text.
  if (editingSubject && editingSubject.id !== id) commitSubject(editingSubject.id, 'blur');
  // (2026-11-16, study flags) An open flags editor commits first, for the same reason.
  if (editingFlags) commitFlags(editingFlags.id);
  confirmingId = null;
  editingSubject = { id, draft: subjectDraft(study) };
  refreshTable(`[data-find-key="subject-input-${id}"]`);
}

function cancelSubjectEdit() {
  if (!editingSubject) return;
  const { id } = editingSubject;
  editingSubject = null;
  refreshTable(`[data-find-key="subject-${id}"]`);
}

// The next real row below `id` in the table's CURRENT order (sorted, filtered), or null: Enter
// moves down the column the user is looking at.
function realRowBelow(id) {
  if (!mounted) return null;
  const rows = [...mounted.host.querySelectorAll('.studies-row[data-study-id]')];
  const index = rows.findIndex((row) => row.dataset.studyId === id);
  if (index === -1) return null;
  const below = rows.slice(index + 1).find((row) => row.querySelector('.studies-subject-editable, .studies-subject-input'));
  return below ? below.dataset.studyId : null;
}

// Commits the editor for `id`. `mode` is 'next' (Enter: commit, then open the row below) or
// 'blur' (Tab, a click elsewhere: commit and close). Idempotent: a blur that follows an Enter
// finds the editor already moved on and does nothing, so the one write cannot happen twice.
// Trimmed; empty stores null (pp spec 7.1, the drawer's rule); a value that did not change writes
// nothing. The record is replaced, never mutated; the saver writes it. After a write, update()
// has already repainted inside the setState (editingSubject is in its key) but could not restore focus,
// because the node that had it is gone -- refreshTable's own pass lands it where spec 7.2 says.
// `focusKey` is the blur's relatedTarget key, present only on the 'blur' path and only when the
// browser was moving focus to a keyed control inside this screen: the rebuilt twin of that node
// takes the focus the rebuild would otherwise have thrown away. Null on Enter, on a click that
// leaves the panel (the search box, the sidebar: their nodes survive the rebuild), and on a blur
// with nowhere to go.
function commitSubject(id, mode, focusKey = null) {
  if (!editingSubject || editingSubject.id !== id) return;
  const draft = editingSubject.draft.trim();
  const next = draft === '' ? null : draft;
  // `below`, not `nextId`: this module imports nextId from data/persistence.js (the id allocator),
  // and a local of that name would shadow it inside this function.
  const below = mode === 'next' ? realRowBelow(id) : null;
  const live = getState();
  const study = live.studies.find((s) => s.id === id);
  editingSubject = below ? { id: below, draft: subjectDraft(live.studies.find((s) => s.id === below)) } : null;
  if (study && study.source === 'real' && (study.subjectId ?? null) !== next) {
    setState((s) => ({ studies: s.studies.map((x) => (x.id === id ? { ...x, subjectId: next } : x)) }));
  }
  // The key is escaped: a header menu's keys carry stored values (a workspace path, a view typed by hand).
  refreshTable(below ? `[data-find-key="subject-input-${below}"]`
    : mode === 'next' ? `[data-find-key="subject-${id}"]`
      : focusKey ? `[data-find-key="${CSS.escape(focusKey)}"]`
        : null);
  // (2026-11-16, study flags; ruling 9) A pointer press on a FLAGS cell while this editor was open: the blur's commit
  // repainted before mouseup, so the cell's own click never arrives (see commitFlags); open its editor here instead.
  // Only a noted press does: Tab from this box lands on the row's FLAGS cell and leaves it at rest.
  const flagsTarget = mode === 'blur' ? flagsCellOwner(focusKey) : null;
  const pressed = flagsPressed;
  flagsPressed = null;
  if (flagsTarget !== null && pressed === flagsTarget) beginFlagsEdit(flagsTarget);
  else if (mode === 'blur' && focusKey === BULK_BUTTON && pressed === BULK_BUTTON) openBulkFromPress();
}

// ---- FLAGS in place (study flags spec 2026-11-16, section 4.3; FL14) ---------------------------------------------------

// Opens the editor on `id`. Refused, with the reason toasted, while a bulk delete, a bundle import or export runs or
// studies are not being saved (flagsRefusal): those read or replace the label records a flag change writes. An open
// SUBJECT editor, or a flags editor on another row, is committed first: Chromium fires its blur before the click that
// lands here, so this is belt and braces, but an editor a rebuild destroyed while focused got no blur.
function beginFlagsEdit(id) {
  flagsPressed = null;
  const live = getState();
  const study = live.studies.find((s) => s.id === id);
  if (!study || study.source !== 'real') return;
  const refusal = flagsRefusal(live);
  if (refusal) { showToast(refusal); return; }
  if (editingSubject) commitSubject(editingSubject.id, 'blur');
  if (editingFlags && editingFlags.id !== id) commitFlags(editingFlags.id);
  confirmingId = null;
  editingFlags = { id, ...startFlagEdit(study.flags) };
  refreshTable(`[data-find-key="flags-${id}-input"]`);
}

// One of the editor's callbacks: replaces `editingFlags` with `change`'s result and repaints. update()'s focus snapshot
// keeps the box and its caret. Nothing when that row's editor has already closed (a late callback).
function changeFlagsEdit(id, change) {
  if (!editingFlags || editingFlags.id !== id) return;
  const { id: kept, ...edit } = editingFlags;
  editingFlags = { id: kept, ...change(edit) };
  refreshTable();
}

// Esc: the draft is thrown away and focus returns to the cell.
function cancelFlagsEdit() {
  if (!editingFlags) return;
  const { id } = editingFlags;
  editingFlags = null;
  refreshTable(`[data-find-key="flags-${id}"]`);
}

// Closes the editor for `id` and writes its flags: the draft plus any text still in the box. Idempotent, as
// commitSubject is: a blur that follows an Enter finds the editor already closed and does nothing, so the one write
// cannot happen twice. setStudyFlags writes nothing when the list did not change, and toasts its own refusal or failure;
// it is not awaited here. `focusKey` is where focus goes: the cell after Enter in an empty box, the blur's relatedTarget
// key (a keyed control inside this screen, whose rebuilt twin takes the focus the rebuild would throw away), or null
// when focus went somewhere that survives the rebuild.
function commitFlags(id, focusKey = null) {
  if (!editingFlags || editingFlags.id !== id) return;
  const flags = flagEditResult(editingFlags, flagsInUse(getState().studies));
  editingFlags = null;
  setStudyFlags([{ id, flags }]);
  refreshTable(focusKey ? `[data-find-key="${CSS.escape(focusKey)}"]` : null);
  // (2026-11-16, study flags; ruling 9) A POINTER press on another row's resting FLAGS cell opens that cell's editor. The
  // press's mousedown blurs this box, and the commit above repaints BEFORE mouseup, so the cell the person pressed is
  // replaced and Chromium never sends it a click: without this the first row would save and no editor would open. The
  // press is noted on the cell's pointerdown (flagsPressed); Tab also lands focus on a cell but is no press, so it
  // leaves the cell at rest and Enter or Space opens it, as the cell's own keydown does.
  const target = flagsCellOwner(focusKey);
  const pressed = flagsPressed;
  flagsPressed = null;
  if (target !== null && target !== id && pressed === target) beginFlagsEdit(target);
  else if (focusKey === BULK_BUTTON && pressed === BULK_BUTTON) openBulkFromPress();
}

// The id of the real study whose resting FLAGS cell carries `key` (`flags-<id>`), or null. An id holds a hyphen
// (SP-0001) and the editor's own keys (`-input`, `-remove-<i>`, `-option-<i>`) extend the cell's, so the key is compared
// with the real studies' ids rather than parsed.
function flagsCellOwner(key) {
  if (typeof key !== 'string') return null;
  return getState().studies.find((study) => study.source === 'real' && key === `flags-${study.id}`)?.id ?? null;
}

// ---- The bar's flag list (study flags spec 2026-11-16, section 4.3; FL18) ---------------------------------------------

// The button's click: closes the open list, or opens one over `ids`, the ticked visible real films at this moment. An
// open row editor commits first and an open header menu closes, as opening one row's editor commits another's.
// `offered` (2026-11-16, ruling 11) is every flag in use at this moment; the list keeps offering them after the last
// holder loses one, so a flag cleared from every film can be ticked back (buildBulkFlags unions it with the flags in
// use now).
function toggleBulkFlags(ids) {
  flagsPressed = null;
  if (bulkFlags) { closeBulkFlags(); return; }
  if (editingSubject) commitSubject(editingSubject.id, 'blur');
  if (editingFlags) commitFlags(editingFlags.id);
  confirmingId = null;
  openMenu = null;
  menuShows = null;
  bulkFlags = { ids, offered: flagsInUse(getState().studies), text: '', active: -1 };
  refreshTable('[data-find-key="bulk-flag-input"]');
}

// (2026-11-16, ruling 12) A press on the Flag button that made an open editor blur and commit: the commit's repaint
// replaced the button before mouseup, so its click never came; open the list here with the ticked visible real films,
// as the click would have.
function openBulkFromPress() {
  if (bulkFlags || !mounted) return;
  const live = getState();
  if (flagsRefusal(live)) return;
  const ids = selectedVisible(findRows(live).visible.filter((study) => study.source === 'real'), live.paramSelected ?? [])
    .map((study) => study.id);
  if (ids.length > 0) toggleBulkFlags(ids);
}

// Escape and the second click of the button: the list goes and focus returns to the button.
function closeBulkFlags() {
  bulkFlags = null;
  refreshTable('[data-find-key="flag-selected"]');
}

// Puts `flag` on (or takes it off) every film the open list acts on, at once; the list stays open. The spelling is the
// one the library already uses. Films already at the limit are left out of an add and counted in one toast.
// setStudyFlags toasts its own refusal or failure and is not awaited.
function applyBulkFlag(flag, on) {
  if (!bulkFlags) return;
  const live = getState();
  const { changes, full } = bulkChange(live.studies, bulkFlags.ids, librarySpelling(flag, flagsInUse(live.studies)), on);
  setStudyFlags(changes);
  if (full > 0) {
    showToast(`${full} ${full === 1 ? 'film already has' : 'films already have'} 20 flags and ${full === 1 ? 'was' : 'were'} left out.`);
  }
  // (2026-11-16, ruling 12 fix) A change that wrote nothing -- every film full, or a refusal that began after the list
  // opened -- leaves the store as it was, so update()'s gate draws nothing and the pressed box would keep the tick the
  // click gave it. Repaint so the list shows what the films hold; focus stays on the pressed box. A replaced
  // bulkFlags is what gets past the gate (it is in the key).
  if (bulkFlags && getState().studies === live.studies) bulkFlags = { ...bulkFlags };
  refreshTable(`[data-find-key="${CSS.escape(`bulk-flag-${flagKey(flag)}`)}"]`);
}

// Enter in the box and a click on Create: the typed flag goes onto every film and the box clears. The text is cleared
// before the write so the write's own repaint already draws the empty box.
function createBulkFlag(flag) {
  if (!bulkFlags) return;
  bulkFlags = { ...bulkFlags, text: '', active: -1 };
  applyBulkFlag(flag, true);
  refreshTable('[data-find-key="bulk-flag-input"]');
}

// A press outside the list closes it; a press inside it or on its button is not outside (the button's click toggles).
// Captured, as the header menus' is. A press on the table's rows rebuilds the table, so the row's own click finds
// nothing to open; any other press closes the list in place without a rebuild, so its click still reaches its control.
function closeBulkOnOutsidePress(event) {
  if (bulkFlags === null) { listenBulk(false); return; }
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest('.studies-bulk-flags, .studies-flag-selected')) return;
  bulkFlags = null;
  const onRows = Boolean(target && mounted?.host.contains(target) && !target.closest('.studies-table-head'));
  if (onRows) { refreshTable(); return; }
  listenBulk(false);
  if (!mounted) return;
  mounted.bar.querySelectorAll('.studies-bulk-flags').forEach((list) => list.remove());
  mounted.bar.querySelector('.studies-flag-selected')?.setAttribute('aria-expanded', 'false');
  mounted.bulkClosedInPlace();
}

function closeBulkOnEscape(event) {
  if (bulkFlags === null) { listenBulk(false); return; }
  if (event.key !== 'Escape') return;
  event.preventDefault();
  closeBulkFlags();
}

// Registered only while the list is open, kept in step by update(); navigation removes them.
let listeningBulk = false;
function listenBulk(on) {
  if (on === listeningBulk) return;
  listeningBulk = on;
  if (on) {
    document.addEventListener('pointerdown', closeBulkOnOutsidePress, true);
    document.addEventListener('keydown', closeBulkOnEscape);
  } else {
    document.removeEventListener('pointerdown', closeBulkOnOutsidePress, true);
    document.removeEventListener('keydown', closeBulkOnEscape);
  }
}

// The open list for `bulkFlags.ids`: the box, one tick row per flag in use that contains the typed text (a tick when
// every film has it, a dash when some do, its count muted at the right), a Create item when the text is a new flag, and
// the caption naming how many films it changes. flagChoices is given an empty draft: the list offers every flag in use,
// held or not.
function buildBulkFlags(live) {
  const { ids, text } = bulkFlags;
  const films = live.studies.filter((study) => ids.includes(study.id));
  const n = films.length;
  // (2026-11-16, ruling 11) The flags in use now plus every flag that was in use when the list opened, one spelling per
  // key (the current one wins), A to Z: a flag emptied from every film stays here, unticked, to be ticked back.
  const current = flagsInUse(live.studies);
  const offered = new Map();
  for (const flag of [...current, ...(bulkFlags.offered ?? [])]) if (!offered.has(flagKey(flag))) offered.set(flagKey(flag), flag);
  const inUse = [...offered.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, flag]) => flag);
  const choices = flagChoices({ inUse, draft: [], text });
  const created = choices.find((choice) => choice.kind === 'create');
  const rows = choices.filter((choice) => choice.kind === 'use').map(({ flag }) => {
    const state = bulkState(live.studies, ids, flag);
    const held = films.filter((study) => cleanFlags(study.flags).some((f) => flagKey(f) === flagKey(flag))).length;
    const row = checkbox({
      key: `bulk-flag-${flagKey(flag)}`, keyAttr: 'data-find-key', label: flag, ariaLabel: `${flag}: ${state === 'all' ? `all ${n}` : state === 'some' ? `${held} of ${n}` : 'none'}`,
      checked: state === 'all', indeterminate: state === 'some', variant: 'menu',
      onChange: () => applyBulkFlag(flag, state !== 'all'),
    });
    if (state !== 'none') row.append(el('span', { class: 'studies-bulk-count' }, state === 'all' ? `all ${n}` : `${held} of ${n}`));
    return row;
  });
  return el('div', { class: 'studies-bulk-flags', role: 'dialog', 'aria-label': 'Flag the selected studies' },
    el('input', {
      type: 'text', class: 'studies-filter-text', 'data-find-key': 'bulk-flag-input', value: text,
      placeholder: 'Find or create a flag…', 'aria-label': 'Find or create a flag',
      onInput: (event) => { bulkFlags = { ...bulkFlags, text: event.target.value }; refreshTable(); },
      onKeydown: (event) => {
        if (event.key !== 'Enter') return;
        if (created) { event.preventDefault(); createBulkFlag(created.flag); return; }
        // (2026-11-16, the final review, T8) Enter on the name of a flag in use (ignoring case) puts that flag, in the
        // library's spelling, on every film the list acts on, as ticking its row does: fixing a misspelling means typing
        // the right, existing flag, and a silent no-op read as broken.
        const typed = cleanFlag(text);
        const existing = typed === null ? null : inUse.find((flag) => flagKey(flag) === flagKey(typed));
        if (existing) { event.preventDefault(); createBulkFlag(existing); }
      },
    }),
    // (2026-11-16, the final review, I2) Text that cannot be a flag says why under the box, as the row editor's hint does.
    flagTextProblem(text) ? el('div', { class: 'flag-popup-hint is-refused studies-bulk-problem', role: 'status' }, flagTextProblem(text)) : null,
    el('div', { class: 'studies-filter-options' }, ...rows),
    created ? el('button', {
      type: 'button', class: 'studies-filter-item', 'data-find-key': 'bulk-flag-create',
      onClick: () => createBulkFlag(created.flag),
    }, `Create "${created.flag}"`) : null,
    el('div', { class: 'studies-filter-caption' }, `CHANGES THE ${n} TICKED ${n === 1 ? 'FILM' : 'FILMS'}`));
}

export function render(state) {
  confirmingId = null;
  confirmingSelected = null; confirmingRegion = null; confirmingResegment = null;
  editingSubject = null;
  editingFlags = null;
  flagsPopup = null;
  flagsPressed = null;
  bulkFlags = null;
  pendingImport = null;
  openMenu = null;
  menuShows = null;
  listenOutside(false);
  listenBulk(false);
  const summary = el('div', { class: 'studies-summary' });
  const search = el('input', {
    type: 'search', class: 'studies-search', value: state.query || '',
    placeholder: 'Search name, subject, workspace, folder, diagnosis…', 'aria-label': 'Search studies',
    // A keystroke here can filter the confirming row out of the table; clearing the prompt
    // first stops it reappearing, primed on Delete, when the search is cleared again.
    // The setState notification repaints through the same gate (confirmingId is in the key),
    // so no extra refreshTable() is needed.
    onInput: (event) => { confirmingId = null; setState({ query: event.target.value }); },
  });
  const tableHost = el('div', { class: 'studies-table-host' });
  const barHost = el('div', { class: 'studies-filters-host' });

  // Two tabs. FIND is everything this screen was: the dropzone, the list and the search.
  // PARAMETERS is the grid of every segmented study's numbers (screens/parameters.js). The list
  // is for finding a study and the grid is for reading its numbers -- the split that paid for
  // deleting LORDOSIS from the list. The active tab is store state (studiesTab), so coming back
  // from Analysis lands on the tab the user left. The search box applies to both.
  const tabFind = el('button', {
    type: 'button', class: 'studies-tab', role: 'tab', id: 'studies-tab-find', 'data-param-key': 'tab-find',
    onClick: () => setState({ studiesTab: 'find' }),
  }, 'Find');
  const tabParameters = el('button', {
    type: 'button', class: 'studies-tab', role: 'tab', id: 'studies-tab-parameters', 'data-param-key': 'tab-parameters',
    onClick: () => setState({ studiesTab: 'parameters' }),
  }, 'Parameters');
  const tabs = el('div', { class: 'studies-tabs', role: 'tablist', 'aria-label': 'Studies views' }, tabFind, tabParameters);
  const zone = dropzone();
  const findPanel = el('div', {
    class: 'studies-tabpanel', role: 'tabpanel', 'aria-labelledby': 'studies-tab-find',
  }, zone, barHost, tableHost);
  const parametersHost = el('div', {
    class: 'studies-tabpanel studies-parameters-host', role: 'tabpanel', 'aria-labelledby': 'studies-tab-parameters',
  });
  const parameters = mountParameters(parametersHost, { onOpen: openStudy });

  // The bar (batch spec 7.1, 7.3, 7.4; studies-table spec 2026-09-10, section 5): Delete over the ticked visible rows
  // and Export (annotation bundle spec 2026-10-15, section 4.1), a spacer, then the segment button with its note --
  // or, while a batch runs, the progress group. While the Delete prompt is up it takes the bar's place
  // (spec 5.3). Chromium shows no tooltip on a disabled control, so the segment button's reason is a
  // visible note beside it; Delete's and Export's reasons are on their titles, because their labels
  // already say what they would do (ruling S23). `visible` is the table's rows, in table order: the id list the
  // buttons run. (2026-10-19, header filters; spec section 3.2) The Workspace, Folder and Status dropdowns that led
  // the bar went: the list filters from its header menus, and the grid keeps its own bar.
  function buildFilterBar(live, visible) {
    const blocked = barBlocked(live);
    // The ticked VISIBLE real rows, the segment button's own rule (selectedVisible), so a tick the
    // search or a filter is hiding is never deleted.
    const real = visible.filter((study) => study.source === 'real');
    const targets = selectedVisible(real, live.paramSelected);
    // The import prompt (bundle spec 5.5) takes the bar's place as the Delete prompt does (S25), so nothing else on
    // the bar is reachable while it waits; checked first, though starting an import withdraws a Delete prompt.
    // (Plan 2026-12-12 Task 10; design section 3, HW5, P21) Under its counts, the option boxes and the choice for a
    // level edited on both sides; each toggle re-plans (setImportOption) and the counts redraw. A choice that leaves
    // nothing to import says so in place of the counts, and Import is disabled until a box brings something back.
    if (pendingImport) {
      const { plan, options, dir } = pendingImport;
      const empty = nothingToImport(plan);
      const box = (key, option, label) => checkbox({
        key, keyAttr: 'data-find-key', label, checked: options[option] === true,
        onChange: (event) => setImportOption({ [option]: event.target.checked }, key),
      });
      const choice = (key, value, label) => el('button', {
        type: 'button', class: 'model-choice-btn', 'data-find-key': key, 'aria-pressed': options.conflict === value ? 'true' : 'false',
        onClick: () => setImportOption({ conflict: value }, key),
      }, label);
      return el('div', { class: 'studies-filters' },
        el('div', {
          class: 'studies-bulk-prompt', role: 'group', 'aria-label': 'Confirm importing the bundle',
          'data-find-key': 'import-prompt',
          onKeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); cancelImport(); } },
        },
          el('span', {}, empty ? nothingToImportMessage(plan) : importPromptText(plan, dir)),
          el('div', { class: 'studies-import-options' },
            box('import-levels', 'levels', 'Hand-edited levels from the bundle'),
            box('import-marks', 'marks', 'Review marks'),
            box('import-comments', 'comments', 'Comments'),
            box('import-flags', 'flags', 'Flags'),
            box('import-models', 'models', 'Model results from the bundle (replace this library\'s)')),
          el('div', { class: 'studies-import-options' },
            el('span', { id: 'studies-import-conflict' }, 'Same level edited on both sides:'),
            el('div', { class: 'model-choice', role: 'group', 'aria-labelledby': 'studies-import-conflict' },
              choice('import-conflict-newer', 'newer', 'keep the newer'),
              choice('import-conflict-library', 'library', 'keep this library\'s'),
              choice('import-conflict-bundle', 'bundle', 'keep the bundle\'s'))),
          el('div', { class: 'studies-import-actions' },
            el('button', {
              type: 'button', class: 'btn btn-small', 'data-find-key': 'import-confirm', disabled: blocked || exporting || empty,
              onClick: () => confirmImport(),
            }, 'Import'),
            el('button', {
              type: 'button', class: 'btn btn-small studies-bulk-cancel', 'data-find-key': 'import-cancel',
              onClick: () => cancelImport(),
            }, 'Cancel'))));
    }
    if (confirmingSelected) {
      const n = confirmingSelected.length;
      return el('div', { class: 'studies-filters' },
        el('div', {
          class: 'studies-bulk-prompt', role: 'group', 'aria-label': 'Confirm deleting the selected studies',
          'data-find-key': 'delete-prompt',
          onKeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); cancelDeleteSelected(); } },
        },
          el('span', {}, `Delete ${n} ${n === 1 ? 'study' : 'studies'}, including ${n === 1 ? 'its' : 'their'} saved results? Original image files will be kept.`),
          el('button', {
            type: 'button', class: 'btn btn-small studies-delete-confirm', 'data-find-key': 'delete-confirm', disabled: blocked,
            onClick: () => deleteSelectedStudies(confirmingSelected),
          }, 'Delete permanently'),
          el('button', {
            type: 'button', class: 'btn btn-small studies-bulk-cancel', 'data-find-key': 'delete-cancel',
            onClick: () => cancelDeleteSelected(),
          }, 'Cancel')));
    }

    if (confirmingRegion) {
      const { plan, region } = confirmingRegion;
      return el('div', { class: 'studies-filters' },
        el('div', {
          class: 'studies-bulk-prompt', role: 'group', 'aria-label': 'Confirm setting the region of the selected studies',
          'data-find-key': 'region-prompt',
          onKeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); confirmingRegion = null; confirmingResegment = null; refreshTable('[data-find-key="region"]'); } },
        },
          el('span', {}, regionChangePrompt(plan, region)),
          el('button', {
            type: 'button', class: 'btn btn-small', 'data-find-key': 'region-confirm', disabled: blocked,
            onClick: () => applyRegion(plan, region),
          }, 'Set region'),
          el('button', {
            type: 'button', class: 'btn btn-small studies-bulk-cancel', 'data-find-key': 'region-cancel',
            onClick: () => { confirmingRegion = null; confirmingResegment = null; refreshTable('[data-find-key="region"]'); },
          }, 'Cancel')));
    }

    // (2026-12-12, plan Task 8; design section 3) The Re-segment confirm takes the bar's place as the region prompt
    // does: COUNTING_TEXT and Cancel while the films' annotation files are read, then the counts, Re-segment and
    // Cancel.
    if (confirmingResegment) {
      const { phase, counts } = confirmingResegment;
      return el('div', { class: 'studies-filters' },
        el('div', {
          class: 'studies-bulk-prompt', role: 'group', 'aria-label': 'Confirm re-segmenting the selected studies',
          'data-find-key': 'resegment-prompt',
          onKeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); cancelResegment(); } },
        },
          el('span', {}, phase === 'ready' ? resegmentPromptText(counts) : COUNTING_TEXT),
          phase === 'ready' ? el('button', {
            type: 'button', class: 'btn btn-small', 'data-find-key': 'resegment-confirm',
            disabled: resegmentBlocked(live),
            onClick: () => confirmResegment(),
          }, 'Re-segment') : null,
          el('button', {
            type: 'button', class: 'btn btn-small studies-bulk-cancel', 'data-find-key': 'resegment-cancel',
            onClick: () => cancelResegment(),
          }, 'Cancel')));
    }

    // Delete and Export share the first three reasons (waitTitle); each then names its own empty case.
    const wait = waitTitle(live);
    const deleteTitle = wait || (targets.length === 0 ? 'Tick studies to delete' : '');
    const deleteButton = el('button', {
      type: 'button', class: 'btn btn-small studies-delete-selected', 'data-find-key': 'delete',
      disabled: blocked || targets.length === 0, title: deleteTitle,
      onClick: () => askToDeleteSelected(targets.map((study) => study.id)),
    }, live.deletingStudies ? 'Deleting studies\u2026' : (targets.length > 0 ? `Delete ${targets.length} selected` : 'Delete'));

    // Export (bundle spec 4.1): the ticked visible real rows, else every visible real row (rowsToExport, B6). No
    // confirmation: the folder picker is the commitment, and cancelling it does nothing. A picker that cannot open
    // rejects with a display-ready sentence; exportBundleTo toasts its own failures.
    const exportRows = rowsToExport(real, live.paramSelected);
    const exportButton = el('button', {
      type: 'button', class: 'btn btn-small studies-export-bundle', 'data-find-key': 'export-bundle',
      disabled: blocked || exporting || exportRows.length === 0,
      title: wait || (exportRows.length === 0 ? 'Nothing to export' : ''),
      onClick: () => chooseFolder().then((dir) => dir && exportBundleTo(dir))
        .catch((error) => showToast(error?.message || 'The export failed.')),
    }, exporting ? 'Exporting\u2026' : (targets.length > 0 ? `Export ${exportRows.length} selected` : 'Export all'));

    // Flag (2026-11-16, study flags spec 4.3; FL18): the ticked visible real rows, like Delete. It does NOT read
    // barBlocked: a segmentation run or batch does not block flags, so only flagsRefusal (a bulk delete, a bundle
    // import or export, studies not being saved) or an empty tick disables it. Its title says which.
    const flagWait = flagsRefusal(live);
    const flagButton = el('button', {
      type: 'button', class: 'btn btn-small studies-flag-selected', 'data-find-key': 'flag-selected',
      disabled: flagWait !== '' || targets.length === 0, title: flagWait || (targets.length === 0 ? 'Tick studies to flag' : ''),
      'aria-haspopup': 'dialog', 'aria-expanded': String(bulkFlags !== null),
      // Noted for the commit an open editor's blur makes (ruling 12); see flagsPressed.
      onPointerdown: (event) => { if (event.button === 0) flagsPressed = BULK_BUTTON; },
      onClick: () => toggleBulkFlags(targets.map((study) => study.id)),
    }, targets.length > 0 ? `Flag ${targets.length} selected` : 'Flag');

    // Set region (PR #86): the bulk form of the Analysis screen's Region select, over the same ticked visible real rows.
    // Unlike Flag it reads barBlocked, as Delete does: the change clears results a run or batch may be writing.
    const regionSelect = el('select', {
      class: 'workspace-folder-select', 'data-find-key': 'region', 'aria-label': 'Set the region of the selected studies',
      disabled: blocked || targets.length === 0,
      title: wait || (targets.length === 0 ? 'Tick studies to set their region' : ''),
      onChange: (event) => { const region = event.target.value; event.target.value = ''; if (region) askToSetRegion(targets, region); },
    }, el('option', { value: '' }, targets.length > 0 ? `Set region of ${targets.length}\u2026` : 'Set region\u2026'),
    ...REGION_CHOICES.map(([value, label]) => el('option', { value }, label)));

    let action;
    if (importProgress && !live.batch) {
      // (Plan 2026-12-12 Task 10; design section 3) The import's own count while it measures and writes the merged
      // films. No Stop: the import runs to its one state change (PB4), and the window refuses to close meanwhile.
      const { phase, done, total } = importProgress;
      action = el('div', { class: 'studies-progress', 'data-find-key': 'import-progress' },
        el('span', { class: 'studies-progress-spinner', 'aria-hidden': 'true' }),
        el('span', { class: 'studies-progress-text' },
          phase === 'writing' ? `Writing ${done} of ${total}…` : `Merging ${done} of ${total}…`));
    } else if (live.batch) {
      // Batch count plus live backend stages. Stop finishes the film in flight;
      // the sidebar can also cancel the current image and stop the batch.
      action = el('div', { class: 'studies-progress', 'data-find-key': 'progress' },
        el('span', { class: 'studies-progress-spinner', 'aria-hidden': 'true' }),
        el('span', { class: 'studies-progress-text' }, progressText(live.batch),
          live.running ? el('span', { class: 'processing-note study-processing-detail' },
            `${progressTitle(live.runStage)} · ${progressDetail(live.runStage)}`) : null),
        el('button', {
          type: 'button', class: 'btn btn-small', 'data-find-key': 'stop',
          disabled: live.batch.stopping === true,
          onClick: () => stopBatch(),
        }, 'Stop'));
    } else {
      const plan = planBatch({ visible, selected: live.paramSelected, running: live.running });
      // (2026-12-12, plan Task 8; design section 3, HW4) Re-segment N selected: every ticked visible film in a view the
      // models read, segmented ones included. It asks first (askToResegment). Between the segment button and its note,
      // inside the group, so the bar's own keys are unchanged. An import or export in flight refuses it.
      const replan = planResegment({ visible, selected: live.paramSelected, running: live.running });
      // An import in flight refuses a batch too (S25): its placement rewrites the sidecars a run writes.
      action = el('div', { class: 'param-export-group' },
        el('button', {
          type: 'button', class: 'btn btn-primary btn-small', 'data-find-key': 'segment',
          disabled: !plan.enabled || importing,
          title: plan.enabled ? '' : (plan.note ?? ''),
          onClick: () => startBatch(plan.ids),
        }, plan.label),
        el('button', {
          type: 'button', class: 'btn btn-small', 'data-find-key': 'resegment',
          disabled: !replan.enabled || importing || Boolean(live.flagsBusy),
          // (Final review FW-10) Disabled by an import or export, it says which.
          title: importing || live.flagsBusy === 'import' ? REVIEW_IMPORTING
            : live.flagsBusy === 'export' ? WAIT_FOR_EXPORT : replan.title ?? '',
          onClick: () => askToResegment(replan.ids),
        }, replan.label),
        plan.note ? el('span', { class: 'param-export-note', 'data-find-key': 'segment-note' }, plan.note) : null);
    }
    return el('div', { class: 'studies-filters' },
      deleteButton, exportButton, flagButton, bulkFlags ? buildBulkFlags(live) : null, regionSelect,
      el('div', { class: 'studies-header-spacer' }), action);
  }

  // (2026-11-16, study flags) Under the Flag button, kept inside the bar's width: inside the bar, which is positioned,
  // so it scrolls with the page. Called after every repaint, as placeFlagsPopup is.
  function placeBulkFlags() {
    const list = barHost.querySelector('.studies-bulk-flags');
    const button = barHost.querySelector('.studies-flag-selected');
    const bar = list?.parentElement;
    if (!list || !button || !bar) return;
    const barRect = bar.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    list.style.left = `${Math.round(Math.max(0, Math.min(buttonRect.left - barRect.left, barRect.width - list.offsetWidth)))}px`;
    list.style.top = `${Math.round(buttonRect.bottom - barRect.top + 4)}px`;
  }

  let lastKey = null;

  function update(live) {
    // Tab visibility first, unconditionally: class toggles are idempotent and cheap, and the
    // tab is not in the list's key below.
    const onParameters = live.studiesTab === 'parameters';
    tabFind.classList.toggle('is-active', !onParameters);
    tabFind.setAttribute('aria-selected', String(!onParameters));
    tabParameters.classList.toggle('is-active', onParameters);
    tabParameters.setAttribute('aria-selected', String(onParameters));
    findPanel.classList.toggle('is-hidden', onParameters);
    parametersHost.classList.toggle('is-hidden', !onParameters);

    // The store is the source of truth for the query. While the user types, the two are already
    // equal so this never moves the caret.
    if (search.value !== (live.query || '')) search.value = live.query || '';

    // Searched, filtered, then sorted (findRows): `visible` is the rows in the order the table shows them, which is
    // the order the Segment, Delete and Export buttons act in.
    const { studies, query, queried, filters, visible } = findRows(live);
    // The grid keeps its own reference-keyed gate; the search result is computed once here and
    // shared with the list below.
    parameters.update(live, queried);
    const progressNode = barHost.querySelector('.study-processing-detail');
    if (progressNode) progressNode.textContent = `${progressTitle(live.runStage)} · ${progressDetail(live.runStage)}`;

    const selected = live.paramSelected ?? [];
    const targets = selectedVisible(visible.filter((study) => study.source === 'real'), selected).map((study) => study.id);
    // Module-scope UI state the store cannot see, reconciled BEFORE the key so it never sits on a
    // study that left the table: the Delete prompt is withdrawn the moment the ticked visible set
    // no longer matches what it named -- a tick, a keystroke, a filter -- and the moment the user
    // leaves for the Parameters tab, which only hides the Find panel and would otherwise leave the
    // prompt armed behind it (spec 5.3); an editor on a study deleted meanwhile closes. Plain
    // assignments, not setState: this runs inside a store notification.
    if (confirmingSelected && (live.studiesTab === 'parameters' || confirmingSelected.join(' ') !== targets.join(' '))) confirmingSelected = null;
    // So does a pending Set region whose studies are no longer all ticked and visible.
    if (confirmingRegion && (live.studiesTab === 'parameters'
        || !confirmingRegion.plan.ids.every((id) => targets.includes(id)))) confirmingRegion = null;
    // (2026-12-12, plan Task 8; design section 4.7) So does the Re-segment confirm, the moment the ticked visible films
    // it would run (planResegment's ids, compared as a set) are no longer the ones it captured, or the user leaves for
    // the Parameters tab. A count still reading for it is then thrown away (its token no longer matches).
    if (confirmingResegment) {
      const now = planResegment({ visible, selected, running: live.running }).ids;
      if (live.studiesTab === 'parameters' || now.length !== confirmingResegment.ids.length
        || !confirmingResegment.ids.every((id) => now.includes(id))) confirmingResegment = null;
    }
    if (editingSubject && !studies.some((study) => study.id === editingSubject.id)) editingSubject = null;
    if (editingFlags && !studies.some((study) => study.id === editingFlags.id)) editingFlags = null;
    // (2026-11-16, study flags; FL18) The flag list keeps the films it opened on: an id leaves only when its film leaves
    // the library (NOT when a filter hides its row), and the list closes when none is left, when the user leaves for
    // the Parameters tab, or when the import, Delete, Set region or (2026-12-12) Re-segment prompt takes the bar's
    // place.
    if (bulkFlags) {
      const kept = bulkFlags.ids.filter((id) => live.studies.some((study) => study.id === id && study.source === 'real'));
      if (kept.length === 0 || live.studiesTab === 'parameters' || pendingImport || confirmingSelected
        || confirmingRegion || confirmingResegment) bulkFlags = null;
      else if (kept.length !== bulkFlags.ids.length) bulkFlags = { ...bulkFlags, ids: kept };
    }
    // The import prompt likewise (ruling S26): withdrawn silently when the library is no longer the list its plan was
    // made against (a run ending, a subject typed, a film added: its new ids and matches may be wrong now) or the user
    // leaves for the Parameters tab.
    if (pendingImport && (live.studiesTab === 'parameters' || live.studies !== pendingImport.studies)) {
      pendingImport = null;
    }
    // (2026-10-19, header filters; spec 3.2) The open header menu does not survive a change to what it shows -- its
    // column's offered values and ticks, compared as JSON with what it was last drawn from, once per update and only
    // while a menu is open: a delete can take a folder away, a load can add a root. (2026-10-19, final review; R13) The
    // REGION and STATUS menus offer their whole vocabulary, so a run ending no longer changes them. The menu's own write
    // (menuWriting) is the change the person just made, which the redrawn menu shows, so it becomes the new baseline.
    // Leaving for the Parameters tab closes it too, as it withdraws the Delete prompt: the hidden panel has no layout
    // to place it by.
    let options = null;
    if (openMenu !== null) {
      options = findFilterOptions(studies, filters);
      const shows = JSON.stringify([options[openMenu] ?? null, filters[openMenu]]);
      if (live.studiesTab === 'parameters' || (menuShows !== null && !menuWriting && shows !== menuShows)) {
        openMenu = null;
        menuShows = null;
      } else {
        menuShows = shows;
      }
    }
    // Import bundle… lives in the dropzone, which no rebuild replaces, so its state is set here on
    // every notification: refused as the bar's actions are, and while an export runs or a plan
    // waits (the Global Constraints); it reads Importing… while an import reads or places, as
    // Export reads Exporting… (ruling S30).
    if (importButton) {
      importButton.disabled = barBlocked(live) || exporting || pendingImport !== null;
      importButton.title = waitTitle(live);
      const label = importing ? 'Importing\u2026' : 'Import bundle\u2026';
      if (importButton.textContent !== label) importButton.textContent = label;
    }

    // live.running is in the key so the table repaints when a run starts or ends: the row badge is
    // derived from it. confirmingId, confirmingSelected, confirmingRegion, editingSubject, editingFlags, bulkFlags, exporting, importing,
    // pendingImport and openMenu are module scope, not store state; listing them here is what lets a
    // refreshTable() after a change to them get past the gate, while a notification that changed
    // nothing the table shows (a pan frame, a toast) still returns early. paramSelected, batch,
    // findSort and findFilters are what the bar, the ticks, the header and its menus read
    // (2026-10-19: findFilters replaced the bar's location and status filters); deletingStudies is
    // what Delete and Export read: every store key this screen reads must be here, or it silently
    // stops repainting for it. openMenu is the LAST entry on purpose (2026-10-19, final review; R16):
    // menuClosedInPlace() below rewrites that one slot when an outside press closes the menu without a
    // rebuild. (2026-12-12, plan Task 8) confirmingResegment is module scope too, and sits BEFORE bulkFlags:
    // bulkClosedInPlace() and menuClosedInPlace() rewrite the last two slots by position. (Plan 2026-12-12 Task 10)
    // importProgress likewise, after confirmingResegment: a new object at each step of the import's count.
    const key = [live.studies, live.query, live.running, confirmingId, confirmingSelected, confirmingRegion, editingSubject,
      editingFlags, exporting, importing, pendingImport, live.deletingStudies, live.flagsBusy, live.paramSelected, live.batch,
      live.findSort, live.findFilters, confirmingResegment, importProgress, bulkFlags, openMenu];
    if (sameKey(key, lastKey)) return;
    lastKey = key;
    // The summary always describes the whole library, not the filtered view, and counts with
    // exactly the rule buildRow badges (data/find.js summaryCounts): UNSEGMENTED is every film shown
    // as Unsegmented, Processing (the running film and, 2026-10-01, the films waiting in the batch)
    // or Failed (1.0.13; port spec 3); TO REVIEW is every film shown as Needs review (studies-table
    // spec 10). The line keeps its existing separator glyph and adds the new one as an escape
    // (HANDOFF's glyph trap).
    const { unsegmented, toReview } = summaryCounts(studies, live.running, live.batch);
    summary.textContent = `${studies.length} STUDIES · ${unsegmented} UNSEGMENTED \u00B7 ${toReview} TO REVIEW`;

    const emptyKind = activeColumns(filters).length > 0 ? 'filters' : (query !== '' ? 'search' : null);
    const shown = options ?? findFilterOptions(studies, filters);

    // Focus snapshot, restored by data-find-key after the rebuild (screens/parameters.js does the
    // same with data-param-key): a tick, a sort click, a menu's control or a keystroke's commit
    // rebuilds the bar and the table, which drops keyboard focus to <body>. Only when focus is
    // inside them -- a rebuild must never steal focus from the search box or the tab strip. An
    // open SUBJECT editor keeps its caret too: a batch finishing mid-word must not move it, and the
    // SUBJECT menu's box likewise, since each keystroke in it rebuilds the table.
    // refreshTable() restores the row's delete controls, which carry no key, by its own selector.
    const active = document.activeElement;
    const focusKey = (barHost.contains(active) || tableHost.contains(active)) ? active.getAttribute('data-find-key') : null;
    // (2026-11-16, study flags) The flags editor's box keeps its caret the same way.
    const caret = focusKey !== null && (focusKey.startsWith('subject-input-') || focusKey === 'filter-subject-text'
      || /^flags-.+-input$/.test(focusKey) || focusKey === 'bulk-flag-input')
      && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
    // The header menu the focus was in, if any: when this rebuild closed it, focus goes back to its funnel (spec 3.2).
    const menuColumn = focusKey !== null ? active.closest('.studies-filter-menu')?.getAttribute('data-filter-menu') ?? null : null;
    mount(barHost, buildFilterBar(live, visible));
    flagsPopup = null;
    // (2026-11-16, the final review, M1) .studies-table is the sideways scroll container and the rebuild replaces it, so
    // a new node starts at 0: every tick, commit, menu tick or batch step threw a list scrolled right (FLAGS is off-screen
    // at the default window with the sidebar open) back to STUDY. Carried across as screens/parameters.js carries its
    // grid's; the browser clamps an offset the new table cannot take. Set before the focus move below, which may scroll
    // the focused control into view, and before the popups are placed against the scrolled cells.
    const scrollLeft = tableHost.querySelector('.studies-table')?.scrollLeft ?? 0;
    mount(tableHost, buildTable(visible, live.running, emptyKind, selected, live.findSort, live.batch, filters, shown));
    if (scrollLeft) {
      const table = tableHost.querySelector('.studies-table');
      if (table) table.scrollLeft = scrollLeft;
    }
    if (openMenu !== null) placeMenu(tableHost, buildMenu(openMenu, live, filters, shown), openMenu);
    listenOutside(openMenu !== null);
    listenBulk(bulkFlags !== null);
    if (focusKey !== null) {
      // The control that was focused may be gone: clicking Segment replaces the button with the
      // progress group, and the batch's end replaces the group with the button. Land on the other.
      // The key is escaped: a header menu's keys carry stored values (a workspace path, a view typed by hand).
      // (2026-11-16, study flags) A flag's row leaves the list when its last holder loses it: focus goes to the box.
      // (2026-12-12, plan Task 8) Re-segment is replaced by the progress group as Segment is; Stop still lands on
      // Segment. (Plan 2026-12-12 Task 10) The import prompt's controls keep their keys across each toggle's redraw;
      // when the prompt itself is gone (Import pressed, the plan withdrawn), focus lands on Segment, the bar's action.
      const fallback = {
        segment: 'stop', stop: 'segment', resegment: 'stop', 'import-levels': 'segment', 'import-marks': 'segment',
        'import-comments': 'segment', 'import-flags': 'segment', 'import-models': 'segment',
        'import-conflict-newer': 'segment', 'import-conflict-library': 'segment', 'import-conflict-bundle': 'segment',
      }[focusKey]
        ?? (focusKey.startsWith('bulk-flag-') ? 'bulk-flag-input' : null);
      const byKey = (host, k) => host.querySelector(`[data-find-key="${CSS.escape(k)}"]`);
      const target = byKey(barHost, focusKey) ?? byKey(tableHost, focusKey)
        ?? (fallback ? byKey(barHost, fallback) : null)
        ?? (menuColumn ? byKey(tableHost, `filter-${menuColumn}`) : null);
      if (target) {
        target.focus();
        if (caret && typeof target.setSelectionRange === 'function') target.setSelectionRange(caret[0], caret[1]);
      }
    }
    placeFlagsPopup();
    placeBulkFlags();
  }

  // (2026-10-19, final review; R16) An outside press that closes the menu without a rebuild (closeMenuOnOutsidePress)
  // leaves the table exactly as a rebuild with no menu would draw it, so the gate's key is told so: its last slot, the
  // open menu, becomes null. Left saying the menu was open, the gate would take the funnel reopening that same menu for
  // no change and draw nothing; cleared wholesale instead, the next notification of any kind would rebuild, and one
  // landing between the press and its click would swallow the click again.
  function menuClosedInPlace() {
    if (lastKey !== null) lastKey = [...lastKey.slice(0, -1), null];
  }

  // (2026-11-16, the final review, M4) The same for the bar's flag list (closeBulkOnOutsidePress): its slot, directly
  // before openMenu, becomes null. Left stale, the next notification of any kind (a batch step) would rebuild, and one
  // landing between the press and its click would replace the pressed control and swallow the click.
  function bulkClosedInPlace() {
    if (lastKey !== null) lastKey = [...lastKey.slice(0, -2), null, lastKey.at(-1)];
  }

  const root = el('main', { class: 'studies-page' },
    el('div', { class: 'studies-page-inner' },
      el('div', { class: 'studies-header' },
        el('div', {}, el('h1', { class: 'studies-heading' }, 'Studies'), summary),
        el('div', { class: 'studies-header-spacer' }),
        search),
      tabs,
      findPanel,
      parametersHost));
  mounted = { update, host: tableHost, bar: barHost, zone, menuClosedInPlace, bulkClosedInPlace };
  update(state);
  // (2026-10-19) Back from a study lands on its row. The panel is rebuilt on every trip, so a fresh mount starts at
  // the top, and a reviewer returning from the fortieth film had to scroll down to it again. render() returns a
  // detached tree and the router places it afterwards, so the row is centred on a zero-delay timer, which runs after
  // the store notification that placed the panel and so finds it laid out; only this panel's own scroll moves, never
  // the document's. A timer, not requestAnimationFrame (gate feedback G1 of the header-filters round, 2026-10-19):
  // Chromium stops animation frames in a hidden or fully covered window, so the scroll never happened while the app
  // sat behind another window, and the smoke suite driving it could not see the row land. Nothing happens when the
  // study is not a row (filtered out, deleted, the Parameters tab up) or when this mount was replaced meanwhile.
  if (state.openId) {
    const openId = state.openId;
    setTimeout(() => {
      if (!mounted || mounted.host !== tableHost || !root.isConnected) return;
      revealRow(root, tableHost, openId);
    }, 0);
  }
  return root;
}

// Scrolls `page` (the list's scroll container) so the row for `id` sits in the middle of it -- only when the row is
// not already fully in view: a short list, or a row near the top, keeps the heading, the search box and the bar where
// they are. A row without layout (the Find panel hidden behind the Parameters tab) measures zero and is left alone.
function revealRow(page, host, id) {
  const row = host.querySelector(`.studies-row[data-study-id="${id}"]`);
  if (!row) return;
  const rowRect = row.getBoundingClientRect();
  if (rowRect.height === 0) return;
  const pageRect = page.getBoundingClientRect();
  if (rowRect.top >= pageRect.top && rowRect.bottom <= pageRect.bottom) return;
  page.scrollTop += rowRect.top - pageRect.top - (page.clientHeight - rowRect.height) / 2;
}
