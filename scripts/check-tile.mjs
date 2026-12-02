// pattern: Imperative Shell
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTile, filesBelow, PART_LIMIT, TOTAL_LIMIT, ROOT, sha256 } from './build-tile.mjs';

export async function checkTile(directory = join(ROOT, 'dist-tile')) {
  const pins = JSON.parse(await readFile(join(ROOT, 'scripts/pins.json'), 'utf8'));
  // 1. Re-verify every cached source artifact against its pin.
  const archives = {
    unkernel: join(ROOT, '.cache', `unkernel-${pins.unkernel.version}.tgz`),
    xterm: join(ROOT, '.cache', `xterm-${pins.xterm.version}.tgz`),
    addonFit: join(ROOT, '.cache', `addon-fit-${pins.addonFit.version}.tgz`),
    distro: join(ROOT, '.cache', 'alpine.erofs'),
  };
  const sources = { unkernel: pins.unkernel, xterm: pins.xterm, addonFit: pins.addonFit, distro: pins.distro };
  const extractedBytes = {};
  for (const [key, archive] of Object.entries(archives)) {
    const source = sources[key];
    const bytes = await readFile(archive);
    assert.equal(bytes.length, source.size, `${key} archive size`);
    assert.equal(sha256(bytes), source.sha256, `${key} archive checksum`);
    if (source.integrity !== undefined) {
      assert.equal(createHash('sha512').update(bytes).digest('base64'), source.integrity.slice('sha512-'.length), `${key} integrity`);
    }
    if (key === 'distro') continue;
    // Derive the expected vendored bytes independently of the build.
    for (const [name, pin] of Object.entries(source.files)) {
      const member = execFileSync('tar', ['-xOzf', archive, `package/${name}`], {
        maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
      assert.equal(member.length, pin.size, `upstream ${name} size`);
      assert.equal(sha256(member), pin.sha256, `upstream ${name} checksum`);
      extractedBytes[name] = member;
    }
  }
  const upstreamThirdParty = execFileSync('tar', ['-xOzf', archives.unkernel, 'package/THIRD-PARTY.md'], {
    maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const upstreamLicense = execFileSync('tar', ['-xOzf', archives.unkernel, 'package/LICENSE'], {
    maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const upstreamLicenseMit = execFileSync('tar', ['-xOzf', archives.unkernel, 'package/LICENSE-MIT'], {
    maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });

  // 2. Derive the expected build inventory and verify every file in it.
  const expectedFiles = ['manifest.json'];
  const appFiles = await filesBelow(join(ROOT, 'tile-src'));
  for (const path of appFiles) {
    const bytes = await readFile(join(directory, path));
    assert.deepEqual(bytes, await readFile(join(ROOT, 'tile-src', path)), `app copy: ${path}`);
    expectedFiles.push(path);
  }
  const vendored = [
    ['unkernel/web.mjs', 'dist/web.mjs', pins.unkernel.files],
    ['unkernel/_chunks/core.mjs', 'dist/_chunks/core.mjs', pins.unkernel.files],
    ['vendor/xterm/xterm.mjs', 'lib/xterm.mjs', pins.xterm.files],
    ['vendor/xterm/xterm.css', 'css/xterm.css', pins.xterm.files],
    ['vendor/xterm/addon-fit.mjs', 'lib/addon-fit.mjs', pins.addonFit.files],
  ];
  for (const [path, pinName, pinsFor] of vendored) {
    const bytes = await readFile(join(directory, path));
    const pin = pinsFor[pinName];
    assert.equal(bytes.length, pin.size, `vendored size: ${path}`);
    assert.equal(sha256(bytes), pin.sha256, `vendored checksum: ${path}`);
    expectedFiles.push(path);
  }
  const distroBytes = await readFile(join(directory, 'distros/alpine.erofs'));
  assert.equal(distroBytes.length, pins.distro.size, 'distro size');
  assert.equal(sha256(distroBytes), pins.distro.sha256, 'distro checksum');
  expectedFiles.push('distros/alpine.erofs');
  const distroIndex = JSON.parse(await readFile(join(directory, 'distros/index.json'), 'utf8'));
  assert.deepEqual(distroIndex, { size: pins.distro.size, sha256: pins.distro.sha256 }, 'distro integrity index');
  expectedFiles.push('distros/index.json');

  const kernelPin = pins.unkernel.files['dist/unkernel.wasm'];
  const index = JSON.parse(await readFile(join(directory, 'unkernel/parts.json'), 'utf8'));
  assert.deepEqual(Object.keys(index).sort(), ['/unkernel/unkernel.wasm'], 'parts.json covers exactly the split originals');
  expectedFiles.push('unkernel/parts.json');
  const entry = index['/unkernel/unkernel.wasm'];
  assert.equal(entry.size, kernelPin.size, 'split size');
  assert.equal(entry.sha256, kernelPin.sha256, 'split checksum pin');
  assert.equal(entry.parts.length, Math.ceil(kernelPin.size / PART_LIMIT), 'part count');
  const chunks = [];
  for (let i = 0; i < entry.parts.length; i++) {
    const expected = `/unkernel/parts/unkernel.wasm/unkernel.wasm.${String(i).padStart(3, '0')}.part`;
    assert.equal(entry.parts[i], expected, `part order/path: ${i}`);
    const bytes = await readFile(join(directory, expected.slice(1)));
    assert.equal(bytes.length, Math.min(PART_LIMIT, kernelPin.size - i * PART_LIMIT), `part size: ${expected}`);
    chunks.push(bytes);
    expectedFiles.push(expected.slice(1));
  }
  const reassembled = Buffer.concat(chunks);
  assert.equal(reassembled.length, entry.size, 'reassembled kernel size');
  assert.equal(sha256(reassembled), entry.sha256, 'reassembled kernel checksum');
  assert.deepEqual(sha256(reassembled), sha256(extractedBytes['dist/unkernel.wasm']), 'reassembled kernel matches upstream bytes');

  const licenses = [
    ['licenses/THIRD-PARTY.md', upstreamThirdParty],
    ['licenses/unkernel-kernel-GPL-2.0.txt', upstreamLicense],
    ['licenses/unkernel-sdk-MIT.txt', upstreamLicenseMit],
  ];
  // xterm/addon-fit MIT texts come from their own archives.
  const xtermLicense = execFileSync('tar', ['-xOzf', archives.xterm, 'package/LICENSE'], { maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  const addonFitLicense = execFileSync('tar', ['-xOzf', archives.addonFit, 'package/LICENSE'], { maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  licenses.push(['licenses/xterm-MIT.txt', xtermLicense]);
  licenses.push(['licenses/addon-fit-MIT.txt', addonFitLicense]);
  licenses.push(['licenses/SOURCE-CODE.txt', null]);
  for (const [path, expectedBytes] of licenses) {
    const bytes = await readFile(join(directory, path));
    if (expectedBytes !== null) assert.deepEqual(bytes, expectedBytes, `license copy: ${path}`);
    assert.ok(bytes.length > 0, `license file is non-empty: ${path}`);
    expectedFiles.push(path);
  }
  const sourceNotice = await readFile(join(directory, 'licenses/SOURCE-CODE.txt'), 'utf8');
  assert.match(sourceNotice, /corresponding-source-v1/, 'source-access notice names the corresponding-source release');

  assert.deepEqual(await filesBelow(directory), expectedFiles.sort(), 'exact build inventory');

  // 3. App-authored files must not reference remote URLs. Vendored SDK/xterm
  // files are exempt from this text check (their internals are upstream's;
  // real egress is asserted by no-egress.test.mjs), and licenses/ is inert
  // notice text exempt for the same reason.
  for (const path of [...appFiles, 'manifest.json']) {
    if (!/\.(?:html|css|js|mjs|json)$/.test(path)) continue;
    let source = await readFile(join(directory, path), 'utf8');
    source = source.replace(/^\s*\/\/[^\n]*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/https?:\/\//i.test(source), `remote URL in app resource: ${path}`);
  }

  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.name, 'Linux in a tile');
  assert.match(manifest.description, /unkernel/);
  assert.deepEqual(manifest.sizing, { width: 720, height: 440, fit: 'height' });
  assert.deepEqual(manifest.categories, ['tools', 'science']);
  assert.deepEqual(
    Object.keys(manifest.resources).sort(),
    expectedFiles.filter((path) => path !== 'manifest.json').map((path) => path === 'index.html' ? '/' : `/${path}`).sort(),
    'manifest resource inventory',
  );
  let total = 0;
  for (const path of expectedFiles) {
    const size = (await stat(join(directory, path))).size;
    assert.ok(size <= PART_LIMIT, `resource exceeds 4.5 MiB: ${path}`);
    total += size;
  }
  assert.ok(total <= TOTAL_LIMIT, `tile exceeds 25 MiB: ${total} bytes`);
  console.log(`checked ${directory}: ${expectedFiles.length} resources, ${total} bytes (${(total / 1024 ** 2).toFixed(2)} MiB), ${TOTAL_LIMIT - total} bytes headroom`);
}

async function main() {
  await checkTile();
  if (!process.argv.includes('--repro')) return;
  const directories = [join(ROOT, '.cache/repro-a'), join(ROOT, '.cache/repro-b')];
  try {
    for (const directory of directories) { await buildTile(directory); await checkTile(directory); }
    const files = await filesBelow(directories[0]);
    assert.deepEqual(files, await filesBelow(directories[1]));
    // Raw CIDv1: identical resource bytes imply identical upload resource CIDs.
    for (const path of files) {
      const [first, second] = await Promise.all(directories.map((directory) => readFile(join(directory, path))));
      assert.deepEqual(first, second, `reproducible bytes: ${path}`);
      const a = Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), createHash('sha256').update(first).digest()]);
      const b = Buffer.concat([Buffer.from([1, 0x55, 0x12, 0x20]), createHash('sha256').update(second).digest()]);
      assert.deepEqual(a, b, `reproducible CID: ${path}`);
    }
    console.log(`reproducibility passed: ${files.length} byte-identical resources and raw CIDs`);
  } finally {
    for (const directory of directories) await rm(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`check failed: ${error.message}`); process.exitCode = 1; });
}
