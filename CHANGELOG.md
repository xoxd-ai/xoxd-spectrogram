# Changelog

## 1.1.0 (2026-10-20)

Minor, non-breaking: visualizer renderers on a new Svelte-free subpath,
`@xoxd/spectrogram/render` (roachbait.band RB-065, TIN-6740). Nothing existing changes
shape or behaviour; `/core`, `/worker` and the root export exactly what 1.0.1 did
(the bundled worker is now minified; see Changed).

### Added

- `WebGL2RingRenderer`: raw WebGL2 (no scene graph) mirrored band ring driven by
  spectral flux and PCEN bands. One program, one empty vertex array (a full-screen
  triangle from `gl_VertexID`), one 256x1 palette texture; per draw two preallocated
  `Float32Array` uploads, three scalars and one draw call. DPR-aware, context-loss
  recovery (`stats.failed` when a rebuild after restore fails), a viewport that follows
  the drawing buffer the browser gave, a reduced-motion static frame, and a frame-time
  budget that steps the backing store down (1, 0.75, 0.5). A scale step resizes at the
  start of a draw, before it paints. `draw()` is called on every animation frame while
  animating (see the seam's JSDoc); the recommended loop is
  `requestAnimationFrame((t) => renderer.draw(t))`.
  - With the rAF timestamp (`draw(time)`), a frame's cost is the larger of its paint's
    CPU time and how late the next timestamp came, since GPU work runs after `draw()`
    returns. "Late" is measured against the 8th-fastest of the last 120 frame
    intervals, after a 30-interval warm-up and once 30 more are remembered, and an
    interval over 4 times that estimate is a gap (a throttled or hidden tab), not
    lateness. A lasting rate change (a 30 fps power-saving cap, a 120 to 60 Hz drop) is
    learnt as the new refresh about 120 frames in; if the store stepped down on the way,
    the budget then resets to full size, at most once per 120 frames.
  - Without it (`draw()`), the cost is the paint's CPU time alone: a draw that starts
    late is never read as a late frame, and a GPU-bound device is not detected.
- `Canvas2DRingRenderer`: the same ring on Canvas2D, the fallback where WebGL2 is
  absent or refused.
- `createSpectrumRenderer`, `createWebGL2RingRenderer`, `createCanvas2DRingRenderer`
  (each returns a `RingRenderer`, or null), `webgl2Supported` (a probe on a throwaway
  canvas; a success is memoised, a failure is retried) and `RENDER_API_VERSION`.
- `BandFeatures` (bands, spectral flux, held peaks; allocation-free per frame),
  `bandEdges`, `MAX_BANDS`, `FrameBudget`, `BUDGET_SCALES`, `paletteTable`,
  `rendererBackingSize`, `REDUCED_MOTION_QUERY`, the ring's GLSL ES 3.00 sources
  (`RING_VERTEX_SHADER`, `RING_FRAGMENT_SHADER`) and `RING_UNIFORMS`.
- Types: `SpectrumRenderer`, `RingRenderer` (the seam plus `stats`), `RendererKind`,
  `VisualizerMode`, `RingRendererOptions`, `RendererStats`, `MotionQuery`,
  `CreateRendererOptions`, `ContextSource`, `RingCanvas2D`, `FeatureOptions`,
  `BudgetOptions` and `RingUniform`.
- This list is the whole `/render` surface. The WebGL plumbing (`gl.ts`) and the
  budget's frame-interval helper stay internal.
- All of the above are exported from `@xoxd/spectrogram/render` only. Neither `/core`
  nor the root re-exports them, so a host that imports the root statically (for
  `createDspClient`) and `import()`s `/render` gets the renderer in its own lazy chunk.
  Tests use a headless WebGL2 recorder (`test/render/gl-mock.ts`).
- `destroy()` releases the WebGL2 context, and a construction failure in
  `createWebGL2RingRenderer` releases the context it took before returning null. In
  that case the canvas cannot give a 2D context, so `createSpectrumRenderer` returns
  null too and the host needs a fresh canvas for Canvas2D.

### Changed

- `dist/worker/dsp.worker.js` is minified. Its behaviour and message protocol are
  unchanged. It no longer embeds module paths such as `node_modules/fft.js/lib/fft.js`;
  NOTICE still carries the fft.js MIT attribution.

### Migration

1. `MODULE.bazel`: `bazel_dep(name = "xoxd_spectrogram", version = "1.1.0")`, re-pin
   `xoxd-ai/bazel-registry` to a commit carrying 1.1.0, then refresh `MODULE.bazel.lock`.
2. No code change is required. To adopt the ring, import from
   `@xoxd/spectrogram/render` and pass `createSpectrumRenderer` (or
   `createWebGL2RingRenderer` after `webgl2Supported()`, keeping your own fallback)
   where you create a renderer.

## 1.0.1 (2026-10-19)

Public release asset (operator ruling 4, 2026-10-19). No API or behaviour change.

- Published as a narrowed public release asset of `xoxd-ai/bazel-registry`
  (`xoxd-spectrogram-public-v1.0.1`), following the `xoxd_theme` 0.1.1 pattern. The
  source repository stays private.
- Adds `LICENSE` (MIT, as `xoxd_theme`) and `scripts/export-public.py`, the
  deterministic exporter the registry release workflow runs.

### Migration

1. `MODULE.bazel`: `bazel_dep(name = "xoxd_spectrogram", version = "1.0.1")` and
   re-pin `xoxd-ai/bazel-registry` to a commit carrying 1.0.1, then refresh
   `MODULE.bazel.lock`.
2. Drop any GitHub credential helper kept only to fetch this module.

## 1.0.0 (2026-10-15)

Major release for the estate RU1 stack (RU10). The public API (exports, components,
DSP core and worker protocol) is unchanged apart from two additions from the deck.

### Breaking

- Peers are exact: `svelte` 5.57.2 (was `^5.57.1`), `@skeletonlabs/skeleton-svelte`
  5.0.1, `fft.js` 4.0.4.
- The `@tummycrypt/tinyland-composables` and `@tummycrypt/tinyland-color-utils`
  peer entries are removed from package.json. In-house packages come only from
  the Bazel module graph (RU6): `tummycrypt_tinyland_composables` 1.0.0 and
  `tummycrypt_tinyland_color_utils` 1.0.0, plus `xoxd_theme` 0.1.1.
- Built with TypeScript 7.0.2, Vite 8.3.3 and Vitest 5.0.3. The declaration build
  (svelte-package) runs on the RU13b companion `@typescript/typescript6`; type
  checking is `svelte-check --tsgo` on TypeScript 7.0.2.
- `@xoxd_spectrogram//:typecheck` is now a test suite (`svelte_check_test` and a
  seeded-error `svelte_check_canary_test`), not a build target. Run it with
  `bazel test`.
- `//:pkg` no longer wraps the output in a `js_library`, so it forwards no npm
  store links.

### Added

- `RecordToTensorViewer` and `MixupOpViewer` components and their types, and the
  comment-insensitive fixture drift check (`source_code_sha256`), reconciled from
  the XORuby deck copy (`packages/xoxd_spectrogram` at xoruby-2026 ef198e4).

### Migration

1. `MODULE.bazel`: `bazel_dep(name = "xoxd_spectrogram", version = "1.0.0")`, and
   move `tummycrypt_tinyland_composables` and `tummycrypt_tinyland_color_utils` to
   1.0.0 (MVS selects them anyway). Drop any `local_path_override` for this module
   once the registry entry is live, then refresh `MODULE.bazel.lock`.
2. Pin `svelte` 5.57.2 exactly in the consumer's package.json.
3. Build the typecheck with `bazel test @xoxd_spectrogram//:typecheck` instead of
   `bazel build`.

## 0.1.0 (2026-10-02)

- Initial module: DSP core, worker, demo components (TIN-5108).
