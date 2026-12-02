// pattern: Imperative Shell
// Deterministic builder for the guest image (distros/alpine.erofs): the
// pinned Alpine aarch64 minirootfs, unkernel's guest overlay and glimmer
// from the pinned upstream source archive, the pinned doas packages
// installed with a static host apk, and this tile's additions (dfrotz and
// the Zork I story file). Packing mirrors upstream's guest/lib/image.sh:
// mkfs.erofs --tar=f over a normalized tar stream, zstd level 15, 128 KiB
// physical clusters + fragments, fixed UUID and the tarball's newest mtime
// as the build epoch, so rebuilds are byte-identical (check-tile --repro).
//
// Forcing constraints (do not simplify away):
// - Every input is pinned and hash-verified on every run; any mismatch
//   aborts the build. There is no CDN fallback.
// - dfrotz is cross-built ONCE from the pinned frotz source with upstream's
//   own guest compiler recipe (zig cc, static aarch64 musl, ARMv8.0
//   generic — what kwemu runs); the binary is pinned in scripts/pins.json
//   (distro.games.dfrotz) and re-verified here on every build.
// - ZORK1.DAT is installed verbatim from the pinned Activision freeware
//   zip; its EULA ships verbatim in the tile at licenses/zork1-EULA.txt.
// - mkfs.erofs (erofs-utils >= 1.8.10 with zstd support) is a host build
//   tool, not a distributed artifact: pass its path via EROFS_MKFS when it
//   is not on PATH. Version and source are recorded in pins.distro.tools.
// - Guest networking stays off; the added files are plain files and one
//   sh wrapper, so the apk database records only the same packages as the
//   upstream recipe (doas, doas-sudo-shim) and fixtures/guest-packages.json
//   keeps describing every package the image ships.
import { appendFile, chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Fixed image UUID and label; the epoch (below) is derived from the pinned
// minirootfs, so both stay stable across rebuilds.
const IMAGE_UUID = '5e6f8a1c-2b3d-4e5f-8a9b-0c1d2e3f4a5b';

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

// Load-or-download a pinned artifact into the cache, verifying size and
// SHA-256 every run. Without source.url the cache must already exist.
async function verifiedCache(source, cachePath, label) {
  await mkdir(dirname(cachePath), { recursive: true });
  let bytes;
  try {
    bytes = await readFile(cachePath);
  } catch (error) {
    if (error.code !== 'ENOENT' || !source.url) throw error;
    const response = await fetch(source.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`${label} download returned ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    const temp = `${cachePath}.${randomUUID()}.tmp`;
    await writeFile(temp, bytes);
    await rename(temp, cachePath);
  }
  if (bytes.length !== source.size || sha256(bytes) !== source.sha256) {
    throw new Error(`${label} checksum mismatch`);
  }
  return { archive: cachePath, bytes };
}

// unkernel's install_tree (guest/lib/stage.sh) installs each mirror-tree
// file without its header: an optional #! line, then a comment block
// (# or //), ended by one empty line. A file with no comment syntax carries
// its header in a NAME.license sidecar, which is not installed.
function stripHeader(text) {
  const lines = text.split('\n');
  const out = [];
  let state = 0;
  let header = false;
  for (const line of lines) {
    if (state === 0 && out.length === 0 && /^#!/.test(line)) { out.push(line); continue; }
    if (state === 0 && /^(#|\/\/)( |$)/.test(line)) { header = true; continue; }
    if (state === 0 && header && line === '') { state = 1; continue; }
    if (state === 0) throw new Error('overlay file has no header block to strip');
    out.push(line);
  }
  if (state !== 1) throw new Error('overlay file has no header block to strip');
  return out.join('\n');
}

// unkernel's install_readme (guest/lib/stage.sh): @KEY@ becomes VALUE, and
// the lines between "@if NAME" and "@end" stay only for DISTRO NAME.
// Unknown remaining keys are a hard error.
function renderReadme(template, distro, values) {
  const out = [];
  let skip = false;
  for (const line of template.split('\n')) {
    if (/^@if /.test(line)) { skip = line.split(/\s+/)[1] !== distro; continue; }
    if (/^@end$/.test(line)) { skip = false; continue; }
    if (skip) continue;
    let rendered = line;
    for (const [key, value] of Object.entries(values)) {
      while (rendered.includes(`@${key}@`)) rendered = rendered.replace(`@${key}@`, value);
    }
    if (/@[A-Z_]+@/.test(rendered)) throw new Error(`README needs a value for ${rendered.match(/@[A-Z_]+@/)[0]}`);
    out.push(rendered);
  }
  return out.join('\n');
}

function hasCommand(command) {
  try { execFileSync('which', [command], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

// The pinned dfrotz binary: verified from the cache when present, otherwise
// built from the pinned frotz source with exactly the pinned recipe, then
// verified against the pin and cached.
async function ensureDfrotz(pins, staging) {
  const pin = pins.distro.games.dfrotz;
  const cachePath = join(ROOT, '.cache/dfrotz');
  let bytes;
  try {
    bytes = await readFile(cachePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const frotz = await verifiedCache(pins.frotz, join(ROOT, '.cache', `frotz-${pins.frotz.version}.tar.gz`), 'frotz source tarball');
    const build = join(staging, 'dfrotz-build');
    await mkdir(build, { recursive: true });
    const archive = join(build, 'frotz.tar.gz');
    await writeFile(archive, frotz.bytes);
    execFileSync('tar', ['-xzf', archive, '-C', build], { stdio: ['ignore', 'ignore', 'inherit'] });
    const sourceDir = join(build, `frotz-${pins.frotz.version}`);
    execFileSync('make', ['dfrotz', 'SOUND_TYPE=none', 'CC=zig cc -target aarch64-linux-musl -mcpu=generic -static -O2 -s'],
      { cwd: sourceDir, stdio: ['ignore', 'ignore', 'inherit'] });
    bytes = await readFile(join(sourceDir, 'dfrotz'));
    if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) {
      throw new Error(`cross-built dfrotz does not match the pin (${bytes.length} bytes, ${sha256(bytes)}) — refresh distro.games.dfrotz from the pinned recipe`);
    }
    await mkdir(dirname(cachePath), { recursive: true });
    const temp = `${cachePath}.${randomUUID()}.tmp`;
    await writeFile(temp, bytes);
    await rename(temp, cachePath);
  }
  if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) throw new Error('dfrotz binary checksum mismatch');
  return { archive: cachePath, bytes };
}

// The packing self-check: fsck must accept the image and its extraction
// must equal the staged tree — contents (diff) and permission bits (walk).
async function assertModesMatch(left, right) {
  const walk = async (dir, rel = '', out = new Map()) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const child = join(dir, entry.name);
      if (entry.isSymbolicLink()) { out.set(childRel, null); continue; }
      if (entry.isDirectory()) {
        out.set(childRel, (await stat(child)).mode & 0o5777);
        await walk(child, childRel, out);
        continue;
      }
      out.set(childRel, (await stat(child)).mode & 0o5777);
    }
    return out;
  };
  const leftModes = await walk(left);
  const rightModes = await walk(right);
  if (leftModes.size !== rightModes.size) throw new Error('fsck extraction differs from the staged tree (entry count)');
  for (const [rel, mode] of leftModes) {
    if (!rightModes.has(rel)) throw new Error(`fsck extraction is missing: ${rel}`);
    const other = rightModes.get(rel);
    if (mode !== null && other !== null && mode !== other) {
      throw new Error(`fsck extraction mode mismatch for ${rel}: staged ${mode.toString(8)}, extracted ${other.toString(8)}`);
    }
  }
}

export async function buildGuestImage(output = join(ROOT, '.cache/guest-image/alpine.erofs')) {
  const pins = JSON.parse(await readFile(join(ROOT, 'scripts/pins.json'), 'utf8'));
  const release = JSON.parse(await readFile(join(ROOT, 'scripts/source-release.json'), 'utf8'));
  const srcAsset = release.assets.find((asset) => asset.file === `unkernel-src-v${pins.unkernel.version}.tar.gz`);
  if (!srcAsset) throw new Error('the unkernel source archive is not pinned in scripts/source-release.json');
  if (!hasCommand('zig')) throw new Error('zig is required to build glimmer and dfrotz (pins.distro.tools.zig)');
  if (!hasCommand('unzip')) throw new Error('unzip is required to read the pinned Zork I zip');
  const tools = pins.distro.tools;
  const zigVersion = execFileSync('zig', ['version'], { encoding: 'utf8' }).trim();
  if (zigVersion !== tools.zig) throw new Error(`zig ${tools.zig} is pinned for guest builds; found ${zigVersion}`);
  const mkfs = process.env.EROFS_MKFS || 'mkfs.erofs';
  // Deterministic staging: a fixed umask so every extracted and written
  // mode is independent of the invoking environment.
  process.umask(0o022);

  const distro = pins.distro;
  const staging = await mkdtemp(join(tmpdir(), 'guest-image-'));
  try {
    // Verify every pinned input, then consume only private staging copies
    // of the verified bytes — never the mutable shared cache paths.
    const privateOf = async (pinned, name) => {
      const path = join(staging, name);
      await writeFile(path, pinned.bytes);
      return path;
    };
    const mini = await verifiedCache(distro.minirootfs, join(ROOT, '.cache/minirootfs.tar.gz'), 'alpine minirootfs');
    const srcArchive = await verifiedCache(srcAsset, join(ROOT, '.source-cache', srcAsset.file), 'unkernel source archive');
    const apkStaticPkg = await verifiedCache(distro.apkStatic, join(ROOT, '.cache/apk-tools-static.apk'), 'apk-tools-static');
    const apkCaches = [];
    for (const apk of distro.apks) {
      apkCaches.push(await verifiedCache(apk, join(ROOT, '.cache', apk.file), `apk ${apk.file}`));
    }
    const dfrotz = await ensureDfrotz(pins, staging);
    const zorkZip = await verifiedCache(distro.games.zork1, join(ROOT, '.cache/zork1.zip'), 'Zork I zip');
    const zorkData = distro.games.zork1;
    const miniPath = await privateOf(mini, 'minirootfs.tar.gz');
    const srcPath = await privateOf(srcArchive, srcAsset.file);
    const apkPkgPath = await privateOf(apkStaticPkg, 'apk-tools-static.apk');
    const zorkPath = await privateOf(zorkZip, 'zork1.zip');

    const prefix = `unkernel-${pins.unkernel.version}`;
    // Build epoch: the newest mtime inside the pinned minirootfs, exactly as
    // upstream's guest/lib/image.sh derives it (reproducible across rebuilds).
    const epoch = Number(execFileSync('python3', ['-I', '-c',
      'import sys, tarfile; print(max(m.mtime for m in tarfile.open(sys.argv[1])))', miniPath],
    { encoding: 'utf8' }).trim());

    const stage = join(staging, 'root');
    const src = join(staging, 'src');
    await mkdir(stage, { recursive: true });
    await mkdir(src, { recursive: true });

    execFileSync('tar', ['-xzf', miniPath, '--no-same-owner', '-C', stage], { stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync('chmod', ['-R', 'u+rwX', stage], { stdio: 'ignore' });
    await writeFile(join(stage, 'usr/lib/kw-distro'), 'alpine\n');

    // Upstream's lazy-repository split: community moves to /etc/kw-apk-lazy
    // and is re-enabled on first use by the kw layer's scripts.
    const repoPath = join(stage, 'etc/apk/repositories');
    const repoLines = (await readFile(repoPath, 'utf8')).split('\n');
    const isCommunity = (line) => /\/community$/.test(line);
    await writeFile(join(stage, 'etc/kw-apk-lazy'), repoLines.filter(isCommunity).map((line) => `${line}\n`).join(''));
    await writeFile(repoPath, repoLines.filter((line) => !isCommunity(line)).join('\n'));

    // install_tree of unkernel's rootfs overlay (headers stripped, modes
    // from the source tree), then the build script's file-level fixes.
    execFileSync('tar', ['-xzf', srcPath, '-C', src,
      `${prefix}/guest/distro/alpine/rootfs`, `${prefix}/guest/common/README`, `${prefix}/guest/src/glimmer.c`],
    { stdio: ['ignore', 'ignore', 'inherit'] });
    const overlayRoot = join(src, prefix, 'guest/distro/alpine/rootfs');
    const installTree = async (dir, rel = '') => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (childRel.endsWith('.license')) continue;
        const sourcePath = join(dir, entry.name);
        const targetPath = join(stage, childRel);
        await mkdir(dirname2(targetPath), { recursive: true });
        if (entry.isSymbolicLink()) {
          await rm(targetPath, { force: true });
          await symlink(await readFile2link(sourcePath), targetPath);
          continue;
        }
        if (entry.isDirectory()) { await installTree(sourcePath, childRel); continue; }
        const bytes = await readFile(sourcePath);
        if (exists(join(dir, `${entry.name}.license`))) {
          await writeFile(targetPath, bytes);
        } else {
          await writeFile(targetPath, stripHeader(bytes.toString('utf8')));
        }
        const mode = (await stat(sourcePath)).mode & 0o111 ? 0o755 : 0o644;
        await chmod(targetPath, mode);
      }
    };
    await installTree(overlayRoot);
    await chmod(join(stage, 'etc/doas.d/kw-user.conf'), 0o400);
    await appendFile(join(stage, 'etc/securetty'), 'hvc0\n');

    // install_common: the guest self-test game, built like every unkernel
    // guest binary (guest/lib/env.sh cc_guest).
    await mkdir(join(stage, 'usr/bin'), { recursive: true });
    execFileSync('zig', ['cc', '-target', 'aarch64-linux-musl', '-mcpu=generic', '-static', '-O2', '-s',
      `-ffile-prefix-map=${join(src, prefix)}/=`, '-o', join(stage, 'usr/bin/glimmer'),
      join(src, prefix, 'guest/src/glimmer.c')], { stdio: ['ignore', 'ignore', 'inherit'] });
    await chmod(join(stage, 'usr/bin/glimmer'), 0o755);

    // doas and its sudo shim, installed by the image's own package manager
    // against local files. The host-side apk runs unprivileged, so file
    // MODES come from this process (the setuid bit is lost) even though the
    // package database records the real ones — restored and asserted below.
    const apkStatic = join(staging, 'sbin/apk.static');
    execFileSync('tar', ['-xzf', apkPkgPath, '-C', staging, 'sbin/apk.static'], { stdio: ['ignore', 'ignore', 'inherit'] });
    await chmod(apkStatic, 0o755);
    const apkNames = distro.apks.map((apk) => apk.file);
    await mkdir(join(stage, 'kw-apks'), { recursive: true });
    for (const [index, apk] of distro.apks.entries()) {
      await writeFile(join(stage, 'kw-apks', apk.file), apkCaches[index].bytes);
    }
    execFileSync(apkStatic, ['--root', stage, '--arch', 'aarch64', '--no-network', '--no-cache', '--no-scripts',
      '--force-non-repository', 'add', ...distro.apks.map((apk) => join(stage, 'kw-apks', apk.file))],
    { stdio: ['ignore', 'ignore', 'inherit'] });
    const worldPath = join(stage, 'etc/apk/world');
    await writeFile(worldPath, (await readFile(worldPath, 'utf8')).split('\n')
      .map((line) => line.replace(/><.*$/, '')).join('\n'));
    await rm(join(stage, 'kw-apks'), { recursive: true, force: true });
    // apk's build-time log embeds the staging path and wall-clock time;
    // the guest regenerates it on first use, so it never ships.
    await rm(join(stage, 'var/log/apk.log'), { force: true });
    // Restore the recorded setuid-root mode of doas (lost by the
    // unprivileged host-side install) and assert the database agrees.
    await chmod(join(stage, 'usr/bin/doas'), 0o4755);
    if (((await stat(join(stage, 'usr/bin/doas'))).mode & 0o7777) !== 0o4755) {
      throw new Error('doas must carry its setuid-root mode in the guest image');
    }

    // The tile's additions: dfrotz, the Zork I story file, and the `zork`
    // wrapper that starts it.
    const zipMember = execFileSync('unzip', ['-p', zorkPath, zorkData.member], { maxBuffer: 4 * 1024 * 1024 });
    if (zipMember.length !== zorkData.dataSize || sha256(zipMember) !== zorkData.dataSha256) {
      throw new Error('Zork I story file checksum mismatch');
    }
    await mkdir(join(stage, 'usr/games'), { recursive: true });
    await writeFile(join(stage, zorkData.path.slice(1)), zipMember);
    await chmod(join(stage, zorkData.path.slice(1)), 0o644);
    await writeFile(join(stage, distro.games.dfrotz.path.slice(1)), dfrotz.bytes);
    await chmod(join(stage, distro.games.dfrotz.path.slice(1)), 0o755);
    await writeFile(join(stage, distro.games.zork1.wrapperPath.slice(1)),
      '#!/bin/sh\nexec /usr/bin/dfrotz /usr/games/zork1.z3 "$@"\n');
    await chmod(join(stage, distro.games.zork1.wrapperPath.slice(1)), 0o755);

    // install_user (guest/lib/stage.sh): user uid/gid 1000, /bin/sh, home
    // /home/user with /etc/skel's files, member of the upstream groups.
    if ((await readFile(join(stage, 'etc/passwd'), 'utf8')).includes('\nuser:')) {
      throw new Error('the staged image already has a user account');
    }
    await appendFile(join(stage, 'etc/passwd'), 'user:x:1000:1000::/home/user:/bin/sh\n');
    await appendFile(join(stage, 'etc/group'), 'user:x:1000:\n');
    const shadow = await readFile(join(stage, 'etc/shadow'), 'utf8');
    const lastchg = shadow.split('\n').find((line) => line.startsWith('root:'))?.split(':')[3];
    await appendFile(join(stage, 'etc/shadow'), `user:*:${lastchg}:0:99999:7:::\n`);
    if (exists(join(stage, 'etc/gshadow'))) await appendFile(join(stage, 'etc/gshadow'), 'user:!::\n');
    for (const file of ['subuid', 'subgid']) {
      if (exists(join(stage, 'etc', file))) await appendFile(join(stage, 'etc', file), 'user:100000:65536\n');
    }
    const addMembership = async (name) => {
      for (const file of ['group', 'gshadow']) {
        const path = join(stage, 'etc', file);
        if (!exists(path)) continue;
        const lines = (await readFile(path, 'utf8')).split('\n').map((line) => {
          const fields = line.split(':');
          if (fields[0] !== name) return line;
          fields[3] = fields[3] === '' || fields[3] === undefined ? 'user' : `${fields[3]},user`;
          return fields.join(':');
        });
        await writeFile(path, lines.join('\n'));
      }
    };
    for (const group of ['wheel', 'audio', 'video', 'input', 'users']) await addMembership(group);
    await mkdir(join(stage, 'home/user'), { recursive: true, mode: 0o700 });
    if (exists(join(stage, 'etc/skel'))) {
      for (const entry of await readdir(join(stage, 'etc/skel'), { withFileTypes: true })) {
        await cp(join(stage, 'etc/skel', entry.name), join(stage, 'home/user', entry.name), { recursive: true });
      }
    }

    // install_readme (guest/lib/stage.sh) for alpine.
    const readme = renderReadme(
      (await readFile(join(src, prefix, 'guest/common/README'), 'utf8')),
      'alpine',
      {
        NAME: 'Alpine Linux', USERLAND: 'musl, busybox', PKG: 'apk add',
        MIRROR: "Alpine's", AUTO: 'KW_AUTO_APK', DISTRO: 'alpine',
        REPO: 'https://github.com/pithings/unkernel',
      },
    );
    await writeFile(join(stage, 'home/user/README'), readme);

    // GNU tar extracts as non-root without restoring the archive's
    // directory modes (the minirootfs ships /tmp and /var/tmp as 01777, and
    // upstream replays recorded metadata in mktree.py for the same reason):
    // replay every minirootfs file and directory mode from the pinned tar
    // before packing. New files this builder or apk adds are not affected.
    const replayModes = 'import os, sys, tarfile\n'
      + 'tar_path, stage = sys.argv[1], sys.argv[2]\n'
      + 'with tarfile.open(tar_path) as tf:\n'
      + '    for m in tf:\n'
      + '        name = m.name.removeprefix("./")\n'
      + '        if not name or name == ".":\n'
      + '            continue\n'
      + '        path = os.path.join(stage, name)\n'
      + '        if (m.isdir() or m.isfile()) and os.path.lexists(path) and not os.path.islink(path):\n'
      + '            os.chmod(path, m.mode & 0o7777)\n';
    execFileSync('python3', ['-I', '-c', replayModes, miniPath, stage], { stdio: ['ignore', 'ignore', 'inherit'] });

    // Normalize times: every real path gets the epoch, so the packed stream
    // is byte-identical across rebuilds no matter which files this builder
    // wrote or rewrote (mkfs.erofs --preserve-mtime reads them from the
    // tar stream). Symlinks are skipped here: fs.utimes would follow them,
    // and some guest links carry host-invalid absolute targets — the tar
    // packer stamps symlink entries with the epoch itself.
    const normalizeTimes = async (dir) => {
      await utimes(dir, epoch, epoch);
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const child = join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) await normalizeTimes(child);
        else await utimes(child, epoch, epoch);
      }
    };
    await normalizeTimes(stage);

    execFileSync('python3', ['-I', join(ROOT, 'scripts/guest-image/tar-stage.py'), stage, join(staging, 'rootfs.tar'), String(epoch)],
      { stdio: ['ignore', 'ignore', 'inherit'] });

    await mkdir(dirname2(output), { recursive: true });
    await rm(output, { force: true });
    execFileSync(mkfs, ['--quiet', '--tar=f', '-L', 'kwroot', '-U', IMAGE_UUID, '-T', String(epoch),
      '--mkfs-time', '--preserve-mtime', '-zzstd,level=15', '-C131072', '-Efragments',
      output, join(staging, 'rootfs.tar')], { stdio: ['ignore', 'ignore', 'inherit'] });

    const mkfsVersion = execFileSync(mkfs, ['-V'], { encoding: 'utf8' });
    if (!mkfsVersion.includes(distro.tools.erofsUtils.version.replace(/^v/, ''))) {
      throw new Error(`mkfs.erofs ${distro.tools.erofsUtils.version} is pinned for guest image packing; got: ${mkfsVersion.split('\n')[0].trim()}`);
    }
    const mkfsResolved = which(mkfs) ?? mkfs;
    const fsck = join(dirname2(resolve(mkfsResolved)), 'fsck.erofs');
    if (!exists(fsck)) {
      throw new Error(`fsck.erofs must sit next to mkfs.erofs for the packing self-check (looked beside ${mkfsResolved})`);
    }
    // Upstream's packing contract: fsck passes and the extraction equals
    // the staged tree — contents via diff, permission bits via the walk.
    // The fsck child runs with umask 0 so its extraction applies the image's
    // full directory modes; even then the kernel strips the setgid bit on
    // an unprivileged fchmod, so the walk compares all bits except setgid
    // (the packed tar stream itself carries the recorded setgid modes).
    const extractDir = join(staging, 'fsck-extract');
    const previousUmask = process.umask(0o000);
    try {
      execFileSync(fsck, [`--extract=${extractDir}`, output], { stdio: ['ignore', 'ignore', 'inherit'] });
    } finally {
      process.umask(previousUmask);
    }
    execFileSync('diff', ['-r', '--no-dereference', stage, extractDir], { stdio: ['ignore', 'pipe', 'pipe'] });
    await assertModesMatch(stage, extractDir);

    const bytes = await readFile(output);
    const digest = sha256(bytes);
    const pinned = distro.size !== null && distro.sha256 !== null;
    if (pinned && (bytes.length !== distro.size || digest !== distro.sha256)) {
      throw new Error(`built image does not match pins.distro (${bytes.length} bytes, ${digest})`);
    }
    console.log(`built ${output}: ${bytes.length} bytes, sha256 ${digest}${pinned ? ' (matches pins.distro)' : ` — PIN: set pins.distro.size=${bytes.length}, pins.distro.sha256="${digest}"`}`);
    return { path: output, bytes };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

// Small local helpers that keep the walk above readable.
import { existsSync } from 'node:fs';
import { statSync, readlinkSync } from 'node:fs';
const exists = (path) => existsSync(path);
const dirname2 = (path) => dirname(path);
const readFile2link = (path) => readlinkSync(path);
const which = (command) => {
  try { return execFileSync('which', [command], { encoding: 'utf8' }).trim(); }
  catch { return null; }
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildGuestImage().catch((error) => { console.error(`guest image build failed: ${error.message}`); process.exitCode = 1; });
}
