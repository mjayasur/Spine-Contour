// The Model training tab: fine-tune a bundled model on the films annotated in this library, then choose which
// model the app uses. The rules are renderer/data/training.js; the work is training-manager.cjs in the main
// process and backend/finetune in the training runtime.
//
// The screen keeps one root across navigation (a run goes on while the person is elsewhere) and repaints each of
// its four sections only when that section's own inputs change, so a progress tick never rebuilds the form the
// person is typing in.
import { el, mount } from '../dom.js';
import { getState } from '../store.js';
import { showToast } from '../components/toast.js';
import {
  trainingStatus, trainingInstall, trainingDownloadBase, trainingImportBase, trainingStart, trainingCancel,
  trainingActivate, trainingDeleteRun, trainingOpenFolder, onTrainingChanged,
} from '../api.js';
import {
  TRAINING_TARGETS, RATE_PRESETS, BACKEND_LABELS, trainingTarget, presetRate, presetOf, formatRate, parseRate,
  describeRate, trainingFilms, filmFlags, heldOut, filmAdvice, metricRows, runVerdict, runUsable, deviceLabel,
} from '../data/training.js';
import { regionLabel } from '../data/cervical.js';

let root = null;
let hosts = null;
let status = null;        // the manager's last status, or null before the first answer
let loadError = null;
let busy = null;          // 'install' | 'start' | 'activate' | 'base' while one of this screen's own calls runs
let keys = {};
// The form. `picked` is null until the person changes the ticks: until then every listed film is ticked.
const form = { target: 'lumbar_landmarks', rate: presetRate('lumbar_landmarks', 'balanced'), rateText: '',
  epochs: 16, holdout: 20, device: 'auto', batch: '', startFrom: 'bundled', selection: 'best', name: '',
  flag: '', picked: null, backend: 'auto' };

function apply(next) {
  status = next;
  loadError = null;
  paint();
}

async function call(kind, action, done) {
  if (busy) return;
  busy = kind;
  paint(true);
  try {
    const next = await action();
    if (next && typeof next === 'object' && 'runs' in next) status = next;
    if (done) showToast(done);
  } catch (error) {
    showToast(error.message);
  } finally {
    busy = null;
    paint(true);
  }
}

// ---------- small pieces ----------

// Node.append writes a null child as the text 'null'; this drops the absent ones.
const add = (node, ...children) => node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));

const field = (label, control, note) => el('label', { class: 'training-field' },
  el('span', { class: 'training-field-label' }, label), control, note ? el('span', { class: 'training-field-note' }, note) : null);

function select(options, value, onChange, props = {}) {
  const node = el('select', { ...props, onChange: (event) => onChange(event.target.value) },
    ...options.map(([id, label]) => el('option', { value: id }, label)));
  node.value = value;
  return node;
}

const megabytes = (bytes) => `${(bytes / 1048576).toFixed(0)} MB`;
const when = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

function films() {
  const all = trainingFilms(getState().studies, form.target);
  const listed = form.flag ? all.filter((film) => film.flags.includes(form.flag)) : all;
  const ticked = form.picked === null ? listed : listed.filter((film) => form.picked.has(film.id));
  return { all, listed, ticked };
}

// ---------- the add-on ----------

