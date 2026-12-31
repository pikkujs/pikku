import { UnprocessableContentError } from '@pikku/core/errors'
import type { FieldProblem, FieldRule } from '@pikku/core/errors'
import type { Logger } from '@pikku/core/services'
import type { SchemaService } from '@pikku/core/services'
import { Validator } from '@cfworker/json-schema'
import type { OutputUnit } from '@cfworker/json-schema'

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

/** A location's steps: `#` is the document, `#/` a property named ''. */
const steps = (location: string): string[] => {
  const pointer = location.replace(/^#/, '')
  return pointer === ''
    ? []
    : pointer
        .slice(1)
        .split('/')
        .map((part) =>
          decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~')
        )
}

/** The bound a keyword set, read from the schema where the error was raised. */
const limitOf = (schema: any, keywordLocation: string): number | undefined => {
  const value = steps(keywordLocation).reduce((node, part) => {
    // A location runs through a `$ref` into what it points at.
    if (
      part === '$ref' &&
      typeof node?.$ref === 'string' &&
      node.$ref.startsWith('#')
    ) {
      return steps(node.$ref).reduce((at: any, p) => at?.[p], schema)
    }
    return node?.[part]
  }, schema)
  return typeof value === 'number' ? value : undefined
}

/**
 * Keywords that only say a child failed; they speak when no child does. A
 * `false` schema is one: cfworker also reports a property that failed its own
 * schema as an additional property.
 */
const WRAPPERS = new Set([
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'propertyNames',
  'dependentSchemas',
  'items',
  'additionalItems',
  'unevaluatedItems',
  'contains',
  '$ref',
  '$recursiveRef',
  'anyOf',
  'allOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  'false',
])

type Found = FieldProblem & { wrapper: boolean }

const startsWith = (path: string[], prefix: string[]) =>
  prefix.every((step, i) => path[i] === step)

const distinct = (found: Found[]): FieldProblem[] => {
  const leaves = found.filter((p) => !p.wrapper)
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

const problemsOf = (errors: OutputUnit[], schema: any): FieldProblem[] =>
  distinct(
    errors.map((e) => {
      const path = steps(e.instanceLocation)
      if (e.keyword === 'required') {
        // cfworker reports a missing property against the object, with the
        // property only in the message: `... required property "<name>".`
        const missing = /required property "([\s\S]*)"\.?$/.exec(e.error)?.[1]
        if (missing !== undefined) path.push(missing)
      }
      const limit = limitOf(schema, e.keywordLocation)
      return {
        path,
        rule: RULES[e.keyword] ?? 'invalid',
        ...(limit !== undefined && e.keyword !== 'required' ? { limit } : {}),
        wrapper: WRAPPERS.has(e.keyword),
      }
    })
  )

export class CFWorkerSchemaService implements SchemaService {
  private validators = new Map<string, Validator>()
  private schemas = new Map<string, any>()

  constructor(private logger: Logger) {}

  public get validatesWithoutMutation() {
    return (
      this.validateSchema === CFWorkerSchemaService.prototype.validateSchema
    )
  }

  public compileSchema(schema: string, value: any) {
    // Recompile when the registered schema value changed (dev hot-reload
    // re-adds schemas after codegen); same-reference calls stay cached.
    if (!this.validators.has(schema) || this.schemas.get(schema) !== value) {
      this.logger.debug(`Adding json schema for ${schema}`)
      try {
        // We need to deep clone the value to avoid CFWorker's JSON schema validator
        // from mutating the original value (which throws an error)
        const clonedValue = JSON.parse(JSON.stringify(value))
        const validator = new Validator(clonedValue, '2019-09', false)
        this.validators.set(schema, validator)
        this.schemas.set(schema, value)
      } catch {
        throw new Error(`Failed to compile schema: ${schema}`)
      }
    }
  }

  public validateSchema(schemaName: string, json: any) {
    const validator = this.validators.get(schemaName)
    if (!validator) {
      throw new Error(`Missing validator for ${schemaName}`)
    }
    const result = validator.validate(json)
    if (!result.valid) {
      this.logger.error(
        `failed to validate request data against schema '${schemaName}'`,
        result.errors
      )
      throw new UnprocessableContentError(
        result.errors.map((e) => e.error || JSON.stringify(e)).join(', '),
        problemsOf(result.errors, this.schemas.get(schemaName))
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
