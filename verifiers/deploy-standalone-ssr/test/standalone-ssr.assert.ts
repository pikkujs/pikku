import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, test } from 'node:test'

import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
  type Request as BrowserRequest,
} from '@playwright/test'

import { execCli } from '../../exec-cli.js'
import type * as React from 'react'

import { probeReact } from '../web/lib/react-probe.js'

const projectDir = fileURLToPath(new URL('..', import.meta.url))
const repoRoot = join(projectDir, '..', '..')
const pikkuBin = join(repoRoot, 'packages', 'cli', 'dist', 'bin', 'pikku.js')
const tscBin = join(repoRoot, 'node_modules', '.bin', 'tsc')
const appName = 'verifiers-deploy-standalone-ssr'
const unitDist = join(projectDir, '.deploy', 'standalone', `${appName}-dist`)

/** TanStack holds the whole document back from a user agent it takes for a bot. */
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36'
const REPORT = 'delayed-content-arrived'
const REQUEST_TIMEOUT_MS = 15_000

/**
 * Everything the build read from, moved out of the way while the binary runs, so
 * that it can only answer from what was compiled into it.
 */
const HIDING_PLACE = join(projectDir, '.tmp')
const HIDDEN = ['dist', '.deploy', 'node_modules'].map((name) => ({
  from: join(projectDir, name),
  to: join(HIDING_PLACE, name),
}))

const restoreHidden = () => {
  for (const { from, to } of HIDDEN) {
    if (!existsSync(to)) continue
    if (existsSync(from)) rmSync(to, { recursive: true, force: true })
    else renameSync(to, from)
  }
}

let runDir: string
let server: ChildProcess
let serverOutput = ''
let origin: string
let browser: Browser
const clientFiles = new Map<string, Buffer>()
let serverChunks: string[] = []

/** A test of the running binary, printing what the binary said when it fails. */
const onBinary = (name: string, fn: () => void | Promise<void>) =>
  void test(name, async () => {
    try {
      await fn()
    } catch (error) {
      console.error(`output of the binary:\n${serverOutput}`)
      throw error
    }
  })

/** Every path into the repository a file spells, with the key it sits under. */
const repoPaths = (content: Buffer) => {
  const found: { path: string; key?: string }[] = []
  for (
    let at = content.indexOf(repoRoot);
    at !== -1;
    at = content.indexOf(repoRoot, at + 1)
  ) {
    const before = content.subarray(Math.max(0, at - 40), at).toString('latin1')
    const after = content.subarray(at, at + 1024).toString('latin1')
    found.push({
      path: after.match(/^[^"'`\n\0]*?\.[jt]sx?/)?.[0] ?? after.slice(0, 200),
      key: before.match(/(\w+):\s*["'`]$/)?.[1],
    })
  }
  return found
}

/**
 * The paths the build's own JavaScript spells as build metadata, which nothing
 * opens. Read while the binary runs, so from where the build output is hidden.
 */
const metadataRepoPaths = () =>
  new Set(
    ['dist', '.deploy']
      .flatMap((name) => walk(join(HIDING_PLACE, name)))
      .filter((file) => file.endsWith('.js'))
      .flatMap((file) => repoPaths(readFileSync(file)))
      .filter(({ key }) => key === 'filePath' || key === 'sourceFile')
      .map(({ path }) => path)
  )

const reactBuild = (name: string): typeof React => {
  const require = createRequire(join(projectDir, 'package.json'))
  const root = dirname(require.resolve('react/package.json'))
  return require(join(root, 'cjs', `react.${name}.js`))
}

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

const run = (command: string, timeout: number) => {
  const env = { ...process.env }
  delete env.NODE_ENV
  delete env.VITE_API_URL
  return execCli(command, { cwd: projectDir, env, timeout })
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      if (!address || typeof address === 'string') {
        reject(new Error('could not allocate a port'))
        return
      }
      probe.close(() => resolve(address.port))
    })
  })

const startBinary = async () => {
  const port = await freePort()
  server = spawn(join(runDir, appName), [], {
    cwd: runDir,
    env: {
      PATH: '/usr/bin:/bin',
      HOME: runDir,
      PORT: String(port),
      HOST: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`the binary never got ready:\n${serverOutput}`)),
      20_000
    )
    const read = (chunk: Buffer) => {
      serverOutput += chunk.toString()
      if (serverOutput.includes('pikku: ready on ')) {
        clearTimeout(timer)
        resolve()
      }
    }
    server.stdout!.on('data', read)
    server.stderr!.on('data', read)
    server.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`the binary exited with ${code}:\n${serverOutput}`))
    })
  })
  origin = `http://127.0.0.1:${port}`
}

