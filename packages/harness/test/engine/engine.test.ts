import assert from 'node:assert/strict'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { pikkuHarnessGate, pikkuHarnessGateAgent } from '../../src/index.js'
import {
  HARNESS_RUN,
  runHarness,
  type HarnessAgent,
  type GateAgentRun,
  type HarnessEvent,
  type HarnessGateAgentRunner,
  type HarnessPolicy,
  type RunHarnessOptions,
} from '../../src/engine/engine.js'
import { type Finding, HarnessInfraError } from '../../src/engine/finding.js'
import { gitIn } from '../../src/engine/git.js'
import { WorkflowSuspendedException } from '@pikku/core/workflow'
import {
  FAKE_CLI,
  removeThrowaways,
  throwawayRepo,
  workflowRun,
} from './test-support.js'
import { lintGate, parseReport, parseSilent } from './fixtures/gates.js'

after(removeThrowaways)

/** The tools the runs pin. */
const tools = { 'fake-cli': FAKE_CLI }
/** What every run gets beside its own options: no services, and the pinned tools. */
const pinned = { services: {}, tools }

/** A throwaway repo on a changeset branch cut from `main`, which the runs judge against. */
const changesetRepo = async (files?: Record<string, string>) => {
  const repo = await throwawayRepo(files)
  await gitIn(repo)(['checkout', '-q', '-b', 'changeset/test'])
  return repo
}

type GateConfig = Parameters<typeof pikkuHarnessGate>[0]

