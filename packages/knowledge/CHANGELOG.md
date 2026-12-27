# @pikku/knowledge

## 0.12.26

### Patch Changes

- 81b4e3a: Node.js 26 is now the minimum. Node 24 and older are no longer supported. Projects and addons that `pikku` creates depend on `@types/node` 26.

## 0.12.25

### Patch Changes

- f3e1500: Refresh third-party dependencies across the workspace. The Vite plugins now accept Vite 8, the browser service accepts Puppeteer Core 26.2.0, and React Email accepts Paraglide 3, Magic String 1 and Oxc Parser 0.163 alongside the existing peer versions.

## 0.12.24

### Patch Changes

- 63a6031: A `pikkuScenario` body now compiles to a graph under the workflow DSL rules, and the runtime runs only that graph. The graph holds each scenario call as one generic `wireCall` node (a wire method name and expression arguments) that core calls without knowing what it does; `@pikku/test` provides the methods, resolves the virtual user a call names, and fails a step whose virtual user the run was not given. Only the scenario API compiles to a `wireCall`, and the scenario's meta lists them as `wireMethods`. `virtualUsers.x` in a guard reads the run's wire. What the compiler cannot convert fails the build with `PKU679`, worded for a scenario author:

  - a scenario takes no services: `{ logger }`, `{ config }` and `logger.*` are refused (`PKU673` now lists every destructured service). Log from a `pikkuScenarioStep`, or assert on a step's result.
  - an inline `scenario.do(name, async () => …)` closure, and a bare `virtualUsers.x.invoke(…)` or `.converse(…)`, are refused. Move the call into a `pikkuScenarioStep`.
  - a virtual user that is computed (`virtualUsers.a ?? virtualUsers.b`, `Object.values(virtualUsers)[0]`), `Date.now()`, `JSON.parse`, a module const that is not a literal and a computed object key are refused. A regular expression in `expectError`'s `matches` is refused too: write the text the message must contain. A `virtualUser` must be `virtualUsers.x` of the scenario's own third parameter, or a `const` name taken from it (a lookalike, a value from `data` or a step result, a destructuring default or a shadowed name is refused), and an `expectEventually` or `waitFor` predicate takes one parameter.

  For every DSL workflow, a `catch (e)` binding now carries `e.status` beside `name`, `message` and `code`, and `Boolean(x)` and `JSON.stringify(x)` (one argument) are allowed in a body. The seven scenario examples the CLI scaffolds from no longer log. See the 0.13 migration guide.

  The compilers also stop reading a literal `0`, `false`, `''` or `null` as absent: an `inputExpr` of `0`/`false`/`null`, and the `times`, `atLeast`, `atMost`, `calledWith`, `within`, `interval`, `matches` and `reference` options of a scenario call, now reach the graph (`times: 0` used to read as "called at least once"), and a `description` on a `workflow.do` call reaches its node. The runtime throws, as the body did, for a node that names a virtual user the run was not given and for a `scenario.context` write through a missing value, and a scenario run whose definition changed fails with `VERSION_CONFLICT` instead of resuming without its scenario wire.

  Core calls a scenario's wire methods only when the graph lists them in its `wireMethods`, the run extension declared them (`decorateWorkflowWire` now returns `{ methods, readable }`) and the wire holds them as its own functions; the `["wire", …]` expression root reads only declared properties and never a function; and each call of a lambda argument gets its own evaluation budget. `runScheduledTask` is a recorded step, a `return await scenario.do(...)` returns the call's result, and `@pikku/knowledge`'s hollow-scenario check, `@pikku/test`'s scenario coverage and `pikku graph` read the scenario's `wireCall` nodes.

## 0.12.23

### Patch Changes

