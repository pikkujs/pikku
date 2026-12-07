# @pikku/harness

Harnesses for Pikku. Experimental.

A harness declares an agent that builds and the gates its work must pass.

| Entry point             | What it holds                                                               | Needs                |
| ----------------------- | --------------------------------------------------------------------------- | -------------------- |
| `@pikku/harness`        | `pikkuHarness`, `pikkuHarnessGate`, `pikkuHarnessGateAgent` and their types | nothing              |
| `@pikku/harness/engine` | `runHarness`, the loop that runs a harness, and the helpers gates use       | `@pikku/core`, `zod` |
| `@pikku/harness/pi`     | `piAgent` and `piGateAgent`: the builder and the reviewer run with Pi       | the same, for types  |

## Install

A project that only declares harnesses needs a dev dependency:

```bash
npm install --save-dev @pikku/harness
```

An app that runs them needs it at runtime, with `@pikku/core` and `zod`. The
package is AGPL-3.0-only, so an app that runs the engine takes on that licence's
terms, including those for users who reach it over a network.

## Declaring

```typescript
import {
  pikkuHarness,
  pikkuHarnessGate,
  type HarnessFinding,
} from '@pikku/harness'

export const typesGate = pikkuHarnessGate({
  name: 'types',
  description: 'Reports a type error in the change',
  failOn: 'high',
  writes: [],
  func: async (): Promise<HarnessFinding[]> => [],
})

export const buildHarness = pikkuHarness({
  name: 'build',
  description: 'Builds one change',
  agent: { model: 'default' },
  gates: [typesGate],
})
```

The Pikku CLI reads the declarations from your source into the harness meta, and
leaves gates out of the app bootstrap and every deployment unit.

## Running

`runHarness` is the body of a workflow run started with the wire
`{ type: HARNESS_RUN }`. It runs the agent in a git worktree, then the gates, and
sends failing findings back until an attempt passes, repeats itself or runs out
of tries. Every agent turn, gate run and commit is a step of the run.

```typescript
import { runHarness } from '@pikku/harness/engine'
import { harnessEpoch, piAgent } from '@pikku/harness/pi'

const result = await runHarness({
  worktree, // a git worktree the work is built in
  base: 'main', // what its commits are judged against
  harness: buildHarness,
  services,
  workflow, // the wire of the harness run
  agent: piAgent({
    worktree,
    nodePath, // absolute path of node
    piCli, // absolute path of Pi's cli.js
    sessionName: 'greeting',
    epoch: await harnessEpoch(worktree),
    prompt: 'Add a greeting, commit, and stop.',
    resolveModel: (alias) => models[alias],
    needsAnswer: async () => false,
  }),
  markDone: async () => {}, // may be called again: key it on runId
})
```

- The engine runs gates and gate agents listed by reference. A name or a
  `.with()` override is refused.
- Gates leave committing to the engine: one that moves HEAD ends the run. When a
  fixer's changes are committed, the check gates run again on that tree.
- `beforeGates` is the host's work before the gates of an attempt, such as
  generating files they read.
- A harness with a gate agent needs `gateAgent`, for example
  `piGateAgent({ nodePath, piCli, session, epoch, resolveModel, describeChange })`.
- The agent has a shell in the worktree and is not sandboxed. Run work that other
  people ask for in an isolated machine or container.
- Process locks stop a tool or agent left by a killed server. They tell
  processes apart by start time, read from `/proc` or `ps`; where neither
  answers, a lock is dropped and nothing is stopped.
