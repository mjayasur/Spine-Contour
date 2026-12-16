// The Model training tab's rules: which models can be fine-tuned, which films teach each one, the learning-rate
// presets and how a run's numbers read. Pure: no DOM, no store, no I/O. The main process (training-manager.cjs)
// and the worker (backend/finetune/worker.py) check every request again; this file decides what the tab offers.

import { regionKey } from './cervical.js';
import { studyName } from './labels.js';

// `rates` are [light, balanced, aggressive]; they mirror LEARNING_RATES in backend/finetune/worker.py.
export const TRAINING_TARGETS = Object.freeze([
  Object.freeze({
    id: 'lumbar_landmarks', label: 'Lumbar landmarks', model: 'HRNet',
    reads: 'L1 to L5 corners and the S1 endplate',
    learns: 'Lumbar and full-spine films with L1 to S1 levels placed.',
    regions: ['lumbar', 'full_spine'], rates: [3e-6, 1e-5, 3e-5], epochs: 16,
  }),
  Object.freeze({
    id: 'cervical_landmarks', label: 'Cervical landmarks', model: 'HRNet',
    reads: 'C2 to C7 endplates and the C2 centroid',
    learns: 'Cervical and full-spine films with C2 to C7 levels placed.',
    regions: ['cervical', 'full_spine'], rates: [5e-6, 1.5e-5, 4e-5], epochs: 16,
  }),
  Object.freeze({
    id: 's1', label: 'S1 endplate', model: 'Keypoint R-CNN',
    reads: 'the S1 superior endplate that frames the lumbar crop',
    learns: 'Lumbar and full-spine films with the S1 endplate placed.',
    regions: ['lumbar', 'full_spine'], rates: [1e-6, 3e-6, 1e-5], epochs: 12,
  }),
  Object.freeze({
    id: 'femoral', label: 'Femoral heads', model: 'U-Net',
    reads: 'the femoral head outlines',
    learns: 'Films with at least one femoral head placed and the other placed or marked not visible.',
    regions: ['lumbar', 'full_spine'], rates: [1e-5, 3e-5, 1e-4], epochs: 16,
  }),
  Object.freeze({
    id: 'region', label: 'Region detector', model: 'YOLO',
    reads: 'the neck and lumbar boxes that route a film and frame its crops',
    learns: 'Films whose neck and lumbar levels are each placed or marked not visible.',
    regions: ['lumbar', 'cervical', 'full_spine'], rates: [5e-5, 2e-4, 5e-4], epochs: 20,
  }),
]);

export function trainingTarget(id) {
  return TRAINING_TARGETS.find((target) => target.id === id) ?? null;
}

export const RATE_PRESETS = Object.freeze([
  Object.freeze({ id: 'light', label: 'Light',
    note: 'Small corrections. Stays closest to the bundled model; the safest choice with a few dozen films or fewer.' }),
  Object.freeze({ id: 'balanced', label: 'Balanced',
    note: 'Recommended. The rate the bundled models were fine-tuned at; adapts to your films without drifting far.' }),
  Object.freeze({ id: 'aggressive', label: 'Aggressive',
    note: 'Fits your films strongly. Best with a few hundred varied films; with fewer it can get worse on film types you did not include.' }),
]);

/** The rate of a preset for a target, or null. */
export function presetRate(targetId, presetId) {
  const target = trainingTarget(targetId);
  const index = RATE_PRESETS.findIndex((preset) => preset.id === presetId);
  return target && index >= 0 ? target.rates[index] : null;
}

/** Which preset a rate is, or null when it is a custom value. */
export function presetOf(targetId, rate) {
  const target = trainingTarget(targetId);
  if (!target || !Number.isFinite(rate)) return null;
  const index = target.rates.findIndex((value) => Math.abs(value - rate) <= value * 1e-6);
  return index >= 0 ? RATE_PRESETS[index].id : null;
}

/** 0.00001 -> '1e-5'; 0.000015 -> '1.5e-5'. */
export function formatRate(rate) {
  if (!Number.isFinite(rate) || rate <= 0) return '';
  const exponent = Math.floor(Math.log10(rate) + 1e-9);
  const mantissa = Number((rate / 10 ** exponent).toPrecision(3));
  return `${mantissa}e${exponent}`;
}

/** '1e-5', '0.00001' or '1.5E-5' -> a number, or null when it is not a rate the trainer accepts. */
export function parseRate(text) {
  const value = Number(String(text ?? '').trim());
  return Number.isFinite(value) && value >= 1e-8 && value <= 1e-2 ? value : null;
}

/** Where a custom rate sits against the presets: a sentence for under the field. */
export function describeRate(targetId, rate) {
  const target = trainingTarget(targetId);
  if (!target || !Number.isFinite(rate)) return 'Enter a rate between 1e-8 and 1e-2.';
  const [light, balanced, aggressive] = target.rates;
  const preset = presetOf(targetId, rate);
  if (preset) return RATE_PRESETS.find((item) => item.id === preset).note;
  if (rate < light) return `Lighter than Light (${formatRate(light)}): the model will barely move.`;
  if (rate < balanced) return `Between Light and Balanced (${formatRate(balanced)}).`;
  if (rate < aggressive) return `Between Balanced and Aggressive (${formatRate(aggressive)}).`;
  if (rate <= aggressive * 3) return `Above Aggressive (${formatRate(aggressive)}): expect the model to forget film types you did not include.`;
  return `Far above Aggressive (${formatRate(aggressive)}): training is likely to diverge.`;
}

// ---------- films ----------

