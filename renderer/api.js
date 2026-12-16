import { validate } from './data/persistence.js';
import { getState } from './store.js';

const GENERIC_FALLBACK_MESSAGE = 'The application encountered an unexpected error.';
const BRIDGE_UNAVAILABLE_MESSAGE =
  'The application bridge is unavailable. Try restarting Spine Contour.';
const IPC_PREFIX = /^Error invoking remote method '[^']*': (?:\w*Error): /;

function isDisplayableMessage(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (trimmed === 'undefined' || trimmed === 'null') return false;
  if (/^\[object .*\]$/.test(trimmed)) return false;
  return true;
}

function cleanMessage(error) {
  if (error instanceof Error && !error.message) {
    return GENERIC_FALLBACK_MESSAGE;
  }
  const raw = error && error.message ? error.message : String(error);
  const cleaned = raw.replace(IPC_PREFIX, '').trim();
  return isDisplayableMessage(cleaned) ? cleaned : GENERIC_FALLBACK_MESSAGE;
}

function getBridge() {
  return typeof window !== 'undefined' ? window.spineContour : undefined;
}

async function invoke(channel, ...args) {
  const bridge = getBridge();
  if (!bridge || typeof bridge[channel] !== 'function') {
    throw new Error(BRIDGE_UNAVAILABLE_MESSAGE);
  }
  try {
    return await bridge[channel](...args);
  } catch (error) {
    throw new Error(cleanMessage(error));
  }
}

export async function selectFile() {
  return invoke('selectFile');
}

export async function saveCalibration(reference) {
  assertWritable();
  return invoke('saveCalibration', reference);
}

export async function predict(request) {
  return invoke('predict', { performance: getState().performance, ...request });
}

// (2026-10-10, level editor) The original film, decoded for the display-only window / level:
// {width, height, bitsStored, valueMin, valueMax, window, scaled, pixels: Uint8Array of LE uint16}.
// A read, so it is not gated on persistence.
export async function decodeFilm({ name, data }) { return invoke('decodeFilm', { name, data }); }
export async function loadPerformance() { return invoke('loadPerformance'); }
export async function savePerformance(settings) { return invoke('savePerformance', settings); }
export async function listProcessors() { return invoke('listProcessors'); }
export async function cancelPredict(requestId) { return invoke('cancelPredict', requestId); }
export function onPredictionProgress(callback) {
  return getBridge()?.onPredictionProgress?.(callback) ?? (() => {});
}

export async function measure(geometry) {
  return invoke('measure', geometry);
}

export async function saveCsv(request) {
  return invoke('saveCsv', request);
}

export async function openExternal(url) {
  return invoke('openExternal', url);
}

// Set once, by the bootstrap, when the store on disk could not be loaded (a newer version, a
// record with a broken identity). From then on NOTHING is written for the session -- not
// studies.json and not a prediction sidecar -- because nextId() restarts at SP-1000 over a
// library it cannot see, and a sidecar write would replace another study's film.
let disabledReason = null;

const GENERIC_DISABLE_REASON = 'the saved studies could not be read';

export function disablePersistence(reason) {
  // A falsy or non-string reason must never CLEAR an existing disable: the contract gives
  // persistence no re-enable path, and disablePersistence('') or (null) would otherwise let
  // writes resume silently. Keep whatever reason is already set; if there is none, this call
  // still disables -- asking to stop writing always stops writing.
  const clean = typeof reason === 'string' && reason.trim().length > 0 ? reason : null;
  disabledReason = clean || disabledReason || GENERIC_DISABLE_REASON;
}

// The reason persistence is off this session, or null. Callers that would otherwise report a
// rejected write can say the plain thing instead of nesting three messages.
export function persistenceDisabledReason() {
  return disabledReason;
}

function assertWritable() {
  if (disabledReason) throw new Error(`Studies are not being saved: ${disabledReason}`);
}

// One display-ready sentence about what the main process had to do to the store on disk before
// it could be read -- today, that it quarantined studies.json and its sidecars -- or null.
// Parallel to persistenceDisabledReason() and read once by the bootstrap after the first render.
let loadNotice = null;

// Whether the compiled-in demo studies may be merged into the library. Defaults to FALSE and is
// only ever turned on by a load that actually reached the main process, because the load-error
// path in main.js leaves `real = []` with no payload at all -- and an installed app that failed
// to read its store must not answer by inventing nine studies.
let demoStudies = false;

export function demoStudiesAllowed() {
  return demoStudies;
}

export function storeLoadNotice() {
  return loadNotice;
}

// The raw store crosses the bridge; validation happens here so every caller receives
// Study[] with the shapes the viewer and panel read unguarded. A throw from validate is
// display-ready and deliberately NOT wrapped: it is not an IPC failure.
//
// The store's `notice` is captured BEFORE validation so it survives a throw, and a store the
// main process marked `persistenceUnsafe` (its quarantined sidecars could not be moved aside, so
// a reused SP-1000 could still overwrite one) disables persistence from right here rather than
// leaving it to the caller -- there is exactly one caller today and no way to make it the
// caller's job safely.
export async function loadStudies() {
  const raw = await invoke('loadStudies');
  const notice = raw && typeof raw === 'object' && typeof raw.notice === 'string' && raw.notice.trim()
    ? raw.notice
    : null;
  loadNotice = notice;
  demoStudies = raw && typeof raw === 'object' && raw.demoStudies === true;
  if (notice && raw.persistenceUnsafe) disablePersistence(notice);
  return validate(raw);
}

export async function saveStudies(studies) {
  assertWritable();
  return invoke('saveStudies', studies);
}

export async function loadPrediction(id) {
  return invoke('loadPrediction', id);
}

export async function savePrediction(id, response) {
  assertWritable();
  return invoke('savePrediction', id, response);
}