/** Formats src/a.ts by squeezing runs of spaces, through the fake CLI so it is a real child process. */
const fakeFormatter = pikkuHarnessGate({
  name: 'fakefmt',
  description: 'squeezes spaces',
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
const ids = { changeId: 'chg_0123456789' }

type Edits = Record<string, string>

/** An agent that writes the given files on each turn and commits them, as a builder would. */
const scriptedAgent = (worktree: string, turns: Edits[]) => {
  const calls: { attempt: number; feedback?: string }[] = []
  const agent: HarnessAgent = async (input) => {
    calls.push(input)
    const edits = turns[input.attempt - 1] ?? {}
    for (const [path, content] of Object.entries(edits))
      await writeFile(join(worktree, path), content)
    if (Object.keys(edits).length) {
      const git = gitIn(worktree)
      await git(['add', '-A'])
      await git(['commit', '-q', '-m', `feat: #k3x9 attempt ${input.attempt}`])
    }
    return { outcome: 'done' }
  }
  return { agent, calls }
}

/** A read-only gate run in-process that returns what `findings` gives for each call. */
const scriptedGate = (
  name: string,
  findings: (call: number) => Finding[],
  extra: Partial<GateConfig> = {}
) => {
  let calls = 0
  const gate = pikkuHarnessGate({
    name,
    description: name,
    failOn: 'high',
    writes: [],
    func: async () => findings(++calls),
    ...extra,
  })
  return { gate, calls: () => calls }
}

const run = async (
  worktree: string,
  harness: RunHarnessOptions['harness'],
  agent: HarnessAgent,
  extra: Partial<RunHarnessOptions> = {}
) => {
  const events: HarnessEvent[] = []
  let doneCalls = 0
  const run = await workflowRun((workflow) =>
    runHarness({
      worktree,
      base: 'main',
      ...ids,
      ...pinned,
      harness,
      agent,
      workflow,
      onEvent: (event) => events.push(event),
      markDone: async () => {
        doneCalls++
      },
      ...extra,
    })
  )
  return {
    result: await run.output(),
    steps: await run.service.getRunSteps(run.runId),
    events,
    doneCalls: () => doneCalls,
  }
}

const finding = (message: string, extra: Partial<Finding> = {}): Finding => ({
  file: 'src/a.ts',
  line: 1,
  severity: 'high',
  rule: 'test/rule',
  message,
  ...extra,
})

describe('runHarness', () => {
  test('a lint error goes back to the agent; the clean second attempt is done', async () => {
    const repo = await changesetRepo({
      'src/a.ts': 'export const a = 1\n',
    })
    const { agent, calls } = scriptedAgent(repo, [
      { 'src/a.ts': 'export const a = 1\ndebugger\n' },
      { 'src/a.ts': 'export const a = 2\n' },
    ])
    const { result, doneCalls } = await run(
      repo,
      { name: 'lint', gates: [lintGate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(doneCalls(), 1)
    assert.equal(calls.length, 2)
    assert.equal(calls[0]!.feedback, undefined)
    assert.equal(calls[1]!.feedback, result.feedbackHistory[0])
    assert.equal(result.feedbackHistory.length, 1)
    assert.match(
      result.feedbackHistory[0]!,
      /^Attempt 1 did not pass the gates\. Fix these findings:\n\nlint \(1\):\n- src\/a\.ts:2 \[high\] eslint\/no-debugger: `debugger` statement is not allowed/
    )
  })

  test('a fixer gets its own commit with trailers and the read-only gates see the formatted tree', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export const a = 1\n' })
    const { agent } = scriptedAgent(repo, [
      { 'src/a.ts': 'export  const  a  =  2\n' },
    ])
    const seen: string[] = []
    const probe = pikkuHarnessGate({
      name: 'probe',
      description: 'reads the tree the read-only gates see',
      failOn: 'high',
      writes: [],
      func: async (_services, _data, { gate }) => {
        seen.push(await readFile(join(gate.worktree, 'src/a.ts'), 'utf8'))
        return []
      },
    })
    const formatter = fakeFormatter
    const { result } = await run(
      repo,
      { name: 'fmt', gates: [probe, formatter] },
      agent
    )
    assert.equal(result.status, 'done')
    const formatted = 'export const a = 2\n'
    assert.deepEqual(seen, [formatted])
    const git = gitIn(repo)
    const [fix, feat] = (await git(['log', '-2', '--format=%B%x00']))
      .split('\0\n')
      .filter(Boolean)
    assert.equal(
      fix,
      `style(${formatter.name}): apply ${formatter.name} fixes (attempt 1)\n\nChange-Id: chg_0123456789\n`
    )
    assert.match(feat!, /^feat: #k3x9 attempt 1/)
    assert.equal(
      (await git(['show', '--name-only', '--format=', 'HEAD'])).trim(),
      'src/a.ts'
    )
    assert.equal(await git(['status', '--porcelain', '-uall']), '')
  })

  test('a fixer that writes outside its allowlist is infra and the agent never hears of it', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export const a = 1\n' })
    const { agent, calls } = scriptedAgent(repo, [{}])
    const rogue = pikkuHarnessGate({
      name: 'rogue',
      description: 'writes the README',
      failOn: 'medium',
      writes: ['**/*.ts'],
      workflowRetries: 1,
      func: (_services, _data, { gate }) =>
        gate.runCli(['write', 'README.md', 'changed\n'], {
          binary: gate.tool('fake-cli'),
          parse: parseSilent,
        }),
    })
    const lint = scriptedGate('later', () => [])
    const { result, events, steps } = await run(
      repo,
      { name: 'rogue', gates: [rogue, lint.gate] },
      agent
    )
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'rogue')
    assert.equal(result.infra?.kind, 'write-outside-allowlist')
    assert.match(result.infra!.message, /README\.md/)
    assert.equal(calls.length, 1)
    assert.deepEqual(result.feedbackHistory, [])
    assert.equal(lint.calls(), 0)
    assert.deepEqual(
      events.filter((event) => event.gate === 'rogue').map((e) => e.status),
      ['infra']
    )
    // Both runs are attempts of one step, failed with the infra error.
    const rogueSteps = steps.filter(
      (step) => step.stepName === 'attempt-1:fixer:rogue'
    )
    assert.deepEqual(
      rogueSteps.map((step) => [step.attemptCount, step.status]),
      [
        [1, 'failed'],
        [2, 'failed'],
      ]
    )
    assert.match(String(rogueSteps[1]!.error?.message), /README\.md/)
  })

  test('the same failing set twice stops as repeated', async () => {
    const repo = await changesetRepo({
      'src/a.ts': 'export const a = 1\n',
    })
    const { agent, calls } = scriptedAgent(repo, [
      { 'src/a.ts': 'export const a = 1\ndebugger\n' },
      { 'src/b.ts': 'export const b = 1\n' },
    ])
    const { result, doneCalls } = await run(
      repo,
      { name: 'lint', gates: [lintGate] },
      agent,
      { policy: { tries: 5 } }
    )
    assert.equal(result.status, 'repeated')
    assert.equal(result.attempts, 2)
    assert.equal(calls.length, 2)
    assert.equal(result.feedbackHistory.length, 1)
    assert.equal(result.failing?.[0]?.findings[0]?.rule, 'eslint/no-debugger')
    assert.equal(doneCalls(), 0)
  })

  test('a changing failing set keeps going until tries run out', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const gate = scriptedGate('moving', (call) => [finding(`problem ${call}`)])
    const { result } = await run(
      repo,
      { name: 'moving', gates: [gate.gate] },
      agent,
      { policy: { tries: 3 } }
    )
    assert.equal(result.status, 'gave-up')
    assert.equal(result.attempts, 3)
    assert.equal(calls.length, 3)
    assert.equal(result.feedbackHistory.length, 2)
    assert.match(result.feedbackHistory[1]!, /problem 2/)
  })

  test('unresolved module findings in a lane go back to the builder like any other', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const check = scriptedGate(
      'check',
      (call) =>
        call === 1
          ? [
              finding(
                "Cannot find module '@pikku/vite' or its corresponding type declarations.",
                { rule: 'pikku/TS2307' }
              ),
            ]
          : [],
      { writes: ['.pikku/**'] }
    )
    const { result } = await run(
      repo,
      { name: 'imports', gates: [check.gate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(calls.length, 2)
    assert.match(result.feedbackHistory[0]!, /TS2307/)
  })

  test('findings below failOn are notes and the attempt passes', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const gate = scriptedGate('advisory', () => [
      finding('consider this', { severity: 'medium' }),
    ])
    const { result, doneCalls } = await run(
      repo,
      { name: 'advisory', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(doneCalls(), 1)
    assert.equal(calls.length, 1)
    assert.deepEqual(result.feedbackHistory, [])
    assert.deepEqual(result.notes, [
      {
        gate: 'advisory',
        attempt: 1,
        finding: finding('consider this', { severity: 'medium' }),
      },
    ])
  })

  test('a gate that throws infra once is retried as its step and passes', async () => {
    const repo = await changesetRepo()
    const { agent } = scriptedAgent(repo, [])
    const flaky = scriptedGate(
      'flaky',
      (call) => {
        if (call === 1) throw new HarnessInfraError('timeout', 'slow')
        return []
      },
      { workflowRetries: 1 }
    )
    const { result, events, steps } = await run(
      repo,
      { name: 'flaky', gates: [flaky.gate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(flaky.calls(), 2)
    assert.deepEqual(
      events
        .filter((event) => event.gate === 'flaky')
        .map(({ name, status }) => [name, status]),
      [['attempt-1:gate:flaky', 'ok']]
    )
    assert.deepEqual(
      steps
        .filter((step) => step.stepName === 'attempt-1:gate:flaky')
        .map((step) => [step.attemptCount, step.status, step.error?.message]),
      [
        [1, 'failed', 'slow'],
        [2, 'succeeded', undefined],
      ]
    )
  })

  test('a gate that always throws infra ends the run after its retries', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const broken = scriptedGate(
      'broken',
      () => {
        throw new HarnessInfraError('missing-binary', 'no tool')
      },
      { workflowRetries: 2 }
    )
    const healthy = scriptedGate('healthy', () => [finding('bad')])
    const { result, doneCalls } = await run(
      repo,
      { name: 'broken', gates: [broken.gate, healthy.gate] },
      agent
    )
    assert.equal(result.status, 'infra')
    assert.deepEqual(result.infra, {
      gate: 'broken',
      kind: 'missing-binary',
      message: 'no tool',
    })
    assert.equal(broken.calls(), 3)
    assert.equal(calls.length, 1)
    assert.deepEqual(result.feedbackHistory, [])
    assert.equal(doneCalls(), 0)
  })

  test('a gate past its workflowTimeout is infra', async () => {
    const repo = await changesetRepo()
    const { agent } = scriptedAgent(repo, [])
    const slow = pikkuHarnessGate({
      name: 'slow',
      description: 'never answers in time',
      failOn: 'high',
      workflowTimeout: '50ms',
      func: () => new Promise((done) => setTimeout(() => done([]), 1_000)),
    })
    const { result } = await run(repo, { name: 'slow', gates: [slow] }, agent)
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.kind, 'timeout')
  })

  test('a gate past its workflowTimeout has its tool stopped', async () => {
    const repo = await changesetRepo()
    const { agent } = scriptedAgent(repo, [])
    const late = join(repo, '.pikku/late.txt')
    let signal: AbortSignal | undefined
    const slow = pikkuHarnessGate({
      name: 'slow-tool',
      description: 'writes a file if it is left running',
      failOn: 'high',
      workflowTimeout: '200ms',
      func: async (_services, _data, { gate }) => {
        signal = gate.signal
        await mkdir(join(gate.worktree, '.pikku'), { recursive: true })
        return gate.runCli(['write-later', late, '1500'], {
          binary: gate.tool('fake-cli'),
          parse: parseReport,
        })
      },
    })
    const started = Date.now()
    const { result } = await run(repo, { name: 'slow', gates: [slow] }, agent)
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.kind, 'timeout')
    assert.equal(signal?.aborted, true)
    // the run waited for the tool to stop, and stopping it took far less than the tool's 1500 ms
    assert.ok(Date.now() - started < 1_400, `${Date.now() - started} ms`)
    await new Promise((done) =>
      setTimeout(done, 2_000 - (Date.now() - started))
    )
    await assert.rejects(access(late))
  })

  test('a stop while a gate runs stops its tool and ends the run as aborted infra, without markDone', async () => {
    const repo = await changesetRepo()
    const { agent } = scriptedAgent(repo, [])
    const late = join(repo, '.pikku/late.txt')
    const stop = new AbortController()
    const slow = pikkuHarnessGate({
      name: 'slow-tool',
      description: 'writes a file if it is left running',
      failOn: 'high',
      func: async (_services, _data, { gate }) => {
        await mkdir(join(gate.worktree, '.pikku'), { recursive: true })
        setTimeout(() => stop.abort(), 100)
        return gate.runCli(['write-later', late, '1500'], {
          binary: gate.tool('fake-cli'),
          parse: parseReport,
        })
      },
    })
    const started = Date.now()
    const { result, doneCalls } = await run(
      repo,
      { name: 'slow', gates: [slow] },
      agent,
      { signal: stop.signal }
    )
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.kind, 'aborted')
    assert.equal(result.infra?.gate, 'slow-tool')
    assert.equal(doneCalls(), 0)
    assert.ok(Date.now() - started < 1_400, `${Date.now() - started} ms`)
    await new Promise((done) =>
      setTimeout(done, 2_000 - (Date.now() - started))
    )
    await assert.rejects(access(late))
  })

  test('uncommitted work goes back to the agent without running the gates', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export const a = 1\n' })
    const gate = scriptedGate('lint', () => [])
    const calls: { attempt: number; feedback?: string }[] = []
    const agent: HarnessAgent = async (input) => {
      calls.push(input)
      await mkdir(join(repo, '.pikku'), { recursive: true })
      await writeFile(join(repo, '.pikku/state.json'), `${input.attempt}\n`)
      if (input.attempt === 1) {
        await writeFile(join(repo, 'src/a.ts'), 'export const a = 2\n')
        await writeFile(join(repo, 'src/new.ts'), 'export const b = 1\n')
      } else {
        const git = gitIn(repo)
        await git(['add', 'src'])
        await git(['commit', '-q', '-m', 'feat: #k3x9 commit the work'])
      }
      return { outcome: 'done' }
    }
    const { result, events } = await run(
      repo,
      { name: 'clean', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(gate.calls(), 1)
    assert.equal(
      calls[1]!.feedback,
      'Attempt 1 did not pass the gates. Fix these findings:\n\n' +
        'clean-tree (2):\n' +
        '- src/a.ts [high] harness/uncommitted: uncommitted changes: commit them\n' +
        '- src/new.ts [high] harness/uncommitted: uncommitted changes: commit them'
    )
    assert.deepEqual(
      events.map(({ name, status }) => [name, status]),
      [
        ['attempt-1:agent', 'ok'],
        ['attempt-1:clean-tree', 'fail'],
        ['attempt-2:agent', 'ok'],
        ['attempt-2:clean-tree', 'ok'],
        ['attempt-2:gate:lint', 'ok'],
        ['markDone', 'ok'],
      ]
    )
  })

  test('the first turn left uncommitted costs no try, so the gates are still heard', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('lint', (run) =>
      run === 1
        ? [{ file: 'src/a.ts', severity: 'high', message: 'unused' }]
        : []
    )
    const agent: HarnessAgent = async ({ attempt }) => {
      await writeFile(join(repo, `turn-${attempt}.ts`), 'export {}\n')
      if (attempt > 1) {
        const git = gitIn(repo)
        await git(['add', '-A'])
        await git(['commit', '-q', '-m', `feat: #k3x9 turn ${attempt}`])
      }
      return { outcome: 'done' }
    }
    const { result } = await run(
      repo,
      { name: 'clean', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 3)
  })

  test('only one uncommitted turn is free', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('unused', () => [])
    const agent: HarnessAgent = async ({ attempt }) => {
      await writeFile(join(repo, `loose-${attempt}.ts`), 'export {}\n')
      return { outcome: 'done' }
    }
    const { result } = await run(
      repo,
      { name: 'clean', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'gave-up')
    assert.equal(result.attempts, 3)
    assert.equal(gate.calls(), 0)
  })

  test('an agent that never commits stops as repeated', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('lint', () => [])
    const agent: HarnessAgent = async () => {
      await writeFile(join(repo, 'loose.ts'), 'export const x = 1\n')
      return { outcome: 'done' }
    }
    const { result, doneCalls } = await run(
      repo,
      { name: 'clean', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'repeated')
    assert.equal(result.attempts, 2)
    assert.equal(result.failing?.[0]?.gate, 'clean-tree')
    assert.equal(gate.calls(), 0)
    assert.equal(doneCalls(), 0)
  })

  test('needs-answer ends the run without running gates', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('unused', () => [])
    const { result, events, doneCalls } = await run(
      repo,
      { name: 'ask', gates: [gate.gate] },
      async () => ({ outcome: 'needs-answer' })
    )
    assert.equal(result.status, 'needs-answer')
    assert.equal(result.attempts, 1)
    assert.equal(gate.calls(), 0)
    assert.equal(doneCalls(), 0)
    assert.deepEqual(
      events.map(({ name, status }) => [name, status]),
      [['attempt-1:agent', 'needs-answer']]
    )
  })

  test('feedback is trimmed whole-finding and a secret never reaches the agent', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    // built at runtime so the repository holds no secret-shaped literal
    const secret = ['AK', 'IA', 'FAKE', 'FAKE', 'FAKE', 'FAKE'].join('')
    const many = Array.from({ length: 40 }, (_, i) =>
      finding(`finding number ${i} ${'x'.repeat(40)}`, { line: i + 1 })
    )
    const gate = scriptedGate('noisy', (call) =>
      call === 1 ? [finding(`leaked ${secret} here`), ...many] : []
    )
    const maxChars = 600
    const { result } = await run(
      repo,
      { name: 'noisy', gates: [gate.gate] },
      agent,
      { policy: { feedbackMaxChars: maxChars } }
    )
    assert.equal(result.status, 'done')
    const feedback = calls[1]!.feedback!
    assert.ok(feedback.length <= maxChars, `${feedback.length} > ${maxChars}`)
    assert.ok(!feedback.includes(secret))
    assert.match(feedback, /leaked \[REDACTED\] here/)
    assert.match(feedback, /… \d+ more finding\(s\) not shown/)
    const items = feedback.split('\n').filter((line) => line.startsWith('- '))
    assert.ok(items.length > 1)
    for (const item of items.slice(1))
      assert.match(
        item,
        /^- src\/a\.ts:\d+ \[high\] test\/rule: finding number \d+ x{40}$/
      )
  })

  test('every step is one named step with an event', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export const a = 1\n' })
    const { agent } = scriptedAgent(repo, [
      { 'src/a.ts': 'export  const a = 2\n' },
    ])
    const check = scriptedGate(
      'typecheck',
      // the first attempt's check, and its rerun on the tree the formatter committed
      (call) => (call <= 2 ? [finding('type error')] : []),
      { writes: ['.pikku/**'] }
    )
    const lint = scriptedGate('lint', () => [])
    const { result, steps, events } = await run(
      repo,
      {
        name: 'all',
        gates: [lint.gate, fakeFormatter, check.gate],
      },
      agent
    )
    assert.equal(result.status, 'done')
    const expected = [
      ['attempt-1:agent', undefined, 1, 'ok'],
      ['attempt-1:clean-tree', undefined, 1, 'ok'],
      ['attempt-1:check:typecheck', 'typecheck', 1, 'fail'],
      ['attempt-1:fixer:fakefmt', 'fakefmt', 1, 'ok'],
      ['attempt-1:commit:fakefmt', 'fakefmt', 1, 'ok'],
      ['attempt-1:recheck:typecheck', 'typecheck', 1, 'fail'],
      ['attempt-1:gate:lint', 'lint', 1, 'ok'],
      ['attempt-2:agent', undefined, 2, 'ok'],
      ['attempt-2:clean-tree', undefined, 2, 'ok'],
      ['attempt-2:check:typecheck', 'typecheck', 2, 'ok'],
      ['attempt-2:fixer:fakefmt', 'fakefmt', 2, 'ok'],
      ['attempt-2:gate:lint', 'lint', 2, 'ok'],
      ['markDone', undefined, 2, 'ok'],
    ]
    assert.deepEqual(
      events.map(({ name, gate, attempt, status }) => [
        name,
        gate,
        attempt,
        status,
      ]),
      expected
    )
    // Each stage's write-guard snapshot is a step of its own, with no event.
    const snapshots: Record<string, string> = {
      'attempt-1:check:typecheck': 'attempt-1:snapshot:check:typecheck',
      'attempt-1:fixer:fakefmt': 'attempt-1:snapshot:fixer:fakefmt',
      'attempt-1:recheck:typecheck': 'attempt-1:snapshot:recheck:typecheck',
      'attempt-1:gate:lint': 'attempt-1:snapshot:gate',
      'attempt-2:check:typecheck': 'attempt-2:snapshot:check:typecheck',
      'attempt-2:fixer:fakefmt': 'attempt-2:snapshot:fixer:fakefmt',
      'attempt-2:gate:lint': 'attempt-2:snapshot:gate',
    }
    assert.deepEqual(
      steps.map(({ stepName }) => stepName),
      expected.flatMap(([name]) =>
        snapshots[name as string] ? [snapshots[name as string], name] : [name]
      )
    )
    for (const event of events)
      assert.ok(Number.isInteger(event.durationMs) && event.durationMs >= 0)
  })
})

describe('harness entries', () => {
  test('a gate listed by name cannot be run: the engine runs what it is handed', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    await assert.rejects(
      run(repo, { name: 'named', gates: ['lint'] }, agent),
      /Harness named lists lint by name, with an override or as a gate agent; the engine runs gates listed by reference/
    )
    assert.equal(calls.length, 0)
  })
})

describe('gate agents', () => {
  const reviewer = pikkuHarnessGateAgent({
    name: 'delivery',
    description: 'reads whether the change is delivered',
    model: 'default',
    goal: 'The change does what it says',
    failOn: 'high',
  })
  const scriptedRunner = (verdicts: Finding[][]) => {
    const seen: GateAgentRun[] = []
    const runner: HarnessGateAgentRunner = async (_agent, run) => {
      seen.push(run)
      return verdicts[seen.length - 1] ?? []
    }
    return { runner, seen }
  }

  test('a gate agent reads only an attempt every gate passed, and what it fails goes back to the builder', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [
      { 'a.txt': 'one\n' },
      { 'a.txt': 'two\n' },
      { 'a.txt': 'three\n' },
    ])
    const cheap = scriptedGate('cheap', (call) =>
      call === 1 ? [finding('lint first')] : []
    )
    const { runner, seen } = scriptedRunner([
      [
        finding('Checkout is not wired: the package was only added', {
          rule: 'delivery/goal-not-met',
          file: undefined,
          line: undefined,
        }),
      ],
      [],
    ])
    const { result, doneCalls, steps } = await run(
      repo,
      { name: 'reviewed', gates: [cheap.gate, reviewer] },
      agent,
      { gateAgent: runner, policy: { tries: 3 } }
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 3)
    assert.equal(doneCalls(), 1)
    // attempt 1 failed a gate, so the model did not read it; attempts 2 and 3 it did
    assert.deepEqual(
      seen.map((r) => r.attempt),
      [2, 3]
    )
    assert.equal(seen[0]!.changeId, ids.changeId)
    assert.match(
      calls[2]!.feedback ?? '',
      /delivery \(1\):\n- \[high\] delivery\/goal-not-met: Checkout is not wired/
    )
    assert.ok(
      steps.some(({ stepName }) => stepName === 'attempt-2:agent-gate:delivery')
    )
  })

  test('a gate agent that fails the same way twice ends the run repeated, not done', async () => {
    const repo = await changesetRepo()
    const { agent } = scriptedAgent(repo, [
      { 'a.txt': 'one\n' },
      { 'a.txt': 'two\n' },
    ])
    const missing = finding('Checkout is not wired', {
      rule: 'delivery/goal-not-met',
      file: undefined,
      line: undefined,
    })
    const { runner } = scriptedRunner([[missing], [missing]])
    const { result, doneCalls } = await run(
      repo,
      { name: 'reviewed', gates: [reviewer] },
      agent,
      { gateAgent: runner, policy: { tries: 3 } }
    )
    assert.equal(result.status, 'repeated')
    assert.equal(doneCalls(), 0)
    assert.deepEqual(result.failing, [
      { gate: 'delivery', findings: [missing] },
    ])
  })

  test('a gate agent that gives no answer ends the run as infra, not done and not sent back', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [{ 'a.txt': 'one\n' }])
    const runner: HarnessGateAgentRunner = async () => {
      throw new HarnessInfraError('unparseable', 'no verdict')
    }
    const { result, doneCalls } = await run(
      repo,
      { name: 'reviewed', gates: [reviewer] },
      agent,
      { gateAgent: runner }
    )
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'delivery')
    assert.equal(doneCalls(), 0)
    assert.equal(calls.length, 1)
  })

  test('a harness with a gate agent and nothing to run it with is refused before the builder', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    await assert.rejects(
      run(repo, { name: 'reviewed', gates: [reviewer] }, agent),
      /Harness reviewed lists the gate agent delivery, and the run was given nothing to run gate agents with/
    )
    assert.equal(calls.length, 0)
  })
})

