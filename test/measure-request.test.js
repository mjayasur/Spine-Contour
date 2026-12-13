import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measureRequest, measuredGeometry } from '../renderer/data/measure-request.js';
import { cervicalMeasureGeometry } from '../renderer/data/cervical.js';
import { globalSvaMeasureGeometry } from '../renderer/data/global-sva.js';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

test('measureRequest shapes a lumbar request as the queue always has', () => {
  const g = { region: 'lumbar', vertebrae: { L1: 1 }, s1_superior: 2, femoral_circles: [], l1_center: [1, 1], image_width: 9 };
  assert.deepEqual(measureRequest(g, null), { vertebrae: { L1: 1 }, s1_superior: 2, femoral_circles: [], t1_superior: null, t4_centroid: null });
});

test('measureRequest keeps T1 and T4 when a lumbar-shaped geometry has them', () => {
  const g = { vertebrae: {}, s1_superior: null, femoral_circles: [], t1_superior: [[1, 2], [3, 4]], t4_centroid: [5, 6] };
  const request = measureRequest(g, null);
  assert.deepEqual(request.t1_superior, [[1, 2], [3, 4]]);
  assert.deepEqual(request.t4_centroid, [5, 6]);
});

test('measureRequest hands cervical and full-spine films to their own shapers with the calibration', () => {
  const cal = { pixelSpacing: 0.5 };
  const cervical = { region: 'cervical', vertebrae: { C2: { inferior: [[1, 2], [3, 4]] } }, image_width: 100, image_height: 100 };
  const full = { region: 'full_spine', vertebrae: {}, s1_superior: null, femoral_circles: [], image_width: 100, image_height: 100 };
  assert.deepEqual(measureRequest(cervical, cal), cervicalMeasureGeometry(cervical, cal));
  assert.deepEqual(measureRequest(full, cal), globalSvaMeasureGeometry(full, cal));
});

test('measuredGeometry adds the lumbar region to a legacy answer and leaves others alone', () => {
  const result = deepFreeze({ geometry: { vertebrae: {} } });
  assert.equal(measuredGeometry('lumbar', result).region, 'lumbar');
  assert.equal(measuredGeometry('cervical', result).region, undefined);
  assert.equal(measuredGeometry('lumbar', { geometry: { region: 'full_spine' } }).region, 'full_spine');
});

test('measuredGeometry never mutates the answer', () => {
  const result = deepFreeze({ geometry: { vertebrae: {} } });
  const out = measuredGeometry('lumbar', result);
  assert.notEqual(out, result.geometry);
  assert.equal(result.geometry.region, undefined);
});
