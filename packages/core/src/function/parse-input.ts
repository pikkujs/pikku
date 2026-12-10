import type { StandardSchemaV1 } from '@standard-schema/spec'
import {
  UnprocessableContentError,
  type FieldProblem,
} from '../errors/errors.js'

/**
 * The rule a refused value broke, in the terms every transport reports. The
 * Standard Schema spec carries a message and a path only, so the rule comes
 * from Zod's issue codes where the issue has them and is `invalid` otherwise.
 */
const lengthOrigins = new Set(['string', 'array', 'set'])

const valueAt = (input: unknown, path: string[]): unknown =>
  path.reduce<any>((value, key) => value?.[key], input)

const toProblem = (
  issue: StandardSchemaV1.Issue,
  input: unknown
): FieldProblem => {
  const path = (issue.path ?? []).map((s) =>
    String(typeof s === 'object' ? s.key : s)
  )
  const zod = issue as StandardSchemaV1.Issue & {
    code?: string
    origin?: string
    format?: string
    minimum?: number | bigint
    maximum?: number | bigint
  }
  const bound = (value: number | bigint | undefined) =>
    typeof value === 'number' ? { limit: value } : {}
  switch (zod.code) {
    case 'invalid_type':
      // Absent is read from the input, not from the message, which a custom
      // error or a locale rewrites.
      return {
        path,
        rule: valueAt(input, path) === undefined ? 'required' : 'type',
      }
    case 'too_small':
      return {
        path,
        rule: lengthOrigins.has(zod.origin ?? '')
          ? 'minLength'
          : zod.origin === 'date'
            ? 'invalid'
            : 'minimum',
        ...bound(zod.minimum),
      }
    case 'too_big':
      return {
        path,
        rule: lengthOrigins.has(zod.origin ?? '')
          ? 'maxLength'
          : zod.origin === 'date'
            ? 'invalid'
            : 'maximum',
        ...bound(zod.maximum),
      }
    case 'invalid_format':
      return { path, rule: zod.format === 'regex' ? 'pattern' : 'format' }
    case 'invalid_value':
      return { path, rule: 'enum' }
    default:
      return { path, rule: 'invalid' }
  }
}

/**
 * Runs a function's own input schema and returns what it parsed. The JSON Schema
 * check cannot express refinements, coercions or nested defaults, so these only
 * happen here. Absent input is read as `{}` when the schema refuses it as is.
 *
 * @throws {UnprocessableContentError} The schema refused the data.
 */
export const parseInput = async (
  schema: StandardSchemaV1,
  data: any
): Promise<any> => {
  let result = await schema['~standard'].validate(data)
  if (result.issues && (data === undefined || data === null)) {
    result = await schema['~standard'].validate({})
  }
  if (!result.issues) return result.value
  const problems = result.issues.map((issue) => toProblem(issue, data))
  throw new UnprocessableContentError(
    problems
      .map(({ path, rule }, i) => {
        const message = result.issues![i]!.message
        return path.length > 0 ? `${path.join('.')}: ${message}` : message
      })
      .join(', '),
    problems
  )
}
