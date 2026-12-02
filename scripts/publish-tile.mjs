#!/usr/bin/env node
// pattern: Mixed (unavoidable)
// CLI orchestration includes validation exercised through injected dependencies.
// Adapted from the proven webtilR publisher; behavior is unchanged. Default
// is create-only (a NEW record key — this repo never touches webtilR
// records); --expected-record-cid enables a CID-guarded update at the same
// key, reserved for later re-publishes of this tile.
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { isDeepStrictEqual } from 'node:util';
import { validateExpectedRecordCid } from './publish-record-guards.mjs';

const COLLECTION = 'ing.dasl.masl';
export const UPLOAD_TIMEOUT_MS = 120_000;
const TOTAL_LIMIT = 25 * 1024 * 1024;

export async function saveIdentifier(path, uri, { directory = join(homedir(), '.atile'), io = fs, wait = ms => new Promise(resolve => setTimeout(resolve, ms)), staleMs = 60_000, timeoutMs = 10_000 } = {}) {
  const lock = join(directory, 'identifiers.lock');
  const target = join(directory, 'identifiers.json');
  const temp = `${target}.${randomUUID()}.tmp`;
  let held = false;
  try {
    await io.mkdir(directory, { recursive: true, mode: 0o700 });
    await io.chmod(directory, 0o700);
    const deadline = Date.now() + timeoutMs;
    while (!held) {
      try {
        await io.mkdir(lock, { mode: 0o700 });
        held = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        try {
          const stat = await io.stat(lock);
          if (Date.now() - stat.mtimeMs > staleMs) {
            const abandoned = `${lock}.${randomUUID()}.stale`;
            try { await io.rename(lock, abandoned); await io.rm(abandoned, { recursive: true, force: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
            continue;
          }
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
        if (Date.now() >= deadline) throw new Error('identifier lock timeout');
        await wait(25);
      }
    }
    let map;
    try { map = JSON.parse(await io.readFile(target, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; map = {}; }
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error('invalid identifier store');
    map[path] = uri;
    const handle = await io.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(map, null, 2)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await io.rename(temp, target);
  } catch {
    // Filesystem dependency errors can contain credential-adjacent details.
    throw new Error('failed to save identifier; check the identifier store and lock');
  } finally {
    await io.rm(temp, { force: true }).catch(() => {});
    if (held) await io.rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}

async function preflightDirectory(directory) {
  let total = 0;
  async function visit(path) {
    const stat = await fs.lstat(path);
    if (stat.isDirectory()) {
      for (const name of await fs.readdir(path)) await visit(join(path, name));
    } else {
      if (!stat.isFile()) throw new Error('invalid tile file');
      if (stat.size > 4.5 * 1024 * 1024) throw new Error('tile file exceeds 4.5 MiB');
      total += stat.size;
      if (total > TOTAL_LIMIT) throw new Error('tile exceeds 25 MiB');
    }
  }
  await visit(directory);
}

async function validateSnapshot(directory, files) {
  const manifest = JSON.parse(await fs.readFile(join(directory, 'manifest.json'), 'utf8'));
  if (!manifest.resources || typeof manifest.resources !== 'object' || Array.isArray(manifest.resources)) throw new Error('invalid resource inventory');
  const entries = await fs.readdir(directory, { recursive: true, withFileTypes: true });
  const actual = entries.filter(entry => !entry.isDirectory()).map(entry => {
    if (!entry.isFile()) throw new Error('invalid tile file');
    const path = resolve(entry.parentPath, entry.name).slice(resolve(directory).length + 1).split('\\').join('/');
    return path === 'index.html' ? '/' : `/${path}`;
  }).filter(path => path !== '/manifest.json').sort();
  const expected = Object.keys(manifest.resources).sort();
  if (!isDeepStrictEqual(actual, expected) || !isDeepStrictEqual(files.map(file => file.resource).sort(), expected)) throw new Error('tile inventory mismatch');
  if (files.reduce((sum, file) => sum + file.size, 0) > TOTAL_LIMIT) throw new Error('tile exceeds 25 MiB');
}

// The publisher's done-upload event acknowledges its byte verification, not just HTTP completion.
export function serialUploads(upload, timeoutMs = UPLOAD_TIMEOUT_MS) {
  const waiting = [];
  let active;
  let failure;
  function fail() {
    failure ??= new Error('upload stopped; no further uploads or record writes will start');
    for (const job of [active, ...waiting]) {
      if (!job) continue;
      clearTimeout(job.timer);
      job.controller.abort();
      job.stream.destroy();
      job.reject(failure);
    }
    active = undefined;
    waiting.length = 0;
  }
  function start() {
    if (failure || active || !waiting.length) return;
    const job = active = waiting.shift();
    job.timer = setTimeout(fail, timeoutMs);
    Promise.resolve().then(() => {
      if (failure) throw failure;
      return upload(job.stream, { ...job.options, signal: job.controller.signal });
    }).then(job.resolve, fail);
  }
  return {
    upload(stream, options) {
      stream.on('error', fail);
      if (failure) {
        stream.destroy();
        return Promise.reject(failure);
      }
      return new Promise((resolve, reject) => {
        waiting.push({ stream, options, resolve, reject, controller: new AbortController() });
        start();
      });
    },
    verified() {
      if (!active || failure) return;
      clearTimeout(active.timer);
      active.stream.destroy();
      active = undefined;
      start();
    },
    fail,
    assertHealthy() { if (failure) throw failure; },
  };
}

export async function publishWithAgent({ agent, did, tid, directory, saveIdentifier, TilePublisher, expectedRecordCid }) {
  validateExpectedRecordCid(expectedRecordCid);
  if (!/^did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9._:%-]+)$/.test(did) || agent.assertDid !== did) {
    throw new Error('account DID does not match the requested DID');
  }
  if (!/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(tid)) {
    throw new Error('a fixed canonical 13-character TID is required');
  }
  const key = { repo: did, collection: COLLECTION, rkey: tid };
  const uri = `at://${did}/${COLLECTION}/${tid}`;
  const repo = agent.com.atproto.repo;
  let writeAttempted = false;
  let verified = false;
  const uploads = serialUploads((stream, options) => repo.uploadBlob(stream, options));
  try {
    if (expectedRecordCid !== undefined) {
      const current = await repo.getRecord(key);
      if (!current.success || current.data?.uri !== uri || current.data.cid !== expectedRecordCid || current.data.value?.$type !== COLLECTION) {
        throw new Error('selected record did not match the expected URI, CID, and type; stopped before upload');
      }
    } else {
      try {
        await repo.getRecord(key);
        throw new Error('selected record already exists');
      } catch (error) {
        if (error?.error !== 'RecordNotFound') throw new Error('selected key exists or could not be checked; stopped before upload');
      }
    }
    const guardedAgent = { assertDid: did, com: { atproto: { repo: {
      uploadBlob: (stream, options) => uploads.upload(stream, options),
      async putRecord(data) {
        uploads.assertHealthy();
        if (data.repo !== did || data.collection !== COLLECTION || data.rkey !== tid || data.record?.$type !== COLLECTION) {
          throw new Error('publisher attempted a different account, collection, or key');
        }
        writeAttempted = true;
        const result = await repo.putRecord({ ...data, swapRecord: expectedRecordCid ?? null });
        if (!result.success || result.data?.uri !== uri || !result.data.cid) throw new Error('write response not verified');
        const read = await repo.getRecord(key);
        if (!read.success || read.data?.uri !== uri || read.data.cid !== result.data.cid || !isDeepStrictEqual(JSON.parse(JSON.stringify(read.data.value)), JSON.parse(JSON.stringify(data.record)))) {
          throw new Error('record read-back did not match');
        }
        verified = true;
        return result;
      },
    } } } };
    const publisher = new TilePublisher({ agent: guardedAgent, tid });
    publisher.addEventListener('done-upload', () => uploads.verified());
    publisher.addEventListener('fail-upload', () => uploads.fail());
    await preflightDirectory(directory);
    await publisher.loadFromDirectory(directory);
    publisher.validate();
    await validateSnapshot(directory, publisher.files);
    if (!publisher.files.length || publisher.files.some(file => file.size > 4.5 * 1024 * 1024)) {
      throw new Error('tile is empty or contains a resource larger than 4.5 MiB');
    }
    const result = await publisher.publish();
    if (!verified || !result.success || result.uri !== uri) throw new Error('publication not verified');
    await saveIdentifier(resolve(directory), uri);
    return uri;
  } catch {
    uploads.fail();
    if (writeAttempted) {
      throw new Error(`${verified ? 'record verified but identifier save failed' : 'record write outcome ambiguous'}; read back ${uri} at the same key before any retry; do not select a new TID`);
    }
    throw new Error('publication stopped before record write; check account, selected key, tile files, and upload availability');
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    handle: { type: 'string' }, did: { type: 'string' }, tid: { type: 'string' },
    'expected-record-cid': { type: 'string' },
    publish: { type: 'boolean' }, 'blastile-passed': { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node scripts/publish-tile.mjs --handle HANDLE --did DID --tid PRESELECTED_TID [--expected-record-cid CID] --publish --blastile-passed\nPublishes dist-tile only. Serial uploads: 1; timeout: 120s each; no retries. Default: create-only. Explicit --expected-record-cid: update only the matching existing record using swapRecord; never overwrite on conflict.');
    return;
  }
  if (!values.publish || !values['blastile-passed'] || !values.handle ||
      !/^did:(?:plc:[a-z2-7]{24}|web:[A-Za-z0-9._:%-]+)$/.test(values.did ?? '') ||
      !/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/.test(values.tid ?? '')) {
    throw new Error('required: --handle HANDLE --did DID --tid PRESELECTED_TID --publish --blastile-passed; use --help');
  }
  validateExpectedRecordCid(values['expected-record-cid']);
  const [{ getLogin }, { openSession }, { TilePublisher }] = await Promise.all([
    import('@dasl/atile/dist/credentials.js'), import('@dasl/atile/dist/login.js'),
    import('@dasl/atile/dist/tile-at.js'),
  ]);
  let session;
  try {
    const login = await getLogin(values.handle);
    if (!login?.password || login.did !== values.did || !login.pds) throw new Error();
    session = await openSession(values.handle, login.password, login);
  } catch {
    throw new Error('could not open verified stored login; run atile login interactively for this handle');
  }
  console.log(`publishing fixed key at://${values.did}/${COLLECTION}/${values.tid}; upload concurrency 1; no retries`);
  const uri = await publishWithAgent({ agent: session.agent, did: values.did, tid: values.tid,
    directory: resolve('dist-tile'), saveIdentifier, TilePublisher, expectedRecordCid: values['expected-record-cid'] });
  console.log(`verified and saved ${uri}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    // Only our fixed diagnostic strings reach stderr, never dependency errors or session objects.
    console.error(error instanceof Error && /^(required:|could not open verified|publication stopped|record verified|record write outcome)/.test(error.message)
      ? error.message : 'publication failed; no automatic retry; inspect the fixed record key before retrying');
    process.exitCode = 1;
  });
}
