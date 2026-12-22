import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(
  new URL('../../src/oxlint/pikku-plugin.ts', import.meta.url)
)

/** Lints `code` with `bun lint --fix` and returns the hits and the fixed source. */
const lint = async (code: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'pikku-oxlint-'))
  try {
    await writeFile(
      join(dir, '.oxlintrc.json'),
      JSON.stringify({
        jsPlugins: [PLUGIN],
        categories: { correctness: 'off' },
        rules: { 'pikku/prefer-execute-take-first-or-throw': 'error' },
      })
    )
    await writeFile(join(dir, 'a.ts'), code)
    const run = (args: string[]) => {
      try {
        return execFileSync(
          process.execPath,
          ['lint', '--no-script', '--flavor=oxlint', ...args, 'a.ts'],
          { cwd: dir, encoding: 'utf8' }
        )
      } catch (e: any) {
        return e.stdout as string
      }
    }
    const hits = JSON.parse(run(['--format', 'json'])).diagnostics.length
    run(['--fix'])
    return { hits, fixed: await readFile(join(dir, 'a.ts'), 'utf8') }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const inFunction = (body: string) =>
  `export const f = async (db: any, id: string) => {\n${body}\n}\n`

const TAKE = '  const note = await db.where(id).executeTakeFirst()'
const FIXED =
  '  const note = await db.where(id).executeTakeFirstOrThrow(() => new NotFoundError(`No note ${id}`))'

for (const guard of [
  '  if (!note) throw new NotFoundError(`No note ${id}`)',
  '  if (!note) {\n    throw new NotFoundError(`No note ${id}`)\n  }',
  '  if (note === undefined) throw new NotFoundError(`No note ${id}`)',
  '  if (note == null) throw new NotFoundError(`No note ${id}`)',
]) {
  test(`collapses ${guard.trim()}`, async () => {
    const { hits, fixed } = await lint(
      inFunction(`${TAKE}\n${guard}\n  return note`)
    )
    assert.equal(hits, 1)
    assert.equal(fixed, inFunction(`${FIXED}\n  return note`))
  })
}

test('drops the name of a row only fetched to see that it exists', async () => {
  const { fixed } = await lint(
    inFunction(`${TAKE}\n  if (!note) throw new Error()\n  return id`)
  )
  assert.equal(
    fixed,
    inFunction(
      '  await db.where(id).executeTakeFirstOrThrow(() => new Error())\n  return id'
    )
  )
})

for (const next of ['[note.id].forEach(log)', '(log as any)(note.id)']) {
  test(`keeps ${next} apart from the query without semicolons`, async () => {
    const { fixed } = await lint(
      inFunction(`${TAKE}\n  if (!note) throw new Error()\n  ;${next}`)
    )
    assert.match(fixed, /new Error\(\)\);/)
  })
}

test('wraps a thrown object so the arrow returns it', async () => {
  const { fixed } = await lint(
    inFunction(`${TAKE}\n  if (!note) throw { status: 404 }\n  return note`)
  )
  assert.match(fixed, /\(\) => \(\{ status: 404 \}\)\)/)
})

for (const [name, body] of Object.entries({
  'a reassigned row': `  let note = await db.executeTakeFirst()\n  if (!note) throw new Error()\n  note = await db.executeTakeFirst()`,
  'an error reading a reassigned variable': `  let why = 'a'\n  why = 'b'\n${TAKE}\n  if (!note) throw new Error(why)`,
  'an error reading a nested member': `${TAKE}\n  if (!note) throw new Error(db.a.b)`,
})) {
  test(`reports but does not rewrite ${name}`, async () => {
    const code = inFunction(body)
    assert.deepEqual(await lint(code), { hits: 1, fixed: code })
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
    const code = inFunction(body)
    assert.deepEqual(await lint(code), { hits: 0, fixed: code })
  })
}

test('reports but does not rewrite a commented guard', async () => {
  const code = inFunction(
    `${TAKE}\n  // why\n  if (!note) throw new Error()\n  return note`
  )
  assert.deepEqual(await lint(code), { hits: 1, fixed: code })
})

test('a property named like the row does not count as reading it', async () => {
  const { hits } = await lint(
    inFunction(`${TAKE}\n  if (!note) throw new Error(t.note({ note: id }))`)
  )
  assert.equal(hits, 1)
})
