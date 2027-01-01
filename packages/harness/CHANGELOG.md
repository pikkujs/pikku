# @pikku/harness

## 0.12.9

### Patch Changes

- 97f3cd0: The folder a project keeps its references, plan and page compares in is now `assets/` (was `artifacts/`), and the `artifacts` specialist is now `assets`.
- Updated dependencies [efefffc]
- Updated dependencies [a4496a7]
- Updated dependencies [553f2ed]
- Updated dependencies [811772b]
- Updated dependencies [cb7c9d7]
- Updated dependencies [f578edf]
  - @pikku/core@0.12.182

## 0.12.8

### Patch Changes

- 26cf5d0: `@pikku/harness` is now MIT instead of AGPL-3.0-only, so a harness you write with it can have any licence you choose. Versions already published keep the licence they were published under.
- fb96fd7: Streamed agent reasoning reaches the client with its text; it arrived empty. A remote addon credential that is an object is refused instead of being sent as `[object Object]`. Binary data sent on an event stream is written as its text on every server. The Cloudflare workflow client rejects an unsupported call instead of throwing at once. The flow `groupBy` function accepts values such as `constructor` and tells objects apart. A missing schema validator is reported as an error with a stack. Every line of a text sent on an event stream stays in its one event on Express, Fastify and uws. Output read from a child process keeps letters that arrive in two pieces.
- Updated dependencies [7f2ddba]
- Updated dependencies [e310c57]
- Updated dependencies [cd65d07]
- Updated dependencies [aa1eebd]
- Updated dependencies [ff9b06d]
- Updated dependencies [a467492]
- Updated dependencies [7447dd8]
- Updated dependencies [c10a8b2]
- Updated dependencies [4e73fb7]
- Updated dependencies [2ebaed0]
- Updated dependencies [ec06d46]
- Updated dependencies [7d9a689]
- Updated dependencies [2c9a150]
- Updated dependencies [6b12a2d]
- Updated dependencies [cb3441c]
- Updated dependencies [10137ee]
- Updated dependencies [3deb655]
- Updated dependencies [e8fc9d3]
- Updated dependencies [6df5720]
- Updated dependencies [61bdf54]
- Updated dependencies [4c9120e]
- Updated dependencies [fb96fd7]
- Updated dependencies [992857b]
- Updated dependencies [18d38f9]
- Updated dependencies [f21ded5]
- Updated dependencies [8bdea52]
- Updated dependencies [d7a3367]
- Updated dependencies [2b5753b]
- Updated dependencies [23b118b]
- Updated dependencies [b049039]
- Updated dependencies [386cbbc]
- Updated dependencies [216799c]
- Updated dependencies [6b3af55]
- Updated dependencies [0e1dd70]
- Updated dependencies [fb245ca]
- Updated dependencies [a6a12fd]
- Updated dependencies [9eeb796]
  - @pikku/core@0.12.181

## 0.12.7

### Patch Changes

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.
- Updated dependencies [7e59d26]
- Updated dependencies [f94d02a]
- Updated dependencies [1ecc75b]
- Updated dependencies [382dc58]
- Updated dependencies [7762181]
- Updated dependencies [3d3decf]
- Updated dependencies [38efe5f]
- Updated dependencies [43af444]
- Updated dependencies [7762181]
- Updated dependencies [7d89452]
- Updated dependencies [1106fa4]
- Updated dependencies [81b4e3a]
- Updated dependencies [b7795e4]
- Updated dependencies [bc2d77d]
- Updated dependencies [38efe5f]
- Updated dependencies [db3652b]
- Updated dependencies [fe5ce90]
- Updated dependencies [1ec5dbd]
- Updated dependencies [1106fa4]
- Updated dependencies [a001d76]
- Updated dependencies [b144576]
  - @pikku/core@0.12.176

## 0.12.6

### Patch Changes

- e07d1ba: Discover harnesses by asset media type with `pikku graph asset image/png`. Let a trusted host run a harness against isolated outputs without requiring Git commits. Bind read-only research tools to a harness run and revoke access when it stops.
- Updated dependencies [c24062c]
  - @pikku/core@0.12.173

## 0.12.5

### Patch Changes

- d758611: A harness workflow can run as a step of another workflow, and `pikkuWorkflowFunc({ queue: { batchSize } })` sets the worker config of that workflow's orchestrator queue
- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.
- Updated dependencies [757c808]
- Updated dependencies [eeb87ec]
- Updated dependencies [c4b5307]
- Updated dependencies [d758611]
- Updated dependencies [13806d4]
- Updated dependencies [92388cb]
- Updated dependencies [c338992]
- Updated dependencies [f3e1500]
- Updated dependencies [05597fd]
- Updated dependencies [cb15d73]
  - @pikku/core@0.12.171

## 0.12.4

### Patch Changes

