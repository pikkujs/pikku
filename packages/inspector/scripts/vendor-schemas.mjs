// Out-of-process half of schemas.NodeConverter: converts Standard Schema
// values (Zod only, as in the TS inspector) to JSON Schema for the Go
// inspector, which cannot evaluate user code itself.
// usage: node vendor-schemas.mjs  < schemaLookup.json  > result.json
//
// stdin:  the serialized schemaLookup, [[name, {variableName, sourceFile, vendor}], ...]
// stdout: {"schemas": [[name, {"schema": <JSON Schema>, "typeText": "<TS type>",
//                       "declaredUnknowns": ["<path>", ...]}], ...],
//          "errors": ["<message>", ...]}
//
// The conversion is generateZodSchemas / processZodSchema from
// packages/inspector/src/utils/schema-generator.ts (since removed), line for
// line, minus the typesMap and logger: the Go side adds each typeText as a
// custom type and logs the errors itself. It resolves tsx, zod and the helpers
// from this package.
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PACKAGE = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const requireFromPackage = createRequire(PACKAGE + '/package.json')
const importFromPackage = (spec) =>
  import(pathToFileURL(requireFromPackage.resolve(spec)).href)

// Bun imports TypeScript itself, and tsx's unregister() never settles under
// it — which is the runtime behind `node` in Pikku Studio. tsx is only for Node.
const register =
  typeof Bun === 'undefined'
    ? (await importFromPackage('tsx/esm/api')).register
    : () => () => {}
const z = await importFromPackage('zod')
const { zodToTypeText } = await import(
  pathToFileURL(PACKAGE + '/dist/native/vendor/zod-to-type-text.js').href
)
const { findZodTransform, findZodDates, findZodOpenObjects } = await import(
  pathToFileURL(PACKAGE + '/dist/native/vendor/find-zod-transform.js').href
)
const { declaredUnknownPathsOfZod } = await import(
  pathToFileURL(PACKAGE + '/dist/native/vendor/declared-unknown-paths.js').href
)
// A field with a default may be left out, at any depth.
const NOT_SCHEMAS = new Set(['default', 'const', 'enum', 'examples'])
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs'])

// A property that is only a `$ref` (an id'd schema Zod pulled into `$defs`) has
// the default of what it refers to.
function hasDefault(prop, root) {
  for (let hops = 0; prop && typeof prop === 'object' && hops < 10; hops++) {
    if (prop.default !== undefined) return true
    const ref = typeof prop.$ref === 'string' ? /^#\/\$defs\/(.+)$/.exec(prop.$ref) : null
    prop = ref ? root.$defs?.[ref[1]] : undefined
  }
  return false
}

function relaxDefaulted(node, root = node) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach((n) => relaxDefaulted(n, root))
  if (node.required && node.properties) {
    node.required = node.required.filter((fieldName) => {
      const prop = node.properties[fieldName]
      return prop && !hasDefault(prop, root)
    })
    if (node.required.length === 0) delete node.required
  }
  for (const [key, value] of Object.entries(node)) {
    if (SCHEMA_MAPS.has(key)) Object.values(value).forEach((n) => relaxDefaulted(n, root))
    else if (!NOT_SCHEMAS.has(key)) relaxDefaulted(value, root)
  }
}

const SCHEMA_TRANSFORM_NOT_SUPPORTED = 'PKU491'

const schemaRuntimeFile = (sourceFile) => {
  const match = /\.d\.([cm]?)ts$/.exec(sourceFile)
  if (!match) return sourceFile
  const emitted = sourceFile.replace(/\.d\.([cm]?)ts$/, '.$1js')
  return existsSync(emitted) ? emitted : sourceFile
}

