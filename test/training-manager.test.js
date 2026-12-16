// The Model training tab's main-process half, driven with a fake worker process: nothing is installed or downloaded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { createTrainingManager, normalizeRequest, uvAsset, TARGETS } = createRequire(import.meta.url)('../training-manager.cjs');
const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUN = '11111111-2222-3333-4444-555555555555';

const request = (over = {}) => ({ target: 'femoral', learningRate: 3e-5, epochs: 2, films: [1, 2, 3].map((n) => (
  { id: `SP-${n}`, name: `film ${n}`, filePath: `/films/${n}.png`, labelFile: `${n}.label.json`, region: 'lumbar' })), ...over });

function setup(t) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'spine-training-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const spawned = [];
  const spawnProcess = (command, args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), exitCode: null,
      kill() {}, args });
    child.say = (...events) => child.stdout.emit('data', Buffer.from(events.map((event) => `${JSON.stringify(event)}\n`).join('')));
    child.finish = (code) => { child.exitCode = code; child.emit('close', code); };
    spawned.push(child);
    return child;
  };
  const weights = path.join(userData, 'weights');
  fs.mkdirSync(weights);
  fs.writeFileSync(path.join(weights, 'femoral_unet.pt'), Buffer.alloc(1_000_001));
  const manager = createTrainingManager({ userData, sourceRoot, bundledWeights: weights, spawnProcess,
    labelPath: (name) => path.join(userData, 'labels', name), python: process.execPath });
  return { userData, manager, spawned };
}

function writeRun(userData, { id = RUN, target = 'femoral', files = ['onnx', 'json'] } = {}) {
  const dir = path.join(userData, 'training', 'runs', id);
  fs.mkdirSync(path.join(dir, 'model'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ target, status: 'complete', createdAt: '2026-12-14' }));
  for (const extension of files) fs.writeFileSync(path.join(dir, 'model', `${TARGETS[target]}.${extension}`), '{}');
  return dir;
}

async function until(check) {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  assert.fail('timed out');
}

test('a request is checked before anything runs', () => {
  const clean = normalizeRequest(request({ name: '  December ', device: 'cuda:1', batchSize: '4' }));
  assert.deepEqual([clean.name, clean.device, clean.batchSize, clean.validationFraction, clean.startFrom, clean.selection],
    ['December', 'cuda:1', 4, 0.2, 'bundled', 'best']);
  assert.equal(normalizeRequest(request({ device: 'cuda; rm' })).device, 'auto');
  for (const [over, message] of [[{ target: 'nope' }, /Choose a model/], [{ films: [] }, /three annotated films/],
    [{ learningRate: 1 }, /learning rate/], [{ epochs: 1.5 }, /Epochs/], [{ batchSize: 100 }, /batch size/],
    [{ validationFraction: 0.9 }, /held-out share/], [{ startFrom: '../../etc' }, /no longer available/]]) {
    assert.throws(() => normalizeRequest(request(over)), message);
  }
});

test('the installer matches the computer', () => {
  assert.equal(uvAsset('darwin', 'arm64'), 'uv-aarch64-apple-darwin.tar.gz');
  assert.equal(uvAsset('win32', 'x64'), 'uv-x86_64-pc-windows-msvc.zip');
  assert.equal(uvAsset('linux', 'x64'), 'uv-x86_64-unknown-linux-gnu.tar.gz');
  assert.equal(uvAsset('linux', 'ia32'), null);
});

test('a run reports progress and is recorded when it completes', async (t) => {
  const { userData, manager, spawned } = setup(t);
  const { job } = await manager.start(request());
  const dir = path.join(userData, 'training', 'runs', job.id);
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(config.learning_rate, 3e-5);
  assert.equal(config.films[0].label, path.join(userData, 'labels', '1.label.json'));
  await assert.rejects(manager.start(request()), /already active/);

  spawned[0].stdout.emit('data', Buffer.from('library chatter\n{"event":"step","epoch":1,'));
  spawned[0].stdout.emit('data', Buffer.from('"step":3,"steps":8,"loss":0.5}\n'));
  assert.deepEqual([manager.status().job.step, manager.status().job.steps], [3, 8]);

  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ best_epoch: 2, skipped: [{}], history: [] }));
  spawned[0].say({ event: 'result' });
  spawned[0].finish(0);
  await until(() => !manager.busy());
  const [run] = manager.status().runs;
  assert.deepEqual([run.status, run.result.best_epoch, run.result.skipped], ['complete', 2, 1]);
});

test('a failed run keeps its message, and a stopped run is not a failure', async (t) => {
  const { userData, manager, spawned } = setup(t);
  await manager.start(request());
  spawned[0].say({ event: 'error', message: 'out of memory' });
  spawned[0].finish(1);
  await until(() => !manager.busy());
  assert.deepEqual([manager.status().runs[0].status, manager.status().runs[0].error], ['failed', 'out of memory']);

  const { job } = await manager.start(request());
  await manager.cancel();
  assert.ok(fs.existsSync(path.join(userData, 'training', 'runs', job.id, 'cancel')));
  spawned[1].say({ event: 'cancelled' });
  spawned[1].finish(2);
  await until(() => !manager.busy());
  assert.equal(manager.status().runs.find((run) => run.id === job.id).status, 'cancelled');
});

test('switching models writes the file the backend reads, and back again', async (t) => {
  const { userData, manager } = setup(t);
  const dir = writeRun(userData);
  await manager.activate('femoral', RUN);
  assert.deepEqual(JSON.parse(fs.readFileSync(manager.activeFile, 'utf8')), { femoral: path.join(dir, 'model') });
  assert.deepEqual(manager.status().active, { femoral: RUN });
  await assert.rejects(manager.deleteRun(RUN), /in use/);
  await manager.activate('femoral', null);
  assert.deepEqual(manager.status().active, {});
  await manager.deleteRun(RUN);
  assert.equal(fs.existsSync(dir), false);
});

test('a model is refused for another target, without its sidecar, or by a path', async (t) => {
  const { userData, manager } = setup(t);
  writeRun(userData, { files: ['onnx'] });
  await assert.rejects(manager.activate('femoral', RUN), /no model to use/);
  await assert.rejects(manager.activate('s1', RUN), /no model to use/);
  await assert.rejects(manager.activate('femoral', '../../x'), /Invalid run/);
  await assert.rejects(manager.deleteRun('..'), /Invalid run/);
});

test('imported starting weights must be the published file', async (t) => {
  const { userData, manager } = setup(t);
  const file = path.join(userData, 'other.pt');
  fs.writeFileSync(file, 'not weights');
  await assert.rejects(manager.importBase('region', file), /is not the/);
  assert.equal(manager.status().base.region.available, false);
  assert.equal(manager.status().base.femoral.available, true);
});