- 33728e3: `pikkuWorkflowComplexFunc` is removed. A workflow is a `pikkuWorkflowFunc` (compiled to a graph), a `pikkuWorkflowGraph` or a `pikkuScenario`, and the runtime runs only the compiled graph: a workflow whose meta has no graph fails when it starts, naming the workflow, instead of running its TypeScript body. A call to `pikkuWorkflowComplexFunc` fails `pikku all` with `PKU643`, which used to say complex workflows were not allowed, and `allow.complexWorkflows` is refused in `pikku.config.json`. Also removed: the inline form `workflow.do(name, async () => …)` (move the closure into a pikku function and call it by name), `InlineStepMeta`, the `'inline'` graph flow, the `'complex'` workflow source and the `dsl` field of workflow meta. A harness run is now a compiled workflow: declare it with `pikkuHarnessWorkflowFunc({ harness })`, which compiles to a graph of one `wireCall` to `runHarness`, and host it with `harnessRunExtension(setup)` from `@pikku/harness/engine`, which gives a harness workflow's wire `runHarness` and records each closure as an inline step. See `docs/MIGRATION.md`.

  A workflow's function can no longer be called by name (`rpc.invoke`, RPC, HTTP, a queue): it is started, and a call as a function fails with a `BadRequestError`. A run whose workflow no longer exists is marked `failed` (`WORKFLOW_NOT_FOUND`) instead of staying `running`. `PikkuWorkflowService.addRunExtension` adds a run extension, and a service now holds several (scenarios and harness runs together); `setRunExtension` is deprecated and adds rather than replaces.

- Updated dependencies [f4ad4a5]
- Updated dependencies [ecbbc3e]
- Updated dependencies [efd1e60]
- Updated dependencies [5c88547]
- Updated dependencies [3129e14]
- Updated dependencies [d654312]
- Updated dependencies [1870ef4]
- Updated dependencies [d53e6cd]
- Updated dependencies [853926a]
- Updated dependencies [88937cb]
- Updated dependencies [a317cc1]
- Updated dependencies [33728e3]
- Updated dependencies [417266e]
- Updated dependencies [cac979e]
- Updated dependencies [fddca48]
- Updated dependencies [79a22df]
  - @pikku/core@0.12.170

## 0.12.3

### Patch Changes

- 88b3e8a: `pikkuHarnessReference` declares a kind of source a project is rebuilt from (how it is gathered, which skill plans from it, how the build is checked against it), and `readReferences` from `@pikku/harness/engine` lists the references a project has gathered, from each one's `artifacts/references/<id>/reference.json`.
- a7502da: The tree snapshot a harness run takes before and after each gate no longer ends the run as infra when a file `git status` listed is gone by the time it is hashed (an editor's, a formatter's or a dev server's temporary file in a live checkout). The file is left out as a deleted one is, and the others are hashed again.
- c96c2b8: A harness can declare its tries, a gate can run after the others pass, a question can park the run on an approval, and an intake harness is built from the references it is given.
- 658e05a: `@pikku/harness/intakes/website` holds the website intake: `websiteReference` (its `gather` runs `pikku ui pages capture` itself and waits for it), the capture check, and the gates and rules for the plan made from the capture (evidence, shape, and a model reading the plan after those). The capture check no longer fails a real capture on a sitemap that lists dead addresses, accepts AVIF, ICO, BMP and doctype SVG pictures, and leaves short pages out of the text-ratio check.
- ad851d6: `piPlanReviewer` reviews a site plan against the planning rules with one Pi turn (no tools, no skills, nothing from the folder it runs in), and `planReviewHandler` serves the same review over HTTP (POST `{question, context}`, answered `{problems}`).
- fe24f3c: The planning rules and the plan reviewer no longer push a clone's application forms out of the database. "No table without a seed" is about the original site's own content (events, rates, testimonials); a table for what visitors send, with its owner-only collections, and the owner and sign-in data are planned as tables, and visitor answers are never stored as files or in storage buckets instead.

  The website intake (the reference, the capture check, the plan's evidence and shape gates, and the plan review question) now lives in `@pikku/harness` at `@pikku/harness/intakes/website`. The changes CLI no longer knows about websites and no longer checks a clone's plan when it is filed: the intake harness gates do. `planStructureGate` stays with the changes CLI and is exported from `@pikku/cli/addon-support/changes`; `--checked` is still accepted and does nothing.

- 01bc054: A retry no longer attaches every image a finding names: left-over files are not evidence, and at most 8 pictures go to the model.
- Updated dependencies [5e7a281]
- Updated dependencies [ea76001]
- Updated dependencies [225d384]
- Updated dependencies [866800f]
- Updated dependencies [0b7fd41]
- Updated dependencies [984aa01]
- Updated dependencies [e1951a8]
- Updated dependencies [c341865]
- Updated dependencies [5ae7449]
- Updated dependencies [8100875]
- Updated dependencies [ce936a4]
- Updated dependencies [dbfc0f8]
- Updated dependencies [5614852]
- Updated dependencies [968ded4]
- Updated dependencies [3ec904b]
- Updated dependencies [59ccda3]
- Updated dependencies [394ef48]
- Updated dependencies [5988f1a]
- Updated dependencies [40dff36]
- Updated dependencies [cc87e19]
- Updated dependencies [4359160]
- Updated dependencies [dfe6dc6]
- Updated dependencies [7e232c1]
- Updated dependencies [0c92dea]
  - @pikku/core@0.12.168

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
