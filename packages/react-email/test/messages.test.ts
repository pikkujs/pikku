import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, test } from 'bun:test'
import { fileURLToPath } from 'node:url'
import { compileMessages } from '../src/messages.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixture = join(here, 'fixtures/messages')
const scratch = mkdtempSync(join(here, '.messages-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

// a copy under test/ so `@inlang/paraglide-js` resolves from the package, as it does from a project
const project = (name: string) => {
  const root = join(scratch, name)
  cpSync(fixture, root, { recursive: true })
  return root
}

const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length))
    .sort()

describe('compileMessages', () => {
  test('compiles into src/paraglide by default and reports the locales', async () => {
    const root = project('default')
    const result = await compileMessages(root)
    assert.deepEqual(result, {
      outdir: join(root, 'src/paraglide'),
      locales: ['en'],
    })
    assert.match(
      readFileSync(join(root, 'src/paraglide/messages/greeting.js'), 'utf8'),
      /Hello/
    )
  })

  test('compiles into the folder it is given', async () => {
    const root = project('given')
    const outdir = join(root, 'elsewhere')
    const result = await compileMessages(root, outdir)
    assert.equal(result?.outdir, outdir)
    assert.ok(files(outdir).includes('/runtime.js'))
    assert.throws(() => readdirSync(join(root, 'src/paraglide')))
  })

  test('an edited message shows after compiling again', async () => {
    const root = project('edited')
    await compileMessages(root)
    writeFileSync(
      join(root, 'messages/en.json'),
      JSON.stringify({ greeting: 'Welcome {name}', farewell: 'Bye' })
    )
    await compileMessages(root)
    const out = join(root, 'src/paraglide/messages')
    assert.match(readFileSync(join(out, 'greeting.js'), 'utf8'), /Welcome/)
    assert.doesNotMatch(readFileSync(join(out, 'greeting.js'), 'utf8'), /Hello/)
    assert.ok(files(out).includes('/farewell.js'))
  })

  test('a project without project.inlang gives null', async () => {
    const root = mkdtempSync(join(tmpdir(), 'messages-none-'))
    try {
      assert.equal(await compileMessages(root), null)
      assert.throws(() => readdirSync(join(root, 'src')))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a missing @inlang/paraglide-js is an error that names it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'messages-missing-'))
    try {
      mkdirSync(join(root, 'project.inlang'))
      await assert.rejects(compileMessages(root), /@inlang\/paraglide-js/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('writes the same files as paraglide-js compile', async () => {
    const root = project('cli')
    const ours = join(root, 'ours')
    await compileMessages(root, ours)
    const theirs = join(root, 'theirs')
    const bin = join(
      dirname(Bun.resolveSync('@inlang/paraglide-js/package.json', here)),
      'bin/run.js'
    )
    const result = spawnSync(
      process.execPath,
      [
        bin,
        'compile',
        '--project',
        join(root, 'project.inlang'),
        '--outdir',
        theirs,
        '--strategy',
        'baseLocale',
        '--emit-ts-declarations',
      ],
      { encoding: 'utf8' }
    )
    assert.equal(result.status, 0, result.stderr)
    const expected = files(theirs).filter((file) => file !== '/README.md')
    assert.ok(expected.length > 0)
    assert.deepEqual(files(ours), expected)
  })
})