// Removes predictions/<id>.json. A missing sidecar resolves (the main process treats ENOENT as
// done). Gated like every other write: after disablePersistence nothing on disk is touched,
// because a sidecar under a reused id may belong to the library this build cannot read.
export async function deletePrediction(id) {
  assertWritable();
  return invoke('deletePrediction', id);
}

// (2026-10-10, level editor) The label record, userData/labels/<name>. The main process validates
// the name (it must be a bare <stem>.label.json) and the renderer picks it. The load is a read,
// like loadPrediction: null when there is no record. The save and the delete are writes, gated like
// every other: after disablePersistence nothing on disk is touched.
export async function loadLabelRecord(name) {
  return invoke('loadLabelRecord', name);
}

export async function saveLabelRecord(name, record) {
  assertWritable();
  return invoke('saveLabelRecord', name, record);
}

// A missing record resolves, as deletePrediction's missing sidecar does.
export async function deleteLabelRecord(name) {
  assertWritable();
  return invoke('deleteLabelRecord', name);
}

// (hand-work-reruns) Reads that tell a missing annotation file from a damaged one (`{ status, record? }`) and give a
// stored result's id, image size and geometry without its images, telling a missing sidecar from one that could not be
// read the same way (`{ status, facts? }`, final review FW-5). Callers treat a rejection (no bridge) as damaged. The backup and settle channels copy a film's own stored result aside
// during an import and put it back or drop the copy (P20); they write, so they are gated like every other write.
export async function readLabelRecord(name) { return invoke('readLabelRecord', name); }
export async function predictionFacts(id) { return invoke('predictionFacts', id); }
export async function backupPredictions(ids) { assertWritable(); return invoke('backupPredictions', ids); }
export async function settlePredictionBackups(request) { assertWritable(); return invoke('settlePredictionBackups', request); }

// (2026-10-15, annotation bundles) The main process does all the file work; the renderer plans and hands over names.
// Only importBundle is gated on persistence: it writes sidecars, label records and calibration references into the
// data folder. exportBundle writes only into the folder the person chose, outside the data folder, and readBundle and
// hashFilms only read, so after disablePersistence a library can still be exported and a bundle still inspected.
export async function exportBundle(request) { return invoke('exportBundle', request); }
export async function readBundle(dir) { return invoke('readBundle', dir); }
export async function hashFilms(paths) { return invoke('hashFilms', paths); }
export async function importBundle(request) { assertWritable(); return invoke('importBundle', request); }

// Uint8Array of the file's bytes, or null when the file no longer exists.
export async function readFile(filePath) {
  const bytes = await invoke('readFile', filePath);
  return bytes == null ? null : bytes;
}

// Workspace pickers and readers (plan 06). Through invoke() like every other wrapper: a
// missing bridge is the bridge-unavailable message, and the main process's display-ready
// throws ("No folder was selected.", "The CSV file was not found.") arrive without Electron's
// "Error invoking remote method" prefix. The two pickers resolve null on cancel; that is not
// an error and callers stay quiet on it, as with saveCsv.
export async function chooseFolder() {
  return invoke('chooseFolder');
}

// {files: string[], skipped: number} -- skipped counts unsupported files, links not followed,
// and unreadable subfolders. A root folder that cannot be read rejects; it is never {files: []}.
export async function scanFolder(dirPath) {
  return invoke('scanFolder', dirPath);
}

export async function chooseCsv() {
  return invoke('chooseCsv');
}

// The CSV's raw text. Parsing is renderer/data/csv.js's job (Task 3).
export async function readCsv(filePath) {
  return invoke('readCsv', filePath);
}

// Synchronous: the absolute path of a dropped File, or null when the bridge cannot provide
// one (an unavailable webUtils, an empty path). A null path never blocks a drop.
export function pathForFile(file) {
  const bridge = getBridge();
  if (!bridge || typeof bridge.pathForFile !== 'function') return null;
  try {
    const filePath = bridge.pathForFile(file);
    return typeof filePath === 'string' && filePath.length > 0 ? filePath : null;
  } catch (_error) {
    return null;
  }
}

// Optional original-image calibration; independent of prediction and landmark editing.
export async function calibrate(request) { return invoke('calibrate', { performance: getState().performance, ...request }); }
export async function learnCalibrationProfile(request) { return invoke('learnCalibrationProfile', request); }

export async function demoStudiesHidden() { return invoke('demoStudiesHidden'); }
// (2026-09-10, studies-table spec 9) true when the preference was written; false when the main
// process refused (a packaged build). The persistence-disabled guard applies, as it did to hiding.
export async function setDemoStudiesHidden(hidden) { assertWritable(); return invoke('setDemoStudiesHidden', hidden); }

// (Model training tab) The optional training runtime and its runs; see training-manager.cjs. Each call resolves the
// manager's whole status. Starting a run reads films and label records and writes only under userData/training, so
// it is not gated on persistence; switching the model in use is.
export async function trainingStatus() { return invoke('trainingStatus'); }
export async function trainingInstall(backend) { return invoke('trainingInstall', backend); }
export async function trainingDownloadBase(target) { return invoke('trainingDownloadBase', target); }
export async function trainingImportBase(target) { return invoke('trainingImportBase', target); }
export async function trainingStart(request) { return invoke('trainingStart', request); }
export async function trainingCancel() { return invoke('trainingCancel'); }
export async function trainingActivate(target, runId) { return invoke('trainingActivate', target, runId); }
export async function trainingDeleteRun(runId) { return invoke('trainingDeleteRun', runId); }
export async function trainingOpenFolder() { return invoke('trainingOpenFolder'); }
export function onTrainingChanged(callback) {
  return getBridge()?.onTrainingChanged?.(callback) ?? (() => {});
}
