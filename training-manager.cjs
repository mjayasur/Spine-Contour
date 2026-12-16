// The Model training tab's main-process half: the optional training runtime, the starting weights, the one
// running job and the fine-tuned models it leaves behind.
//
// Training never runs in the inference backend. The bundled backend ships ONNX Runtime only, so the tab installs
// a separate Python environment on first use (PyTorch, built for this machine: CPU, Apple Silicon or a chosen
// CUDA version) under userData/training/runtime and runs `python -m backend.finetune.worker` in it as a child
// process. A finished run leaves an ONNX graph under userData/training/runs/<id>/model; activating it writes
// userData/models/active.json, which the inference backend reads at start (backend/model_overrides.py).
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const TARGETS = Object.freeze({
  lumbar_landmarks: 'hrnet',
  cervical_landmarks: 'cervical_anatomical_hrnet',
  s1: 's1',
  femoral: 'femoral',
  region: 'crop_detector',
});
// What `uv pip install --torch-backend` accepts that this app offers. 'auto' reads the NVIDIA driver and picks
// the newest CUDA build it supports, or the CPU build (which on Apple Silicon includes the Metal backend).
const TORCH_BACKENDS = Object.freeze(['auto', 'cpu', 'cu118', 'cu121', 'cu124', 'cu126', 'cu128', 'cu130']);
const UV_RELEASE = 'https://github.com/astral-sh/uv/releases/latest/download';
const PYTHON_VERSION = '3.12';
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function uvAsset(platform = process.platform, arch = process.arch) {
  const cpu = arch === 'arm64' ? 'aarch64' : arch === 'x64' ? 'x86_64' : null;
  if (!cpu) return null;
  if (platform === 'darwin') return `uv-${cpu}-apple-darwin.tar.gz`;
  if (platform === 'win32') return `uv-${cpu}-pc-windows-msvc.zip`;
  if (platform === 'linux') return `uv-${cpu}-unknown-linux-gnu.tar.gz`;
  return null;
}

// The renderer's request, checked and reduced to what the worker reads. Throws a sentence the tab can show.
function normalizeRequest(request, { knownRun = () => false } = {}) {
  if (!request || typeof request !== 'object') throw new Error('Nothing to train.');
  const target = request.target;
  if (!Object.hasOwn(TARGETS, target)) throw new Error('Choose a model to fine-tune.');
  const films = Array.isArray(request.films) ? request.films : [];
  const cleaned = films.filter((film) => film && typeof film.id === 'string' && typeof film.filePath === 'string'
    && film.filePath && typeof film.labelFile === 'string' && film.labelFile)
    .map((film) => ({ id: film.id, name: typeof film.name === 'string' ? film.name : film.id,
      filePath: film.filePath, labelFile: film.labelFile, region: typeof film.region === 'string' ? film.region : '' }));
  if (cleaned.length < 3) throw new Error('Choose at least three annotated films.');
  const learningRate = Number(request.learningRate);
  if (!Number.isFinite(learningRate) || learningRate < 1e-8 || learningRate > 1e-2) {
    throw new Error('The learning rate must be between 0.00000001 and 0.01.');
  }
  const epochs = Number(request.epochs);
  if (!Number.isInteger(epochs) || epochs < 1 || epochs > 200) throw new Error('Epochs must be a whole number from 1 to 200.');
  const batchSize = request.batchSize == null || request.batchSize === '' ? null : Number(request.batchSize);
  if (batchSize !== null && (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 64)) {
    throw new Error('The batch size must be a whole number from 1 to 64.');
  }
  const validationFraction = request.validationFraction == null ? 0.2 : Number(request.validationFraction);
  if (!Number.isFinite(validationFraction) || validationFraction < 0 || validationFraction > 0.5) {
    throw new Error('The held-out share must be between 0 and 50%.');
  }
  const device = typeof request.device === 'string' && /^(auto|cpu|mps|cuda:\d{1,2})$/.test(request.device) ? request.device : 'auto';
  const startFrom = request.startFrom == null || request.startFrom === 'bundled' ? 'bundled' : String(request.startFrom);
  if (startFrom !== 'bundled' && (!RUN_ID.test(startFrom) || !knownRun(startFrom, target))) {
    throw new Error('The model to continue from is no longer available.');
  }
  const name = typeof request.name === 'string' ? request.name.trim().slice(0, 60) : '';
  return { target, films: cleaned, learningRate, epochs, batchSize, validationFraction, device, startFrom, name,
    selection: request.selection === 'last' ? 'last' : 'best' };
}

