import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import * as fs from 'node:fs/promises';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, CODEC_RAW, toString } from '@atcute/cid';
import { TilePublisher } from '@dasl/atile/dist/tile-at.js';
import { BlobRef } from '@atproto/api';
import { CID } from 'multiformats/cid';
import { serialUploads, publishWithAgent, saveIdentifier } from '../scripts/publish-tile.mjs';

// No authenticated agent, session, or network transport is constructed in these tests.
const did = 'did:plc:abcdefghijklmnopqrstuvwx';
const tid = '3n3nl2mslmc2t';
const expectedRecordCid = 'bafyreiftrol5n5iwisvrujyuc5nb7a4jzpbstpqomlebp4dv763ww53vji';
const uri = `at://${did}/ing.dasl.masl/${tid}`;

test('124 requests run one at a time and wait for verification acknowledgement', async () => {
  let calls = 0;
  let concurrent = 0;
  let peak = 0;
  const queue = serialUploads(async () => {
    calls++;
    peak = Math.max(peak, ++concurrent);
    await Promise.resolve();
    concurrent--;
    return calls;
  });
  const streams = Array.from({ length: 124 }, () => Readable.from(['bytes']));
  const promises = streams.map(stream => queue.upload(stream, {}));
  for (let i = 0; i < promises.length; i++) {
    assert.equal(await promises[i], i + 1);
    assert.equal(calls, i + 1);
    queue.verified();
  }
  assert.equal(peak, 1);
  assert.ok(streams.every(stream => stream.destroyed));
});

for (const mode of ['reject', 'verification', 'stream', 'timeout']) {
  test(`failure latches and destroys active, queued, and later streams: ${mode}`, async () => {
    let calls = 0;
    let rejectUpload;
    const queue = serialUploads(() => {
      calls++;
      if (mode === 'verification') return Promise.resolve({});
      return new Promise((_, reject) => { rejectUpload = reject; });
    }, mode === 'timeout' ? 5 : 120_000);
    const streams = [Readable.from(['a']), Readable.from(['b'])];
    const first = queue.upload(streams[0], {});
    const second = queue.upload(streams[1], {});
    const settled = Promise.allSettled([first, second]);
    await Promise.resolve();
    if (mode === 'reject') rejectUpload(new Error('secret transport error'));
    if (mode === 'verification') { await first; queue.fail(); }
    if (mode === 'stream') streams[1].emit('error', new Error('read failure'));
    const results = await settled;
    assert.equal(results[1].status, 'rejected');
    assert.ok(streams.every(stream => stream.destroyed));
    const later = Readable.from(['c']);
    await assert.rejects(queue.upload(later, {}), /upload stopped/);
    assert.ok(later.destroyed);
    assert.equal(calls, 1);
    assert.throws(() => queue.assertHealthy(), /upload stopped/);
  });
}

