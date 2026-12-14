import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, access, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { STORE_VERSION, readStudyStore, writeStudyStore, readJsonOrNull, writeJsonAtomic, readJsonStatus, pngSize, sidecarFacts, backupFile, settleBackup, settleLists, predictionFactsStatus } from '../store-io.js';

const dirs = [];

async function tempDir(prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function tempStorePath() {
  const dir = await tempDir('spine-contour-store-');
  return path.join(dir, 'studies.json');
}

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

test('STORE_VERSION matches renderer/data/persistence.js', async () => {
  const { STORE_VERSION: rendererVersion } = await import('../renderer/data/persistence.js');
  assert.equal(STORE_VERSION, rendererVersion);
});

test('readStudyStore returns an empty store when the file does not exist', async () => {
  const storePath = await tempStorePath();
  const loaded = await readStudyStore(storePath);
  assert.deepEqual(loaded, { version: STORE_VERSION, studies: [] });
  // A fresh profile is NOT a quarantine: main.js keys the sidecar move on this field, so a
  // stray value here would move a healthy predictions/ aside on every first launch.
  assert.equal(loaded.quarantined ?? null, null);
});

test('writeStudyStore then readStudyStore round-trips the studies array', async () => {
  const storePath = await tempStorePath();
  const studies = [{ id: 'SP-1000', source: 'real', fileName: 'film.dcm' }];
  await writeStudyStore(storePath, studies);
  const loaded = await readStudyStore(storePath);
  assert.deepEqual(loaded.studies, studies);
  assert.equal(loaded.version, STORE_VERSION);
  assert.equal(loaded.quarantined ?? null, null);
});

test('writeStudyStore writes the version alongside the studies', async () => {
  const storePath = await tempStorePath();
  await writeStudyStore(storePath, []);
  const raw = JSON.parse(await readFile(storePath, 'utf8'));
  assert.equal(raw.version, STORE_VERSION);
  assert.deepEqual(raw.studies, []);
});

test('writeStudyStore leaves no .tmp file behind after a successful write', async () => {
  const storePath = await tempStorePath();
  await writeStudyStore(storePath, [{ id: 'SP-1000', source: 'real' }]);
  const exists = await access(`${storePath}.tmp`).then(() => true).catch(() => false);
  assert.equal(exists, false);
});

test('readStudyStore quarantines an unparseable file and returns an empty store', async () => {
  const storePath = await tempStorePath();
  await writeFile(storePath, '{ this is not valid json', 'utf8');

  const loaded = await readStudyStore(storePath);
  assert.equal(loaded.version, STORE_VERSION);
  assert.deepEqual(loaded.studies, []);

  const dir = path.dirname(storePath);
  const entries = await readdir(dir);
  const corruptEntry = entries.find((name) => name.startsWith('studies.json.corrupt-'));
  assert.ok(corruptEntry, 'expected a studies.json.corrupt-<timestamp> file');
  const corruptContent = await readFile(path.join(dir, corruptEntry), 'utf8');
  assert.equal(corruptContent, '{ this is not valid json');

  // The quarantine has to be reportable: main.js reads this bare filename both to move
  // predictions/ aside under the SAME timestamp and to name the file in the user's toast.
  assert.equal(loaded.quarantined, corruptEntry);
  assert.match(loaded.quarantined, /^studies\.json\.corrupt-\d+$/);

  const freshRaw = JSON.parse(await readFile(storePath, 'utf8'));
  assert.deepEqual(freshRaw.studies, []);
});

test('readStudyStore quarantines well-formed JSON with the wrong shape', async () => {
  const storePath = await tempStorePath();
  await writeFile(storePath, JSON.stringify({ hello: 'world' }), 'utf8');

  const loaded = await readStudyStore(storePath);
  assert.equal(loaded.version, STORE_VERSION);
  assert.deepEqual(loaded.studies, []);

  const dir = path.dirname(storePath);
  const entries = await readdir(dir);
  assert.ok(entries.some((name) => name.startsWith('studies.json.corrupt-')));
  assert.ok(entries.includes(loaded.quarantined), 'quarantined must name a file that exists');
});

test('readStudyStore quarantines a JSON array at the root instead of an object', async () => {
  const storePath = await tempStorePath();
  await writeFile(storePath, JSON.stringify([1, 2, 3]), 'utf8');

  const loaded = await readStudyStore(storePath);
  assert.equal(loaded.version, STORE_VERSION);
  assert.deepEqual(loaded.studies, []);

  const dir = path.dirname(storePath);
  const entries = await readdir(dir);
  assert.ok(entries.some((name) => name.startsWith('studies.json.corrupt-')));
  assert.ok(entries.includes(loaded.quarantined), 'quarantined must name a file that exists');
});

test('quarantined is a bare filename, not a path -- main.js joins it against userData itself', async () => {
  const storePath = await tempStorePath();
  await writeFile(storePath, 'not json at all', 'utf8');
  const loaded = await readStudyStore(storePath);
  assert.equal(loaded.quarantined.includes('/'), false);
  assert.equal(loaded.quarantined.includes('\\'), false);
  assert.equal(path.basename(loaded.quarantined), loaded.quarantined);
});

test('readStudyStore passes an unknown version through untouched (the renderer decides)', async () => {
  const storePath = await tempStorePath();
  await writeFile(storePath, JSON.stringify({ version: 99, studies: [] }), 'utf8');
  const loaded = await readStudyStore(storePath);
  assert.equal(loaded.version, 99);
  const entries = await readdir(path.dirname(storePath));
  assert.equal(entries.some((name) => name.includes('corrupt')), false);
  // The store is passed through untouched, so it carries no quarantine field at all: the
  // renderer refuses this store on its version and nothing of the user's is moved aside.
  assert.equal(Object.prototype.hasOwnProperty.call(loaded, 'quarantined'), false);
});

test('writeJsonAtomic creates missing parent directories and readJsonOrNull round-trips', async () => {
  const dir = await tempDir('spine-contour-json-');
  const file = path.join(dir, 'predictions', 'SP-1000.json');
  await writeJsonAtomic(file, { hello: 'world' });
  assert.deepEqual(await readJsonOrNull(file), { hello: 'world' });
  const tmpLeft = await access(`${file}.tmp`).then(() => true).catch(() => false);
  assert.equal(tmpLeft, false);
});

test('readJsonOrNull is null for a missing file and for unparseable JSON, without quarantining', async () => {
  const dir = await tempDir('spine-contour-json-');
  const file = path.join(dir, 'x.json');
  assert.equal(await readJsonOrNull(file), null);
  await writeFile(file, '{ nope', 'utf8');
  assert.equal(await readJsonOrNull(file), null);
  assert.deepEqual((await readdir(dir)), ['x.json']);
});

// A PNG header (signature, IHDR length and type, width, height) is all pngSize reads.
function pngHeader(width, height) {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString('base64');
}

test('readJsonStatus tells a missing file from a damaged one', async () => {
  const dir = await tempDir('status-');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'none.json')), { status: 'missing' });
  await writeFile(path.join(dir, 'bad.json'), '{', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'bad.json')), { status: 'damaged' });
  await writeFile(path.join(dir, 'list.json'), '[1]', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'list.json')), { status: 'damaged' });
  await writeFile(path.join(dir, 'null.json'), 'null', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'null.json')), { status: 'damaged' });
  await mkdir(path.join(dir, 'dir.json'));
  assert.deepEqual(await readJsonStatus(path.join(dir, 'dir.json')), { status: 'damaged' }); // EISDIR, a refused read
  await writeFile(path.join(dir, 'ok.json'), '{"a":1}', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'ok.json')), { status: 'ok', value: { a: 1 } });
});

