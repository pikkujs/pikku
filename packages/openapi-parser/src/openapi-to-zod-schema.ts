/**
 * Converts OpenAPI schemas into Zod code strings.
 *
 * Chaining order: base → refinements → .nullable() → .optional() → .default() → .describe()
 */

export interface OpenAPISchema {
  /** A list is OpenAPI 3.1's way to write alternatives, usually with `null`. */
  type?: string | string[]
  format?: string
  description?: string
  enum?: unknown[]
  const?: unknown
  /** A list is one schema per position, or alternatives in Slack's spec. */
  items?: OpenAPISchema | OpenAPISchema[]
  properties?: Record<string, OpenAPISchema>
  required?: string[]
  nullable?: boolean
  default?: unknown
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number | boolean
  exclusiveMaximum?: number | boolean
  minLength?: number
  maxLength?: number
  pattern?: string
  minItems?: number
  maxItems?: number
  oneOf?: OpenAPISchema[]
  anyOf?: OpenAPISchema[]
  allOf?: OpenAPISchema[]
  additionalProperties?: boolean | OpenAPISchema
  $ref?: string
  // Zod-relevant extensions
  readOnly?: boolean
  writeOnly?: boolean
}

export interface ZodCodegenContext {
  /** Map from component schema name to its Zod variable name */
  schemaRefs: Map<string, string>
  /** Track which refs are actually used */
  usedRefs: Set<string>
  /** Indent level for readability */
  indent: number
  /** Track schemas currently being processed to detect cycles */
  seen: Set<OpenAPISchema>
  /**
   * Map from resolved schema object identity to its component name.
   * After $ref resolution, many references lose their $ref string and
   * become the same JS object as the component schema. This map lets
   * schemaToZod detect those resolved references by identity.
   */
  schemaIdentityMap: Map<object, string>
  /** Current nesting depth for preventing excessively deep types */
  depth: number
  /** When true, convert snake_case property keys to camelCase in z.object() */
  camelCase?: boolean
  /** Lines of each schema written so far, with what it refers to written out */
  expandedLines: Map<string, number>
  /** Schemas whose TypeScript type is open, so `.merge()` does not take them */
  openSchemas: Set<string>
}

export function createContext(
  schemaRefs?: Map<string, string>,
  schemaIdentityMap?: Map<object, string>,
  opts?: { camelCase?: boolean }
): ZodCodegenContext {
  return {
    schemaRefs: schemaRefs ?? new Map(),
    usedRefs: new Set(),
    indent: 0,
    seen: new Set(),
    schemaIdentityMap: schemaIdentityMap ?? new Map(),
    depth: 0,
    camelCase: opts?.camelCase,
    expandedLines: new Map(),
    openSchemas: new Set(),
  }
}

/** Convert a snake_case or kebab-case string to camelCase */
export function snakeToCamel(s: string): string {
  return s.replace(/[-_]+(.)/g, (_, c) => c.toUpperCase())
}

/**
 * Convert a single OpenAPI schema to a Zod expression string.
 * Does NOT include .optional() — that's handled at the property level based on `required`.
 */
/** The shape is not known, or not declared: any JSON value. */
const ANY_JSON = 'z.json()'

/** Whether a schema says what a value is, rather than only describing or limiting it. */
const hasShape = (schema: OpenAPISchema): boolean =>
  schema.type !== undefined ||
  schema.properties !== undefined ||
  schema.additionalProperties !== undefined ||
  schema.items !== undefined ||
  schema.enum !== undefined ||
  schema.const !== undefined ||
  schema.$ref !== undefined ||
  !!schema.allOf?.length ||
  !!schema.oneOf?.some(hasShape) ||
  !!schema.anyOf?.some(hasShape)

/**
 * Rewrites the ways a spec can say "one of these" or "or null" into the two the
 * rest of this file reads: `anyOf` and `nullable`. A schema that needs no
 * rewriting is returned itself, because references are found by identity.
 */
const normalized = new WeakMap<OpenAPISchema, OpenAPISchema>()

function normalize(schema: OpenAPISchema): OpenAPISchema {
  // The same schema has to give the same object, or cycles would not be seen.
  const known = normalized.get(schema)
  if (known) return known
  const result = rewrite(schema)
  normalized.set(schema, result)
  return result
}

