# Changelog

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
