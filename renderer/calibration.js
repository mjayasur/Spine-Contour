import { getState, setState } from './store.js';
import { normalizeCalibration, calibrationPathKey } from './data/calibration.js';
import { REVIEW_IMPORTING } from './data/status.js';
import { showToast } from './components/toast.js';

// Folder scans precede study creation. Keep compact results by full path until Load;
// after that the ordinary study saver persists them. Backend hashes verify reused bytes.
const byPath = new Map();

// Deep equality with key order normalised: a record read from disk and one the backend just
// returned need not agree on key order, and a re-scan that finds the same ruler is not a change.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

// The one way a study's calibration is written (studies-table spec 2026-09-10, section 8.4, site 4). An
// unchanged scale returns the SAME record, so nothing repaints and nothing is un-reviewed; a
// changed scale replaces the record and clears the review mark, because the disc heights on it are
// about to change. Exported for its unit test.
export function withCalibration(study, calibration) {
  if (JSON.stringify(canonical(study.calibration ?? null)) === JSON.stringify(canonical(calibration ?? null))) return study;
  return { ...study, calibration, reviewedAt: null };
}

export function calibrationForStudy(study) {
  return byPath.get(calibrationPathKey(study.filePath)) ?? normalizeCalibration(study.calibration);
}

// (Plan 2026-12-12 Task 6, P19) While a bundle import runs (`flagsBusy === 'import'`) nothing changes -- neither the scale
// remembered by path nor any study -- and the toast says why: the import may place the bundle's reference over a scale
// applied meanwhile, or drop a reviewed film whose annotation file it has already written. This covers the Calibration
// screen's Apply reference and Clear scale and the folder calibration's Process folder.
export function rememberCalibration(filePath, response) {
  if (getState().flagsBusy === 'import') {
    showToast(`${REVIEW_IMPORTING}.`);
    return;
  }
  const calibration = normalizeCalibration(response);
  if (!filePath || !calibration) return;
  const key = calibrationPathKey(filePath);
  byPath.set(key, calibration);
  const state = getState();
  let changed = false;
  const studies = state.studies.map(study => {
    if (study.source !== 'real' || calibrationPathKey(study.filePath) !== key) return study;
    // A changed file at the same path is not the film underlying old geometry.
    if (study.geometry && study.calibration?.source_sha256 !== calibration.source_sha256) return study;
    const next = withCalibration(study, calibration);
    if (next !== study) changed = true;
    return next;
  });
  if (changed) setState({ studies });
}

export function attachCalibrations(studies) {
  return studies.map(study => {
    const calibration = byPath.get(calibrationPathKey(study.filePath));
    if (!calibration || (study.geometry && study.calibration?.source_sha256 !== calibration.source_sha256)) return study;
    return withCalibration(study, calibration);
  });
}