test('pngSize reads the IHDR of a PNG and nothing else', () => {
  const onePixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  assert.deepEqual(pngSize(onePixel), { width: 1, height: 1 });
  assert.deepEqual(pngSize(pngHeader(400, 600)), { width: 400, height: 600 });
  assert.equal(pngSize('AAAA'), null);
  assert.equal(pngSize(''), null);
  assert.equal(pngSize(null), null);
  assert.equal(pngSize(42), null);
  const noIhdr = Buffer.from(pngHeader(4, 5), 'base64');
  noIhdr.write('JUNK', 12, 'ascii');
  assert.equal(pngSize(noIhdr.toString('base64')), null);
  assert.equal(pngSize(pngHeader(0, 5)), null);
  assert.equal(pngSize(Buffer.from(pngHeader(4, 5), 'base64').subarray(0, 20).toString('base64')), null);
});

test('sidecarFacts takes the id, the image size and the model result', () => {
  const geometry = { levels: {} };
  const sidecar = {
    prediction_id: 'p-1', image_png: pngHeader(2, 3), geometry,
    measurements: { SS: 30 }, qc: { models: {} }, mask_png: 'x'.repeat(10),
  };
  assert.deepEqual(sidecarFacts(sidecar), {
    predictionId: 'p-1', width: 2, height: 3, geometry, measurements: { SS: 30 }, qc: { models: {} },
  });
  const bare = sidecarFacts({ geometry });
  assert.equal(bare.predictionId, null);
  assert.equal(bare.width, null);
  assert.equal(bare.height, null);
  assert.equal(sidecarFacts({ image_png: pngHeader(2, 3) }), null);
  assert.equal(sidecarFacts(null), null);
  assert.equal(sidecarFacts([]), null);
  assert.equal(sidecarFacts('text'), null);
});

