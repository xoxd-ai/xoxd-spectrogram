# Changelog

## 1.0.1 (2026-10-19)

Public carrier release; the code, exports and Bazel targets are unchanged from 1.0.0.

- MIT `LICENSE` (as for `xoxd_theme`), shipped in `//:pkg` next to `NOTICE`.
- The registry source becomes a public, normalized release archive on
  `xoxd-ai/bazel-registry` (`scripts/export-public.py`), so consumers fetch this
  module anonymously. Its in-house dependencies (`xoxd_theme` 0.1.1,
  `tummycrypt_tinyland_composables` 1.0.0, `tummycrypt_tinyland_color_utils` 1.0.0)
  are already anonymous, so a consumer can drop any GitHub credential helper it
  carried for this module.

### Migration

1. `MODULE.bazel`: `bazel_dep(name = "xoxd_spectrogram", version = "1.0.1")`, re-pin
   the registry commit that carries it and refresh `MODULE.bazel.lock`.
2. Remove `--credential_helper` lines that existed only for `xoxd_spectrogram` or
   `xoxd_theme` 0.1.0.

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