function addonSection() {
  const section = el('section', { class: 'card training-card' });
  add(section, el('h2', { class: 'training-title' }, 'Training add-on'));
  if (!status) {
    add(section, el('p', { class: 'training-copy' }, loadError ?? 'Checking the training add-on…'));
    return section;
  }
  if (status.install) {
    add(section, el('p', { class: 'training-copy', role: 'status' }, `${status.install.message}…`),
      el('div', { class: 'training-bar training-bar-busy' }, el('div', {})),
      el('pre', { class: 'training-log' }, status.install.log.join('\n')));
    return section;
  }
  const build = select(status.backends.map((id) => [id, BACKEND_LABELS[id] ?? id]), form.backend,
    (value) => { form.backend = value; }, { 'aria-label': 'PyTorch build', disabled: Boolean(busy || status.job) });
  const installButton = (label) => el('button', { type: 'button', class: 'btn btn-small btn-primary',
    disabled: Boolean(busy || status.job),
    onClick: () => call('install', () => trainingInstall(form.backend), 'The training add-on is ready.') }, label);
  if (!status.installed) {
    add(section, 
      el('p', { class: 'training-copy' }, 'Spine Contour measures films with ONNX Runtime alone. Training needs PyTorch, which is '
        + 'installed here as a separate add-on of roughly 1 to 5 GB, depending on the build. This is the one step on this tab '
        + 'that downloads from the internet (Python packages only); your films never leave this computer.'),
      el('div', { class: 'training-row' },
        status.backends.length > 1 ? field('PyTorch build', build, 'Automatic reads the NVIDIA driver and picks the matching CUDA build, '
          + 'or the CPU build when there is no NVIDIA card. Choose a CUDA version yourself if your driver needs an older one.') : null,
        installButton('Install the training add-on')),
      status.installError ? el('p', { class: 'training-error', role: 'alert' }, `The last install failed: ${status.installError}`) : null);
    return section;
  }
  const devices = status.runtime?.devices ?? [];
  add(section, 
    el('p', { class: 'training-copy' }, status.runtime
      ? `Installed: PyTorch ${status.runtime.torch} on Python ${status.runtime.python}. `
        + `It can train on ${devices.map((device) => device.name).join(', ') || 'the CPU'}.`
      : status.installError ? `Installed, but it did not start: ${status.installError}` : 'Installed.'),
    devices.length === 1 && status.platform !== 'darwin'
      ? el('p', { class: 'training-copy training-muted' }, 'No NVIDIA GPU was found by this build. Training on the CPU works but is slow; '
        + 'if this computer has an NVIDIA card, reinstall with the CUDA build that matches its driver.') : null,
    el('div', { class: 'training-row' },
      status.backends.length > 1 ? field('PyTorch build', build) : null,
      installButton('Reinstall'),
      el('button', { type: 'button', class: 'btn btn-small', onClick: () => trainingOpenFolder().catch((error) => showToast(error.message)) },
        'Show training folder')));
  return section;
}

// ---------- the form ----------

function baseLine(target) {
  const base = status.base[target.id];
  if (form.startFrom !== 'bundled') return null;
  if (base?.available) return el('p', { class: 'training-copy training-muted' }, 'The bundled model\'s starting weights are on this computer.');
  const pending = status.download?.target === target.id ? status.download : null;
  if (pending) {
    return el('p', { class: 'training-copy', role: 'status' }, `Downloading the starting weights: ${megabytes(pending.received)}`
      + `${pending.total ? ` of ${megabytes(pending.total)}` : ''}`);
  }
  return el('div', { class: 'training-notice' },
    el('p', {}, `Fine-tuning starts from the bundled model's PyTorch weights (${base?.file}, about ${base?.megabytes} MB), `
      + 'which the app does not ship.'),
    el('div', { class: 'training-row' },
      base?.downloadable ? el('button', { type: 'button', class: 'btn btn-small btn-primary', disabled: Boolean(busy),
        onClick: () => call('base', () => trainingDownloadBase(target.id), 'The starting weights are ready.') }, 'Download starting weights') : null,
      el('button', { type: 'button', class: 'btn btn-small', disabled: Boolean(busy),
        onClick: () => call('base', () => trainingImportBase(target.id)) }, 'Import a weights file…'),
      !base?.downloadable ? el('span', { class: 'training-muted' }, 'Not published for download yet.') : null));
}