- a6a1b07: `srcDirectories` is no longer read (the loader accepts and ignores it). A project's packages are found by role markers instead of keys in the root config: the root `pikku.config.json` holds every setting, and a workspace package's own `pikku.config.json` is only a marker. `"main": true` marks the one package that owns the wirings and services (inspected in place by the root); an `"addon"` section with a `"namespace"` marks each addon. The root finds them in its package.json `workspaces`, never in `node_modules`, `.pikku`, `dist` or a nested fixture. Zero or one `main` is allowed (a project with none is its own main); two is an error naming both, and so is a workspace package config with neither marker or with both. `base` and `addons` in the root config are refused with a message pointing at the markers. Root `pikku all` runs each addon in dependency order, then the main package, then assembles the backend SDKs. The main package's config holds only `"main": true` (any other key is refused, pointing at the root), and its pass reads the root's config, so its environments, scenarios, scaffold and db come from the root while it inspects only its own directory into its own `.pikku`; an addon's pass reads its own config; a backend filter can select an addon with `names: ["<namespace>:*"]`. The inspectors take a `baseDir` and PKU368 reports an addon service the project's `SingletonServices` does not provide (a wire service does not count), for every function of the addon. A `wireAddon` is matched to an addon by package: exactly one call may point at each addon, under its `namespace`; a different name or a second call is an error, an addon nothing wires is a warning. The scaffold and `pikku new` files are written in the main package. `pikku validate` checks the root, not the main package, as the project. See docs/MIGRATION.md.

## 0.12.22

### Patch Changes

- a249251: `pikku validate` no longer reports scaffold-generated functions and framework tables as "exists in the code and no note describes it". A function whose source is scaffold output or a `.gen.` file, and a table a generated migration creates (Better Auth, the runtime services, an addon), are put in the project by the platform, so there is nothing for a note to say about them; a fresh starter reported about 75 of these. The app's own functions and tables are still reported.

## 0.12.21

### Patch Changes

