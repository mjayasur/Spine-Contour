import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRAINING_TARGETS, RATE_PRESETS, presetRate, presetOf, formatRate, parseRate, describeRate, isAnnotated, trainingFilms,
  filmFlags, heldOut, filmAdvice, metricRows, runVerdict, runUsable,
} from '../renderer/data/training.js';

const study = (over = {}) => ({ id: 'SP-1', name: 'a', source: 'file', filePath: '/f/a.png', labelFile: 'a.label.json', region: 'lumbar', ...over });

test('every target has three rising rates and the balanced one is the middle', () => {
  for (const target of TRAINING_TARGETS) {
    assert.equal(target.rates.length, 3);
    assert.ok(target.rates[0] < target.rates[1] && target.rates[1] < target.rates[2], target.id);
    assert.equal(presetRate(target.id, 'balanced'), target.rates[1]);
    assert.equal(presetOf(target.id, target.rates[0]), 'light');
    assert.equal(presetOf(target.id, target.rates[2]), 'aggressive');
  }
  assert.deepEqual(RATE_PRESETS.map((preset) => preset.id), ['light', 'balanced', 'aggressive']);
  assert.equal(presetRate('nope', 'light'), null);
});

test('rates format, parse and describe', () => {
  assert.equal(formatRate(1e-5), '1e-5');
  assert.equal(formatRate(1.5e-5), '1.5e-5');
  assert.equal(formatRate(0.0002), '2e-4');
  assert.equal(parseRate(' 3E-6 '), 3e-6);
  assert.equal(parseRate('0.00001'), 1e-5);
  assert.equal(parseRate('1'), null);
  assert.equal(parseRate('abc'), null);
  assert.equal(parseRate(''), null);
  assert.equal(presetOf('lumbar_landmarks', 2e-5), null);
  assert.match(describeRate('lumbar_landmarks', 2e-5), /Between Balanced and Aggressive/);
  assert.match(describeRate('lumbar_landmarks', 1e-7), /barely move/);
  assert.match(describeRate('lumbar_landmarks', 1e-3), /diverge/);
  assert.match(describeRate('lumbar_landmarks', 1e-5), /^Recommended/);
  assert.match(describeRate('lumbar_landmarks', NaN), /between 1e-8 and 1e-2/);
});

test('only saved annotations of real films can teach a model', () => {
  assert.equal(isAnnotated(study()), true);
  assert.equal(isAnnotated(study({ labelFile: null })), false);
  assert.equal(isAnnotated(study({ filePath: '' })), false);
  assert.equal(isAnnotated(study({ source: 'demo' })), false);
});

test('films are filtered by the regions a target reads; an unknown region is left to the trainer', () => {
  const studies = [study(), study({ id: 'SP-2', name: 'c', region: 'cervical' }), study({ id: 'SP-3', name: 'f', region: 'full_spine' }),
    study({ id: 'SP-4', name: 'u', region: undefined }), study({ id: 'SP-5', labelFile: null })];
  assert.deepEqual(trainingFilms(studies, 'lumbar_landmarks').map((film) => film.id).sort(), ['SP-1', 'SP-3', 'SP-4']);
  assert.deepEqual(trainingFilms(studies, 'cervical_landmarks').map((film) => film.id).sort(), ['SP-2', 'SP-3', 'SP-4']);
  assert.equal(trainingFilms(studies, 'region').length, 4);
  assert.deepEqual(trainingFilms(studies, 'nope'), []);
  assert.deepEqual(filmFlags([{ flags: ['a', 'b'] }, { flags: ['b'] }]), [{ flag: 'b', count: 2 }, { flag: 'a', count: 1 }]);
});

test('held-out counts follow the trainer: none under five films, at least two left to train on', () => {
  assert.equal(heldOut(4, 0.2), 0);
  assert.equal(heldOut(5, 0.2), 1);
  assert.equal(heldOut(79, 0.2), 16);
  assert.equal(heldOut(5, 0.5), 3);
  assert.equal(heldOut(50, 0), 0);
  assert.match(filmAdvice(2, 0.2, 'balanced'), /at least three/);
  assert.match(filmAdvice(4, 0.2, 'balanced'), /none can be held out/);
  assert.match(filmAdvice(10, 0.2, 'aggressive'), /overfits/);
  assert.equal(filmAdvice(100, 0.2, 'aggressive'), null);
});

test('metric rows know which direction is better', () => {
  const rows = metricRows('lumbar_landmarks', { point_percent: 3.3, point_px: 9.8, slope_deg: 5 }, { point_percent: 3.0, point_px: 9.9, slope_deg: 5 });
  assert.deepEqual(rows.map((row) => row.better), [true, false, null]);
  assert.deepEqual(metricRows('femoral', { dice: 0.68 }, { dice: 0.69 }).map((row) => [row.before, row.after, row.better]), [['0.680', '0.690', true]]);
  assert.equal(metricRows('region', { map50_95: 0.2, map50: 0.6 }, null)[0].after, '—');
  assert.deepEqual(metricRows('femoral', null, null), []);
});

test('a run that kept the starting weights is not offered as a model', () => {
  const done = (result) => ({ status: 'complete', result: { epochs: 4, validation_films: 5, ...result } });
  assert.equal(runUsable(done({ best_epoch: 0 })), false);
  assert.equal(runUsable(done({ best_epoch: 3 })), true);
  assert.equal(runUsable({ status: 'failed', result: null }), false);
  assert.match(runVerdict(done({ best_epoch: 0 })), /changed nothing/);
  assert.match(runVerdict(done({ best_epoch: 3, improved: true })), /better than the starting model/);
  assert.match(runVerdict(done({ best_epoch: 4, improved: false })), /worse/);
  assert.match(runVerdict(done({ best_epoch: 4, validation_films: 0 })), /no films were held out/);
  assert.match(runVerdict({ status: 'failed', error: 'out of memory' }), /out of memory/);
});
