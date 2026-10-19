# xoxd_spectrogram

Bazel module `xoxd_spectrogram` 1.0.1, package name `@xoxd/spectrogram`, MIT
licensed (LICENSE, NOTICE). Version 1.0.1 is also a narrow public export: the
registry carries an immutable release archive with an integrity checksum, and
this source repository's history stays private.

- `@xoxd/spectrogram/core`: Svelte-free DSP core mirroring `LiveLab::Signal`
  (periodic Hann 400 → 512-point FFT, hop 160, 16 kHz, 40 unit-sum HTK mels,
  1e-10 floor, no centre padding; librosa-default PCEN; mixup and SplitMix64).
- `@xoxd/spectrogram/worker`: the pure message handler and `DspEngine`
  (worker when healthy, the same handler on the main thread otherwise).
- `@xoxd/spectrogram`: the above plus `createDspClient` (a plain worker
  transport speaking tinyland-composables' `useWorker` envelope over the
  bundled `dist/worker/dsp.worker.js`) and the demo components
  (LiveSpectrogram, FrameScrubber, MelFilterbank, PcenStep, MixupOp,
  RecordToTensor, RecordToTensorViewer, MixupOpViewer).

## Install (Bazel only)

The module is distributed only through `xoxd-ai/bazel-registry`; there is no
npm release and, from 1.0.1, no credential is needed to fetch it or its
in-house dependencies. In the consumer's `MODULE.bazel` and `BUILD.bazel`:

    bazel_dep(name = "xoxd_spectrogram", version = "1.0.1")

    npm_link_package(name = "node_modules/@xoxd/spectrogram", src = "@xoxd_spectrogram//:pkg")

Peers the consumer provides from its own lockfile, pinned exactly:
`svelte` 5.57.2, `@skeletonlabs/skeleton-svelte` 5.0.1 and `fft.js` 4.0.4.
`//:pkg` carries no npm store links of its own.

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
