# xoxd_spectrogram

Bazel module `xoxd_spectrogram` 1.1.0, package name `@xoxd/spectrogram`. Design:
`docs/design/xoxd-spectrogram.md` in the XORuby deck (WF3, TIN-5108).

- `@xoxd/spectrogram/core`: Svelte-free DSP core mirroring `LiveLab::Signal`
  (periodic Hann 400 → 512-point FFT, hop 160, 16 kHz, 40 unit-sum HTK mels,
  1e-10 floor, no centre padding; librosa-default PCEN; mixup and SplitMix64).
- `@xoxd/spectrogram/render` (1.1.0): Svelte-free visualizer renderers, a raw WebGL2
  `ring` driven by spectral flux and PCEN bands, with a Canvas2D fallback, behind one
  `SpectrumRenderer` seam. Its own subpath, not re-exported by `/core` or the root, so
  a host can `import()` it into a lazy chunk. See "Renderers" below.
- `@xoxd/spectrogram/worker`: the pure message handler and `DspEngine`
  (worker when healthy, the same handler on the main thread otherwise).
- `@xoxd/spectrogram`: the above plus `createDspClient` (a plain worker
  transport speaking tinyland-composables' `useWorker` envelope over the
  bundled `dist/worker/dsp.worker.js`) and the demo components
  (LiveSpectrogram, FrameScrubber, MelFilterbank, PcenStep, MixupOp,
  RecordToTensor, RecordToTensorViewer, MixupOpViewer).

## Install (Bazel only)

The module is distributed only through `xoxd-ai/bazel-registry` (RU6); there is
no npm release. From 1.0.1 its source is a public, versioned release asset of that
registry, so a consumer needs no GitHub credential helper to fetch it. In the
consumer's `MODULE.bazel` and `BUILD.bazel`:

    bazel_dep(name = "xoxd_spectrogram", version = "1.1.0")

    npm_link_package(name = "node_modules/@xoxd/spectrogram", src = "@xoxd_spectrogram//:pkg")

Peers the consumer provides from its own lockfile, pinned exactly:
`svelte` 5.57.2, `@skeletonlabs/skeleton-svelte` 5.0.1 and `fft.js` 4.0.4.
`//:pkg` carries no npm store links of its own.

## Renderers (1.1.0)

    import { createSpectrumRenderer, webgl2Supported } from '@xoxd/spectrogram/render';
    // or lazily: const { createSpectrumRenderer } = await import('@xoxd/spectrogram/render');

    const renderer = createSpectrumRenderer(canvas, { bins: cfg.nMels, palette: 'xoxd' });
    renderer.resize(cssWidth, cssHeight, devicePixelRatio);
    // per worker batch:     for (const frame of result.pcen) renderer.pushFrame(frame);
    // per animation frame:  renderer.draw();

- `SpectrumRenderer` is `{ kind, resize, pushFrame, draw, clear, destroy }`. `draw` is
  cheap when nothing changed; call it at most once per animation frame.
- `createSpectrumRenderer` probes WebGL2 on a throwaway canvas first (hardware context
  with `failIfMajorPerformanceCaveat`, then a compile and link of the ring program), so
  a refused or broken WebGL2 leaves the host's canvas free for the Canvas2D ring.
  `createWebGL2RingRenderer` returns null instead of falling back, for hosts that keep
  their own default renderer. Probe with `webgl2Supported()` before calling it: once the
  host canvas has given a WebGL2 context, a construction failure (null, with the context
  released) leaves that canvas unable to give a 2D one, so the host's fallback needs a
  fresh canvas or a non-canvas fallback. `RENDER_API_VERSION` (1) is there for
  capability checks.
- `destroy()` deletes the GL objects and releases the context (`WEBGL_lose_context`), so
  remounts do not pile up live contexts; bring a fresh canvas to a new renderer.
- `BandFeatures` folds each frame into ring bands (at most `MAX_BANDS`, 64), a
  half-wave rectified spectral flux and slow-falling peaks, each normalised against a
  decaying running ceiling. All buffers are allocated once; a frame allocates nothing.
- `palette` is a palette name (default `xoxd`, the xoxd_theme token ramp) or a
  256-entry RGBA table from the host's own tokens; index 0 is the background.
- Reduced motion: `reducedMotion` defaults to `(prefers-reduced-motion: reduce)` and is
  followed live. While it holds, the renderer paints one static resting frame and
  ignores pushed frames.
- WebGL2 context loss is handled (`preventDefault`, then a full rebuild on
  `webglcontextrestored`). The device pixel ratio is capped by `maxDpr` (2).
- Frame-time budget: each draw's CPU cost feeds an average; sustained draws over
  `budgetMs` (4 ms) step the backing store down to 0.75 and 0.5 of full size, and a
  long calm steps it back up. `renderer.stats` reports it.

## Stack (RU1, RU13/RU13b)

Svelte 5.57.2, TypeScript 7.0.2 (the `typescript` package), Vite 8.3.3,
Vitest 5.0.3, Skeleton 5.0.1, all exact. TypeScript 7 has no in-process JS API,
so the tools that parse TypeScript in-process (svelte-package and svelte2tsx
for the declaration build, svelte2tsx inside svelte-check) load the RU13b
companion `@typescript/typescript6` through `.pnpmfile.cjs`. All type checking
runs on TypeScript 7.0.2 (`svelte-check --tsgo`). `patches/` is copied verbatim
from site.scaffold; only `svelte-check@4.7.6.patch` applies here (no SvelteKit,
no devalue). See `patches/README.md`.

## Checks

    bazelisk build //:pkg
    bazelisk test  //...       # //:test (vitest) and //:typecheck (svelte-check --tsgo + canary)
    ruby packages/xoxd_spectrogram/scripts/ruby-fixtures.rb --check   # from the deck root

`test/fixtures/ruby/*.json` are written by `scripts/ruby-fixtures.rb` from the
deck's Ruby at full precision. Do not hand-edit them. `--check` compares every
value and each signal source's `source_code_sha256` (Ripper tokens, comments and
blank lines removed); the raw `source_sha256` is recorded for provenance only, so a
comment-only edit to `LiveLab::Signal` does not stale the fixtures.

## Public release asset

`scripts/export-public.py --output DIR --registry-commit SHA --tag TAG` writes the
deterministic, narrowed `xoxd_spectrogram-<version>.tar.gz` (plus `manifest.json` and
`SHA256SUMS`) from the committed tree at `HEAD`. It leaves out the root-only
`.bazelrc`, `MODULE.bazel.lock`, the GitHub credential helper and itself. The
registry's `Public frontend release` workflow runs it at the plan's pinned commit,
verifies the bytes against the committed plan and publishes the release.