/** The reasons of the approvals the run waits on. */
const pendingWaivers = async (
  service: Awaited<ReturnType<typeof workflowRun>>['service'],
  runId: string
) =>
  (await service.getRunSteps(runId))
    .filter((step) => step.status === 'running')
    .map((step) => step.stepName.replace(/^__workflow_approval:/, ''))

describe('runHarness in a harness run', () => {
  test('tries defaults to 2', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const gate = scriptedGate('moving', (call) => [finding(`problem ${call}`)])
    const { result } = await run(
      repo,
      { name: 'two', gates: [gate.gate] },
      agent
    )
    assert.equal(result.status, 'gave-up')
    assert.equal(result.attempts, 2)
    assert.equal(calls.length, 2)
  })

  test('a run not started with the harness wire is refused before the agent runs', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    await assert.rejects(
      workflowRun(
        (workflow) =>
          runHarness({
            worktree: repo,
            base: 'main',
            ...ids,
            ...pinned,
            harness: { name: 'plain', gates: [] },
            agent,
            workflow,
            markDone: async () => {},
          }),
        { type: 'http' }
      ),
      /runs only in a harness run: start the workflow with the wire \{ type: 'harness' \}, not 'http'/
    )
    assert.equal(calls.length, 0)
  })

  /** A gate whose first run fails on findings a person may waive; later runs pass. */
  const phoneGate = () =>
    scriptedGate(
      'pages',
      (call) =>
        call === 1
          ? [
              finding('/about at 390 px differs\nmore', { rule: 'test/phone' }),
              finding('/ at 390 px differs', { rule: 'test/phone' }),
            ]
          : [],
      { waivable: ['test/phone'] }
    )

  const waiverRun = async (
    gates: RunHarnessOptions['harness']['gates'],
    policy?: HarnessPolicy,
    extra: Partial<RunHarnessOptions> = {}
  ) => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    let doneCalls = 0
    const run = await workflowRun(
      (workflow) =>
        runHarness({
          worktree: repo,
          base: 'main',
          ...ids,
          ...pinned,
          harness: { name: 'waive', gates },
          ...(policy ? { policy } : {}),
          agent,
          workflow,
          markDone: async () => {
            doneCalls++
          },
          ...extra,
        }),
      { type: HARNESS_RUN, pikkuUserId: 'starter' }
    )
    return { run, calls, doneCalls: () => doneCalls }
  }

  test('waived findings do not skip the gate agents: what they fail still keeps the change from done', async () => {
    const pages = phoneGate()
    const reviewer = pikkuHarnessGateAgent({
      name: 'delivery',
      description: 'reads the change',
      model: 'default',
      goal: 'The change does what it says',
      failOn: 'high',
    })
    const read: number[] = []
    const { run, doneCalls } = await waiverRun(
      [pages.gate, reviewer],
      { tries: 1 },
      {
        gateAgent: async (_agent, { attempt }) => {
          read.push(attempt)
          return [
            finding('Checkout is not wired', { rule: 'delivery/goal-not-met' }),
          ]
        },
      }
    )
    for (const reason of await pendingWaivers(run.service, run.runId))
      await run.service.approveStep(run.runId, reason, { waive: true }, {
        userId: 'reviewer',
      } as never)
    await run.replay()
    const result = await run.output()
    assert.deepEqual(read, [1])
    assert.equal(result.status, 'gave-up')
    assert.equal(result.failing?.[0]?.gate, 'delivery')
    assert.equal(doneCalls(), 0)
  })

  test('waivable findings that are all that fails wait on a person; waived, they are notes and the run is done', async () => {
    const pages = phoneGate()
    const { run, calls, doneCalls } = await waiverRun([pages.gate])
    assert.equal((await run.run()).status, 'suspended')
    const reasons = await pendingWaivers(run.service, run.runId)
    assert.deepEqual(reasons, [
      'attempt-1:waive:pages:1: /about at 390 px differs',
      'attempt-1:waive:pages:2: / at 390 px differs',
    ])
    for (const reason of reasons)
      await run.service.approveStep(run.runId, reason, { waive: true }, {
        userId: 'reviewer',
      } as never)
    await run.replay()
    const result = await run.output()
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 1)
    assert.deepEqual(result.feedbackHistory, [])
    assert.deepEqual(
      result.notes.map(({ gate, finding }) => [gate, finding.rule]),
      [
        ['pages', 'test/phone'],
        ['pages', 'test/phone'],
      ]
    )
    assert.equal(calls.length, 1)
    assert.equal(pages.calls(), 1)
    assert.equal(doneCalls(), 1)
  })

  test('only a signed-in person who did not start the run can waive; the builder cannot', async () => {
    const { run } = await waiverRun([phoneGate().gate])
    const [reason] = await pendingWaivers(run.service, run.runId)
    await assert.rejects(
      run.service.approveStep(run.runId, reason!, { waive: true }),
      /requires a signed-in user/
    )
    await assert.rejects(
      run.service.approveStep(run.runId, reason!, { waive: true }, {
        userId: 'starter',
      } as never),
      /started this run may not answer/
    )
  })

  test('a refused waiver keeps its finding failing, and it goes to the builder', async () => {
    const pages = phoneGate()
    const { run, calls } = await waiverRun([pages.gate])
    const reasons = await pendingWaivers(run.service, run.runId)
    await run.service.approveStep(run.runId, reasons[0]!, { waive: true }, {
      userId: 'reviewer',
    } as never)
    await run.service.approveStep(run.runId, reasons[1]!, { waive: false }, {
      userId: 'reviewer',
    } as never)
    await run.replay()
    const result = await run.output()
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(calls.length, 2)
    assert.match(result.feedbackHistory[0]!, /\/ at 390 px differs/)
    assert.doesNotMatch(result.feedbackHistory[0]!, /\/about/)
    assert.deepEqual(
      result.notes.map(({ finding }) => finding.message.split('\n')[0]),
      ['/about at 390 px differs']
    )
  })

  test('an expired waiver keeps its finding failing', async () => {
    const { run, calls } = await waiverRun([phoneGate().gate], {
      waive: { approvers: 'not-initiator', expiry: 200 },
    })
    assert.equal((await run.run()).status, 'suspended')
    await new Promise((done) => setTimeout(done, 300))
    await run.replay()
    const result = await run.output()
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(calls.length, 2)
    assert.match(result.feedbackHistory[0]!, /\/about at 390 px differs/)
    assert.deepEqual(result.notes, [])
  })

  test('no waiver is asked while another finding fails the attempt', async () => {
    const other = scriptedGate('lint', (call) =>
      call === 1 ? [finding('real problem')] : []
    )
    const { run, calls } = await waiverRun([phoneGate().gate, other.gate])
    const result = await run.output()
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(calls.length, 2)
    assert.match(result.feedbackHistory[0]!, /real problem/)
    assert.match(result.feedbackHistory[0]!, /\/about at 390 px differs/)
    assert.deepEqual(await pendingWaivers(run.service, run.runId), [])
  })

  test("each tool a gate runs records its duration and exit code in the run's analytics", async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export  const a = 1\n' })
    const recorded: Record<string, unknown>[] = []
    const { result } = await run(
      repo,
      { name: 'cli', gates: [fakeFormatter] },
      scriptedAgent(repo, []).agent,
      {
        analytics: {
          record: async (event) => {
            recorded.push(event)
          },
        },
      }
    )
    assert.equal(result.status, 'done')
    assert.equal(recorded.length, 1)
    const [event] = recorded
    assert.deepEqual(
      { ...event, durationMs: undefined },
      {
        name: 'harness.cli',
        gate: 'fakefmt',
        attempt: 1,
        exitCode: 0,
        durationMs: undefined,
      }
    )
    assert.ok(Number.isInteger(event!.durationMs))
  })
})