- 674af8a: Bump every external dependency to its latest minor or patch release.
- 135811c: Move @types/node to 26.
- 19895c4: Every publishable package now ships only what it needs,, as `@pikku/core` does:

  - A `files` allow-list: `dist` (and `@pikku/aws-services`' `scripts`), plus the `README.md`, `LICENSE` and `package.json` npm always includes. Tarballs no longer carry `knowledge/`, `run-tests.sh`, test fixtures, stray `src/` files, the CHANGELOG or `tsconfig.tsbuildinfo`.
  - `build` deletes `dist/` and `tsconfig.tsbuildinfo` first (`bun run clean`), so a local publish can no longer ship modules whose sources were deleted.
  - `./package.json` is exported, so `import pkg from '@pikku/<name>/package.json'` resolves under an `exports` map.

## 0.12.20

### Patch Changes

- fdcc821: Fabric is gone from the open toolchain. The previous names are removed with no aliases.

  The CLI group is `pikku cloud …` and the export is `@pikku/cli/cloud`. The project link is the `cloud` key of `pikku.config.json` (`cloud.projectId`), the CLI keeps its local state in `~/.pikkustudio` (run `pikku cloud login` again), and the project config file is `pikkustudio.config.json`.

  Every environment variable drops the `FABRIC_` prefix for `PIKKUSTUDIO_` with the same suffix: `PIKKUSTUDIO_API_URL`, `PIKKUSTUDIO_PROJECT_ID`, `PIKKUSTUDIO_TOKEN`, `PIKKUSTUDIO_OPERATOR_TOKEN`, `PIKKUSTUDIO_AUTH_PUBLIC_KEY`, `PIKKUSTUDIO_STAGE_ID` and the rest. Rename them wherever you set them.

  Wire ids: the operator sign-in route is `/sign-in/cloud`, the plugin and mode literal is `'cloud'`, the Better Auth plugin is `pikkuCloud`, its session field is `pikkustudioadmin`, and the signature header is `x-cloud-sig`. The cloud API calls are `getCloudLogs`, `getCloudLogsByStageKind`, `cloudCliProjects`, `cloudCliDeployments`, `providedByCloud` and `recordCloudAnalyticsEvents`. Addon packages are `@pikkustudio/*`, scaffolded files live under `scaffold/cloud` and `__cloud_*__`, and the API hosts are the `pikkustudio.app` and `pikkustudio.dev` domains.

  `pikku skills install --fabric` is `--cloud`, the install group is `cloud`, and the skills are `pikku-cloud`, `pikku-cloud-debug`, `pikku-admin-to-cloud` and `pikku-blueprint-to-cloud`.

  The stale analytics forwarder copies are removed from the online-shop example and the starter template.

  The sealed-box salt stays `pikkufabric/sealed-box/v1`: it is a cryptographic constant that already-sealed secrets depend on.

- 33b102d: Virtual users now have one name everywhere. The id column of `virtual_user_run` and `virtual_user_schedule` is `virtual_user_id` (a migration renames it in place), the CLI group is `pikku virtual-user …`, and the declarations and imports live under `@pikku/core/virtual-user`. The previous names are removed with no aliases.

  The default virtual user email domain is now `virtualuser.invalid`: apps that rely on the default domain get new accounts at the next provisioning (`pikku virtual-user sync`, deploy, or `pikku dev` start), and the old rows stay unused.

  The sign-in surface carries the same name. The route is `/sign-in/virtual-user`, the environment variables are `PIKKU_ALLOW_VIRTUAL_USER_SIGN_IN` and the `PIKKU_DEV_VIRTUAL_USER_SIGN_IN` / `VITE_*` equivalents, the Better Auth plugin is `pikkuVirtualUser`, the scenario step option and wire member are `virtualUser` and `virtualUsers`, and the Better Auth user flag column is `virtual_user`. Rename the environment variables wherever you set them, and add a migration that renames the flag column on the `user` table. Nothing is aliased.

  The conversation runner is now `@pikku/core/virtual-user/conversation`, replacing the old `-flow` subpath. Update the import; the old subpath is gone.

## 0.12.19

### Patch Changes

- e0846b5: A knowledge note can cite a stored file as `content:bucket/key`, checked against the project's local content directory. `StandaloneProviderAdapter` takes a `port` option that sets the default `PORT` of the generated entry and its `.env.example`.

## 0.12.18

### Patch Changes

- 0c865d9: Changes and changesets replace milestones. The changes commands run on a local queue when the checkout has no fabric project; `pikku changes next` routes to a changes, upgrade or knowledge agent and merges finished changesets. A changeset that creates or alters a table, or has 6 or more changes, needs a plan at `knowledge/plans/<changeset>.plan.json` (anything else goes to an optional judge at `PIKKU_PLAN_JUDGE_URL`), and `changes done` holds it to that plan. `pikku knowledge gaps` replaces `knowledge next`/`reconcile`, and also reports code a merged plan built that is gone and notes that were deleted.

## 0.12.17

### Patch Changes

- 9112494: `pikku knowledge validate` reports code that no note describes as a warning rather than info, and raises one `PKU960` diagnostic for it, so `--fail-on-warn` can gate on it and the "consistent" line no longer prints while notes are missing. A plain run still exits 0: only errors fail it.

## 0.12.16

### Patch Changes

- 413163d: Look a planned function up by its name rather than its built version. Codegen
  keys a versioned function as `name@vN`, so bumping a version made the gate
  report built, wired, scenario-covered functions as MISSING. The newest revision
  is now also reachable under its bare name.

## 0.12.15

### Patch Changes

- 38edd34: Project the pipeline skills into verified subagents.

  A skill declares `agent:` in its frontmatter — tools, timeout, and the
  `acceptance` block a host acts on — and `pikku skills install --agent pi`
  writes one agent per skill that has it. `--agent-extensions` passes the
  host's own extensions through, for a host that fences its writers or
  routes their model.

  `pikku knowledge next` gains `--require`, naming the action kinds that
  count as done. Without it the exit code is always 0, because "there is
  work left" is the normal answer — so a post-condition pointed at a bare
  `next` asserts nothing.

- 20497ca: `knowledge validate` now reports code that no note describes.

  The resource check ran one way. It asked whether every `resource:` a note points at still resolves, which catches a note rotting into fiction after a rename — but it could not answer the inverse, and the inverse is the question somebody asks before deciding what to build next: what is already here that nobody wrote down. Every check in `validate.ts` started from a note and walked outward, so a project could pass clean while half its functions had never been recorded.

  Both directions are the same join, so the orphan report is a set difference over data the check already loads: the ids codegen meta offers, minus the ids any note claims in `resource:` or in a prose link. It is reported for `func`, `table` and `workflow` — a wire is a way to reach a function already reported, and a schema, scope, addon or persona is machinery rather than something a note would be about. `orphanPrefixes` changes the set and an empty array turns the report off.

  An orphan is `info` and stays outside `ok`: a project is allowed to have more code than record, and on an imported repository that is the normal state rather than a fault. `baseline` subtracts ids no note will ever cover — a template's own auth and health functions — from the report without making them dangle. The CLI collapses orphans into one summary of at most ten, because an imported project reports every function it has and printing those in full buries the findings somebody can act on.

## 0.12.14

### Patch Changes

- 2f1ad31: milestone statuses drop `designing` — a milestone is `proposed`, `dispatched` or `built`, and nothing holds a written milestone back from being dispatchable
- 2f1ad31: `checkAgainstMilestone` compares a milestone's entities and personas against the plan by word rather than by spelling, so `entities: repair job` matches a `repairJob` function or a `repair_jobs` table instead of refusing the plan over the separator
- 2f1ad31: knowledge plan set: refuse a milestone that already holds a readable plan. The plan is fixed once written; `plan defer` is the only way down.

## 0.12.13

### Patch Changes

- 4c7a1b5: Run the monorepo's own scripts through bun instead of yarn. What moves is the
  package manager each package's `prepublishOnly` and build scripts invoke, plus
  the two manifest fixes bun needs to resolve the tree: `uWebSockets.js` is
  declared with an explicit `github:` specifier, and `@pikku/uws-handler` marks
  its `uWebSockets.js` peer optional so a bun install of a consumer that brings
  its own uWS app does not try to fetch it from the registry.

  Three published behaviours change, all of them cases where an isolated
  `node_modules` or bun as the runtime had been papered over by yarn's hoisting:

  - `@pikku/migrator-sql` turns foreign keys on when it opens a sqlite database
    through bun. `node:sqlite` enforces them by default and `bun:sqlite` does not,
    which silently turned every `ON DELETE CASCADE` into a no-op under
    `bunx --bun pikku`.
  - `@pikku/cli` resolves a deploy provider against the project being deployed
    rather than against wherever the CLI itself is installed, which is what its
    own "is not installed" error asks the user to arrange.
  - `@pikku/cli` treats a specifier a runtime hands straight back — bun does this
    for the modules it implements itself — as not resolved from the project, so
    it falls back rather than loading the runtime's own copy.

## 0.12.12

### Patch Changes

- 3cd4e13: `holdMilestoneLifecycle` now restores a milestone's `statusAt` when a note-rewriting
  turn drops it, not only when the `status` itself drifted. A rewrite that kept `built`
  and lost the stamp beside it passed the old status-only comparison, leaving a note
  whose state nothing could tell from a milestone that was really dispatched, built and
  closed by the gates.

## 0.12.11

### Patch Changes

- 2273c92: Add the attempt ledger: `attemptsSpent`, `recordNoteAttempt`, `noteAttempts`,
  `noteFingerprint` and the single frontmatter writer `setNoteScalars`. A loop
  driving seats over a knowledge base needs a bound on how many turns one seat may
  spend on one note, and one that refunds itself when the note is rewritten — this
  is that bound, keyed on a fingerprint of the note's content and the scalars a
  profile's gates refuse on. `attempts:` is now read as an OKF scalar.
- 0303b27: Add the milestone lifecycle and the Gherkin lints.

  `setMilestoneStatus` is the one function that moves a milestone's state and the
  one that dates it (`statusAt:`) — the note's mtime is not the transition time.
  `holdMilestoneLifecycle` snapshots and restores that state across a turn that
  rewrites notes, because re-filing the body is wanted and reverting `status:` is
  how one milestone gets built twice. With them come `nominatedMilestone`,
  `dispatchedMilestone`, `markDispatchedMilestoneBuilt`, `withoutMilestonesDir`
  and `entitiesOf`.

  `firstPersonStep` and `quotedIn` are the two lints that decide whether a
  scenario can name an actor at all.

  `MILESTONE_STATUSES` moves from `validate.ts` to `milestone.ts`; it is still
  re-exported from both, so the public surface is unchanged.

- 591593a: Add the dispatch gate and the reconcile loop, with a seam for a profile's own gates.

  `readyMilestone` decides whether a milestone note is buildable: it carries `entities:`,
  a `gherkin` block that is not written in the first person, a scenario that names somebody
  who acts, a readable `surface:`, and `tools:` when that surface is an agent. It refuses
  with one sentence a seat can act on, and says who the refusal belongs to — the note's
  author, nobody yet, or a profile's own hold.

  `nextAction` derives the one thing to do next from what is on disk: repair a note, write a
  plan, ask the user, dispatch, or hold. Deriving it means calling it twice is free, nothing
  has to be armed by whoever noticed a transition, and the pipeline is testable in a temp
  directory. `runKnowledgeReconcile` flattens the same answer to paths, for a driver reading
  it across a process boundary.

  Both take a profile's frontmatter keys, so a profile's gate is handed notes carrying its
  own keys and a repair to one of them refunds the attempt budget. `readMilestones` takes
  those keys too.

  A refusal a person has to settle also comes back as a `question`: a header, the question
  in the language of the app, and `options` when the answer comes from a vocabulary this
  package closes over — which `status:` a note is at, which `surface:` it has. Refusals
  about missing content carry no options, because inventing them would be inventing the
  answer. It is a value rather than a tool call, so a harness with a picker renders one and
  a harness without prints a list.

## 0.12.10

### Patch Changes

- 11ce9c0: Let the caller own the plan's closing instruction, and export `basePlan`.

  `renderPlanForBuild` ended every plan with "then run `fabric build-complete`" — one
  product's CLI command in the mouth of every reader of a plan. It now takes an optional
  `closing` the driving harness supplies, and says nothing of its own. The comments naming
  `fabric verify` and `fabric build-complete` describe the same contract generically: a
  mid-build check and a closing gate.

  `basePlan` — one plan that passes every check, for tests to vary from — was built and
  shipped but never exported, so no consumer could reach it.

- af6a29c: `knowledge validate` now checks plans, not just notes.

  The deterministic machinery already existed — `planShortfall` reads what the plan promised
  against pikku's generated meta — but nothing called it from `validate`, so the two halves
  had never been introduced. Each milestone's plan is now parsed, checked for the problems
  decidable from the plan alone, and, once the milestone is `built` and codegen has run,
  reconciled against the code.

  That reconcile reports three outcomes rather than two: an item that landed, one deferred to
  a later pass and recorded as such, and one that is neither — a promise that left the world
  silently. The third is the finding nothing else surfaced.

  Two deliberate silences. A milestone with no plan is only reported on a project that plans
  at all, since plans are optional here. And with no codegen output the verdict is "cannot
  say" rather than "none of it was built", so validating a knowledge base before there is any
  code stays clean.

## 0.12.9

### Patch Changes

- 498662a: Measure a finished milestone against its plan, with `pikku knowledge plan progress`.

  The reconciliation itself already existed — `planShortfall` reads pikku's generated meta under `.pikku/` and answers "was this planned function written, this route wired, this `pikkuScenario` exported" by set membership. Nothing in the CLI could run it, so the only thing closing a milestone was the build agent's own account of what it had done.

  `pikku knowledge plan progress <milestone>` prints what the milestone still owes, separating what BLOCKS (the first pass) from what a later pass picks up, and exits non-zero while anything blocks. Its problems include the two checks no meta covers: a browser scenario that opens a page and asserts it is still on it, and an `on delete cascade` the plan promised that no migration declares.

  Two skills follow it. The new `pikku-architect` writes the plan against the milestone note through `pikku knowledge plan set`, as a seat separate from the build — a builder who writes its own plan can build a fraction, plan only that fraction, and certify itself complete. `pikku-build` now plans each milestone before building it (§5a) and closes it on `plan progress` rather than on memory (§6a), with `pikku knowledge plan defer` as the only way an unbuilt item leaves the first pass.

  Two things `plan set` needed before an architect could actually satisfy it: it now refuses a `covers` entry naming a note that does not exist, or carrying a hash that is not that note's current one — and names the correct hash, which is also the only way to obtain one. Unchecked, a placeholder hash was accepted and the note it claimed read as edited-since from the moment the milestone shipped, dropping silently back into a backlog nobody had planned. The plan's build rendering no longer names a runtime-specific command for creating a frontend, since two builds read it and each creates one a different way.

## 0.12.8

### Patch Changes

- 796045f: Add `pikku knowledge plan` — read and write a milestone's technical plan.

      pikku knowledge plan schema
      pikku knowledge plan show <milestone> [--for-build]
      pikku knowledge plan set <milestone> <file>
      pikku knowledge plan defer <milestone> <item> --reason "..."

  `set` is the point of it. It runs the schema, then `checkFirstPass`,
  `checkPlanInternals` and `checkAgainstMilestone` against the milestone note's
  own surface and personas, and writes nothing unless all of them pass — a plan
  validated at gate time instead has already cost the build it was measured
  against. A shape refusal carries the schema with it, so a writer told a field
  is invalid does not have to go looking for what the valid options are.

  `defer` moves ONE first-pass item to the next pass with its reason recorded,
  which is the only sanctioned way for something planned to stop blocking the
  milestone. The runners live in `@pikku/knowledge` as
  `runKnowledgePlanSchema`/`Show`/`Set`/`Defer`, so anything else driving a build
  gets the same order of checks without reimplementing it.

- 796045f: Add the milestone plan format to `@pikku/knowledge`.

  A milestone says what to build; a plan says what building it consists of —
  which functions, wires, roles, scopes, screens and scenarios a pass owes, and
  what was deferred to the next one. The two halves were split across two repos:
  this package owned the note format, `MILESTONE_TYPE` and `runKnowledgeValidate`,
  while the plan lived downstream. Anything that wanted to write a plan had to
  reimplement the schema from an example.

  `PlanSchema` and `PLAN_VERSION` are the format. `readPlan`/`writePlan` are the
  only readers and writers. `checkFirstPass`, `checkAgainstMilestone` and
  `checkPlanInternals` are deterministic gates over a plan and its milestone —
  they judge whether the plan holds, never whether it is a good plan, which stays
  a matter for whatever wrote it. `planSchemaJson` emits the schema as JSON Schema
  so an agent can be handed the shape rather than made to infer it.

  `plan-meta` reads a generated `.pikku` meta directory and reports which planned
  items the code actually discharges: `planProgress`, `planShortfall`,
  `cascadeProblems`. `hollow-scenarios` classifies a scenario by what it proves,
  so a plan cannot be satisfied by scenarios that assert nothing.

  `readPlan` refuses a plan whose `version` this reader does not know, naming the
  version, rather than reporting the mismatch as a scatter of field errors. That
  is what lets the format change later without a stale reader spending its turn
  editing fields to satisfy a schema it cannot satisfy.

  `notes` also gains `MILESTONES_DIR`, `MILESTONE_SURFACES`, `listOf` and
  `noteHash`, which the plan reads and which belong with the note vocabulary.

## 0.12.7

### Patch Changes

- 6eef0a0: Bump every dependency to its latest compatible minor/patch across the monorepo.

## 0.12.6

### Patch Changes

- bba64c7: feat(knowledge): a slice is now a milestone

  One concept, two words. The profile called the unit of buildable work a `slice`
  while everything a user reads called it a milestone, so every console rendering
  this graph carried a relabel to hide the difference. The word is now milestone
  everywhere.

  Renamed: `SLICE_STATUSES` → `MILESTONE_STATUSES`, `SliceStatus` →
  `MilestoneStatus`, the `slices` section → `milestones`, `type: slice` →
  `type: milestone`, and the `knowledge-slice-*` findings → `knowledge-milestone-*`.
  Anything matching on a finding id needs the new prefix.

  **This is a break, not a migration.** The old name is not read: a note still
  saying `type: slice` is no longer a milestone to any gate, and a
  `knowledge/slices/` directory is a section the profile does not name — it sorts
  last and carries no description. Rename the directory and the frontmatter.
  `MILESTONE_TYPE` and `MILESTONE_SECTION` are exported for a profile that has to
  write those names itself.

## 0.12.5

### Patch Changes

- 0ab1a88: feat(knowledge): draw a note's scenario and its decision, and say the vocabulary exists

  The console already drew ```mermaid fences as diagrams and `> [!NOTE]` blocks as
  callouts, and nothing told the librarian either existed — the skill that governs
  what goes in a note never mentioned them, so notes were written as prose and
  tables into a renderer that would happily have drawn the graph. The gap was the
  guidance, not the format.

  Two blocks join them. A slice's ```gherkin scenario is drawn rather than
  highlighted: the keywords line up in a column so the shape of the scenario is
  readable before a word of it is, and each quoted persona becomes a chip — which
  also makes a first-person scenario, the form the format rejects, visibly a block
  with no personas in it.

  A new ```decision fence states what a decision note owes: `chosen`, `rules-out`,
  `because`. The middle one is the half that gets dropped, so `pikku knowledge
validate` now warns when a fence says what was chosen and never says what it
  closes off. The fence is optional and a decision argued in prose is still a
  decision — validate checks the fences that exist rather than asking every note
  to be reformatted.

  `Markdown` is exported from `@pikku/console` so the fabric console can render the
  same notes through the same vocabulary instead of a second `<ReactMarkdown>`.

- 5599a27: feat(knowledge): a profile can read its own frontmatter keys, and `designing` joins the slice vocabulary

  `readKnowledgeNotes` now takes the frontmatter keys a profile built on top of
  this one adds — `readKnowledgeNotes(root, ['design', 'route'])` — and returns
  them on the note, typed as `ProfileNote<'design' | 'route'>`. They
  are still not read here: nothing in this package knows what they mean, and the
  reader names them at the call. Without this the only way for a profile to keep
  its own keys was to fork the parser, which is exactly what Fabric had done —
  two copies of the same OKF reader, drifting.

  `designing` is now a slice status. It sits before `proposed`: the slice is
  written down but is NOT to be built yet, because whoever is being shown its
  looks has not picked one. Only `proposed` is dispatchable, so the two cannot be
  one status without a slice being built out from under the person still
  choosing. It was already in use — validating such a project reported every
  milestone under design as `knowledge-slice-bad-status`.

  `checkKnowledgeResources` takes its third argument as an options bag —
  `{ notes, known }` instead of a bare `notes` array — and `known` lets a profile
  add ids it resolves from a source codegen meta does not describe: a live dev
  database's tables, personas from a config file written before anything is
  generated. It is unioned with the meta, never a replacement, so a resource is
  only dangling when neither side has heard of it.

  `buildKnowledgeGraph` carries `statusAt` onto the graph note. It is read off
  frontmatter and typed here already; the graph was the one reader dropping it,
  so a console showing a slice's status could not say how long it had held it.

- fd9d834: Stop publishing internals that only their own package or file used. The declarations stay; only the entrypoint re-export is removed, so nothing that imported a name from where it is declared is affected.

## 0.12.4

### Patch Changes

- 1065b80: A knowledge note now renders as a document rather than as a wall of markdown,
  and the things it names are links into the app.

  The console's markdown renderer gains the parts of markdown that carry structure
  rather than prose. ```mermaid fences are drawn as diagrams, lazily — mermaid is
  ~1MB of parser and layout engine, imported on the first fence that needs one, so
  a note without a diagram never pays for it. The diagram is themed from the
  console's own CSS variables read off the live element, which is what makes one
  diagram look native in both colour schemes and inside a host console that
  supplies its own values for the same tokens. Only diagrams of STRUCTURE are
  drawn — flowchart, sequence, state, ER, class, journey, timeline, mindmap,
  gitGraph. Mermaid also renders charts, and those deliberately degrade to their
  own source: a chart spends the reader's screen on a handful of numbers a sentence
  carries better, and puts the loudest typography on the page around the least
  important content. A fence that does not parse degrades the same way, with a line
  saying so — notes are written by agents and by people, and a diagram that fails
  silently is worse than one that shows its working.

  `> [!NOTE]`-style callouts (note, tip, important, warning, caution) render as
  callouts, fenced code is syntax-highlighted and copyable in one action, headings
  carry ids so a note can be linked to below its title, and both wide tables and
  wide diagrams keep their intrinsic size inside a focusable, labelled region that
  fades at whichever edge still has content behind it. Scrolling rather than
  scaling, because a fitted diagram keeps its aspect ratio by shrinking its type
  with it, and a flowchart in a narrow pane arrives as an unreadable strip.

  `resource:` URIs are now links. A note that says `func:createEntry` renders it as
  a chip that opens the function, and the same scheme works inline, so a sentence
  can name `[getReport](func:getReport)` and have the reader arrive at it. Standing
  alone the chip shows the whole URI — the kind is half of what it says; inline it
  shows the author's words and drops the box, because a boxed word every few words
  stops a sentence dead. The screens those links land on (functions, workflows,
  wires, jobs, scopes) now seed their search box from `?search=`, which is what
  turns a link into a landing.

  Two prefixes join the scheme in `@pikku/knowledge`: `scope:`, which resolves
  against the permission a function gates itself with and the roles that confer it,
  and `persona:`, against `definePersonas()`. Both are declarations the generated
  meta can check, which is the whole bar for a prefix — a reference nothing
  validates rots into fiction exactly where it looks most authoritative.

## 0.12.3

### Patch Changes

- 6a6675c: Add `decisions/internals` to the knowledge section profile.

  `decisions/design` describes "a rule about how the app looks and behaves", which
  is the right question for an app project and the wrong one for a library: none of
  the reasoning behind `@pikku/core` is about how anything looks. A library filing
  its notes under `design/` reads as UI design to everyone who opens the directory.

  `decisions/internals` — "a rule about how it works under the hood, and why" — is
  the section for that material. `decisions/design` is unchanged and stays the
  right home for app projects.

  Sections outside the profile are not an error, but they lose their description in
  the parent index and their position in the section ordering, so a section worth
  using is worth registering.

## 0.12.2

### Patch Changes

- 457cb25: Add `definePersonas()`: the people a project's scenarios and virtual users run
  as, declared in code.

  There used to be three names for two-and-a-bit things — an _actor_ in
  `scenarios.actors`, a _persona_ in `scenarios.personas`, and a _virtual user_
  declared separately against an actor. In practice almost every actor was its own
  kind, so the second set carried no information and the third was a third place
  for a name to drift. There is now one declaration:

  ```ts
  definePersonas({
    shopper: {
      name: 'Sam Shopper',
      jobTitle: 'Shopper',
      personality: 'Buys in a hurry and leaves tabs open',
      roles: ['customer'],
      disposition: 'careless',
      goals: ['Buy something without reading anything'],
      account: {},
    },
  })
  ```

  A persona is a person: what they are like, what they want, the roles they hold,
  and **one** account they sign in with — `account: {}` plus `linkedAccounts` for
  the rare case of more, modelled on how better-auth does linking. A persona with a
  `disposition` is a virtual user; `runnable: false` marks someone who only ever
  exists to be acted upon — banned, shared with, reset — and is never handed a
  session.

  **A persona names roles, never scopes.** Scopes come from `defineSystemRole()`
  expansion, so the build fails if a persona names a role nobody declared, and
  fails again if a role confers a scope no `defineScope` declares. Running one only
  ever has to check that its roles are still valid.

  **Addresses are computed, never declared.** `personaEmail(id, domain, runId)`
  derives `<id>[+runId]@<domain>` from `scenarios.emailDomain`, so a seed, a
  scenario run and a virtual-user run cannot disagree about who they are signing in
  as. `scenarios.actors` and `scenarios.personas` are gone from
  `pikku.config.json` — only `emailDomain` remains.

  `actor` survives in exactly one place: the name of a **slot in a scenario step**,
  which is the role a persona is cast in for that step. `pikkuVirtualUser()`,
  `kind`, `grants` and the `actor` field are removed; the `actors` service is now
  `personas`, and the CLI's `virtual-user` commands are now `pikku persona list` /
  `pikku persona run`. `budget` and `allowApprovalRequired` moved to run flags —
  how much you will spend today is not a fact about a person.

  `@pikku/cucumber` drops its `Actor` class and `ActorDispatchContext`: a
  hand-rolled cookie jar that a persona's own typed session replaces outright.

## 0.12.1

### Patch Changes

- b89d3b3: Bring the knowledge base into OSS: a package, a CLI gate, a console browser and a skill

  `knowledge/` is where a project records the things `pikku meta` cannot tell you —
  what a slice is for, which rule was chosen and what it rules out, what is still an
  open question. Tables, routes, schemas and permissions are generated, so a note
  that repeats them is a copy that will drift, and the profile refuses the sections
  where that happens.
  - **`@pikku/knowledge`** (new) reads the notes, builds the link graph in both
    directions, and validates the app-project profile: every note typed, every
    section indexed, every slice carrying a third-person gherkin scenario and at
    most three entities, and every `resource:` URI resolving against the generated
    meta. The resource check fails closed on drift and open on ignorance — a prefix
    whose meta is absent is skipped rather than called dangling.
  - **`pikku knowledge validate`** and **`pikku knowledge index`** replace the dead
    three-flat-files check. Both exit non-zero on an inconsistent base, so a
    pipeline can stop on one; `index` refreshes each `index.md` listing while
    leaving the prose around it alone, and now gives a section that holds only
    sub-sections an index of its own instead of leaving it unreachable.
  - **The console** gains a read-only Knowledge page: notes grouped by section,
    a rendered document with its tags, resources, links in both directions and the
    findings against it, and intra-bundle markdown links that open the linked note
    instead of leaving the page. Read-only by design — a note is edited in the repo,
    in the same commit as the code it describes.
  - **The `pikku-knowledge` skill** documents the format for agents, and Fabric
    builds on it rather than restating it.
  - **`@pikku/inspector`**: a zod schema imported from a built workspace package
    resolved to that package's `.d.ts`, which has no runtime exports at all, so
    every schema in it was reported missing. The emitted JS beside it is imported
    instead.