async function fixture(t, mode = 'success', update = false) {
  const directory = await mkdtemp(join(tmpdir(), 'tile-publisher-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ name: 'offline fixture', resources: { '/': {}, '/extra.txt': {} } }));
  await writeFile(join(directory, 'index.html'), '<p>offline fixture</p>');
  await writeFile(join(directory, 'extra.txt'), 'second resource');
  const events = [];
  let stored;
  let uploads = 0;
  const agent = { assertDid: did, com: { atproto: { repo: {
    async getRecord(key) {
      events.push('read');
      assert.deepEqual(key, { repo: did, collection: 'ing.dasl.masl', rkey: tid });
      if (mode === 'exists') return { success: true, data: {} };
      if (update && !stored && mode !== 'missing') {
        if (mode === 'read-error') throw new Error('secret read diagnostic');
        return { success: mode !== 'unsuccessful', data: {
          uri: mode === 'wrong-uri' ? `${uri}-other` : uri,
          cid: mode === 'wrong-cid' ? 'different-cid' : expectedRecordCid,
          value: { $type: mode === 'wrong-type' ? 'other.collection' : 'ing.dasl.masl' },
        } };
      }
      if (!stored) throw Object.assign(new Error('missing'), { error: 'RecordNotFound' });
      const value = mode === 'mismatch' ? {} : mode === 'sdk-blobs'
        ? JSON.parse(JSON.stringify(stored), (_key, item) => item?.$type === 'blob' ? new BlobRef(CID.parse(item.ref.$link), item.mimeType, item.size) : item)
        : stored;
      return { success: true, data: { uri, cid: 'record-cid', value } };
    },
    async uploadBlob(stream, options) {
      uploads++;
      assert.equal(options.encoding, 'application/octet-stream');
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      return { success: true, data: { blob: { ref: { $link: toString(await create(CODEC_RAW, bytes)) },
        size: mode === 'bad-blob' ? -1 : bytes.length, mimeType: 'application/octet-stream' } } };
    },
    async putRecord(data) {
      events.push('put');
      assert.equal(data.swapRecord, update ? expectedRecordCid : null);
      assert.equal(data.rkey, tid);
      if (mode === 'conflict') throw Object.assign(new Error('secret conflict'), { error: 'InvalidSwap' });
      stored = data.record;
      if (mode === 'ambiguous') throw new Error('secret response token');
      return { success: true, data: { uri, cid: 'record-cid' } };
    },
  } } } };
  return { events, get uploads() { return uploads; }, options: { agent, did, tid, directory, TilePublisher,
    ...(update ? { expectedRecordCid } : {}),
    async saveIdentifier(path, saved) {
      assert.equal(path, directory);
      assert.equal(saved, uri);
      assert.deepEqual(events, ['read', 'put', 'read']);
      await Promise.resolve();
      events.push('saved');
    } } };
}

test('extra file stops publication before upload', async t => {
  const f = await fixture(t);
  await writeFile(join(f.options.directory, 'unlisted.txt'), 'extra');
  await assert.rejects(publishWithAgent(f.options), /publication stopped before record write/);
  assert.equal(f.uploads, 0);
});

test('aggregate resource limit stops publication before upload', async t => {
  const f = await fixture(t);
  const resources = { '/': {}, '/extra.txt': {} };
  for (let i = 0; i < 6; i++) {
    resources[`/large${i}.bin`] = {};
    await writeFile(join(f.options.directory, `large${i}.bin`), Buffer.alloc(4.5 * 1024 * 1024));
  }
  await writeFile(join(f.options.directory, 'manifest.json'), JSON.stringify({ name: 'fixture', resources }));
  await assert.rejects(publishWithAgent(f.options), /publication stopped before record write/);
  assert.equal(f.uploads, 0);
});

test('preflight rejects symlinks before loading', async t => {
  const f = await fixture(t);
  await fs.mkdir(join(f.options.directory, 'nested'));
  await fs.symlink(join(f.options.directory, 'index.html'), join(f.options.directory, 'nested', 'link'));
  let loaded = false;
  f.options.TilePublisher = class extends TilePublisher {
    async loadFromDirectory(...args) { loaded = true; return super.loadFromDirectory(...args); }
  };
  await assert.rejects(publishWithAgent(f.options), /publication stopped before record write/);
  assert.equal(loaded, false);
  assert.equal(f.uploads, 0);
});

test('preflight counts manifest bytes before loading', async t => {
  const f = await fixture(t);
  const limit = 25 * 1024 * 1024;
  const manifest = Buffer.alloc(100, 32);
  await writeFile(join(f.options.directory, 'manifest.json'), manifest);
  await rm(join(f.options.directory, 'index.html'));
  await rm(join(f.options.directory, 'extra.txt'));
  for (let i = 0; i < 6; i++) {
    const size = i < 5 ? 4.5 * 1024 * 1024 : limit - 5 * 4.5 * 1024 * 1024 - 50;
    await writeFile(join(f.options.directory, `large${i}.bin`), Buffer.alloc(size));
  }
  let loaded = false;
  f.options.TilePublisher = class extends TilePublisher {
    async loadFromDirectory(...args) { loaded = true; return super.loadFromDirectory(...args); }
  };
  await assert.rejects(publishWithAgent(f.options), /publication stopped before record write/);
  assert.equal(loaded, false);
  assert.equal(f.uploads, 0);
});

test('stale lock recovery tolerates a competing rename', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tile-identifiers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const lock = join(directory, 'identifiers.lock');
  await fs.mkdir(lock);
  let raced = false;
  const io = { ...fs, async stat(path) { return path === lock ? { mtimeMs: 0 } : fs.stat(path); },
    async rename(from, to) {
      if (from === lock && !raced) {
        raced = true;
        await fs.rm(lock, { recursive: true });
        throw Object.assign(new Error('lock moved'), { code: 'ENOENT' });
      }
      return fs.rename(from, to);
    } };
  await saveIdentifier('/tile', uri, { directory, io });
  assert.equal(raced, true);
  assert.deepEqual(JSON.parse(await fs.readFile(join(directory, 'identifiers.json'), 'utf8')), { '/tile': uri });
});

test('a lock contender never removes the lock it did not acquire', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tile-identifiers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const lock = join(directory, 'identifiers.lock');
  await fs.mkdir(lock);
  await assert.rejects(saveIdentifier('/tile', uri, { directory, timeoutMs: 0 }), /failed to save identifier/);
  assert.equal((await fs.stat(lock)).isDirectory(), true);
});

