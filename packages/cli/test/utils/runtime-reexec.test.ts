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
  'a pikku started on node becomes bun, so a signal to it reaches the CLI',
  {
    skip:
      existsSync(bin) && process.platform !== 'win32'
        ? false
        : 'not built, or no way to replace a process',
  },
  async () => {
    await writeFile(join(project, 'bunfig.toml'), 'preload = ["./pid.ts"]\n')
    await writeFile(
      join(project, 'pid.ts'),
      "console.log('PID>' + process.pid + '<')\n"
    )
    const { pid, stdout, stderr } = spawnSync('node', [bin, '--help'], {
      cwd: project,
      encoding: 'utf8',
    })
    assert.match(stdout, new RegExp(`PID>${pid}<`), stdout + stderr)
  }
)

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

test(
  'with PIKKU_ENV_FILE=0 no value of a .env file reaches the CLI',
  { skip: existsSync(bin) ? false : 'not built' },
  async () => {
    await writeFile(join(project, '.env'), 'FROM_FILE=yes\n')
    await writeFile(join(project, 'bunfig.toml'), 'preload = ["./show.ts"]\n')
    await writeFile(
      join(project, 'show.ts'),
      "process.on('exit', () => console.log('FILE>' + process.env.FROM_FILE + '<'))\n"
    )
    const shown = (command: string[], setting: string) => {
      const { stdout, stderr } = spawnSync(
        command[0]!,
        [...command.slice(1), bin, '--help'],
        {
          cwd: project,
          encoding: 'utf8',
          env: { ...process.env, PIKKU_ENV_FILE: setting },
        }
      )
      return /FILE>(.*)</.exec(stdout)?.[1] ?? stdout + stderr
    }
    assert.equal(shown(['node'], '1'), 'yes')
    assert.equal(shown(['node'], '0'), 'undefined')
    // A host that starts bun itself tells bun the same; the CLI adds nothing.
    assert.equal(shown(['bun', '--no-env-file'], '1'), 'yes')
    assert.equal(shown(['bun', '--no-env-file'], '0'), 'undefined')
  }
)
