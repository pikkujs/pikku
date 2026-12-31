# Pikku Create-a-Feature

## Contents

- Agent Operating Procedure
- Stage 1 — Discover
- Stage 2 — State intent in plain English (BEFORE writing code)
- Stage 3 — Branch off
- Stage 4 — Implement
- Stage 5 — Verify
- Stage 6 — Commit
- Stage 7 — Hand off
- Hard constraints

The stages, in order:

- [Agent Operating Procedure](#agent-operating-procedure)
- [Stage 1 — Discover](#stage-1--discover)
- [Stage 2 — State intent in plain English (BEFORE writing code)](#stage-2--state-intent-in-plain-english-before-writing-code)
- [Stage 3 — Branch off](#stage-3--branch-off)
- [Stage 4 — Implement](#stage-4--implement)
- [Stage 5 — Verify](#stage-5--verify)
- [Stage 6 — Commit](#stage-6--commit)
- [Stage 7 — Hand off](#stage-7--hand-off)
- [Hard constraints](#hard-constraints)

## Agent Operating Procedure

Use this skill as an execution checklist, not reference material.

1. Discover before editing. Run the relevant `pikku meta ... --json` command and inspect only the focused output you need.
2. Identify the source files that own the behavior. Do not start by reading generated output, `.pikku`, `node_modules`, vendored packages, or broad build artifacts.
3. Make the smallest source change that satisfies the task. Keep generated files generated, and avoid hand-editing SDKs, schema output, or typegen.
4. Validate with `pikku check`.
5. If validation fails, fix the source cause and rerun validation. Do not paper over generated errors by editing generated files.

End-to-end flow: **discover → state intent → branch → implement → verify → commit → hand to reviewer**.

There is **no plan JSON**. The branch + diff IS the contract. The reviewer
sees real, compiled, working code. Apply = merge. Reject = `git branch -D`.

## Stage 1 — Discover

Run **once** at the start of every feature request:

```bash
pikku meta context
```

This single call prints the project's map: tables, workflows, permissions,
wires, screens, project facts and one line per function. `--json` gives the
full document, including `capabilities` (which wire types are in use) and
`layout` (where new files should land); filter it with `jq`.

Only fall back to targeted commands when you need full input/output JSON
schemas (`pikku meta functions get <id>`) or workflow steps
(`pikku meta workflows get <id>`).

**Capability rule:** do not introduce new wires of a type whose
`capabilities.<type>` is `false` unless the user explicitly asked for it.

**Language rule:** read `metaLocale` in `pikku.config.json` (default `en`). It is
the language of every `description`, `title` and step `template` you author —
the meta that is read back to the team. It renames nothing:
functions, components, types, files, tables and columns are English in every
project, and what the app says to its users is the message catalogue. See
`pikku-concepts` → _What Language You Write In_.

## Stage 2 — State intent in plain English (BEFORE writing code)

Before touching any files, give the user one paragraph stating exactly what
you'll do. This is the lightweight "plan" — it is chat, not JSON.

> I'll declare a `todos` table in `db/tables.ts`, and two
> `pikkuSessionlessFunc`s (`createTodo`, `listTodos` with
> `readonly: true`) in `packages/functions/src/functions/`. Both
> `expose: true`, so they'll be reachable via the auto-generated RPC
> client and React Query hooks — no HTTP wiring needed. No new
> dependencies. OK to proceed?

Wait for the user to confirm or redirect. They can ask for changes ("use the
existing tasks table" / "make it a queue not http") in normal chat — no
schema, no JSON, no ceremony.

**Non-interactive runs (auto mode, CI, batch jobs):** state intent in one
paragraph and proceed without waiting. Surface course corrections promptly
in the post-implementation report.

## Stage 3 — Branch off

After confirmation, ensure the working tree is clean and create a feature
branch off the current default branch (whatever `git branch --show-current`
returns at the start — `main`, `master`, `develop`, all fine):

```bash
git status
git switch -c feature/<short-slug>
```

If the working tree is dirty, **stop and ask** — never stash silently or
overwrite uncommitted work.

## Stage 4 — Implement

Write the code as a normal human contributor would. Use the project's
existing conventions (look at neighbour files in `src/functions/`
and `.../wirings/` for style).

### RPC is the default transport

**Just write the function with `expose: true`** — that's enough to make it
callable. Pikku auto-generates an RPC client (and React Query hooks in
`.pikku/sdk/<backend>/exposed/pikku-react-query.gen.ts`) from every exposed function.
You do **not** need an HTTP wiring for callers to reach the function.

Default flow for a feature:

1. Write the function file with `expose: true` (and `readonly: true` for
   reads).
2. Run `pikku check`: the RPC map, fetch client and React Query hooks are
   regenerated. Frontends call `useListTodos()` / `mutation.mutate(...)`
   without you wiring anything.

Add an HTTP wiring **only when** the feature genuinely needs a specific
REST shape (third-party callers, webhooks, REST-conventional URLs). Most
in-app features don't.

### Hard rules that always apply

- **`expose: true`** for any function called from a frontend or another
  service. Without it the RPC client won't generate hooks for it.
- **`readonly: true` for queries.** Mark read functions as `readonly: true`
  on the function config. The runner uses this to enforce read-only sessions
  (a write func called under a readonly session is rejected). The RPC layer
  also uses it to pick `useQuery` (cacheable) vs `useMutation` for client
  hooks. Mutations leave `readonly` unset (or `false`).
- **`kind` ⇔ `auth` coupling for HTTP wirings (when you have one).** If the
  function is `pikkuFunc` (session-aware), the HTTP wiring needs
  `auth: true`. `pikkuSessionlessFunc` ⇒ `auth: false`. Mismatching is a
  hard error (PKU573).
- **HTTP method by intent (when you wire HTTP).** Reads → `GET`. Writes →
  `POST`/`PUT`/`PATCH`/`DELETE` per REST conventions.
- **Workflows.** Write `pikkuWorkflowFunc` (the step DSL); work it cannot
  express goes into a pikku function called as a step. `mode: 'inline'` is
  sync; `'distributed'` is queue-dispatched.
- **Auth checks belong on the function or wiring**, not in function bodies.
  Use the `permissions` field with a `pikkuPermission` factory.
- **Throw typed errors** from `#pikku/error` — `NotFoundError`,
  `ConflictError`, `BadRequestError`. Never bare `Error`.
- **Tables are declared in `db/tables.ts`,** annotations with them, and
  `pikku db generate` writes the SQL. Don't write migrations by hand. See the
  **pikku-kysely** skill.
- **Secrets and env-vars: NEVER `process.env`.** Declare them with
  `defineSecret` (sensitive) or `defineVariable` (non-sensitive) — both with a
  zod schema for type-safe access. Read variables with
  `services.variables.get('NAME')`. Secrets are **not available in functions** —
  read them in `services.ts` with `secrets.getSecret('NAME')` and pass the value
  into the service the function uses. See the **pikku-services** skill for the full
  pattern (including OAuth2 credentials). This applies even in `config.ts`.

### Conventions to copy from neighbours

Some patterns vary by project; **read a neighbour file before writing**:

- **Function shape**: zod schemas as exported `const`s (`CreateTodoInput`,
  `CreateTodoOutput`) passed to `input`/`output` on the func config — vs
  generic-typed config. Schema name **must match codegen expectations** (the
  exported const name = the schema name in generated `.gen.json`).
- **Imports**: `#pikku` is a namespace, not a module — one subpath per wiring.
  `pikkuFunc` / `pikkuSessionlessFunc` come from `'#pikku/function'`, `wireHTTP`
  from `'#pikku/http'`. Copy what neighbours do.
- **Service usage**: e.g. `kysely`, `redis`. Look at how an existing function
  destructures services from its first arg. **Check `application-types.d.ts`**
  to see whether services like `kysely` are typed (`Kysely<DB>`) or untyped
  (`Kysely<any>`) — that drives whether you can lean on generated DB types
  or have to coerce manually.
- **DB schema namespace**: many projects put tables under a `CREATE SCHEMA`
  (e.g. `app.todos`). Read the first migration in `sql/` to see the
  convention; reuse helper functions/triggers (e.g. `update_last_updated_at`)
  rather than redefining them.
- **HTTP wiring style** (only relevant if you're adding one). Two common
  shapes — match what the project already uses:
  - Per-route `wireHTTP({ method, route, func, auth })`.
  - Single map: `const routes = defineHTTPRoutes({ auth: false, routes: {
fooName: { method: 'post', route: '/foo', func: fooFunc } }}); wireHTTPRoutes(routes)`.

For shared wiring files (e.g. `todos.http.ts` holding both create and list):
create the file with imports if it doesn't exist; **append** wire calls and
add missing imports if it does.

## Stage 5 — Verify

Run `pikku check` and fix every failure your change caused. The exit code is
the source of truth, not warnings in the log. An error in code your change does
not reach was there before: say so, and leave it.

It type-checks the functions and every frontend. If you changed another
workspace whose own build does not run `tsc`, such as an emails package, run
`bunx tsc --noEmit` there too.

**Do not** mask errors with `as any`, `@ts-ignore`, or `--no-verify`. If
you're stuck, surface the failure to the user; don't hand them a broken
branch.

## Stage 6 — Commit

```bash
git add <the files you changed>
git commit -m "feat: <short title>"
```

Stage the files you actually touched, by path. `git add -A` / `git add .` also
sweeps up regenerated artifacts you didn't mean to commit and, where more than
one agent shares the checkout, another agent's in-progress work — which lands in
your branch and silently breaks theirs.

## Stage 7 — Hand off

Tell the user the branch name and how to review. Two options:

- **Local review:** `git diff main` on the branch.
- **PR review:** ask before pushing. Once they confirm, `git push -u origin
feature/<slug>` and surface the PR-create URL.

Do not push without explicit confirmation. Do not merge.

## Hard constraints

Not part of a feature:

- dependency changes (ask the user first)
- migrations against anything but the local development database
- `pikku deploy apply` (never deploy)
- secret writes
- network calls beyond what the implementation requires

If the feature genuinely needs any of these, **stop and ask** with a clear
explanation of why and what would change.
