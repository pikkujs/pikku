import type { StandardSchemaV1 } from '@standard-schema/spec'
import { UnprocessableContentError } from '../errors/errors.js'
import { toFieldProblem } from '../utils/standard-schema-issues.js'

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
  const problems = result.issues.map((issue) => toFieldProblem(issue, data))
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
