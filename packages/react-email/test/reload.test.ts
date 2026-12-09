import assert from 'node:assert'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'pikku-reload-'))
const built = join(root, 'index.js')
const children: { kill: () => void }[] = []
after(() => {
  children.forEach((child) => child.kill())
  rmSync(root, { recursive: true, force: true })
})

let tick = 0
const publish = (source: string) => {
  writeFileSync(built, source)
  // distinct mtimes, whatever the clock's resolution
  const at = new Date(Date.now() + ++tick * 2000)
  utimesSync(built, at, at)
}
const emailsModule = (subject: string) =>
  `globalThis.__loads = (globalThis.__loads ?? 0) + 1
export const renderEmail = (ref) => ({ subject: ${JSON.stringify(subject)} + ref.name, loads: globalThis.__loads })\n`

/**
 * The dev render in a process of its own, the runtime the app runs in rather
 * than the test runner's: each line on stdin renders once.
 */
const app = () => {
  const script = join(root, 'run.mjs')
  writeFileSync(
    script,
    `import { createInterface } from 'node:readline'
import { reloadingRender } from ${JSON.stringify(join(here, '../src/dev.ts'))}
const render = reloadingRender(${JSON.stringify(built)})
for await (const line of createInterface({ input: process.stdin })) {
  try { console.log(JSON.stringify(await render({ name: line }))) }
  catch (error) { console.log(JSON.stringify({ error: String(error) })) }
}
`
  )
  const child = spawn(process.execPath, [script], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  children.push(child)
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  return async (name = 'welcome') => {
    child.stdin.write(name + '\n')
    return JSON.parse((await lines.next()).value) as Record<string, unknown>
  }
}

describe('the dev render', () => {
  test('shows an edit on the next send, and does not import an unchanged build again', async () => {
    publish(emailsModule('v1 '))
    const send = app()
    assert.deepEqual(await send(), { subject: 'v1 welcome', loads: 1 })
    assert.deepEqual(await send(), { subject: 'v1 welcome', loads: 1 })
    publish(emailsModule('v2 '))
    assert.deepEqual(await send(), { subject: 'v2 welcome', loads: 2 })
    assert.deepEqual(await send(), { subject: 'v2 welcome', loads: 2 })
  })

  test('keeps the last good build while a new one does not load', async () => {
    publish(emailsModule('good '))
    const send = app()
    assert.equal((await send()).subject, 'good welcome')
    publish('export const renderEmail = ( this is half written')
    assert.equal((await send()).subject, 'good welcome')
    publish(emailsModule('fixed '))
    assert.equal((await send()).subject, 'fixed welcome')
  })

  test('fails, and says so, when the first build does not load', async () => {
    publish('export const renderEmail = ( this is half written')
    const send = app()
    assert.match(String((await send()).error), /Error/)
  })
})
