import { describe, test } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PlannedChange } from '../../src/lib/change-plan.js'
import {
  planProblems,
  planShapeProblems,
  MAX_PAGE_CHANGES,
  type PlanReviewer,
} from '../../src/lib/plan-shape.js'
import { checkPlanShape } from '../../src/functions/changes-file.function.js'

const project = async (seeded: boolean) => {
  const top = await mkdtemp(join(tmpdir(), 'pikku-plan-shape-'))
  execFileSync('git', ['init', '-q'], { cwd: top })
  const site = join(top, 'artifacts', 'references', 'example.com')
  await mkdir(join(site, 'seed'), { recursive: true })
  if (seeded) await writeFile(join(site, 'seed', 'site_page.json'), '[]')
  return top
}

const change = (
  title: string,
  body: string,
  pages?: string[]
): PlannedChange => ({
  ref: title,
  title,
  body,
  specialist: 'build',
  dependsOn: [],
  pages,
})

const SEED =
  'Done when pikku db seed --from artifacts/references/example.com/seed --tables site_page,site_block loads every page and a second run changes nothing.'
const content = change(
  'Content',
  `Declare sitePage and siteBlock. Declare getPublicSitePage with mock: true. ${SEED}`
)
const forms = change(
  'Forms',
  'Declare courseApplication with one column per answer, and submitCourseApplication({firstName}) with mock: true.'
)

describe('planShapeProblems', () => {
  test('a project whose capture has no seed is not checked', async () => {
    assert.deepEqual(planShapeProblems([forms], await project(false)), [])
  })

  test('a good plan has no problems', async () => {
    assert.deepEqual(
      planShapeProblems([content, forms], await project(true)),
      []
    )
  })

  test('a plan that never loads the capture seed is refused', async () => {
    const problems = planShapeProblems([forms], await project(true))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /no change loads the capture's seed/)
    assert.match(problems[0], /--tables site_page,site_block/)
  })

  test('the content change that also declares a submit function is refused', async () => {
    const mixed = change(
      'Pages and applications',
      `${content.body} Declare submitShapeshifterApplication({email}) with mock: true.`
    )
    const problems = planShapeProblems([mixed, forms], await project(true))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /same change as the table it writes/)
  })

  test("a change that takes its fields from another change's signatures is refused", async () => {
    const dependent = change(
      'Forms',
      'Declare courseApplication with one column per answer in the signatures declared in the first change.'
    )
    const problems = planShapeProblems(
      [content, dependent],
      await project(true)
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /signatures declared in another change/)
  })

  test('more than six changes that list pages are one change per group of pages', async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        change(`Page group ${i}`, 'Build these pages.', [`/p${i}`])
      )
    const top = await project(true)
    assert.deepEqual(
      planShapeProblems([content, ...many(MAX_PAGE_CHANGES)], top),
      []
    )
    const problems = planShapeProblems(
      [content, ...many(MAX_PAGE_CHANGES + 1)],
      top
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /7 changes list pages/)
  })
})

describe('planProblems: the reviewer is asked last', () => {
  const reviewer = (answer: string[] | Error) => {
    const calls: number[] = []
    const r: PlanReviewer = {
      review: async () => {
        calls.push(1)
        if (answer instanceof Error) throw answer
        return answer
      },
    }
    return { r, calls }
  }

  test('not asked when the fixed checks already found something', async () => {
    const { r, calls } = reviewer(['model problem'])
    const problems = await planProblems([forms], await project(true), r)
    assert.match(problems[0], /no change loads/)
    assert.equal(calls.length, 0)
  })

  test('asked once, and what it says is the problems, when the fixed checks pass', async () => {
    const { r, calls } = reviewer(['change "Forms" duplicates a fact'])
    const problems = await planProblems(
      [content, forms],
      await project(true),
      r
    )
    assert.deepEqual(problems, ['change "Forms" duplicates a fact'])
    assert.equal(calls.length, 1)
  })

  test('a reviewer that fails does not stop the plan', async () => {
    const { r } = reviewer(new Error('down'))
    assert.deepEqual(
      await planProblems([content, forms], await project(true), r),
      []
    )
  })

  test('not asked in a project with no seed', async () => {
    const { r, calls } = reviewer(['x'])
    assert.deepEqual(await planProblems([forms], await project(false), r), [])
    assert.equal(calls.length, 0)
  })
})

describe('checkPlanShape', () => {
  test('refuses once with every problem, then files with them as an open question', async () => {
    const top = await project(true)
    const plan = [forms]
    await assert.rejects(
      () => checkPlanShape(plan, top, null),
      /plan was not filed: its shape breaks the planning rules[\s\S]*no change loads the capture's seed/
    )
    await checkPlanShape(plan, top, null)
    assert.match(
      plan[0].body,
      /Open question: the plan's shape did not meet the planning rules/
    )
  })
})
