import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { connectors } from '../dist/index.js'

// A host that bundles the broker (as `pikku deploy` does for a server unit)
// ships one file. Nothing may still be resolved next to the package at runtime:
// neither the catalogue nor a connector's code and action list.
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const entry = `
import { connectors } from ${JSON.stringify(dist + 'index.js')}
import { loadConnector } from ${JSON.stringify(dist + 'catalogue.js')}
const functions = await loadConnector('@pikku/addon-google-sheets')
console.log(JSON.stringify({
  connectors: connectors.length,
  functions: functions.size,
  valuesGet: functions.has('valuesGet'),
}))
`

const bundlers = {
  esbuild: async (input: string, output: string) => {
    await build({
      entryPoints: [input],
      outfile: output,
      bundle: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
    })
  },
  bun: async (input: string, output: string) => {
    const result = await Bun.build({
      entrypoints: [input],
      outdir: join(output, '..'),
      naming: 'bundle.mjs',
      target: 'node',
      format: 'esm',
    })
    assert.ok(result.success, result.logs.map(String).join('\n'))
  },
}

for (const [name, bundle] of Object.entries(bundlers)) {
  // A bundle and two cold starts: more than the default 5s when CI runs suites side by side.
  test(
    `a host bundled with ${name} loads the catalogue and a connector`,
    { timeout: 60_000 },
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'pikku-broker-bundle-'))
      try {
        const input = join(dir, 'entry.mjs')
        const output = join(dir, 'out', 'bundle.mjs')
        await writeFile(input, entry)
        await bundle(input, output)
        // Run it the way it is deployed (bun) and with node.
        for (const runtime of [process.execPath, 'node']) {
          const run = spawnSync(runtime, [output], {
            cwd: dir,
            encoding: 'utf8',
          })
          assert.equal(run.status, 0, `${runtime}: ${run.stderr}`)
          const loaded = JSON.parse(run.stdout)
          assert.equal(loaded.connectors, connectors.length)
          assert.ok(loaded.connectors > 0)
          assert.ok(loaded.functions > 0)
          assert.equal(loaded.valuesGet, true)
        }
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
}
