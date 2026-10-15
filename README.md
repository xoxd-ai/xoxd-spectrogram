# xoxd_spectrogram

Bazel module `xoxd_spectrogram` 0.1.0, npm name `@xoxd/spectrogram`. Design:
`docs/design/xoxd-spectrogram.md` in the XORuby deck (WF3, TIN-5108).

- `@xoxd/spectrogram/core`: Svelte-free DSP core mirroring `LiveLab::Signal`
  (periodic Hann 400 → 512-point FFT, hop 160, 16 kHz, 40 unit-sum HTK mels,
  1e-10 floor, no centre padding; librosa-default PCEN; mixup and SplitMix64).
- `@xoxd/spectrogram/worker`: the pure message handler and `DspEngine`
  (worker when healthy, the same handler on the main thread otherwise).
- `@xoxd/spectrogram`: the above plus `createDspClient` (tinyland-composables
  `useWorker` over the bundled `dist/worker/dsp.worker.js`).

Components (LiveSpectrogram, FrameScrubber, MelFilterbank, PcenStep, MixupOp,
RecordToTensor) land next; see the design doc, section 5.

## Checks

    bazelisk build @xoxd_spectrogram//:pkg @xoxd_spectrogram//:typecheck
    bazelisk test  @xoxd_spectrogram//:test
    ruby packages/xoxd_spectrogram/scripts/ruby-fixtures.rb --check   # from the deck root

`test/fixtures/ruby/*.json` are written by `scripts/ruby-fixtures.rb` from the
deck's Ruby at full precision. Do not hand-edit them. `--check` compares every
value and each signal source's `source_code_sha256` (Ripper tokens, comments and
blank lines removed); the raw `source_sha256` is recorded for provenance only, so a
comment-only edit to `LiveLab::Signal` does not stale the fixtures.
