/**
 * Batch segmentation driver (batch spec 8.2): the one wiring of data/batch.js's createBatchDriver
 * to the real store, the toast, the persistence flag and the analysis screen's run core. Module
 * scope, beside router.js, so a batch outlives any screen. screens/studies.js starts and stops it;
 * nothing else imports it. The loop itself is pure and tested in test/batch.test.js.
 */
import { getState, setState } from './store.js';
import { showToast } from './components/toast.js';
import { persistenceDisabledReason } from './api.js';
import { segmentStudy } from './screens/analysis.js';
import { createBatchDriver } from './data/batch.js';

const driver = createBatchDriver({
  segment: (studyId) => segmentStudy(studyId, { batch: true }),
  getState,
  setState,
  showToast,
  persistenceDisabledReason,
});

export const startBatch = driver.startBatch;
export const stopBatch = driver.stopBatch;
// (Plan 2026-12-12 Task 7) The Find tab's Re-segment button: the same driver and run core, in the
// re-segment mode (already-segmented films run; their hand work is kept by segmentStudy).
export const startResegment = (ids) => driver.startBatch(ids, { mode: 'resegment' });
