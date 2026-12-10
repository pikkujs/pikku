import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { PlannedChange } from './change-plan.js'
import { REFERENCES_DIR } from './page-reference.js'

/** The site folders of a project that has captured seed records (`seed/site_page.json`). */
const seededSites = (top: string): string[] => {
  const root = join(top, REFERENCES_DIR)
  try {
    return readdirSync(root).filter((site) =>
      existsSync(join(root, site, 'seed', 'site_page.json'))
    )
  } catch {
    return []
  }
}

const SEED_COMMAND =
  /pikku db seed --from\s+\S*seed\S*\s+--tables\s+\S*site_page\S*/
const CONTENT_TABLES = /\b(?:sitePage|siteBlock|site_page|site_block)\b/
const SUBMIT_SIGNATURE = /\bsubmit[A-Z]\w*\s*\(/
const OTHER_CHANGES_SIGNATURES =
  /\b(?:signatures?|columns?|fields?)\b[^.]{0,40}\b(?:declared|listed|named|given)\s+in\s+(?:the\s+)?(?:first|previous|data|content|#\d+)\b/i
/** More changes than this that list pages are one change per group of pages. */
export const MAX_PAGE_CHANGES = 6

/**
 * The shape of a clone's plan, checked without a model: the rules of the planning skill that have one right answer.
 * Each problem names the change and the rule, so the planner can fix it in the same turn. Only a project whose
 * capture holds seed records is checked; any other plan has nothing to compare with.
 */
export function planShapeProblems(
  plan: PlannedChange[],
  top: string
): string[] {
  const sites = seededSites(top)
  if (!sites.length) return []
  const problems: string[] = []
  const label = (c: PlannedChange) => `change "${c.title}"`

  const loaders = plan.filter((c) => SEED_COMMAND.test(c.body))
  if (!loaders.length)
    problems.push(
      `no change loads the capture's seed: the change that declares sitePage and siteBlock says "Done when" \`pikku db seed --from artifacts/references/${sites[0]}/seed --tables site_page,site_block\` fills an empty database, and a second run changes nothing`
    )

  for (const c of plan) {
    if (CONTENT_TABLES.test(c.body) && SUBMIT_SIGNATURE.test(c.body))
      problems.push(
        `${label(c)} declares the site's tables and also a submit... function. A function's signature is declared in the same change as the table it writes (the forms change), so the content change declares only getPublicSitePage`
      )
    if (OTHER_CHANGES_SIGNATURES.test(c.body))
      problems.push(
        `${label(c)} takes its fields from signatures declared in another change. Write the form's fields once, in the change that declares its table and its submit... signature`
      )
  }

  const pageChanges = plan.filter((c) => (c.pages ?? []).length > 0)
  if (pageChanges.length > MAX_PAGE_CHANGES)
    problems.push(
      `${pageChanges.length} changes list pages. Pages are site_page records drawn by a few templates: one change for the block-rendering route (and the Markdown document variant), one for each layout no block can draw (home, events, a form), not one per group of pages`
    )
  return problems
}

/** What a reviewer model is asked, with the planning rules as its checklist. */
export const PLAN_REVIEW_QUESTION =
  'You review a plan of changes for rebuilding a website, against these rules only; list each violation as one line naming the change, or answer with an empty list. (1) A clone is a few templates, not one change per page or group of pages. (2) No table is planned that the capture gives no seed for; repeated facts stay site_block rows. (3) A function signature is declared in the same change as the table it writes, and the content change declares only the read function. (4) Each fact lives in one place. (5) No change types page text into code, messages or a dev seed. Report only violations of these rules.'

/** The plan as the reviewer reads it: one block per change, with its specialist and body. */
export const planReviewContext = (plan: PlannedChange[]): string =>
  plan
    .map((c, i) => `#${i + 1} ${c.title} [${c.specialist}]\n${c.body}`)
    .join('\n\n')

export interface PlanReviewer {
  review(plan: PlannedChange[]): Promise<string[]>
}

/** A reviewer behind any HTTP endpoint that takes `{question, context}` and answers `{problems: string[]}`. */
export const httpPlanReviewer = (
  url: string,
  token?: string
): PlanReviewer => ({
  async review(plan) {
    const response = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(120_000),
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        question: PLAN_REVIEW_QUESTION,
        context: planReviewContext(plan),
      }),
    })
    if (!response.ok) throw new Error(`reviewer answered ${response.status}`)
    const { problems } = (await response.json()) as { problems?: unknown }
    return Array.isArray(problems)
      ? problems.filter((p): p is string => typeof p === 'string')
      : []
  },
})

export const configuredPlanReviewer = (
  env: NodeJS.ProcessEnv = process.env
): PlanReviewer | null =>
  env.PIKKU_PLAN_REVIEW_URL
    ? httpPlanReviewer(env.PIKKU_PLAN_REVIEW_URL, env.PIKKU_PLAN_REVIEW_TOKEN)
    : null

/**
 * The fixed checks first, and only a plan that passes them reaches the reviewer: it costs a model turn, and it should
 * not spend it on what code can name exactly. A reviewer that fails is skipped; the plan is filed.
 */
export async function planProblems(
  plan: PlannedChange[],
  top: string,
  reviewer: PlanReviewer | null
): Promise<string[]> {
  const fixed = planShapeProblems(plan, top)
  if (fixed.length || !reviewer || !seededSites(top).length) return fixed
  try {
    return await reviewer.review(plan)
  } catch {
    return []
  }
}
