import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { FieldProblem } from '../errors/errors.js'

const lengthOrigins = new Set(['string', 'array', 'set'])

const valueAt = (input: unknown, path: string[]): unknown =>
  path.reduce<any>((value, key) => value?.[key], input)

/**
 * The rule a refused value broke, in the terms every transport reports. The
 * Standard Schema spec carries a message and a path only, so the rule comes
 * from Zod's issue codes where the issue has them and is `invalid` otherwise.
 */
export const toFieldProblem = (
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
