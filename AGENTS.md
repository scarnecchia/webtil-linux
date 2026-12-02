# webtil-linux

Last verified: 2026-12-02

## Purpose and layout

This proof of concept boots Alpine Linux on the unkernel WASM kernel (`unkernel@0.3.0-261130-3ef745b`) inside a self-contained Web Tile, with an xterm.js terminal and Zork I playable through dfrotz.
This is a second, independent tile. Never modify the sibling `webtilR` repository, its tile record `ing.dasl.masl/3n3nl2mslmc2t`, or its post `3n3nmi2zht22h`.

- `tile-src/`: app files, the module worker at `/linux/linux-worker.js`, and the in-memory distro device.
- `scripts/`: build/check/serve/publish/post helpers, `build-guest-image.mjs` (with `guest-image/tar-stage.py`) for the deterministic guest image, and `capture-guest-inventory.mjs` for capturing the booted guest's installed packages.
- `scripts/pins.json`: immutable runtime source URLs, versions, sizes, and checksums.
- `dist-tile/`: generated public resources. Keep credentials and development files outside this directory.
- `test/`: device, build, publication, compliance, and Playwright tests under the replicated tile policy.
- `fixtures/guest-packages.json`: pinned guest package inventory defining corresponding-source coverage.
- `scripts/source-release.json` and `SOURCE-MANIFEST.md`: GPL corresponding-source release pins, component coverage, and build instructions.
- `.cache/` and `.source-cache/`: gitignored local runtime and source caches.

## Commands

Use the repository root and the package lock.

- `npm ci`: install pinned dependencies.
- `node scripts/build-tile.mjs`: build the tile.
- `node scripts/check-tile.mjs`: check the resource inventory and pins.
- `node scripts/check-tile.mjs --repro`: check reproducible output.
- `node scripts/serve-tile.mjs`: start the local policy harness.
- `node --test test/distro-device.test.mjs test/build-preflight.test.mjs test/publish-tile.test.mjs test/post-tile.test.mjs test/compliance.test.mjs`: run device, build, publication, and compliance tests; compliance retrieves public source-release assets.
- `npx playwright test`: run browser tests.
- `npx @dasl/atile bundle dist-tile OUT.tile`: bundle the generated tile.
- `node scripts/post-tile.mjs --help`: show the post helper options.
- `node scripts/publish-tile.mjs --help`: show the verified tile publisher options.

Keep `keytar@7.9.0` approved in `package.json` under `allowScripts`; without its install script, the `@dasl/atile` CLI fails.

## Contracts

Keep the runtime pinned through `scripts/pins.json` and the package lock. Verify upstream archives and pinned files before using them; abort on any mismatch, including cached inputs. Do not use a CDN fallback.
Keep each resource at or below 4.5 MiB and the aggregate tile within 25 MiB. Build, checker, and publisher enforce these limits; publisher preflight includes `manifest.json` and rejects symlinks and non-regular entries.
Deliver the kernel to `createKernel` as reassembled, SHA-256-verified **bytes**, never through the SDK's bundled kernel URL fetch, which exceeds the per-resource cap.
Fetch the distro image whole and serve it through the read-only in-memory `MemoryBlockDevice` (`BlockDevice` interface), never through an HTTP Range-backed distro URL.
Build the guest image only through the deterministic `scripts/build-guest-image.mjs` from its pinned inputs (minirootfs, unkernel source archive, doas apks, dfrotz binary, Zork I zip); any hash mismatch aborts, and `check-tile.mjs --repro` requires byte-identical rebuilds.
dfrotz is cross-built from the pinned frotz source with upstream's guest compiler recipe (`zig cc -target aarch64-linux-musl -mcpu=generic -static -O2 -s`, sound disabled) and pinned as `distro.games.dfrotz`; the builder builds it with exactly this recipe when the cache is absent, and never accepts a binary that misses the pin.
Zork I's story file is installed verbatim from the pinned Activision free-download zip; its README.TXT end-user license ships verbatim at `licenses/zork1-EULA.txt` alongside the GPL texts.
Use the tile's own file-backed module worker at `/linux/linux-worker.js`; blob workers and the SDK's `worker: true` mode are outside this design.
Keep guest networking disabled: no network adapter or network access in the guest. Guest state resets on reload.
Run `checkSupport()` on the main thread before creating the worker or fetching the kernel. Unsupported browsers get a clearly non-live fallback.
Emit `ready` only after the scripted welcome commands have been sent through the real guest pty; preserve their ordering before interactive input.
Bundle runtime dependencies for same-origin loading; the running tile must not fetch remote resources.

## Publication boundary

Tile publication requires an explicit operator request. Initially publish in create mode only, with a fresh record key for this independent tile. Reserve `--expected-record-cid` for later, explicitly requested re-publications of **this Linux tile**, never the sibling tile.
The Blastile gate must pass before any publication. Local browser checks cannot replace it.
GPL corresponding-source compliance (AC.10) blocks publication: require passing `test/compliance.test.mjs`, including public retrieval and hash verification of the pinned source-release assets, source coverage for every GPL guest component, and the shipped notices. A populated manifest alone is not proof of compliance.
Use `scripts/publish-tile.mjs` for bounded, verified publication. It uses serial uploads with timeouts, no automatic retries, and record read-back verification.
The post helper defaults to preview; `--verify-only` checks an existing post. Neither mode logs in or writes. Bluesky posting is operator-owned; agents never initiate posts.
Only the operator invokes post write mode (`--publish --blastile-passed`), using an identity-bound stored atile login.
Use interactive `atile login` for credential setup. Keep passwords and session tokens outside the repository, chat, arguments, and logs; agents do not inspect credential storage.
Report mu.social inline rendering separately from post-record verification. Keep unexecuted live gates marked pending rather than passed.
