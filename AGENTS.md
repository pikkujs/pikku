# AGENTS.md

Guidance for coding agents working in the Pikku repository.

## Knowledge

Durable project knowledge — decisions, gotchas, working agreements — lives in
OKF v0.2 bundles. **Read it there, and save new knowledge there, rather than in
the `~/.claude` memory store.**

- Each package keeps its own tracked bundle in `packages/<package>/knowledge/`
  (start at its `index.md`, for example `packages/core/knowledge/index.md`).
  Decisions about a package's behaviour belong in that package's bundle.
- A root `knowledge/` directory exists only in maintainers' checkouts. It is
  deliberately untracked (see `.gitignore`), because it holds material that does
  not belong in this public repository. Do not expect it in a fresh clone, and do
  not add files under it to a commit.

The `pikku-knowledge` skill (`packages/skills/skills/pikku-knowledge/`) has the
read/write protocol.

## Skills

The agent skills Pikku ships to projects live in `packages/skills/skills/`, one
directory per skill (`SKILL.md` plus `references/`). `pikku skills install`
copies them into a project's `.claude/skills/`. Read the relevant one before
changing the behaviour it documents, and update it in the same PR when you
change that behaviour. After editing anything there, `bun run embed` in
`packages/skills` regenerates the embedded copy the compiled CLI ships.

Entry points worth knowing:

- `pikku-build` — building an app end to end (App / Quick / Feature modes),
  including the local `.env` secrets and the dev stack.
- `pikku-scenario` — scenarios, virtual users and browser steps.
- `pikku-guide` — the user guide `pikku scenario guide` compiles from the
  scenario suite: what a page must say, page markers, capture steps, `.guide.lock`.

## What Pikku is

A TypeScript framework that normalizes the different ways you interact with Node.js servers — HTTP requests, WebSocket connections, scheduled tasks, and channels — across runtimes (Express, Fastify, Next.js, AWS Lambda, Cloudflare Workers, …).

### Core packages

- **@pikku/core** — HTTP handlers, channel handlers, schedulers, services, middleware
- **@pikku/cli** — code generation: type-safe clients and server wrappers from your function definitions
- **@pikku/client-fetch** — type-safe HTTP client generated from your API definitions
- **@pikku/client-websocket** — type-safe WebSocket client
- **Runtime packages** — adapters per environment

### Key concepts

- **pikkuFunc** — the core abstraction; handles data from params, query, or body without knowing the source
- **Services** — initialized at server startup, available to all functions (JWT, logger, schema validation, …)
- **Channels** — WebSocket-style realtime communication with pub/sub
- **Schedulers** — cron-like scheduled execution
- **Type generation** — type-safe clients generated from server definitions

### Repository layout

A bun workspace monorepo with strict TypeScript and Husky pre-commit hooks:

- `packages/` — the Pikku packages
- `templates/` — full apps: `starter` (submodule of `pikkujs/starter-template`, the default for `create-pikku`), `field-service`, and `online-shop`, the doc snippet source
- `recipes/` — only the parts needed to run Pikku in a particular place (express, aws-lambda, bullmq, …)
- `verifiers/` — verifier suites (see Testing)
- `e2e/` — end-to-end project
- `benchmarks/`, `docs/`, `scripts/`

## Commands

Use `bun` throughout this monorepo.

```bash
bun install               # install
bun run tsc               # type check
bun run build             # build all packages
bun run test              # run tests
bun run test:coverage     # tests with coverage
bun run test:verifiers    # verifier suites
bun run test:templates    # template suites
bun run test:e2e          # end-to-end
bun run lint
bun run prettier
bun run changeset         # for PRs
bun run release
```

Individual packages carry their own runner: `./run-tests.sh` from inside the package, with `--watch` or `--coverage`.

**One bun version, pinned in `package.json`.** `packageManager` (`bun@1.5.0`) is
the bun every workflow installs (`bun-version-file: package.json`), and the
pre-commit hook refuses a commit made with any other: each bun release writes
`bun.lock` differently, so a mismatch shows up as a lockfile the next install
rewrites. bun 1.4.3 left the version ranges a release bump had moved stale in
`bun.lock`, so every release left main's lockfile behind. To move to a newer bun,
change `packageManager`, install that bun, run `bun install` and commit the
lockfile with it.

**Changesets: every package name listed must exist as a workspace package.** Read the `name` out of each workspace's own `package.json` for the exact names before writing the `.changeset/*.md` file — a wrong name (`@pikku/services-redis` for `@pikku/redis`) makes `changeset status` throw and blocks CI.

