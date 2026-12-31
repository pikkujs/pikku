# Harness declarations (experimental)

A harness declares an agent that builds and the gates its work must pass. A
gate is decided by code, a gate agent by a model; both report findings, never a
score. The declarations live in `@pikku/harness` and are marked experimental.
Gates never reach the app bootstrap or a deployment unit. A project that only
declares harnesses installs the package as a dev dependency; an app that runs
them imports `runHarness` from `@pikku/harness/engine` (see Running).

## Declaring

```typescript
import {
  pikkuHarness,
  pikkuHarnessGate,
  pikkuHarnessGateAgent,
  type HarnessFinding,
} from '@pikku/harness'
import type { HarnessGateName } from '#pikku/harness/pikku-harness-gate-names.gen.js'

export const typesGate = pikkuHarnessGate({
  name: 'types',
  description: 'Reports a type error in the change',
  failOn: 'high', // the lowest severity that fails the gate
  writes: [], // reads only, so it runs beside the other read-only gates
  workflowTimeout: '5m', // optional, as is workflowRetries
  func: async (_services, _data, { gate }): Promise<HarnessFinding[]> =>
    gate.runCli(['--noEmit'], {
      binary: gate.tool('tsc'), // an absolute binary pinned for the run
      parse: ({ stdout, code }) => [], // the tool's output as findings
    }),
})

export const formatGate = pikkuHarnessGate({
  name: 'format',
  description: 'Formats the changed files',
  failOn: 'medium',
  writes: ['**/*.{ts,tsx}'],
  func: async (): Promise<HarnessFinding[]> => [], // runs the formatter
})

export const reviewer = pikkuHarnessGateAgent({
  name: 'review',
  description: 'Reads the diff for dead code',
  model: 'cheap', // a model alias
  goal: 'The change adds no unused code',
  failOn: 'high',
})

export const defaultGates = [typesGate, formatGate] as const

export const buildHarness = pikkuHarness<HarnessGateName>({
  name: 'build',
  description: 'Builds one changeset',
  agent: { model: 'default' },
  gates: [...defaultGates, reviewer.with({ failOn: 'medium' })],
})
```

- A **gate** (`pikkuHarnessGate`) is an ordinary function config with a `func`
  that returns `HarnessFinding[]` (`{ file?, line?, severity, rule?, message }`,
  severity `low | medium | high`). Its only input is its config and
  `wire.gate`: `worktree`, `base`, `attempt`, `changeId`, `input` (what the
  harness run was started with; check its shape before reading it), `scratch`,
  `signal`, `tool(name)` (an absolute binary pinned for the run; it throws when
  there is none) and `runCli(args, { binary, parse, okCodes?, timeoutMs? })`.
  Never a path from whoever runs it. Never set `expose`.
- `writes` lists the paths a gate may change and defaults to `.pikku/**`. It
  also decides when the gate runs: only under `.pikku` (codegen) runs first and
  alone; anywhere else (a formatter's `['**/*.{ts,tsx}']`) is a fixer, run alone
  with its changes committed by the engine; `[]` runs beside the other
  read-only gates.
- `waivable` lists the rules of a gate's findings a person may waive; when they
  are all that fails an attempt, the engine asks on `workflow.approval`.
- A **gate agent** (`pikkuHarnessGateAgent`) has no body: `model`, `goal` and
  `failOn`.
- A **harness** lists its gates by name, by reference to a declared gate or gate
  agent, with `.with({ failOn })` to change one gate's threshold for this
  harness, or as a spread of a `const` array of these. Every entry has to be
  readable from source: a computed list is refused (`PKU124`). The engine runs
  only gates listed by reference: it has their bodies.
- A harness names gates of its own package: an addon that declares gates
  declares the harness that lists them.

## The agent and what it may change

`agent` takes more than `model`: `prompt` (a markdown file), `skills`, `tools`,
`extensions`, `mcp` (`{ name: { command, args?, env? } | { url } }`), `env`, and
`talk: { prompt?, tools? }` for when a person talks to it (read-only unless
`talk.tools` says otherwise). Paths are relative to the declaring package's root.
Every value is a literal, or codegen fails with `PKU124`. `writes` on the harness
lists what the agent's commits may change besides the gates' `writes`; anything
else is the finding `harness/outside-writes`, which cannot be waived. `writes`
is a reserved gate name.

## What codegen writes

`pikku all` writes, under `.pikku/harness/`:

- `pikku-harness-meta.gen.json`: `harnessesMeta`, `gateAgentsMeta` and
  `gatesMeta` (each gate's function meta, with `harness: true`, `failOn`,
  `writes`, `workflowRetries`, `workflowTimeout`).
- `pikku-harness-gate-names.gen.ts`: `HarnessGateName`, the union of every gate
  and gate agent name; pass it to `pikkuHarness<HarnessGateName>` so a typo is a
  type error.

A harness listing a name nobody declares fails codegen with `PKU157`. A gate with
no `func` fails with `PKU236`, a `failOn` that is not a literal severity or a
computed `writes` with `PKU124`.

## What stays out of the app

Gates carry `harness: true` in their function meta, their own marker (scenarios
are marked `scenario`). They are left out of the app's function registrations
and meta, its schema register and every deployment unit, standalone included.
Gates are not RPCs. A harness and its gates are read by whatever runs them,
from the generated meta.

## Running

`runHarness` from `@pikku/harness/engine` is the body of a workflow run started
with the wire `{ type: HARNESS_RUN }`:

- It takes `worktree` and `base` (a git worktree and what its commits are judged
  against), `harness`, `services`, `workflow`, `agent` and `markDone`.
- `agent` is any `({ attempt, feedback }) => Promise<{ outcome }>`. It commits its
  work; uncommitted files go back to it. `piAgent` from `@pikku/harness/pi` is one,
  and needs `nodePath`, `piCli`, `sessionName`, `epoch` (`harnessEpoch(worktree)`),
  `prompt`, `resolveModel` and `needsAnswer`.
- `gates` must be listed by reference. A name or a `.with()` override is refused.
- A harness with a gate agent needs `gateAgent`: `piGateAgent` takes `session`,
  `epoch`, `resolveModel` and `describeChange(input)`, the text of what was asked.
- `changeId` defaults to the run's id; `commitMessage` replaces the message of a
  fixer gate's commit and must contain the fix's `message`; `beforeGates` is host work run before the gates, whose
  findings go to the agent in their place.
- Only the engine commits: a gate that moves HEAD ends the run as `infra`. After a
  fixer's changes are committed the check gates run again on that tree, and that
  verdict is the one that counts.
- `markDone({ runId, changeId, attempt })` may be called again after a restart, so
  key what it does on `runId`.
- A gate agent passes only on a verdict line that is exactly `PASS`.

`@pikku/harness/engine` and `/pi` need `@pikku/core` and `zod`. The agent has a
shell and is not sandboxed.
