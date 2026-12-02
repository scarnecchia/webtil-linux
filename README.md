# webtil-linux

A proof-of-concept Web Tile that boots real Alpine Linux entirely inside the tile sandbox, with an interactive xterm.js terminal.

This is the author's second, independent tile. The first is webtilR, which runs R in a tile.

## Beginner setup

1. Use a browser with JavaScript Promise Integration (JSPI): Chrome 137+, Firefox 153+, or Safari 27+.
2. Open the [published tile](https://appmosphe.re/@scarnecchia.net/3n3nweentic2q).
3. Wait for the `Alpine ready` message.
4. Type a command in the terminal:

   ```sh
   uname -a
   cat /etc/alpine-release
   ```

The verified public tile reports `Linux unkernel 7.3.4+ ... aarch64` and Alpine `3.24.4`. Typed commands work there. The guest ships Zork I: type `zork` to play it.

Older browsers show an explicit unsupported card.

### Download size and limits

The first load downloads about 19 MB: 18.19 MiB across 25 resources.

- The kernel uses three parts, each capped at 4.5 MiB. The loader reassembles them with SHA-256 verification.
- The loader fetches the whole 4.01 MiB Alpine image and serves it from memory.
- The tile also includes vendored xterm.js files and licenses.

The guest has no network access. Package installs with `apk` fail.

Guest state resets when you reload the tile. To stop a runaway command, close the tile.

## Developer setup

Use Node.js and npm from the repository root. Install the locked dependencies, then build and check the tile. Building runs the guest-image builder, which needs `zig` (version-pinned), `make`, `unzip`, `python3`, and `mkfs.erofs` with `fsck.erofs` (erofs-utils 1.8.10 or newer with zstd); set `EROFS_MKFS` when `mkfs.erofs` is not on `PATH`:

```sh
npm ci
node scripts/build-tile.mjs
node scripts/check-tile.mjs
```

To check reproducible output, run:

```sh
node scripts/check-tile.mjs --repro
```

### Local preview

Start the local harness:

```sh
node scripts/serve-tile.mjs
```

Open `http://127.0.0.1:4173` in a JSPI-capable browser. The harness replicates the tile Content Security Policy (CSP).

Local checks do not replace a check in the real tile runtime.

### Tests and Blastile preview

Run the Node.js tests:

```sh
node --test test/distro-device.test.mjs test/build-preflight.test.mjs test/publish-tile.test.mjs test/post-tile.test.mjs test/compliance.test.mjs
```

These cover distro-device, build-preflight, publish-tile, post-tile, and compliance behavior. Compliance re-downloads the public source-release assets.

Run the browser tests:

```sh
npx playwright test
```

These cover boot, terminal input, no-egress, boot-failure, support-gate, and delayed-part behavior.

Build a bundle for Blastile preview:

```sh
npx @dasl/atile bundle dist-tile out.tile
```

### Runtime

The tile pins `unkernel@0.3.0-261130-3ef745b` and builds the `alpine.erofs` guest image (Alpine Linux 3.24.4) deterministically with `scripts/build-guest-image.mjs` from pinned inputs.

unkernel compiles Linux 7.3.4 into a single WebAssembly (WASM) module. kwemu emulates the aarch64 user space. JSPI supports task switches.

### Source and licenses

The kernel bundle is the unmodified `dist/unkernel.wasm` from the pinned npm package.

| Component | Version or files | License or provenance |
| --- | --- | --- |
| unkernel SDK | `web.mjs`, `_chunks/core.mjs` | MIT |
| Kernel bundle | Linux 7.3.4 and BusyBox 1.37.0 | GPL-2.0-only |
| Alpine guest image | `alpine.erofs`, built by `scripts/build-guest-image.mjs` | Alpine 3.24.4 minirootfs plus the unkernel guest overlay (see SOURCE-MANIFEST.md) |
| dfrotz | frotz 2.55, dumb frontend, sound disabled | GPL-2.0-or-later, cross-built from the pinned source |
| Zork I story file | `DATA/ZORK1.DAT` from Activision's free download | EULA verbatim at `licenses/zork1-EULA.txt` |
| xterm.js | `@xterm/xterm` 6.0.0 | MIT, vendored |
| Fit addon | `@xterm/addon-fit` 0.11.0 | MIT, vendored |

Complete corresponding source for every GPL component is available as [release assets](https://github.com/scarnecchia/webtil-linux/releases/tag/corresponding-source-v1).

[SOURCE-MANIFEST.md](SOURCE-MANIFEST.md) maps each component to its verified artifact, hash, provenance, and build instructions.

The tile includes `licenses/` with a source-access notice.

### Publication and verification status

Publication and posting are operator-owned. Agents never post.

The published tile record is:

```text
at://did:plc:uyqnubfj3qlho6psy6uvvt6u/ing.dasl.masl/3n3nweentic2q
```

Its manifest CID is:

```text
bafyreiaxs5mgh4zvn4xhryrtvivzdbqrnjplco2in73rkbgjhe5w7yncii
```

| Check | Status |
| --- | --- |
| Public appmosphe.re page | Verified boot, `Alpine ready`, kernel and Alpine versions, and typed commands |
| Blastile real-runtime check | Passed twice on 2026-12-02 (fresh per-tile origin each time): boot, welcome, typed commands, exclusively same-origin tile requests |
| Bluesky post | Published 2026-12-02: <https://bsky.app/profile/scarnecchia.net/post/3n3nwgv23yc27> (record CID `bafyreiexb6vcitjh7dlwxeqapglbrjtwl2efkqtlrraywlwnrgzwpjej7i`), read-back verified |
| mu.social inline rendering | Passed 2026-12-02: <https://mu.social/profile/scarnecchia.net/post/3n3nwgv23yc27> booted the tile inline inside the post, showed `Alpine ready`, and executed a typed command (`expr 6 \* 7` → `42`) |
| Operator visual checks | The automated checks above cover boot, welcome, inline rendering, and command execution; any additional eyeballing is optional |

The post text is the operator's chosen wording. First-tile isolation was re-verified after the post: the webtilR record and post CIDs are unchanged.
