/**
 * Atomic JSON read/write for the study store and the per-study prediction sidecars, with
 * corrupt-store recovery (spec 13, 13.1). Deliberately outside renderer/ — the only file in
 * the persistence stack that touches node:fs — and CommonJS, because the repo root is
 * CommonJS and main.js requires it. Mirrors renderer/data/persistence.js's STORE_VERSION;
 * test/store-io.test.js asserts they stay equal.
 */
const { readFile, writeFile, rename, mkdir, copyFile, unlink } = require('node:fs/promises');
const path = require('node:path');

const STORE_VERSION = 1;

function isValidStoreShape(parsed) {
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.studies);
}

// Write to <path>.tmp then rename over the target, so a crash mid-write leaves the previous
// file intact. rename() replaces an existing file on Windows as well as POSIX.
async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await writeFile(tmpPath, JSON.stringify(value, null, 2), 'utf8');
  await rename(tmpPath, filePath);
}

// Missing or unparseable → null. No quarantine: a sidecar is derived data that a re-run recreates.
async function readJsonOrNull(filePath) {
  let raw;
  try { raw = await readFile(filePath, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try { return JSON.parse(raw); } catch (_error) { return null; }
}

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// Like readJsonOrNull, but it tells a file that is not there from one that cannot be used. ENOENT is `missing`; any
// other read error (EACCES, EBUSY, EISDIR), a parse failure, or a value that is not a plain object is `damaged`.
async function readJsonStatus(filePath) {
  let raw;
  try { raw = await readFile(filePath, 'utf8'); } catch (error) {
    return error.code === 'ENOENT' ? { status: 'missing' } : { status: 'damaged' };
  }
  let value;
  try { value = JSON.parse(raw); } catch (_error) { return { status: 'damaged' }; }
  return isPlainObject(value) ? { status: 'ok', value } : { status: 'damaged' };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The width and height in a PNG's IHDR (bytes 16-23, big-endian), read from the first 24 bytes of base64 text
// without decoding the image. Anything that is not a PNG header gives null.
function pngSize(base64) {
  if (typeof base64 !== 'string' || base64.length < 32) return null;
  const head = Buffer.from(base64.slice(0, 32), 'base64');
  if (head.length < 24 || !head.subarray(0, 8).equals(PNG_SIGNATURE) || head.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = head.readUInt32BE(16);
  const height = head.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

// What a stored result (a sidecar) says without its images: its id, its image size, and the model result.
function sidecarFacts(sidecar) {
  if (!isPlainObject(sidecar) || !sidecar.geometry) return null;
  const size = pngSize(sidecar.image_png);
  return {
    predictionId: sidecar.prediction_id ?? null,
    width: size ? size.width : null,
    height: size ? size.height : null,
    geometry: sidecar.geometry,
    measurements: sidecar.measurements,
    qc: sidecar.qc,
  };
}

// (Final review FW-5) prediction-facts' answer from a readJsonStatus read of a sidecar, as read-label-record answers:
// `{ status: 'missing' }` when there is no sidecar; `{ status: 'damaged' }` when the read was refused, the file is not
// JSON, or it holds no stored result; else `{ status: 'ok', facts }`. A refused read is never taken for a missing one.
function predictionFactsStatus(read) {
  if (!read || read.status !== 'ok') return { status: read && read.status === 'missing' ? 'missing' : 'damaged' };
  const facts = sidecarFacts(read.value);
  return facts ? { status: 'ok', facts } : { status: 'damaged' };
}

// Copy a file aside: 'saved', 'none' when there is no file (any older backup of it is removed too), 'failed' otherwise.
async function backupFile(src, backup) {
  try {
    await copyFile(src, backup);
    return 'saved';
  } catch (error) {
    if (error.code !== 'ENOENT') return 'failed';
  }
  try {
    await unlink(backup);
  } catch (error) {
    if (error.code !== 'ENOENT') return 'failed';
  }
  return 'none';
}

// Settle a backup. 'restore' puts it back over src ('restored'), or with no backup removes src ('removed');
// 'discard' removes the backup ('discarded'). A file that is already gone is not an error; anything else is 'failed'.
async function settleBackup(src, backup, op) {
  if (op === 'discard') {
    try { await unlink(backup); } catch (error) { if (error.code !== 'ENOENT') return 'failed'; }
    return 'discarded';
  }
  if (op !== 'restore') return 'failed';
  try {
    await rename(backup, src);
    return 'restored';
  } catch (error) {
    if (error.code !== 'ENOENT') return 'failed';
  }
  try { await unlink(src); } catch (error) { if (error.code !== 'ENOENT') return 'failed'; }
  return 'removed';
}

// (Final review M4-1) The ids settle-prediction-backups works through, each once: `restore` then `discard`, each list
// without repeats, and an id named in both only restored, never discarded (a discard first would delete the very copy
// its restore puts back). Anything that is not a list reads as empty. The import's caller already sends disjoint
// lists; this keeps a later caller from losing a film's own result.
function settleLists(request) {
  const list = value => (Array.isArray(value) ? [...new Set(value)] : []);
  const restore = list(request && request.restore);
  const restored = new Set(restore);
  return { restore, discard: list(request && request.discard).filter(id => !restored.has(id)) };
}

function writeStudyStore(storePath, studies) {
  return writeJsonAtomic(storePath, { version: STORE_VERSION, studies });
}

// The store as parsed. A missing file is an empty store. An unparseable file, or JSON without a
// studies array, is renamed aside to <storePath>.corrupt-<timestamp> and replaced with an empty
// store rather than crashing the caller. `version` is passed through untouched: a store written
// by a newer build is shape-valid, and the renderer refuses it without overwriting it.
//
// A quarantine additionally reports `quarantined` — the BARE filename it wrote, e.g.
// `studies.json.corrupt-1756900000000` (plan 05 final review). Callers need it for two things,
// and neither is optional: main.js parses the timestamp out of it so `predictions/` can be moved
// aside under the SAME suffix (the pair is one recoverable unit; an empty store left beside live
// sidecars lets nextId()'s reused SP-1000 overwrite the previous library's film), and the
// renderer names the file in the toast that tells the user how to restore it. The field is
// absent, never null, on every non-quarantine path — including the unknown-version pass-through,
// which is the user's own store and must not be touched.
async function readStudyStore(storePath) {
  let raw;
  try { raw = await readFile(storePath, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return { version: STORE_VERSION, studies: [] };
    throw error;
  }
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (_error) { parsed = null; }
  if (!isValidStoreShape(parsed)) {
    const quarantined = `${path.basename(storePath)}.corrupt-${Date.now()}`;
    await rename(storePath, path.join(path.dirname(storePath), quarantined));
    await writeStudyStore(storePath, []);
    return { version: STORE_VERSION, studies: [], quarantined };
  }
  return parsed;
}

module.exports = { STORE_VERSION, isValidStoreShape, readStudyStore, writeStudyStore, readJsonOrNull, writeJsonAtomic,
  readJsonStatus, pngSize, sidecarFacts, predictionFactsStatus, backupFile, settleBackup, settleLists };