test('concurrent identifier saves retain both updates', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'tile-identifiers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let release;
  let entered;
  const blocked = new Promise(resolve => { release = resolve; });
  const inside = new Promise(resolve => { entered = resolve; });
  const io = { ...fs, async readFile(...args) { entered(); await blocked; return fs.readFile(...args); } };
  const first = saveIdentifier('/first', 'at://first', { directory, io });
  await inside;
  const second = saveIdentifier('/second', 'at://second', { directory });
  release();
  await Promise.all([first, second]);
  assert.deepEqual(JSON.parse(await fs.readFile(join(directory, 'identifiers.json'), 'utf8')), { '/first': 'at://first', '/second': 'at://second' });
});

test('real TilePublisher verifies blobs and read-back before awaited persistence', async t => {
  const f = await fixture(t);
  assert.equal(await publishWithAgent(f.options), uri);
  assert.equal(f.uploads, 2);
  assert.deepEqual(f.events, ['read', 'put', 'read', 'saved']);
});

test('SDK BlobRef read-back matches the plain JSON record before persistence', async t => {
  const f = await fixture(t, 'sdk-blobs');
  assert.equal(await publishWithAgent(f.options), uri);
  assert.deepEqual(f.events, ['read', 'put', 'read', 'saved']);
});

for (const mode of ['exists', 'bad-blob', 'ambiguous', 'mismatch']) {
  test(`real TilePublisher stops safely: ${mode}`, async t => {
    const f = await fixture(t, mode);
    await assert.rejects(publishWithAgent(f.options), error => {
      assert.ok(!error.message.includes('secret'));
      if (mode === 'ambiguous' || mode === 'mismatch') {
        assert.ok(error.message.includes(uri));
        assert.match(error.message, /same key before any retry/);
      }
      return true;
    });
    assert.ok(!f.events.includes('saved'));
    if (mode === 'exists') assert.equal(f.uploads, 0);
    if (mode === 'bad-blob') { assert.equal(f.uploads, 1); assert.ok(!f.events.includes('put')); }
  });
}

test('identifier persistence failure reports verified record and same-key recovery', async t => {
  const f = await fixture(t);
  f.options.saveIdentifier = async () => { throw new Error('secret filesystem diagnostic'); };
  await assert.rejects(publishWithAgent(f.options), error => {
    assert.match(error.message, /^record verified but identifier save failed/);
    assert.ok(error.message.includes(uri));
    assert.ok(!error.message.includes('secret'));
    return true;
  });
  assert.deepEqual(f.events, ['read', 'put', 'read']);
});

test('explicit expected CID updates the same key, verifies read-back, and saves its identifier', async t => {
  const f = await fixture(t, 'success', true);
  assert.equal(await publishWithAgent(f.options), uri);
  assert.equal(f.uploads, 2);
  assert.deepEqual(f.events, ['read', 'put', 'read', 'saved']);
});

for (const mode of ['missing', 'wrong-cid', 'wrong-uri', 'wrong-type', 'unsuccessful', 'read-error']) {
  test(`update preflight stops before upload: ${mode}`, async t => {
    const f = await fixture(t, mode, true);
    await assert.rejects(publishWithAgent(f.options), /publication stopped before record write/);
    assert.equal(f.uploads, 0);
    assert.deepEqual(f.events, ['read']);
  });
}

for (const mode of ['conflict', 'ambiguous', 'mismatch', 'bad-blob']) {
  test(`update stops without retry or identifier persistence: ${mode}`, async t => {
    const f = await fixture(t, mode, true);
    await assert.rejects(publishWithAgent(f.options), error => {
      assert.ok(!error.message.includes('secret'));
      if (mode !== 'bad-blob') {
        assert.match(error.message, /same key before any retry/);
        assert.ok(error.message.includes(uri));
      }
      return true;
    });
    assert.ok(!f.events.includes('saved'));
    assert.equal(f.events.filter(event => event === 'put').length, mode === 'bad-blob' ? 0 : 1);
    if (mode === 'conflict') assert.deepEqual(f.events, ['read', 'put']);
    if (mode === 'bad-blob') assert.equal(f.uploads, 1);
  });
}

for (const expectedRecordCid of ['', null, 'not-a-cid', 'bafkreigh2akiscaildcw4534y6szmtmmcgifofmzjz7ktnt5r6nmhfc6tq']) {
  test(`invalid expected CID stops before transport: ${String(expectedRecordCid)}`, async t => {
    const f = await fixture(t);
    await assert.rejects(publishWithAgent({ ...f.options, expectedRecordCid }), /canonical DAG-CBOR SHA-256 record CID/);
    assert.equal(f.uploads, 0);
    assert.deepEqual(f.events, []);
  });
}

test('invalid DID and TID stop before any transport operation', async () => {
  const agent = { assertDid: did };
  await assert.rejects(publishWithAgent({ agent, did: 'did:plc:wrong', tid }), /DID/);
  await assert.rejects(publishWithAgent({ agent, did, tid: 'new-key' }), /TID/);
});