function rewrite(schema: OpenAPISchema): OpenAPISchema {
  if (Array.isArray(schema.type)) {
    const { type, ...rest } = schema
    const types = type.filter((t) => t !== 'null')
    const nullable = schema.nullable || types.length < type.length
    if (types.length === 0) return { ...rest, type: 'null' }
    if (types.length === 1) return { ...rest, type: types[0], nullable }
    const { description, default: fallback, ...shape } = rest
    return {
      description,
      default: fallback,
      nullable,
      anyOf: types.map((t) => ({ ...shape, nullable: false, type: t })),
    }
  }
  // Slack lists the alternatives of a value that is no array under `items`.
  if (Array.isArray(schema.items) && schema.type !== 'array') {
    const { items, ...rest } = schema
    return rewrite({ ...rest, anyOf: items })
  }
  for (const key of ['oneOf', 'anyOf'] as const) {
    const members = schema[key]
    if (!members?.some((member) => member?.type === 'null')) continue
    const rest = members.filter((member) => member?.type !== 'null')
    if (rest.length === 0) return { ...schema, [key]: undefined, type: 'null' }
    return { ...schema, [key]: rest, nullable: true }
  }
  return schema
}

export function schemaToZod(
  schema: OpenAPISchema,
  ctx: ZodCodegenContext,
  opts: { optional?: boolean } = {}
): string {
  const declared = schema
  schema = normalize(schema)
  // Bug 5: Depth limit to prevent TS2589 "excessively deep" type errors
  if (ctx.depth > 10) {
    let code = ANY_JSON
    if (schema.nullable) code += '.nullable()'
    if (opts.optional) code += '.optional()'
    if (schema.description) {
      const safeDesc = schema.description.replace(/\*\//g, '* /')
      code += `.describe(${JSON.stringify(safeDesc)})`
    }
    return code
  }
  let code = schemaToZodBase(declared, ctx)

  // Refinements
  code = applyRefinements(code, schema)

  // Nullable
  if (schema.nullable) {
    code += '.nullable()'
  }

  // Optional
  if (opts.optional) {
    code += '.optional()'
  }

  // Default — validate type compatibility and coerce mismatches
  if (schema.default !== undefined) {
    let defaultValue = schema.default
    if (schema.enum && schema.enum.length > 0) {
      // For enum schemas, the default must exactly match one of the enum values.
      // Don't apply type coercion — the Zod schema uses the original enum types
      // (e.g. z.literal(1) not z.literal("1")), so coercing would cause TS2769.
      const enumValues = new Set(
        schema.enum.map((v: unknown) => JSON.stringify(v))
      )
      if (enumValues.has(JSON.stringify(defaultValue))) {
        code += `.default(${JSON.stringify(defaultValue)})`
      }
      // else: default not in enum — skip it entirely
    } else if (defaultValue === null && !schema.nullable) {
      // skip null defaults unless nullable
    } else if (schema.type === 'object' && typeof defaultValue === 'string') {
      // skip string defaults on object types (often a stray description)
    } else if (
      schema.properties &&
      typeof defaultValue === 'object' &&
      defaultValue !== null &&
      !Array.isArray(defaultValue)
    ) {
      // For object schemas with properties, validate default keys match schema properties.
      // Extra keys in the default cause TS2769 because z.object() rejects unknown keys.
      const schemaKeys = new Set(Object.keys(schema.properties))
      const defaultKeys = Object.keys(defaultValue as Record<string, unknown>)
      const hasExtraKeys = defaultKeys.some((k) => !schemaKeys.has(k))
      if (!hasExtraKeys) {
        code += `.default(${JSON.stringify(defaultValue)})`
      }
      // else: default has keys not in schema — skip it
    } else if (
      schema.type === 'string' &&
      typeof defaultValue === 'object' &&
      defaultValue !== null
    ) {
      // skip object/array defaults on string types
    } else if (
      (!schema.type || schema.type === 'object') &&
      schema.properties &&
      typeof defaultValue === 'string'
    ) {
      // skip string defaults on implicit object types (has properties but no explicit type)
    } else if (schema.type === 'array' && !Array.isArray(defaultValue)) {
      // skip type-mismatched defaults (non-array default on array type)
    } else if (schema.type !== 'array' && Array.isArray(defaultValue)) {
      // skip array defaults on non-array types
    } else if (schema.type === 'boolean' && typeof defaultValue === 'string') {
      defaultValue = defaultValue === 'true'
      code += `.default(${JSON.stringify(defaultValue)})`
    } else if (
      (schema.type === 'number' || schema.type === 'integer') &&
      typeof defaultValue === 'string'
    ) {
      const parsed = Number(defaultValue)
      if (!isNaN(parsed)) code += `.default(${JSON.stringify(parsed)})`
    } else if (schema.type === 'string' && typeof defaultValue === 'number') {
      code += `.default(${JSON.stringify(String(defaultValue))})`
    } else if (schema.type === 'string' && typeof defaultValue === 'boolean') {
      code += `.default(${JSON.stringify(String(defaultValue))})`
    } else if (schema.type === 'boolean' && typeof defaultValue !== 'boolean') {
      code += `.default(${defaultValue === 'true' || defaultValue === 1})`
    } else if (
      (schema.type === 'number' || schema.type === 'integer') &&
      typeof defaultValue === 'boolean'
    ) {
      code += `.default(${defaultValue ? 1 : 0})`
    } else {
      code += `.default(${JSON.stringify(defaultValue)})`
    }
  }

  // Description — sanitize */ to prevent breaking JSDoc comments downstream
  if (schema.description) {
    const safeDesc = schema.description.replace(/\*\//g, '* /')
    code += `.describe(${JSON.stringify(safeDesc)})`
  }

  return code
}

function schemaToZodBase(
  schema: OpenAPISchema,
  ctx: ZodCodegenContext
): string {
  // Cycle detection: if we've already started processing this exact schema
  // object, return any JSON to break infinite recursion
  if (ctx.seen.has(schema)) {
    return ANY_JSON
  }
  ctx.seen.add(schema)

  try {
    return schemaToZodBaseInner(schema, ctx)
  } finally {
    ctx.seen.delete(schema)
  }
}

function schemaToZodBaseInner(
  schema: OpenAPISchema,
  ctx: ZodCodegenContext
): string {
  // Handle $ref (surviving after resolution)
  if (schema.$ref) {
    const refName = schema.$ref.split('/').pop()!
    const zodName = ctx.schemaRefs.get(refName)
    if (zodName) {
      ctx.usedRefs.add(refName)
      return zodName
    }
    // Unknown ref
    return ANY_JSON
  }

  // Handle resolved $ref by object identity: if this schema object IS a
  // known component schema, reference the variable instead of inlining.
  if (ctx.schemaIdentityMap.size > 0) {
    const identityName = ctx.schemaIdentityMap.get(schema as object)
    if (identityName) {
      const zodName = ctx.schemaRefs.get(identityName)
      if (zodName) {
        ctx.usedRefs.add(identityName)
        return zodName
      }
    }
  }

  schema = normalize(schema)

  // Handle allOf — merge into single object
  if (schema.allOf && schema.allOf.length > 0) {
    return handleAllOf([...schema.allOf, ownShape(schema)], ctx)
  }

  // Handle oneOf/anyOf — union
  if (schema.oneOf && schema.oneOf.length > 0) {
    return handleUnion(schema, schema.oneOf, ctx)
  }
  if (schema.anyOf && schema.anyOf.length > 0) {
    return handleUnion(schema, schema.anyOf, ctx)
  }
  if (schema.const !== undefined) {
    return handleEnum([schema.const])
  }

  // Handle enum
  if (schema.enum && schema.enum.length > 0) {
    return handleEnum(schema.enum)
  }

  // Handle by type
  switch (schema.type) {
    case 'string':
      return handleString(schema)
    case 'integer':
      return 'z.number().int()'
    case 'number':
      return 'z.number()'
    case 'boolean':
      return 'z.boolean()'
    case 'null':
      return 'z.null()'
    case 'array':
      return handleArray(schema, ctx)
    case 'object':
      return handleObject(schema, ctx)
    default:
      // No type specified but has properties — treat as object
      if (schema.properties) {
        return handleObject(schema, ctx)
      }
      // Bug 4: Infer number type when minimum/maximum present but no type
      if (
        schema.minimum !== undefined ||
        schema.maximum !== undefined ||
        schema.exclusiveMinimum !== undefined ||
        schema.exclusiveMaximum !== undefined
      ) {
        return 'z.number()'
      }
      return ANY_JSON
  }
}

function handleString(schema: OpenAPISchema): string {
  switch (schema.format) {
    case 'uuid':
      return 'z.string().uuid()'
    case 'date-time':
      return 'z.string().datetime()'
    case 'date':
      return 'z.string().date()'
    case 'email':
      return 'z.string().email()'
    case 'uri':
    case 'url':
      return 'z.string().url()'
    default:
      return 'z.string()'
  }
}

function handleEnum(values: unknown[]): string {
  const primitives = values.filter(
    (v) =>
      v === null ||
      typeof v === 'string' ||
      typeof v === 'number' ||
      typeof v === 'boolean'
  )
  if (primitives.length === 0) return ANY_JSON
  if (primitives.length === 1) {
    return `z.literal(${JSON.stringify(primitives[0])})`
  }
  if (primitives.every((v) => typeof v === 'string')) {
    const enumValues = primitives.map((v) => JSON.stringify(v)).join(', ')
    return `z.enum([${enumValues}])`
  }
  const literals = primitives
    .map((v) => `z.literal(${JSON.stringify(v)})`)
    .join(', ')
  return `z.union([${literals}])`
}

/** A schema inside a list or a union, where only `null` is added to its base. */
function nestedZod(schema: OpenAPISchema, ctx: ZodCodegenContext): string {
  const code = schemaToZodBase(schema, ctx)
  return normalize(schema).nullable && code !== 'z.null()'
    ? `${code}.nullable()`
    : code
}

function handleArray(schema: OpenAPISchema, ctx: ZodCodegenContext): string {
  const innerCtx = { ...ctx, depth: ctx.depth + 1 }
  const { items } = schema
  if (!items) return `z.array(${ANY_JSON})`
  return `z.array(${
    Array.isArray(items)
      ? handleUnion({}, items, innerCtx)
      : nestedZod(items, innerCtx)
  })`
}

function indent(ctx: ZodCodegenContext): string {
  return '  '.repeat(ctx.indent)
}

function handleObject(schema: OpenAPISchema, ctx: ZodCodegenContext): string {
  if (!schema.properties || Object.keys(schema.properties).length === 0) {
    // Object with no defined properties
    if (schema.additionalProperties) {
      const valueSchema =
        typeof schema.additionalProperties === 'object'
          ? schemaToZod(schema.additionalProperties, ctx)
          : ANY_JSON
      return `z.record(z.string(), ${valueSchema})`
    }
    // No keys, and no others allowed.
    if (schema.additionalProperties === false) return 'z.object({})'
    return `z.record(z.string(), ${ANY_JSON})`
  }

  const inner: ZodCodegenContext = {
    ...ctx,
    indent: ctx.indent + 1,
    depth: ctx.depth + 1,
  }
  const pad = indent(inner)
  const closePad = indent(ctx)
  const requiredSet = new Set(schema.required ?? [])
  const entries: string[] = []

  for (const [key, propSchema] of Object.entries(schema.properties)) {
    const isOptional = !requiredSet.has(key)
    const propZod = schemaToZod(propSchema, inner, { optional: isOptional })
    const outputKey = ctx.camelCase ? snakeToCamel(key) : key
    entries.push(`${pad}${safeKey(outputKey)}: ${propZod},`)
  }

  return `z.object({\n${entries.join('\n')}\n${closePad}})`
}

/** The part of a schema that stands beside its `allOf`, `oneOf` or `anyOf`. */
function ownShape(schema: OpenAPISchema): OpenAPISchema {
  const { properties, required, additionalProperties } = schema
  return {
    ...(properties ? { type: 'object', properties } : {}),
    ...(required ? { required } : {}),
    ...(properties && additionalProperties ? { additionalProperties } : {}),
  }
}

const isObject = (schema: OpenAPISchema): boolean =>
  !schema.oneOf?.length &&
  !schema.anyOf?.length &&
  (schema.type === 'object' || !!schema.properties)

/** More combinations than this are not worth the type they make. */
const MAX_COMBINATIONS = 25

function handleAllOf(schemas: OpenAPISchema[], ctx: ZodCodegenContext): string {
  const getRefName = (sub: OpenAPISchema): string | undefined => {
    const name =
      sub.$ref?.split('/').pop() ?? ctx.schemaIdentityMap.get(sub as object)
    return name && ctx.schemaRefs.has(name) ? name : undefined
  }

  const parts: { schema: OpenAPISchema; ref?: string }[] = []
  const visited = new Set<OpenAPISchema>()
  const flatten = (declared: OpenAPISchema) => {
    if (visited.has(declared)) return
    visited.add(declared)
    const schema = normalize(declared)
    if (schema.allOf?.length) {
      schema.allOf.forEach(flatten)
      flatten(ownShape(schema))
    } else if (hasShape(schema) || schema.required) {
      parts.push({ schema, ref: getRefName(declared) })
    }
  }
  schemas.forEach(flatten)

  const shapes = parts.filter(({ schema }) => hasShape(schema))
  if (shapes.length === 0) return ANY_JSON

  const { ref } = shapes[0]
  if (parts.length === 1) {
    if (!ref) return nestedZod(shapes[0].schema, ctx)
    ctx.usedRefs.add(ref)
    return ctx.schemaRefs.get(ref)!
  }

  // A choice between shapes is a choice between the combinations with each.
  const choice = shapes.find(
    ({ schema }) => schema.oneOf?.length || schema.anyOf?.length
  )
  if (choice) {
    const others = parts.filter((part) => part !== choice)
    const alternatives = [
      ...(choice.schema.oneOf ?? []),
      ...(choice.schema.anyOf ?? []),
    ].filter(hasShape)
    const rest = [...others.map((o) => o.schema), ownShape(choice.schema)]
    if (alternatives.length === 0) return handleAllOf(rest, ctx)
    const width = shapes.reduce(
      (n, { schema }) =>
        n * Math.max(1, (schema.oneOf ?? schema.anyOf ?? []).length),
      1
    )
    if (width > MAX_COMBINATIONS) return ANY_JSON
    return union(
      alternatives.map((member) => handleAllOf([...rest, member], ctx))
    )
  }

  const mergeable = parts.every(
    ({ ref, schema }) =>
      ref &&
      !ctx.openSchemas.has(ctx.schemaRefs.get(ref)!) &&
      (schema.$ref || isObject(schema))
  )
  if (mergeable) {
    return parts
      .map((part) => {
        ctx.usedRefs.add(part.ref!)
        return ctx.schemaRefs.get(part.ref!)!
      })
      .reduce((merged, name) => `${merged}.merge(${name})`)
  }

  const objects = shapes.filter(({ schema }) => isObject(schema))
  if (objects.length === 0) {
    // Several descriptions of one plain value: the narrowest says the most.
    const narrowest =
      shapes.find(({ schema }) => schema.enum || schema.const !== undefined) ??
      shapes[0]
    return nestedZod(narrowest.schema, ctx)
  }

  const properties: Record<string, OpenAPISchema> = {}
  for (const { schema } of objects) {
    for (const [key, property] of Object.entries(schema.properties ?? {})) {
      // One that only adds a description does not undo the shape before it.
      if (key in properties && !hasShape(property)) continue
      properties[key] = property
    }
  }
  return handleObject(
    {
      type: 'object',
      properties,
      required: [
        ...new Set(parts.flatMap(({ schema }) => schema.required ?? [])),
      ],
    },
    ctx
  )
}

function union(members: string[]): string {
  const unique = [...new Set(members)]
  // Any JSON value already covers the others.
  if (unique.includes(ANY_JSON)) return ANY_JSON
  return unique.length === 1 ? unique[0] : `z.union([${unique.join(', ')}])`
}

function handleUnion(
  schema: OpenAPISchema,
  members: OpenAPISchema[],
  ctx: ZodCodegenContext
): string {
  const own = ownShape(schema)
  const shaped = members.filter(hasShape)
  if (hasShape(own)) {
    // Members without a shape only say which of the properties are required.
    return shaped.length === 0
      ? handleObject(own, ctx)
      : handleAllOf([own, { anyOf: shaped }], ctx)
  }
  if (shaped.length < members.length || shaped.length === 0) return ANY_JSON
  return union(shaped.map((member) => nestedZod(member, ctx)))
}

function applyRefinements(code: string, schema: OpenAPISchema): string {
  // Don't apply refinements to types that don't support .min()/.max()/.regex() etc.
  // This includes z.json(), z.union(...), z.literal(...), z.enum(...),
  // z.lazy(...), z.record(...), and schema references (variable names without z. prefix).
  if (
    code === ANY_JSON ||
    code.startsWith('z.union(') ||
    code.startsWith('z.literal(') ||
    code.startsWith('z.enum(') ||
    code.startsWith('z.lazy(') ||
    code.startsWith('z.record(') ||
    // Schema variable references (e.g. FooSchema) — no z. prefix
    (!code.startsWith('z.') && /^[a-zA-Z_$]/.test(code))
  ) {
    return code
  }
  let result = code

  // String refinements — only apply to explicit string types
  if (schema.type === 'string' && !schema.enum) {
    if (schema.minLength !== undefined) {
      result += `.min(${schema.minLength})`
    }
    if (schema.maxLength !== undefined) {
      result += `.max(${schema.maxLength})`
    }
    if (schema.pattern) {
      result += `.regex(new RegExp(${JSON.stringify(schema.pattern)}))`
    }
  }

  // Number refinements — also apply when no type but min/max present (inferred number)
  const isNumberType =
    schema.type === 'number' ||
    schema.type === 'integer' ||
    (!schema.type &&
      !schema.properties &&
      (schema.minimum !== undefined ||
        schema.maximum !== undefined ||
        schema.exclusiveMinimum !== undefined ||
        schema.exclusiveMaximum !== undefined))
  if (isNumberType && !schema.enum) {
    const exMinIsBoolean = typeof schema.exclusiveMinimum === 'boolean'
    const exMaxIsBoolean = typeof schema.exclusiveMaximum === 'boolean'
    if (schema.minimum !== undefined) {
      if (exMinIsBoolean && schema.exclusiveMinimum) {
        result += `.gt(${schema.minimum})`
      } else {
        result += `.min(${schema.minimum})`
      }
    }
    if (schema.maximum !== undefined) {
      if (exMaxIsBoolean && schema.exclusiveMaximum) {
        result += `.lt(${schema.maximum})`
      } else {
        result += `.max(${schema.maximum})`
      }
    }
    if (!exMinIsBoolean && schema.exclusiveMinimum !== undefined) {
      result += `.gt(${schema.exclusiveMinimum})`
    }
    if (!exMaxIsBoolean && schema.exclusiveMaximum !== undefined) {
      result += `.lt(${schema.exclusiveMaximum})`
    }
  }

  // Array refinements
  if (schema.type === 'array') {
    if (schema.minItems !== undefined) {
      result += `.min(${schema.minItems})`
    }
    if (schema.maxItems !== undefined) {
      result += `.max(${schema.maxItems})`
    }
  }

  return result
}

/** Ensure property keys are safe identifiers, or quote them */
function safeKey(key: string): string {
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)) {
    return key
  }
  return JSON.stringify(key)
}

