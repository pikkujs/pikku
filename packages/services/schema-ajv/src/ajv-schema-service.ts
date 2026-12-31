import { UnprocessableContentError } from '@pikku/core/errors'
import type { FieldProblem, FieldRule } from '@pikku/core/errors'
import type { Logger } from '@pikku/core/services'
import type { SchemaService } from '@pikku/core/services'
import { Ajv } from 'ajv'
import { Ajv2020 } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import type { ErrorObject, ValidateFunction } from 'ajv'

const options = {
  removeAdditional: false,
  coerceTypes: false,
  useDefaults: true,
  allErrors: true,
} as const
// Schemas from TypeScript types are draft-07; schemas from zod are 2020-12.
const ajv = new Ajv(options)
const ajv2020 = new Ajv2020(options)
addFormats.default(ajv as any)
addFormats.default(ajv2020 as any)
const ajvFor = (schema: { $schema?: string }) =>
  schema?.$schema?.includes('2020-12') ? ajv2020 : ajv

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

/** A JSON Pointer's steps: `''` is the document, `/` a property named ''. */
const pointerSteps = (pointer: string): string[] =>
  pointer === ''
    ? []
    : pointer
        .slice(1)
        .split('/')
        .map((step) => step.replace(/~1/g, '/').replace(/~0/g, '~'))

/** Keywords that only say a child failed; they speak when no child does. */
const WRAPPERS = new Set(['if', 'anyOf', 'oneOf', 'allOf', 'not'])

type Found = FieldProblem & { wrapper: boolean }

const startsWith = (path: string[], prefix: string[]) =>
  prefix.every((step, i) => path[i] === step)

const distinct = (found: Found[]): FieldProblem[] => {
  const leaves = found.filter((p) => !p.wrapper)
  // A wrapper whose failure a child already names says nothing more.
  const problems = found
    .filter(
      (p) => !p.wrapper || !leaves.some((leaf) => startsWith(leaf.path, p.path))
    )
    .map(({ wrapper: _, ...problem }) => problem)
  const seen = new Set<string>()
  // A nullable value is checked as one of two types, so a value of the right
  // type that breaks another rule would also report the type it does not have.
  const broken = new Set(
    problems.filter((p) => p.rule !== 'type').map((p) => JSON.stringify(p.path))
  )
  return problems.filter((problem) => {
    if (problem.rule === 'type' && broken.has(JSON.stringify(problem.path))) {
      return false
    }
    const key = JSON.stringify([problem.path, problem.rule])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const problemsOf = (errors: ErrorObject[]): FieldProblem[] =>
  distinct(
    errors.map((e) => {
      const path = pointerSteps(e.instancePath)
      if (e.keyword === 'required') {
        path.push(String(e.params.missingProperty))
      }
      const limit = e.params.limit
      return {
        path,
        rule: RULES[e.keyword] ?? 'invalid',
        ...(typeof limit === 'number' ? { limit } : {}),
        wrapper: WRAPPERS.has(e.keyword),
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
      const validator = ajvFor(value).compile(value)
      this.validators.set(schema, validator)
      this.schemas.set(schema, value)
    }
  }

  public validateSchema(schemaName: string, json: any) {
    const validator = this.validators.get(schemaName)
    if (validator == null) {
      throw new Error(`Missing validator for ${schemaName}`)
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
