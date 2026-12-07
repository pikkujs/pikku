/**
 * Verifier for the relations of `db/collections.ts`.
 *
 * The CLI binary generates a throwaway copy of this project, migrates it and
 * type checks it, and the assertions read what it wrote. `booking` is a
 * collection that is only read: its `therapistId` points at the `therapist`
 * collection's primary key, so it gets the options function that answers a
 * linked record's title, and its description says so. `roomId` points at a
 * table that is no collection and stays a plain value. The generated
 * `describeCollections` runtime is then called as a caller who only reads, who
 * is offered the lookup, of `booking` and of the relation `note` edits.
 *
 * It also filters `booking` with a nested `or` of `and` groups: the generated
 * client type is a named recursive alias with no `any`, the request schema
 * refuses an unknown column two levels down, and the generated runtime compiles
 * the filter to bound parameters.
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PIKKU_BIN = join(
  HERE,
  '..',
  '..',
  'packages',
  'cli',
  'dist',
  'bin',
  'pikku.js'
)
const WORK = join(HERE, '.work')
const OPTIONS = 'searchCollectionBookingTherapistIdOptions'

let failures = 0
const check = async (name: string, body: () => void | Promise<void>) => {
  try {
    await body()
    console.log(`  ok  ${name}`)
  } catch (error: any) {
    failures++
    console.log(
      `  FAIL ${name}\n       ${String(error.message).split('\n').join('\n       ')}`
    )
  }
}
const assert = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message)
}

const run = (cwd: string, args: string[]): string => {
  try {
    return execFileSync('node', [PIKKU_BIN, ...args], {
      cwd,
      env: process.env,
      encoding: 'utf-8',
      stdio: 'pipe',
      timeout: 300_000,
    })
  } catch (error: any) {
    throw new Error(
      `pikku ${args.join(' ')} failed:\n${error.stdout ?? ''}${error.stderr ?? ''}`
    )
  }
}

/** The JSON object that starts at `from`, which is its opening brace. */
const objectAt = (source: string, from: number): string => {
  let depth = 0
  let inString = false
  for (let i = from; i < source.length; i++) {
    const char = source[i]
    if (inString) {
      if (char === '\\') i++
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) return source.slice(from, i + 1)
  }
  throw new Error('unbalanced description')
}

/** The descriptions `describeCollections` starts from, as generated. */
const descriptionsIn = (source: string): any[] =>
  [...source.matchAll(/^ {4}description: \{/gm)].map((match) =>
    JSON.parse(objectAt(source, match.index! + match[0].length - 1))
  )

rmSync(WORK, { recursive: true, force: true })
const app = join(WORK, 'app')
mkdirSync(join(app, 'db', 'sqlite'), { recursive: true })
for (const entry of [
  'src',
  'types',
  'db/tables.ts',
  'db/collections.ts',
  'tsconfig.json',
  'package.json',
  'pikku.config.json',
]) {
  cpSync(join(HERE, entry), join(app, entry), { recursive: true })
}
symlinkSync(join(HERE, 'node_modules'), join(app, 'node_modules'))

run(app, [])
run(app, ['db', 'generate'])
run(app, ['db', 'migrate'])

await check('the project builds with type checking', () => {
  run(app, ['all', '--tsc-summary', '--fail-on-error'])
})

const generated = join(app, 'src', 'scaffold', 'collections')
const functions = readFileSync(join(generated, 'collections.gen.ts'), 'utf8')
const schemas = readFileSync(
  join(generated, 'collections.schemas.gen.ts'),
  'utf8'
)

await check(
  'a reference a read-only collection shows gets the title lookup, behind both reads',
  () => {
    const start = functions.indexOf(`export const ${OPTIONS} = pikkuFunc`)
    assert(start >= 0, `${OPTIONS} was not generated`)
    const source = functions.slice(start, functions.indexOf('\n})\n', start))
    assert(
      source.includes(
        "scopes: ['collections:booking:read', 'collections:therapist:read'],"
      ),
      source
    )
    assert(
      schemas.includes(
        'export const SearchCollectionBookingTherapistIdOptionsInput'
      ),
      'its input schema was not generated'
    )
  }
)

await check(
  'a reference to a table that is no collection stays a plain value',
  () => {
    assert(
      !functions.includes('searchCollectionBookingRoomIdOptions'),
      'roomId got an options function'
    )
  }
)

const descriptions = descriptionsIn(functions)
const booking = descriptions.find((d) => d.name === 'booking')
const field = (name: string) =>
  booking?.fields.find((f: any) => f.name === name)

await check('the description carries the relation and its target', () => {
  assert(booking, 'no booking description')
  const therapist = field('therapistId')
  assert(
    therapist.input === 'relation' &&
      therapist.editable === false &&
      therapist.target === 'therapist' &&
      therapist.optionsFunction === OPTIONS,
    JSON.stringify(therapist)
  )
  const room = field('roomId')
  assert(
    room.input === 'text' && room.optionsFunction === undefined,
    JSON.stringify(room)
  )
})

const { collectionDescribe } = await import(
  pathToFileURL(join(generated, 'collection-runtime.gen.ts')).href
)
const offered = async (scopes: string[], collection = 'booking') => {
  const { collections } = await collectionDescribe(
    descriptions.map((description) => ({ description, checks: {} })),
    {},
    { userId: 'reader', scopes }
  )
  const described = collections.find((c: any) => c.name === collection)
  return described?.fields.find((f: any) => f.name === 'therapistId')
    ?.optionsFunction
}

await check(
  'describeCollections offers the lookup to a caller who reads both collections',
  async () => {
    const both = await offered([
      'collections:booking:read',
      'collections:therapist:read',
    ])
    assert(both === OPTIONS, `offered ${both}`)
    const bookingsOnly = await offered(['collections:booking:read'])
    assert(bookingsOnly === undefined, `offered ${bookingsOnly}`)
  }
)

await check(
  'describeCollections offers the lookup of an edited relation to a caller who only reads',
  async () => {
    const reader = await offered(
      ['collections:note:read', 'collections:therapist:read'],
      'note'
    )
    assert(
      reader === 'searchCollectionNoteTherapistIdOptions',
      `offered ${reader}`
    )
    const blind = await offered(['collections:note'], 'note')
    assert(blind === undefined, `offered ${blind}`)
  }
)

const nested = {
  or: [
    { and: [{ label: { startsWith: 'a' } }, { therapistId: { in: ['t1'] } }] },
    {
      not: {
        and: [{ label: { contains: 'b' } }, { roomId: { isEmpty: true } }],
      },
    },
  ],
}

/** Every file with this name under the generated `.pikku`. */
const found = (name: string, dir = join(app, '.pikku')): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? found(name, join(dir, entry.name))
      : entry.name === name
        ? [join(dir, entry.name)]
        : []
  )

