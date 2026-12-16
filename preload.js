const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('spineContour', {
  calibrate: (request) => ipcRenderer.invoke('calibrate', request),
  saveCalibration: (reference) => ipcRenderer.invoke('save-calibration', reference),
  learnCalibrationProfile: (request) => ipcRenderer.invoke('calibration-profile', request),
  decodeFilm: (request) => ipcRenderer.invoke('decode-film', request),
  selectFile: () => ipcRenderer.invoke('select-file'),
  predict: (request) => ipcRenderer.invoke('predict', request),
  cancelPredict: (requestId) => ipcRenderer.invoke('cancel-predict', requestId),
  loadPerformance: () => ipcRenderer.invoke('load-performance'),
  savePerformance: (settings) => ipcRenderer.invoke('save-performance', settings),
  listProcessors: () => ipcRenderer.invoke('list-processors'),
  onPredictionProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('prediction-progress', listener);
    return () => ipcRenderer.removeListener('prediction-progress', listener);
  },
  measure: (geometry) => ipcRenderer.invoke('measure', geometry),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  saveCsv: (request) => ipcRenderer.invoke('save-csv', request),
  demoStudiesHidden: () => ipcRenderer.invoke('demo-studies-hidden'),
  setDemoStudiesHidden: (hidden) => ipcRenderer.invoke('set-demo-studies-hidden', hidden),
  loadStudies: () => ipcRenderer.invoke('load-studies'),
  saveStudies: (studies) => ipcRenderer.invoke('save-studies', studies),
  loadPrediction: (id) => ipcRenderer.invoke('load-prediction', id),
  savePrediction: (id, response) => ipcRenderer.invoke('save-prediction', id, response),
  deletePrediction: (id) => ipcRenderer.invoke('delete-prediction', id),
  loadLabelRecord: (name) => ipcRenderer.invoke('load-label-record', name),
  saveLabelRecord: (name, record) => ipcRenderer.invoke('save-label-record', name, record),
  deleteLabelRecord: (name) => ipcRenderer.invoke('delete-label-record', name),
  readLabelRecord: (name) => ipcRenderer.invoke('read-label-record', name),
  predictionFacts: (id) => ipcRenderer.invoke('prediction-facts', id),
  backupPredictions: (ids) => ipcRenderer.invoke('backup-predictions', ids),
  settlePredictionBackups: (request) => ipcRenderer.invoke('settle-prediction-backups', request),
  exportBundle: (request) => ipcRenderer.invoke('export-bundle', request),
  readBundle: (dir) => ipcRenderer.invoke('read-bundle', dir),
  hashFilms: (paths) => ipcRenderer.invoke('hash-films', paths),
  importBundle: (request) => ipcRenderer.invoke('import-bundle', request),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  scanFolder: (dirPath) => ipcRenderer.invoke('scan-folder', dirPath),
  chooseCsv: () => ipcRenderer.invoke('choose-csv'),
  readCsv: (filePath) => ipcRenderer.invoke('read-csv', filePath),
  // Electron >= 32 removed File.path; this is the sanctioned replacement, and File objects
  // cross the context bridge. Used by the Studies dropzone so a dropped film keeps a real path.
  pathForFile: (file) => webUtils.getPathForFile(file),
  // (Model training tab) see training-manager.cjs. Every call resolves the manager's whole status.
  trainingStatus: () => ipcRenderer.invoke('training-status'),
  trainingInstall: (backend) => ipcRenderer.invoke('training-install', backend),
  trainingDownloadBase: (target) => ipcRenderer.invoke('training-download-base', target),
  trainingImportBase: (target) => ipcRenderer.invoke('training-import-base', target),
  trainingStart: (request) => ipcRenderer.invoke('training-start', request),
  trainingCancel: () => ipcRenderer.invoke('training-cancel'),
  trainingActivate: (target, runId) => ipcRenderer.invoke('training-activate', target, runId),
  trainingDeleteRun: (runId) => ipcRenderer.invoke('training-delete-run', runId),
  trainingOpenFolder: () => ipcRenderer.invoke('training-open-folder'),
  onTrainingChanged: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('training-changed', listener);
    return () => ipcRenderer.removeListener('training-changed', listener);
  },
});
