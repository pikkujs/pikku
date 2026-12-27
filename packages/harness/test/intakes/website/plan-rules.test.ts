import { describe, test } from 'node:test'
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PlannedChange } from '../../../src/intakes/website/plan.js'
import {
  websitePlanShapeProblems,
  MAX_PAGE_CHANGES,
} from '../../../src/intakes/website/plan-rules.js'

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

describe('websitePlanShapeProblems', () => {
  test('a project whose capture has no seed is not checked', async () => {
    assert.deepEqual(
      websitePlanShapeProblems([forms], await project(false)),
      []
    )
  })

  test('a good plan has no problems', async () => {
    assert.deepEqual(
      websitePlanShapeProblems([content, forms], await project(true)),
      []
    )
  })

  test('a plan that never loads the capture seed is refused', async () => {
    const problems = websitePlanShapeProblems([forms], await project(true))
    assert.equal(problems.length, 1)
    assert.match(problems[0], /no change loads the capture's seed/)
    assert.match(problems[0], /--tables site_page,site_block/)
  })

  test('the content change that also declares a submit function is refused', async () => {
    const mixed = change(
      'Pages and applications',
      `${content.body} Declare submitNewsletterSignup({email}) with mock: true.`
    )
    const problems = websitePlanShapeProblems(
      [mixed, forms],
      await project(true)
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /same change as the table it writes/)
  })

  test("a change that takes its fields from another change's signatures is refused", async () => {
    const dependent = change(
      'Forms',
      'Declare courseApplication with one column per answer in the signatures declared in the first change.'
    )
    const problems = websitePlanShapeProblems(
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
      websitePlanShapeProblems([content, ...many(MAX_PAGE_CHANGES)], top),
      []
    )
    const problems = websitePlanShapeProblems(
      [content, ...many(MAX_PAGE_CHANGES + 1)],
      top
    )
    assert.equal(problems.length, 1)
    assert.match(problems[0], /7 changes list pages/)
  })
})
