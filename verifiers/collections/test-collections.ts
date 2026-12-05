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
 */
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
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

rmSync(WORK, { recursive: true, force: true })
if (failures > 0) {
  console.log(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
