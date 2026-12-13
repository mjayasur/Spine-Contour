import { cervicalMeasureGeometry } from './cervical.js';
import { globalSvaMeasureGeometry } from './global-sva.js';

// The /measure request for a geometry and its calibration, and the lumbar region fix on the answer. One home for what
// the measure queue always sent, shared by the queue, the run core and the import.
export function measureRequest(geometry, calibration) {
  if (geometry.region === 'cervical') return cervicalMeasureGeometry(geometry, calibration);
  if (geometry.region === 'full_spine') return globalSvaMeasureGeometry(geometry, calibration);
  return {
    vertebrae: geometry.vertebrae,
    s1_superior: geometry.s1_superior,
    femoral_circles: geometry.femoral_circles,
    t1_superior: geometry.t1_superior ?? null,
    t4_centroid: geometry.t4_centroid ?? null,
  };
}

// Legacy lumbar /measure responses omit region. Preserve Auto's resolved type so an edit cannot turn a measured
// lumbar film back into an unknown film. Returns a new object when it adds the region; never mutates `result`.
export function measuredGeometry(requestRegion, result) {
  if (requestRegion === 'lumbar' && !result.geometry.region) return { ...result.geometry, region: 'lumbar' };
  return result.geometry;
}
