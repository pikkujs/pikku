import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { REFERENCES_DIR } from '../../engine/references.js'
import type { PlannedChange } from './plan.js'

/** The site folders of a project that has captured seed records (`seed/site_page.json`). */
export const seededSites = (top: string): string[] => {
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
export function websitePlanShapeProblems(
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

/** What a reviewer model is asked about a website's plan, with the planning rules as its checklist. */
export const WEBSITE_PLAN_REVIEW_QUESTION =
  'You review a plan of changes for rebuilding a website, against these rules only; list each violation as one line naming the change. (1) A clone is a few templates, not one change per page or group of pages. (2) No table is planned for content of the original site that the capture gives no seed for (events, rates, testimonials and other repeated facts stay site_block rows); this does not apply to tables for what visitors send through a form, or to owner and sign-in data: those are planned as tables with owner-only collections, and visitor answers must never be stored as files or in storage buckets instead. (3) A function signature is declared in the same change as the table it writes, and the content change declares only the read function. (4) Each fact lives in one place. (5) No change types page text into code, messages or a dev seed. Report only violations of these rules.'