### TypeScript 6 and 7 side by side

Type checking runs on a native compiler, which is roughly three times faster
than TypeScript 6 (`bun run tsc` across the monorepo: 192s → 65s on TypeScript
7). TypeScript 6 stays installed because 7 ships no compiler API — its `.`
export is only a version stub, and the replacement lives behind `./unstable/*`
pending the 7.1 API.

Two engines can be that native compiler, and `tsc` is an alias for whichever is
chosen: **tsrs** (the Rust port, `npm:tsrs`) by default, or **TypeScript 7**.
Choose with `PIKKU_TSC=tsrs|ts7`; the default is the `DEFAULT_TSC` constant in
`packages/tsc/bin/tsc.mjs`, the one place to change it.

```bash
PIKKU_TSC=ts7 bun run tsc      # one run on TypeScript 7
```

The alias is the private workspace package `@pikku/tsc`: it owns the `tsc` bin,
depends on both engines, and forwards its arguments and exit code, so the ~250
`tsc`, `tsc -b` and `tsc --noEmit` scripts across the repo are unchanged. The
recipes and templates declare their own `typescript` (their `package.json` is
copied into a user's app), and a package's own `.bin` comes before the root's,
so a bare `tsc` run inside one is always TypeScript 7. The root `bun run tsc`
therefore runs them through the dispatcher itself (`scripts/tsc-all.mjs`), so
`PIKKU_TSC` applies to them too; running `tsc` by hand inside a recipe or
template is TypeScript 7. The buildinfo records the compiler version, so
switching engines makes `tsc -b` projects rebuild once. With `--noEmit` a type
error exits 1 under TypeScript 7 and 2 under tsrs; both are non-zero.

The root installs the alias and TypeScript 6:

```json
"@pikku/tsc": "workspace:*",
"typescript": "npm:@typescript/typescript6@^6.0.2"
```

So `tsc` at the root is the alias, `tsc6` is 6, and `import ts from 'typescript'`
resolves to the 6 compat package with the full 6 API. Every workspace that
does not declare its own `typescript` inherits the root `tsc`, which is why
the dependency was dropped from the ~100 workspaces that only ever needed a
compiler binary.

No workspace package depends on TypeScript 6 at runtime. The compiler API is
reached only through the `pikku-inspect` binary (`@pikku/inspector-go`, or `@pikku/inspector-rs`), which
is built on typescript-go: the inspector's analysis, `code-edit`'s source scans
and edits and type-checking, and `n8n-import`'s syntax check are all helpers
of that binary, and `@pikku/inspector`, `@pikku/code-edit` and
`@pikku/n8n-import` declare no `typescript` at all. Templates and recipes
declare a plain `typescript: ^7.0.2`: their `package.json` is copied into a
user's app, so it carries a real version rather than the root's alias.

What still resolves `import ts from 'typescript'` is test code only — 25 test
files in `cli`, 4 in `core` and 1 in `openapi-parser` compile generated source
with the compiler API — and it gets the 6 compat package through the root
alias. That is why the alias stays: 7 has no way to turn a string into a tree
in-process. 7.0.2 does ship an AST surface at `typescript/unstable/ast` (409
exports, all 347 `is*` predicates, `SyntaxKind`, a factory, a visitor, a
scanner), but no `createSourceFile` and no `forEachChild`; the only route to a
`SourceFile` is `API` → `Snapshot` → `Project` → `Program.getSourceFile()`,
which needs a whole project loaded. Re-check this when 7.1 lands its stable
API.

**The binary owns the compiler API.** Anything that has to parse or
type-check TypeScript belongs in `packages/inspector-go` as a helper
(`internal/helpers`, with a wrapper in `packages/inspector/src/native/helpers.ts`), rather than in the
package that wants the answer. There is no second engine and no TypeScript
reference to diff against; see
`packages/inspector-go/knowledge/decisions/the-typescript-inspector-engine-is-retired.md`.
The console still imports `code-edit` lazily and degrades to a null service,
because it is the one package a self-contained bundle can ship without.

Compiling _with_ 7 is safe for every package, including the ones that import
the 6 API — only module resolution of `typescript` has to stay on 6. Emit was
verified identical: zero `.js` differences, and `.d.ts` differences confined to
quote style and declaration ordering.

The client and frontend packages (`assistant-ui`, `client-fetch`, `client-websocket`,
`react`, `paraglide`, `voice-agents`) publish ESM only, so nothing in the build
path needs `tsc6`: it stays installed only for the `typescript` alias.

## Configuration

`pikku.config.json` is the main configuration file:

- Package markers — optional. The root `pikku.config.json` holds every setting. A workspace package's own `pikku.config.json` is only a role marker: `"main": true` on the one package that owns the wirings and services, `"addon"` plus a `"namespace"` on each addon. The root finds them in its package.json `workspaces`. `pikku all` runs in each addon in dependency order, then in the main package, then assembles the backends from the root. The main package keeps its own `wireAddon` calls. With no `main` marker the project is its own main
- `backends` — each deployable server, with a `filter` and `dev.port` (optional: declare `backends`, `frontends` or both; neither is an error unless the project is an addon); clients are generated per backend at `.pikku/sdk/<backend>/exposed/`
- `packageMappings` — map local packages to published names
- `openAPI` — OpenAPI generation settings

```json
{
  "tsconfig": "./tsconfig.json",
  "backends": { "api": { "filter": {}, "dev": { "port": 4000 } } }
}
```

## Code generation

For project-specific generation, export a named `pikkuCompiler` from `*.compiler.ts`. Emit inspectable functions before inspection and metadata consumers afterwards. Keep compiler modules independent of generated imports. See [project compilers](docs/compilers.md).

When a codemod can safely migrate a breaking API change, add it to
`packages/cli/src/codemods/index.ts` and remove the old API. Avoid compatibility
aliases for these changes. `pikku all` flags pending migrations and
`pikku update --update` applies them. Test that a second run makes no changes.

`pikku all` (in the templates, `bun run pikku` or `bun run prebuild`) generates HTTP clients, WebSocket clients, and type definitions. Run it after modifying function definitions.

**Generated DB files are output** — change the source and regenerate:

- `outDir/db/schema.gen.ts` — Kysely types with `Private<T>`/`Secret<T>` brands, regenerated by `pikku db migrate`. Schema changes go through a SQL migration first.
- `outDir/db/classification.gen.ts` — per-column `private`/`secret`/`public` manifest plus anonymize strategy, same regeneration path. To change a column's classification, edit the column's `security` (and `form`, `classification`, `kind`, …) in `db/tables.ts` and re-run migrate; a table the migrations create is declared `declareOnly: true` — there is no SQL-comment fallback.
- `outDir/db/coercion.gen.ts` — runtime coercion map, same path.

## Testing

- `bun test`; test files follow `*.test.ts`; each package's `run-tests.sh` runs
  them with `--parallel`, so every file gets its own worker process, and
  `--coverage` writes an `lcov.info` at the package root. Three packages stay on
  node's runner because bun cannot host them — `@pikku/ws`, `@pikku/uws` and
  `@pikku/kysely` — and each says why at the top of its own runner.
- **Tests live in `test/`, not `src/`.** Every package keeps code in `src/` and tests in `test/`, which mirrors the layout of `src/` (`packages/core/src/foo/bar.ts` is tested by `packages/core/test/foo/bar.test.ts`, importing `../../src/foo/bar.js`). Put new tests, and helpers and fixtures only tests use, there; `run-tests.sh` and the test tsconfigs look nowhere else. `scripts/split-src-test.mjs` performs (and re-performs) the split for tests that still sit in `src/`.
- **Every change, branch, or PR needs verifier coverage following a TDD/BDD flow** — the verifier test fails before the code change and passes after.

- **Always use Pikku features and scenarios for acceptance and end-to-end journeys.** Group named `pikkuScenario` flows in a `pikkuFeature`. Bind effects through typed `pikkuScenarioStep` implementations and verify observable outcomes with `scenario.then`. Keep fixture provisioning in the test harness and run the generated graph through Pikku. Never introduce a parallel scenario scheduler. Keep package unit tests and compiler verifiers alongside this coverage.

### Testing templates

Build a real app from the template rather than testing inside `recipes/` — that's the only way code generation (workflow workers, queue processors, …) runs properly, the app is structured as end users see it, dependencies are linked as they would be, and tests run in the right environment.

This is the one flow that uses yarn: `create-pikku`'s `--yarn-link` links the
local packages with `yarn link`, which has no bun equivalent in the tool.

```bash
cd packages/create
node ./dist/index.js --template workflows-pg --version workflow-retries \
  --name ../../../test-app --install --package-manager yarn --yarn-link ../pikku
cd ../test-app
yarn link -A ../pikku && yarn install
yarn run tsc && yarn run test
```

## PR checklist

A PR is not "the code plus a unit test". Every item below is part of the
change. A PR that skips one says so explicitly and why, in the PR body — the
reviewer decides whether that is acceptable, not the author.

- [ ] **Unit tests** — in the package, `*.test.ts`, covering the refusals as well as the happy path.
- [ ] **Verifier** — a suite under `verifiers/` that fails before the change and passes after. Unit tests exercise the function; the verifier exercises a real project being generated, built and inspected, which is where the assumptions a unit test mocked away actually break.
- [ ] **E2E** — when the change is reachable from a running app, `e2e/` covers it end to end.
- [ ] **Skills** — if the change alters how an agent should work in this repo (a new command, a new failure mode, a workflow that is now different), update `.claude/skills/` or this file.
- [ ] **Docs** — user-facing behaviour goes in the website docs. A config key nobody can find is a config key nobody uses.
- [ ] **Knowledge** — durable decisions, rejected alternatives and gotchas go in the owning package's `knowledge/` bundle, **not** in code comments. A comment explaining why one approach was chosen over another is knowledge in the wrong place; see Code style → Comments.
- [ ] **Changeset** — `bun run changeset`, always `patch`.

Roughly the order to do them in, because each one finds what the previous one
missed.

### The description has to hold the code

**A PR body that describes the change without showing it is not finished.** The
body is where a reviewer decides whether to read the diff at all, and prose
alone cannot be checked against anything: "the discriminator is now
authoritative" is a claim, while the three lines that make it so are the
evidence.

The body is written from the outside in. What a reader needs first is what
_they_ now see differently, not how it was built.

1. **What moved on the public surface**, quoted from the API report diff —
   the new entry point and its row, the exported type that changed shape, the
   field added to an interface everyone implements. The `API report` workflow
   posts that diff as a sticky comment on every PR (the report is generated and
   gitignored, not committed; to see it locally, build core with
   `bun run --filter @pikku/core build`, then run
   `bun run --filter @pikku/core api-report`). It states the compatibility promise, so its diff is the honest
   summary of what this PR did to it. A PR that moves the counts and does not
   say so is hiding its own blast radius.
2. **The interfaces and types a caller touches** — what an app now declares,
   implements or imports, in full rather than described. A signature is not a
   detail: it is the whole of what a user of this package can rely on.
3. **Then the internals**, and only as much as the claims above need — the
   constant that flipped, the guard that was added, the resolution that changed.
   Quoted from the branch and captioned with the file it came from. Not the
   whole file, and not a diff of it: the part the sentence above it is about.
4. **The assertion that pins it**, when a claim is testable. A test that fails
   before and passes after says more in four lines than a paragraph about
   coverage does.

Most of the body should be readable by someone who will never open the package.
Internals earn their space by explaining a surface change or a refusal, not by
being the interesting part of the work.

A change with genuinely no public surface — an internal fix, a generator's
output that no one imports — says so in a sentence and goes straight to (3);
the API report comment saying "no public API changes" is itself worth stating. A change with no code at all
— a rename, a dependency bump, a revert — says that instead.

The same rule applies to replies on review comments: the fix is shown, not
described, along with the commit it landed in.

## Git workflow

Multiple agents work this checkout concurrently, so the worktree is routinely dirty with changes you did not make.

- **`git stash` is off-limits.** It is global to the worktree — it sweeps up every other agent's uncommitted work, not just yours, and silently breaks them. To rebase or pull with a dirty tree, commit only your own files first (`git add <your files> && git commit`), or rebase a branch containing just your commits.
- **`git add` the specific files you changed.** `git add -A` / `git add .` stages other agents' work.
- Confirm HEAD is your commit before amending, and leave shared `main` un-force-pushed.

### Pruning worktrees

`bun run worktrees` reports which worktrees hold work that is already in
`main`, and `--delete` removes the ones it can prove are safe. Use it instead of
reading `git worktree list` by eye.

Do not reach for `git branch --merged` here: every PR is squash-merged, so a
merged branch's commits never become ancestors of `main` and the answer is
wrong in both directions — merged branches look unmerged, and a branch rebased
after its merge looks like it carries all its commits as unique work. What the
script checks instead is that the PR's _merge commit_ is an ancestor of
`origin/main`, which no rebase or force-push can make lie.

Being merged is only half of it. Worktrees are shared, so the script refuses to
delete one whose tree is dirty or whose commits are on no remote ref, and
reports it for you to look at — that is how #1700 was found.

## Code style

### Comments

**Write self-documenting code** — clear names, well-structured types, sensible organization — and add a comment only for a complex algorithm that resists refactoring, a non-obvious reason for an approach, or a workaround for a known limitation. A comment that restates the code is one the code should have made unnecessary.

**Preserve existing comments and JSDoc.** When refactoring, keep them; if one references something you renamed, update it to match.

### Examples on a public export

An `@example` names a region, never restates code:

```typescript
/**
 * Adds an item to the shopper's basket.
 *
 * @example snippet: addToBasket
 */
```

The region is a `// @snippet start <name>` … `// @snippet end <name>` pair in
`templates/online-shop` — an export missing an example gets the usage written
there first. The one exception is the addon contract helpers (`refHTTP`,
`refChannel`, `refCLI`), which need an installed addon that publishes a contract,
so their regions live in `e2e/packages/functions/src/wirings`. Regions may nest, `.sql` files use `--` markers, and
`packages/cli/build.sh` collects them into the `snippets.json` the CLI ships.

Two tests in `packages/cli/src/functions/surface/` enforce it: a name with no
region fails outright, and a ratchet counts the callables still carrying no
example — cover one and lower the number in the same commit.

Write `snippet:` on the same line as `@example`. `@example @snippet name` silently
loses the example, because TypeScript reads the leading `@snippet` as a new tag.

### Function type signatures

`pikkuFunc`, `pikkuSessionlessFunc` and `pikkuWorkflowFunc` take **either** generics **or** `input`/`output` schemas. Mixing them causes type conflicts and `as any` casts.

```typescript
// Schema-based — no generics
export const myFunc = pikkuFunc({
  input: MyInput,
  output: MyOutput,
  func: async (services, data) => { ... }
})

// Generic-based — no input/output
export const myFunc = pikkuFunc<MyIn, MyOut>({
  func: async (services, data) => { ... }
})
```

### Environment variables

Read configuration through the `variables` service (`services.variables.get('VAR_NAME')`), in pikku functions and anywhere else that has one or can be handed one: config loaders, CLI commands, service factories. Take it as a parameter rather than reaching for `process.env`. `process.env` belongs in server bootstrap code (`start.ts`, `server.ts`) and in handing the environment to a child process, not in business logic or framework code.

Give a config value its default once, where the config is built, and type it as always present after that. Do not repeat `config.x ?? fallback` at each place it is read: the copies drift, and an override added in one misses the others.

### React components

**One JSX-returning component per `.tsx` file.** A second component moves to its own file — annoying up front, but it keeps components discoverable and reusable rather than buried as private helpers inside a page. Non-component exports (`type`/`interface` such as `Props`, hooks, constants, a Provider's own `createContext`) may stay with the single component they belong to.

**Type components with `React.FC`** in the `const` arrow form:

```tsx
type StatusPillProps = { status: DiffEntry['status'] }

const StatusPill: React.FC<StatusPillProps> = ({ status }) => {
  return <span>{status}</span>
}
```

Props with more than one or two fields get a named `Props` type rather than an inline object type.

### Internationalization (console / any `@pikku/react` UI)

**`asI18n` wraps variables.** It exists to pass a _dynamic runtime value_ — a role name, an error message, a scope id — through the i18n gate: `asI18n(role.name)`, `asI18n(error.message)`, `asI18n(scope)`. A hardcoded English string inside it (`asI18n('Create role')`) injects untranslatable copy straight into the UI.

- Fixed UI copy lives in `messages/en.json` and is referenced through the typed `m` namespace: add the key, then call `m.scopes_create_role()`.
- A fixed label containing a variable is a **parameterized message** — `m.scopes_delete_confirm({ name })` with `"scopes_delete_confirm": "Delete {name} for everyone — confirm"` — rather than English concatenated around an `asI18n(...)`.
- **There is no runtime key resolver.** A key assembled at runtime cannot be type-checked, so a renamed or deleted message degrades to a browser console warning instead of a build failure. Where the key is genuinely dynamic, map the discriminant to a message _function_ — `const TITLE = { cors: m.connection_errors_cors_error, timeout: m.connection_errors_timeout }` — or return the message from the branch that already discriminates. The map is checked; a string is not.

Typing `asI18n('` followed by a letter rather than a variable is the signal you want `m.<key>()` instead.