/** A film can teach a model when it is the person's own, its file is known and Save edits wrote a label record. */
export function isAnnotated(study) {
  return Boolean(study) && study.source !== 'demo' && typeof study.filePath === 'string' && study.filePath !== ''
    && typeof study.labelFile === 'string' && study.labelFile !== '';
}

/**
 * The annotated films a target can learn from, newest first: `{ id, name, region, flags, filePath, labelFile }`.
 * The region is a first cut; the trainer reads each label record and skips a film with nothing the model learns from.
 */
export function trainingFilms(studies, targetId) {
  const target = trainingTarget(targetId);
  if (!target) return [];
  return (studies ?? []).filter(isAnnotated)
    .map((study) => ({ id: study.id, name: studyName(study), region: regionKey(study), filePath: study.filePath,
      labelFile: study.labelFile, flags: Array.isArray(study.flags) ? study.flags : [], addedAt: study.addedAt ?? '' }))
    .filter((film) => target.regions.includes(film.region) || !['lumbar', 'cervical', 'full_spine'].includes(film.region))
    .sort((a, b) => String(b.addedAt).localeCompare(String(a.addedAt)) || a.name.localeCompare(b.name));
}

/** Every flag on the given films, with its count, most used first. */
export function filmFlags(films) {
  const counts = new Map();
  for (const film of films) for (const flag of film.flags) counts.set(flag, (counts.get(flag) ?? 0) + 1);
  return [...counts].map(([flag, count]) => ({ flag, count })).sort((a, b) => b.count - a.count || a.flag.localeCompare(b.flag));
}

/** How many films would be held out for validation: none under five films (backend/finetune/data.py split). */
export function heldOut(count, fraction) {
  if (!(fraction > 0) || count < 5) return 0;
  return Math.min(Math.max(1, Math.round(count * fraction)), count - 2);
}

/** A sentence when the choice of films deserves a warning, else null. */
export function filmAdvice(count, fraction, presetId) {
  if (count < 3) return 'Choose at least three annotated films.';
  if (heldOut(count, fraction) === 0) {
    return 'With fewer than five films none can be held out, so the run cannot tell you whether it helped. The last epoch is kept.';
  }
  if (count < 20 && presetId === 'aggressive') return 'An aggressive rate on fewer than 20 films usually overfits them. Light is safer.';
  if (count < 20) return 'A small set: the held-out numbers will be noisy. Check a few films by eye before relying on the model.';
  return null;
}

// ---------- results ----------

const fixed = (value, digits) => (Number.isFinite(value) ? value.toFixed(digits) : '—');

/**
 * A run's validation metrics as rows `{ label, before, after, better }` (`better`: true, false or null when equal or
 * unknown). `before` and `after` are the worker's metric objects, either may be null.
 */
export function metricRows(targetId, before, after) {
  const specs = targetId === 'femoral' ? [['dice', 'Overlap (Dice)', 3, true]]
    : targetId === 'region' ? [['map50_95', 'Box accuracy (mAP 50-95)', 3, true], ['map50', 'Box accuracy (mAP 50)', 3, true]]
      : [['point_percent', 'Landmark error (% of span)', 2, false], ['point_px', 'Landmark error (px)', 1, false],
        ['slope_deg', 'Endplate slope error (°)', 2, false], ...(targetId === 's1' ? [['misses', 'Films with no detection', 0, false]] : [])];
  return specs.map(([key, label, digits, higherIsBetter]) => {
    const a = before?.[key];
    const b = after?.[key];
    const comparable = Number.isFinite(a) && Number.isFinite(b) && a !== b;
    return { label, before: fixed(a, digits), after: fixed(b, digits),
      better: comparable ? (higherIsBetter ? b > a : b < a) : null };
  }).filter((row) => row.before !== '—' || row.after !== '—');
}

/** One line on what a finished run did, for the runs list. */
export function runVerdict(run) {
  if (run.status === 'running') return 'Running';
  if (run.status === 'cancelled') return 'Stopped';
  if (run.status === 'failed') return run.error ? `Failed: ${run.error}` : 'Failed';
  const result = run.result;
  if (!result) return 'Finished';
  if (result.validation_films === 0) return `Kept epoch ${result.best_epoch} of ${result.epochs}; no films were held out to score it.`;
  if (result.best_epoch === 0) return 'No epoch beat the starting model on the held-out films, so this run changed nothing.';
  return result.improved === false
    ? `Kept epoch ${result.best_epoch} of ${result.epochs}; it scored worse than the starting model on the held-out films.`
    : `Kept epoch ${result.best_epoch} of ${result.epochs}; better than the starting model on the ${result.validation_films} held-out films.`;
}

/** Whether a finished run produced a model worth offering to switch to. */
export function runUsable(run) {
  return run.status === 'complete' && Boolean(run.result) && run.result.best_epoch !== 0;
}

/** 'cuda:0' -> its listed name; unknown ids read as themselves. */
export function deviceLabel(devices, id) {
  if (id === 'auto' || id == null) return 'Automatic';
  return (devices ?? []).find((device) => device.id === id)?.name ?? id;
}

export const BACKEND_LABELS = Object.freeze({
  auto: 'Automatic (recommended)', cpu: 'CPU only', cu118: 'NVIDIA, CUDA 11.8', cu121: 'NVIDIA, CUDA 12.1',
  cu124: 'NVIDIA, CUDA 12.4', cu126: 'NVIDIA, CUDA 12.6', cu128: 'NVIDIA, CUDA 12.8', cu130: 'NVIDIA, CUDA 13.0',
});
