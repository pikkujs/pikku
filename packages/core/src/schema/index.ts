import type { Logger } from '../services/logger.js'
import type { SchemaService } from '../services/schema-service.js'
import {
  MissingSchemaError,
  UnprocessableContentError,
} from '../errors/errors.js'
import { pikkuState, getAllPackageStates } from '../pikku-state.js'

const schemaKey = (name: string, packageName: string | null): string =>
  packageName ? `${packageName}:${name}` : name

/**
 * Registers a JSON Schema by name for a package. Generated schema files call
 * this; a module's `default` export is unwrapped.
 *
 * @param name - The schema name functions' metadata refers to.
 * @param value - The schema, or a module whose `default` is the schema.
 * @param packageName - The addon package; `null` for the app.
 */
export const addSchema = (
  name: string,
  value: any,
  packageName: string | null = null
) => {
  // Generated imports can be a module namespace or a default-only wrapper.
  // A JSON Schema object can carry its own default alongside other keywords.
  const wrapped =
    value != null &&
    typeof value === 'object' &&
    Object.hasOwn(value, 'default') &&
    (value[Symbol.toStringTag] === 'Module' ||
      Object.keys(value).every(
        // A bundler's namespace also exports each top-level key of the JSON.
        (key) =>
          key === 'default' ||
          key === '__esModule' ||
          value.default?.[key] === value[key]
      ))
  const schema = wrapped ? (value.default ?? value) : value
  pikkuState(packageName, 'misc', 'schemas').set(name, schema)
}

/**
 * The JSON Schema registered under `name` for a package, if any.
 *
 * @example snippet: getSchema
 */
export const getSchema = (
  name: string,
  packageName: string | null = null
): Record<string, unknown> | undefined => {
  return pikkuState(packageName, 'misc', 'schemas').get(name)
}

/**
 * Hands every registered schema, for the app and every addon, to the schema
 * service to compile, then logs an error for each HTTP route whose input
 * schema did not load. A schema that fails to compile is logged, not thrown.
 *
 * @param schemaService - Defaults to the registered singleton services' `schema`.
 * @throws {Error} When no schema service is given or registered.
 */
