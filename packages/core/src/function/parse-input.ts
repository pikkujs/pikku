import type { StandardSchemaV1 } from '@standard-schema/spec'
import { UnprocessableContentError } from '../errors/errors.js'

const ISO_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/

/**
 * Swaps the value at `path` between a date's two forms, copying along the way.
 * Returns the data unchanged when the value there is neither.
 */
const swapDateForm = (
  data: any,
  path: PropertyKey[],
  received: unknown
): any => {
  if (path.length === 0) {
    if (data instanceof Date) {
      if (typeof received === 'string') return received
      return Number.isNaN(data.getTime()) ? data : data.toISOString()
    }
    return typeof data === 'string' && ISO_DATE_TIME.test(data)
      ? new Date(data)
      : data
  }
  if (data === null || typeof data !== 'object') return data
  const [key, ...rest] = path as [any, ...PropertyKey[]]
  const swapped = swapDateForm(
    data[key],
    rest,
    (received as Record<PropertyKey, unknown> | undefined)?.[key]
  )
  if (swapped === data[key]) return data
  const copy: any = Array.isArray(data) ? [...data] : { ...data }
  copy[key] = swapped
  return copy
}

/**
 * The coerced data with each date still in the text it arrived as, which is what
 * the JSON Schema describes.
 */
export const withTextDates = (
  data: any,
  received?: Record<string, unknown>
): any => {
  const dates = Object.entries(received ?? {}).filter(
    ([key, value]) => typeof value === 'string' && data[key] instanceof Date
  )
  return dates.length > 0 ? { ...data, ...Object.fromEntries(dates) } : data
}

const issuePath = (issue: StandardSchemaV1.Issue): PropertyKey[] =>
  (issue.path ?? []).map((segment) =>
    typeof segment === 'object' ? segment.key : segment
  )

type UnionIssue = StandardSchemaV1.Issue & {
  errors?: StandardSchemaV1.Issue[][]
}

/** Every refused path, including those a union keeps inside its branches. */
const failingPaths = (
  issues: ReadonlyArray<StandardSchemaV1.Issue>,
  prefix: PropertyKey[] = []
): PropertyKey[][] =>
  issues.flatMap((issue) => {
    const path = [...prefix, ...issuePath(issue)]
    const branches = (issue as UnionIssue).errors
    return Array.isArray(branches) && branches.length > 0
      ? branches.flatMap((branch) => failingPaths(branch, path))
      : [path]
  })

const pathKey = (path: PropertyKey[]): string =>
  JSON.stringify(path.map(String))

/**
 * The sets of paths worth converting: everything refused, then each union branch
 * on its own, since branches can want opposite forms.
 */
const conversions = (
  issues: ReadonlyArray<StandardSchemaV1.Issue>
): PropertyKey[][][] => {
  const outsideUnions = failingPaths(
    issues.filter((issue) => !(issue as UnionIssue).errors?.length)
  )
  const perBranch = issues.flatMap((issue) =>
    ((issue as UnionIssue).errors ?? []).map((branch) => [
      ...outsideUnions,
      ...failingPaths(branch, issuePath(issue)),
    ])
  )
  return [failingPaths(issues), ...perBranch]
}

/**
 * Runs a function's own input schema and returns what it parsed. The JSON Schema
 * check cannot express refinements, coercions or nested defaults, so these only
 * happen here.
 *
 * The JSON Schema describes a date as a `date-time` string whether the schema
 * wants a string or a `Date`, and text coercion turns some strings into `Date`
 * before this runs. So each refused field holding one form is retried once with
 * the other. `received` is the data before coercion.
 *
 * @throws {UnprocessableContentError} The schema refused the data.
 */
export const parseInput = async (
  schema: StandardSchemaV1,
  data: any,
  received?: Record<string, unknown>
): Promise<any> => {
  let input = data
  let result = await schema['~standard'].validate(input)
  if (result.issues && (data === undefined || data === null)) {
    input = {}
    result = await schema['~standard'].validate(input)
  }
  if (!result.issues) return result.value

  let issues = result.issues
  for (const [attempt, candidate] of conversions(result.issues).entries()) {
    // Once per path: swapping a second time would undo the first.
    const paths = new Map(candidate.map((path) => [pathKey(path), path]))
    const swapped = [...paths.values()].reduce(
      (current, path) => swapDateForm(current, path, received),
      input
    )
    if (swapped === input) continue
    const retried = await schema['~standard'].validate(swapped)
    if (!retried.issues) return retried.value
    if (attempt === 0) {
      // What is still refused, worded as it was for the data that was sent.
      const sent = new Map(
        result.issues.map((issue) => [pathKey(issuePath(issue)), issue])
      )
      issues = retried.issues.map(
        (issue) => sent.get(pathKey(issuePath(issue))) ?? issue
      )
    }
  }

  const problems = issues.map((issue) => ({
    path: issuePath(issue).map(String),
    message: issue.message,
  }))
  throw new UnprocessableContentError(
    problems
      .map(({ path, message }) =>
        path.length > 0 ? `${path.join('.')}: ${message}` : message
      )
      .join(', '),
    problems.map(({ path }) => ({ path, rule: 'invalid' }))
  )
}
