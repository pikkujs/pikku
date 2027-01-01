import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(
  new URL('../../src/lint/plugin.ts', import.meta.url)
)

/** Lints `code` with `bun lint` and returns the messages. */
const lint = async (
  code: string,
  rule = 'prefer-execute-take-first-or-throw'
): Promise<string[]> => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-lint-'))
  try {
    await writeFile(
      join(dir, 'bunfig.toml'),
      `[lint]\nplugins = [${JSON.stringify(PLUGIN)}]\n[lint.rules]\n"pikku/${rule}" = "error"\n`
    )
    await writeFile(join(dir, 'a.ts'), code)
    let out: string
    try {
      out = execFileSync(
        process.execPath,
        ['lint', '--no-script', '--format', 'json', 'a.ts'],
        { cwd: dir, encoding: 'utf8' }
      )
    } catch (e: any) {
      out = e.stdout
    }
    return JSON.parse(out)
      .flatMap((file: any) => file.messages)
      .filter((m: any) => m.ruleId?.startsWith('pikku/'))
      .map((m: any) => m.message)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const inFunction = (body: string) =>
  `export const f = async (db: any, id: string) => {\n${body}\n}\n`

const TAKE = '  const note = await db.where(id).executeTakeFirst()'

for (const guard of [
  '  if (!note) throw new NotFoundError(`No note ${id}`)',
  '  if (!note) {\n    throw new NotFoundError(`No note ${id}`)\n  }',
  '  if (note === undefined) throw new NotFoundError(`No note ${id}`)',
  '  if (note == null) throw new NotFoundError(`No note ${id}`)',
]) {
  test(`reports ${guard.trim()}`, async () => {
    const messages = await lint(inFunction(`${TAKE}\n${guard}\n  return note`))
    assert.equal(messages.length, 1)
    assert.match(
      messages[0]!,
      /executeTakeFirstOrThrow\(\(\) => new NotFoundError/
    )
  })
}

for (const [name, body] of Object.entries({
  'a return instead of a throw': `${TAKE}\n  if (!note) return null`,
  'a compound test': `${TAKE}\n  if (!note || note.gone) throw new Error()`,
  'a property test': `${TAKE}\n  if (!note?.key) throw new Error()`,
  'a conflict check': `${TAKE}\n  if (note) throw new ConflictError()`,
  'an else branch': `${TAKE}\n  if (!note) throw new Error()\n  else log()`,
  'an error that reads the row': `${TAKE}\n  if (!note) throw new Error(String(note))`,
  'an error that awaits': `${TAKE}\n  if (!note) throw await build()`,
  'a statement in between': `${TAKE}\n  log()\n  if (!note) throw new Error()`,
  'a block that does more': `${TAKE}\n  if (!note) {\n    log()\n    throw new Error()\n  }`,
})) {
  test(`leaves ${name} alone`, async () => {
    assert.deepEqual(await lint(inFunction(body)), [])
  })
}

test('a property named like the row does not count as reading it', async () => {
  const messages = await lint(
    inFunction(`${TAKE}\n  if (!note) throw new Error(t.note({ note: id }))`)
  )
  assert.equal(messages.length, 1)
})

const handler = (wrapper: string, body: string) =>
  `export const f = ${wrapper}({ func: async (s: any, d: any, { session }: any) => {\n${body}\n} })\n`

for (const [rule, body] of [
  ['no-plain-error', "throw new Error('x')"],
  ['no-plain-error', "throw Error('x')"],
  ['no-plain-error', "await s.q.executeTakeFirstOrThrow(() => new Error('x'))"],
  ['no-forbidden-in-function', 'if (d.x) throw new ForbiddenError()'],
  ['no-session-guard', 'if (!session) throw new UnauthorizedError()'],
] as const) {
  test(`${rule} reports ${body}`, async () => {
    assert.equal((await lint(handler('pikkuFunc', body), rule)).length, 1)
  })

  test(`${rule} ignores ${body} outside a function`, async () => {
    for (const code of [
      handler('pikkuPermission', body),
      handler('pikkuMiddleware', body),
      `export const helper = async (s: any, d: any, session: any) => {\n${body}\n}\n`,
    ]) {
      assert.deepEqual(await lint(code, rule), [])
    }
  })
}

test('a function passed straight to the wrapper counts', async () => {
  const code =
    "export const f = pikkuSessionlessFunc(async () => {\n  throw new Error('x')\n})\n"
  assert.equal((await lint(code, 'no-plain-error')).length, 1)
})

test('a typed error is not a bare Error', async () => {
  const code = handler('pikkuFunc', 'throw new NotFoundError()')
  assert.deepEqual(await lint(code, 'no-plain-error'), [])
})

test('a session guard is left where the session is optional', async () => {
  for (const code of [
    handler('pikkuSessionlessFunc', 'if (!session) throw new Error()'),
    handler('pikkuListFunc', 'if (!session) throw new Error()'),
    handler('pikkuSubscribeFunc', 'if (!session) throw new Error()'),
    handler('pikkuFunc', 'if (!session?.userId) throw new Error()'),
  ]) {
    assert.deepEqual(await lint(code, 'no-session-guard'), [])
  }
})

test('a session guard on an unrelated session variable is left alone', async () => {
  const code = handler(
    'pikkuFunc',
    'if (d.x) {\n  const session = await s.find()\n  if (!session) throw new NotFoundError()\n}'
  )
  assert.deepEqual(await lint(code, 'no-session-guard'), [])
})

test('a session taken from anything but the wire is left alone', async () => {
  for (const body of [
    'const { session } = d\n  if (!session) throw new NotFoundError()',
    'const { session } = s\n  if (!session) throw new NotFoundError()',
    'd.rows.map((row: any) => {\n    const { session } = row\n    if (!session) throw new NotFoundError()\n  })',
  ]) {
    const code = `export const f = pikkuFunc(async (s: any, d: any, wire: any) => {\n  ${body}\n})\n`
    assert.deepEqual(await lint(code, 'no-session-guard'), [])
  }
})

test('a session guard on a session taken from the wire is reported', async () => {
  const code =
    'export const f = pikkuFunc(async (s: any, d: any, wire: any) => {\n  const { session } = wire\n  if (!session) throw new Error()\n})\n'
  assert.equal((await lint(code, 'no-session-guard')).length, 1)
})

test('an Error caught inside the function is left alone', async () => {
  const code = handler(
    'pikkuFunc',
    "try {\n  throw new Error('retry')\n} catch {\n  return null\n}"
  )
  assert.deepEqual(await lint(code, 'no-plain-error'), [])
})

for (const [name, body] of Object.entries({
  'a branch of a conditional':
    "throw d.x ? new Error('x') : new NotFoundError()",
  'a cast': "throw new Error('x') as any",
})) {
  test(`a bare Error thrown through ${name} is reported`, async () => {
    const code = handler('pikkuFunc', body)
    assert.equal((await lint(code, 'no-plain-error')).length, 1)
  })
}

for (const [name, body] of Object.entries({
  'handled by .catch()':
    "return s.retry(async () => {\n  throw new Error('again')\n}).catch(() => null)",
  'of a local class named Error':
    'class Error extends NotFoundError {}\nthrow new Error()',
})) {
  test(`an Error ${name} is left alone`, async () => {
    const code = handler('pikkuFunc', body)
    assert.deepEqual(await lint(code, 'no-plain-error'), [])
  })
}

test('an Error imported from elsewhere is left alone', async () => {
  const code = `import { Error } from './errors.js'\n${handler('pikkuFunc', "throw new Error('x')")}`
  assert.deepEqual(await lint(code, 'no-plain-error'), [])
})

test('an interface named Error does not hide a bare Error', async () => {
  const code = `interface Error { extra?: string }\n${handler('pikkuFunc', "throw new Error('x')")}`
  assert.equal((await lint(code, 'no-plain-error')).length, 1)
})

test('a ForbiddenError declared in the file is still reported', async () => {
  const code = `class ForbiddenError extends PikkuError {}\n${handler('pikkuFunc', 'throw new ForbiddenError()')}`
  assert.equal((await lint(code, 'no-forbidden-in-function')).length, 1)
})

test('a session that is not, or no longer, the one on the wire is left alone', async () => {
  for (const body of [
    'const { inner: session } = wire',
    'const { inner: { session } } = wire',
    'const { ...session } = wire',
    'let { session } = wire\n  session = await s.find()',
  ]) {
    const code = `export const f = pikkuFunc(async (s: any, d: any, wire: any) => {\n  ${body}\n  if (!session) throw new NotFoundError()\n})\n`
    assert.deepEqual(await lint(code, 'no-session-guard'), [])
  }
})

test('export-const-arrow follows named exports and catches mutable arrows and function expressions', async () => {
  const messages = await lint(
    [
      'export async function load() {}',
      'function helper() {}',
      'export { helper as format }',
      'export let run = () => {}',
      'export const copy = function () {}',
      'export default function show() {}',
    ].join('\n'),
    'export-const-arrow'
  )
  assert.equal(messages.length, 5)
  assert.match(messages[0]!, /export const load = async/)
})

test('export-const-arrow keeps typed arrows, overloads, generators, re-exports and class methods', async () => {
  assert.deepEqual(
    await lint(
      [
        'export const load = async <T>(x: T) => x',
        'export function size(x: string): number',
        'export function size(x: unknown) { return 0 }',
        'export function* values() { yield 1 }',
        'export class Store { read() {} }',
        'function local() {}',
        "export { local } from './other'",
      ].join('\n'),
      'export-const-arrow'
    ),
    []
  )
})

test('function-spacing separates adjacent functions, class methods and callback steps', async () => {
  const messages = await lint(
    [
      'export const first = () => 1',
      'export const second = () => 2',
      'class Store {',
      '  read() {}',
      '  write() {}',
      '}',
      'const visible = data.flatMap(f => [f])',
      'const pool = visible.filter(f => f.ok)',
      'const scored = pool.map(f => f.score)',
      'const answer = 42',
      'const other = 17',
    ].join('\n'),
    'function-spacing'
  )
  assert.equal(messages.length, 4)
})

test('function-spacing fixes blank lines once, preserving comments and CRLF', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-lint-spacing-'))
  try {
    await writeFile(
      join(dir, 'bunfig.toml'),
      `[lint]\nplugins = [${JSON.stringify(PLUGIN)}]\n[lint.rules]\n"pikku/function-spacing" = "error"\n`
    )
    const file = join(dir, 'steps.ts')
    const before = 'export const first = () => 1\r\n'
    const after = '// Keep this comment\r\nexport const second = () => 2\r\n'
    await writeFile(file, before + after)
    for (let i = 0; i < 2; i++) {
      execFileSync(
        process.execPath,
        ['lint', '--no-script', '--fix', 'steps.ts'],
        { cwd: dir }
      )
      assert.equal(await readFile(file, 'utf8'), before + '\r\n' + after)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a function that only sets a card state is reported', async () => {
  for (const code of [
    'export const f = pikkuFunc({ func: async () => ({ $state: {} }) })\n',
    'export const f = pikkuSessionlessFunc({ func: async () => {\n  return { $state: { adding: true } }\n} })\n',
  ]) {
    assert.equal((await lint(code, 'no-card-only-function')).length, 1)
  }
})

test('a function that does work before setting a card state is left alone', async () => {
  for (const code of [
    'export const f = pikkuFunc({ func: async ({ keys }: any) => {\n  await keys.clear()\n  return { $state: {} }\n} })\n',
    'export const f = pikkuFunc({ func: async (_s: any, input: any) => ({ $state: { id: input.id } }) })\n',
    'export const f = pikkuFunc({ func: async () => ({ ok: true }) })\n',
  ]) {
    assert.deepEqual(await lint(code, 'no-card-only-function'), [])
  }
})