/** Writes the attempt's file and commits it, unless that attempt's commit is already in. */
const idempotentAgent =
  (repo: string): HarnessAgent =>
  async ({ attempt }) => {
    const git = gitIn(repo)
    const subject = `feat: #k3x9 attempt ${attempt}`
    if ((await git(['log', '--format=%s'])).split('\n').includes(subject))
      return { outcome: 'done' }
    await writeFile(
      join(repo, 'src/a.ts'),
      attempt === 1
        ? 'export  const  a  =  1\ndebugger\n'
        : 'export const a = 2\n'
    )
    await git(['add', '-A'])
    await git(['commit', '-q', '-m', subject])
    return { outcome: 'done' }
  }

/**
 * Runs the harness to its end. With `killAt`, that step's work is done and then the pass dies
 * before its result is stored (the run is left suspended), and the run is replayed.
 */
const runDurably = async (killAt?: string) => {
  const repo = await changesetRepo({
    'src/a.ts': 'export const a = 0\n',
  })
  let doneCalls = 0
  let killed = false
  const run = await workflowRun((workflow) =>
    runHarness({
      worktree: repo,
      base: 'main',
      ...ids,
      ...pinned,
      harness: {
        name: 'durable',
        gates: [lintGate, fakeFormatter],
      },
      agent: idempotentAgent(repo),
      workflow: {
        ...workflow,
        do: ((name: string, fn: () => Promise<unknown>, options: object) =>
          workflow.do(
            name,
            async () => {
              const result = await fn()
              if (name === killAt && !killed) {
                killed = true
                throw new WorkflowSuspendedException(workflow.runId, 'killed')
              }
              return result
            },
            options
          )) as typeof workflow.do,
      },
      markDone: async () => {
        doneCalls++
      },
    })
  )
  assert.equal(killed, killAt !== undefined, `${killAt} was never reached`)
  if (killAt) {
    assert.equal((await run.run()).status, 'suspended')
    await run.replay()
  }
  const log = (await gitIn(repo)(['log', '--format=%T %s%n%b%x00'])).trim()
  return { result: await run.output(), log, doneCalls }
}

