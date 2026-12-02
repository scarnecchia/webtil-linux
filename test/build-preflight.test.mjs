// AC.1 mechanics: the real generated dist-tile/ directory passes the real
// publisher's own offline validation (loadFromDirectory + validate), the
// manifest-inclusive 25 MiB aggregate holds, and every resource respects the
// 4.5 MiB PDS blob cap. Fully offline: publish() is never invoked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TilePublisher } from '@dasl/atile/dist/tile-at.js';
import { filesBelow, PART_LIMIT, TOTAL_LIMIT, ROOT, sha256 } from '../scripts/build-tile.mjs';

const dist = join(ROOT, 'dist-tile');

test('the real generated directory passes the real publisher validation', async () => {
  const publisher = new TilePublisher({ agent: { assertDid: 'unused-offline' }, tid: '3n3nl2mslmc2t' });
  await publisher.loadFromDirectory(dist);
  publisher.validate();
  const inventory = (await filesBelow(dist)).filter((path) => path !== 'manifest.json')
    .map((path) => path === 'index.html' ? '/' : `/${path}`).sort();
  const publisherResources = publisher.files.map((file) => file.resource).sort();
  assert.deepEqual(publisherResources, inventory);
  assert.equal(publisher.files.find((file) => file.size > PART_LIMIT), undefined);
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.json'), 'utf8'));
  assert.equal(manifest.sizing.width, 720);
  assert.equal(manifest.sizing.height, 440);
  const aggregate = publisher.files.reduce((sum, file) => sum + file.size, 0)
    + (await readFile(join(dist, 'manifest.json'))).length;
  assert.ok(aggregate <= TOTAL_LIMIT, `aggregate ${aggregate} must stay within the loader cap`);
});

test('build artifacts keep the pinned hashes through the built directory', async () => {
  const pins = JSON.parse(await readFile(join(ROOT, 'scripts/pins.json'), 'utf8'));
  const distro = await readFile(join(dist, 'distros/alpine.erofs'));
  assert.equal(sha256(distro), pins.distro.sha256);
  const index = JSON.parse(await readFile(join(dist, 'unkernel/parts.json'), 'utf8'));
  const parts = await Promise.all(index['/unkernel/unkernel.wasm'].parts.map((path) => readFile(join(dist, path.slice(1)))));
  assert.equal(sha256(Buffer.concat(parts)), pins.unkernel.files['dist/unkernel.wasm'].sha256);
});
