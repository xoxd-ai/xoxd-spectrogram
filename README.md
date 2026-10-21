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
    // per worker batch, requested with { samples, withPcen: true } (pcen is absent otherwise):
    //   for (const frame of result.pcen ?? []) renderer.pushFrame(frame);
    // per animation frame, while animating:  requestAnimationFrame((t) => renderer.draw(t));

- `SpectrumRenderer` is `{ kind, resize, pushFrame, draw, clear, destroy }`. The
  factories return a `RingRenderer`: that seam plus a live `stats` (`RendererStats`).
  `draw` is cheap when nothing changed. Call it on every animation frame from
  `requestAnimationFrame` while animating, including frames where no worker batch
  arrived, and stop calling it when paused; the frame-time budget reads the interval
  between calls, so drawing only when data lands would read as late frames. Pass the
  `requestAnimationFrame` timestamp as `draw(time)` (on every call or on none): the
  interval is then measured from that vsync-aligned timestamp instead of the clock when
  `draw` starts, so a draw that starts late is not mistaken for a short or late frame.
- `createSpectrumRenderer` probes WebGL2 on a throwaway canvas first (hardware context
  with `failIfMajorPerformanceCaveat`, then a compile and link of the ring program), so
  a refused or broken WebGL2 leaves the host's canvas free for the Canvas2D ring.
  `webgl2Supported()` memoises only a success; a failed probe is retried on the next
  call. One case still returns null although Canvas2D exists: the probe passes but the
  WebGL2 renderer cannot be built on the host's canvas (the context lost, or the GPU
  process gone, in between). That canvas is then bound to WebGL2 and cannot give a 2D
  context, so on null bring a fresh canvas (`createCanvas2DRingRenderer` on it) or a
  non-canvas fallback. `createWebGL2RingRenderer` returns null instead of falling back,
  for hosts that keep their own default renderer, with the same caveat for its canvas.
  `RENDER_API_VERSION` (1) is there for capability checks.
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
  `webglcontextrestored`). If the rebuild fails, `stats.failed` turns true and the
  renderer paints nothing more; destroy it and bring a fresh canvas. The device pixel
  ratio is capped by `maxDpr` (2), and the viewport follows the drawing buffer the
  browser actually gave (it clamps oversized backing stores).
- Frame-time budget: GPU work runs after `draw()` returns, so a frame's cost is the
  larger of its paint's CPU time and how late the next `draw()` call came: the interval
  (between rAF timestamps when `draw(time)` gets them, else between draw starts) minus
  the refresh estimate, once it passes 1.5 times that. The refresh estimate is the
  8th-fastest of the last 120 intervals, so a few short intervals from a draw that
  started late do not move it. Sustained averages over `budgetMs` (4 ms) step the
  backing store down to 0.75 and 0.5 of full size, and a long calm steps it back up.
  The resize happens at the start of a draw, before it paints. Because the refresh
  estimate looks back only 120 frames, a lasting rate change (a 30 fps power-saving
  cap, a variable-refresh display dropping from 120 to 60 Hz) is learnt about 120
  frames in (2 to 4 s); the step-downs until then are known to have been the new rate,
  so the budget resets and the store returns to full size at once. Limits: a device
  that is fill-rate bound at a steady rate, from its very first frame or still after it
  has stepped down, comes to look like a slower display and is not held stepped down,
  and late frames caused by other work on the page count too. `renderer.stats` reports
  it.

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