const stopBinary = async () => {
  if (server?.exitCode !== null || server.signalCode !== null) return
  const exited = once(server, 'exit')
  server.kill('SIGTERM')
  const hard = setTimeout(() => server.kill('SIGKILL'), 5_000)
  await exited
  clearTimeout(hard)
}

const get = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers)
  if (!headers.has('user-agent')) headers.set('user-agent', USER_AGENT)
  return fetch(`${origin}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...init,
    headers,
  })
}

/** The page's HTML without the comments React puts between adjacent text. */
const html = async (response: Response) =>
  (await response.text()).replaceAll('<!-- -->', '')

const textOf = (body: string, testId: string) =>
  body.match(new RegExp(`data-testid="${testId}"[^>]*>([^<]*)<`))?.[1]

const serverFnUrls = async (): Promise<{
  read: string
  remember: string
  form: string
}> => {
  const raw = textOf(await html(await get('/')), 'urls')
  assert.ok(raw, 'the home page renders the server function URLs')
  return JSON.parse(raw.replaceAll('&quot;', '"'))
}

before(
  async () => {
    restoreHidden()
    for (const path of [
      'dist',
      '.deploy',
      '.pikku',
      'src/scaffold',
      'web/routeTree.gen.ts',
      'web/lib/env.gen.ts',
      'web/lib/rpc.gen.ts',
    ]) {
      rmSync(join(projectDir, path), { recursive: true, force: true })
    }
    run(`node ${pikkuBin} all`, 120_000)
    run('node_modules/.bin/vite build', 150_000)
    run(`${tscBin} --noEmit -p tsconfig.json`, 120_000)
    run(
      `node ${pikkuBin} deploy apply --provider standalone --runtime bun`,
      240_000
    )

    const clientDir = join(projectDir, 'dist', 'client')
    for (const path of walk(clientDir)) {
      clientFiles.set(`/${relative(clientDir, path)}`, readFileSync(path))
    }
    serverChunks = readdirSync(join(projectDir, 'dist', 'server', 'assets'))

    assert.deepEqual(probeReact(reactBuild('development')), {
      ownerStack: true,
      frozenElements: true,
    })
    assert.deepEqual(probeReact(reactBuild('production')), {
      ownerStack: false,
      frozenElements: false,
    })

    runDir = mkdtempSync(join(tmpdir(), 'pikku-standalone-ssr-'))
    copyFileSync(join(unitDist, appName), join(runDir, appName))
    mkdirSync(HIDING_PLACE, { recursive: true })
    for (const { from, to } of HIDDEN) renameSync(from, to)
    await startBinary()
    browser = await chromium.launch({ timeout: 30_000 })
  },
  { timeout: 360_000 }
)

const cleanUp = () => {
  server?.kill('SIGKILL')
  restoreHidden()
  if (runDir) rmSync(runDir, { recursive: true, force: true })
}
process.on('exit', cleanUp)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => process.exit(1))
}

after(async () => {
  await browser?.close()
  await stopBinary()
  cleanUp()
})

describe('the binary on its own', { timeout: 60_000 }, () => {
  onBinary('runs from a directory holding nothing but itself', () => {
    assert.deepEqual(readdirSync(runDir), [appName])
    for (const { from } of HIDDEN) assert.equal(existsSync(from), false, from)
  })

  onBinary('spells repository paths only as build metadata', () => {
    // Bun's AOT table repeats the bundle's string literals back to back with no
    // key, so a path is judged by what the build says it is, not its neighbours.
    const metadata = metadataRepoPaths()
    assert.ok(metadata.size > 0, 'the build spells no metadata paths')
    const spelled = repoPaths(readFileSync(join(runDir, appName)))
    assert.deepEqual(
      spelled.map(({ path }) => path).filter((path) => !metadata.has(path)),
      []
    )
  })

  onBinary('renders the document with its loader data', async () => {
    const response = await get('/')
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type')!, /^text\/html/)
    const body = await html(response)
    assert.match(body, /<h1>Standalone SSR<\/h1>/)
    assert.equal(textOf(body, 'visitor'), 'visitor:anonymous')
  })

  onBinary('hands the request cookies to the render', async () => {
    const body = await html(
      await get('/', { headers: { cookie: 'visitor=grace; theme=dark' } })
    )
    assert.equal(textOf(body, 'visitor'), 'visitor:grace')
    assert.equal(textOf(body, 'theme'), 'theme:dark')
  })

  onBinary(
    'calls GET and POST server functions during the render, keeping every Set-Cookie',
    async () => {
      const response = await get('/')
      assert.deepEqual(response.headers.getSetCookie().sort(), [
        'rendered-too=also-on-server; Path=/',
        'rendered=on-server; Path=/',
      ])
      const body = await html(response)
      assert.equal(textOf(body, 'ssr-get'), 'ssr-get:GET')
      assert.equal(textOf(body, 'ssr-post'), 'ssr-post:true')
    }
  )

  onBinary(
    'keeps what an unexpected backend error says to itself',
    async () => {
      const response = await fetch(`${origin}/api/rpc/explode`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ data: null }),
        signal: AbortSignal.timeout(10_000),
      })

      assert.equal(response.status, 500)
      assert.doesNotMatch(
        await response.text(),
        /internal-detail|\bat \w|\.ts:\d/
      )
    }
  )

  onBinary('renders with the production build of React', async () => {
    const probe = textOf(await html(await get('/')), 'react-build')
    assert.deepEqual(JSON.parse(probe!.replaceAll('&quot;', '"')), {
      ownerStack: false,
      frozenElements: false,
    })
  })

  onBinary(
    'lets a loader call the pikku API on its own origin, as the visitor',
    async () => {
      const response = await get('/api-loader', {
        headers: { cookie: 'visitor=grace' },
      })
      assert.equal(response.status, 200)
      const body = await html(response)
      assert.equal(textOf(body, 'greeting'), 'Hello loader from the pikku API')
      assert.equal(textOf(body, 'api-visitor'), 'api-visitor:grace')
    }
  )

  onBinary(
    'streams the shell well before a deferred boundary resolves',
    async () => {
      const started = performance.now()
      const response = await get('/streaming')
      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      const chunks: Array<{ at: number; text: string }> = []
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        chunks.push({
          at: performance.now() - started,
          text: decoder.decode(value, { stream: true }),
        })
      }
      const arrival = (marker: string) => {
        let seen = ''
        for (const chunk of chunks) {
          seen += chunk.text
          if (seen.includes(marker)) return { at: chunk.at, seen }
        }
        assert.fail(`"${marker}" never arrived:\n${seen}`)
      }
      const shell = arrival('waiting for report')
      const report = arrival(REPORT)
      assert.match(shell.seen, /streaming shell/)
      assert.doesNotMatch(shell.seen, new RegExp(REPORT))
      const timing = `shell at ${shell.at.toFixed(0)}ms, report at ${report.at.toFixed(0)}ms`
      assert.ok(report.at - shell.at > 1_000, timing)
      console.log(`  streaming: ${timing}, ${chunks.length} chunks`)
    }
  )

  onBinary(
    'keeps a streamed response open while a boundary stays quiet',
    async () => {
      const response = await get('/patient', {
        signal: AbortSignal.timeout(30_000),
      })
      assert.match(await response.text(), /late-content-arrived/)
    }
  )

  onBinary('answers a redirect thrown by a route', async () => {
    const response = await get('/moved')
    assert.equal(response.status, 307)
    assert.equal(response.headers.get('location'), '/chunked')
  })

  onBinary(
    'answers 404 for a loader that finds nothing, and for a path no route has',
    async () => {
      const missing = await get('/missing')
      assert.equal(missing.status, 404)
      assert.equal(
        textOf(await html(missing), 'missing'),
        'that record is gone'
      )
      const unknown = await get('/no/such/page')
      assert.equal(unknown.status, 404)
      assert.equal(textOf(await html(unknown), 'not-found'), 'no such page')
    }
  )

  onBinary(
    'answers 500 with the error boundary when a loader throws',
    async () => {
      const response = await get('/broken')
      assert.equal(response.status, 500)
      assert.equal(textOf(await html(response), 'broken'), 'something broke')
    }
  )

  onBinary(
    'loads a server chunk that is only reached by a dynamic import',
    async () => {
      assert.ok(
        serverChunks.some((name) => name.startsWith('lazy-server-')),
        `the build no longer splits the dynamic import out: ${serverChunks.join()}`
      )
      const response = await get('/chunked')
      assert.equal(response.status, 200)
      assert.equal(
        textOf(await html(response), 'lazy-server'),
        'loaded by dynamic import'
      )
    }
  )

  onBinary(
    'serves every built client file, byte for byte and with its type',
    async () => {
      const types: Record<string, RegExp> = {
        js: /javascript/,
        css: /^text\/css/,
        txt: /^text\/plain/,
      }
      assert.ok(clientFiles.size > 3)
      for (const [path, bytes] of clientFiles) {
        const response = await get(path)
        assert.equal(response.status, 200, path)
        assert.match(
          response.headers.get('content-type') ?? '',
          types[path.split('.').pop()!]!,
          path
        )
        assert.ok(bytes.equals(Buffer.from(await response.arrayBuffer())), path)
      }
      const body = await html(await get('/'))
      const referenced = body.match(/\/assets\/[\w.-]+\.(js|css)/g) ?? []
      assert.ok(referenced.some((path) => path.endsWith('.css')))
      assert.ok(referenced.some((path) => path.endsWith('.js')))
      for (const path of referenced) assert.ok(clientFiles.has(path), path)
    }
  )

  onBinary(
    'takes a form posted to a server function, and sets its cookie',
    async () => {
      const { form } = await serverFnUrls()
      const response = await get(form, {
        method: 'POST',
        headers: { origin, 'sec-fetch-site': 'same-origin' },
        body: new URLSearchParams({ name: 'linus' }),
      })
      assert.equal(response.status, 200)
      assert.equal(await response.text(), 'form stored linus')
      assert.deepEqual(response.headers.getSetCookie(), [
        'visitor=linus; Path=/',
      ])
    }
  )

  onBinary('refuses a server function posted from another site', async () => {
    const { form } = await serverFnUrls()
    const response = await get(form, {
      method: 'POST',
      headers: {
        origin: 'https://elsewhere.example',
        'sec-fetch-site': 'cross-site',
      },
      body: new URLSearchParams({ name: 'mallory' }),
    })
    assert.equal(response.status, 403)
    assert.deepEqual(response.headers.getSetCookie(), [])
  })
})

describe('a browser on the binary', { timeout: 90_000 }, () => {
  let context: BrowserContext
  let page: Page
  const requests: BrowserRequest[] = []
  const errors: string[] = []

  const text = (testId: string) => page.getByTestId(testId).textContent()

  const waitForText = (testId: string, expected: string) =>
    page.waitForFunction(
      ([id, wanted]) =>
        document
          .querySelector(`[data-testid="${id}"]`)
          ?.textContent?.includes(wanted!),
      [testId, expected],
      { timeout: 10_000 }
    )

  const pathsOf = (from: number) =>
    requests.slice(from).map((request) => new URL(request.url()).pathname)

  const hydrate = async () => {
    await page.goto(origin)
    await waitForText('hydrated', 'hydrated')
  }

  before(async () => {
    context = await browser.newContext({ userAgent: USER_AGENT })
    page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('request', (request) => requests.push(request))
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
  })

  after(async () => {
    await context?.close()
  })

  onBinary('hydrates the server-rendered page without complaint', async () => {
    await hydrate()
    await page.getByTestId('count').click()
    await waitForText('count', 'count:1')
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.body).color),
      'rgb(12, 34, 56)'
    )
    assert.deepEqual(errors, [])
  })

  onBinary(
    'calls a GET and a POST server function over HTTP, cookies both ways',
    async () => {
      await context.clearCookies()
      await hydrate()
      const { read, remember } = await serverFnUrls()
      const from = requests.length

      await page.getByTestId('post').click()
      await waitForText('result', '"stored":"ada"')
      assert.match((await text('result'))!, /"method":"POST"/)
      const cookies = await context.cookies()
      assert.equal(cookies.find((c) => c.name === 'visitor')?.value, 'ada')
      assert.equal(cookies.find((c) => c.name === 'seen')?.httpOnly, true)

      await page.getByTestId('get').click()
      await waitForText('result', '"visitor":"ada"')
      assert.match((await text('result'))!, /"method":"GET"/)

      const calls = requests
        .slice(from)
        .filter((r) => new URL(r.url()).pathname.startsWith('/_serverFn/'))
        .map((r) => ({
          method: r.method(),
          path: new URL(r.url()).pathname,
          marked: r.headers()['x-tsr-serverfn'],
        }))
      assert.deepEqual(calls, [
        { method: 'POST', path: remember, marked: 'true' },
        { method: 'GET', path: read, marked: 'true' },
      ])

      await page.reload()
      assert.equal(await text('visitor'), 'visitor:ada')
      assert.deepEqual(errors, [])
    }
  )

  onBinary('rejects the call when a server function throws', async () => {
    await hydrate()
    errors.length = 0
    await page.getByTestId('explode').click()
    await waitForText('result', 'the server function refused')
    errors.length = 0
  })

  onBinary(
    'receives a streamed server function response piece by piece',
    async () => {
      await hydrate()
      await page.getByTestId('ticks').click()
      await waitForText('result', 'tick-two;')
      const ticks = [...(await text('result'))!.matchAll(/tick-\w+;@(\d+)/g)]
      assert.equal(ticks.length, 2, (await text('result'))!)
      assert.ok(
        Number(ticks[1]![1]) - Number(ticks[0]![1]) > 1_000,
        (await text('result'))!
      )
    }
  )

  onBinary(
    'navigates on the client, fetching route chunks and calling the API',
    async () => {
      await context.clearCookies()
      await hydrate()
      await page.evaluate(() => ((window as any).sameDocument = true))

      let from = requests.length
      await page.getByTestId('to-api').click()
      await waitForText('greeting', 'Hello loader from the pikku API')
      assert.ok(
        pathsOf(from).includes('/api/rpc/getGreeting'),
        pathsOf(from).join()
      )
      assert.ok(
        pathsOf(from).some((path) => path.startsWith('/assets/api-loader-')),
        pathsOf(from).join()
      )

      from = requests.length
      await page.getByTestId('to-chunked').click()
      await waitForText('lazy-server', 'loaded by dynamic import')
      assert.ok(
        pathsOf(from).some((path) => path.startsWith('/assets/chunked-')),
        pathsOf(from).join()
      )

      from = requests.length
      await page.getByTestId('import').click()
      await waitForText('lazy-client', 'client chunk imported')
      assert.ok(
        pathsOf(from).some((path) => path.startsWith('/assets/lazy-client-')),
        pathsOf(from).join()
      )

      await page.getByTestId('to-streaming').click()
      await waitForText('fallback', 'waiting for report')
      await waitForText('report', REPORT)

      // The redirect can show cached /chunked data while its loader refetches.
      // Let that response finish before the next test replaces the document.
      const [reload] = await Promise.all([
        page.waitForResponse('**/_serverFn/**'),
        page.getByTestId('to-moved').click(),
      ])
      assert.equal(reload.ok(), true)
      assert.equal(await reload.finished(), null)
      await waitForText('lazy-server', 'loaded by dynamic import')
      assert.equal(new URL(page.url()).pathname, '/chunked')

      assert.equal(
        await page.evaluate(() => (window as any).sameDocument),
        true,
        'a navigation reloaded the document'
      )
      assert.deepEqual(errors, [])
    }
  )

  onBinary(
    'shows the fallback of a streamed page, then fills it in and hydrates',
    async () => {
      await page.goto(`${origin}/streaming`, { waitUntil: 'commit' })
      await waitForText('fallback', 'waiting for report')
      await waitForText('report', REPORT)
      await page.getByTestId('to-home').click()
      await waitForText('hydrated', 'hydrated')
      assert.deepEqual(errors, [])
    }
  )
})
