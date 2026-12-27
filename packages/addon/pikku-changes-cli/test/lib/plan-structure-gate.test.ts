import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { planStructureGate } from '../../src/lib/plan-structure-gate.js'
import { removeThrowaways } from './test-support.js'
import { cloneProject } from './example-clone.js'

afterEach(removeThrowaways)

const findingsOf = async (gate: typeof planStructureGate, worktree: string) =>
  (
    await gate.func(
      {} as never,
      undefined as never,
      { gate: { worktree } } as never
    )
  ).filter(Boolean)

describe('the plan structure gate over an example clone plan', () => {
  test('a clone plan whose frontend change lists no pages, or more than five, is refused as filing would refuse it', async () => {
    const top = await cloneProject()
    const file = join(top, 'artifacts/plan.json')
    const plan = JSON.parse(readFileSync(file, 'utf8'))
    const frontend = plan.find((c: any) => c.specialist === 'frontend')
    delete frontend.pages
    writeFileSync(file, JSON.stringify(plan))
    const none = await findingsOf(planStructureGate, top)
    assert.strictEqual(none.length, 1)
    assert.match(none[0]!.message, /pages/i)
    frontend.pages = ['/a', '/b', '/c', '/d', '/e', '/f']
    writeFileSync(file, JSON.stringify(plan))
    const many = await findingsOf(planStructureGate, top)
    assert.strictEqual(many.length, 1)
    assert.match(many[0]!.message, /at most 5|5 pages|pages/i)
  })

  test('structure: the example plan is a valid plan, and one that depends on a change it does not have is not', async () => {
    assert.deepStrictEqual(
      await findingsOf(planStructureGate, await cloneProject()),
      []
    )
    const top = await cloneProject()
    const file = join(top, 'artifacts/plan.json')
    const plan = JSON.parse(readFileSync(file, 'utf8'))
    plan[1].dependsOn = ['nowhere']
    writeFileSync(file, JSON.stringify(plan))
    const findings = await findingsOf(planStructureGate, top)
    assert.strictEqual(findings.length, 1)
    assert.strictEqual(findings[0]!.rule, 'plan/structure')
    assert.match(findings[0]!.message, /nowhere/)
  })

  test('a plan file that is too large is a finding and is not read', async () => {
    const top = await cloneProject()
    writeFileSync(join(top, 'artifacts/plan.json'), ' '.repeat(600_000))
    const findings = await findingsOf(planStructureGate, top)
    assert.match(findings[0]!.message, /larger than/)
  })

  test('a missing plan file is a finding', async () => {
    const top = await cloneProject()
    rmSync(join(top, 'artifacts/plan.json'))
    const findings = await findingsOf(planStructureGate, top)
    assert.match(findings[0]!.message, /artifacts\/plan\.json is missing/)
  })

  test('the gate reads the plan and changes nothing', () => {
    assert.deepStrictEqual(planStructureGate.writes, [])
  })
})
