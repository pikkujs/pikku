/**
 * One `pikku all` on a clean checkout is complete: a second run changes nothing.
 * The scaffold config makes the run create wirings of its own (public RPC, mesh
 * RPC, webhooks, a CLI channel) inside the main package, and their functions
 * must be in the RPC maps that same run writes.
 */
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PIKKU = join(resolve(here, '../..'), 'packages/cli/dist/bin/pikku.js')
const generatedDirs = ['.pikku', 'packages/tools/.pikku', 'packages/app/.pikku']
const generatedSources = [
  'packages/app/src/pikku',
  'packages/app/src/markers-cli-channel.gen.ts',
]

const clean = () => {
  for (const path of [...generatedDirs, ...generatedSources]) {
    rmSync(join(here, path), { recursive: true, force: true })
  }
}

const pikkuAll = () => {
  const run = spawnSync(
    'node',
    [PIKKU, 'all', '-c', 'pikku.scaffold.config.json'],
    { cwd: here, encoding: 'utf8' }
  )
  if (run.status !== 0) {
    throw new Error(`pikku all failed\n${run.stdout}${run.stderr}`)
  }
}

const readTree = (dir, files = new Map()) => {
  for (const entry of readdirSync(join(here, dir))) {
    const path = join(dir, entry)
    if (entry === 'runs') continue
    if (statSync(join(here, path)).isDirectory()) readTree(path, files)
    else files.set(path, readFileSync(join(here, path), 'utf8'))
  }
  return files
}

const snapshot = () =>
  new Map(generatedDirs.flatMap((dir) => [...readTree(dir)]))

try {
  clean()
  pikkuAll()
  const first = snapshot()
  const missing = []
  for (const dir of ['.pikku', 'packages/app/.pikku']) {
    const map = first.get(
      join(dir, 'rpc/pikku-rpc-wirings-map.internal.gen.d.ts')
    )
    for (const name of ['rpcCaller', 'meshRPCHandler', 'cliHelp']) {
      if (!map?.includes(`'${name}'`)) missing.push(`${dir}: ${name}`)
    }
  }

  pikkuAll()
  const second = snapshot()
  const changed = [...new Set([...first.keys(), ...second.keys()])]
    .filter((path) => first.get(path) !== second.get(path))
    .sort()

  if (missing.length || changed.length) {
    if (missing.length) {
      console.error(
        `✗ missing from the first run's RPC map:\n  ${missing.join('\n  ')}`
      )
    }
    if (changed.length) {
      console.error(`✗ a second run changed:\n  ${changed.join('\n  ')}`)
    }
    process.exitCode = 1
  } else {
    console.log('✓ the first run carries the functions it scaffolded')
    console.log('✓ a second run changes nothing')
  }
} finally {
  clean()
}