function formSection() {
  const section = el('section', { class: 'card training-card' });
  add(section, el('h2', { class: 'training-title' }, 'Fine-tune a model'));
  if (!status?.installed) {
    add(section, el('p', { class: 'training-copy training-muted' }, 'Install the training add-on above to start.'));
    return section;
  }
  const target = trainingTarget(form.target);
  const locked = Boolean(status.job || busy);
  const { all, listed, ticked } = films();

  // Model
  add(section, el('div', { class: 'training-targets', role: 'radiogroup', 'aria-label': 'Model to fine-tune' },
    ...TRAINING_TARGETS.map((item) => el('button', {
      type: 'button', role: 'radio', class: 'training-target', 'aria-checked': item.id === form.target ? 'true' : 'false',
      disabled: locked,
      onClick: () => {
        Object.assign(form, { target: item.id, rate: presetRate(item.id, presetOf(form.target, form.rate) ?? 'balanced'),
          rateText: '', epochs: item.epochs, startFrom: 'bundled', picked: null, flag: '' });
        paint(true);
      },
    }, el('strong', {}, item.label), el('span', {}, item.model)))),
  el('p', { class: 'training-copy' }, `Reads ${target.reads}. ${target.learns}`));

  // Films
  const flags = filmFlags(all);
  const allTicked = listed.length > 0 && ticked.length === listed.length;
  const list = el('div', { class: 'training-films', role: 'group', 'aria-label': 'Films to train on' },
    ...listed.map((film) => el('label', { class: 'training-film' },
      el('input', { type: 'checkbox', checked: form.picked === null || form.picked.has(film.id), disabled: locked,
        onChange: (event) => {
          const next = new Set(form.picked === null ? listed.map((item) => item.id) : form.picked);
          if (event.target.checked) next.add(film.id); else next.delete(film.id);
          form.picked = next;
          paint(true);
        } }),
      el('span', { class: 'training-film-name' }, film.name),
      el('span', { class: 'training-film-region' }, regionLabel(film.region)))));
  add(section, el('h3', { class: 'training-subtitle' }, 'Films'),
    all.length === 0
      ? el('p', { class: 'training-copy training-muted' }, 'No annotated films match this model yet. Open a film, correct its landmarks '
        + 'in Edit, and press Save edits: that writes the label record training reads.')
      : el('div', {},
        el('div', { class: 'training-row' },
          el('span', { class: 'training-count' }, `${ticked.length} of ${listed.length} annotated film${listed.length === 1 ? '' : 's'} selected`),
          flags.length ? select([['', 'All flags'], ...flags.map(({ flag, count }) => [flag, `${flag} (${count})`])], form.flag,
            (value) => { form.flag = value; form.picked = null; paint(true); }, { 'aria-label': 'Only films with this flag', disabled: locked }) : null,
          el('button', { type: 'button', class: 'btn btn-small', disabled: locked || listed.length === 0,
            onClick: () => { form.picked = allTicked ? new Set() : null; paint(true); } }, allTicked ? 'Clear all' : 'Select all')),
        list));

  // Learning rate
  const preset = presetOf(form.target, form.rate);
  const rateInput = el('input', { type: 'text', inputMode: 'decimal', spellcheck: false, class: 'training-rate-input',
    'aria-label': 'Learning rate', value: form.rateText || formatRate(form.rate), disabled: locked,
    onInput: (event) => {
      form.rateText = event.target.value;
      const parsed = parseRate(form.rateText);
      form.rate = parsed ?? NaN;
      // The buttons and the note follow the typing without rebuilding the field under the caret.
      section.querySelectorAll('.training-rate').forEach((button) => button.setAttribute('aria-checked',
        button.dataset.preset === presetOf(form.target, form.rate) ? 'true' : 'false'));
      section.querySelector('.training-rate-note').textContent = describeRate(form.target, form.rate);
      syncStart(section);
    } });
  add(section, el('h3', { class: 'training-subtitle' }, 'Learning rate'),
    el('div', { class: 'training-row' },
      el('div', { class: 'training-rates', role: 'radiogroup', 'aria-label': 'Learning rate preset' },
        ...RATE_PRESETS.map((item) => el('button', {
          type: 'button', role: 'radio', class: 'training-rate', 'data-preset': item.id, disabled: locked,
          'aria-checked': preset === item.id ? 'true' : 'false',
          onClick: () => { form.rate = presetRate(form.target, item.id); form.rateText = ''; paint(true); },
        }, el('strong', {}, item.id === 'balanced' ? `${item.label} (recommended)` : item.label),
        el('span', {}, formatRate(presetRate(form.target, item.id)))))),
      field('Custom rate', rateInput)),
    el('p', { class: 'training-copy training-rate-note' }, describeRate(form.target, form.rate)));

  // Run settings
  const devices = status.runtime?.devices ?? [];
  const previous = status.runs.filter((run) => run.target === form.target && runUsable(run));
  const held = heldOut(ticked.length, form.holdout / 100);
  const number = (key, props) => el('input', { type: 'number', value: form[key], disabled: locked, ...props,
    onInput: (event) => { form[key] = event.target.value; syncStart(section); },
    onChange: () => paint(true) });
  add(section, el('h3', { class: 'training-subtitle' }, 'Run'),
    el('div', { class: 'training-grid' },
      field('Processor', select([['auto', 'Automatic (GPU when there is one)'], ...devices.map((device) => [device.id,
        device.memory_gb ? `${device.name} (${device.memory_gb} GB)` : device.name])], form.device,
      (value) => { form.device = value; }, { disabled: locked })),
      field('Epochs', number('epochs', { min: 1, max: 200, step: 1 }), 'Passes over your films. Each pass draws new crops.'),
      field('Held out for checking (%)', number('holdout', { min: 0, max: 50, step: 5 }),
        held ? `${held} film${held === 1 ? '' : 's'} are never trained on; they score each epoch.` : 'No films are held out.'),
      field('Batch size', el('input', { type: 'number', min: 1, max: 64, step: 1, placeholder: 'Automatic', value: form.batch, disabled: locked,
        onInput: (event) => { form.batch = event.target.value; syncStart(section); } }), 'Lower it if the processor runs out of memory.'),
      field('Start from', select([['bundled', 'The bundled model'], ...previous.map((run) => [run.id,
        `${run.name || 'Fine-tuned'} · ${when(run.createdAt)}`])], form.startFrom,
      (value) => { form.startFrom = value; paint(true); }, { disabled: locked })),
      field('Keep', select([['best', 'The best epoch on the held-out films'], ['last', 'The last epoch, whatever it scores']], form.selection,
        (value) => { form.selection = value; }, { disabled: locked }),
      'Best keeps the starting weights when no epoch improves on them.'),
      field('Name (optional)', el('input', { type: 'text', maxLength: 60, value: form.name, disabled: locked,
        placeholder: 'e.g. Clinic films, December', onInput: (event) => { form.name = event.target.value; } }))));

  const advice = filmAdvice(ticked.length, form.holdout / 100, preset);
  const base = baseLine(target);
  add(section, advice ? el('p', { class: 'training-advice' }, advice) : null, base,
    el('div', { class: 'training-row training-actions' },
      el('button', { type: 'button', class: 'btn btn-primary training-start',
        onClick: () => call('start', () => trainingStart({
          target: form.target, films: films().ticked, learningRate: form.rate, epochs: Number(form.epochs),
          batchSize: form.batch === '' ? null : Number(form.batch), validationFraction: Number(form.holdout) / 100,
          device: form.device, startFrom: form.startFrom, selection: form.selection, name: form.name,
        })) }, `Start fine-tuning ${target.label.toLowerCase()}`),
      el('span', { class: 'training-muted training-start-note' })));
  syncStart(section);
  return section;
}

