import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const { devDependencies } = require('../package.json')
const connectors = Object.fromEntries(
  Object.entries(devDependencies).filter(([name]) =>
    name.startsWith('@pikku/addon-')
  )
)

// Bundle both public functions and the published Pikku service factories.
// A module-local fetch keeps normal host requests completely independent.
const entryPoints = {}
await mkdir('dist/connectors', { recursive: true })
for (const [name, version] of Object.entries(connectors)) {
  const entry = import.meta.resolve(name)
  const manifest = JSON.parse(
    await readFile(new URL('../../package.json', entry), 'utf8')
  )
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version, name)
  for (const key of [
    'dependencies',
    'optionalDependencies',
    'peerDependencies',
  ]) {
    for (const dep of Object.keys(manifest[key] ?? {}))
      assert.ok(
        ['@pikku/core', 'zod'].includes(dep),
        name + ' depends on ' + dep
      )
  }
  const id = name.slice('@pikku/'.length)
  entryPoints[id] = fileURLToPath(entry)
  entryPoints[id + '.services'] = fileURLToPath(new URL('services.js', entry))

  const metadata = require(
    name + '/.pikku/function/pikku-functions-meta.gen.json'
  )
  const actions = {}
  for (const [operation, info] of Object.entries(metadata)) {
    const services = info.services?.services
    if (
      info.funcWrapper === 'pikkuSessionlessFunc' &&
      info.sessionless &&
      services?.length === 1
    )
      actions[operation] = services[0]
  }
  await writeFile('dist/connectors/' + id + '.json', JSON.stringify(actions))
}
await build({
  entryPoints,
  bundle: true,
  splitting: true,
  platform: 'node',
  format: 'esm',
  outdir: 'dist/connectors',
  external: ['@pikku/core', 'zod'],
  banner: { js: "import { brokerFetch as fetch } from '../transport.js'" },
})
await writeFile('dist/connectors.json', JSON.stringify(connectors))
