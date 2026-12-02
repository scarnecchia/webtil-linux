# SOURCE-MANIFEST

Component map for everything the tile distributes: what it is, its
pinned provenance, and where its corresponding source is delivered.
Generated inputs: scripts/pins.json, the upstream THIRD-PARTY inventory,
fixtures/guest-packages.json (pinned from a booted guest), and
scripts/source-release.json (the corresponding-source release assets).

## Vendored components (byte-verified into dist-tile/)

| Component | License | Provenance | Vendored files | Verification |
| --- | --- | --- | --- | --- |
| unkernel SDK | MIT | npm unkernel@0.3.0-261130-3ef745b (https://registry.npmjs.org/unkernel/-/unkernel-0.3.0-261130-3ef745b.tgz) | /unkernel/web.mjs, /unkernel/_chunks/core.mjs | sha256 525ee66c4c0126d8… + per-file pins |
| unkernel kernel bundle | GPL-2.0-only (bundle) | npm unkernel@0.3.0-261130-3ef745b (https://registry.npmjs.org/unkernel/-/unkernel-0.3.0-261130-3ef745b.tgz) | /unkernel/parts/unkernel.wasm.*.part (reassembled) | sha256 a0a4efd7c0d321fab7fb1d287659550586fc7aad0cd41c645fe0e3f090ba12ab |
| Alpine guest image | Alpine packages (see guest inventory); dfrotz GPL-2.0-or-later; Zork I per its EULA notice | built by scripts/build-guest-image.mjs (unkernel guest/distro/alpine/build.sh (pinned source archive) with dfrotz and Zork I added) | /distros/alpine.erofs | sha256 640278982b6e847f7aeb9c27e48f6d3284896fd95a841dd842defebad9508bec |
| @xterm/xterm | MIT | npm @xterm/xterm@6.0.0 (https://registry.npmjs.org/@xterm/xterm/-/xterm-6.0.0.tgz) | /vendor/xterm/xterm.mjs, /vendor/xterm/xterm.css | sha256 b336ec65a086c056… |
| @xterm/addon-fit | MIT | npm @xterm/addon-fit@0.11.0 (https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.11.0.tgz) | /vendor/xterm/addon-fit.mjs | sha256 2d87e1bddc73be91… |
| dfrotz (frotz 2.55, dumb interface, sound disabled) | GPL-2.0-or-later | built from the pinned frotz source (https://gitlab.com/DavidGriffith/frotz/-/archive/2.55/frotz-2.55.tar.gz) | /distros/alpine.erofs (in-image /usr/bin/dfrotz) | sha256 62325c661961efed7cf3d1ff161fb74c7e889d821dbdad4d87883e86591258aa |
| Zork I story file (DATA/ZORK1.DAT) | Activision EULA (verbatim at licenses/zork1-EULA.txt) | http://www.infocom-if.org/downloads/zork1.zip | /distros/alpine.erofs (in-image /usr/games/zork1.z3) | sha256 0ae5ac229e79094ff368b6669356444af0f35e21d862a1baaa546989085c15fd |

## Upstream components of the kernel bundle (from the pinned THIRD-PARTY inventory)

The kernel bundle is the unmodified `dist/unkernel.wasm` from the pinned
npm package. Its upstream third-party inventory, verbatim:

```markdown
<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Pooya Parsa <pooya@pi0.io> -->

# Third-party software

What unkernel's build outputs carry that is not unkernel's own, under which
license, and the notices those licenses ask to travel with it. The outputs
are the npm package [`unkernel`](https://www.npmjs.com/package/unkernel),
the GitHub release's assets and the page. unkernel's own code is
GPL-2.0-or-later ([LICENSE](LICENSE)), its SDK and page MIT
([LICENSE-MIT](LICENSE-MIT)); the source of everything below, and how it is
built, is at <https://github.com/pithings/unkernel>.

## The kernel bundle (`unkernel.wasm`)

- **Linux** 7.3, GPL-2.0 ([LICENSE](LICENSE) has the text). The source is
  the stable tag from kernel.org plus [kernel/patches/linux](kernel/patches/linux),
  whose `arch/wasm` grew from [linux-wasm](https://github.com/joelseverin/linux-wasm)
  by Joel Severin.
- **BusyBox** 1.37.0, GPL-2.0: Alpine Linux's `busybox-static` package
  (pinned in [guest/base/pins.sh](guest/base/pins.sh)), in the base
  initramfs. Its source is at <https://busybox.net> and in Alpine's
  [aports](https://gitlab.alpinelinux.org/alpine/aports/-/tree/master/main/busybox).

## The guest GL renderer (`virgl.mjs`, `virgl.wasm`)

[virglrenderer](https://gitlab.freedesktop.org/virgl/virglrenderer) 1.3.0
with [gl/patches/virglrenderer](gl/patches/virglrenderer), compiled to wasm
by [Emscripten](https://emscripten.org/) 6.0.13 with unkernel's glue
([gl/wasm](gl/wasm), GPL-2.0-or-later). The module as a whole is
distributed under GPL-2.0-or-later; the parts below keep their own licenses.

- **virglrenderer**, MIT, much of it derived from
  [Mesa](https://mesa3d.org/): Copyright Red Hat, Inc., VMware, Inc.,
  Collabora Ltd., Intel Corporation, Google LLC and the other virglrenderer
  and Mesa authors.
- **Emscripten**'s runtime (the JavaScript glue and its WebGL bindings),
  MIT: Copyright (c) 2010-2014 Emscripten authors.
- **musl** (Emscripten's libc), MIT: Copyright © 2005-2020 Rich Felker,
  et al.
- **compiler-rt** (Emscripten's runtime library), Apache-2.0 WITH
  LLVM-exception: Copyright the LLVM Project contributors.

Each MIT part above is under this notice:

```
Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.
```

virglrenderer's scatter/gather routines (`src/vrend/iov.c`) are under this one:

```
Copyright (C) 2002 Michael Ringgaard. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions
are met:

1. Redistributions of source code must retain the above copyright
   notice, this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright
   notice, this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the project nor the names of its contributors
   may be used to endorse or promote products derived from this software
   without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.  IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS
OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT
LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY
OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF
SUCH DAMAGE.
```

## The guest Vulkan translator (`kwvk-naga.wasm`)

unkernel's SPIR-V to WGSL translator ([vk/naga](vk/naga),
GPL-2.0-or-later) compiled to wasm with the Rust crates locked in
[vk/naga/Cargo.lock](vk/naga/Cargo.lock), which keep their own licenses;
where a crate offers a choice, it is used under MIT.

- **naga** (the gfx-rs/wgpu shader translator), MIT OR Apache-2.0:
  Copyright (c) The gfx-rs developers.
- Its dependencies in the wasm (`cargo tree --target
  wasm32-unknown-unknown -e normal`), MIT OR Apache-2.0 unless noted:
  arrayvec, bit-set, bit-vec, bitflags, cfg-if, equivalent, fixedbitset,
  half, hashbrown, indexmap, log, num-traits, once_cell, petgraph,
  rustc-hash, thiserror, unicode-width; zerocopy, BSD-2-Clause OR
  Apache-2.0 OR MIT; libm, MIT; foldhash, Zlib; spirv (Copyright (c) The
  Khronos Group Inc. and the gfx-rs developers) and codespan-reporting,
  Apache-2.0 only (its text: <https://www.apache.org/licenses/LICENSE-2.0>).
  The proc-macro crates (proc-macro2, quote, syn, thiserror-impl,
  zerocopy-derive, unicode-ident) run only at build time.

The guest's Vulkan ICD (`libvulkan_kw.so`, in the kernel bundle's base) is
unkernel's own ([vk/icd](vk/icd), GPL-2.0-or-later), built against the
Khronos Vulkan headers (Apache-2.0 OR MIT). It speaks wland's
`wland_external_buffer_manager_v1` from an interface description written
out by hand after wland's `protocol/wland-external-buffer-v1.xml`
(MPL-2.0; [wland](https://github.com/pithings/wland)).

## The distro images

Alpine Linux and Debian images hold those distributions' packages, which
keep their own licenses (Debian's in `/usr/share/doc/*/copyright`). The
files unkernel adds are listed, with their license, in
`/usr/share/licenses/unkernel` in the guest. The Debian image also carries
`/usr/lib/kw/wlandr`, the relay of [wland](https://github.com/pithings/wland)
(MPL-2.0 AND MIT, source in that repository).

## The page

The page's build serves this file at `/licenses.md`, followed by every
package its JavaScript and CSS bundle, with the package's license text:
among them [wland](https://github.com/pithings/wland) (MPL-2.0 AND MIT;
source in that repository and its npm package),
[wterm](https://wterm.dev/) (Apache-2.0), React (MIT) and the Geist fonts
(SIL Open Font License 1.1).
```

## Guest packages shipped in the distro image

Pinned from a booted guest (2026-12-02, alpine.erofs pinned image (installed db sha256:6c30f72c26704be5)): 18 packages.
License source delivery: every GPL-licensed package below is delivered
as source in the corresponding-source release (see next section).

| Package | Version | License |
| --- | --- | --- |
| alpine-baselayout | 3.7.2-r1 | GPL-2.0-only |
| alpine-baselayout-data | 3.7.2-r1 | GPL-2.0-only |
| alpine-keys | 2.6-r0 | MIT |
| alpine-release | 3.24.4-r0 | MIT |
| apk-tools | 3.0.9-r0 | GPL-2.0-only |
| busybox | 1.37.0-r31 | GPL-2.0-only |
| busybox-binsh | 1.37.0-r31 | GPL-2.0-only |
| ca-certificates-bundle | 20261020-r0 | MPL-2.0 AND MIT |
| doas | 6.8.2-r8 | ISC |
| doas-sudo-shim | 0.2.0-r0 | ISC |
| libapk | 3.0.9-r0 | GPL-2.0-only |
| libcrypto3 | 3.5.9-r0 | Apache-2.0 |
| libssl3 | 3.5.9-r0 | Apache-2.0 |
| musl | 1.2.6-r3 | MIT |
| musl-utils | 1.2.6-r3 | MIT AND BSD-2-Clause AND GPL-2.0-or-later |
| scanelf | 1.3.9-r1 | GPL-2.0-only |
| ssl_client | 1.37.0-r31 | GPL-2.0-only |
| zlib | 1.3.2-r1 | Zlib |

## Corresponding-source release (GPL compliance)

Release URL: https://github.com/scarnecchia/webtil-linux/releases/tag/corresponding-source-v1

| Asset | Component | sha256 | Bytes | Build/install |
| --- | --- | --- | --- | --- |
| unkernel-src-v0.3.0-261130-3ef745b.tar.gz | unkernel port: kernel patches, build scripts, guest build (upstream tag archive) | 00df2f9f374e876577b256b8826fdc5ad99c82b262da0e66210b2d107747f50e | 4113778 | Build the kernel per the archive's kernel.md and guest/base/build.sh: apply kernel/patches/linux/*.patch (42 patches) onto the pristine linux-7.3.4.tar.xz tree, then build with the archive's pinned toolchain recipes; guest/base/build.sh assembles the base initramfs from busybox-static and builds dist/unkernel.wasm. |
| linux-7.3.4.tar.xz | Linux v7.3.4 stable source from kernel.org (pristine base of the unkernel kernel bundle) | b11b6df8295e8e991ff040b71aaa4994a8b55caa23b6b092907f195b5840fd1f | 162439264 | Unpack, apply the unkernel tag archive's kernel/patches/linux patches in order, then follow the archive's kernel.md build instructions (wasm arch defconfig; the shipped dist/unkernel.wasm is the upstream build product of exactly this base plus those patches). |
| busybox-1.37.0.tar.bz2 | BusyBox 1.37.0 source (busybox, busybox-binsh, ssl_client guest packages; sha512-verified against aports v3.24.4 main/busybox APKBUILD) | 3311dff32e746499f4df0d5df04d7eb396382d7e108bb9250e7b519b837043a4 | 2565764 | Unpack, apply the main/busybox/*.patch series from the aports snapshot in APKBUILD order, then build with the APKBUILD's prepare/build functions (defconfig + the pinned config fragments); abuild or manual make reproduces the guest's busybox 1.37.0-r31 binaries. |
| aports-v3.24.4.tar.gz | Alpine aports at tag v3.24.4: APKBUILDs and patches for every guest package (busybox, apk-tools, musl, pax-utils/scanelf, alpine-baselayout; alpine-baselayout's entire source lives in its APKBUILD directory) | 1c458f143d01176032644ade0248fe567e37db25df52a2069a6763c37d7f619c | 14103078 | Each main/<pkg>/APKBUILD carries the exact pins (pkgver/pkgrel, source URLs, sha512 checksums, patches, and build/install steps); build with abuild per Alpine's aports documentation. |
| apk-tools-v3.0.9-regenerated.tar.gz | apk-tools v3.0.9 source (apk-tools and libapk guest packages), deterministic git archive of upstream tag v3.0.9 | 90cbdee455ad8354dde1680a8e356e17b49a9eb5d0b1c034bc0d004b36891b13 | 394384 | Source tree of upstream tag v3.0.9 (commit f419028ee18aabcfb405400f899572fb0a949331), archived with git archive --prefix=apk-tools-v3.0.9/. Regenerated because upstream on-the-fly forge archives are not byte-stable; verify against the APKBUILD's content pins and build with main/apk-tools/APKBUILD from the aports snapshot. |
| musl-1.2.6.tar.gz | musl 1.2.6 source (musl-utils guest package; sha512-verified against aports v3.24.4 main/musl APKBUILD) | d585fd3b613c66151fc3249e8ed44f77020cb5e6c1e635a616d3f9f82460512a | 1082499 | Unpack, apply the main/musl/*.patch series from the aports snapshot, build per the APKBUILD (configure --prefix=/usr, the bundled ldconfig/getconf/getent helpers build from the APKBUILD directory sources). |
| pax-utils-1.3.9.tar.xz | pax-utils 1.3.9 source (scanelf guest package; sha512-verified against aports v3.24.4 main/pax-utils APKBUILD) | 7409f246b3c59b3e2d459d2232a6f7374469637ae6cf616c115b8d5830cab840 | 123560 | Build with meson per the APKBUILD (-Duse_seccomp=false and the APKBUILD's options); install scanelf into the guest layout. |
| frotz-2.55.tar.gz | frotz 2.55 source (the tile's dfrotz, cross-built from it; sha512-verified against aports v3.24.4 community/frotz APKBUILD) | a8c4c4d79a2aa9b39e0efbbd3e0803f1dc5ef36f75f2c2945e295d190575eb09 | 444588 | Unpack and build only the dumb interface with sound disabled: make dfrotz SOUND_TYPE=none CC='zig cc -target aarch64-linux-musl -mcpu=generic -static -O2 -s'. The resulting binary is pinned as distro.games.dfrotz in scripts/pins.json and installed as /usr/bin/dfrotz by scripts/build-guest-image.mjs; its GPL-2.0 text ships in the tile at licenses/dfrotz-GPL-2.0.txt. |
| zork1.zip | Zork I story-file distribution (DATA/ZORK1.DAT) as released by Activision for free download | 645027fb189ba8fd30daecca609e68e2bf2337b76e7b4f925ccf58778f3eac40 | 82160 | Unzip and install DATA/ZORK1.DAT verbatim as /usr/games/zork1.z3 (member sha256 0ae5ac229e79094ff368b6669356444af0f35e21d862a1baaa546989085c15fd, pinned in scripts/pins.json). The zip's README.TXT end-user license ships verbatim in the tile at licenses/zork1-EULA.txt; the `zork` wrapper script starts /usr/bin/dfrotz on it. |

## Build provenance

- `dist/unkernel.wasm`: unmodified `dist/unkernel.wasm` from the pinned npm tarball (split for delivery; bytes otherwise untouched).
- `distros/alpine.erofs`: built deterministically by scripts/build-guest-image.mjs from the pinned Alpine minirootfs, the unkernel source archive (its guest overlay, glimmer and README recipe), the pinned doas packages, a cross-built dfrotz, and the pinned Zork I story file; fixed UUID and epoch, verified by fsck.erofs and an extraction diff, byte-identical across rebuilds (check-tile.mjs --repro).
- Tile app files (tile-src/): this repository, BSD-0-style permissive intent, credited in README.md.