// Whether Start can be pressed, and why not, without repainting the form.
function syncStart(section) {
  const button = section.querySelector('.training-start');
  if (!button || !status) return;
  const { ticked } = films();
  const epochs = Number(form.epochs);
  const holdout = Number(form.holdout);
  const batch = form.batch === '' ? 1 : Number(form.batch);
  const reason = status.job ? 'A run is in progress.'
    : busy ? 'Working…'
      : ticked.length < 3 ? 'Choose at least three films.'
        : !Number.isFinite(form.rate) ? 'Enter a learning rate between 1e-8 and 1e-2.'
          : !Number.isInteger(epochs) || epochs < 1 || epochs > 200 ? 'Epochs must be 1 to 200.'
            : !(holdout >= 0 && holdout <= 50) ? 'Hold out 0 to 50%.'
              : !Number.isInteger(batch) || batch < 1 || batch > 64 ? 'The batch size must be 1 to 64.'
                : form.startFrom === 'bundled' && !status.base[form.target]?.available ? 'Get the starting weights first.'
                  : form.target === 'region' && status.runtime && !status.runtime.ultralytics ? 'This add-on lacks the detector package; reinstall it.'
                    : null;
  button.disabled = reason !== null;
  section.querySelector('.training-start-note').textContent = reason ?? '';
}

// ---------- the running job ----------

