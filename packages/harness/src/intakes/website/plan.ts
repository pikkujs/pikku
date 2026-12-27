import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Where the intake agent writes its plan; the gates read it from the checkout they run in. */
export const PLAN_FILE = 'artifacts/plan.json'
const MAX_PLAN_BYTES = 500_000

/** The part of a planned change the website gates read. A plan holds more; this is all they need. */
export interface PlannedChange {
  ref?: string
  title: string
  body: string
  specialist: string
  dependsOn?: string[]
  pages?: string[]
}

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((v) => typeof v === 'string')
    ? (value as string[])
    : undefined

/**
 * The plan in the checkout, read as far as the website gates need, or null when
 * there is none they can read (missing, too large, not JSON, not a list of
 * changes). Whether it is a valid plan is the structure gate's to say.
 */
export const readPlan = (worktree: string): PlannedChange[] | null => {
  const path = join(worktree, PLAN_FILE)
  try {
    if (!existsSync(path) || statSync(path).size > MAX_PLAN_BYTES) return null
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(raw) || !raw.length) return null
    const plan: PlannedChange[] = []
    for (const item of raw) {
      if (!item || typeof item !== 'object') return null
      const { ref, title, body, specialist, dependsOn, pages } = item as Record<
        string,
        unknown
      >
      if (typeof title !== 'string' || typeof body !== 'string') return null
      plan.push({
        ref: typeof ref === 'string' ? ref : title,
        title,
        body,
        specialist: typeof specialist === 'string' ? specialist : '',
        dependsOn: strings(dependsOn),
        pages: strings(pages),
      })
    }
    return plan
  } catch {
    return null
  }
}

/** The plan as the reviewer reads it: one block per change, with its specialist and body. */
export const planReviewContext = (plan: PlannedChange[]): string =>
  plan
    .map((c, i) => `#${i + 1} ${c.title} [${c.specialist}]\n${c.body}`)
    .join('\n\n')
