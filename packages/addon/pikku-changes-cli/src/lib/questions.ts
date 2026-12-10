import { httpStatus } from './http-status.js'
import type { ChangesRPC } from './changes-local.js'
import type { ListQuestionsInput, Question } from './types.js'

/** `answeredBy` of an answer given by a person in Studio; the CLI never sends it. */
export const PERSON_PREFIX = 'person:'

export const isPersonSession = (answeredBy: unknown): answeredBy is string =>
  typeof answeredBy === 'string' &&
  answeredBy.startsWith(PERSON_PREFIX) &&
  answeredBy.length > PERSON_PREFIX.length

/**
 * THE BLOCKING RULE. A question holds back the changes that wait on it only
 * while it is open (no answer) and has no recommended answer. With a
 * recommended answer builders proceed on it, so it never blocks.
 */
export const blocks = (question: Question | undefined): boolean =>
  !!question && !question.answer && !question.recommended

/** The questions among `questions` that this `waitsOn` list is held back by. */
export function blockingQuestions(
  waitsOn: readonly string[] | null | undefined,
  questions: readonly Question[]
): Question[] {
  return (waitsOn ?? [])
    .map((id) => questions.find((q) => q.id === id))
    .filter((q): q is Question => blocks(q))
}

/** Ids of the changes held back by an open question that has no recommendation. */
export function blockedChangeIds(
  changes: ReadonlyArray<{ changeId: string; waitsOn?: string[] | null }>,
  questions: readonly Question[]
): Set<string> {
  return new Set(
    changes
      .filter((c) => blockingQuestions(c.waitsOn, questions).length)
      .map((c) => c.changeId)
  )
}

const MAX_SLUG = 40

/** A short kebab slug of the first whole words of a text. */
export function slugOf(text: string): string {
  let slug = ''
  for (const word of text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)) {
    const next = slug ? `${slug}-${word}` : word
    if (next.length > MAX_SLUG) break
    slug = next
  }
  return slug || 'question'
}

export const isSlug = (id: string): boolean =>
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) && id.length <= MAX_SLUG

const words = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((w) => w.length > 2)
  )

/** Two questions are near-duplicates at this share of the same words (Jaccard). */
export const NEAR_DUPLICATE = 0.8

/**
 * Near-duplicate: after lowercasing and dropping punctuation and words of one
 * or two letters, the two texts hold the same words, or at least 80% of the
 * words of their union are shared.
 */
export function nearDuplicate(a: string, b: string): boolean {
  const x = words(a)
  const y = words(b)
  if (!x.size || !y.size) return false
  let shared = 0
  for (const w of x) if (y.has(w)) shared++
  return shared / (x.size + y.size - shared) >= NEAR_DUPLICATE
}

/**
 * Whether a backend lacks the question methods: not implemented (501), method
 * not allowed (405), or an error that says so. A 404 is not read this way, as
 * it also means "no such change".
 */
export function unsupported(error: unknown): boolean {
  const status = httpStatus(error)
  if (status === 501 || status === 405) return true
  return /not supported|not implemented|needs a cloud project|unknown (rpc|function|method)/i.test(
    error instanceof Error ? error.message : String(error)
  )
}

/** The questions, or none from a backend that does not have them yet. */
export async function questionsOrNone(
  rpc: ChangesRPC,
  input: ListQuestionsInput = {}
): Promise<Question[]> {
  try {
    return (await rpc.invoke('listQuestions', input)).questions
  } catch (error) {
    if (unsupported(error)) return []
    throw error
  }
}

/** Ids of the changes among `changes` that a question holds back (none, off a backend without questions). */
export async function blockedIds(
  rpc: ChangesRPC,
  changes: ReadonlyArray<{ changeId: string; waitsOn?: string[] | null }>
): Promise<Set<string>> {
  if (!changes.some((c) => c.waitsOn?.length)) return new Set()
  return blockedChangeIds(
    changes,
    await questionsOrNone(rpc, { status: 'open' })
  )
}
