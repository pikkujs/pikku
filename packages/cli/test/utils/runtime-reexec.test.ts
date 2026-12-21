import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const bin = join(import.meta.dirname, '../../dist/bin/pikku.js')

let project: string
beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), 'pikku-reexec-'))
})
afterEach(() => rm(project, { recursive: true, force: true }))

test(
  'a pikku started on node lets the pikku it starts hand over to bun too',
  { skip: existsSync(bin) ? false : 'not built' },
  async () => {
    // Runs inside the first pikku, as a script a command starts would. No env is
    // passed to `spawnSync`: that is what a plain child inherits.
    await writeFile(join(project, 'bunfig.toml'), 'preload = ["./nested.ts"]\n')
    await writeFile(
      join(project, 'nested.ts'),
      `import { spawnSync } from 'node:child_process'
if (!process.env.NESTED) {
  process.on('exit', () => {
    process.env.NESTED = '1'
    const { stdout, stderr } = spawnSync('node', [${JSON.stringify(bin)}, '--help'])
    console.log('NESTED>' + stdout + stderr)
  })
}
`
    )
    const { stdout, stderr } = spawnSync('node', [bin, '--help'], {
      cwd: project,
      encoding: 'utf8',
    })
    const output = stdout + stderr
    assert.match(output, /NESTED>[^]*Usage/, output)
    assert.doesNotMatch(output, /no bun was found/)
  }
)
