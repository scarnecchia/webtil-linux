# Publish and post workflow

Tile publication requires an explicit operator request. Bluesky posting is operator-owned; agents never initiate posts.
This procedure does not run automatically during a build or a test.
All tile resources become public.

## Status

| Check | Outcome |
| --- | --- |
| Blastile real-runtime gate | Passed twice on 2026-12-02: bundled `dist-tile/` as a `.tile` CAR (`npx @dasl/atile bundle dist-tile out.tile`), loaded through Blastile's File control, previewed on real per-tile origins (`lenhfsfplmapbkqnjmqt.webtil.es` for the first publication, `xmlqdhgeopbbvwdjfxwl.webtil.es` after the review-fix update). Boot completed, the welcome script rendered (`Linux unkernel 7.3.4+`, Alpine `3.24.4`), typed commands ran (`echo blastile-gate-ok && uname -m` → `blastile-gate-ok`, `aarch64`). Console showed only Chrome's notice about the policy's own `webrtc` directive — no refused-to violations. Tile requests were exclusively same-origin: `unkernel/parts.json`, three kernel parts, the `distros/index.json` integrity index, and exactly one `distros/alpine.erofs` GET. Third pass 2026-12-02 for the Zork I deployment (per-tile origin `vqxgltwcobhdshxzkqqh.webtil.es`): boot, welcome, and typed `zork` reaching "West of House" (`Loading /usr/games/zork1.z3.`) on the rebuilt guest image; same console profile. Fourth pass for the review-fix rebuild (restored doas setuid, preserved directory modes): boot and typed `zork` again reached "West of House". |
| PDS tile-record verification | Passed 2026-12-02 for `at://did:plc:uyqnubfj3qlho6psy6uvvt6u/ing.dasl.masl/3n3nweentic2q` after the chromeless-UI update (record CID `bafyreiextwd5k6jqstiqh67ntyqcb3qtomcgodooeyxqeogcna2c6ktfsq`): 22 resources, each at or below 5 MiB, `/` serves `text/html`, manifest CID `bafyreihvaqkwpbogaua3zvqjtv25mse6b4itkqcvqppu2vb7h55wyr5ihe` present. Later CID-guarded updates at the same key: manifest `bafyreidsras2qne3prpcahq6nrxnqyrcxu42qb5wj3bgiiovxpj5cdzkem` (review fixes), manifest `bafyreihvaqkwpbogaua3zvqjtv25mse6b4itkqcvqppu2vb7h55wyr5ihe` (chromeless UI), record CID `bafyreihjvguwlxz5wsl4yq7yzb2jbvf26kdokelklry3xhcgs35hvlceja` with manifest `bafyreiejhrycev65oz5bhkhcz62ytoezx4q52bbr3g3woapxpp6fwpbfvm` (Zork I), and record CID `bafyreifisa3qlppll5orti2b6dn2e54677f2v3ujp2mkddccj4idcuw62y` with manifest `bafyreiaxs5mgh4zvn4xhryrtvivzdbqrnjplco2in73rkbgjhe5w7yncii` (review-fix rebuild: doas setuid restored, recorded directory modes preserved; 24 resources each at or below 5 MiB). |
| Compliance gate (corresponding source) | Passed 2026-12-02: `test/compliance.test.mjs` re-downloaded and hash-verified all nine release assets on `https://github.com/scarnecchia/webtil-linux/releases/tag/corresponding-source-v1` (nine after adding the frotz source and the Zork I zip for the games update); role-based coverage requires upstream source AND Alpine packaging for every GPL component; negative tests reject removed assets, falsified coverage, and unknown packages; the guest inventory is bound to the distro image hash. |
| appmosphe.re run | Boot verified twice on 2026-12-02 at https://appmosphe.re/@scarnecchia.net/3n3nweentic2q (initial publication and after the update): "Alpine ready", full welcome rendered from the published PDS blobs (the real ~19 MB first load), console clean of refused-to violations. Third boot 2026-12-02 after the Zork I update: "Alpine ready" and typed `zork` reaching "West of House" in the published tile; fourth boot after the review-fix rebuild with the same result. Operator visual confirmation pending. |
| Post-record verification | Passed 2026-12-02 for `at://did:plc:uyqnubfj3qlho6psy6uvvt6u/app.bsky.feed.post/3n3nwgv23yc27` (record CID `bafyreiexb6vcitjh7dlwxeqapglbrjtwl2efkqtlrraywlwnrgzwpjej7i`), written by the operator's explicit instruction with the operator's chosen text; read-back verified. |
| mu.social inline-rendering gate | Passed twice on 2026-12-02 at <https://mu.social/profile/scarnecchia.net/post/3n3nwgv23yc27>: the tile booted inline inside the post, reached "Alpine ready", and executed a typed command (`expr 6 \* 7` → `42`); re-verified after the chromeless-UI update — mu.social resolves the record's current manifest, so the live post kept rendering across the CID-guarded updates. Third pass after the Zork I update: booted inline and typed `zork` reached "West of House" in the live post; fourth pass after the review-fix rebuild with the same result. |
| First-tile isolation | Baseline recorded 2026-12-02 before any post: old tile record `3n3nl2mslmc2t` CID `bafyreig3sdz7l4c2bxfijrs5nkzm7qadmymo3ohswomhkrgrkr7vyw232e`, old post `3n3nmi2zht22h` CID `bafyreihgs7ftwlkaaxdjvtjjcrdlpujkhomxwvbq5xh6o5jxhwauumtzfm` (saved in `.cache/first-tile-baseline.json`, local only). Re-verify after delivery. |

