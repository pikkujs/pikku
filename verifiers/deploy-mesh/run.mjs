/**
 * Builds the app as one Cloudflare unit per function and runs the units as
 * separate processes, bound to each other as wrangler would bind them. Cloudflare
 * itself is stubbed: what is real is the built bundles and the call between them.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dirname
const pikku = join(here, '../../packages/cli/dist/bin/pikku.js')
const units = join(here, '.deploy/cloudflare/units')

for (const generated of ['.pikku', '.deploy', 'src/scaffold']) {
  rmSync(join(here, generated), { recursive: true, force: true })
}
for (const args of [['all'], ['deploy', 'plan', '--provider', 'cloudflare']]) {
  const run = spawnSync('node', [pikku, ...args], {
    cwd: here,
    encoding: 'utf8',
  })
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`)
}

const children = []
const serve = (unit, ...binding) => {
  const child = spawn(
    process.execPath,
    [
      '--preload',
      './cloudflare-stub.mjs',
      'worker.mjs',
      join(units, unit, 'bundle.js'),
      ...binding,
    ],
    { cwd: here, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  children.push(child)
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      const url = /URL (\S+)/.exec(String(chunk))?.[1]
      if (url) resolve(url)
    })
    child.once('exit', (code) => reject(new Error(`${unit} exited: ${code}`)))
  })
}

const post = async (url, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, text: await response.text() }
}

try {
  const wrangler = readFileSync(join(units, 'relay/wrangler.toml'), 'utf8')
  const binding = /binding = "(GREET)"/.exec(wrangler)?.[1]
  assert.ok(binding, 'the relay unit is not bound to the greet unit')

  const greet = await serve('greet')
  const relay = await serve('relay', binding, greet)

  const relayed = await post(`${relay}/relay`, { name: 'mesh' })
  assert.equal(relayed.status, 200, relayed.text)
  assert.deepEqual(JSON.parse(relayed.text), { greeting: 'Hello mesh' })
  console.log('✓ one unit calls another, and the call is accepted')

  const unsigned = await post(`${greet}/mesh/rpc/greet`, {
    data: { name: 'stranger' },
  })
  assert.equal(unsigned.status, 401, unsigned.text)
  console.log('✓ a call with no token is refused')
} finally {
  for (const child of children) child.kill()
}
process.exit(0)
