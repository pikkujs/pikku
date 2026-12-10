import type { StandardSchemaV1 } from '@standard-schema/spec'
import { UnprocessableContentError } from '../errors/errors.js'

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
  const problems = result.issues.map((issue) => ({
    path: (issue.path ?? []).map((s) =>
      String(typeof s === 'object' ? s.key : s)
    ),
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