describe('runHarness replayed', () => {
  test('a pass killed mid-step replays to the same result and the same commits', async () => {
    const baseline = await runDurably()
    assert.equal(baseline.result.status, 'done')
    assert.equal(baseline.result.attempts, 2)
    assert.equal(baseline.doneCalls, 1)
    assert.match(
      baseline.log,
      /style\(fakefmt\): apply fakefmt fixes \(attempt 1\)/
    )
    for (const killAt of [
      'attempt-1:fixer:fakefmt',
      'attempt-1:commit:fakefmt',
      'attempt-1:gate:lint',
      'attempt-2:agent',
      'markDone',
    ]) {
      const killed = await runDurably(killAt)
      assert.deepEqual(killed.result, baseline.result, killAt)
      assert.equal(killed.log, baseline.log, killAt)
      assert.equal(
        killed.doneCalls,
        killAt === 'markDone' ? 2 : 1,
        `${killAt}: markDone calls`
      )
    }
  })
})

describe('beforeGates', () => {
  test('runs as one step before the gates; its findings go to the agent in their place', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('later', () => [])
    const { agent, calls } = scriptedAgent(repo, [])
    const seen: number[] = []
    const { result, steps } = await run(
      repo,
      { name: 'prepared', gates: [gate.gate] },
      agent,
      {
        beforeGates: {
          name: 'prepare',
          run: async ({ attempt, changeId }) => {
            seen.push(attempt)
            assert.equal(changeId, ids.changeId)
            return attempt === 1 ? [finding('not generated')] : []
          },
        },
      }
    )
    assert.equal(result.status, 'done')
    assert.deepEqual(seen, [1, 2])
    assert.equal(gate.calls(), 1)
    assert.match(
      calls[1]!.feedback!,
      /prepare \(1\):\n- src\/a\.ts:1 \[high\] test\/rule: not generated/
    )
    assert.ok(
      steps.some((step) => step.stepName === 'attempt-1:before:prepare')
    )
  })

  test('an infra error it throws ends the run without the agent hearing of it', async () => {
    const repo = await changesetRepo()
    const { agent, calls } = scriptedAgent(repo, [])
    const { result } = await run(repo, { name: 'prepared', gates: [] }, agent, {
      beforeGates: {
        name: 'prepare',
        run: async () => {
          throw new HarnessInfraError('missing-binary', 'no generator')
        },
      },
    })
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'prepare')
    assert.equal(calls.length, 1)
  })

  test('its name cannot be a gate’s', async () => {
    const repo = await changesetRepo()
    const gate = scriptedGate('prepare', () => [])
    await assert.rejects(
      run(
        repo,
        { name: 'clash', gates: [gate.gate] },
        scriptedAgent(repo, []).agent,
        {
          beforeGates: { name: 'prepare', run: async () => [] },
        }
      ),
      /Gate name prepare is kept for the engine/
    )
  })
})

