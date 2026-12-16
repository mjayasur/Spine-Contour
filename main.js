const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readStudyStore, writeStudyStore, readJsonOrNull, writeJsonAtomic, readJsonStatus, predictionFactsStatus, backupFile, settleBackup, settleLists } = require('./store-io.js');
const { isStudyId, isLabelFileName, exportBundle, readBundle, hashFiles, placeImport } = require('./bundle-io.js');
const { scanFolder } = require('./scan-folder.js');
const { postForm, normalizePerformance, normalizeProcessors } = require('./backend-client.cjs');
const { createCalibrationStore } = require('./calibration-io.js');
const { createTrainingManager } = require('./training-manager.cjs');

// buildChannel is injected by electron-builder.preview.yml via extraMetadata.
// It is absent in development and in production builds, so both fall through
// to the plain title.
const pkg = require('./package.json');
const IS_PREVIEW = pkg.buildChannel === 'preview';
const APP_TITLE = IS_PREVIEW ? 'Spine-Contour Preview' : 'Spine-Contour';

// The nine compiled-in demo studies are a DEVELOPMENT fixture: an installed app must open on an
// empty library, so an installed study is always one the user put there. Every packaged build is
// excluded, preview included -- the preview installer is the one that gets tested, so leaving
// demos in it would mean the tested app never shows the empty state the real one ships with.
// (docs/ROADMAP.md wanted them kept in preview; that is the one line this reverses. To restore
// it, make this `!app.isPackaged || IS_PREVIEW`.)
//
// The gate is here rather than in the two electron-builder file allowlists on purpose: they
// ship renderer/ by glob, and excluding renderer/data/demo-studies.js would leave the bare
// import in renderer/data/persistence.js resolving to nothing, so the renderer would fail to
// boot -- and the CI check only compares the two allowlists to each other, so it would pass.
const SHOW_DEMO_STUDIES = !app.isPackaged;

// Development only: point a run at a scratch profile so smoke runs never write into the
// developer's real studies.json. Ignored in packaged builds. setPath throws on a directory
// that does not exist, so create it first.
if (!app.isPackaged && process.env.SPINE_CONTOUR_USER_DATA) {
  fs.mkdirSync(process.env.SPINE_CONTOUR_USER_DATA, { recursive: true });
  app.setPath('userData', process.env.SPINE_CONTOUR_USER_DATA);
}

const calibrationStore = createCalibrationStore(path.join(app.getPath('userData'), 'calibrations'));
ipcMain.handle('save-calibration', (_event, reference) => calibrationStore.save(reference));

function storePath() {
  return path.join(app.getPath('userData'), 'studies.json');
}

// Sidecar ids come from the renderer; isStudyId (bundle-io.js) keeps them inside predictions/ and
// keeps demo ids (SP-0030..SP-0042, which have no film) out of it.
function predictionPath(id) {
  if (!isStudyId(id)) throw new Error('Invalid study id.');
  return path.join(app.getPath('userData'), 'predictions', `${id}.json`);
}

// (2026-10-10, level editor) The label record: one JSON file per film under userData/labels/. The
// renderer picks the name (<stem>.label.json, stored on the study as labelFile) and this process only
// validates it (isLabelFileName, bundle-io.js). No path separators and no leading dot, so '.' and
// '..' cannot form and nothing outside labels/ is reachable.
function labelPath(name) {
  if (!isLabelFileName(name)) throw new Error('Invalid label file name.');
  return path.join(app.getPath('userData'), 'labels', name);
}

// (Model training tab) The optional training runtime, its runs and the fine-tuned models in use; see
// training-manager.cjs. A packaged app carries the trainer's Python sources beside the backend binary
// (extraResources `training-src`); development runs them from the repository and can start from its weights.
const training = createTrainingManager({
  userData: app.getPath('userData'),
  sourceRoot: app.isPackaged ? path.join(process.resourcesPath, 'training-src') : __dirname,
  bundledWeights: app.isPackaged ? null : path.join(__dirname, 'backend', 'weights'),
  labelPath,
  python: !app.isPackaged && process.env.SPINE_CONTOUR_TRAINING_PYTHON ? process.env.SPINE_CONTOUR_TRAINING_PYTHON : null,
  onChange: () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('training-changed', training.status());
  },
});

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const APP_ICON = path.join(__dirname, 'assets', 'branding', 'spinecontour-mark-dark.png');