function processZodSchema(schemaName, zodSchema, schemas, side = 'input') {
  const transformPath = findZodTransform(zodSchema)
  if (transformPath !== undefined) {
    const where = transformPath === '' ? 'the schema itself' : transformPath
    throw new Error(
      `[${SCHEMA_TRANSFORM_NOT_SUPPORTED}] '${schemaName}' contains a .transform() at ${where}.\n` +
        'A transform makes the value sent and the value received two different ' +
        'shapes, and a wire contract describes one: it cannot be expressed in ' +
        'JSON Schema or in the generated TypeScript.\n' +
        'Validate with the plain schema and apply the transform inside the ' +
        'function, or move it to the output type.'
    )
  }

  const schema = z.toJSONSchema(zodSchema, {
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema._zod?.def?.type === 'date') {
        jsonSchema.type = 'string'
        jsonSchema.format = 'date-time'
      }
    },
  })
  relaxDefaulted(schema)
  // A schema that refers to itself and has an id is declared as a type of
  // that name, converted like any other schema.
  const aliases = new Map()
  schemas.push([
    schemaName,
    {
      schema,
      typeText: zodToTypeText(zodSchema, aliases, side),
      declaredUnknowns: [...declaredUnknownPathsOfZod(zodSchema)],
        // Findings, not errors: whether they are one depends on the schema's
        // role (an input or an output) and the project's settings.
        dates: findZodDates(zodSchema),
        openObjects: findZodOpenObjects(zodSchema),
    },
  ])
  for (const [id, node] of aliases) {
    if (id !== schemaName && !schemas.some(([name]) => name === id)) {
      processZodSchema(id, node, schemas, side)
    }
  }
}

const schemaLookup = new Map(JSON.parse(readFileSync(0, 'utf8')))
const schemas = []
const errors = []

const uniqueSourceFiles = [
  ...new Set(
    [...schemaLookup.values()].map((ref) => schemaRuntimeFile(ref.sourceFile))
  ),
]
const modules = new Map()
{
  const unregister = register()
  await Promise.allSettled(
    uniqueSourceFiles.map(async (file) => modules.set(file, await import(file)))
  )
  await Promise.resolve(unregister()).catch(() => {})
}

const fallback = []
for (const [schemaName, ref] of schemaLookup) {
  const runtimeFile = schemaRuntimeFile(ref.sourceFile)
  const mod = modules.get(runtimeFile)
  if (!mod) {
    fallback.push([schemaName, ref])
    continue
  }
  const zodSchema = mod[ref.variableName]
  if (!zodSchema) {
    errors.push(
      `Could not find exported schema '${ref.variableName}' in ${runtimeFile} for ${schemaName}. Available exports: ${Object.keys(mod).join(', ')}`
    )
    continue
  }
  try {
    processZodSchema(schemaName, zodSchema, schemas, ref.role === 'output' ? 'output' : 'input')
  } catch (e) {
    errors.push(
      `Could not convert Zod schema '${schemaName}': ${e instanceof Error ? e.message : e}`
    )
  }
}

for (const [schemaName, ref] of fallback) {
  const runtimeFile = schemaRuntimeFile(ref.sourceFile)
  const unregister = register()
  try {
    const mod = await import(runtimeFile)
    const zodSchema = mod[ref.variableName]
    if (!zodSchema) {
      errors.push(
        `Could not find exported schema '${ref.variableName}' in ${runtimeFile} for ${schemaName}. Available exports: ${Object.keys(mod).join(', ')}`
      )
      continue
    }
    processZodSchema(schemaName, zodSchema, schemas, ref.role === 'output' ? 'output' : 'input')
  } catch (e) {
    errors.push(
      `Could not convert Zod schema '${schemaName}': ${e instanceof Error ? e.message : e}`
    )
  } finally {
    await Promise.resolve(unregister()).catch(() => {})
  }
}

// A user module can leave handles open (a pool, a timer), so exit once the
// answer is flushed rather than waiting for the event loop to drain.
process.stdout.write(JSON.stringify({ schemas, errors }), () => process.exit(0))
