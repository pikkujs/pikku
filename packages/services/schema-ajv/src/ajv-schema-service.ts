import { UnprocessableContentError } from '@pikku/core/errors'
import type { FieldProblem, FieldRule } from '@pikku/core/errors'
import type { Logger } from '@pikku/core/services'
import type { SchemaService } from '@pikku/core/services'
import { Ajv } from 'ajv'
import addFormats from 'ajv-formats'
import type { ErrorObject, ValidateFunction } from 'ajv'

const ajv = new Ajv({
  removeAdditional: false,
  coerceTypes: false,
  useDefaults: true,
  allErrors: true,
})
addFormats.default(ajv as any)

const RULES: Record<string, FieldRule> = {
  required: 'required',
  type: 'type',
  minLength: 'minLength',
  maxLength: 'maxLength',
  format: 'format',
  pattern: 'pattern',
  enum: 'enum',
  const: 'enum',
  minimum: 'minimum',
  maximum: 'maximum',
}

const distinct = (problems: FieldProblem[]): FieldProblem[] => {
  const seen = new Set<string>()
  // A nullable value is checked as one of two types, so a value of the right
  // type that breaks another rule would also report the type it does not have.
  const broken = new Set(
    problems.filter((p) => p.rule !== 'type').map((p) => p.path.join('/'))
  )
  return problems.filter((problem) => {
    if (problem.rule === 'type' && broken.has(problem.path.join('/'))) {
      return false
    }
    const key = `${problem.path.join('/')}#${problem.rule}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const problemsOf = (errors: ErrorObject[]): FieldProblem[] =>
  distinct(
    errors
      .filter(
        (e) => !['if', 'anyOf', 'oneOf', 'allOf', 'not'].includes(e.keyword)
      )
      .map((e) => {
        const path = e.instancePath
          .split('/')
          .filter(Boolean)
          .map((step) => step.replace(/~1/g, '/').replace(/~0/g, '~'))
        if (e.keyword === 'required') {
          path.push(String(e.params.missingProperty))
        }
        const limit = e.params.limit
        return {
          path,
          rule: RULES[e.keyword] ?? 'invalid',
          ...(typeof limit === 'number' ? { limit } : {}),
        }
      })
  )

export class AjvSchemaService implements SchemaService {
  private validators = new Map<string, ValidateFunction>()
  private schemas = new Map<string, any>()

  constructor(private logger: Logger) {}

  public compileSchema(schema: string, value: any) {
    if (!this.validators.has(schema)) {
      this.logger.debug(`Adding json schema for ${schema}`)
      const validator = ajv.compile(value)
      this.validators.set(schema, validator)
      this.schemas.set(schema, value)
    }
  }

  public validateSchema(schemaName: string, json: any) {
    const validator = this.validators.get(schemaName)
    if (validator == null) {
      throw `Missing validator for ${schemaName}`
    }
    const result = validator(json)
    if (!result) {
      this.logger.error(
        `failed to validate request data against schema '${schemaName}'`,
        validator.errors
      )
      const errorText = ajv.errorsText(validator.errors)
      throw new UnprocessableContentError(
        errorText,
        problemsOf(validator.errors ?? [])
      )
    }
  }

  public getSchemaNames(): Set<string> {
    return new Set(this.validators.keys())
  }

  public getSchemaKeys(schemaName: string): string[] {
    const schema = this.schemas.get(schemaName)
    if (!schema || !schema.properties) {
      return []
    }
    return Object.keys(schema.properties)
  }
}
