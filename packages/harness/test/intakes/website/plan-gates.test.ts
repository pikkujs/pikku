import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gitIn } from '../../../src/engine/git.js'
import { pikkuHarnessGate } from '../../../src/harness.js'
import { intakeHarness } from '../../../src/intake.js'
import {
  planEvidenceGate,
  planShapeGate,
  websitePlanReviewGate,
} from '../../../src/intakes/website/plan-gates.js'
import { websiteReference } from '../../../src/intakes/website/reference.js'
import { harnessRun, removeThrowaways } from '../../engine/test-support.js'
import { HOST, exampleProject, type PlanFlaw } from './example-site.js'

afterEach(removeThrowaways)

const findingsOf = async (gate: typeof planShapeGate, worktree: string) =>
  (
    await gate.func(
      {} as never,
      undefined as never,
      {
        gate: { worktree },
      } as never
    )
  ).filter(Boolean)

describe('the plan gates over the example plan and its variants', () => {
  test('evidence: a change with no Evidence lines is a finding', async () => {
    const top = await exampleProject()
    const file = join(top, 'artifacts/plan.json')
    const plan = JSON.parse(readFileSync(file, 'utf8'))
    plan[0].body = plan[0].body.replace(/Evidence:[\s\S]*$/, '')
    writeFileSync(file, JSON.stringify(plan))
    const findings = await findingsOf(planEvidenceGate, top)
    assert.ok(findings.length >= 1)
    assert.ok(findings.every((f) => f.rule === 'plan/evidence'))
  })

  test('the reviewer gate stops, and does not pass, when there is no valid plan to read', async () => {
    const top = await exampleProject()
    rmSync(join(top, 'artifacts/plan.json'))
    await assert.rejects(
      websitePlanReviewGate.func(
        { planReview: async () => [] } as never,
        undefined as never,
        { gate: { worktree: top } } as never
      ),
      (e: any) => e.kind === 'precondition'
    )
  })

  test('the good plan has no findings from either gate', async () => {
    const top = await exampleProject()
    assert.deepStrictEqual(await findingsOf(planEvidenceGate, top), [])
    assert.deepStrictEqual(await findingsOf(planShapeGate, top), [])
  })

  test('evidence: the plan that rests a line on a note alone has one finding, naming the note; no other variant has one', async () => {
    const flaws: PlanFlaw[] = [
      'note-only',
      'content-submits',
      'borrowed-fields',
      'no-seed',
      'page-per-change',
    ]
    for (const flaw of flaws) {
      const found = await findingsOf(
        planEvidenceGate,
        await exampleProject(flaw)
      )
      assert.strictEqual(found.length, flaw === 'note-only' ? 1 : 0, flaw)
      if (flaw === 'note-only') {
        assert.match(found[0]!.message, /rests on a note alone/)
        assert.match(found[0]!.message, /note:interactions\.md/)
      }
    }
  })

  test('shape: each variant breaks exactly one rule, and only the shape gate says so', async () => {
    const expected: Record<PlanFlaw, RegExp> = {
      'note-only': /^$/,
      'content-submits': /same change as the table it writes/,
      'borrowed-fields': /signatures declared in another change/,
      'no-seed': /no change loads the capture's seed/,
      'page-per-change': /6 changes list pages|7 changes list pages/,
    }
    for (const [flaw, message] of Object.entries(expected) as [
      PlanFlaw,
      RegExp,
    ][]) {
      const found = await findingsOf(planShapeGate, await exampleProject(flaw))
      if (flaw === 'note-only') assert.deepStrictEqual(found, [], flaw)
      else {
        assert.strictEqual(found.length, 1, flaw)
        assert.match(found[0]!.message, message)
        assert.strictEqual(found[0]!.rule, 'plan/shape')
      }
    }
  })

  test('the gates read the plan and change nothing', async () => {
    for (const gate of [planEvidenceGate, planShapeGate])
      assert.deepStrictEqual(gate.writes, [])
  })
})

/** Stands in for the changes addon's structure gate: the plan is a list. */
const planStructureGate = pikkuHarnessGate({
  name: 'plan-structure',
  description: 'The plan file is a list',
  failOn: 'high',
  writes: [],
  func: async (_services, _data, { gate }) =>
    Array.isArray(
      JSON.parse(
        readFileSync(join(gate.worktree, 'artifacts/plan.json'), 'utf8')
      )
    )
      ? []
      : [
          {
            file: 'artifacts/plan.json',
            severity: 'high' as const,
            rule: 'plan/structure',
            message: 'not a list',
          },
        ],
})

describe('an intake run: the model reads only a plan the code passed', () => {
  const manifest = {
    version: 1 as const,
    id: HOST,
    kind: 'website',
    input: { url: `https://${HOST}/` },
    source: { at: '2026-01-01T00:00:00.000Z' },
    parts: [],
  }

  const intake = async (flaw?: PlanFlaw) => {
    const top = await exampleProject(flaw)
    const git = gitIn(top)
    const base = (await git(['rev-parse', 'HEAD'])).trim()
    const calls: string[] = []
    const harness = intakeHarness({
      name: 'intake',
      description: 'plans from the website',
      agent: { model: 'default' },
      gates: [planStructureGate],
      references: [websiteReference],
      manifests: [manifest],
      policy: { tries: 2 },
    })
    const result = await harnessRun({
      worktree: top,
      base,
      changeId: 'chg_0123456789',
      harness,
      services: {
        planReview: async ({ context }: { context: string }) => {
          calls.push(context)
          return []
        },
      },
      tools: {},
      agent: async ({ attempt }: { attempt: number }) => {
        await writeFile(
          join(top, 'knowledge/site/touch.md'),
          `notes ${attempt}\n`
        )
        await git(['add', 'knowledge/site/touch.md'])
        await git(['commit', '-q', '-m', 'notes'])
        return { outcome: 'done' }
      },
      markDone: async () => {},
    } as never)
    return { result, calls }
  }

  test('a plan the shape rules refuse never reaches the reviewer', async () => {
    const { result, calls } = await intake('no-seed')
    assert.notStrictEqual(result.status, 'done')
    assert.strictEqual(calls.length, 0)
  })

  test('a plan that passes the cheap gates is read once', async () => {
    const { result, calls } = await intake()
    assert.strictEqual(result.status, 'done')
    assert.strictEqual(calls.length, 1)
    assert.match(calls[0]!, /getPublicSitePage/)
  })
})
