/**
 * One process of the restart test: a changeset through the harness engine as a harness run on a
 * KyselyWorkflowService over a SQLite file. The agent is scripted by
 * attempt; the harness is the lint gate (held when the script says so) and a formatter fixer.
 *
 *   RUN_DIR=<dir> RUN_INPUT=<json> bun harness-run-process.ts            starts a run
 *   RUN_DIR=<dir> RUN_ID=<id> bun harness-run-process.ts                 drives that run again
 *   RUN_DIR=<dir> RUN_ID=<id> ANSWER=<text> bun harness-run-process.ts   answers its question, then drives it
 *
 * It prints `run <id>` once the run exists and `output <json>` when it ends. Every effect is a line
 * of `<dir>/ledger.jsonl`, and each one checks the ledger or the repo first, since a step a kill
 * caught runs again: the agent looks for its own commit, `markDone` for its line, a hold happens once.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pikkuHarness, pikkuHarnessGate } from '../../../src/index.js'
import { InMemoryLeaseService } from '@pikku/core/services'
import { pikkuState } from '@pikku/core/state'
import { addWorkflow } from '@pikku/core/workflow'
import {
  applyPikkuSchemas,
  KyselyWorkflowService,
  workflowSchema,
} from '@pikku/kysely'
import { createBunSqliteKysely } from '@pikku/kysely-bun-sqlite'
import { HARNESS_RUN, runHarness } from '../../../src/engine/engine.js'
import { gitIn } from '../../../src/engine/git.js'
import { FAKE_CLI } from '../test-support.js'
import { lintGate, parseSilent } from './gates.js'

export type RunInput = {
  worktree: string
  changeId: string
  shortId: string
  tries: number
  /** The agent's script and its holds: `lint-then-clean+hold-agent-2`. */
  script: string
}

const DIR = process.env.RUN_DIR!
const LEDGER = join(DIR, 'ledger.jsonl')
const WORKFLOW = 'harnessRestartRun'

const effects = (): string[] => {
  try {
    return readFileSync(LEDGER, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line).key)
  } catch {
    return []
  }
}
const record = (key: string) =>
  appendFileSync(LEDGER, `${JSON.stringify({ key, pid: process.pid })}\n`)

/** Holds once per change: the first caller records the hold and waits. */
const holdOnce = async (key: string, wait: () => Promise<unknown>) => {
  if (effects().includes(key)) return
  record(key)
  await wait()
}

const parseScript = (script: string) => {
  const [name, ...holds] = script.split('+')
  return { name: name!, holds: new Set(holds) }
}

/** Per attempt, the files the agent writes: spacing for the formatter and a `debugger` for lint, then clean. */
const SCRIPTS: Record<string, Record<string, string>[]> = {
  'lint-then-clean': [
    { 'src/a.ts': 'export  const  a  =  1\ndebugger\n' },
    { 'src/a.ts': 'export const a = 2;\n' },
  ],
  // attempt 1 asks a question and writes nothing
  'ask-then-clean': [{}, { 'src/a.ts': 'export const a = 2;\n' }],
}
const QUESTION = 'Which colour?'

/** Squeezes runs of spaces in src/a.ts through the fake CLI. */
const fakeFormatterGate = pikkuHarnessGate({
  name: 'fakefmt',
  description: 'Squeezes runs of spaces in src/a.ts',
  failOn: 'medium',
  writes: ['**/*.{ts,tsx}'],
  func: async (_services, _data, { gate }) => {
    const source = await readFile(join(gate.worktree, 'src/a.ts'), 'utf8')
    const formatted = source.replace(/ {2,}/g, ' ')
    if (formatted === source) return []
    return gate.runCli(['write', 'src/a.ts', formatted], {
      binary: gate.tool('fake-cli'),
      parse: parseSilent,
    })
  },
})

/** The lint gate, first held for 10 minutes by the fake CLI's `sleep` when the script says so. */
const scriptedOxlintGate = pikkuHarnessGate({
  name: 'lint',
  description: 'The lint gate, held when the run script says so',
  failOn: 'high',
  writes: [],
  func: async (services, data, { gate }) => {
    const { script } = gate.input as RunInput
    record(`gate:lint:${gate.attempt}:${gate.changeId}`)
    if (parseScript(script).holds.has(`hold-lint-${gate.attempt}`))
      await holdOnce(`hold:lint-${gate.attempt}:${gate.changeId}`, () =>
        gate.runCli(['sleep', '600000'], {
          binary: gate.tool('fake-cli'),
          parse: () => [],
        })
      )
    return lintGate.func(services, data, { gate })
  },
})

