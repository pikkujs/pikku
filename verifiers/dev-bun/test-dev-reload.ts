/**
 * Verifier: a running `pikku dev` uses what changed without a restart, when a
 * function only imports it: a file a project compiler reads, and a helper.
 *
 * Fail-before: only source files were watched, and only the file that changed
 * was loaded again, so the function kept answering with what it had at startup.
 */

import { execFileSync, spawn } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const REPO_ROOT = join(process.cwd(), '..', '..')
const APP = join(REPO_ROOT, 'recipes', 'functions')
const PIKKU_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin', 'pikku.js')
const PORT = 4098
const URL = `http://localhost:${PORT}/dev-reload`

const file = (name: string) => join(APP, name)
const WORDS = file('dev-reload.words.json')
const HELPER = file('src/dev-reload.helper.ts')
const FILES = {
  [WORDS]: JSON.stringify({ word: 'one' }),
  [HELPER]: `export const mark = '!'\n`,
  [file('src/dev-reload.compiler.ts')]: `
import { pikkuCompiler } from '@pikku/core/compiler'

export const devReload = pikkuCompiler({
  title: 'Words from a file',
  phase: 'beforeInspection',
  reads: ['dev-reload.words.json'],
  func: async ({ files }, _, { emit }) => {
    const { word } = JSON.parse(await Bun.file(files.root + '/dev-reload.words.json').text())
    emit('words.gen.ts', 'export const word = ' + JSON.stringify(word) + '\\n')
  },
})
`,
  [file('src/functions/dev-reload.function.ts')]: `
import { pikkuSessionlessFunc } from '#pikku/function'
import { word } from '../../pikku/compilers/devReload.words.gen.js'
import { mark } from '../dev-reload.helper.js'

export const devReloadSay = pikkuSessionlessFunc<void, { said: string }>({
  func: async () => ({ said: word + mark }),
})
`,
  [file('src/wirings/dev-reload.wiring.ts')]: `
import { wireHTTP } from '#pikku/http'
import { devReloadSay } from '../functions/dev-reload.function.js'

wireHTTP({ auth: false, method: 'get', route: '/dev-reload', func: devReloadSay })
`,
}
const generate = () =>
  execFileSync('bun', [PIKKU_BIN], {
    cwd: APP,
    stdio: 'pipe',
    timeout: 120_000,
  })

async function until(said: string, ms: number) {
  const end = Date.now() + ms
  let last = 'no answer'
  while (Date.now() < end) {
    try {
      const res = await fetch(URL)
      last = `${res.status} ${await res.text()}`
      if (res.ok && JSON.parse(last.slice(4)).said === said) return
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Expected "${said}", last answer: ${last}`)
}

for (const path of Object.keys(FILES))
  if (existsSync(path)) throw new Error(`${path} is there already`)

let server: ReturnType<typeof spawn> | undefined
let output = ''
try {
  for (const [path, source] of Object.entries(FILES))
    writeFileSync(path, source)
  generate()
  server = spawn('bun', [PIKKU_BIN, 'dev', '--port', String(PORT)], {
    cwd: APP,
    stdio: 'pipe',
    env: {
      ...process.env,
      BETTER_AUTH_SECRET: 'ci-build-only-better-auth-secret-not-real',
    },
  })
  server.stdout?.on('data', (data) => (output += data))
  server.stderr?.on('data', (data) => (output += data))

  await until('one!', 90_000)
  // The first check of the project ends before the watcher is quiet.
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  writeFileSync(WORDS, JSON.stringify({ word: 'two' }))
  await until('two!', 60_000)
  console.log('  ✓ a file a compiler reads')
  writeFileSync(HELPER, `export const mark = '?'\n`)
  await until('two?', 30_000)
  console.log('  ✓ a helper')
} catch (error) {
  console.error(output.trim().split('\n').slice(-25).join('\n'))
  throw error
} finally {
  if (server && server.exitCode === null) {
    const closed = new Promise((resolve) => server!.once('close', resolve))
    server.kill('SIGTERM')
    await Promise.race([
      closed,
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ])
    if (server.exitCode === null) server.kill('SIGKILL')
  }
  for (const path of Object.keys(FILES)) rmSync(path, { force: true })
  generate()
}
