# @pikku/harness

Harnesses for Pikku. Experimental.

A harness declares an agent and the gates its work must pass.

## Exploring an asset

```ts
import { pikkuHarness } from '@pikku/harness'

export const illustration = pikkuHarness({
  name: 'illustration',
  description: 'Explore a variation of an image',
  agent: { model: 'default', skills: [] },
  assets: { accepts: ['image/*'], produces: ['image/png'] },
  gates: [],
})
```

Use `pikku graph asset image/png --json` to see which harnesses accept and
produce PNGs. The same direct lookup is available from `assetGraph(harnesses,
'image/png')`. Declare literal media types, families such as `image/*`, or
`*/*`. A match suggests a possible operation. The host still checks permissions,
the actual input bytes and the suitability of the result. A `HarnessAsset`
identifies an immutable version and its input versions within one project.

A run judges Git commits by default. For an isolated exploration the **host**
can set `workspace: 'isolated'` in the options it supplies to the run extension.
The host must isolate the agent, supply a trusted working directory as
`worktree`, use an empty `base`, and give trusted read-only gates access to
immutable candidate outputs. The flag creates no security boundary. Do not
take it from the caller or grant the agent access to verifier scratch.
Omit the harness's Git `writes` policy. Fixers and commit reviewers require Git.
With `gates: []`, completion carries no independent verification claim.
Publish outputs idempotently in `markDone`. For a revision, start a new run
against the same authorized session and retain earlier versions.

See [Agents choose strategies and gates verify results](knowledge/decisions/agents-choose-strategies-and-gates-verify-results.md)
for how to divide responsibilities between an agent, its skills, its tools and
the infrastructure that checks the result.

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

## The agent

A harness says who its agent is, not only which model it runs:

```typescript
export const lampHarness = pikkuHarness({
  name: 'lamp',
  description: 'Designs a printable lamp',
  agent: {
    model: 'default',
    prompt: 'agent/prompt.md',
    skills: ['agent/skills/lamp'],
    tools: 'read,bash,edit,write,mcp__blender__*',
    mcp: { blender: { command: 'uvx', args: ['blender-mcp'] } },
    env: { DISABLE_TELEMETRY: 'true' },
    talk: { prompt: 'agent/talk.md' },
  },
  gates: [fitGate],
  writes: ['design.json', 'build.py'],
})
```

- Paths are relative to the root of the package that declares the harness, and
  every value is a literal, so it is in the harness meta. Secrets never go here.
- `talk` is what differs when a person talks to the agent. Without `talk.tools`
  a talking agent can only read. Talking loads the agent's prompt and skills and
  nothing else: no extension, no MCP server, and nothing the project's own Pi
  configuration declares.
- `env` may not set `PATH`, `HOME`, `NODE_OPTIONS`, `NODE_PATH`,
  `PI_CODING_AGENT_DIR` or a `LD_*`/`DYLD_*` variable, and an MCP server's `env`
  may not hold a value starting with `!`, which Pi runs as a command.
- `writes` are the paths the agent's commits may change, besides what the gates
  write. The engine fails an attempt that changes anything else, or that no
  longer has the commit the run started from in its history, and that finding
  cannot be waived. Without `writes` nothing is refused.

`piProfile({ agent, root, mode: 'build' | 'talk', scratch })` from
`@pikku/harness/pi` turns a declaration into Pi's options. It refuses a path that
leaves the package.

## Talking, then building

`piSession` keeps a conversation with Pi open (RPC mode): `send` starts a turn or
steers the running one, and `abort`, `settled` and `close` do what they say.

A build can start from that conversation and still be talked to:

```typescript
const steering = piSteering()
const agent = piAgent({
  // …
  forkFrom: chatSessionFile, // the first attempt knows what was said
  steering, // steering.send('rounder') reaches the running attempt
})
```

The chat session is copied, never changed. A message sent between attempts is
added to the next attempt's message. One Pi did not work on is put back, and
`piAgent` reports what is still waiting when an attempt ends
(`steer-undelivered`); after the last attempt, `steering.take()` has them.
Messages are held in memory.

`piSession` does not trust the project's own Pi configuration unless given
`approve: true`, has the builder's default tools, and cancels any dialog an
extension raises, as a steered build does.

## Running

`runHarness` runs in a workflow run started with the wire
`{ type: HARNESS_RUN }`. It runs the agent in a git worktree, then the gates, and
sends failing findings back until an attempt passes, repeats itself or runs out
of tries. Every agent turn, gate run and commit is a step of the run.

A workflow runs only from its compiled graph, and a workflow's own wire takes a
named function for a step, never a closure. So a harness run is declared, not
written as a body:

```typescript
import { pikkuHarnessWorkflowFunc } from '@pikku/harness'

export const buildRun = pikkuHarnessWorkflowFunc({ harness: buildHarness })
```

`pikku` compiles it to a graph of one call to `runHarness`. The app installs the
run extension on its workflow service, once, and says what each run needs:

```typescript
import { harnessRunExtension } from '@pikku/harness/engine'
import { harnessEpoch, piAgent } from '@pikku/harness/pi'

workflowService.addRunExtension(
  harnessRunExtension(async ({ input }) => ({
    worktree, // a git worktree the work is built in
    base: 'main', // what its commits are judged against
    harness: buildHarness,
    services,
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
  }))
)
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

## Research before deployment

A trusted host can supply `research` with an organization ID, project ID and a grant. The engine binds it to the current run ID and passes only `operations` and `execute` to the agent. The host must limit the grant to the approved read operations and resource, enforce expiry on each call and keep credentials outside the workflow. The engine revokes the grant when the run ends, including on failure. An application stage requires its own approval.
