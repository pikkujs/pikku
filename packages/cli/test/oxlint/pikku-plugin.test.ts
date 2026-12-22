import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = fileURLToPath(
  new URL('../../src/oxlint/pikku-plugin.ts', import.meta.url)
)

/** Lints `code` with `bun lint` and returns the messages. */
const lint = async (code: string): Promise<string[]> => {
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
    let out: string
    try {
      out = execFileSync(
        process.execPath,
        ['lint', '--no-script', '--flavor=oxlint', '--format', 'json', 'a.ts'],
        { cwd: dir, encoding: 'utf8' }
      )
    } catch (e: any) {
      out = e.stdout
    }
    return JSON.parse(out).diagnostics.map((d: any) => d.message)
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
