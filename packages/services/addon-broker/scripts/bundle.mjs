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
const inventory = []
for (const [dependency, spec] of Object.entries(devDependencies)) {
  const alias = /^npm:(@pikku\/addon-[a-z0-9-]+)@(.+)$/.exec(spec)
  if (!alias && !Object.hasOwn(connectors, dependency)) continue
  const name = alias?.[1] ?? dependency
  const version = alias?.[2] ?? spec
  assert.ok(Object.hasOwn(connectors, name))
  const entry = import.meta.resolve(dependency)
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
  const id = alias ? dependency : name.slice('@pikku/'.length)
  assert.match(id, /^[a-z0-9-]+$/)
  assert.ok(
    !entryPoints[id] &&
      !inventory.some((item) => item.name === name && item.version === version)
  )
  inventory.push({ name, version, id })
  entryPoints[id] = fileURLToPath(entry)
  entryPoints[id + '.services'] = fileURLToPath(new URL('services.js', entry))

  const metadata = require(
    dependency + '/.pikku/function/pikku-functions-meta.gen.json'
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
await writeFile('dist/releases.json', JSON.stringify(inventory))