let backendBaseUrl = null;
let backendProcess = null;
let backendStartupError = null;
let mainWindow = null;
let quitting = false;
const predictions = new Map();
let performanceWrites = Promise.resolve();

ipcMain.handle('load-performance', async () => normalizePerformance(
  await readJsonOrNull(path.join(app.getPath('userData'), 'performance.json'))));
ipcMain.handle('save-performance', (_event, value) => {
  const settings = normalizePerformance(value);
  performanceWrites = performanceWrites.catch(() => {}).then(() =>
    writeJsonAtomic(path.join(app.getPath('userData'), 'performance.json'), settings));
  return performanceWrites.then(() => settings);
});
// The processors the bundled runtime can run the models on: the CPU, and on Windows each
// DirectX 12 GPU (docs/gpu-processing.md). Listed by the backend, never guessed here.
ipcMain.handle('list-processors', async () => {
  if (!backendBaseUrl) throw new Error('The backend is not ready.');
  const response = await fetch(`${backendBaseUrl}/processors`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Could not list processors (${response.status}).`);
  return normalizeProcessors(await response.json());
});
ipcMain.handle('cancel-predict', (event, requestId) => {
  const active = predictions.get(requestId);
  if (active?.sender === event.sender) active.controller.abort();
});

function appendPerformance(form, value) {
  const settings = normalizePerformance(value);
  form.append('processing_mode', settings.mode);
  form.append('cpu_threads', String(settings.cpuThreads));
  form.append('crop_localizer', String(settings.cropLocalizer));
  form.append('toolbar_removal', String(settings.toolbarRemoval));
  form.append('processor', settings.processor);
  return settings;
}

ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Radiographs', extensions: ['dcm', 'dicom', 'png', 'jpg', 'jpeg', 'tif', 'tiff', 'bmp', 'webp'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  return {
    name: path.basename(filePath),
    data: await fsPromises.readFile(filePath),
    path: filePath,
  };
});

// (2026-10-10, level editor) The original film's own pixels for the stage's display-only window /
// level (backend/decode.py). The base64 becomes bytes here, so the renderer receives a Uint8Array of
// little-endian uint16 (structured-clonable) instead of a string a third larger.
ipcMain.handle('decode-film', async (_event, request) => {
  if (!backendBaseUrl) throw new Error('The backend is not ready.');
  const bytes = request?.data instanceof Uint8Array ? request.data : Uint8Array.from(request?.data?.data || request?.data || []);
  if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('Select an image smaller than 50 MB.');
  const form = new FormData();
  form.append('file', new Blob([bytes]), request.name || 'image');
  const response = await fetch(`${backendBaseUrl}/decode`, { method: 'POST', body: form, signal: AbortSignal.timeout(60000) });
  const body = await response.json();
  if (!response.ok) throw new Error(body.detail || 'Could not decode the film.');
  const pixels = Buffer.from(body.pixels_base64, 'base64');
  return {
    width: body.width,
    height: body.height,
    bitsStored: body.bits_stored ?? null,
    valueMin: body.value_min,
    valueMax: body.value_max,
    window: body.window ?? null,
    scaled: body.scaled === true,
    pixels: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
  };
});

ipcMain.handle('calibrate', async (_event, request) => {
  if (!backendBaseUrl) throw new Error('The backend is not ready.');
  const bytes = request.data instanceof Uint8Array
    ? request.data : Uint8Array.from(request.data?.data || request.data || []);
  if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('Select an image smaller than 50 MB.');
  const savedReference = await calibrationStore.forImage(bytes);
  const form = new FormData();
  form.append('file', new Blob([bytes]), request.name);
  if (request.profile) form.append('profile', JSON.stringify(request.profile));
  if (savedReference) form.append('calibration', JSON.stringify(savedReference));
  form.append('include_preview', request.includePreview === false ? 'false' : 'true');
  form.append('preview_only', request.previewOnly ? 'true' : 'false');
  appendPerformance(form, request.performance);
  return postForm(`${backendBaseUrl}/calibrate-stream`, form);
});

ipcMain.handle('calibration-profile', async (_event, request) => {
  if (!backendBaseUrl) throw new Error('The backend is not ready.');
  const bytes = request.data instanceof Uint8Array ? request.data : Uint8Array.from(request.data?.data || request.data || []);
  if (!bytes.byteLength || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('Select an image smaller than 50 MB.');
  const form = new FormData();
  form.append('file', new Blob([bytes]), request.name);
  form.append('endpoints', JSON.stringify(request.endpoints));
  const response = await fetch(`${backendBaseUrl}/calibration-profile`, { method: 'POST', body: form });
  const body = await response.json();
  if (!response.ok) throw new Error(body.detail || 'Could not learn reference appearance.');
  return body;
});

ipcMain.handle('predict', async (event, request) => {
  if (!backendBaseUrl) throw new Error('The bundled backend is not ready.');
  if (!request || typeof request.name !== 'string') throw new Error('No radiograph was selected.');

  const bytes = request.data instanceof Uint8Array
    ? request.data
    : Uint8Array.from(request.data?.data || request.data || []);
  if (bytes.byteLength === 0) throw new Error('The selected file is empty.');
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('The selected file exceeds 50 MB.');

  const form = new FormData();
  form.append('file', new Blob([bytes]), request.name);
  form.append('modality', request.modality);
  form.append('body_part', request.bodyPart);
  if (typeof request.anteriorSide === 'string') form.append('anterior_side', request.anteriorSide);
  // (2026-11-12) Crop marks the person placed; the backend validates them against the decoded film.
  if (request.regionHints && typeof request.regionHints === 'object') form.append('region_hints', JSON.stringify(request.regionHints));
  form.append('view', request.view);
  const calibration = await calibrationStore.forImage(bytes) ?? request.calibration;
  if (calibration) form.append('calibration', JSON.stringify(calibration));
  // Which model reads which structure. Only strings go through; the backend fills
  // its own defaults for anything omitted and rejects anything it does not offer.
  const models = request.models && typeof request.models === 'object' ? request.models : {};
  for (const [structure, field] of [['vertebrae', 'vertebra_model'], ['femoral', 'femoral_model'], ['s1', 's1_model']]) {
    if (typeof models[structure] === 'string' && models[structure]) form.append(field, models[structure]);
  }

  appendPerformance(form, request.performance);
  const requestId = request.requestId ?? randomUUID();
  if (typeof requestId !== 'string' || !requestId || predictions.has(requestId)) {
    throw new Error('A unique processing request is required.');
  }
  const controller = new AbortController();
  predictions.set(requestId, { controller, sender: event.sender });
  const disconnected = () => controller.abort();
  event.sender.once('destroyed', disconnected);
  try {
    return await postForm(`${backendBaseUrl}/predict-stream`, form, {
      signal: controller.signal,
      onProgress: (progress) => {
        if (!event.sender.isDestroyed()) event.sender.send('prediction-progress', { ...progress, requestId });
      },
    });
  } finally {
    event.sender.removeListener('destroyed', disconnected);
    predictions.delete(requestId);
  }
});

// (Final review FW-3) Bounded like /processors and /decode, so a stalled backend cannot hold an import's measuring pass,
// a re-run or the editor's measure queue for ever: each of those already turns a rejection into its own per-film
// failure. A minute, so a slow machine is not cut off.
ipcMain.handle('measure', async (_event, geometry) => {
  if (!backendBaseUrl) throw new Error('The bundled backend is not ready.');
  const response = await fetch(`${backendBaseUrl}/measure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(geometry),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Measurement update failed with status ${response.status}.`);
  }
  return response.json();
});

// (Model training tab) Every handler resolves the manager's whole status, which the tab renders from.
ipcMain.handle('training-status', () => training.refresh());
ipcMain.handle('training-install', (_event, backend) => training.installRuntime(backend));
ipcMain.handle('training-download-base', (_event, target) => training.downloadBase(target));
ipcMain.handle('training-import-base', async (_event, target) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose the starting weights', properties: ['openFile'],
    filters: [{ name: 'Model weights', extensions: ['pt'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return training.status();
  return training.importBase(target, result.filePaths[0]);
});
ipcMain.handle('training-start', (_event, request) => training.start(request));
ipcMain.handle('training-cancel', () => training.cancel());
ipcMain.handle('training-delete-run', (_event, runId) => training.deleteRun(runId));
// Switching a model restarts the inference backend, which reads the active models once at start. Refused
// while a film is processing: its request would die with the old process.
ipcMain.handle('training-activate', async (_event, target, runId) => {
  if (predictions.size > 0) throw new Error('Wait for processing to finish before switching models.');
  await training.activate(target, runId ?? null);
  await restartBackend();
  return training.status();
});
ipcMain.handle('training-open-folder', async () => {
  await fsPromises.mkdir(training.status().folder, { recursive: true });
  await shell.openPath(training.status().folder);
});

// http and https as before, plus a bare mailto: for the landing gate's contact address. The
// mailto pattern is deliberately strict -- one address, no query string -- because `?subject=`
// and `?body=` would let a caller compose a message on the user's behalf in their real mail
// client, and nothing in this app needs to do that.
const HTTP_URL = /^https?:\/\//i;
const MAILTO_URL = /^mailto:[^\s?&<>()[\]\\,;:"]+@[^\s?&<>()[\]\\,;:"]+\.[a-z]{2,}$/i;

ipcMain.handle('open-external', async (_event, url) => {
  if (typeof url !== 'string' || !(HTTP_URL.test(url) || MAILTO_URL.test(url))) {
    throw new Error('Only http, https or mailto URLs can be opened externally.');
  }
  await shell.openExternal(url);
});

ipcMain.handle('save-csv', async (_event, request) => {
  if (!request || typeof request.text !== 'string') throw new Error('Nothing to export.');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export measurements',
    defaultPath: request.suggestedName || 'spine-contour-export.csv',
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  // Cancelling is a normal outcome, not an error: resolve null and let the renderer stay quiet.
  if (result.canceled || !result.filePath) return null;
  await fsPromises.writeFile(result.filePath, request.text, 'utf8');
  return result.filePath;
});

// A quarantined studies.json must take its sidecars with it (plan 05 final review). Left behind,
// predictions/ is a set of orphans the fresh store cannot see: nextId() restarts at SP-1000 and
// the first completed run's savePrediction writes over the previous library's film and overlay,
// irreversibly. Moving both aside under ONE timestamp makes the pair a single recoverable unit
// and leaves nothing a reused id can clobber, so persistence stays on.
//
// (2026-10-10, level editor) labels/ moves under the same stamp: the label records are named for the
// film, not the study id, so a fresh library's first film of the same name would write over the
// previous library's record.
//
// The notices below are display-ready: renderer/api.js hands them to showToast verbatim, so they
// name the files and nothing else about the profile.
function quarantineNotice(storeFile, sidecarDir, labelsDir) {
  // The second sentence has to match what the user is actually looking at. With demos gated off
  // in a packaged build, a quarantined store leaves an EMPTY list, and promising demo studies
  // over it would be the app describing a state it is not in.
  const running = SHOW_DEMO_STUDIES
    ? 'Spine-Contour is running on the demo studies.'
    : 'Spine-Contour is running on an empty library.';
  return `Your saved studies could not be read and were moved aside as ${storeFile} (with ${sidecarDir} and ${labelsDir}). `
    + `${running} To recover, quit and rename them back.`;
}

// `stuck` names the folders that could not be moved: 'predictions', 'labels' or both.
function sidecarMoveFailedNotice(storeFile, stuck) {
  const saved = stuck.map((folder) => (folder === 'labels' ? 'label records' : 'segmentation images')).join(' and ');
  const folders = `${stuck.join(' and ')} ${stuck.length === 1 ? 'folder' : 'folders'}`;
  return `Your saved studies could not be read and were moved aside as ${storeFile}, but the saved `
    + `${saved} could not be moved with them. Nothing is being saved this session, so none `
    + `of them can be overwritten. Quit and move the ${folders} aside to recover.`;
}

ipcMain.handle('demo-studies-hidden', async () => {
  const preferences = await readJsonOrNull(path.join(app.getPath('userData'), 'library-preferences.json'));
  return preferences?.hideDemoStudies === true;
});

// (2026-09-10, studies-table spec 9) the Settings toggle's write. The demos are a development
// fixture: a packaged build never shows them, never renders the toggle, and refuses this write
// outright -- so the preference cannot be set in an installed build even by a stray call.
ipcMain.handle('set-demo-studies-hidden', async (_event, hidden) => {
  if (app.isPackaged) return false;
  const file = path.join(app.getPath('userData'), 'library-preferences.json');
  const preferences = await readJsonOrNull(file);
  await writeJsonAtomic(file, { ...preferences, hideDemoStudies: hidden === true });
  return true;
});

ipcMain.handle('load-studies', async () => {
  const store = await readStudyStore(storePath());
  if (!store.quarantined) return { ...store, notice: null, demoStudies: SHOW_DEMO_STUDIES };

  // Share the store's own timestamp so the names pair up on sight.
  const stamp = /\.corrupt-(\d+)$/.exec(store.quarantined);
  const suffix = stamp ? stamp[1] : Date.now();
  const sidecarDir = `predictions.corrupt-${suffix}`;
  const labelsDir = `labels.corrupt-${suffix}`;
  const root = app.getPath('userData');
  // Both folders are tried even when the first fails, and either failure takes the one unsafe path
  // below: a record left behind can be overwritten by a reused id or a same-named film.
  const stuck = [];
  for (const [folder, aside] of [['predictions', sidecarDir], ['labels', labelsDir]]) {
    try {
      await fsPromises.rename(path.join(root, folder), path.join(root, aside));
    } catch (error) {
      // A fresh profile has no predictions/ at all, and a library never edited has no labels/.
      // That is the normal case, not a failure.
      if (error.code !== 'ENOENT') stuck.push(folder);
    }
  }
  if (stuck.length > 0) {
    return {
      ...store,
      notice: sidecarMoveFailedNotice(store.quarantined, stuck),
      persistenceUnsafe: true,
      demoStudies: SHOW_DEMO_STUDIES,
    };
  }
  return { ...store, notice: quarantineNotice(store.quarantined, sidecarDir, labelsDir), demoStudies: SHOW_DEMO_STUDIES };
});

ipcMain.handle('save-studies', async (_event, studies) => {
  if (!Array.isArray(studies)) throw new Error('Nothing to save.');
  await writeStudyStore(storePath(), studies);
});

ipcMain.handle('load-prediction', (_event, id) => readJsonOrNull(predictionPath(id)));

ipcMain.handle('save-prediction', async (_event, id, response) => {
  if (!response || typeof response !== 'object') throw new Error('Nothing to save.');
  await writeJsonAtomic(predictionPath(id), response);
});

// Removing a sidecar that is already gone is the outcome the caller wanted, not an error:
// a study that never completed a run has no sidecar, and neither does one whose run failed
// to write it. predictionPath validates the id, so nothing outside predictions/ is reachable.
ipcMain.handle('delete-prediction', async (_event, id) => {
  // ABOVE the try: predictionPath's `Invalid study id.` is already display-ready and must keep
  // propagating unchanged. Only the unlink itself is mapped below -- on Windows a held handle
  // (an antivirus scan, a synced profile, a read-only file) raises EPERM/EBUSY, and re-throwing
  // it puts an errno string and an absolute path containing the user's account name in a toast.
  const file = predictionPath(id);
  try {
    await fsPromises.unlink(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('The file is locked or the folder is not writable. Close anything that may be using it, then try again.');
  }
});

// (2026-10-10, level editor) The label record, one file per film (see labelPath). The load resolves
// null for a record that was never written or cannot be parsed, like a sidecar. writeJsonAtomic
// creates labels/ on the first save.
ipcMain.handle('load-label-record', (_event, name) => readJsonOrNull(labelPath(name)));

ipcMain.handle('save-label-record', async (_event, name, record) => {
  if (!record || typeof record !== 'object') throw new Error('Nothing to save.');
  await writeJsonAtomic(labelPath(name), record);
});

// (hand-work-reruns) Missing versus damaged: `{ status: 'missing' | 'damaged' | 'ok', record? }`. Never rejects; a name
// labelPath refuses is damaged.
ipcMain.handle('read-label-record', async (_event, name) => {
  let file;
  try { file = labelPath(name); } catch (_error) { return { status: 'damaged' }; }
  const result = await readJsonStatus(file);
  return result.status === 'ok' ? { status: 'ok', record: result.value } : { status: result.status };
});

// A stored result's id, image size and geometry, read without handing its images to the renderer. (Final review FW-5)
// Missing versus damaged, as read-label-record: `{ status: 'missing' | 'damaged' | 'ok', facts? }`. A read refused (a
// locked file), a sidecar that is not JSON or holds no stored result, and an id predictionPath refuses are damaged.
// Never rejects.
ipcMain.handle('prediction-facts', async (_event, id) => {
  let file;
  try { file = predictionPath(id); } catch (_error) { return { status: 'damaged' }; }
  return predictionFactsStatus(await readJsonStatus(file));
});

// (P20) A film's own stored result copied aside before an import places the bundle's over it, then put back or dropped
// once the import settles. The copy sits beside the sidecar, so nothing lists predictions/ and a backup left behind is
// never read. Neither handler rejects; each id's outcome is in the answer.
const backupPath = id => `${predictionPath(id)}.import-backup`;

ipcMain.handle('backup-predictions', async (_event, ids) => {
  const out = {};
  for (const id of Array.isArray(ids) ? ids : []) {
    try { out[id] = await backupFile(predictionPath(id), backupPath(id)); } catch (_error) { out[id] = 'failed'; }
  }
  return out;
});

// Each id is settled once: settleLists drops repeats and never discards an id it restores (final review M4-1).
ipcMain.handle('settle-prediction-backups', async (_event, request) => {
  const out = {};
  const { restore, discard } = settleLists(request);
  const settle = async (ids, op) => {
    for (const id of ids) {
      try { out[id] = await settleBackup(predictionPath(id), backupPath(id), op); } catch (_error) { out[id] = 'failed'; }
    }
  };
  await settle(restore, 'restore');
  await settle(discard, 'discard');
  return out;
});

// Same terms as delete-prediction: a record that is already gone is the outcome the caller wanted
// (a film never edited has none), labelPath validates the name before the try, and the unlink's own
// failure is mapped to the same display-ready sentence rather than an errno string and a path.
ipcMain.handle('delete-label-record', async (_event, name) => {
  const file = labelPath(name);
  try {
    await fsPromises.unlink(file);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('The file is locked or the folder is not writable. Close anything that may be using it, then try again.');
  }
});

// (2026-10-15, annotation bundles; spec 2026-10-15-annotation-bundle-export-import-design.md) The four bundle
// channels. bundle-io.js does the file work and validates every name before it builds a path from it; these handlers
// check the request's shape and hand in the data folders themselves, so the renderer never names a folder under
// userData. Every throw is display-ready: renderer/api.js strips the IPC prefix and the Studies screen hands the
// message to a toast verbatim.
function bundleDataFolders() {
  const root = app.getPath('userData');
  return {
    predictions: path.join(root, 'predictions'),
    labels: path.join(root, 'labels'),
    calibrations: path.join(root, 'calibrations'),
  };
}

function isExistingFolder(target) {
  if (typeof target !== 'string' || target.length === 0) return false;
  try {
    return fs.existsSync(target) && fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// The parent is the folder the person just chose. Checked here, before exportBundle creates anything, so a drive that
// went away between the pick and the export, or a path that names a file, reads as the folder not being found.
ipcMain.handle('export-bundle', async (_event, request) => {
  const { parent, name, entries, appVersion } = request ?? {};
  if (!isExistingFolder(parent)) throw new Error('The folder was not found.');
  return exportBundle({ parent, name, entries, appVersion, paths: bundleDataFolders() });
});

// manifest.json, each study.json and each label record are parsed and returned; sidecars and calibrations are parsed
// to be checked and dropped (ruling S38), films only checked for, so the renderer never sees their bytes. A folder
// that is not a bundle rejects with readBundle's own sentence.
ipcMain.handle('read-bundle', async (_event, dir) => {
  if (typeof dir !== 'string' || dir.length === 0) throw new Error('The folder was not found.');
  return readBundle(dir);
});

// The library's own films, hashed so an import can match a study by content (plan PB3). Each film is streamed, never
// held whole, and hashFiles has no size cap; the 500-path cap keeps one request from asking for an unbounded list (the
// screen sends larger lists in batches).
ipcMain.handle('hash-films', async (_event, paths) => {
  if (!Array.isArray(paths) || paths.length > 500 || !paths.every(file => typeof file === 'string')) {
    throw new Error('Invalid request.');
  }
  return hashFiles(paths);
});

// Places the confirmed studies' files: per study the calibration, the sidecar, then the label record last (ruling
// S38). A study whose bundle file is gone or damaged, or whose calibration the store refuses, is skipped and the rest
// go on; a write that fails in the data folder stops the import there (plan PB5). It resolves {placed, skipped,
// failed} rather than rejecting, and the renderer applies only the placed studies to the store. A study stopped part
// way can leave its calibration and sidecar placed with its old record, so the store still names the old result and
// importing the bundle again plans the update again. A calibration reference goes through the store's own save,
// which validates it and keeps its review revision counting.
ipcMain.handle('import-bundle', async (_event, request) => {
  const { dir, actions } = request ?? {};
  if (!Array.isArray(actions)) throw new Error('Invalid request.');
  return placeImport({
    dir,
    actions,
    paths: bundleDataFolders(),
    saveCalibration: (reference) => calibrationStore.save(reference),
  });
});

// The film bytes for a persisted study. Resolves null when the file is gone — that is an
// outcome the renderer handles (relocate), not an error. Other failures throw.
ipcMain.handle('read-file', async (_event, filePath) => {
  if (typeof filePath !== 'string' || filePath.length === 0) return null;
  if (!fs.existsSync(filePath)) return null;
  const stat = await fsPromises.stat(filePath);
  if (stat.size > MAX_UPLOAD_BYTES) throw new Error('The file exceeds 50 MB.');
  return fsPromises.readFile(filePath);
});

// Workspace pickers and readers (plan 06). Local filesystem and native dialogs only: none of
// these touch backendBaseUrl or fetch, so nothing leaves the machine. Both pickers are parented
// on mainWindow so they are modal, like save-csv above; cancelling resolves null, which the
// renderer treats as "nothing happened", never as an error. Every throw below is display-ready:
// renderer/api.js strips the IPC prefix and the Workspace hands the message to a toast verbatim.
ipcMain.handle('choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// scanFolder's success shape is {files, skipped} with no error field, so a folder that cannot
// be read REJECTS rather than reporting an empty folder: "0 radiographs found" must never
// describe a permissions failure or a drive that went away between the pick and the scan.
// scan-folder.js lets its root readdir propagate for exactly this reason.
ipcMain.handle('scan-folder', async (_event, dirPath) => {
  if (typeof dirPath !== 'string' || !dirPath) throw new Error('No folder was selected.');
  if (!fs.existsSync(dirPath)) throw new Error('The folder was not found.');
  try {
    return await scanFolder(dirPath);
  } catch {
    throw new Error('The folder could not be read. Check that you still have permission to open it.');
  }
});

ipcMain.handle('choose-csv', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'CSV files', extensions: ['csv'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// Mirrors read-file above (existence, the 50 MB cap, then the read), except that a missing CSV
// is an error here: the contract gives readCsv no null outcome and there is no relocate flow
// for a CSV -- the user simply picks it again. A raw ENOENT/EACCES string is not display-ready,
// so stat and read are both mapped.
ipcMain.handle('read-csv', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath) throw new Error('No CSV file was selected.');
  if (!fs.existsSync(filePath)) throw new Error('The CSV file was not found.');
  let stat;
  try {
    stat = await fsPromises.stat(filePath);
  } catch {
    throw new Error('The CSV file could not be read. Check that you still have permission to open it.');
  }
  if (stat.size > MAX_UPLOAD_BYTES) throw new Error('The CSV file exceeds 50 MB.');
  try {
    return await fsPromises.readFile(filePath, 'utf8');
  } catch {
    throw new Error('The CSV file could not be read. Check that you still have permission to open it.');
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 900,
    minWidth: 900,
    minHeight: 700,
    title: APP_TITLE,
    icon: APP_ICON,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // The BrowserWindow `title` option is only the initial title: once the
  // renderer loads index.html, Chromium replaces it with that document's
  // <title>. Suppressing the event keeps APP_TITLE authoritative, which is
  // what distinguishes the preview window from the production one. This means
  // setting document.title later will silently do nothing: later plans that
  // need to change the window title must call mainWindow.setTitle() instead.
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });
  mainWindow.loadFile(path.join(__dirname, 'index.html')).catch((error) => {
    dialog.showErrorBox('Could not load Spine-Contour', error.message);
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

function developmentPython() {
  if (process.env.SPINE_CONTOUR_PYTHON) return process.env.SPINE_CONTOUR_PYTHON;
  const candidates = process.platform === 'win32'
    ? [path.join(__dirname, '.venv', 'Scripts', 'python.exe')]
    : [path.join(__dirname, '.venv', 'bin', 'python')];
  const localPython = candidates.find((candidate) => fs.existsSync(candidate));
  return localPython || (process.platform === 'win32' ? 'python' : 'python3');
}

function backendLaunch(port) {
  const binaryName = process.platform === 'win32' ? 'spine-contour-backend.exe' : 'spine-contour-backend';
  const bundledBinary = path.join(process.resourcesPath, 'backend-runtime', binaryName);
  if (app.isPackaged && fs.existsSync(bundledBinary)) {
    return {
      command: bundledBinary,
      args: ['--host', '127.0.0.1', '--port', String(port)],
      cwd: path.dirname(bundledBinary),
    };
  }
  return {
    command: developmentPython(),
    args: ['-m', 'uvicorn', 'backend.server:app', '--host', '127.0.0.1', '--port', String(port)],
    cwd: __dirname,
  };
}

async function waitForBackend() {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    if (backendStartupError) throw backendStartupError;
    if (backendProcess?.exitCode !== null) {
      throw new Error(`The bundled backend exited with code ${backendProcess.exitCode}.`);
    }
    try {
      const response = await fetch(`${backendBaseUrl}/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) return;
    } catch (_error) {
      // The process is still importing its dependencies.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The bundled backend did not start within 10 minutes.');
}

async function startBackend() {
  const port = await getFreePort();
  backendBaseUrl = `http://127.0.0.1:${port}`;
  const launch = backendLaunch(port);
  backendProcess = spawn(launch.command, launch.args, {
    cwd: launch.cwd,
    env: { ...process.env, PYTHONUNBUFFERED: '1',
      SPINE_CONTOUR_MODEL_CACHE: path.join(app.getPath('userData'), 'onnx-cache'),
      SPINE_CONTOUR_MODEL_OVERRIDES: training.activeFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backendProcess.once('error', (error) => {
    backendStartupError = error;
  });
  backendProcess.stdout.on('data', (chunk) => console.log(`[backend] ${chunk.toString().trimEnd()}`));
  backendProcess.stderr.on('data', (chunk) => console.error(`[backend] ${chunk.toString().trimEnd()}`));
  const started = backendProcess;
  backendProcess.once('exit', (code) => {
    // A process this app stopped on purpose (a model switch restarts the backend) is not a failure.
    if (!quitting && mainWindow && !started.stoppedOnPurpose) {
      dialog.showErrorBox('Spine-Contour backend stopped', `The bundled backend exited with code ${code}.`);
    }
  });
  await waitForBackend();
}

function stopBackend() {
  if (backendProcess) backendProcess.stoppedOnPurpose = true;
  if (backendProcess && backendProcess.exitCode === null) backendProcess.kill();
  backendProcess = null;
  backendBaseUrl = null;
}

let backendRestart = null;
function restartBackend() {
  backendRestart = (backendRestart ?? Promise.resolve()).catch(() => {}).then(async () => {
    stopBackend();
    backendStartupError = null;
    await startBackend();
  });
  return backendRestart;
}

app.whenReady().then(async () => {
  try {
    if (process.platform === 'darwin') app.dock.setIcon(APP_ICON);
    await startBackend();
    createWindow();
  } catch (error) {
    dialog.showErrorBox(
      'Could not start Spine-Contour',
      `${error.message}\n\nRun the cross-platform setup script and try again.`,
    );
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && backendBaseUrl) createWindow();
  });
});

// (Plan 2026-12-12 Task 10) The backend stops on will-quit, which Electron emits only once every window has closed,
// not on before-quit, which comes before the windows are asked: a bundle import in flight cancels the close through
// its beforeunload listener, and the quit with it, and its measuring calls still need the backend.
app.on('will-quit', () => {
  quitting = true;
  training.shutdown();
  stopBackend();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
