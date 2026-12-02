import test from 'node:test';
import assert from 'node:assert/strict';
import { encode } from '@atcute/cbor';
import { create, CODEC_DCBOR, CODEC_RAW, toString } from '@atcute/cid';
import { main } from '../scripts/post-tile.mjs';

const handle = 'scarnecchia.net';
const did = 'did:plc:uyqnubfj3qlho6psy6uvvt6u';
const pds = 'https://shiitake.us-east.host.bsky.network';
const rkey = '3n3nl2mslmc2t';
const tileUri = `at://${did}/ing.dasl.masl/offline`;
const postUri = `at://${did}/app.bsky.feed.post/${rkey}`;
const args = ['--tile-uri', tileUri, '--rkey', rkey];
const publish = [...args, '--publish', '--blastile-passed'];
const secret = 'offline-secret-never-print';
const defaultText = 'Real Linux in a web tile: boot Alpine on the unkernel kernel and use an interactive shell entirely inside the post.';

async function fixture(t) {
  const logs = [];
  t.mock.method(console, 'log', (...items) => logs.push(items.join(' ')));
  t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected live request'); });
  const tile = { name: 'Offline tile', description: 'Fixture', resources: {
    '/': { 'content-type': 'text/html', src: { $type: 'blob', mimeType: 'text/html', size: 1,
      ref: { $link: toString(await create(CODEC_RAW, new Uint8Array([0]))) } } },
  } };
  const tileRecord = { $type: 'ing.dasl.masl', tile, cid: toString(await create(CODEC_DCBOR, encode(tile))) };
  const login = { password: secret, did, pds };
  const calls = [];
  let saved;
  const agent = { session: { did, handle }, com: { atproto: { repo: {
    async createRecord(input) {
      calls.push('write');
      assert.equal(input.repo, did);
      assert.equal(input.collection, 'app.bsky.feed.post');
      assert.equal(input.rkey, rkey);
      saved = structuredClone(input.record);
      return { data: { uri: postUri } };
    },
  } } } };
  const session = { agent, did, pds };
  const dependencies = {
    async fetch(url) {
      calls.push('read');
      assert.equal(url.origin, pds);
      assert.equal(url.searchParams.get('repo'), did);
      const isTile = url.searchParams.get('collection') === 'ing.dasl.masl';
      return { ok: true, async json() { return isTile
        ? { uri: tileUri, value: tileRecord }
        : { uri: postUri, value: saved ?? {
          $type: 'app.bsky.feed.post',
          text: defaultText,
          embed: { $type: 'app.bsky.embed.external', external: {
            uri: `https://tiles.mu.social/profile/${handle}/post/${rkey}`,
            title: tile.name, description: tile.description, tile: { uri: tileUri, cid: tileRecord.cid },
          } },
        } }; } };
    },
    async getLogin(identifier) { calls.push('credentials'); assert.equal(identifier, handle); return login; },
    async openSession(identifier, password, stored) {
      calls.push('session');
      assert.equal(identifier, handle);
      assert.equal(password, secret);
      assert.equal(stored, login);
      return session;
    },
  };
  t.after(() => assert.ok(!logs.join('\n').includes(secret)));
  return { dependencies, calls, login, session, tileRecord, agent, logs };
}

test('publish reuses bound atile login, creates once, and verifies the public record', async t => {
  const f = await fixture(t);
  await main(publish, f.dependencies);
  assert.deepEqual(f.calls, ['read', 'credentials', 'session', 'write', 'read']);
  assert.match(f.logs.at(-1), /Post record verified.*Manual mu.social/);
});

for (const mode of ['preview', 'verify-only']) {
  test(`${mode} never reads credentials or opens a session`, async t => {
    const f = await fixture(t);
    await main(mode === 'preview' ? args : [...args, '--verify-only'], f.dependencies);
    assert.deepEqual(f.calls, mode === 'preview' ? ['read'] : ['read', 'read']);
  });
}