async function sha256(file) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

function createTrainingManager({ userData, sourceRoot, bundledWeights = null, labelPath, onChange = () => {},
  spawnProcess = spawn, fetchImpl = fetch, python: pythonOverride = null }) {
  const root = path.join(userData, 'training');
  const runtimeDir = path.join(root, 'runtime');
  const baseDir = path.join(root, 'base');
  const runsDir = path.join(root, 'runs');
  const activeFile = path.join(userData, 'models', 'active.json');
  const uvPath = path.join(root, 'tools', process.platform === 'win32' ? 'uv.exe' : 'uv');
  const manifest = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'backend', 'finetune', 'base_models.json'), 'utf8'));

  let install = null;       // { stage, message, log } while the add-on installs
  let installError = null;
  let runtime = null;       // the worker's --devices answer, cached
  let job = null;           // the running job's live status
  let child = null;
  let download = null;      // { target, received, total }

  const python = () => pythonOverride
    || (process.platform === 'win32' ? path.join(runtimeDir, 'Scripts', 'python.exe') : path.join(runtimeDir, 'bin', 'python'));
  const changed = () => { try { onChange(); } catch { /* the window is gone */ } };
  const workerEnv = () => ({ ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8',
    PYTORCH_ENABLE_MPS_FALLBACK: '1', YOLO_CONFIG_DIR: path.join(root, 'ultralytics'), YOLO_OFFLINE: 'true' });

  function run(command, args, { cwd, onLine, timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      const proc = spawnProcess(command, args, { cwd, env: workerEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let tail = '';
      const timer = timeoutMs ? setTimeout(() => { proc.kill(); reject(new Error('The command timed out.')); }, timeoutMs) : null;
      const feed = (chunk) => {
        const text = chunk.toString();
        out = (out + text).slice(-262144);
        tail = (tail + text).slice(-4000);
        if (onLine) for (const line of text.split(/[\r\n]+/)) if (line.trim()) onLine(line.trim());
      };
      proc.stdout.on('data', feed);
      proc.stderr.on('data', feed);
      proc.once('error', (error) => { clearTimeout(timer); reject(error); });
      proc.once('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out);
        else reject(new Error(tail.trim().split('\n').slice(-6).join('\n') || `The command exited with code ${code}.`));
      });
    });
  }

  async function probe() {
    if (!fs.existsSync(python())) { runtime = null; return null; }
    const out = await run(python(), ['-m', 'backend.finetune.worker', '--devices'], { cwd: sourceRoot, timeoutMs: 180000 });
    const line = out.split('\n').map((text) => { try { return JSON.parse(text); } catch { return null; } })
      .find((row) => row?.event === 'devices');
    if (!line) throw new Error('The training runtime did not answer.');
    runtime = { devices: line.devices, torch: line.torch, python: line.python, ultralytics: line.ultralytics,
      learningRates: line.learning_rates };
    return runtime;
  }

  async function downloadTo(url, file, onProgress) {
    const response = await fetchImpl(url, { redirect: 'follow' });
    if (!response.ok || !response.body) throw new Error(`The download failed (${response.status}).`);
    const total = Number(response.headers.get('content-length')) || null;
    let received = 0;
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const partial = `${file}.part`;
    const body = Readable.fromWeb(response.body);
    body.on('data', (chunk) => { received += chunk.length; onProgress?.(received, total); });
    await pipeline(body, fs.createWriteStream(partial));
    await fsp.rename(partial, file);
  }

  async function installRuntime(backend = 'auto') {
    if (install) throw new Error('The training add-on is already installing.');
    if (job) throw new Error('Wait for the running training job to finish.');
    if (!TORCH_BACKENDS.includes(backend)) throw new Error('Unknown PyTorch build.');
    const asset = uvAsset();
    if (!asset) throw new Error('The training add-on is not available for this computer.');
    install = { stage: 'download', message: 'Downloading the installer', log: [] };
    installError = null;
    changed();
    const step = (stage, message) => { install = { ...install, stage, message }; changed(); };
    const onLine = (line) => { install = { ...install, log: [...install.log.slice(-5), line.slice(0, 200)] }; changed(); };
    try {
      if (!fs.existsSync(uvPath)) {
        const archive = path.join(root, 'tools', asset);
        await downloadTo(`${UV_RELEASE}/${asset}`, archive);
        // bsdtar reads both archive types, and Windows 10 and later ship it as tar.exe.
        await run('tar', ['-xf', archive, '-C', path.dirname(archive)], { timeoutMs: 120000 });
        const unpacked = [path.join(path.dirname(archive), asset.replace(/\.(tar\.gz|zip)$/, ''), path.basename(uvPath)),
          path.join(path.dirname(archive), path.basename(uvPath))].find((candidate) => fs.existsSync(candidate));
        if (!unpacked) throw new Error('The installer archive did not contain uv.');
        if (unpacked !== uvPath) await fsp.rename(unpacked, uvPath);
        await fsp.rm(archive, { force: true });
        if (process.platform !== 'win32') await fsp.chmod(uvPath, 0o755);
      }
      step('python', `Setting up Python ${PYTHON_VERSION}`);
      await fsp.rm(runtimeDir, { recursive: true, force: true });
      await run(uvPath, ['venv', '--python', PYTHON_VERSION, runtimeDir], { onLine, timeoutMs: 15 * 60000 });
      step('packages', backend === 'auto' ? 'Installing PyTorch for this computer' : `Installing PyTorch (${backend})`);
      await run(uvPath, ['pip', 'install', '--python', python(), '-r',
        path.join(sourceRoot, 'backend', 'requirements-training.txt'), '--torch-backend', backend],
      { onLine, timeoutMs: 90 * 60000 });
      step('check', 'Checking the training runtime');
      await probe();
      await fsp.writeFile(path.join(root, 'runtime.json'), JSON.stringify({ backend, installedAt: new Date().toISOString() }));
    } catch (error) {
      installError = error.message;
      runtime = null;
      throw error;
    } finally {
      install = null;
      changed();
    }
    return status();
  }

  // ---------- starting weights ----------

  function baseFile(target) {
    const entry = manifest[target];
    if (!entry) return null;
    const candidates = [path.join(baseDir, entry.file), bundledWeights && path.join(bundledWeights, entry.file)];
    // A Git LFS pointer left by a checkout without LFS is a few hundred bytes, not weights.
    return candidates.find((file) => file && fs.existsSync(file) && fs.statSync(file).size > 1_000_000) ?? null;
  }

  async function downloadBase(target) {
    const entry = manifest[target];
    if (!entry?.url) throw new Error('These starting weights are not published for download yet. Import the file instead.');
    if (download) throw new Error('Another download is running.');
    const file = path.join(baseDir, entry.file);
    download = { target, received: 0, total: null };
    changed();
    let last = 0;
    try {
      await downloadTo(entry.url, file, (received, total) => {
        download = { target, received, total };
        if (Date.now() - last > 400) { last = Date.now(); changed(); }
      });
      if (await sha256(file) !== entry.sha256) {
        await fsp.rm(file, { force: true });
        throw new Error('The downloaded weights did not match their published checksum and were discarded.');
      }
    } finally {
      download = null;
      changed();
    }
    return status();
  }

  async function importBase(target, source) {
    const entry = manifest[target];
    if (!entry) throw new Error('Unknown model.');
    if (await sha256(source) !== entry.sha256) {
      throw new Error(`That file is not the ${entry.file} this version of Spine Contour starts from.`);
    }
    await fsp.mkdir(baseDir, { recursive: true });
    await fsp.copyFile(source, path.join(baseDir, entry.file));
    changed();
    return status();
  }

  // ---------- runs ----------

  const runDir = (id) => {
    if (!RUN_ID.test(id)) throw new Error('Invalid run.');
    return path.join(runsDir, id);
  };
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

  function listRuns() {
    let names = [];
    try { names = fs.readdirSync(runsDir).filter((name) => RUN_ID.test(name)); } catch { /* none yet */ }
    return names.map((id) => {
      const meta = readJson(path.join(runsDir, id, 'run.json'));
      if (!meta) return null;
      const result = meta.status === 'complete' ? readJson(path.join(runsDir, id, 'result.json')) : null;
      return { ...meta, id, result: result ? { ...result, history: undefined, skipped: (result.skipped ?? []).length } : null,
        history: result?.history ?? null };
    }).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  function readActive() {
    const data = readJson(activeFile);
    const active = {};
    if (data && typeof data === 'object') {
      for (const [graph, folder] of Object.entries(data)) {
        if (typeof folder === 'string' && fs.existsSync(path.join(folder, `${graph}.onnx`))) {
          active[graph] = path.basename(path.dirname(folder));
        }
      }
    }
    return active;
  }

  async function activate(target, runId) {
    const graph = TARGETS[target];
    if (!graph) throw new Error('Unknown model.');
    const data = readJson(activeFile) ?? {};
    if (runId == null) delete data[graph];
    else {
      const folder = path.join(runDir(runId), 'model');
      const meta = readJson(path.join(runDir(runId), 'run.json'));
      if (meta?.target !== target || !fs.existsSync(path.join(folder, `${graph}.onnx`))
        || !fs.existsSync(path.join(folder, `${graph}.json`))) {
        throw new Error('That run has no model to use.');
      }
      data[graph] = folder;
    }
    await fsp.mkdir(path.dirname(activeFile), { recursive: true });
    await fsp.writeFile(`${activeFile}.tmp`, JSON.stringify(data, null, 2));
    await fsp.rename(`${activeFile}.tmp`, activeFile);
    changed();
  }

  async function deleteRun(runId) {
    const dir = runDir(runId);
    if (job?.id === runId) throw new Error('Stop the run before deleting it.');
    if (Object.values(readActive()).includes(runId)) throw new Error('This model is in use. Switch back to the bundled model first.');
    await fsp.rm(dir, { recursive: true, force: true });
    changed();
    return status();
  }

  async function start(request) {
    if (job || child) throw new Error('A training run is already active.');
    if (install) throw new Error('The training add-on is still installing.');
    if (!fs.existsSync(python())) throw new Error('Install the training add-on first.');
    const runs = listRuns();
    const config = normalizeRequest(request, {
      knownRun: (id, target) => runs.some((item) => item.id === id && item.target === target && item.status === 'complete'
        && fs.existsSync(path.join(runsDir, id, 'checkpoint.pt'))),
    });
    const base = config.startFrom === 'bundled' ? baseFile(config.target) : path.join(runsDir, config.startFrom, 'checkpoint.pt');
    if (!base) throw new Error('The starting weights for this model are not on this computer yet.');
    const id = randomUUID();
    const dir = path.join(runsDir, id);
    await fsp.mkdir(dir, { recursive: true });
    const meta = { target: config.target, name: config.name || null, createdAt: new Date().toISOString(), status: 'running',
      films: config.films.length, learningRate: config.learningRate, epochs: config.epochs, device: config.device,
      startFrom: config.startFrom, selection: config.selection, validationFraction: config.validationFraction };
    await fsp.writeFile(path.join(dir, 'run.json'), JSON.stringify(meta, null, 2));
    await fsp.writeFile(path.join(dir, 'config.json'), JSON.stringify({
      target: config.target, device: config.device, learning_rate: config.learningRate, epochs: config.epochs,
      batch_size: config.batchSize, validation_fraction: config.validationFraction, selection: config.selection,
      base_checkpoint: base, started_from: config.startFrom,
      films: config.films.map((film) => ({ id: film.id, name: film.name, image: film.filePath,
        label: labelPath(film.labelFile), region: film.region })),
    }));
    job = { id, target: config.target, stage: 'starting', message: 'Starting the training runtime', startedAt: Date.now(),
      epoch: 0, epochs: config.epochs, step: 0, steps: 0, loss: null, baseline: null, history: [], films: null };
    changed();

    child = spawnProcess(python(), ['-m', 'backend.finetune.worker', '--config', path.join(dir, 'config.json'), '--output', dir],
      { cwd: sourceRoot, env: workerEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let pending = '';
    let stderr = '';
    let outcome = null;
    let last = 0;
    child.stdout.on('data', (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      if (pending.length > 1 << 20) pending = '';
      for (const line of lines) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }      // library chatter, not a progress line
        if (!job || typeof event?.event !== 'string') continue;
        if (event.event === 'status') job = { ...job, stage: event.stage, message: event.message };
        else if (event.event === 'films') job = { ...job, films: { train: event.train, validation: event.validation,
          skipped: (event.skipped ?? []).length }, deviceUsed: event.device, batchSize: event.batch_size };
        else if (event.event === 'baseline') job = { ...job, baseline: event.metrics, stage: 'training', message: 'Training' };
        else if (event.event === 'step') job = { ...job, stage: 'training', message: 'Training', epoch: event.epoch,
          step: event.step, steps: event.steps, loss: event.loss };
        else if (event.event === 'epoch') job = { ...job, stage: 'training', message: 'Training', epoch: event.epoch,
          bestEpoch: event.best_epoch, history: [...job.history, { epoch: event.epoch, loss: event.loss,
            validation: event.validation, selected: event.selected }] };
        else if (event.event === 'result' || event.event === 'error' || event.event === 'cancelled') outcome = event;
        if (Date.now() - last > 250 || event.event !== 'step') { last = Date.now(); changed(); }
      }
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8000); });
    const finish = async (code, spawnError) => {
      const cancelled = outcome?.event === 'cancelled' || job?.stage === 'cancelling';
      const statusName = outcome?.event === 'result' && code === 0 ? 'complete' : cancelled ? 'cancelled' : 'failed';
      const error = statusName !== 'failed' ? null
        : outcome?.message || spawnError?.message || stderr.trim().split('\n').slice(-3).join(' ').slice(0, 600)
          || `The training process exited with code ${code}.`;
      try {
        await fsp.writeFile(path.join(dir, 'run.json'), JSON.stringify({ ...meta, status: statusName, error,
          finishedAt: new Date().toISOString(), deviceUsed: job?.deviceUsed ?? null }, null, 2));
        if (statusName !== 'complete') {
          // A run without a model keeps its notes, not its half-written weights.
          await fsp.rm(path.join(dir, 'checkpoint.pt'), { force: true });
          await fsp.rm(path.join(dir, 'model'), { recursive: true, force: true });
          await fsp.rm(path.join(dir, 'yolo'), { recursive: true, force: true });
        }
      } catch { /* the folder was removed meanwhile */ }
      child = null;
      job = null;
      changed();
    };
    child.once('error', (error) => finish(null, error));
    child.once('close', (code) => finish(code, null));
    return status();
  }

  async function cancel() {
    if (!job || !child) return status();
    job = { ...job, stage: 'cancelling', message: 'Stopping' };
    changed();
    const proc = child;
    try { await fsp.writeFile(path.join(runsDir, job.id, 'cancel'), ''); } catch { /* fall through to the kill */ }
    setTimeout(() => { if (child === proc && proc.exitCode === null) proc.kill(); }, 15000);
    return status();
  }

  function status() {
    const installed = fs.existsSync(python());
    const base = {};
    for (const [target, entry] of Object.entries(manifest)) {
      base[target] = { available: baseFile(target) !== null, downloadable: Boolean(entry.url), file: entry.file,
        megabytes: entry.megabytes ?? null };
    }
    return { installed, runtime, install, installError, download, base, job, runs: listRuns(), active: readActive(),
      platform: process.platform, backends: process.platform === 'darwin' ? ['auto'] : TORCH_BACKENDS,
      runtimeBackend: readJson(path.join(root, 'runtime.json'))?.backend ?? null, folder: root };
  }

  async function refresh() {
    if (fs.existsSync(python()) && !runtime && !install) {
      try { await probe(); installError = null; } catch (error) { installError = error.message; }
    }
    return status();
  }

  function shutdown() {
    if (child && child.exitCode === null) child.kill();
  }

  return { status, refresh, installRuntime, downloadBase, importBase, start, cancel, activate, deleteRun, shutdown,
    activeFile, busy: () => Boolean(job) };
}

module.exports = { createTrainingManager, normalizeRequest, uvAsset, TARGETS, TORCH_BACKENDS };