Record each outcome here and in the README after the operator runs the live steps.
Include the tested manifest CID so a later publication does not obscure the result.

## Build and check

Run these commands from the repository root after dependency setup:

```sh
npm ci
node scripts/build-tile.mjs
node scripts/check-tile.mjs
node scripts/check-tile.mjs --repro
node --test test/distro-device.test.mjs test/build-preflight.test.mjs test/publish-tile.test.mjs test/post-tile.test.mjs test/compliance.test.mjs
npx playwright test
```

The Playwright configuration starts the local policy harness.
It cannot reproduce the real runtime's random origin or service worker.
`package.json` must keep `allowScripts.keytar@7.9.0` approved or the `atile` CLI fails.

## Blastile gate: required before publication

1. Build and check, then bundle the built directory into the single-file CAR form Blastile's File control accepts:
   `npx @dasl/atile bundle dist-tile /tmp/webtil-linux.tile`
2. Open [Blastile](https://make.webtil.es/), choose **File**, and load the `.tile` file. (A plain zip is rejected: Blastile wants a `.tile` CAR or an `at://` URI; **Watch** takes a source directory in the desktop app.)
3. Wait for "Alpine ready".
4. Check the welcome script output (`uname -a`, the Alpine release).
5. Type one shell command in the terminal and check it executes.
6. Check the tile frame's developer console: no CSP violations are allowed. Chrome's "Unrecognized Content-Security-Policy directive 'webrtc'" notice comes from the tile policy itself and appears for every tile under this policy.
7. Check network requests: tile traffic must be same-origin only.
8. Record the outcome before you continue.

Stop if any check fails.
Rebuild and repeat this gate after any resource change.

## Publish the tile

The repository pins `@dasl/atile`. Use its local executable through `npx` for interactive login.
Create an app password in [Bluesky settings](https://bsky.app/settings/app-passwords).
Use the app password, not the main account password.
Enter the password only at the interactive prompt.

```sh
npx atile login scarnecchia.net
```

The identity-bound stored login from the first tile is reused; run the login command only if it is missing.

Use `scripts/publish-tile.mjs` to publish `dist-tile/` with the selected account and a preselected canonical TID saved as `TILE_RKEY`:

```sh
node scripts/publish-tile.mjs --handle scarnecchia.net --did did:plc:uyqnubfj3qlho6psy6uvvt6u --tid "$TILE_RKEY" --publish --blastile-passed
```

The publisher is create-only by default and always selects a NEW record key; this repo never writes to the first tile's records.
For a later re-publish of THIS tile at the same key, add `--expected-record-cid "$EXPECTED_RECORD_CID"` (the repository record CID, not the manifest CID); it checks that CID before uploading and uses `swapRecord` to refuse concurrent changes.
Uploads are serial, with a 120-second timeout each and no automatic retries.
The publisher verifies uploaded bytes and reads back the written record before saving the directory association in `~/.atile/identifiers.json`.
If a write outcome is uncertain, read back the same key before any retry; do not select a new TID.
Keep that credential storage outside the repository and outside agent inspection.

Publication precondition: the compliance gate (`test/compliance.test.mjs`) must pass first; it verifies the public corresponding-source release by downloading and hashing every asset.

Save the printed `at://` URI as `TILE_URI` in your terminal.
This URI is public, not a credential.
For this tile it is:
`at://did:plc:uyqnubfj3qlho6psy6uvvt6u/ing.dasl.masl/3n3nweentic2q`.

1. Open `https://appmosphe.re/@scarnecchia.net/<tile-record-key>`.
2. Check the running tile visually.
3. Record the tile URI and this page URL in the README.

## Preview a Bluesky post

Choose one unused TID for the post and save it as `POST_RKEY`:

```sh
node --input-type=module -e 'import { TID } from "@atproto/common-web"; console.log(TID.nextStr())'
```

Run the helper with the public tile URI and the chosen post TID:

```sh
node scripts/post-tile.mjs --tile-uri "$TILE_URI" --rkey "$POST_RKEY"
```

The default mode reads the published tile and prints the proposed post JSON.
It does not log in or write records.
Use `--text` to replace the default post text.
The helper enforces Bluesky's text limits and takes the card title and description from the published manifest.

The post uses `app.bsky.embed.external` and the observed `external.tile` extension:

```text
external.uri = https://tiles.mu.social/profile/scarnecchia.net/post/<POST_RKEY>
external.tile = { cid: <manifest CID>, uri: <TILE_URI> }
```

The manifest CID is `ing.dasl.masl`'s `value.cid`, not the repository record's outer CID.

## Create and verify the post

After approving the preview and confirming the Blastile result, the operator runs this command. Agents never run it:

```sh
node scripts/post-tile.mjs --tile-uri "$TILE_URI" --rkey "$POST_RKEY" --publish --blastile-passed
```

Prepared values for this tile: `TILE_URI=at://did:plc:uyqnubfj3qlho6psy6uvvt6u/ing.dasl.masl/3n3nweentic2q`, `POST_RKEY=3n3nwgv23yc27`.
Supply the same `--text` value in this command if you previewed custom text.
Only explicit `--publish` mode reuses the identity-bound stored atile login; preview and `--verify-only` never access credentials or log in.
The helper uses `createRecord` with the chosen TID and reads the post back, checking the text and the complete external embed.

If a write times out or verification fails, the post might already exist.
Keep the same TID and check it without another login:

```sh
node scripts/post-tile.mjs --tile-uri "$TILE_URI" --rkey "$POST_RKEY" --verify-only
```

Do not choose another TID until you know whether the first post exists.

## mu.social inline-rendering gate

Record verification does not prove inline rendering.

1. Open the printed mu.social post URL.
2. Start the inline tile.
3. Wait for "Alpine ready" inside the post.
4. Run one shell command inside the post.
5. Record the post URL, date, manifest CID, and outcome in the README.

If the post shows only a link card, report that outcome to the operator.
Offer the working appmosphe.re page as a narrower result.
Alternatively, let the operator repost the published tile through mu.social's own UI.
The operator must explicitly accept the narrower result or complete the repost fallback.
Do not mark this gate passed from a successful record check alone.

## Isolation from the first tile

This repository is a second, independent tile.
Never import from, write to, or republish anything under the webtilR repository or its records:
tile record `ing.dasl.masl/3n3nl2mslmc2t`, post `app.bsky.feed.post/3n3nmi2zht22h`.
After delivery, read both records back and compare their CIDs against the recorded baseline.

## Runtime constraints

The tile bundles the kernel (split into 4.5 MiB-capped parts, reassembled and SHA-256-verified in the worker), the Alpine image (one same-origin GET, served from an in-memory read-only block device), vendored xterm.js, licenses, and the app files, within the 25 MiB appmosphe.re loader cap.
The kernel is passed to `createKernel()` as bytes; the SDK's bundled kernel URL fetch never happens.
The distro is never read through HTTP Range requests.
Booting needs JSPI (Chrome 137+, Firefox 153+, Safari 27+); other browsers get the explicit unsupported card.
The guest has no network and no persistent disk; state lives in the in-memory overlay and resets on reload.
A runaway guest command cannot be interrupted; close the tile.
The static fallback covers detectable boot failures, not every process-killing out-of-memory failure.

## References

- [Web Tiles authoring and publishing guide](https://webtil.es/llms.txt)
- [Web Tiles specification](https://dasl.ing/tiles.html)
- [unkernel](https://github.com/pithings/unkernel) — the WASM kernel and SDK this tile builds on
- [Bluesky rate limits](https://docs.bsky.app/docs/advanced-guides/rate-limits)
