# @pikku/harness

## 0.12.2

### Patch Changes

- ca4cffb: A harness can declare its agent (prompt, skills, tools, extensions, MCP servers, variables and a `talk`
  override) and the paths it may change. `@pikku/harness/pi` gains `piProfile`, an open conversation
  (`piSession`), and `piAgent` can fork a conversation and be steered while it builds.
- 9455d14: `@pikku/harness` now runs harnesses as well as declaring them.
  `@pikku/harness/engine` holds `runHarness` and the helpers gates use, and
  `@pikku/harness/pi` the Pi builder and gate agent. Declaring stays free of
  dependencies; running needs `@pikku/core` and `zod`. The tool runner, findings
  and redaction behind `@pikku/cli/addon-support/changes` now come from
  `@pikku/harness/engine`.
- e998bc6: A harness run with `writes` pins the commit its base named and refuses work that no longer stands on it. Talking and
  gate agents trust nothing in the project and load no MCP server or undeclared extension. A steered message Pi did not
  work on is kept and reported, extension dialogs are cancelled, and a declaration may not set `PATH`, `HOME`,
  `NODE_OPTIONS` or the like, or give an MCP server a value Pi would run as a command.
- Updated dependencies [b6537c1]
- Updated dependencies [1f7bcb9]
- Updated dependencies [aaa22ea]
- Updated dependencies [59a6219]
- Updated dependencies [e212b3e]
- Updated dependencies [5eb6060]
- Updated dependencies [4443455]
- Updated dependencies [659bddc]
- Updated dependencies [5612afc]
- Updated dependencies [d290fa8]
- Updated dependencies [5e8129e]
- Updated dependencies [a1667b5]
- Updated dependencies [82b3c3e]
- Updated dependencies [31f0f30]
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
