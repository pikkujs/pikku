/**
 * One `pikku all` on a clean checkout is complete: a second run changes nothing.
 * The webhook worker and the webhook source routes are project source the run
 * writes itself, so what derives from them has to come after.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dirname
rmSync(join(here, '.pikku'), { recursive: true, force: true })
rmSync(join(here, 'src/scaffold'), { recursive: true, force: true })

const pikkuAll = () => {
  const run = spawnSync('pikku', ['all'], {
    cwd: here,
    encoding: 'utf8',
    shell: true,
  })
  if (run.status !== 0) {
    throw new Error(`pikku all failed\n${run.stdout}${run.stderr}`)
  }
  return new Map(
    readdirSync(join(here, '.pikku'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => !path.includes('/runs/'))
      .map((path) => [path, readFileSync(path, 'utf8')])
  )
}

const first = pikkuAll()
const second = pikkuAll()
const changed = [...new Set([...first.keys(), ...second.keys()])]
  .filter((path) => first.get(path) !== second.get(path))
  .sort()
if (changed.length) {
  console.error(`✗ a second run changed:\n  ${changed.join('\n  ')}`)
  process.exit(1)
}
console.log('✓ a second run changes nothing')
