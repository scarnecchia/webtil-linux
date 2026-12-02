#!/usr/bin/env node
// pattern: Mixed (unavoidable)
// CLI orchestration includes validation exercised through injected dependencies.
// Adapted from the proven webtilR post helper; the record shape and every
// boundary are unchanged, only the default post text differs.
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { encode } from '@atcute/cbor';
import { create, CODEC_DCBOR, CODEC_RAW, fromString, toString } from '@atcute/cid';

const HANDLE = 'scarnecchia.net';
const DID = 'did:plc:uyqnubfj3qlho6psy6uvvt6u';
const PDS = 'https://shiitake.us-east.host.bsky.network';
const COLLECTION = 'app.bsky.feed.post';

const HELP = `Usage: node scripts/post-tile.mjs --tile-uri at://<did>/ing.dasl.masl/<key> --rkey <post-TID> [--text <text>] [--publish --blastile-passed]

Default: public tile verification and JSON preview only. No login or writes.
--rkey must be a chosen 13-character TID. Reuse it to check an uncertain write.
--publish requires --blastile-passed and an identity-bound stored atile login.
Run atile login scarnecchia.net interactively first if no bound login is stored.
--verify-only checks an existing post at --rkey without login or writes.
Never supply a password as an argument. This script does not save sessions.
`;

async function getRecord(collection, rkey, fetchImpl) {
  const url = new URL('/xrpc/com.atproto.repo.getRecord', PDS);
  url.search = new URLSearchParams({ repo: DID, collection, rkey });
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`record read failed: HTTP ${response.status}`);
  return response.json();
}

async function storedSession(dependencies) {
  try {
    const getLogin = dependencies.getLogin ?? (await import('@dasl/atile/dist/credentials.js')).getLogin;
    const login = await getLogin(HANDLE);
    assert(login && typeof login.password === 'string' && login.password.length > 0
      && login.did === DID && login.pds === PDS);
    const openSession = dependencies.openSession ?? (await import('@dasl/atile/dist/login.js')).openSession;
    const session = await openSession(HANDLE, login.password, login);
    assert(session.did === DID && session.pds === PDS
      && session.agent.session?.did === DID && session.agent.session?.handle === HANDLE);
    return session.agent;
  } catch {
    throw new Error(`stored atile login failed or does not match the expected author and PDS. Run atile login ${HANDLE} interactively and retry. No post write was attempted`);
  }
}