const restartHarness = pikkuHarness({
  name: 'restart',
  description: 'Lints and formats a scripted change in a throwaway repo',
  agent: { model: 'default' },
  gates: [scriptedOxlintGate, fakeFormatterGate],
})

const agent = async (input: RunInput, attempt: number) => {
  record(`agent:${attempt}:${input.changeId}`)
  const { name, holds } = parseScript(input.script)
  const edits = SCRIPTS[name]![attempt - 1]
  if (!edits) return { outcome: 'failed' as const }
  if (name === 'ask-then-clean' && attempt === 1)
    return { outcome: 'needs-answer' as const, text: QUESTION }
  const subject = `feat(agent): #${input.shortId} attempt ${attempt}`
  const git = gitIn(input.worktree)
  if (!(await git(['log', '--format=%s'])).split('\n').includes(subject)) {
    for (const [path, content] of Object.entries(edits)) {
      await mkdir(dirname(join(input.worktree, path)), { recursive: true })
      await writeFile(join(input.worktree, path), content)
    }
    await git(['add', '-A', '--', ...Object.keys(edits)])
    await git(['commit', '--no-verify', '-q', '-m', subject])
  }
  if (holds.has(`hold-agent-${attempt}`))
    await holdOnce(
      `hold:agent-${attempt}:${input.changeId}`,
      () => new Promise((done) => setTimeout(done, 600_000))
    )
  return { outcome: 'done' as const }
}

const database = join(DIR, 'runs.sqlite')
const fresh = !existsSync(database)
const kysely = createBunSqliteKysely<any>({ filename: database })
// the first process stands in for `pikku db migrate`
if (fresh) await applyPikkuSchemas(kysely, [workflowSchema])
const service = new KyselyWorkflowService(kysely, {
  leaseService: new InMemoryLeaseService(),
})
await service.init()
pikkuState(null, 'package', 'singletonServices', {
  logger: { error() {}, info() {}, warn() {}, debug() {} },
  queueService: { add: async () => {} },
  workflowService: service,
} as never)
pikkuState(null, 'workflows', 'meta')[WORKFLOW] = {
  name: WORKFLOW,
  pikkuFuncId: WORKFLOW,
  source: 'complex',
  graphHash: `${WORKFLOW}-hash`,
} as never
pikkuState(null, 'function', 'meta')[WORKFLOW] = {
  name: WORKFLOW,
  sessionless: true,
  permissions: [],
} as never
addWorkflow(WORKFLOW, {
  func: async (_services: unknown, input: RunInput, { workflow }: any) => {
    const tools = await workflow.do(
      'Find the tools',
      async () => ({
        'fake-cli': FAKE_CLI,
      }),
      { retries: 0 }
    )
    return runHarness({
      worktree: input.worktree,
      base: 'main',
      changeId: input.changeId,
      commitMessage: ({ gate, message }) =>
        `style(${gate}): #${input.shortId} ${message}\n`,
      harness: restartHarness,
      policy: {
        tries: input.tries,
        ...(parseScript(input.script).name === 'ask-then-clean'
          ? { ask: { approvers: 'not-initiator' as const, expiry: '1d' } }
          : {}),
      },
      tools,
      services: {},
      agent: ({ attempt }) => agent(input, attempt),
      markDone: async () => {
        const key = `done:${input.changeId}`
        if (!effects().includes(key)) record(key)
      },
      workflow,
    })
  },
} as never)

const NO_RPC = undefined as never
let runId = process.env.RUN_ID
if (runId) {
  console.log(`run ${runId}`)
  if (process.env.ANSWER)
    await service.approveStep(
      runId,
      `attempt-1:ask: ${QUESTION}`,
      { answer: process.env.ANSWER },
      { userId: 'reviewer' } as never
    )
  await service.runWorkflowJob(runId, NO_RPC)
} else {
  await service.startWorkflow(
    WORKFLOW,
    JSON.parse(process.env.RUN_INPUT!),
    { type: HARNESS_RUN },
    NO_RPC,
    {
      inline: true,
      onRunCreated: (id) => {
        runId = id
        console.log(`run ${id}`)
      },
    }
  )
}
const run = await service.getRun(runId!)
console.log(
  `output ${JSON.stringify({ status: run?.status, output: run?.output })}`
)
process.exit(0)
