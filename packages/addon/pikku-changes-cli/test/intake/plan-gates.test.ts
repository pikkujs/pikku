import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { intakeHarness } from '@pikku/harness'
import { harnessRun } from '../../../../harness/test/engine/test-support.js'
import {
  planEvidenceGate,
  planShapeGate,
  planStructureGate,
  websitePlanReviewGate,
} from '../../src/intake/plan-gates.js'
import { websiteReference } from '../../src/intake/website-reference.js'
import { gitIn, removeThrowaways } from '../lib/test-support.js'
import { WILDWOMAN_PLANS, wildwomanProject } from '../lib/wildwoman.js'

afterEach(removeThrowaways)

type Plan = (typeof WILDWOMAN_PLANS)[number]

const findingsOf = async (gate: typeof planStructureGate, worktree: string) =>
  (
    await gate.func(
      {} as never,
      undefined as never,
      {
        gate: { worktree },
      } as never
    )
  ).filter(Boolean)

describe('the plan gates over the four plans the planner filed', () => {
  test('structure: all four plans are valid plans, and one that depends on a change it does not have is not', async () => {
    for (const plan of WILDWOMAN_PLANS)
      assert.deepStrictEqual(
        await findingsOf(planStructureGate, await wildwomanProject(plan)),
        [],
        plan
      )
    const top = await wildwomanProject('b83b2adb')
    const file = join(top, 'artifacts/plan.json')
    const plan = JSON.parse(readFileSync(file, 'utf8'))
    plan[1].dependsOn = ['nowhere']
    writeFileSync(file, JSON.stringify(plan))
    const findings = await findingsOf(planStructureGate, top)
    assert.strictEqual(findings.length, 1)
    assert.strictEqual(findings[0]!.rule, 'plan/structure')
    assert.match(findings[0]!.message, /nowhere/)
  })

  test('evidence: a change with no Evidence lines is a finding', async () => {
    const top = await wildwomanProject('b83b2adb')
    const file = join(top, 'artifacts/plan.json')
    const plan = JSON.parse(readFileSync(file, 'utf8'))
    plan[0].body = plan[0].body.replace(/Evidence:[\s\S]*$/, '')
    writeFileSync(file, JSON.stringify(plan))
    const findings = await findingsOf(planEvidenceGate, top)
    assert.ok(findings.length >= 1)
    assert.ok(findings.every((f) => f.rule === 'plan/evidence'))
  })

  test('the reviewer gate stops, and does not pass, when there is no valid plan to read', async () => {
    const top = await wildwomanProject('b83b2adb')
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

  test('a plan file that is too large is a finding and is not read', async () => {
    const top = await wildwomanProject('b83b2adb')
    writeFileSync(join(top, 'artifacts/plan.json'), ' '.repeat(600_000))
    const findings = await findingsOf(planStructureGate, top)
    assert.match(findings[0]!.message, /larger than/)
  })

  test('a missing plan file is a finding', async () => {
    const top = await wildwomanProject('b83b2adb')
    rmSync(join(top, 'artifacts/plan.json'))
    const findings = await findingsOf(planStructureGate, top)
    assert.match(findings[0]!.message, /artifacts\/plan\.json is missing/)
  })

  test('evidence: one finding for the plan that rests on a note alone, none for the others', async () => {
    const counts: Record<Plan, number> = {
      '345f8ed7': 1,
      b83b2adb: 0,
      ba85f88b: 0,
      '2f3788bd': 0,
    }
    for (const plan of WILDWOMAN_PLANS)
      assert.strictEqual(
        (await findingsOf(planEvidenceGate, await wildwomanProject(plan)))
          .length,
        counts[plan],
        plan
      )
  })

  test('shape: what the planning rules ask for, plan by plan', async () => {
    const counts: Record<Plan, number> = {
      '345f8ed7': 3,
      b83b2adb: 1,
      ba85f88b: 2,
      '2f3788bd': 1,
    }
    for (const plan of WILDWOMAN_PLANS)
      assert.strictEqual(
        (await findingsOf(planShapeGate, await wildwomanProject(plan))).length,
        counts[plan],
        plan
      )
  })

  test('the gates read the plan and change nothing', async () => {
    for (const gate of [planStructureGate, planEvidenceGate, planShapeGate])
      assert.deepStrictEqual(gate.writes, [])
  })
})

describe('an intake run: the model reads only a plan the code passed', () => {
  const manifest = {
    version: 1 as const,
    id: 'www.wildwomanreborn.com',
    kind: 'website',
    input: { url: 'https://www.wildwomanreborn.com/' },
    source: { at: '2026-12-10T00:00:00.000Z' },
    parts: [],
  }

  const intake = async (plan: Plan, mutate?: (plan: any[]) => void) => {
    const top = await wildwomanProject(plan)
    if (mutate) {
      const file = join(top, 'artifacts/plan.json')
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      mutate(parsed)
      writeFileSync(file, JSON.stringify(parsed))
      const git = gitIn(top)
      await git(['add', '-A'])
      await git(['commit', '-q', '-m', 'plan'])
    }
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
    const { result, calls } = await intake('345f8ed7')
    assert.notStrictEqual(result.status, 'done')
    assert.strictEqual(calls.length, 0)
  })

  test('a plan that passes the cheap gates is read once', async () => {
    const { result, calls } = await intake('2f3788bd', (plan) => {
      plan[0].body = plan[0].body.replace(/submit[A-Z]\w*\(/g, (m: string) =>
        m.slice(0, -1)
      )
    })
    assert.strictEqual(result.status, 'done')
    assert.strictEqual(calls.length, 1)
    assert.match(calls[0]!, /getPublicSitePage/)
  })
})