export const compileAllSchemas = (
  logger: Logger,
  schemaService?: SchemaService
) => {
  if (!schemaService) {
    schemaService = pikkuState(null, 'package', 'singletonServices')?.schema
  }
  if (!schemaService) {
    throw new Error('SchemaService needs to be defined to load schemas')
  }
  const pending: Promise<void>[] = []
  let failed = false
  const report = (key: string, error: unknown) => {
    failed = true
    const message = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to compile schema '${key}': ${message}`)
  }
  for (const [pkgName, packageState] of getAllPackageStates()) {
    const resolvedPkgName = pkgName === '__main__' ? null : pkgName
    for (const [name, schema] of packageState.misc.schemas) {
      const key = schemaKey(name, resolvedPkgName)
      try {
        const compilation = schemaService.compileSchema(key, schema)
        if (compilation)
          pending.push(
            Promise.resolve(compilation).catch((error) => report(key, error))
          )
      } catch (error) {
        report(key, error)
      }
    }
  }
  // Existing runtimes call this synchronously. Keep synchronous reports
  // immediate, and defer the availability check for async validators.
  const finish = () => validateAllSchemasLoaded(logger, schemaService, failed)
  if (pending.length === 0) finish()
  else
    Promise.all(pending)
      .then(finish)
      .catch((error) =>
        logger.error(`Schema availability check failed: ${String(error)}`)
      )
}

const validateAllSchemasLoaded = (
  logger: Logger,
  schemaService: SchemaService,
  failed: boolean
) => {
  const routesMeta = pikkuState(null, 'http', 'meta')
  const validators = schemaService.getSchemaNames()

  const missingSchemas: string[] = []

  for (const routePaths of Object.values(routesMeta)) {
    for (const meta of Object.values(routePaths)) {
      const inputs = pikkuState(null, 'function', 'meta')[meta.pikkuFuncId]
        ?.inputs
      const input = inputs?.[0]
      if (!input || validators.has(input)) {
        continue
      }
      missingSchemas.push(input)
    }
  }

  if (missingSchemas.length > 0) {
    logger.error(
      `Error: Failed to load schemas:\n.${missingSchemas.join('\n')}`
    )
    logger.error('\tHave you run the schema generation?')
    logger.error('\tnpx @pikku/cli schemas')
  } else if (!failed) {
    logger.info('All schemas loaded')
  }
}

/**
 * Fills in absent top-level properties from their schema `default`. Applied
 * unconditionally: a default belongs to the schema, not to the transport the
 * call arrived on, and runs before coercion so a defaulted and a supplied
 * value are treated identically from here on. Values are cloned so an object
 * or array default is never shared as one mutable instance across requests.
 */
export const applyDefaultsFromSchema = (
  schemaName: string,
  data: any,
  packageName: string | null = null
) => {
  const schema = pikkuState(packageName, 'misc', 'schemas').get(schemaName)
  if (!schema?.properties) return data

  // A primitive body cannot carry named properties; leave it for the validator
  // to reject rather than reshaping it into something that would pass.
  if (data != null && typeof data !== 'object') return data

  let result = data
  for (const key in schema.properties) {
    const property = schema.properties[key]
    if (typeof property === 'boolean' || !('default' in property)) {
      continue
    }
    // Allocated only once a default is actually found, so a schema without any
    // leaves the caller's data (and its absence) exactly as it was.
    result ??= {}
    if (result[key] === undefined) {
      result[key] = structuredClone(property.default)
    }
  }
  return result
}

/**
 * A query string and an argv array carry numbers as text, and the JSON Schema
 * check runs first — so without this a route declaring `year: number` can never
 * be called at all: `?year=2027` is rejected as `Instance type "string" is
 * invalid` long before zod or the function body get a look at it. The shipped
 * validator is spec-compliant and has no `coerceTypes` of its own, so the
 * conversion has to happen here.
 *
 * The rule is that a coerced value must be the *same* value, not merely a
 * plausible reading of it. So a string converts only if the number it produces
 * prints back as the identical text. That is a stronger test than it looks: it
 * is what stops `9007199254740993` from silently becoming ...92, which is the
 * one failure mode leniency cannot excuse, because a caller who sends an id as
 * a string is usually doing it precisely because the number does not survive a
 * double. It also rules out every reading that quietly rewrites the input —
 * `007`, `+5`, `1e3`, `2027.50`, a padded ` 12 ` — along with the values
 * `Number` invents out of nothing, where `''` and `'  '` both become 0.
 *
 * Anything it rejects is left exactly as it arrived, so the validator reports
 * the value the caller actually sent rather than one this function made up.
 * Erring that way costs a loud 422 on an odd-looking but legal input; erring
 * the other way corrupts data in silence.
 */
const coerceNumeric = (value: string, integer: boolean) => {
  const parsed = Number(value)
  // Rejects NaN and Infinity, both of which would otherwise round-trip through
  // String() unchanged, and neither of which JSON can carry anyway.
  if (!Number.isFinite(parsed)) return value
  if (String(parsed) !== value) return value
  if (integer && !Number.isInteger(parsed)) return value
  return parsed
}

/**
 * Converts top-level string values to the type their schema property declares,
 * for transports that only carry text (query strings, argv): comma-separated
 * strings to arrays, `date-time` strings to `Date`, and numeric strings to
 * numbers only when the number prints back as the identical text. Mutates
 * `data` in place; anything it cannot convert exactly is left for the
 * validator to reject.
 */
export const coerceTopLevelDataFromSchema = (
  schemaName: string,
  data: any,
  packageName: string | null = null
) => {
  const schema = pikkuState(packageName, 'misc', 'schemas').get(schemaName)
  if (!schema?.properties) return
  for (const key in schema.properties) {
    const property = schema.properties[key]
    if (typeof property === 'boolean') {
      continue
    }
    const type = property.type
    if (typeof type === 'boolean') {
      continue
    }
    if (type === 'array' && typeof data[key] === 'string') {
      data[key] = data[key].split(',')
    } else if (
      type === 'string' &&
      property.format === 'date-time' &&
      typeof data[key] === 'string'
    ) {
      // Only a value that arrived: `new Date(undefined)` is an Invalid Date and
      // `new Date(null)` is 1970, so an omitted optional property used to be
      // filled in with something the caller never sent.
      data[key] = new Date(data[key])
    } else if (
      (type === 'integer' || type === 'number') &&
      typeof data[key] === 'string'
    ) {
      data[key] = coerceNumeric(data[key], type === 'integer')
    }
  }
}

/**
 * Drops object properties whose value is literally `undefined`.
 *
 * JSON Schema has no way to describe such a property, and the validator refuses
 * the whole instance rather than reporting it — `{ a: undefined }` throws
 * "Instances of \"undefined\" type are not supported" instead of validating.
 *
 * That matters because whether a payload can contain one depends on how the
 * call travelled. Over HTTP `JSON.stringify` drops these keys before the
 * request is built, so they never arrive. Dispatched in-process — an inline
 * workflow step calling an RPC — the object is handed over as-is, and
 * `{ retries: data.maybeRetries }` with the field omitted by the caller is
 * enough to kill the step. Normalising here makes the two paths agree, and an
 * explicitly-undefined *required* field now reports as the missing property it
 * is rather than as an internal error.
 *
 * Deliberately not a JSON round-trip: `coerceTopLevelDataFromSchema` puts real
 * `Date` instances on the data first, and stringifying would flatten them back
 * to strings the validator has never been given.
 */
const stripUndefinedValues = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(stripUndefinedValues) as T
  if (value === null || typeof value !== 'object') return value
  // Only plain objects: a Date, Map or class instance is data, not a bag of
  // properties to be rewritten.
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value

  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, stripUndefinedValues(entry)])
  ) as T
}

/**
 * Validates `data` against a registered schema, throwing on failure.
 *
 * Without a schema service this does nothing at all, so an app that wires no
 * `schema` service runs functions on unvalidated input. With one, a function
 * that declares no input schema refuses any non-empty data.
 *
 * @throws {UnprocessableContentError} Data was passed where no schema is declared.
 * @throws {MissingSchemaError} The named schema was never registered.
 * Validation failures are thrown by the schema service itself.
 */
export const validateSchema = async (
  logger: Logger,
  schemaService: SchemaService | undefined,
  schemaName: string | undefined | null,
  data: any,
  packageName: string | null = null
) => {
  if (schemaService) {
    if (!schemaName) {
      if (data && (data.length > 0 || Object.keys(data).length > 0)) {
        logger.warn('No schema provided, but data was passed')
        throw new UnprocessableContentError('No data expected')
      } else {
        return
      }
    }
    const key = schemaKey(schemaName, packageName)
    const schemas = pikkuState(packageName, 'misc', 'schemas')
    const schema = schemas.get(schemaName)
    if (schema === undefined) {
      const availableSchemas = Array.from(schemas.keys())
      logger.error(
        `Schema '${schemaName}' not found for package '${packageName ?? 'main'}'. Available schemas: ${availableSchemas.join(', ') || '(none)'}`
      )
      throw new MissingSchemaError(
        `Schema '${schemaName}' not found. Ensure schema generation has been run.`
      )
    }
    await schemaService.compileSchema(key, schema)
    await schemaService.validateSchema(key, stripUndefinedValues(data ?? {}))
  }
}
