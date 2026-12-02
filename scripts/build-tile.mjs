// pattern: Mixed (unavoidable)
// CLI orchestration includes validation exercised through injected dependencies.
// Builds dist-tile/ from tile-src/ plus pinned, hash-verified upstream files.
// Abort on any checksum mismatch; there is no CDN fallback.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildGuestImage } from './build-guest-image.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const PART_LIMIT = 4.5 * 1024 * 1024;
export const TOTAL_LIMIT = 25 * 1024 * 1024;

export function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

export async function filesBelow(directory, prefix = '') {
  const paths = [];
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) paths.push(...await filesBelow(directory, path));
    else if (entry.isFile()) paths.push(path);
    else throw new Error(`unsupported file type: ${path}`);
  }
  return paths.sort();
}

function integrityMatches(bytes, integrity) {
  if (!integrity?.startsWith('sha512-')) return false;
  return createHash('sha512').update(bytes).digest('base64') === integrity.slice('sha512-'.length);
}

// Download-or-load a pinned source artifact, then verify size, SHA-256, and
// (for npm tarballs) the registry integrity header. The .cache copy is
// re-verified on every build; a mismatch aborts the build. Downloads land in
// a unique temporary file and rename into place, so concurrent readers never
// see a partial cache entry. Returns BOTH the verified bytes and the cache
// path: callers must consume the bytes (or extract from a private copy of
// them), never re-read the mutable cache path.
async function pinnedBytes(source, cacheName, label) {
  const archive = join(ROOT, '.cache', cacheName);
  await mkdir(dirname(archive), { recursive: true });
  let bytes;
  try {
    bytes = await readFile(archive);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`${label} download returned ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    const temp = `${archive}.${randomUUID()}.tmp`;
    await writeFile(temp, bytes);
    await rename(temp, archive);
  }
  if (bytes.length !== source.size || sha256(bytes) !== source.sha256) {
    throw new Error(`${label} checksum mismatch`);
  }
  if (source.integrity !== undefined && !integrityMatches(bytes, source.integrity)) {
    throw new Error(`${label} integrity mismatch`);
  }
  return { archive, bytes };
}

function extractTar(archive, staging, prefix) {
  const members = execFileSync('tar', ['-tzf', archive], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim().split('\n');
  if (members.some((name) => !name.startsWith(prefix) || name.split('/').includes('..'))) {
    throw new Error('unsafe archive member');
  }
  execFileSync('mkdir', ['-p', staging], { stdio: 'ignore' });
  execFileSync('tar', ['-xzf', archive, '-C', staging], { stdio: ['ignore', 'ignore', 'ignore'] });
  return join(staging, prefix);
}

// Emit the split kernel: parts no larger than the 4.5 MiB per-resource PDS
// cap plus a parts.json index the worker reassembles and SHA-256-verifies.
async function writeSplitKernel(target, bytes, pins) {
  const paths = [];
  for (let offset = 0, number = 0; offset < bytes.length; offset += PART_LIMIT, number++) {
    const path = `/unkernel/parts/unkernel.wasm/unkernel.wasm.${String(number).padStart(3, '0')}.part`;
    await mkdir(dirname(join(target, path)), { recursive: true });
    await writeFile(join(target, path), bytes.subarray(offset, offset + PART_LIMIT));
    paths.push(path);
  }
  const index = {
    '/unkernel/unkernel.wasm': {
      size: bytes.length,
      sha256: pins.unkernel.files['dist/unkernel.wasm'].sha256,
      parts: paths,
    },
  };
  await writeFile(join(target, 'unkernel/parts.json'), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

const SOURCE_CODE_NOTICE = `webtil-linux tile: source access notice
========================================

This tile distributes, entirely inside the tile:
- the unkernel WebAssembly kernel (dist/unkernel.wasm, unmodified from the
  pinned npm package) — GPL-2.0-only for the kernel bundle (Linux, BusyBox,
  kwemu), MIT for the SDK files (dist/web.mjs, dist/_chunks/core.mjs);
- the Alpine Linux guest image distros/alpine.erofs, built in this
  repository from Alpine's pinned aarch64 minirootfs and the unkernel
  project's guest overlay and sources (GPL-2.0-only kernel components and
  Alpine packages inside), with dfrotz added (GPL-2.0-or-later, built from
  the pinned frotz source) and the Zork I story file (Activision's free
  download; its EULA ships verbatim at licenses/zork1-EULA.txt);
- @xterm/xterm and @xterm/addon-fit (MIT), vendored under vendor/xterm/.

The complete corresponding source for every GPL-licensed component in this
tile — the Linux kernel source tarball, the unkernel port patches and build
scripts, BusyBox plus Alpine's packaging for the pinned binary, and the
source of every GPL package the guest image ships — is published as a
release asset bundle at:

https://github.com/scarnecchia/webtil-linux/releases/tag/corresponding-source-v1

SOURCE-MANIFEST.md in the repository maps each distributed component to its
included artifact, hash, provenance URL, and build or install instructions.
This written offer is valid for all versions of this tile and does not
expire.
`;

// Compose the repo-root SOURCE-MANIFEST.md deterministically from pins.json,
// the upstream THIRD-PARTY inventory, the pinned guest package fixture, and
// (once Phase 6b pins them) the corresponding-source release artifacts.
async function writeSourceManifest(pins, thirdPartyText) {
  const lines = [];
  lines.push('# SOURCE-MANIFEST');
  lines.push('');
  lines.push('Component map for everything the tile distributes: what it is, its');
  lines.push('pinned provenance, and where its corresponding source is delivered.');
  lines.push('Generated inputs: scripts/pins.json, the upstream THIRD-PARTY inventory,');
  lines.push('fixtures/guest-packages.json (pinned from a booted guest), and');
  lines.push('scripts/source-release.json (the corresponding-source release assets).');
  lines.push('');
  lines.push('## Vendored components (byte-verified into dist-tile/)');
  lines.push('');
  lines.push('| Component | License | Provenance | Vendored files | Verification |');
  lines.push('| --- | --- | --- | --- | --- |');
  const k = pins.unkernel;
  lines.push(`| unkernel SDK | MIT | npm ${k.name ?? 'unkernel'}@${k.version} (${k.url}) | /unkernel/web.mjs, /unkernel/_chunks/core.mjs | sha256 ${k.files['dist/web.mjs'].sha256.slice(0, 16)}… + per-file pins |`);
  lines.push(`| unkernel kernel bundle | GPL-2.0-only (bundle) | npm unkernel@${k.version} (${k.url}) | /unkernel/parts/unkernel.wasm.*.part (reassembled) | sha256 ${k.files['dist/unkernel.wasm'].sha256} |`);
  lines.push(`| Alpine guest image | Alpine packages (see guest inventory); dfrotz GPL-2.0-or-later; Zork I per its EULA notice | built by ${pins.distro.builder} (${pins.distro.upstreamRecipe}) | /distros/alpine.erofs | sha256 ${pins.distro.sha256} |`);
  const x = pins.xterm;
  lines.push(`| ${x.name} | MIT | npm ${x.name}@${x.version} (${x.url}) | /vendor/xterm/xterm.mjs, /vendor/xterm/xterm.css | sha256 ${x.files['lib/xterm.mjs'].sha256.slice(0, 16)}… |`);
  const a = pins.addonFit;
  lines.push(`| ${a.name} | MIT | npm ${a.name}@${a.version} (${a.url}) | /vendor/xterm/addon-fit.mjs | sha256 ${a.files['lib/addon-fit.mjs'].sha256.slice(0, 16)}… |`);
  const g = pins.distro.games;
  lines.push(`| dfrotz (frotz ${pins.frotz.version}, dumb interface, sound disabled) | GPL-2.0-or-later | built from the pinned frotz source (${pins.frotz.url}) | /distros/alpine.erofs (in-image /usr/bin/dfrotz) | sha256 ${g.dfrotz.sha256} |`);
  lines.push(`| Zork I story file (DATA/ZORK1.DAT) | Activision EULA (verbatim at licenses/zork1-EULA.txt) | ${g.zork1.url} | /distros/alpine.erofs (in-image /usr/games/zork1.z3) | sha256 ${g.zork1.dataSha256} |`);
  lines.push('');
  lines.push('## Upstream components of the kernel bundle (from the pinned THIRD-PARTY inventory)');
  lines.push('');
  lines.push('The kernel bundle is the unmodified `dist/unkernel.wasm` from the pinned');
  lines.push('npm package. Its upstream third-party inventory, verbatim:');
  lines.push('');
  lines.push('```markdown');
  lines.push(thirdPartyText.trimEnd());
  lines.push('```');
  lines.push('');
  const fixturePath = join(ROOT, 'fixtures/guest-packages.json');
  lines.push('## Guest packages shipped in the distro image');
  lines.push('');
  let fixture = null;
  try {
    fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    lines.push('PENDING: fixtures/guest-packages.json is not pinned yet.');
    lines.push('');
  }
  if (fixture) {
    lines.push(`Pinned from a booted guest (${fixture.capturedAt}, ${fixture.image}): ${fixture.packages.length} packages.`);
    lines.push('License source delivery: every GPL-licensed package below is delivered');
    lines.push('as source in the corresponding-source release (see next section).');
    lines.push('');
    lines.push('| Package | Version | License |');
    lines.push('| --- | --- | --- |');
    for (const pkg of fixture.packages) {
      lines.push(`| ${pkg.name} | ${pkg.version} | ${pkg.license ?? 'unknown'} |`);
    }
    lines.push('');
  }
  lines.push('## Corresponding-source release (GPL compliance)');
  lines.push('');
  const releasePath = join(ROOT, 'scripts/source-release.json');
  let release = null;
  try {
    release = JSON.parse(await readFile(releasePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    lines.push('PENDING: scripts/source-release.json is not pinned yet.');
    lines.push('Publication is blocked until the release exists and this section lists');
    lines.push('each asset with its verified hash (test/compliance.test.mjs enforces it).');
    lines.push('');
  }
  if (release) {
    lines.push(`Release URL: ${release.url}`);
    lines.push('');
    lines.push('| Asset | Component | sha256 | Bytes | Build/install |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const asset of release.assets) {
      lines.push(`| ${asset.file} | ${asset.component} | ${asset.sha256} | ${asset.size} | ${asset.build} |`);
    }
    lines.push('');
  }
  lines.push('## Build provenance');
  lines.push('');
  lines.push('- `dist/unkernel.wasm`: unmodified `dist/unkernel.wasm` from the pinned npm tarball (split for delivery; bytes otherwise untouched).');
  lines.push('- `distros/alpine.erofs`: built deterministically by scripts/build-guest-image.mjs from the pinned Alpine minirootfs, the unkernel source archive (its guest overlay, glimmer and README recipe), the pinned doas packages, a cross-built dfrotz, and the pinned Zork I story file; fixed UUID and epoch, verified by fsck.erofs and an extraction diff, byte-identical across rebuilds (check-tile.mjs --repro).');
  lines.push('- Tile app files (tile-src/): this repository, BSD-0-style permissive intent, credited in README.md.');
  lines.push('');
  const target = join(ROOT, 'SOURCE-MANIFEST.md');
  await writeFile(target, `${lines.join('\n')}\n`);
  return target;
}

async function readGuestFixture() {
  try {
    return JSON.parse(await readFile(join(ROOT, 'fixtures/guest-packages.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function buildTile(output = join(ROOT, 'dist-tile')) {
  const pins = JSON.parse(await readFile(join(ROOT, 'scripts/pins.json'), 'utf8'));
  const sources = [
    ['unkernel', pins.unkernel, `unkernel-${pins.unkernel.version}.tgz`],
    ['xterm', pins.xterm, `xterm-${pins.xterm.version}.tgz`],
    ['addonFit', pins.addonFit, `addon-fit-${pins.addonFit.version}.tgz`],
    ['frotz', pins.frotz, `frotz-${pins.frotz.version}.tar.gz`],
    ['zork1', pins.distro.games.zork1, 'zork1.zip'],
  ];
  const archives = {};
  for (const [key, source, cacheName] of sources) {
    if (source === undefined || source === null) throw new Error(`missing pin: ${key}`);
    archives[key] = await pinnedBytes(source, cacheName, `${source.name ?? key} tarball`);
  }
  const staging = await mkdtemp(join(tmpdir(), 'webtil-linux-build-'));
  try {
    // Extract from private copies of the verified bytes so a concurrent cache
    // replacement can never swap content between validation and extraction.
    const privateArchives = {};
    for (const [key, pinned] of Object.entries(archives)) {
      const privatePath = join(staging, `${key}.tgz`);
      await writeFile(privatePath, pinned.bytes);
      privateArchives[key] = privatePath;
    }
    const extracted = {
      unkernel: extractTar(privateArchives.unkernel, staging, 'package/'),
      xterm: extractTar(privateArchives.xterm, join(staging, 'xterm'), 'package/'),
      addonFit: extractTar(privateArchives.addonFit, join(staging, 'addon-fit'), 'package/'),
    };
    // Per-file verification of exactly the files this build vendors.
    for (const [key, source] of [['unkernel', pins.unkernel], ['xterm', pins.xterm], ['addonFit', pins.addonFit]]) {
      if (!Object.keys(source.files).length) throw new Error(`${key} per-file pins are empty`);
      for (const [name, expected] of Object.entries(source.files)) {
        if (name.startsWith('/') || name.split('/').includes('..')) throw new Error(`unsafe pinned path: ${name}`);
        const file = await readFile(join(extracted[key], name));
        if (file.length !== expected.size || sha256(file) !== expected.sha256) {
          throw new Error(`pinned file checksum mismatch: ${key}/${name}`);
        }
      }
    }
    // The guest image is rebuilt (or cache-verified) by its deterministic
    // builder, which aborts unless the bytes match pins.distro. The builder
    // returns the verified bytes, so nothing re-reads the shared output path.
    const distroBytes = (await buildGuestImage()).bytes;

    const target = resolve(output);
    if (target === ROOT || !target.startsWith(`${ROOT}/`)) throw new Error('output must be a child of the project directory');
    // Output is always rebuilt cleanly; no stale oversized originals survive.
    await rm(target, { recursive: true, force: true });
    await cp(join(ROOT, 'tile-src'), target, { recursive: true });

    await mkdir(join(target, 'unkernel/_chunks'), { recursive: true });
    await copyFile(join(extracted.unkernel, 'dist/web.mjs'), join(target, 'unkernel/web.mjs'));
    await copyFile(join(extracted.unkernel, 'dist/_chunks/core.mjs'), join(target, 'unkernel/_chunks/core.mjs'));
    await writeSplitKernel(target, await readFile(join(extracted.unkernel, 'dist/unkernel.wasm')), pins);

    await mkdir(join(target, 'distros'), { recursive: true });
    await writeFile(join(target, 'distros/alpine.erofs'), distroBytes);
    // Runtime integrity metadata: the worker re-verifies the fetched image's
    // SHA-256 against this index before booting.
    await writeFile(join(target, 'distros/index.json'), `${JSON.stringify({
      size: pins.distro.size,
      sha256: pins.distro.sha256,
    }, null, 2)}\n`);

    await mkdir(join(target, 'vendor/xterm'), { recursive: true });
    await copyFile(join(extracted.xterm, 'lib/xterm.mjs'), join(target, 'vendor/xterm/xterm.mjs'));
    await copyFile(join(extracted.xterm, 'css/xterm.css'), join(target, 'vendor/xterm/xterm.css'));
    await copyFile(join(extracted.addonFit, 'lib/addon-fit.mjs'), join(target, 'vendor/xterm/addon-fit.mjs'));

    await mkdir(join(target, 'licenses'), { recursive: true });
    await copyFile(join(extracted.unkernel, 'LICENSE'), join(target, 'licenses/unkernel-kernel-GPL-2.0.txt'));
    await copyFile(join(extracted.unkernel, 'LICENSE-MIT'), join(target, 'licenses/unkernel-sdk-MIT.txt'));
    await copyFile(join(extracted.unkernel, 'THIRD-PARTY.md'), join(target, 'licenses/THIRD-PARTY.md'));
    await copyFile(join(extracted.xterm, 'LICENSE'), join(target, 'licenses/xterm-MIT.txt'));
    await copyFile(join(extracted.addonFit, 'LICENSE'), join(target, 'licenses/addon-fit-MIT.txt'));
    // dfrotz carries frotz's GPL-2.0 text; Zork I ships Activision's
    // verbatim README (the EULA the free download came with) plus a
    // provenance header naming the pinned zip.
    const frotzCopying = execFileSync('tar', ['-xOzf', privateArchives.frotz, `frotz-${pins.frotz.version}/COPYING`], { maxBuffer: 1024 * 1024 });
    await writeFile(join(target, 'licenses/dfrotz-GPL-2.0.txt'), frotzCopying);
    const zorkReadme = execFileSync('unzip', ['-p', privateArchives.zork1, 'README.TXT'], { maxBuffer: 1024 * 1024 });
    await writeFile(join(target, 'licenses/zork1-EULA.txt'), Buffer.concat([
      Buffer.from(`Zork I story file provenance: ${pins.distro.games.zork1.url}\nzip sha256 ${pins.distro.games.zork1.sha256}; the zip's README.TXT follows, verbatim:\n\n`),
      zorkReadme,
    ]));
    await writeFile(join(target, 'licenses/SOURCE-CODE.txt'), SOURCE_CODE_NOTICE);

    const manifest = {
      name: 'Linux in a tile',
      description: 'Boot real Alpine Linux on the unkernel WebAssembly kernel entirely inside this tile, with an interactive shell. Credits: unkernel (MIT, kernel GPL-2.0-only) and Alpine Linux.',
      sizing: { width: 720, height: 440, fit: 'height' },
      categories: ['tools', 'science'],
    };
    const resourceFiles = await filesBelow(target);
    manifest.resources = Object.fromEntries(resourceFiles.map((path) => [path === 'index.html' ? '/' : `/${path}`, {}]));
    await writeFile(join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    let total = 0;
    const resources = await filesBelow(target);
    for (const path of resources) {
      const size = (await stat(join(target, path))).size;
      if (size > PART_LIMIT) throw new Error(`resource exceeds 4.5 MiB: ${path}`);
      total += size;
    }
    if (total > TOTAL_LIMIT) throw new Error(`tile exceeds 25 MiB: ${total} bytes`);
    const fixture = await readGuestFixture();
    console.log(`built ${target}: ${resources.length} resources, ${total} bytes (${(total / 1024 ** 2).toFixed(2)} MiB)${fixture ? `, guest fixture pinned (${fixture.packages.length} packages)` : ', guest fixture not pinned yet'}`);
    const manifestPath = await writeSourceManifest(pins, await readFile(join(extracted.unkernel, 'THIRD-PARTY.md'), 'utf8'));
    console.log(`wrote ${manifestPath}`);
    return target;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildTile().catch((error) => { console.error(`build failed: ${error.message}`); process.exitCode = 1; });
}