export async function main(args = process.argv.slice(2), dependencies = {}) {
  const { values } = parseArgs({ args, options: {
    'tile-uri': { type: 'string' }, rkey: { type: 'string' }, text: { type: 'string' },
    publish: { type: 'boolean', default: false },
    'blastile-passed': { type: 'boolean', default: false },
    'verify-only': { type: 'boolean', default: false }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(HELP); return; }
  assert(!values.publish || values['blastile-passed'], 'complete the Blastile gate before using --publish --blastile-passed');
  assert(!(values.publish && values['verify-only']), '--publish and --verify-only are mutually exclusive');
  assert(values['tile-uri']?.startsWith(`at://${DID}/ing.dasl.masl/`), 'tile URI must belong to the expected account and ing.dasl.masl collection');
  const tileKey = values['tile-uri'].split('/').at(-1);
  assert(/^[a-zA-Z0-9._~:-]{1,512}$/u.test(tileKey) && !['.', '..'].includes(tileKey), 'invalid tile record key');
  assert(/^[234567abcdefghij][234567abcdefghijklmnopqrstuvwxyz]{12}$/u.test(values.rkey ?? ''), 'supply a valid 13-character post TID with --rkey');
  const text = values.text ?? 'Real Linux in a web tile: boot Alpine on the unkernel kernel and use an interactive shell entirely inside the post.';
  assert(text.trim(), 'post text must not be empty');
  assert([...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length <= 300 && Buffer.byteLength(text) <= 3000, 'post text exceeds the Bluesky limit');

  const fetchImpl = dependencies.fetch ?? fetch;
  const tileResponse = await getRecord('ing.dasl.masl', tileKey, fetchImpl);
  const record = tileResponse.value;
  assert(tileResponse.uri === values['tile-uri'], 'tile read returned an unexpected URI');
  assert(record?.$type === 'ing.dasl.masl' && typeof record.cid === 'string', 'tile record lacks its manifest CID');
  assert(fromString(record.cid).codec === CODEC_DCBOR, 'manifest CID must use DAG-CBOR');
  assert(record.tile && typeof record.tile.name === 'string' && record.tile.name.trim(), 'tile manifest lacks a name');
  assert(typeof record.tile.description === 'string', 'tile manifest lacks a description');
  const resources = record.tile.resources;
  assert(resources && Object.keys(resources).length && resources['/']?.['content-type']?.split(';')[0] === 'text/html', 'tile root must serve text/html');
  for (const [path, resource] of Object.entries(resources)) {
    assert(path.startsWith('/'), 'tile resource paths must be absolute');
    const src = resource?.src;
    assert(src?.$type === 'blob' && typeof src.mimeType === 'string' && typeof src.ref?.$link === 'string', `invalid resource blob: ${path}`);
    // Arbitrary published records may use the PDS 5 MiB cap, above our 4.5 MiB publishing limit.
    assert(Number.isSafeInteger(src.size) && src.size >= 0 && src.size <= 5 * 1024 * 1024, `resource exceeds the 5 MiB cap or has an invalid size: ${path}`);
    assert(fromString(src.ref.$link).codec === CODEC_RAW, `resource CID must use the raw codec: ${path}`);
  }
  assert(toString(await create(CODEC_DCBOR, encode(record.tile))) === record.cid, 'manifest CID does not match the encoded tile');

  const postUri = `at://${DID}/${COLLECTION}/${values.rkey}`;
  const external = {
    uri: `https://tiles.mu.social/profile/${HANDLE}/post/${values.rkey}`,
    title: record.tile.name, description: record.tile.description,
    tile: { cid: record.cid, uri: values['tile-uri'] },
  };
  const post = { $type: COLLECTION, text, createdAt: new Date().toISOString(),
    embed: { $type: 'app.bsky.embed.external', external }, langs: ['en'] };
  console.log(JSON.stringify({ mode: values.publish ? 'publish' : values['verify-only'] ? 'verify-only' : 'preview',
    postUri, postUrl: `https://bsky.app/profile/${HANDLE}/post/${values.rkey}`,
    muUrl: `https://mu.social/profile/${HANDLE}/post/${values.rkey}`,
    tileUrl: `https://appmosphe.re/@${HANDLE}/${tileKey}`, record: post }, null, 2));
  if (!values.publish && !values['verify-only']) return;

  if (values.publish) {
    const agent = await storedSession(dependencies);
    // createRecord refuses an occupied key. Never overwrite or retry an uncertain write automatically.
    console.log(`Creating ${postUri}. If the response fails, use --verify-only before another write.`);
    try {
      const result = await agent.com.atproto.repo.createRecord({ repo: DID, collection: COLLECTION, rkey: values.rkey, record: post });
      assert(result.data.uri === postUri, 'write returned an unexpected URI');
    } catch {
      throw new Error(`post creation failed or its result is uncertain. Inspect ${postUri} with --verify-only before retrying`);
    }
  }
  let saved;
  try {
    saved = await getRecord(COLLECTION, values.rkey, fetchImpl);
  } catch (error) {
    if (values.publish) {
      // The write may have succeeded even when this read failed; the record is
      // public and keyed, so recovery is a read-back, never another write.
      throw new Error(`post read-back failed after the write attempt. Inspect ${postUri} with --verify-only before retrying`);
    }
    throw error;
  }
  assert(saved.uri === postUri && saved.value?.$type === COLLECTION, 'post read returned an unexpected record');
  assert(saved.value.embed?.$type === 'app.bsky.embed.external', 'post is missing the external embed');
  assert.deepEqual(saved.value.embed.external, external, 'post external embed does not match the verified tile');
  assert(saved.value.text === text, 'post text does not match');
  console.log('Post record verified. Manual mu.social inline rendering remains required.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // Login and write errors are replaced above so credentials and session tokens stay out of logs.
    console.error(`failed to prepare or verify tile post: ${error.message}`);
    process.exitCode = 1;
  });
}