for (const mode of ['missing', 'legacy', 'empty-password', 'wrong-did', 'wrong-pds', 'keychain-error', 'session-error', 'session-did', 'session-pds', 'agent-did', 'agent-handle']) {
  test(`invalid stored authentication stops before write without leaking errors: ${mode}`, async t => {
    const f = await fixture(t);
    if (mode === 'missing') f.dependencies.getLogin = async () => false;
    if (mode === 'legacy') delete f.login.did;
    if (mode === 'empty-password') f.login.password = '';
    if (mode === 'wrong-did') f.login.did = 'did:plc:other';
    if (mode === 'wrong-pds') f.login.pds = 'https://other.invalid';
    if (mode === 'keychain-error') f.dependencies.getLogin = async () => { throw new Error(secret); };
    if (mode === 'session-error') f.dependencies.openSession = async () => { throw new Error(secret); };
    if (mode === 'session-did') f.session.did = 'did:plc:other';
    if (mode === 'session-pds') f.session.pds = 'https://other.invalid';
    if (mode === 'agent-did') f.agent.session.did = 'did:plc:other';
    if (mode === 'agent-handle') f.agent.session.handle = 'other.invalid';
    await assert.rejects(main(publish, f.dependencies), error => {
      assert.match(error.message, /atile login scarnecchia.net.*No post write was attempted/);
      assert.ok(!error.message.includes(secret));
      return true;
    });
    assert.ok(!f.calls.includes('write'));
    if (['missing', 'legacy', 'empty-password', 'wrong-did', 'wrong-pds', 'keychain-error'].includes(mode)) {
      assert.ok(!f.calls.includes('session'));
    }
  });
}

for (const mode of ['blastile', 'conflicting-modes', 'wrong-author', 'invalid-tid', 'empty-text', 'long-text']) {
  test(`input gate stops before transport or authentication: ${mode}`, async t => {
    const f = await fixture(t);
    const invalid = mode === 'blastile' ? [...args, '--publish']
      : mode === 'conflicting-modes' ? [...publish, '--verify-only']
      : mode === 'wrong-author' ? ['--tile-uri', tileUri.replace(did, 'did:plc:other'), '--rkey', rkey]
      : mode === 'invalid-tid' ? ['--tile-uri', tileUri, '--rkey', 'invalid']
      : [...publish, '--text', mode === 'empty-text' ? ' ' : 'a'.repeat(301)];
    await assert.rejects(main(invalid, f.dependencies));
    assert.deepEqual(f.calls, []);
  });
}

test('invalid tile CID stops before credential access', async t => {
  const f = await fixture(t);
  f.tileRecord.tile.name = 'Modified manifest';
  await assert.rejects(main(publish, f.dependencies), /manifest CID does not match/);
  assert.deepEqual(f.calls, ['read']);
});

test('uncertain write is not retried and errors do not expose secrets', async t => {
  const f = await fixture(t);
  f.agent.com.atproto.repo.createRecord = async () => { f.calls.push('write'); throw new Error(secret); };
  await assert.rejects(main(publish, f.dependencies), error => {
    assert.match(error.message, /uncertain.*--verify-only/);
    assert.ok(!error.message.includes(secret));
    return true;
  });
  assert.deepEqual(f.calls, ['read', 'credentials', 'session', 'write']);
});

test('post read-back mismatch cannot report verification success', async t => {
  const f = await fixture(t);
  const write = f.agent.com.atproto.repo.createRecord;
  f.agent.com.atproto.repo.createRecord = async input => write({ ...input, record: { ...input.record, text: 'different' } });
  await assert.rejects(main(publish, f.dependencies), /post text does not match/);
  assert.ok(!f.logs.some(line => line.startsWith('Post record verified')));
});

test('a read-back transport failure after a write carries same-key recovery guidance', async t => {
  const f = await fixture(t);
  const read = f.dependencies.fetch;
  let writes = 0;
  f.dependencies.fetch = async (url, init) => {
    await read(url, init);
    const isPost = url.searchParams.get('collection') === 'app.bsky.feed.post';
    if (isPost) throw new Error('network blackhole diagnostic');
    return read(url, init);
  };
  f.agent.com.atproto.repo.createRecord = async input => { writes += 1; return { data: { uri: postUri } }; };
  await assert.rejects(main(publish, f.dependencies), error => {
    assert.match(error.message, /read-back failed after the write attempt.*--verify-only/);
    assert.ok(error.message.includes(postUri));
    assert.ok(!error.message.includes('blackhole'));
    return true;
  });
  assert.equal(writes, 1);
  assert.ok(!f.logs.some(line => line.startsWith('Post record verified')));
});

test('preview embed carries the new tile record URI and manifest CID', async t => {
  const f = await fixture(t);
  await main(args, f.dependencies);
  const preview = JSON.parse(f.logs.filter((line) => line.startsWith('{')).at(-1));
  assert.equal(preview.record.embed.$type, 'app.bsky.embed.external');
  assert.equal(preview.record.embed.external.tile.uri, tileUri);
  assert.equal(preview.record.embed.external.tile.cid, f.tileRecord.cid);
  assert.equal(preview.tileUrl, 'https://appmosphe.re/@scarnecchia.net/offline');
});
