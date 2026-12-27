import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  intakeHarness,
  pikkuHarnessGate,
  pikkuHarnessReference,
  planReviewGate,
  type HarnessAgentDeclaration,
  type PikkuHarnessGate,
  type ReferenceManifest,
} from '../src/index.js'
import type { HarnessAgent } from '../src/engine/engine.js'
import { gitIn } from '../src/engine/git.js'
import { parsePlanReview } from '../src/pi/plan-reviewer.js'
import {
  harnessRun,
  removeThrowaways,
  testGateWire,
  throwawayRepo,
} from './engine/test-support.js'

after(removeThrowaways)

const agent: HarnessAgentDeclaration = { model: 'default' }

const gate = (name: string, extra: Partial<PikkuHarnessGate> = {}) =>
  pikkuHarnessGate({
    name,
    description: name,
    failOn: 'high',
    writes: [],
    func: async () => [],
    ...extra,
  })

const manifest = (kind: string): ReferenceManifest => ({
  version: 1,
  id: kind,
  kind,
  input: {},
  source: { at: '2026-12-10T10:00:00Z' },
  parts: [],
})

const reference = (name: string, gates: PikkuHarnessGate[]) =>
  pikkuHarnessReference({
    name,
    description: name,
    input: {},
    gather: async () => manifest(name),
    skill: `${name}-skill`,
    intake: { gates },
  })

const names = (gates: readonly unknown[]) =>
  gates.map((entry) => (entry as PikkuHarnessGate).name)

const build = (
  o: Partial<Parameters<typeof intakeHarness>[0]> & { kinds?: string[] }
) =>
  intakeHarness({
    name: 'intake',
    description: 'plans from references',
    agent,
    gates: [],
    references: [],
    manifests: (o.kinds ?? []).map(manifest),
    ...o,
  })

describe('intakeHarness', () => {
  test('only attached kinds contribute gates', () => {
    const site = gate('site-check')
    const repo = gate('repo-check')
    const harness = build({
      gates: [gate('structure')],
      references: [reference('website', [site]), reference('repo', [repo])],
      kinds: ['website'],
    })
    assert.deepEqual(names(harness.gates), ['structure', 'site-check'])
  })

  test('cheap gates come before the reviewer', () => {
    const review = gate('review', { afterGates: true })
    const siteReview = gate('site-review', { afterGates: true })
    const harness = build({
      gates: [review, gate('structure')],
      references: [reference('website', [siteReview, gate('site-check')])],
      kinds: ['website'],
    })
    assert.deepEqual(names(harness.gates), [
      'structure',
      'site-check',
      'review',
      'site-review',
    ])
  })

  test('the capture is outside what the agent may write', () => {
    const { writes } = build({})
    assert.deepEqual(writes, ['knowledge/**', 'artifacts/plan.json'])
  })

  test('a gate named twice is refused', () => {
    assert.throws(
      () =>
        build({
          gates: [gate('structure')],
          references: [reference('website', [gate('structure')])],
          kinds: ['website'],
        }),
      /two gates named structure/
    )
  })

  test('a gate that writes into the capture is refused', () => {
    assert.throws(
      () =>
        build({
          gates: [gate('fixer', { writes: ['artifacts/references/**'] })],
        }),
      /Gate fixer of harness intake declares writes to artifacts\/references\/\*\*/
    )
    assert.doesNotThrow(() =>
      build({ gates: [gate('notes', { writes: ['knowledge/**'] })] })
    )
  })

  test('the declared policy is carried', () => {
    assert.deepEqual(build({ policy: { tries: 4 } }).policy, { tries: 4 })
    assert.equal(build({}).policy, undefined)
  })
})