await check(
  'the client type of a filter is a named recursive alias, not any',
  () => {
    const [types] = found('pikku-custom-types.gen.d.ts')
    assert(types, 'no custom types were generated')
    const text = readFileSync(types, 'utf8')
    const start = text.indexOf('export type CollectionBookingFilter = ')
    assert(start >= 0, 'CollectionBookingFilter was not declared')
    const alias = text.slice(start, text.indexOf('\nexport type ', start + 1))
    assert(
      alias.includes('and: CollectionBookingFilter[]') &&
        alias.includes('or: CollectionBookingFilter[]') &&
        alias.includes('not: CollectionBookingFilter;'),
      alias
    )
    assert(!/\bany\b/.test(alias), alias)
    const input = text.slice(
      text.indexOf('export type ListCollectionBookingInput')
    )
    assert(
      input
        .slice(0, input.indexOf('}\n'))
        .includes('filter?: CollectionBookingFilter'),
      'the list input does not name the filter'
    )
  }
)

await check(
  'the request schema takes a nested or and refuses an unknown column two levels down',
  async () => {
    const [file] = found('ListCollectionBookingInput.schema.json')
    assert(file && existsSync(file), 'no list input schema was generated')
    const { CFWorkerSchemaService } = await import('@pikku/schema-cfworker')
    const service = new CFWorkerSchemaService({
      debug() {},
      error() {},
    } as any)
    service.compileSchema('In', JSON.parse(readFileSync(file, 'utf8')))
    const accepts = (filter: unknown) => {
      try {
        service.validateSchema('In', { filter })
        return true
      } catch {
        return false
      }
    }
    assert(accepts(nested), 'a nested or was refused')
    assert(
      !accepts({ or: [{ and: [{ nope: { equals: 'x' } }] }] }),
      'an unknown column two levels down was taken'
    )
    assert(!accepts({ or: [] }), 'an empty group was taken')
  }
)

await check(
  'the generated runtime compiles a nested or to bound parameters',
  async () => {
    const {
      Kysely,
      DummyDriver,
      SqliteAdapter,
      SqliteIntrospector,
      SqliteQueryCompiler,
    } = await import('kysely')
    const runtime = await import(
      pathToFileURL(join(generated, 'collection-runtime.gen.ts')).href
    )
    const columns = {
      label: {
        kind: 'string',
        operators: ['equals', 'in', 'contains', 'startsWith', 'isEmpty'],
      },
      therapistId: { kind: 'string', operators: ['equals', 'in', 'isEmpty'] },
      roomId: { kind: 'string', operators: ['equals', 'in', 'isEmpty'] },
    }
    const db = new Kysely<any>({
      dialect: {
        createAdapter: () => new SqliteAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (d: any) => new SqliteIntrospector(d),
        createQueryCompiler: () => new SqliteQueryCompiler(),
      },
    })
    const compiled = runtime
      .collectionWhere(
        db.selectFrom('booking').select('id'),
        db,
        runtime.collectionFilterTree(nested, columns),
        columns
      )
      .compile()
    assert(
      /\(\(.* and .*\) or not coalesce\(/i.test(compiled.sql),
      compiled.sql
    )
    assert(
      JSON.stringify(compiled.parameters) ===
        JSON.stringify(['a%', 't1', '%b%']),
      JSON.stringify(compiled.parameters)
    )
    let refused = false
    try {
      runtime.collectionFilterTree({ $where: '1=1' }, columns)
    } catch {
      refused = true
    }
    assert(refused, '$where was taken')
  }
)

rmSync(WORK, { recursive: true, force: true })
if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