/**
 * Generate the Zod variable name for a component schema.
 * e.g. "PaginatedResponse" → "PaginatedResponseSchema"
 */
const RESERVED_TYPE_NAMES = new Set([
  'object',
  'string',
  'number',
  'boolean',
  'symbol',
  'undefined',
  'null',
  'void',
  'never',
  'any',
  'unknown',
  'bigint',
  'function',
  'class',
  'enum',
  'interface',
  'type',
  'import',
  'export',
  'package',
  'private',
  'protected',
  'public',
  'static',
  'let',
  'yield',
  'await',
  'implements',
  'default',
  'delete',
  'new',
  'return',
  'const',
  'var',
  'this',
  'super',
  'extends',
  'in',
  'instanceof',
  'typeof',
])

export function sanitizeTypeName(name: string): string {
  // Strip numeric separator patterns (e.g. 1_000 → 1000)
  let cleaned = name.replace(/(\d)_(\d)/g, '$1$2')
  cleaned = cleaned.replace(/[^a-zA-Z0-9_$]/g, '')
  // Prefix with 'n' if starts with a digit
  if (/^[0-9]/.test(cleaned)) {
    cleaned = 'n' + cleaned
  }
  if (RESERVED_TYPE_NAMES.has(cleaned.toLowerCase())) {
    return `${cleaned}Type`
  }
  return cleaned
}

export function schemaVarName(name: string): string {
  const sanitized = sanitizeTypeName(name)
  return sanitized.endsWith('Schema') ? sanitized : `${sanitized}Schema`
}
