import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

const workflow = readFileSync(
  join(
    import.meta.dirname,
    '../../../../../.github/workflows/pikku-checks.yml'
  ),
  'utf8'
)

/** The script of the step that packs what the later jobs unpack. */
const packScript = () => {
  const step = workflow.split('- name: Pack what git does not track\n')[1]!
  const body = step.split('run: |\n')[1]!.split(/^ {6}- /m)[0]!
  return body.replace(/^ {10}/gm, '')
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pikku-checks-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (file: string) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'x')
}

test('the later jobs get generated migrations and a PGlite folder that opens', () => {
  const repo = join(dir, 'repo')
  const temp = join(dir, 'temp')
  const unpacked = join(dir, 'unpacked')
  for (const path of [repo, temp, unpacked]) mkdirSync(path)

  writeFileSync(
    join(repo, '.gitignore'),
    'node_modules\n.pikku\n.pikku-runtime\n'
  )
  write(join(repo, 'src/tracked.ts'))
  execFileSync('git', ['init', '-q'], { cwd: repo })
  execFileSync('git', ['add', '.'], { cwd: repo })
  write(join(repo, '.pikku/meta.gen.json'))
  write(join(repo, '-odd "name"\ttab.txt'))
  write(join(repo, 'db/postgres/0001-auth.sql'))
  write(join(repo, '.pikku-runtime/pglite/PG_VERSION'))
  mkdirSync(join(repo, '.pikku-runtime/pglite/pg_notify'))
  write(join(repo, 'node_modules/left/index.js'))
  mkdirSync(join(repo, 'packages/app/node_modules/empty'), { recursive: true })

  execFileSync('bash', ['-eo', 'pipefail', '-c', packScript()], {
    cwd: repo,
    env: { ...process.env, RUNNER_TEMP: temp },
  })
  execFileSync('tar', ['-xzf', join(temp, 'prepared.tar.gz'), '-C', unpacked])

  const has = (path: string) => existsSync(join(unpacked, path))
  assert.ok(has('.pikku/meta.gen.json'))
  assert.ok(has('-odd "name"\ttab.txt'))
  assert.ok(has('db/postgres/0001-auth.sql'))
  assert.ok(has('.pikku-runtime/pglite/PG_VERSION'))
  assert.ok(has('.pikku-runtime/pglite/pg_notify'))
  assert.ok(!has('src/tracked.ts'))
  assert.ok(!has('node_modules'))
  assert.ok(!has('packages/app/node_modules'))
})