function metricsTable(targetId, before, after, afterLabel) {
  const rows = metricRows(targetId, before, after);
  if (rows.length === 0) return null;
  return el('table', { class: 'training-metrics' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Held-out films'), el('th', {}, 'Starting model'), el('th', {}, afterLabel))),
    el('tbody', {}, ...rows.map((row) => el('tr', {}, el('td', {}, row.label), el('td', {}, row.before),
      el('td', { class: row.better === true ? 'training-better' : row.better === false ? 'training-worse' : '' }, row.after)))));
}

function jobSection() {
  const job = status?.job;
  if (!job) return el('div', {});
  const target = trainingTarget(job.target);
  const total = job.epochs * Math.max(job.steps, 1);
  const done = job.steps ? (Math.max(job.epoch, 1) - 1) * job.steps + job.step : 0;
  const share = job.stage === 'export' ? 1 : total ? Math.min(1, done / total) : 0;
  const last = job.history[job.history.length - 1];
  const best = job.history.filter((row) => row.selected).pop();
  const minutes = Math.max(0, Math.round((Date.now() - job.startedAt) / 60000));
  return el('section', { class: 'card training-card training-job' },
    el('h2', { class: 'training-title' }, `Fine-tuning ${target?.label.toLowerCase() ?? 'a model'}`),
    el('p', { class: 'training-copy', role: 'status' },
      job.stage === 'training' && job.steps
        ? `Epoch ${job.epoch} of ${job.epochs}, step ${job.step} of ${job.steps}`
          + `${Number.isFinite(job.loss) ? ` · loss ${job.loss.toPrecision(3)}` : ''}`
        : `${job.message}…`,
      job.films ? ` · ${job.films.train} films training, ${job.films.validation} held out`
        + `${job.films.skipped ? `, ${job.films.skipped} skipped` : ''}` : '',
      job.deviceUsed ? ` · ${deviceLabel(status.runtime?.devices, job.deviceUsed)}` : '',
      minutes ? ` · ${minutes} min` : ''),
    el('div', { class: `training-bar${share === 0 ? ' training-bar-busy' : ''}`, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100,
      'aria-valuenow': Math.round(share * 100) }, el('div', { style: `width:${(share * 100).toFixed(1)}%` })),
    metricsTable(job.target, job.baseline, (best ?? last)?.validation, best ? `Best so far (epoch ${best.epoch})` : 'Latest epoch'),
    el('div', { class: 'training-row training-actions' },
      el('button', { type: 'button', class: 'btn btn-small', disabled: job.stage === 'cancelling',
        onClick: () => trainingCancel().then(apply, (error) => showToast(error.message)) },
      job.stage === 'cancelling' ? 'Stopping…' : 'Stop'),
      el('span', { class: 'training-muted' }, 'You can keep working in other tabs; the run continues. Processing films at the same time will be slower.')));
}

// ---------- finished runs and the models in use ----------

function runsSection() {
  const section = el('section', { class: 'card training-card' });
  add(section, el('h2', { class: 'training-title' }, 'Models in use'));
  if (!status) return section;
  const runs = status.runs.filter((run) => run.status !== 'running');
  const locked = Boolean(busy);
  add(section, el('div', { class: 'training-inuse' }, ...TRAINING_TARGETS.map((target) => {
    const graph = { lumbar_landmarks: 'hrnet', cervical_landmarks: 'cervical_anatomical_hrnet', s1: 's1', femoral: 'femoral', region: 'crop_detector' }[target.id];
    const run = status.runs.find((item) => item.id === status.active[graph]);
    return el('div', { class: 'training-inuse-row' },
      el('span', { class: 'training-inuse-label' }, target.label),
      el('span', { class: run ? 'training-inuse-tuned' : 'training-muted' },
        run ? `${run.name || 'Fine-tuned'} · ${when(run.createdAt)}` : 'Bundled'),
      run ? el('button', { type: 'button', class: 'btn btn-small', disabled: locked,
        onClick: () => call('activate', () => trainingActivate(target.id, null), `${target.label}: back to the bundled model.`) },
      'Use bundled') : el('span', {}));      // the grid's third cell, always present
  })));
  add(section, el('p', { class: 'training-copy training-muted' }, 'Switching a model restarts the measurement engine (a few seconds). '
    + 'Films already measured keep their results; segment a film again to read it with the new model.'));
  if (runs.length === 0) return section;
  add(section, el('h3', { class: 'training-subtitle' }, 'Fine-tuned models'),
    el('div', { class: 'training-runs' }, ...runs.map((run) => {
      const target = trainingTarget(run.target);
      const active = Object.values(status.active).includes(run.id);
      const result = run.result;
      return el('article', { class: `training-run${active ? ' training-run-active' : ''}` },
        el('div', { class: 'training-run-head' },
          el('strong', {}, run.name || target?.label || run.target),
          el('span', { class: 'training-muted' }, [run.name ? target?.label : null, when(run.createdAt), `${run.films} films`,
            `rate ${formatRate(run.learningRate)}`, result ? `${Math.max(1, Math.round(result.seconds / 60))} min on ${run.deviceUsed ?? result.device}` : null]
            .filter(Boolean).join(' · ')),
          active ? el('span', { class: 'training-badge' }, 'In use') : null),
        el('p', { class: run.status === 'failed' ? 'training-error' : 'training-copy' }, runVerdict(run)),
        result ? metricsTable(run.target, result.baseline, result.selected, `Epoch ${result.best_epoch}`) : null,
        result?.skipped ? el('p', { class: 'training-copy training-muted' },
          `${result.skipped} of the chosen films had nothing this model learns from and were skipped.`) : null,
        el('div', { class: 'training-row training-actions' },
          runUsable(run) && !active ? el('button', { type: 'button', class: 'btn btn-small btn-primary', disabled: locked || Boolean(status.job),
            onClick: () => call('activate', () => trainingActivate(run.target, run.id), `${target?.label}: now using the fine-tuned model.`) },
          'Use this model') : null,
          !active ? el('button', { type: 'button', class: 'btn btn-small', disabled: locked,
            onClick: () => call('delete', () => trainingDeleteRun(run.id)) }, 'Delete') : null));
    })));
  return section;
}

// ---------- painting ----------

// Each section repaints when the things it reads change. `force` repaints the form after one of its own controls
// changed it; a progress tick changes only the job's key.
function paint(force = false) {
  if (!root) return;
  const state = getState();
  const job = status?.job;
  const next = {
    addon: JSON.stringify([status?.installed, status?.runtime, status?.install, status?.installError, loadError, Boolean(job), busy, status?.backends]),
    form: JSON.stringify([status?.installed, status?.runtime?.devices, status?.base, status?.download, Boolean(job), busy,
      status?.runs.map((run) => [run.id, run.status]), state.studies.length, state.studies === keys.studies]),
    job: JSON.stringify([job, busy]),
    runs: JSON.stringify([status?.runs, status?.active, busy, Boolean(job)]),
  };
  for (const [name, build] of [['addon', addonSection], ['form', formSection], ['job', jobSection], ['runs', runsSection]]) {
    if (next[name] !== keys[name] || (force && name === 'form')) mount(hosts[name], build());
  }
  keys = { ...next, studies: state.studies };
}

export function render() {
  if (!root) {
    hosts = { addon: el('div', {}), form: el('div', {}), job: el('div', {}), runs: el('div', {}) };
    root = el('main', { class: 'workspace-page training-page' },
      el('div', { class: 'workspace-page-inner training-inner' },
        el('h1', { class: 'workspace-heading' }, 'Model training'),
        el('p', { class: 'workspace-copy' }, 'Fine-tune the bundled models on films you have annotated or corrected, entirely on this '
          + 'computer, then choose which model the app measures with. Fine-tuned models are for research use, like the rest of '
          + 'Spine Contour, and have only been checked against the films you held out.'),
        el('p', { class: 'training-advice training-beta', role: 'note' }, el('strong', {}, 'Training is in beta. Use at your own risk.'),
          ' A fine-tuned model can measure worse than the bundled one, so check its results by eye. You can go back to the bundled '
          + 'model at any time under Models in use.'),
        hosts.addon, hosts.job, hosts.form, hosts.runs));
    onTrainingChanged(apply);
  }
  keys = {};
  paint();
  trainingStatus().then(apply, (error) => { loadError = error.message; paint(); });
  return root;
}
