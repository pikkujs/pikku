import { spawnSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const PIKKU = join(here, '../../packages/cli/dist/bin/pikku.js')

const run = (cwd, command, args) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const unprovided = resolve(here, 'unprovided')

for (const dir of [resolve(here, 'addon'), here, unprovided]) {
  rmSync(join(dir, '.pikku'), { recursive: true, force: true })
  run(dir, 'node', [PIKKU, 'all'])
}
run(here, 'npx', ['tsc', '--noEmit'])
run(here, 'npx', ['tsx', 'src/start.ts'])
run(unprovided, 'npx', ['tsc', '--noEmit'])
run(unprovided, 'npx', ['tsx', 'src/start.ts'])
run(unprovided, 'npx', ['tsx', 'src/start.ts', '--without-factory'])
