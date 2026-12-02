// AC.10: complete corresponding source is publicly delivered BEFORE
// publication. These checks enforce the source-release pins, the coverage of
// every GPL guest package, and public retrieval by download + hash; the
// publication procedure is gated on this suite passing. It stays red until
// scripts/source-release.json pins the release.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RELEASE_TAG = 'corresponding-source-v1';

test('the pinned guest inventory exists and identifies GPL components', async () => {
  const fixture = JSON.parse(await readFile(join(ROOT, 'fixtures/guest-packages.json'), 'utf8'));
  assert.ok(Array.isArray(fixture.packages) && fixture.packages.length > 0, 'guest packages pinned');
  for (const pkg of fixture.packages) {
    assert.ok(pkg.name && pkg.version, 'each package has a name and version');
  }
  const gpl = fixture.packages.filter((pkg) => /GPL/i.test(pkg.license ?? ''));
  assert.ok(gpl.length > 0, 'the inventory names GPL-licensed components');
  const busybox = fixture.packages.find((pkg) => pkg.name === 'busybox');
  assert.ok(busybox, 'busybox is in the guest');
  assert.match(busybox.version, /^1\.37\.0/, 'busybox matches the upstream THIRD-PARTY pin (1.37.0)');
});

test('the tile ships license texts and a source-access notice', async () => {
  const notice = await readFile(join(ROOT, 'dist-tile/licenses/SOURCE-CODE.txt'), 'utf8');
  assert.match(notice, new RegExp(RELEASE_TAG), 'notice names the corresponding-source release');
  assert.match(notice, /complete corresponding source/i);
  const thirdParty = await readFile(join(ROOT, 'dist-tile/licenses/THIRD-PARTY.md'), 'utf8');
  assert.match(thirdParty, /GPL-2\.0/);
  await readFile(join(ROOT, 'dist-tile/licenses/unkernel-kernel-GPL-2.0.txt'));
  const manifest = await readFile(join(ROOT, 'SOURCE-MANIFEST.md'), 'utf8');
  assert.match(manifest, /SOURCE-MANIFEST|Component map/);
});

test('the manifest maps every GPL guest package to a component entry', async () => {
  const fixture = JSON.parse(await readFile(join(ROOT, 'fixtures/guest-packages.json'), 'utf8'));
  const manifest = await readFile(join(ROOT, 'SOURCE-MANIFEST.md'), 'utf8');
  assert.ok(!/PENDING: fixtures\/guest-packages\.json/.test(manifest), 'fixture section is filled');
  for (const pkg of fixture.packages) {
    assert.ok(manifest.includes(`| ${pkg.name} |`), `manifest lists ${pkg.name}`);
  }
});

test('the corresponding-source release is pinned, listed with hashes, and publicly retrievable', async (t) => {
  let release;
  try {
    release = JSON.parse(await readFile(join(ROOT, 'scripts/source-release.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      assert.fail('PENDING: scripts/source-release.json is not pinned yet; publication is blocked (AC.10)');
    }
    throw error;
  }
  assert.match(release.url, new RegExp(`${RELEASE_TAG}$`), 'release URL names the corresponding-source tag');
  assert.ok(Array.isArray(release.assets) && release.assets.length > 0, 'release lists assets');
  const covers = new Set();
  for (const asset of release.assets) {
    assert.ok(asset.file && asset.component, 'asset names its file and component');
    assert.match(asset.sha256, /^[a-f0-9]{64}$/, `asset sha256: ${asset.file}`);
    assert.ok(Number.isSafeInteger(asset.size) && asset.size > 0, `asset size: ${asset.file}`);
    assert.ok(asset.build && asset.build.length > 0, `asset build/install note: ${asset.file}`);
    assert.ok(!/^\s*https?:\/\//.test(asset.build), `build instructions are local content, not a URL-only pointer: ${asset.file}`);
    for (const name of asset.covers ?? []) covers.add(name);
  }
  const fixture = JSON.parse(await readFile(join(ROOT, 'fixtures/guest-packages.json'), 'utf8'));
  for (const pkg of fixture.packages.filter((candidate) => /GPL/i.test(candidate.license ?? ''))) {
    assert.ok(covers.has(pkg.name), `GPL package ${pkg.name} is covered by a release asset`);
  }
  assert.ok(covers.has('linux'), 'the Linux kernel source is covered');
  assert.ok(covers.has('busybox'), 'BusyBox source is covered');
  // Verify public retrieval of the ACTUAL assets: download, hash, compare.
  const base = release.url.replace(/\/releases\/tag\//, '/releases/download/');
  for (const asset of release.assets) {
    const response = await fetch(`${base}/${asset.file}`, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
    assert.equal(response.status, 200, `asset publicly retrievable: ${asset.file}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, asset.size, `asset size matches pin: ${asset.file}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, `asset hash matches pin: ${asset.file}`);
  }
});