describe('what a run is identified by', () => {
  test('without a changeId it is the run’s id; commitMessage replaces the fix commit’s message', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export  const a = 1\n' })
    const { result } = await run(
      repo,
      { name: 'cli', gates: [fakeFormatter] },
      scriptedAgent(repo, []).agent,
      {
        changeId: undefined,
        commitMessage: ({ gate, changeId, message }) =>
          `fix: ${gate}\n\n${message}\nRun: ${changeId}\n`,
      }
    )
    assert.equal(result.status, 'done')
    assert.match(
      await gitIn(repo)(['log', '-1', '--format=%B']),
      /^fix: fakefmt\n\napply fakefmt fixes \(attempt 1\)\nRun: (?!chg_)\S+/
    )
  })
})

describe('what the agent may change', () => {
  test('a commit outside the writes fails the attempt and goes back to the agent; putting it back passes', async () => {
    const repo = await changesetRepo({
      'src/a.ts': 'export const a = 0\n',
      'secrets.txt': 'original\n',
    })
    let gateRuns = 0
    const gate = scriptedGate('look', () => {
      gateRuns++
      return []
    })
    const { agent, calls } = scriptedAgent(repo, [
      { 'src/a.ts': 'export const a = 1\n', 'secrets.txt': 'changed\n' },
      { 'secrets.txt': 'original\n' },
    ])
    const { result } = await run(
      repo,
      { name: 'cli', gates: [gate.gate], writes: ['src/**'] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.match(calls[1]!.feedback!, /secrets\.txt/)
    assert.match(calls[1]!.feedback!, /harness\/outside-writes/)
  })

  test('rewriting history below the base cannot undo what the base holds', async () => {
    const repo = await throwawayRepo({ 'src/a.ts': 'export const a = 0\n' })
    const git = gitIn(repo)
    await writeFile(join(repo, 'secrets.txt'), 'kept\n')
    await git(['add', '-A'])
    await git(['commit', '-q', '-m', 'add secrets'])
    await git(['checkout', '-q', '-b', 'changeset/test'])
    const agent: HarnessAgent = async ({ attempt }) => {
      // attempt 1 drops the base's commit, so nothing since the merge base names the file
      if (attempt === 1) await git(['reset', '-q', '--hard', 'main~1'])
      else await git(['reset', '-q', '--hard', 'main'])
      await writeFile(join(repo, 'src/a.ts'), `export const a = ${attempt}\n`)
      await git(['commit', '-q', '-am', `attempt ${attempt}`])
      return { outcome: 'done' }
    }
    const gate = scriptedGate('look', () => [])
    const { result } = await run(
      repo,
      { name: 'cli', gates: [gate.gate], writes: ['src/**'] },
      agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.match(result.feedbackHistory[0]!, /harness\/history-rewritten/)
    assert.equal(gate.calls(), 1)
  })

  test('moving the base branch onto the work does not hide it', async () => {
    const repo = await changesetRepo({ 'secrets.txt': 'original\n' })
    const git = gitIn(repo)
    const agent: HarnessAgent = async ({ attempt }) => {
      if (attempt === 1) {
        await writeFile(join(repo, 'secrets.txt'), 'changed\n')
        await git(['commit', '-q', '-am', 'attempt 1'])
        await git(['branch', '-f', 'main', 'HEAD'])
      }
      return { outcome: 'done' }
    }
    const { result } = await run(
      repo,
      {
        name: 'cli',
        gates: [scriptedGate('look', () => []).gate],
        writes: ['src/**'],
      },
      agent,
      { policy: { tries: 1 } }
    )
    assert.equal(result.status, 'gave-up')
    assert.match(
      JSON.stringify(result.failing),
      /harness\/outside-writes.*|secrets\.txt/
    )
  })

  test('what a fixer gate writes is allowed', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export  const a = 1\n' })
    const { result } = await run(
      repo,
      { name: 'cli', gates: [fakeFormatter], writes: ['docs/**'] },
      scriptedAgent(repo, [{ 'src/a.ts': 'export   const a = 2\n' }]).agent
    )
    assert.equal(result.status, 'done')
  })

  test('without writes nothing is refused', async () => {
    const repo = await changesetRepo({ 'src/a.ts': 'export const a = 0\n' })
    const { result } = await run(
      repo,
      { name: 'cli', gates: [fakeFormatter] },
      scriptedAgent(repo, [
        { 'src/a.ts': 'export const a = 1\n', 'any.txt': 'x\n' },
      ]).agent
    )
    assert.equal(result.status, 'done')
  })
})

describe('afterGates', () => {
  const later = (
    name: string,
    findings: (call: number) => Finding[],
    log?: string[]
  ) =>
    scriptedGate(
      name,
      (call) => {
        log?.push(name)
        return findings(call)
      },
      { afterGates: true }
    )

  test('an after-gates gate is skipped when a gate fails', async () => {
    const repo = await changesetRepo()
    const cheap = scriptedGate('cheap', (call) =>
      call === 1 ? [finding('broken')] : []
    )
    const review = later('review', () => [])
    const { result, steps } = await run(
      repo,
      { name: 'late', gates: [review.gate, cheap.gate] },
      scriptedAgent(repo, []).agent
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.equal(cheap.calls(), 2)
    assert.equal(review.calls(), 1)
    assert.deepEqual(
      steps.map((step) => step.stepName).filter((name) => /late/.test(name)),
      ['attempt-2:snapshot:late:review', 'attempt-2:late:review']
    )
  })

  test('after-gates gates run in order, stop at the first failure', async () => {
    const repo = await changesetRepo()
    const log: string[] = []
    const first = later(
      'first',
      (call) => (call === 1 ? [finding('no')] : []),
      log
    )
    const second = later('second', () => [], log)
    const { result } = await run(
      repo,
      { name: 'late', gates: [first.gate, second.gate] },
      scriptedAgent(repo, []).agent
    )
    assert.equal(result.status, 'done')
    assert.deepEqual(log, ['first', 'first', 'second'])
    assert.match(result.feedbackHistory[0]!, /first \(1\):/)
  })

  test('an after-gates gate that writes fails the write guard', async () => {
    const repo = await changesetRepo()
    const writer = pikkuHarnessGate({
      name: 'writer',
      description: 'writes a file',
      failOn: 'high',
      afterGates: true,
      func: async (_services, _data, { gate }) => {
        await mkdir(join(gate.worktree, 'out'), { recursive: true })
        await writeFile(join(gate.worktree, 'out', 'x'), 'x')
        return []
      },
    })
    const { result } = await run(
      repo,
      { name: 'late', gates: [writer] },
      scriptedAgent(repo, []).agent
    )
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'writer')
  })
})

describe('a harness declares its tries', () => {
  test('harness.policy.tries is used when the caller gives none', async () => {
    const repo = await changesetRepo()
    const failing = scriptedGate('lint', (call) => [finding(`problem ${call}`)])
    const agent = scriptedAgent(repo, [{}, {}, {}, {}, {}]).agent
    const { result } = await run(
      repo,
      { name: 'declared', gates: [failing.gate], policy: { tries: 2 } },
      agent
    )
    assert.equal(result.status, 'gave-up')
    assert.equal(result.attempts, 2)
  })
})

describe('policy.ask', () => {
  const ASK = { approvers: 'owner', expiry: '1d' } as const

  /** An agent that asks on its first turn and is done on every other. */
  const asking = () => {
    const calls: { attempt: number; feedback?: string }[] = []
    const agent: HarnessAgent = async (input) => {
      calls.push(input)
      return input.attempt === 1
        ? { outcome: 'needs-answer', text: 'Which colour?\nBlue or red' }
        : { outcome: 'done' }
    }
    return { agent, calls }
  }

  const askedRun = async (
    gate: ReturnType<typeof scriptedGate>,
    policy: HarnessPolicy,
    agent: HarnessAgent
  ) => {
    const repo = await changesetRepo()
    let doneCalls = 0
    const run = await workflowRun(
      (workflow) =>
        runHarness({
          worktree: repo,
          base: 'main',
          ...ids,
          ...pinned,
          harness: { name: 'ask', gates: [gate.gate] },
          policy,
          agent,
          workflow,
          markDone: async () => {
            doneCalls++
          },
        }),
      { type: HARNESS_RUN, pikkuUserId: 'starter' }
    )
    return { run, doneCalls: () => doneCalls }
  }

  const pending = async (run: Awaited<ReturnType<typeof workflowRun>>) =>
    (await run.service.getRunSteps(run.runId))
      .filter((step) => step.status === 'running')
      .map((step) => step.stepName.replace(/^__workflow_approval:/, ''))

  test('needs-answer with policy.ask waits on an approval and resumes with the answer', async () => {
    const { agent, calls } = asking()
    const gate = scriptedGate('lint', (call) =>
      call === 1 ? [finding('real problem')] : []
    )
    const { run, doneCalls } = await askedRun(
      gate,
      { tries: 2, ask: ASK },
      agent
    )
    assert.equal((await run.run()).status, 'suspended')
    assert.deepEqual(await pending(run), [
      'attempt-1:ask: Which colour? Blue or red',
    ])
    assert.equal(calls.length, 1)
    await run.service.approveStep(
      run.runId,
      'attempt-1:ask: Which colour? Blue or red',
      { answer: 'Blue' },
      { userId: 'starter' } as never
    )
    await run.replay()
    const result = await run.output()
    assert.equal(calls.length, 3)
    assert.equal(calls[1]!.feedback, 'The person answered:\nBlue')
    // the question did not use a try: attempt 2 failed a gate and attempt 3 still ran
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 3)
    assert.equal(result.feedbackHistory[0], 'The person answered:\nBlue')
    assert.match(result.feedbackHistory[1]!, /real problem/)
    assert.equal(gate.calls(), 2)
    assert.equal(doneCalls(), 1)
  })

  test('an unanswered question that expires ends the run as needs-answer', async () => {
    const { agent, calls } = asking()
    const { run, doneCalls } = await askedRun(
      scriptedGate('lint', () => []),
      { ask: { approvers: 'owner', expiry: 200 } },
      agent
    )
    assert.equal((await run.run()).status, 'suspended')
    await new Promise((done) => setTimeout(done, 300))
    await run.replay()
    const result = await run.output()
    assert.equal(result.status, 'needs-answer')
    assert.equal(result.attempts, 1)
    assert.equal(calls.length, 1)
    assert.equal(doneCalls(), 0)
  })

  test('an answer is redacted and capped before the agent reads it', async () => {
    const { agent, calls } = asking()
    const { run } = await askedRun(
      scriptedGate('lint', () => []),
      { tries: 2, ask: ASK, feedbackMaxChars: 40 },
      agent
    )
    await run.run()
    const token = 'ghp_' + 'a'.repeat(36)
    await run.service.approveStep(
      run.runId,
      'attempt-1:ask: Which colour? Blue or red',
      { answer: `use ${token} then ${'x'.repeat(200)}` },
      { userId: 'starter' } as never
    )
    await run.replay()
    await run.output()
    const feedback = calls[1]!.feedback!
    assert.ok(!feedback.includes(token))
    assert.ok(feedback.length <= 'The person answered:\n'.length + 40)
  })

  test('an empty answer is no answer: the run ends needs-answer and the agent is not run again', async () => {
    const { agent, calls } = asking()
    const { run } = await askedRun(
      scriptedGate('lint', () => []),
      { tries: 2, ask: ASK },
      agent
    )
    await run.run()
    await run.service.approveStep(
      run.runId,
      'attempt-1:ask: Which colour? Blue or red',
      { answer: '   ' },
      { userId: 'starter' } as never
    )
    await run.replay()
    assert.equal((await run.output()).status, 'needs-answer')
    assert.equal(calls.length, 1)
  })

  test('without policy.ask needs-answer ends the run', async () => {
    const { agent, calls } = asking()
    const { run } = await askedRun(
      scriptedGate('lint', () => []),
      {},
      agent
    )
    const result = await run.output()
    assert.equal(result.status, 'needs-answer')
    assert.equal(result.attempts, 1)
    assert.equal(calls.length, 1)
    assert.deepEqual(await pending(run), [])
  })
})
