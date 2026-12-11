# Changelog

Formal versioned releases are tracked below, newest first. History before `0.2.0`
was backfilled from git on 2026-03-15 and is grouped by delivery window rather than
release (changelog upkeep and tagging had lapsed between `0.1.0` and `0.2.0`).

## [Unreleased]

### Changed

- **A surface whose model arrives later starts with no project** (#361): a
  customizer or embed with a model URL, and the VS Code session, no longer start
  from the playground or from a project left in the URL fragment by an earlier
  visit; customizer values are kept. Every surface now boots through the same
  `init()`, which compiles nothing until a project exists, and a session
  `render` before `setProject` still fails with `no-project`. No visible change
  is intended.

## [0.8.7] - 2026-12-10

One change: a published model's first render arrives sooner.

### Changed

- **A loaded model compiles at once** (#360): a published customizer or embed,
  and a project pushed by the VS Code session, waited for the edit debounce
  (300 ms before the parameter pass, 1000 ms before the preview) before its
  first compile, as if the load were a keystroke. Every load now submits the
  parameter pass and the preview immediately; edits stay debounced. Every load
  also clears the same results: a ZIP import, a file opened from disk and a new
  file used to keep the previous model's export, loading thumbnail and 2D/3D
  flag.

## [0.8.6] - 2026-12-09

One fix: a published customizer's parameter panel no longer stays empty on a
slow first load.

### Fixed

- **A published customizer could keep its parameter panel empty** (#355): when
  the parameter pass was still queued as the first preview was submitted, as on
  a cold cache while the WASM loads, the preview cancelled it, and nothing ran it
  again. 0.8.5's reordering did not reach this path. A job no longer cancels a
  pending job of another kind, so the parameter pass, syntax checks and previews
  always complete; an export also no longer drops a pending preview, which could
  leave the viewer on an older revision (ADR 0011).

## [0.8.5] - 2026-12-08

One fix: the customizer panel fills before the first render finishes.

### Fixed

- **The customizer panel stayed empty until the first render finished** (#355):
  at boot the parameter pass ran only after the first preview, so a model with a
  slow render showed beside an empty panel. The parameter pass now runs first and
  the preview follows it, so the panel fills once the parameters are parsed. The
  model appears later by the length of that pass. An embed's `ready` message now
  arrives before the first render, carrying `parameterSet`, so a `getArtifact`
  sent on `ready` returns `available: false`; wait for `renderComplete` to fetch
  the output.

## [0.8.4] - 2026-12-07

One fix: a published customizer can download the customized model.

### Fixed

- **The customizer surface ignored `download`** (#354): only the embed surface
  read it, so a published customizer with `download: true` (the docs template
  sets it on every live customizer) had no way to save the customized model. The
  customizer now shows a download button in the export format beside "View in
  Editor", disabled until the model has rendered.

### Dependencies

- The `dompurify` override is raised to `>=3.5.0` (now 3.5.1, #352) to clear
  GHSA-qm7q-q8h9-jg8q and GHSA-hrxw-jjj6-2g2j from `npm audit --omit=dev`.
  Nothing shipped changes: the editor loads Monaco's prebuilt `min/vs`, which
  bundles its own DOMPurify, and both advisories need `SAFE_FOR_TEMPLATES`,
  which Monaco's sanitizer does not set.
- `cross-spawn` 7.0.6 to 7.1.2 (#348), `terser` 5.46.0 to 5.51.4 (#349), and
  `minimatch` refreshed within range to 11.0.10 for eslint and 10.2.6 for
  workbox-build. Development only.

## [0.8.3] - 2026-12-06

One fix: the live surfaces compile with the same features as the static one,
so a model looks the same in both.

### Fixed

- **Live surfaces compiled with `lazy-union`, the static surface without it**
  (#350, CameronBrooks11/just-the-docs-template-openscad#80): every new state had
  `lazy-union` added, even a saved one that carried no features, while the
  static surface is rendered by the OpenSCAD CLI, which enables none. A model
  whose `difference()` starts with a `for` loop showed whole in the static view
  and broken in the customizer, where only the loop's first child was kept and
  the rest were subtracted from it. New states now enable no experimental
  features, as the CLI and desktop OpenSCAD do. A saved state or share link
  that names features keeps them.

### Dependencies

- Dependabot bumped the development dependencies in three grouped updates
  (#344, #346, #347; 20 packages). No production dependency changed.

## [0.8.2] - 2026-11-14

One fix: the Action finds its own version when nested in a composite action
that was itself downloaded, as the docs engine is.

### Fixed

- **The Action took its parent's ref as its own version** (#339): nested in a
  composite action that was itself downloaded, such as a docs engine used as
  `build@v1` or `build@<sha>`, `github.action_ref` is the parent's ref, and
  the "Resolve publish artifact version" step tried to resolve it ("Unsupported
  version ref"). 0.8.1 read the action's path only when `github.action_ref`
  was empty, which is true only under a local parent (`uses: ./build`). The
  path now comes first: an explicit `version`, then the ref the path names,
  then `github.action_ref`.

## [0.8.1] - 2026-11-14

Two fixes: the Action now works nested in another composite action without a
`version` input, and `color()` with an alpha renders translucent.

### Fixed

- **The Action couldn't find its version inside a composite action** (#339):
  nested in another composite action, `github.action_ref` is empty, so the
  "Resolve publish artifact version" step stopped unless `version` was passed.
  It now reads the ref from the action's path, which the runner names after it
  (`.../_actions/CameronBrooks11/openscad-web/v0`), and logs where the ref came
  from. An explicit `version` still wins.
- **`color(c, alpha)` rendered fully opaque** (#282): the OFF parser kept the
  alpha OpenSCAD's Manifold backend writes, but the viewer built an RGB color
  attribute and an opaque material, so it never reached the screen. A model
  with translucent faces now gets an RGBA color attribute and two draw groups:
  opaque faces stay opaque and depth-writing, translucent ones blend without
  writing depth. GLB export carries the same split, as an RGBA `COLOR_0` with
  an `alphaMode: BLEND` material for the translucent faces. Translucent faces
  that overlap within one model blend in buffer order, not depth order. Fully
  opaque models are built exactly as before.

### Dependencies

- `dompurify` is raised to 3.4.17 (#332) and `compression` to 1.8.2 (#325)
  through overrides, and Dependabot bumped the rest (24 updates since 0.8.0).

## [0.8.0] - 2026-08-28

Mostly an internal-quality release. Two gates were reporting green while
checking nothing, and an audit of the remaining fourteen found one more
invariant with nothing enforcing it.

Two changes are user-visible: a static mount whose `geometry.off` came from a
tool other than OpenSCAD no longer renders near-black (#287), and switching to
the CGAL backend now says why the model's colors disappeared (#283).

### Fixed

- **`tests/` was never type-checked** (#286): `tsconfig.json` sets
  `"rootDir": "src"`, Playwright and vitest transpile without checking, and
  eslint is not type-aware — so a type-broken spec could not fail any gate.
  #284 had introduced three such errors, caught only by an out-of-band `tsc`
  run. CI also inlined its own `tsc` call rather than invoking the npm script,
  so widening the script alone would have left CI checking `src` only. The one
  error this exposed was real: a spec compared a revision against a possibly
  `undefined` value, so the assertion would have passed vacuously.

- **The perf gate could no longer fail** (#278): the committed baseline was
  captured on a workstation in June and never re-measured on a runner, while
  the gate it drives compares CI runs. Filed as flakiness, and that was
  accurate in July — but the Monaco local-AMD refactor (#272) removed a runtime
  jsDelivr fetch on 2026-08-08 and cut `appBootstrap` ~47%, after which the
  624ms budget became unreachable. Re-baselined from 15 CI runs; `appBootstrap`
  tightens to 367ms. Five diagnostic metrics regressed between July and August
  and are baselined in deliberately (#293).

- **Float `0..1` OFF face colors read as near-black** (#287): every channel was
  divided by 255, so `0.5` became `0.00196`. The OFF spec distinguishes the two
  encodings by token type rather than value, and `parts.map(Number)` discarded
  that before the decision was made. Third-party OFF only; OpenSCAD writes
  integers.

- **CGAL silently dropped a model's colors** (#283): only the Manifold backend
  writes per-face colors, so switching backends reverted a `color()` model to
  the default cameo yellow with nothing explaining why. The limitation is
  deliberate; the silence was not.

- **Build and runner configs were unchecked** (#295, #297): five of the eight
  root-level `.ts` files were in no type-check program, and the three that were
  covered were named individually — so a new config stayed unchecked until
  someone remembered to add it. Two real errors in `vite.shared.ts` blocked the
  widening and are fixed at the source.

### Changed

- `perf-baseline.json` is now generated by `scripts/perf/refresh-baseline.mjs`
  (`npm run perf:refresh`) from many harvested CI runs rather than by hand, and
  captures stamp `environment.runId` so a baseline's provenance can be checked
  against the Actions API instead of trusted (#296). The script refuses inputs
  that were not captured on CI, and refuses to write a baseline missing any
  gated metric — both routes by which the gate could silently stop gating.

- Gates are now guarded against silently ceasing to check: the type-check
  program is asserted by asking `tsc --listFiles` what it actually covers
  rather than by reading config text, and every CI job is asserted to be gated
  by the `ok` aggregator, whose `needs:` list was previously kept correct by a
  comment (#298).

## [0.7.0] - 2026-08-27

Models now render in their own `color()` across every viewer surface, and the
`static` publish path preserves those colors end to end. See #258.

### Fixed

- **Colored geometry in embedded viewers** (#258): a model using `color()`
  rendered in the viewer's default cameo yellow instead of its own colors. OFF
  already carried the colors — OpenSCAD's Manifold backend writes a per-face RGB
  suffix, and the compile surfaces already use that backend — but two things
  dropped them:
  - the viewer built per-vertex colors only when a model had **more than one**
    distinct color, so a model with a single `color()` fell back to the default
    material. It now keys off whether the source declared any color at all.
  - face colors were fed to Three.js unconverted. Three.js converts
    `material.color` from sRGB but reads a `color` attribute as already linear,
    so colored models rendered washed out — visibly paler than the same color
    applied as a material. They are now converted at the renderer boundary.
    Multi-color models, which already rendered, therefore look more saturated
    (and now match their posters). GLB export carried the same skew and is
    fixed with it.

  A model that declares any `color()` now shows those colors in place of a
  host-supplied `color` setting, matching how multi-color models already behaved.

- **3MF export wrote every base material near-black** (#285): `displaycolor` was
  built by passing `Color`'s normalized 0..1 components straight to
  `chroma.rgb()`, which expects 0..255, so green became `#000100`. The
  extruder-matching path in the same file scaled correctly, so the file held two
  conventions at once; both now share one conversion. Pre-existing, but only
  reachable in practice once `color()` started rendering.

### Changed

- `scripts/render-geometry.mjs` now renders OFF on the Manifold backend, so the
  `static` publish surface preserves `color()` too (#258). It probes the CLI for
  `--backend` and falls back — with a warning on stderr — when it is missing.
  Which backend you get otherwise depends on the release: 2021.01 does not
  accept the flag at all, 2025.03 accepts it but still defaults to CGAL (so the
  flag is what produces colored geometry there), and 2026.08 already defaults to
  Manifold (so it is a no-op that pins the behavior). The `openscad` package on
  GitHub's `ubuntu-*` runners is 2021.01 and renders colorless geometry. The
  poster gets the same backend: it is a `--render` pass, not a preview, so it
  loses `color()` on CGAL exactly as the OFF does — without this the two would
  disagree on a 2025.03 CLI, pairing colored geometry with a colorless poster.
  See [docs/PUBLISHING.md](docs/PUBLISHING.md#colored-geometry).

## [0.6.0] - 2026-07-28

### Added

- **Published project trees boot compile surfaces** (#253): a `projectRoot`
  target's boot config now carries a `project { entry, files }` list emitted by
  `deploy-configure`, and the customizer/embed surfaces hydrate every listed
  file into the compile filesystem (via the existing multi-file `setProject`
  contract) before compiling — so `use <…>` / `include <…>` between published
  project files resolve, and binary assets ride along byte-exact. Previously
  compile surfaces booted from the entry file's text alone, so any sibling
  reference silently failed (empty geometry, no error) — the live tier
  effectively supported standalone single-file models only. Malformed or
  partially unfetchable projects fail the load visibly instead of compiling a
  partial tree. Additive: single-file `source` targets and explicit `?model=`
  URLs are unchanged.

### Fixed

- **Compile errors are now visible on published surfaces** (#253): the
  customizer and embed shells render the compile error inline. Previously the
  error state existed only in the editor's footer, which published surfaces do
  not include — a failed compile left an empty viewer with no message.
- Hardening from #253's adversarial review: hydration fetch URLs percent-encode
  each path segment (filenames with `#`, `?`, `%`, or spaces load correctly);
  the publish fails loudly when a project file name would be dropped by the
  runtime's path validator (`:` or `\`), instead of shipping a config the
  runtime silently ignores; `deploy-configure` warns when a `projectRoot`
  target is assembled with a pre-0.6 artifact; and the runtime names the
  reason on the console when it drops a malformed `project` field.

## [0.5.1] - 2026-07-28

### Fixed

- **Thin-mount early library prefetch** (#248): `deploy-configure` injects a
  `<meta name="openscad-asset-base">` tag into each thin mount's `index.html`
  and the app applies it at module evaluation, before the early library
  prefetch fires. Previously the prefetch resolved against the mount instead of
  the shared runtime and 404'd (non-fatal — the compile-time fetch already went
  to the right place). Perf-neutral: the `fonts.zip` warmup prefetch stays at
  module eval.

### Added

- **Browser e2e for assembled publish output** (#244): a `publish-assembled`
  Playwright mode assembles a real multi-target site (thin compile mounts +
  shared runtime + a static mount) and asserts in a browser that a thin mount
  compiles (worker fetches `fonts.zip` from the shared runtime, guarding #240)
  and the static mount renders geometry with no WASM (guarding #241).

## [0.5.0] - 2026-07-19

### Added

- **Multi-target publish** (#239): `deploy-configure` / the publish Action now
  assemble **every** `targets[]` entry, each into its own `mountPath`, instead
  of only the first. Mount paths must be unique and non-overlapping (a mount may
  not nest inside another; `mountPath: /` only when it is the sole target). The
  `--json` output gains a `targets[]` array; top-level `outputDirPath` is
  retained for the Action.
- **Shared runtime across publish targets** (#240): with more than one compile
  target the ~13 MB runtime is assembled **once** into
  `<site>/_openscad-web/<version>/` and each target's mount is thin (a rewritten
  `index.html` pointing at it + its own project/config). A site with N models is
  roughly `runtime + N × (small payload)` instead of N runtime copies. Shared
  paths are relative (base-URL agnostic); `/_openscad-web/` is reserved. A new
  `assetBase` boot-config field points a thin mount's runtime-asset fetches at
  the shared runtime; the compile worker inherits it via its configure message.
- **Static (pre-rendered) geometry surface** (#241): a new `surface: static`
  ships a pre-rendered model to a self-contained ~0.6 MB read-only viewer with
  **no in-browser WASM compile** — for docs pages that only need to show a
  model. It takes a pre-rendered `geometry` (OFF) + optional `poster` (PNG)
  rather than a `.scad`. The new `static.html` / `src/static-entry/` self-loads
  the geometry via the existing `osc-geometry-viewer`; a static mount carries
  only the viewer chunks (no compiler/WASM/libraries). `scripts/render-geometry.mjs`
  wraps the OpenSCAD CLI to produce the OFF (+ PNG) from a `.scad`.

## [0.4.0] - 2026-07-04

### Added

- **Runtime user libraries over the L1 wire** (#195, ADR 0010): the new
  `setLibraries { libraries, requestId? }` command pushes the declarative FULL
  set of user libraries — `{name, files, meta?}`, where name is the
  `use <Name/…>` token, files are individually validated relative paths
  (content or bytes; no archives, no zip tooling anywhere), and `meta` is
  opaque passthrough for a future library manager. A runtime name SHADOWS the
  bundled library of the same name (whole-library; the bundled ZipFS is
  unmounted and demand-eligibility restored on unshadow); every runtime name
  is symlinked per job so sibling-dependency payloads work; the set is
  retained host-side and replayed across worker recycles, applied only at job
  boundaries with per-library failure containment. The mutation bumps the
  source revision, so a project that failed on the missing library recompiles
  when the set arrives, stale results drop, and `libraries-ack
{ requestId, sourceRevision }` gives exact correlation (#227 pattern).
  Additive to protocol v2; hosts feature-detect via `ready.capabilities`.

## [0.3.4] - 2026-07-03

### Added

- `setProject` ack (#227): `setProject { …, requestId? }` is answered with
  `project-ack { requestId, sourceRevision }` — the engine's assigned revision
  for that push. A host can then accept exactly that push's results instead of
  the monotonic-revision heuristic (closing the last stale-settle window), and
  a REJECTED push becomes detectable on the wire: the acked revision equals
  the previous one. Additive to protocol v2.
- Targeted cancel over the L1 wire (#226): `cancel { requestId? }` — with an
  id, only the operation started by the command carrying that id is cancelled
  (render #219 / export #216), covering the pre-spawn windows too; auto
  previews and syntax checks survive, so cancelling a slow full render no
  longer kills a concurrent save's compile. Without an id the pre-existing
  cancel-everything behavior is unchanged. Additive to protocol v2.

## [0.3.3] - 2026-07-03

### Added

- Full render over the L1 wire (#219): new `render { requestId? }` command
  drives the app's `$preview = false` render path; the terminal is the
  existing `kind: 'render'` result (echoing `requestId`, #223 convention), its
  render-quality OFF commits as the session output — so a following `export`
  converts render-quality geometry and the embedded viewer displays it.
  Additive to protocol v2.

## [0.3.2] - 2026-07-03

### Added

- Export correlation (#223): `export { format, requestId? }` — the optional id
  is echoed on every terminal of that export operation (success, failure,
  cancelled; the `OperationResult` base gains an optional `requestId`).
  Additive to protocol v2; hosts should always send one, since a superseded
  export's late terminal is otherwise indistinguishable from the current one's.

## [0.3.1] - 2026-07-03

### Fixed

- Export conversion (STL/DXF/…) failed inside a VS Code webview: the worker
  received the rendered output as a blob URL, whose origin can never match the
  webview's asset-base origin under the external-source policy (blob URLs mint
  under the webview's own opaque origin). The conversion input now ships as
  plain content, which works on every host. Found by the extension's EDH
  export test the moment v0.3.0 was vendored. Side effects: the accidental
  2 MiB cap on conversion inputs (the URL fetch path's external-source limit)
  is gone — conversions of large outputs now work — and `cancel()` during the
  input read now cancels the export instead of silently no-op'ing.

## [0.3.0] - 2026-07-03

The live-session release: the compile-capable `dist-session` distributable is
now fully host-drivable over the Layer-1 wire (protocol **v2**) — push a
multi-file project (text + binary assets), observe the result stream, trigger
exports, and fetch artifact bytes by id. This is the upstream half of the VS
Code extension's live `.scad` preview + export (epic #179; consumer epic
openscad-web-vscode#8).

### Fixed

- Export (found by #216's adversarial review; all three pre-existing in the app
  UI too): the pass-through path now keys on the output file's ACTUAL format
  instead of the format setting — a stale setting could label a DXF as a
  requested SVG; a pass-through export no longer lets a later conversion revoke
  the live output's blob URL (which broke the next conversion's worker fetch);
  and a conversion's `ArtifactRef` now carries the consumed output's
  `sourceRevision` rather than the current edit counter.
- OFF import: canonical multi-line headers (`OFF` on its own line, counts on the
  next — as emitted by Meshlab and many tools) are no longer rejected with
  "invalid vertex or face counts". The same-line form (`OFF 8 6 12`, as OpenSCAD
  exports) is unchanged.

### Changed

- The compile worker is now host-configurable (#196), so it can run from a
  same-origin `blob:` URL inside a VS Code webview (where `new Worker` of a
  cross-origin asset URL is blocked, and a blob worker's `import.meta.url` /
  `self.location` — `blob:` — can't resolve assets). The host now resolves the
  WASM URL + asset base on the main thread and injects them via a one-time
  `configure` message (`worker-bootstrap.ts` `configureWorkerBootstrap` /
  `workerConfigPayload`, `runtime/asset-urls.ts` `setRuntimeAssetBase`); the
  worker no longer derives its base from `import.meta.url`. Behavior-equivalent
  for the normal page (verified by the e2e compile suite).

### Added

- Host-driven export over the L1 wire (#216): new `export { format }` command
  (stl/off/glb/3mf/svg/dxf) drives the standard export flow; the terminal lands
  on the push stream as a `kind: 'export'` result whose `ArtifactRef` is then
  fetched via `getArtifact` (#197) — STL/3MF/GLB are now reachable from a host.
  The format is per-request (never written to the persisted export settings, so
  it cannot flip subsequent 2D previews' render format), an export converts the
  last completed output (its `ArtifactRef` carries that geometry's
  `sourceRevision`), and every rejection is a terminal failure result:
  `no-output` before a first completed compile, `export-format-mismatch` for
  the wrong dimensionality. In the session artifact, the in-page download side
  effect and the 3MF multimaterial picker are disabled (the host owns saving;
  default colors apply).
- Binary project assets in the multi-file contract (#172): `setProject` files
  are now `{path, content}` (editable text) **or** `{path, bytes}` — a binary
  asset's exact bytes as a `Uint8Array` (never base64), landing as a
  content-less `local` source whose bytes live on the session FS and are
  materialized into the compile request when referenced (ADR 0006). A project
  that `import()`s an `.stl`/`surface()`s a `.dat` can now be pushed whole over
  the wire — a binary entry point renders too, via the engine's own `import()`
  wrapper (#121). `bytes` at a text-suffix path must be valid UTF-8 and become
  an ordinary text source (hosts may read everything as buffers; invalid bytes
  at a text path reject atomically instead of silently corrupting).
  `updateFile` stays text-only (re-push binary changes via `setProject`).
- L1 session protocol **v2**: `getArtifact { artifactId, requestId }` →
  `artifact { requestId, available, artifact?, bytes? }` (#197). A host can now
  fetch a produced artifact's exact bytes by its immutable id (ADR 0008) to save
  it to disk — the one place bytes cross the session wire (display still renders
  in-process). Bytes travel as a `Uint8Array` via structured clone, never
  base64; an unknown/evicted id or a failed blob read replies `available: false`
  instead of hanging the request. Reachable formats today are what the session
  produces (OFF for 3D, SVG/DXF for 2D) — an export-trigger command for
  STL/3MF/GLB is a follow-up in epic #179.
- L1 `SessionController` (`src/session-host/`, #192): the compile counterpart of
  `ViewerController` — binds a compiling `OpenScadSession` to a `Transport`,
  validates inbound session commands and drives the session's `ProjectContract`,
  streams the session's operation results to the host, and (embedded-viewer model)
  renders a successful OFF result in-process into the session's viewer. State-free
  behind a minimal `SessionHost` seam (with an `OpenScadSession` adapter), in a new
  lint-fenced `session-host` tier.
- L1 session protocol (`src/protocol/session-transport.ts`, #191): a host-neutral
  wire protocol for driving an `OpenScadSession`'s `ProjectContract` from a webview
  — `setProject`/`updateFile`/`removeFile`/`setEntryPoint`/`cancel`/`dispose`
  inbound, with validation + DoS caps, and a push-stream `operation-result`
  outbound. Versioned by `SESSION_PROTOCOL_VERSION` (distinct from the result
  payload's `L1_PROTOCOL_VERSION`). The DOM-free L1 data types (`OperationResult`
  family, `Diagnostic`, `ArtifactRef`, `ProjectFile`) moved into
  `src/protocol/session-contract.ts` (re-exported from their prior homes) so the
  protocol stays self-contained and distributable.
- L0 protocol: a fit-aware `setNamedView` inbound message (`VIEWER_NAMED_VIEWS`:
  Diagonal/Front/Right/Back/Left/Top/Bottom) that frames the model to its bounds
  viewer-side, so a host (e.g. a VS Code extension) can offer camera presets
  without knowing the geometry's scale. Additive — advertised in
  `ready.capabilities`, no protocol-version bump. [#188]

## [0.2.0] - 2026-06-23

The first release since versioning lapsed at `0.1.0` (2026-04-05) — it captures ~127
merged PRs. Headline work: the foundation for a read-only VS Code geometry viewer
(host-neutral viewer + Layer-0 protocol, distributable as a pinned artifact), an
instance-scoped multi-session compile engine, a large `Model` decomposition, and a
broad correctness/security hardening pass. The app still self-describes as Alpha;
each merge continues to auto-deploy to GitHub Pages.

### Added — read-only viewer foundation

- Layer-0 viewer transport over a shared envelope/validation core, versioned by `VIEWER_PROTOCOL_VERSION` (ADR 0005). [#133, #134]
- Model-independent `osc-geometry-viewer` with imperative `setCamera`, optional thumbnails, theme CSS vars, and `background`/`showControls` settings. [#135, #140, #181]
- `ViewerController` + pluggable transports (iframe parent, VS Code webview, in-process), with correlated acks and `event.source`/origin hardening. [#141, #142, #180, #182]
- Standalone, distributable viewer build (`build:viewer`) with a hashed integrity manifest, the L0 protocol exported as a portable artifact, and a VS Code embedding guide. [#136, #183, #184, #185]

### Added — multi-session engine & Layer-1 contract (Gate B)

- Instance-scoped `OpenScadSession` replacing the global model singleton, with per-session compile schedulers and WASM worker backends, plus a two-session isolation capstone (ADR 0007). [#154, #156–#160]
- Layer-1 compile contract with stable artifact identity, a per-session artifact store, `getArtifact` by id, terminal `OperationResult`s, a project-mutation API, and `cancel()` (ADR 0008). [#161–#171]

### Added — product features

- OFF→GLB export via Three.js `GLTFExporter`. [#118]
- Binary-asset import end-to-end (read-only in the editor, excluded from syntax inputs). [#152, #155]
- Versioned, validated `postMessage` embed protocol with origin hardening; URL-fragment round-trip of backend/autoCompile/camera. [#92, #115]
- PWA update-available reload prompt instead of a forced reload. [#79, #93]

### Changed — architecture & refactors

- Decomposed the monolithic `Model` into `ProjectStore`, `ExportService`, `CompileCoordinator`, `LayoutController`, a `HostAdapter` side-effect seam, and typed `ProjectSource` unions; scoped persistence to a debounced durable-state seam. [#88–#105, #166, #167]
- Domain code now depends on a narrow `ProjectFileSystem`; diagnostics are host-neutral (Monaco removed from the domain). [#81, #97]
- Enforced architectural import boundaries and a no-DOM rule for the compile/state engine via lint; boot chunk-splitting (Monaco/Three) + deferred shell imports; semantic color-token palette. [#106, #107, #108, #109]

### Fixed — robustness, lifecycle & correctness

- Runner: recover a wedged worker on timeout, deterministic debounce/supersede, split queue-wait vs execution budgets, per-job output routing, source-revision stamping to drop stale results. [#72, #73, #99, #111, #139]
- Compile/export: recheck staleness after data-url reads, revoke leaked blob URLs, dedicated export channel, cancel in-flight render on supersede, settle every terminal path. [#112, #117, #127, #130, #149]
- State/persistence: flush on tab hide/close, roll back deep mutations on throw, revoke object URLs on manual download. [#145, #147, #148]
- Editor/diagnostics: paste via Ctrl/Cmd+V, dispose project-scoped Monaco models, route markers per model/source path. [#70, #116, #129, #146]
- Service worker: order the CacheFirst large-asset route before the broad stale-while-revalidate. [#144]

### Security

- Validate and bound imported ZIP archives; enforce import size limits while streaming (not after buffering); harden runtime asset fetches; validate customizer values before building `-D` args. [#75, #76, #77, #150]

### Build, CI & tooling

- Unified `ok` CI gate + conservative dependabot auto-merge; gzipped bundle-size budgets; per-module coverage thresholds; Firefox e2e smoke matrix + nested-ZIP project e2e; routine dependency updates. [#87, #94, #96, #151]

### Docs

- Architecture/boundary/lifecycle docs and ADRs 0005/0007/0008 (+ project-contract decisions); service-worker precache rationale. [#84, #114, #131, #132, #154, #161, #171]

### Chore

- Removed the last fork-me ribbon remnant and neutralized the default model's welcome comment. [#186]

## [0.1.0] - 2026-04-05

Tagged release snapshot; no changelog was recorded at the time. The backfilled
history below covers the work it contained.

## 2026-03-11 to 2026-03-15

Major platform modernization, bundler migration, and production hardening.

- Platform and CI: renamed the package to `openscad-web`, raised the baseline to Node 24, tracked `package-lock.json`, added GitHub Actions CI and Pages deploy workflows, added `verify`, `typecheck`, and Prettier gates, and hardened deploy/test caching.
- Runtime architecture: introduced an explicit runner/runtime boundary, rebuilt the filesystem layer around canonical BrowserFS mounts and generated library metadata, and fixed worker lifecycle, timer, and initial-preview boot issues.
- Product features: added URL modes and customizer publishing, an inline 2D SVG viewer with DXF placeholder handling, and a faster immediate boot preview path.
- UI rewrite: migrated the application shell and panels from the legacy React/PrimeReact structure to Lit web components, then completed the viewer transition from `model-viewer` to Three.js.
- Testing and tooling: added a proper unit-test harness, raised coverage, migrated unit tests from Jest to Vitest, migrated browser E2E from `jest-puppeteer` to Playwright, and added production performance capture/baseline tooling.
- Build pipeline: extracted asset packaging and service worker generation into explicit Node scripts, then cut over app and worker bundling from webpack to Vite.
- Runtime asset delivery: moved OpenSCAD JS/WASM assets into the Vite asset graph, removed legacy public runtime artifacts, standardized runtime asset URL handling, and aligned service worker generation with the new build.
- Hardening: enforced true production-mode Vite builds, completed contributor/deployment/security documentation, normalized compile/render error UX, tightened external source loading rules, cleaned up third-party notices, removed stale shipped assets, and improved accessibility semantics across the shell.

## 2025-08 to 2026-01

Library build and compatibility maintenance.

- Library packaging: replaced the older Makefile-driven library flow with a metadata-driven library build pipeline centered on `libs-config.json`.
- Stability: repaired follow-up issues from the library-build refactor, including test failures and accidental config churn.
- Compatibility: disabled Monaco on Android user agents to avoid unsupported editor behavior on that platform.
- Repo maintenance: added a pull request template and continued routine GitHub Actions dependency updates.

## 2025-01 to 2025-04

Module baseline and CI/runtime maintenance.

- Modules: migrated the codebase from CommonJS to ESM.
- Export behavior: switched the default export target to STL.
- WASM and test stability: updated the default WASM build URL and adjusted Puppeteer sandboxing for CI reliability.
- CI platform: merged Node 24 and Ubuntu 24.04 runner compatibility work.

## 2024-10 to 2024-12

Offline support, export overhaul, and major viewer/customizer expansion.

- Offline/PWA: added Workbox-based offline support and service worker generation, then tightened precache filtering.
- WASM lifecycle: pinned the runtime to the last known-good WASM build and documented support for custom WASM builds.
- Viewer and export pipeline: removed `react-stl-viewer`, aligned viewer orientation with OpenSCAD, added synchronized axes and quick views, improved lighting, defaulted exports to GLB during this period, and added/fixed 3MF and multimaterial export flows.
- Interaction model: restored settings, added render-complete sound, made F5/F6 shortcuts global, improved demo loading, preserved filenames through export, and allowed editing of bundled files again.
- URL and app flow: moved URL updates to `history.replaceState`, added basic URL loading support, and expanded end-to-end coverage for library-backed models and customizer flows.
- Worker and loading behavior: replaced Rollup with webpack for the web worker and added blurhash-based loading previews.

## 2024-07 to 2024-09

Customizer and asset-pipeline expansion.

- Customizer: introduced the customizer experience and follow-up style fixes.
- Asset packaging: added `build-openscad-wasm.sh`, removed the old inline worker artifact, and fixed WASM shell-script safety issues.
- Libraries and fonts: added the lasercut library, shipped Noto font support, and tuned bundled font scope to avoid oversized archives.
- CI and polish: added the first GitHub Actions build workflow and fixed several HTML, CSS, and homepage-link issues.

## 2024-05 to 2024-06

WASM refresh, library growth, and URL/runtime improvements.

- WASM: refreshed the bundled OpenSCAD snapshot to the 2024-05-29 build, then switched to always building against the latest snapshot before later pinning behavior changed again.
- Libraries: added brailleSCAD, boltsparts, and OpenSCAD-Snippet, plus related documentation links.
- URL state: compressed fragment state with gzip and standardized library naming around BelfrySCAD/BOSL2.
- Mobile and editor compatibility: disabled Monaco on iOS and improved the fallback/editor experience there.
- File resolution: fixed TS issues, stopped skipping NopSCAD tests, rendered files from their original path so relative imports would resolve correctly, and corrected bundled-file line offsets.

## 2023-10 to 2024-03

Dependency and packaging maintenance on the original app architecture.

- Styling: bundled PrimeReact CSS locally instead of relying on external links.
- Libraries: added `pathbuilder` and `openscad_attachable_text3d`.
- Runtime fix: repaired missing `src/wasm/openscad.js` resolution.

## 2023-03 to 2023-08

Initial public web playground launch.

- Foundation: created the first React + TypeScript application skeleton, established licensing files, and wired initial dependency download/build behavior.
- Editing and execution: added the Monaco-based SCAD editor with autocomplete, initial syntax checking, preview vs. full render flow, logs/widgets, and early filesystem/worker refactors.
- Viewer stack: introduced the original STL preview path via `react-stl-viewer`.
- State and UX: added URL-fragment state persistence, localStorage persistence for installed PWAs, mobile/iOS layout fixes, help/actions/settings UI, bundled examples, asset prefetching, library metadata, and download warnings.
- File handling: standardized running user work from `/home`, adjusted how bundled files were copied/executed, and repaired autocomplete and builtins coverage around those filesystem changes.
- Build and compatibility: switched the project to webpack, hardened WASM fetching, based downloads on the current SCAD filename, pinned PrimeReact for compatibility, and updated the WASM archive link.

## 2023-03-24

Project inception.

- Initial commit created the repository.