test('backupFile and settleBackup copy aside, put back, remove and discard', async () => {
  const dir = await tempDir('backup-');
  const src = path.join(dir, 'SP-1000.json');
  const backup = `${src}.import-backup`;
  const text = file => readFile(file, 'utf8');
  const gone = file => access(file).then(() => false, () => true);

  // saved, then the file is overwritten, then restored: the old bytes come back
  await writeFile(src, 'old', 'utf8');
  assert.equal(await backupFile(src, backup), 'saved');
  await writeFile(src, 'bundle', 'utf8');
  assert.equal(await settleBackup(src, backup, 'restore'), 'restored');
  assert.equal(await text(src), 'old');
  assert.ok(await gone(backup));

  // none (no file to copy), a file is placed meanwhile, restore removes it
  await rm(src);
  assert.equal(await backupFile(src, backup), 'none');
  await writeFile(src, 'placed', 'utf8');
  assert.equal(await settleBackup(src, backup, 'restore'), 'removed');
  assert.ok(await gone(src));

  // none also removes an old backup of the same id
  await writeFile(backup, 'stale', 'utf8');
  assert.equal(await backupFile(src, backup), 'none');
  assert.ok(await gone(backup));

  // discard removes the backup and leaves the file
  await writeFile(src, 'keep', 'utf8');
  assert.equal(await backupFile(src, backup), 'saved');
  assert.equal(await settleBackup(src, backup, 'discard'), 'discarded');
  assert.ok(await gone(backup));
  assert.equal(await text(src), 'keep');

  // a missing file under restore or discard is not an error
  await rm(src);
  assert.equal(await settleBackup(src, backup, 'restore'), 'removed');
  assert.equal(await settleBackup(src, backup, 'discard'), 'discarded');

  // an unreadable source is failed, not none
  await mkdir(path.join(dir, 'SP-1001.json'));
  assert.equal(await backupFile(path.join(dir, 'SP-1001.json'), path.join(dir, 'SP-1001.json.import-backup')), 'failed');
});

test('settleLists names each id once and never discards one it restores (final review M4-1)', () => {
  assert.deepEqual(settleLists({ restore: ['SP-1', 'SP-2', 'SP-1'], discard: ['SP-3', 'SP-3', 'SP-2', 'SP-4'] }),
    { restore: ['SP-1', 'SP-2'], discard: ['SP-3', 'SP-4'] });
  assert.deepEqual(settleLists({ restore: [], discard: ['SP-3', 'SP-3'] }), { restore: [], discard: ['SP-3'] });
  assert.deepEqual(settleLists({ restore: 'SP-1', discard: null }), { restore: [], discard: [] }, 'anything not a list is empty');
  assert.deepEqual(settleLists(null), { restore: [], discard: [] });
  assert.deepEqual(settleLists(undefined), { restore: [], discard: [] });
});

test('predictionFactsStatus tells a missing sidecar from one that could not be read (final review FW-5)', async () => {
  const dir = await tempDir('facts-');
  const status = async (name) => predictionFactsStatus(await readJsonStatus(path.join(dir, name)));
  assert.deepEqual(await status('none.json'), { status: 'missing' });
  await writeFile(path.join(dir, 'bad.json'), '{', 'utf8');
  assert.deepEqual(await status('bad.json'), { status: 'damaged' }, 'not JSON');
  await mkdir(path.join(dir, 'dir.json'));
  assert.deepEqual(await status('dir.json'), { status: 'damaged' }, 'a refused read (EISDIR)');
  await writeFile(path.join(dir, 'bare.json'), '{"prediction_id":"p-1"}', 'utf8');
  assert.deepEqual(await status('bare.json'), { status: 'damaged' }, 'no stored result in it');
  const geometry = { region: 'lumbar' };
  await writeFile(path.join(dir, 'ok.json'), JSON.stringify({ prediction_id: 'p-1', image_png: pngHeader(2, 3), geometry, measurements: { SS: 1 }, qc: {} }), 'utf8');
  assert.deepEqual(await status('ok.json'), {
    status: 'ok', facts: { predictionId: 'p-1', width: 2, height: 3, geometry, measurements: { SS: 1 }, qc: {} },
  });
  assert.deepEqual(predictionFactsStatus(null), { status: 'damaged' });
});
