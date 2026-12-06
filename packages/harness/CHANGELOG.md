# @pikku/harness

## 0.12.2

### Patch Changes

- 9455d14: `@pikku/harness` now runs harnesses as well as declaring them.
  `@pikku/harness/engine` holds `runHarness` and the helpers gates use, and
  `@pikku/harness/pi` the Pi builder and gate agent. Declaring stays free of
  dependencies; running needs `@pikku/core` and `zod`. The tool runner, findings
  and redaction behind `@pikku/cli/addon-support/changes` now come from
  `@pikku/harness/engine`.
- Updated dependencies [59a6219]
- Updated dependencies [4443455]
- Updated dependencies [258146e]
- Updated dependencies [fd86157]
  - @pikku/core@0.12.167

## 0.12.1

### Patch Changes

- d285dfc: The experimental harness declarations moved from `@pikku/core/harness` to a new
  package, `@pikku/harness` (AGPL-3.0-only). Change the import to
  `@pikku/harness` and install it as a dev dependency. `@pikku/core` no longer
  exports `./harness`, and its function meta type no longer declares `harness`,
  `failOn` or `writes`: read them through `HarnessFunctionMeta`.