describe('planReviewGate', () => {
  const reviewing = (planReview?: (input: unknown) => Promise<string[]>) => {
    const asked: unknown[] = []
    const review = planReviewGate({
      name: 'plan-review',
      question: 'Does each change name its evidence?',
      context: async (worktree) => `plan in ${worktree}`,
    })
    const run = async () => {
      const worktree = await throwawayRepo()
      return review.func(
        {
          planReview: planReview
            ? async (input: unknown) => {
                asked.push(input)
                return planReview(input)
              }
            : undefined,
        } as never,
        undefined,
        { gate: testGateWire({ worktree }) }
      )
    }
    return { review, run, asked }
  }

  test('is a late, read-only gate that fails on high', () => {
    const { review } = reviewing()
    assert.equal(review.afterGates, true)
    assert.deepEqual(review.writes, [])
    assert.equal(review.failOn, 'high')
  })

  test('a problem is one high finding', async () => {
    const { run, asked } = reviewing(async () => ['x'])
    assert.deepEqual(await run(), [
      { severity: 'high', rule: 'plan-review', message: 'x' },
    ])
    assert.equal((asked[0] as { question: string }).question.length > 0, true)
    assert.match((asked[0] as { context: string }).context, /^plan in /)
  })

  test('no problem is no finding', async () => {
    assert.deepEqual(await reviewing(async () => []).run(), [])
  })

  test('without the service the run stops on a precondition', async () => {
    await assert.rejects(reviewing().run(), { kind: 'precondition' })
  })

  const inRepo = async (
    gates: PikkuHarnessGate[],
    agentFor: (repo: string) => HarnessAgent,
    services: unknown = {}
  ) => {
    const repo = await throwawayRepo()
    await gitIn(repo)(['checkout', '-q', '-b', 'changeset/test'])
    return harnessRun({
      worktree: repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services,
      tools: {},
      harness: build({ gates }),
      policy: { tries: 3 },
      agent: agentFor(repo),
      markDone: async () => {},
    })
  }

  const commitFile =
    (repo: string, files: (attempt: number) => Record<string, string>) =>
    async (attempt: number) => {
      for (const [path, content] of Object.entries(files(attempt))) {
        await mkdir(dirname(join(repo, path)), { recursive: true })
        await writeFile(join(repo, path), content)
      }
      const git = gitIn(repo)
      await git(['add', '-A'])
      await git(['commit', '-q', '-m', `plan ${attempt}`])
    }

  test('a reply with no verdict is an infra error, never a pass', async () => {
    const { review } = reviewing()
    const result = await inRepo(
      [review],
      (repo) =>
        async ({ attempt }) => {
          await commitFile(repo, () => ({ 'artifacts/plan.json': '{}' }))(
            attempt
          )
          return { outcome: 'done' }
        },
      { planReview: async () => parsePlanReview('I am not sure') }
    )
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'plan-review')
    assert.equal(result.infra?.kind, 'unparseable')
  })

  test('the reviewer runs only after the cheap gates pass, and its problem goes to the agent', async () => {
    let cheap = 0
    let reviews = 0
    const result = await inRepo(
      [
        planReviewGate({
          name: 'plan-review',
          question: 'q',
          context: async () => 'plan',
        }),
        gate('cheap', {
          func: async () =>
            ++cheap === 1 ? [{ severity: 'high', message: 'bad' }] : [],
        }),
      ],
      (repo) =>
        async ({ attempt }) => {
          await commitFile(repo, (n) => ({ 'artifacts/plan.json': `${n}` }))(
            attempt
          )
          return { outcome: 'done' }
        },
      {
        planReview: async () => (++reviews === 1 ? ['no evidence'] : []),
      }
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 3)
    assert.equal(cheap, 3)
    assert.equal(reviews, 2)
    assert.match(
      result.feedbackHistory[1]!,
      /plan-review \(1\):[^]*no evidence/
    )
  })
})

describe('writes', () => {
  const run = async (
    gates: PikkuHarnessGate[],
    files: (attempt: number) => Record<string, string>
  ) => {
    const repo = await throwawayRepo({
      'artifacts/references/site/reference.json': '{}',
    })
    await gitIn(repo)(['checkout', '-q', '-b', 'changeset/test'])
    const result = await harnessRun({
      worktree: repo,
      base: 'main',
      changeId: 'chg_0123456789',
      services: {},
      tools: {},
      harness: intakeHarness({
        name: 'intake',
        description: 'plans',
        agent,
        gates,
        references: [],
        manifests: [],
      }),
      agent: async ({ attempt }) => {
        for (const [path, content] of Object.entries(files(attempt))) {
          await mkdir(dirname(join(repo, path)), { recursive: true })
          await writeFile(join(repo, path), content)
        }
        const git = gitIn(repo)
        await git(['add', '-A'])
        await git(['commit', '-q', '-m', `plan ${attempt}`])
        return { outcome: 'done' }
      },
      markDone: async () => {},
    })
    return result
  }

  test('an agent that edits artifacts/references/** is sent back and cannot finish', async () => {
    const result = await run([], (attempt) =>
      attempt === 1
        ? { 'artifacts/references/site/reference.json': '{"edited":true}' }
        : {
            'artifacts/references/site/reference.json': '{}',
            'artifacts/plan.json': '{}',
          }
    )
    assert.equal(result.status, 'done')
    assert.equal(result.attempts, 2)
    assert.match(result.feedbackHistory[0]!, /writes \(1\):/)
    assert.match(
      result.feedbackHistory[0]!,
      /artifacts\/references\/site\/reference\.json/
    )
  })

  test('a gate that edits artifacts/references/** fails the write guard', async () => {
    const editing = gate('editor', {
      func: async (_services, _data, { gate: wire }) => {
        await writeFile(
          join(wire.worktree, 'artifacts/references/site/reference.json'),
          '{"edited":true}'
        )
        return []
      },
    })
    const result = await run([editing], () => ({ 'artifacts/plan.json': '{}' }))
    assert.equal(result.status, 'infra')
    assert.equal(result.infra?.gate, 'editor')
    assert.equal(result.infra?.kind, 'write-outside-allowlist')
  })
})
