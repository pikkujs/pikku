/**
 * Verifier: `pikku dev` serves generated mock answers, and nothing else does.
 *
 * 1. The inspector records `throws` (with the addError status and message) and
 *    the declared `errors` in the verbose function meta, and every one of those
 *    names resolves to a registered status.
 * 2. `GET|POST /mock/<function>` answers each scenario, the generated answers
 *    validate against the function's output schema, a seed makes them
 *    repeatable, a `.mocks` file of the same name replaces the generated one,
 *    `delay` waits and is validated, and an unknown scenario lists the others.
 * 3. A production process and `pikku serve` do not mount the route.
 * 4. `GET /mock` lists the mockable functions with their scenarios, and a
 *    frame remembers the rpc names it called (`seen`).
 * 5. A frame: `PUT /mock/frames/<frame>` sets a situation, and `POST
 *    /rpc/<function>` with `x-pikku-frame` is answered by the generator for the
 *    functions it names and for `mock: true` ones, before auth and the real
 *    function. An addon function (`ns:fn`) is listed, accepted by PUT, answered
 *    and recorded in `seen` the same way, and so is a remote addon's function
 *    (`wireRemoteAddon`), from the contract in its SDK: a framed call it names is
 *    answered here and never forwarded, others reach the addon's host, and
 *    `pikku serve` and production always forward. Other calls run for real, two frames differ, the routes pass a
 *    cross-origin preflight, they are absent under `pikku serve` and in
 *    production, and a frame expires.
 *
 * 6. A function that needs a session and a permission is answered in a frame
 *    without either (unframed it is a 401), its 401 and 403 scenarios are
 *    listed and answered, an error class built by a factory arrow is listed,
 *    and a frame situation and the middleware survive a hot reload.
 * 7. The same answers for a call through the function's own HTTP route
 *    (`GET /projects/:key/card`, `POST /projects/get`), the way the generated
 *    react-query hooks call it: answered from the situation (status, delay,
 *    echoed path param and body, `seen`, CORS), an unframed call and a function
 *    the situation does not name run for real, and an unexposed function, a
 *    `returnsJSON: false` route are never mocked. A project route
 *    that references an addon function (`ref('ext:goodbye')`, the way Studio
 *    wires `studio:account`) is answered under `ns:fn`.
 * 9. After one real call, the generated scenarios are built from that answer
 *    (many keeps `source` and the booleans, ids stay distinct), the catalog
 *    says `sample`, and before any real call they are generated.
 * 8. The generated fetch client type-checks, and sends the frame header only
 *    for a window name the server accepts.
 *
 * Fail-before: without `registerMockEndpoint` every /mock request is a 404.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import * as assert from 'node:assert'
import ts from 'typescript'
import Ajv from 'ajv'
import Ajv2020 from 'ajv/dist/2020.js'
import { pikkuState } from '@pikku/core/state'
import './src/errors.js'

const root = process.cwd()
const CLI = join(root, '../../packages/cli/dist/bin/pikku.js')
const pikkuDir = join(root, '.pikku')
const readJson = (...path: string[]) =>
  JSON.parse(readFileSync(join(pikkuDir, ...path), 'utf8'))

const meta: Record<string, any> = readJson(
  'function',
  'pikku-functions-meta-verbose.gen.json'
)

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })

const boot = async (
  command: 'dev' | 'serve',
  env: NodeJS.ProcessEnv = {}
): Promise<{ origin: string; stop: () => void; output: () => string }> => {
  const port = await freePort()
  const proc: ChildProcess = spawn(
    'node',
    [CLI, command, '--port', String(port)],
    {
      cwd: root,
      env: {
        ...process.env,
        BETTER_AUTH_SECRET: 'ci-build-only-better-auth-secret-not-real',
        ...env,
      },
      stdio: 'pipe',
      detached: true,
    }
  )
  let output = ''
  proc.stdout?.on('data', (d) => (output += d))
  proc.stderr?.on('data', (d) => (output += d))
  const origin = `http://127.0.0.1:${port}`
  const stop = () => {
    try {
      process.kill(-proc.pid!, 'SIGTERM')
    } catch {}
  }
  for (let i = 0; i < 240; i++) {
    try {
      await fetch(`${origin}/projects`)
      return { origin, stop, output: () => output }
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  stop()
  throw new Error(
    `pikku ${command} never answered on ${port}:\n${output.slice(-1500)}`
  )
}

test('every declared or thrown error resolves to a registered status', () => {
  const registered = new Map<string, number>()
  for (const [ErrorClass, details] of pikkuState(null, 'misc', 'errors'))
    registered.set(ErrorClass.name, details.status)
  const names = new Set<string>()
  for (const fn of Object.values(meta)) {
    for (const name of fn.errors ?? []) names.add(name)
    for (const thrown of fn.throws ?? []) names.add(thrown.name)
  }
  assert.ok(
    names.size >= 2,
    `expected declared and thrown errors, got ${[...names]}`
  )
  for (const name of names)
    assert.ok(registered.has(name), `${name} has no addError registration`)
})

test('the inspector records what the body throws and what is declared', () => {
  assert.deepStrictEqual(meta.getProject.throws, [
    { name: 'ProjectNotFound', status: 404, message: 'No such project' },
  ])
  assert.deepStrictEqual(meta.getProject.errors, ['ProjectLocked'])
  assert.strictEqual(meta.listProjects.throws, undefined)
})

test('pikku dev serves generated, seeded, delayed and overridden answers', async () => {
  const ajv07 = new Ajv({ strict: false, validateFormats: false })
  const ajv2020 = new Ajv2020({ strict: false, validateFormats: false })
  const dev = await boot('dev')
  try {
    const get = async (fn: string, query = '', input?: unknown) => {
      const response = await fetch(`${dev.origin}/mock/${fn}${query}`, {
        method: input === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: input === undefined ? undefined : JSON.stringify(input),
      })
      return { status: response.status, body: (await response.json()) as any }
    }
    const validate = (fn: string, body: unknown) => {
      const schema = readJson(
        'schemas',
        'schemas',
        `${meta[fn].outputSchemaName}.schema.json`
      )
      const ajv = String(schema.$schema).includes('draft-07') ? ajv07 : ajv2020
      assert.ok(
        ajv.validate(schema, body),
        `${fn}: ${ajv.errorsText()} in ${JSON.stringify(body)}`
      )
    }

    for (const scenario of ['healthy', 'empty', 'many']) {
      for (const fn of ['getProject', 'listProjects']) {
        const answer = await get(
          fn,
          `?scenario=${scenario}`,
          fn === 'getProject' ? { key: 'k' } : undefined
        )
        if (fn === 'listProjects' && scenario === 'healthy') {
          assert.deepStrictEqual(answer.body, {
            rows: [{ key: 'mine', name: 'From a file' }],
            total: 1,
          })
          continue
        }
        assert.strictEqual(answer.status, 200, `${fn} ${scenario}`)
        validate(fn, answer.body)
        if (fn === 'listProjects')
          assert.strictEqual(
            answer.body.rows.length,
            scenario === 'many' ? 50 : 0
          )
      }
    }

    const missing = await get('getProject', '?scenario=ProjectNotFound', {
      key: 'k',
    })
    assert.deepStrictEqual(
      [missing.status, missing.body],
      [404, { name: 'ProjectNotFound', message: 'No such project' }]
    )
    assert.strictEqual(
      (await get('getProject', '?scenario=ProjectLocked', { key: 'k' })).status,
      423
    )
    assert.strictEqual(
      (await get('getProject', '?scenario=error', { key: 'k' })).status,
      500
    )
    const locked = await get('getProject', '?scenario=locked', { key: 'k' })
    assert.deepStrictEqual(
      [locked.status, locked.body.message],
      [423, 'Locked by a file']
    )

    const echoed = await get('getProject', '', { key: 'acme' })
    assert.strictEqual(echoed.body.key, 'acme')
    const a = await get('getProject', '?seed=5', { key: 'k' })
    const b = await get('getProject', '?seed=5', { key: 'k' })
    const c = await get('getProject', '?seed=6', { key: 'k' })
    assert.deepStrictEqual(a.body, b.body)
    assert.notDeepStrictEqual(a.body, c.body)

    const started = Date.now()
    const slow = await get(
      'getProject',
      '?scenario=ProjectNotFound&delay=700',
      { key: 'k' }
    )
    assert.strictEqual(slow.status, 404)
    assert.ok(Date.now() - started >= 650, 'delay did not wait')
    for (const bad of ['delay=-1', 'delay=abc', 'delay=60001', 'seed=x'])
      assert.strictEqual(
        (await get('getProject', `?${bad}`, { key: 'k' })).status,
        400,
        bad
      )

    const unknown = await get('getProject', '?scenario=nope', { key: 'k' })
    assert.strictEqual(unknown.status, 404)
    for (const name of [
      'healthy',
      'empty',
      'many',
      'ProjectNotFound',
      'ProjectLocked',
      'locked',
    ])
      assert.ok(unknown.body.message.includes(name), unknown.body.message)
    assert.strictEqual((await get('ghost')).status, 404)
  } finally {
    dev.stop()
  }
})

test('a production process mounts no mock route', async () => {
  const dev = await boot('dev', { NODE_ENV: 'production' })
  try {
    const response = await fetch(`${dev.origin}/mock/listProjects`)
    assert.strictEqual(response.status, 404)
    assert.ok(
      !(await response.text()).includes('rows'),
      'a production process answered a mock'
    )
  } finally {
    dev.stop()
  }
})

test('pikku dev as staging serves no mocks and runs framed calls for real', async () => {
  const dev = await boot('dev', { PIKKU_ENV: 'staging' })
  try {
    for (const path of ['/mock', '/mock/listProjects', '/mock/frames/view-1'])
      assert.strictEqual(
        (await fetch(`${dev.origin}${path}`)).status,
        404,
        path
      )
    const framed = await rpcCall(
      dev.origin,
      'getProject',
      { key: 'acme' },
      'view-1'
    )
    assert.strictEqual(((await framed.json()) as any).name, 'Project')
    // A `mock: true` function with no implementation fails as it really would.
    const stats = await rpcCall(dev.origin, 'projectStats', {}, 'view-1')
    assert.strictEqual(
      ((await stats.json()) as any).name,
      'NotImplementedError'
    )
  } finally {
    dev.stop()
  }
})

test('pikku serve mounts no mock route', async () => {
  const served = await boot('serve')
  try {
    const response = await fetch(`${served.origin}/mock/listProjects`)
    assert.strictEqual(response.status, 404)
    assert.ok(
      !(await response.text()).includes('rows'),
      'pikku serve answered a mock'
    )
  } finally {
    served.stop()
  }
})

test('the mock route survives a hot reload of the generated meta', async () => {
  const file = join(root, 'src', 'functions', 'projects.functions.ts')
  const original = readFileSync(file, 'utf8')
  const dev = await boot('dev')
  try {
    const before = await fetch(`${dev.origin}/mock/listProjects?scenario=empty`)
    assert.strictEqual(before.status, 200)
    await putFrame(dev.origin, 'reload-1', {
      scenarios: { listProjects: 'empty' },
    })
    await rpcCall(dev.origin, 'ping', {}, 'reload-1')
    const generated = (dev.output().match(/Generated in/g) ?? []).length
    writeFileSync(file, `${original}\n// touched by the verifier\n`)
    for (
      let i = 0;
      i < 120 &&
      (dev.output().match(/Generated in/g) ?? []).length === generated;
      i++
    )
      await new Promise((r) => setTimeout(r, 500))
    assert.ok(
      (dev.output().match(/Generated in/g) ?? []).length > generated,
      'the dev server never regenerated:\n' + dev.output().slice(-800)
    )
    const after = await fetch(`${dev.origin}/mock/listProjects?scenario=empty`)
    const text = await after.text()
    assert.strictEqual(after.status, 200, text)
    assert.deepStrictEqual(JSON.parse(text).rows, [])
    // The frame's situation and the middleware still work after the reload.
    const framed = await rpcCall(dev.origin, 'listProjects', {}, 'reload-1')
    assert.deepStrictEqual(await framed.json(), { rows: [], total: 0 })
    assert.deepStrictEqual(
      await (await rpcCall(dev.origin, 'ping', {}, 'reload-1')).json(),
      { real: true }
    )
    assert.deepStrictEqual(
      (
        (await (
          await fetch(`${dev.origin}/mock/frames/reload-1`)
        ).json()) as any
      ).seen,
      ['ping', 'listProjects']
    )
    await putFrame(dev.origin, 'reload-1', {
      scenarios: { getProject: 'ProjectNotFound' },
    })
    assert.strictEqual(
      (await rpcCall(dev.origin, 'getProject', { key: 'k' }, 'reload-1'))
        .status,
      404
    )
  } finally {
    writeFileSync(file, original)
    dev.stop()
  }
})

const rpcCall = (origin: string, fn: string, input: unknown, frame?: string) =>
  fetch(`${origin}/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(frame ? { 'x-pikku-frame': frame } : {}),
    },
    body: JSON.stringify({ data: input }),
  })

const putFrame = (origin: string, frame: string, situation: unknown) =>
  fetch(`${origin}/mock/frames/${frame}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(situation),
  })

test('a frame situation decides which rpc calls the generator answers', async () => {
  const dev = await boot('dev')
  try {
    const real = await (await rpcCall(dev.origin, 'ping', {}, 'view-1')).json()
    assert.deepStrictEqual(real, { real: true }, 'no situation yet: real run')

    assert.strictEqual(
      (
        await putFrame(dev.origin, 'view-1', {
          scenarios: {
            listProjects: 'empty',
            getProject: 'ProjectNotFound',
          },
          delays: { listProjects: 700 },
        })
      ).status,
      204
    )
    const got = await fetch(`${dev.origin}/mock/frames/view-1`)
    assert.deepStrictEqual(await got.json(), {
      scenarios: { listProjects: 'empty', getProject: 'ProjectNotFound' },
      delays: { listProjects: 700 },
      seen: ['ping'],
    })

    const started = Date.now()
    const empty = await rpcCall(dev.origin, 'listProjects', {}, 'view-1')
    assert.strictEqual(empty.status, 200)
    assert.deepStrictEqual(await empty.json(), { rows: [], total: 0 })
    assert.ok(Date.now() - started >= 650, 'the situation delay did not wait')

    const missing = await rpcCall(
      dev.origin,
      'getProject',
      { key: 'k' },
      'view-1'
    )
    assert.deepStrictEqual(
      [missing.status, await missing.json()],
      [404, { name: 'ProjectNotFound', message: 'No such project' }]
    )

    // The function the situation does not name, and a call with no header, run for real.
    assert.deepStrictEqual(
      await (await rpcCall(dev.origin, 'ping', {}, 'view-1')).json(),
      { real: true }
    )
    const noHeader = await rpcCall(dev.origin, 'getProject', { key: 'acme' })
    assert.strictEqual(noHeader.status, 200)
    assert.deepStrictEqual((await noHeader.json()) as any, {
      key: 'acme',
      name: 'Project',
      email: 'owner@example.com',
      createdAt: new Date(0).toISOString(),
      owners: [],
    })
    const otherFrame = await rpcCall(
      dev.origin,
      'getProject',
      { key: 'acme' },
      'view-2'
    )
    assert.strictEqual(((await otherFrame.json()) as any).name, 'Project')

    // A declared `mock: true` function answers healthy with no entry for it.
    const stats = await rpcCall(dev.origin, 'projectStats', {}, 'view-1')
    assert.strictEqual(stats.status, 200)
    const statsBody = (await stats.json()) as any
    assert.strictEqual(typeof statsBody.open, 'number')
    assert.strictEqual(typeof statsBody.label, 'string')
    const statsNoFrame = await rpcCall(dev.origin, 'projectStats', {})
    assert.notStrictEqual(
      statsNoFrame.status,
      200,
      'real run of a mock function'
    )

    // The same function and input answers differently in two frames.
    await putFrame(dev.origin, 'view-2', {
      scenarios: { getProject: 'ProjectLocked' },
    })
    const a = await rpcCall(dev.origin, 'getProject', { key: 'k' }, 'view-1')
    const b = await rpcCall(dev.origin, 'getProject', { key: 'k' }, 'view-2')
    assert.deepStrictEqual([a.status, b.status], [404, 423])

    // A situation is replaced whole, and deleted.
    await putFrame(dev.origin, 'view-1', { scenarios: {} })
    assert.strictEqual(
      (await rpcCall(dev.origin, 'getProject', { key: 'k' }, 'view-1')).status,
      200
    )
    assert.strictEqual(
      (await fetch(`${dev.origin}/mock/frames/view-2`, { method: 'DELETE' }))
        .status,
      204
    )
    const unknownFrame = await fetch(`${dev.origin}/mock/frames/view-2`)
    assert.strictEqual(unknownFrame.status, 200)
    assert.deepStrictEqual(await unknownFrame.json(), {
      scenarios: {},
      delays: {},
      seen: [],
    })
    assert.strictEqual(
      (await putFrame(dev.origin, 'view-1', { scenarios: { a: 1 } })).status,
      400
    )
    // A scenario or function the server does not have is refused, listing the problem.
    const refused = await putFrame(dev.origin, 'view-1', {
      scenarios: { getProject: 'nope', ghost: 'healthy', constructor: 'x' },
    })
    assert.strictEqual(refused.status, 400)
    const problem = ((await refused.json()) as any).message as string
    assert.ok(problem.includes('getProject has no scenario "nope"'), problem)
    assert.ok(problem.includes('ghost is not an exposed function'), problem)
    assert.ok(
      problem.includes('constructor is not an exposed function'),
      problem
    )
    // Names that are not functions fall through to the real route, and are not recorded.
    for (const name of ['constructor', '__proto__', 'toString'])
      assert.notStrictEqual(
        (await rpcCall(dev.origin, name, {}, 'view-3')).status,
        200,
        name
      )
    assert.deepStrictEqual(
      ((await (await fetch(`${dev.origin}/mock/frames/view-3`)).json()) as any)
        .seen,
      []
    )
  } finally {
    dev.stop()
  }
})

test('the frame routes pass a cross-origin preflight, and the header is allowed', async () => {
  const dev = await boot('dev')
  try {
    const put = await fetch(`${dev.origin}/mock/frames/view-1`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://builder.example',
        'access-control-request-method': 'PUT',
        'access-control-request-headers': 'content-type',
      },
    })
    assert.strictEqual(put.status, 204)
    assert.strictEqual(
      put.headers.get('access-control-allow-origin'),
      'http://builder.example'
    )
    assert.match(put.headers.get('access-control-allow-methods') ?? '', /PUT/)
    const call = await fetch(`${dev.origin}/rpc/listProjects`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://app.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-pikku-frame',
      },
    })
    assert.match(
      call.headers.get('access-control-allow-headers') ?? '',
      /x-pikku-frame/
    )
    await putFrame(dev.origin, 'view-1', {
      scenarios: { listProjects: 'empty' },
    })
    const answered = await fetch(`${dev.origin}/rpc/listProjects`, {
      method: 'POST',
      headers: {
        origin: 'http://app.example',
        'content-type': 'application/json',
        'x-pikku-frame': 'view-1',
      },
      body: '{}',
    })
    assert.strictEqual(
      answered.headers.get('access-control-allow-origin'),
      'http://app.example',
      'a mocked answer lost the project CORS headers'
    )
  } finally {
    dev.stop()
  }
})

test('a frame expires after it was last used', async () => {
  const dev = await boot('dev', { PIKKU_MOCK_FRAME_TTL_MS: '2500' })
  try {
    await putFrame(dev.origin, 'view-1', {
      scenarios: { listProjects: 'empty' },
    })
    for (let i = 0; i < 3; i++) {
      await new Promise((r) => setTimeout(r, 1200))
      const answer = await rpcCall(dev.origin, 'listProjects', {}, 'view-1')
      assert.deepStrictEqual(
        await answer.json(),
        { rows: [], total: 0 },
        'use should have renewed the frame'
      )
    }
    await new Promise((r) => setTimeout(r, 3000))
    const after = await rpcCall(dev.origin, 'listProjects', {}, 'view-1')
    assert.deepStrictEqual(await after.json(), { rows: [], total: 0 })
    // The call above renewed the frame; it holds no situation and has seen the name.
    assert.deepStrictEqual(
      await (await fetch(`${dev.origin}/mock/frames/view-1`)).json(),
      { scenarios: {}, delays: {}, seen: ['listProjects'] }
    )
  } finally {
    dev.stop()
  }
})

test('GET /mock lists what the canvas can mock, with CORS', async () => {
  const dev = await boot('dev')
  try {
    const response = await fetch(`${dev.origin}/mock`, {
      headers: { origin: 'http://builder.example' },
    })
    assert.strictEqual(response.status, 200)
    assert.strictEqual(
      response.headers.get('access-control-allow-origin'),
      'http://builder.example'
    )
    const { functions } = (await response.json()) as any
    const names = functions.map((f: any) => f.name)
    assert.deepStrictEqual(names, [...names].sort())
    assert.ok(names.includes('getProject') && names.includes('projectStats'))
    assert.ok(!names.includes('touch'), 'a function with no output schema')
    const scenarios = (name: string) =>
      functions.find((f: any) => f.name === name).scenarios
    assert.deepStrictEqual(
      scenarios('getProject').filter((s: any) => s.kind !== 'error'),
      [
        { name: 'healthy', kind: 'healthy' },
        { name: 'empty', kind: 'empty' },
        { name: 'many', kind: 'many' },
        { name: 'locked', kind: 'file' },
      ]
    )
    const errors = scenarios('getProject').filter(
      (s: any) => s.kind === 'error'
    )
    assert.deepStrictEqual(
      errors.find((s: any) => s.name === 'ProjectNotFound'),
      {
        name: 'ProjectNotFound',
        kind: 'error',
        status: 404,
        message: 'No such project',
      }
    )
    assert.strictEqual(
      errors.find((s: any) => s.name === 'ProjectLocked').status,
      423
    )
    assert.deepStrictEqual(
      errors.find((s: any) => s.name === 'error'),
      {
        name: 'error',
        kind: 'error',
        status: 500,
        message: null,
      }
    )
    const preflight = await fetch(`${dev.origin}/mock`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://builder.example',
        'access-control-request-method': 'GET',
      },
    })
    assert.strictEqual(preflight.status, 204)
    assert.match(
      preflight.headers.get('access-control-allow-methods') ?? '',
      /GET/
    )
  } finally {
    dev.stop()
  }
})

test('a frame remembers the functions it called, mocked or real', async () => {
  const dev = await boot('dev')
  try {
    await rpcCall(dev.origin, 'ping', {}, 'seen-1')
    await putFrame(dev.origin, 'seen-1', {
      scenarios: { listProjects: 'empty' },
    })
    await rpcCall(dev.origin, 'listProjects', {}, 'seen-1')
    await rpcCall(dev.origin, 'ping', {}, 'seen-1')
    await rpcCall(dev.origin, 'getProject', { key: 'k' })
    await rpcCall(dev.origin, 'projectStats', {})
    assert.deepStrictEqual(
      await (await fetch(`${dev.origin}/mock/frames/seen-1`)).json(),
      {
        scenarios: { listProjects: 'empty' },
        delays: {},
        seen: ['ping', 'listProjects'],
      }
    )
    await putFrame(dev.origin, 'seen-1', { scenarios: {} })
    assert.deepStrictEqual(
      ((await (await fetch(`${dev.origin}/mock/frames/seen-1`)).json()) as any)
        .seen,
      ['ping', 'listProjects']
    )
    await fetch(`${dev.origin}/mock/frames/seen-1`, { method: 'DELETE' })
    assert.deepStrictEqual(
      ((await (await fetch(`${dev.origin}/mock/frames/seen-1`)).json()) as any)
        .seen,
      []
    )
  } finally {
    dev.stop()
  }
})

test('an addon function ns:fn is listed, framed and recorded like a project function', async () => {
  const addonDir = join(
    root,
    'node_modules/@pikku/templates-function-addon/dist/.pikku/addon'
  )
  const addonMeta: Record<string, any> = JSON.parse(
    readFileSync(
      join(addonDir, 'function/pikku-functions-meta.gen.json'),
      'utf8'
    )
  )
  assert.strictEqual(addonMeta.goodbye.expose, true)
  assert.notStrictEqual(addonMeta.hello.expose, true)
  const outputSchema = JSON.parse(
    readFileSync(
      join(
        addonDir,
        'schemas/schemas',
        `${addonMeta.goodbye.outputSchemaName}.schema.json`
      ),
      'utf8'
    )
  )
  const validate = new Ajv({ strict: false, validateFormats: false }).compile(
    outputSchema
  )
  const dev = await boot('dev')
  try {
    const catalog = (await (await fetch(`${dev.origin}/mock`)).json()) as any
    const names: string[] = catalog.functions.map((f: any) => f.name)
    assert.ok(names.includes('ext:goodbye'), `catalog has ${names}`)
    assert.ok(
      !names.includes('ext:hello'),
      'an unexposed addon function is listed'
    )
    assert.deepStrictEqual(
      catalog.functions
        .find((f: any) => f.name === 'ext:goodbye')
        .scenarios.map((s: any) => s.name),
      ['healthy', 'empty', 'many', 'error']
    )

    assert.strictEqual(
      (
        await putFrame(dev.origin, 'addon-1', {
          scenarios: { 'ext:goodbye': 'nope' },
        })
      ).status,
      400
    )
    assert.strictEqual(
      (
        await putFrame(dev.origin, 'addon-1', {
          scenarios: { 'ext:hello': 'healthy' },
        })
      ).status,
      400,
      'an unexposed addon function is accepted'
    )
    assert.strictEqual(
      (
        await putFrame(dev.origin, 'addon-1', {
          scenarios: { 'ext:goodbye': 'healthy' },
        })
      ).status,
      204
    )

    const unframed = await rpcCall(dev.origin, 'ext:goodbye', { name: 'Ada' })
    assert.deepStrictEqual(await unframed.json(), { message: 'Goodbye, Ada!' })

    const framed = await rpcCall(
      dev.origin,
      'ext:goodbye',
      { name: 'Bob' },
      'addon-1'
    )
    assert.strictEqual(framed.status, 200)
    const answer = await framed.json()
    // The real call above is the sample: the real function (which would say Bob) did not run.
    assert.deepStrictEqual(answer, { message: 'Goodbye, Ada!' })
    assert.ok(validate(answer), JSON.stringify(validate.errors))

    const direct = await fetch(`${dev.origin}/mock/ext:goodbye?scenario=many`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ada' }),
    })
    assert.strictEqual(direct.status, 200)
    assert.ok(validate(await direct.json()))
    assert.strictEqual(
      (await fetch(`${dev.origin}/mock/ext:hello`)).status,
      404
    )

    await putFrame(dev.origin, 'addon-1', {
      scenarios: { 'ext:goodbye': 'error' },
    })
    assert.strictEqual(
      (await rpcCall(dev.origin, 'ext:goodbye', { name: 'Ada' }, 'addon-1'))
        .status,
      500
    )
    assert.deepStrictEqual(
      ((await (await fetch(`${dev.origin}/mock/frames/addon-1`)).json()) as any)
        .seen,
      ['ext:goodbye']
    )
  } finally {
    dev.stop()
  }
})

/** The host a remote addon's calls are forwarded to: answers every `/rpc/<fn>` and counts them. */
const remoteHost = async () => {
  const calls: string[] = []
  const server = createHttpServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      const fn = decodeURIComponent(req.url!.replace(/^\/rpc\//, ''))
      calls.push(fn)
      const { data } = JSON.parse(body || '{}')
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify(
          fn.startsWith('listMachines')
            ? {
                machines: [
                  { machineId: 'real-1', name: 'Real', status: 'running' },
                ],
              }
            : { machineId: data?.machineId, name: 'Real', status: 'stopped' }
        )
      )
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

const remoteSdkMeta = (): Record<string, any> =>
  JSON.parse(
    readFileSync(
      join(
        pikkuDir,
        'remote/@pikku/verifier-mock-remote-contract@1.0.0/function/pikku-functions-meta.gen.json'
      ),
      'utf8'
    )
  )

test('a remote addon function (wireRemoteAddon) is listed, framed and recorded from its contract', async () => {
  const contract = remoteSdkMeta()
  assert.strictEqual(contract.listMachines.remote, true)
  const validate = new Ajv2020({
    strict: false,
    validateFormats: false,
  }).compile(contract.listMachines.outputSchema)
  const host = await remoteHost()
  const dev = await boot('dev', { MACHINES_HOST_URL: host.url })
  try {
    const catalog = (await (await fetch(`${dev.origin}/mock`)).json()) as any
    const names: string[] = catalog.functions.map((f: any) => f.name)
    assert.ok(names.includes('machines:listMachines'), `catalog has ${names}`)
    assert.ok(names.includes('machines:machineStatus'), `catalog has ${names}`)
    assert.ok(
      !names.includes('machines:restartMachine'),
      'a contract function the wiring does not expose is listed'
    )
    assert.deepStrictEqual(
      catalog.functions
        .find((f: any) => f.name === 'machines:listMachines')
        .scenarios.map((s: any) => s.name),
      ['healthy', 'empty', 'many', 'UnauthorizedError', 'error']
    )

    assert.strictEqual(
      (
        await putFrame(dev.origin, 'remote-1', {
          scenarios: { 'machines:restartMachine': 'healthy' },
        })
      ).status,
      400,
      'an unexposed contract function is accepted'
    )
    assert.strictEqual(
      (
        await putFrame(dev.origin, 'remote-1', {
          scenarios: { 'machines:listMachines': 'nope' },
        })
      ).status,
      400
    )
    const put = await putFrame(dev.origin, 'remote-1', {
      scenarios: { 'machines:listMachines': 'many' },
    })
    assert.strictEqual(put.status, 204, await put.text())

    // Unframed, and framed for a function the situation does not name: the real host answers.
    const unframed = await rpcCall(dev.origin, 'machines:listMachines', {
      projectId: 'p',
    })
    assert.strictEqual(unframed.status, 200)
    assert.strictEqual(
      ((await unframed.json()) as any).machines[0].machineId,
      'real-1'
    )
    const status = await rpcCall(
      dev.origin,
      'machines:machineStatus',
      { machineId: 'm1' },
      'remote-1'
    )
    assert.deepStrictEqual(await status.json(), {
      machineId: 'm1',
      name: 'Real',
      status: 'stopped',
    })
    const forwarded = host.calls.length
    assert.strictEqual(forwarded, 2)

    // Framed and named: answered here, never forwarded. The path is encoded as a browser client sends it.
    const framed = await fetch(`${dev.origin}/rpc/machines%3AlistMachines`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-pikku-frame': 'remote-1',
      },
      body: JSON.stringify({ data: { projectId: 'p' } }),
    })
    assert.strictEqual(framed.status, 200)
    const answer = (await framed.json()) as any
    assert.ok(validate(answer), JSON.stringify(validate.errors))
    assert.strictEqual(answer.machines.length, 50)
    assert.strictEqual(
      host.calls.length,
      forwarded,
      'the mocked call reached the host'
    )

    await putFrame(dev.origin, 'remote-1', {
      scenarios: { 'machines:listMachines': 'UnauthorizedError' },
    })
    assert.strictEqual(
      (
        await rpcCall(
          dev.origin,
          'machines:listMachines',
          { projectId: 'p' },
          'remote-1'
        )
      ).status,
      401
    )
    assert.strictEqual(host.calls.length, forwarded)

    const direct = await fetch(
      `${dev.origin}/mock/machines:machineStatus?scenario=healthy`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ machineId: 'm9' }),
      }
    )
    assert.strictEqual(direct.status, 200)
    assert.strictEqual(
      (await fetch(`${dev.origin}/mock/machines:restartMachine`)).status,
      404
    )

    assert.deepStrictEqual(
      (
        (await (
          await fetch(`${dev.origin}/mock/frames/remote-1`)
        ).json()) as any
      ).seen,
      ['machines:machineStatus', 'machines:listMachines']
    )
  } finally {
    dev.stop()
    await host.close()
  }
})

for (const [name, command, env] of [
  ['pikku serve', 'serve', {}],
  ['a production process', 'dev', { NODE_ENV: 'production' }],
] as const)
  test(`${name} forwards a framed remote addon call to its host`, async () => {
    const host = await remoteHost()
    const server = await boot(command, { ...env, MACHINES_HOST_URL: host.url })
    try {
      assert.strictEqual(
        (
          await putFrame(server.origin, 'remote-1', {
            scenarios: { 'machines:listMachines': 'empty' },
          })
        ).status,
        404
      )
      const call = await rpcCall(
        server.origin,
        'machines:listMachines',
        { projectId: 'p' },
        'remote-1'
      )
      assert.strictEqual(
        ((await call.json()) as any).machines[0].machineId,
        'real-1'
      )
      assert.deepStrictEqual(host.calls, ['listMachines'])
    } finally {
      server.stop()
      await host.close()
    }
  })

for (const [name, command, env] of [
  ['pikku serve', 'serve', {}],
  ['a production process', 'dev', { NODE_ENV: 'production' }],
] as const)
  test(`${name} has no frame routes and ignores x-pikku-frame`, async () => {
    const server = await boot(command, env)
    try {
      assert.strictEqual(
        (
          await putFrame(server.origin, 'view-1', {
            scenarios: { ping: 'error' },
          })
        ).status,
        404
      )
      assert.strictEqual(
        (await fetch(`${server.origin}/mock/frames/view-1`)).status,
        404
      )
      const call = await rpcCall(server.origin, 'ping', {}, 'view-1')
      assert.deepStrictEqual(await call.json(), { real: true })
      const mocked = await rpcCall(server.origin, 'projectStats', {}, 'view-1')
      assert.notStrictEqual(mocked.status, 200)
    } finally {
      server.stop()
    }
  })

test('a function that needs a session is answered in a frame, and its 401 and 403 are scenarios', async () => {
  const dev = await boot('dev')
  try {
    const unframed = await rpcCall(dev.origin, 'secretNote', { key: 'k' })
    assert.strictEqual(unframed.status, 401, 'the real call needs a session')
    await putFrame(dev.origin, 'auth-1', {
      scenarios: { secretNote: 'healthy' },
    })
    const framed = await rpcCall(
      dev.origin,
      'secretNote',
      { key: 'k' },
      'auth-1'
    )
    assert.strictEqual(framed.status, 200)
    assert.strictEqual(typeof ((await framed.json()) as any).secret, 'string')
    const { functions } = (await (
      await fetch(`${dev.origin}/mock`)
    ).json()) as any
    const scenarios = functions.find(
      (f: any) => f.name === 'secretNote'
    ).scenarios
    for (const [name, status] of [
      ['UnauthorizedError', 401],
      ['ForbiddenError', 403],
    ] as const) {
      assert.strictEqual(
        scenarios.find((s: any) => s.name === name)?.status,
        status,
        `${name} is not listed`
      )
      await putFrame(dev.origin, 'auth-1', { scenarios: { secretNote: name } })
      assert.strictEqual(
        (await rpcCall(dev.origin, 'secretNote', { key: 'k' }, 'auth-1'))
          .status,
        status
      )
    }
  } finally {
    dev.stop()
  }
})

test('an error class built by a factory arrow is a scenario', async () => {
  assert.deepStrictEqual(
    meta.lookupProject.throws?.map((t: any) => t.name),
    ['ProjectGone']
  )
  const dev = await boot('dev')
  try {
    const { functions } = (await (
      await fetch(`${dev.origin}/mock`)
    ).json()) as any
    const gone = functions
      .find((f: any) => f.name === 'lookupProject')
      .scenarios.find((s: any) => s.name === 'ProjectGone')
    assert.deepStrictEqual(gone, {
      name: 'ProjectGone',
      kind: 'error',
      status: 410,
      message: 'The project is gone',
    })
  } finally {
    dev.stop()
  }
})

test('the generated fetch client type-checks and sends the frame header only for an accepted name', () => {
  const file = join(pikkuDir, 'sdk', 'api', 'exposed', 'pikku-fetch.gen.ts')
  const source = readFileSync(file, 'utf8')
  assert.match(source, /x-pikku-frame/, 'the client has no frame header code')

  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    types: [],
    paths: {
      '@pikku/fetch': [join(root, '../../packages/client-fetch/src/index.ts')],
    },
  })
  const problems = ts
    .getPreEmitDiagnostics(program)
    // Only the generated file: the fetch package is checked by its own build.
    .filter((d) => !d.file || d.file.fileName === file)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  assert.deepStrictEqual(
    problems,
    [],
    'the generated fetch client does not type-check'
  )

  const body = ts
    .transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    })
    .outputText.replace(/^import .*$/gm, '')
    .replace(/import\.meta/g, '__meta')
    .replace(/export /g, '')
  class CorePikkuFetch {
    headers: Record<string, string> = {}
    setHeader(name: string, value: string) {
      // What fetch does with a header value it cannot carry.
      if (/[^\x20-\x7e]/.test(value)) throw new TypeError('bad header value')
      this.headers[name] = value
    }
  }
  const headerFor = (env: { DEV?: boolean }, name: string) => {
    ;(globalThis as any).window = { name }
    const { PikkuFetch } = new Function(
      'CorePikkuFetch',
      '__meta',
      `${body}; return { PikkuFetch }`
    )(CorePikkuFetch, { env })
    return new PikkuFetch().headers
  }
  try {
    assert.deepStrictEqual(headerFor({ DEV: true }, 'view-7'), {
      'x-pikku-frame': 'view-7',
    })
    for (const name of ['', 'a\nb', 'vié', '{"a":1}', 'x'.repeat(65)])
      assert.deepStrictEqual(
        headerFor({ DEV: true }, name),
        {},
        JSON.stringify(name)
      )
    assert.deepStrictEqual(headerFor({ DEV: false }, 'view-7'), {})
  } finally {
    delete (globalThis as any).window
  }
})

const routeCall = (
  origin: string,
  method: string,
  path: string,
  frame?: string,
  body?: unknown
) =>
  fetch(`${origin}${path}`, {
    method,
    headers: {
      origin: 'http://studio.example',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(frame ? { 'x-pikku-frame': frame } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

test('a framed call through the HTTP route of a function is answered like /rpc', async () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false })
  const ajv07 = new Ajv({ strict: false, validateFormats: false })
  const validate = (fn: string, body: unknown) => {
    const schema = readJson(
      'schemas',
      'schemas',
      `${meta[fn].outputSchemaName}.schema.json`
    )
    const validator = String(schema.$schema).includes('draft-07') ? ajv07 : ajv
    assert.ok(
      validator.validate(schema, body),
      `${fn}: ${validator.errorsText()} in ${JSON.stringify(body)}`
    )
  }
  const dev = await boot('dev')
  try {
    const o = dev.origin
    assert.strictEqual(
      (
        await putFrame(o, 'route-1', {
          scenarios: {
            projectCard: 'healthy',
            getProject: 'ProjectNotFound',
            exportProjects: 'healthy',
          },
          delays: { projectCard: 600 },
        })
      ).status,
      204
    )

    // GET with a path param: answered from the generator, validated, param echoed, delay applied.
    const started = Date.now()
    const card = await routeCall(o, 'GET', '/projects/acme-42/card', 'route-1')
    assert.strictEqual(card.status, 200)
    assert.ok(Date.now() - started >= 550, 'the situation delay did not wait')
    assert.ok(
      card.headers.get('access-control-allow-origin'),
      'a mocked route answer lost the CORS headers'
    )
    const cardBody = (await card.json()) as any
    validate('projectCard', cardBody)
    assert.strictEqual(cardBody.key, 'acme-42', 'path param not used as input')
    assert.notStrictEqual(cardBody.name, 'Real card', 'the real function ran')

    // The same call with no header, or from a frame that does not name it, runs for real.
    const real = (await (
      await routeCall(o, 'GET', '/projects/acme-42/card')
    ).json()) as any
    assert.deepStrictEqual(real, {
      key: 'acme-42',
      name: 'Real card',
      email: 'real@example.com',
    })
    const other = (await (
      await routeCall(o, 'GET', '/projects/acme-42/card', 'route-other')
    ).json()) as any
    assert.strictEqual(other.name, 'Real card')

    // POST with a JSON body, error scenario: its status and message.
    const missing = await routeCall(o, 'POST', '/projects/get', 'route-1', {
      key: 'whatever',
    })
    assert.deepStrictEqual(
      [missing.status, await missing.json()],
      [404, { name: 'ProjectNotFound', message: 'No such project' }]
    )
    // The body is the input: a healthy answer echoes it.
    await putFrame(o, 'route-2', { scenarios: { getProject: 'healthy' } })
    const posted = (await (
      await routeCall(o, 'POST', '/projects/get', 'route-2', {
        key: 'body-key',
      })
    ).json()) as any
    validate('getProject', posted)
    assert.strictEqual(posted.key, 'body-key')
    assert.strictEqual(
      posted.name !== 'Project' || posted.email !== 'owner@example.com',
      true,
      'the real function ran'
    )

    // A function the situation does not name, an unexposed one and a non-JSON route run for real.
    assert.deepStrictEqual(
      await (await routeCall(o, 'GET', '/ping', 'route-1')).json(),
      {
        real: true,
      }
    )
    assert.deepStrictEqual(
      await (await routeCall(o, 'GET', '/internal', 'route-1')).json(),
      {
        real: true,
      }
    )
    assert.strictEqual(
      await (
        await routeCall(o, 'GET', '/projects/export.csv', 'route-1')
      ).text(),
      'key,name\nacme,Acme'
    )

    // seen: exposed functions reached through routes, mocked or real; not the unexposed or non-JSON ones.
    assert.deepStrictEqual(
      ((await (await fetch(`${o}/mock/frames/route-1`)).json()) as any).seen,
      ['projectCard', 'getProject', 'ping']
    )
  } finally {
    dev.stop()
  }
})

test('a framed call to a project route that references an addon function is answered as ns:fn', async () => {
  const dev = await boot('dev')
  try {
    const o = dev.origin
    const real = await routeCall(o, 'POST', '/ext/goodbye', undefined, {
      name: 'Ada',
    })
    const realBody = (await real.json()) as any
    assert.strictEqual(real.status, 200, JSON.stringify(realBody))
    assert.strictEqual(
      (await putFrame(o, 'ext-1', { scenarios: { 'ext:goodbye': 'healthy' } }))
        .status,
      204
    )
    const framed = await routeCall(o, 'POST', '/ext/goodbye', 'ext-1', {
      name: 'Bob',
    })
    assert.strictEqual(framed.status, 200)
    const body = (await framed.json()) as any
    assert.strictEqual(typeof body.message, 'string')
    assert.deepStrictEqual(body, realBody, 'the real function ran')
    assert.ok(framed.headers.get('access-control-allow-origin'))
    await putFrame(o, 'ext-2', { scenarios: { 'ext:goodbye': 'error' } })
    assert.strictEqual(
      (await routeCall(o, 'POST', '/ext/goodbye', 'ext-2', { name: 'Ada' }))
        .status,
      500
    )
    assert.deepStrictEqual(
      ((await (await fetch(`${o}/mock/frames/ext-1`)).json()) as any).seen,
      ['ext:goodbye']
    )
  } finally {
    dev.stop()
  }
})

test('generated answers are built from the real answer once one has been seen', async () => {
  const dev = await boot('dev')
  try {
    const sourceOf = async () =>
      (
        (await (await fetch(`${dev.origin}/mock`)).json()) as any
      ).functions.find((f: any) => f.name === 'listSources').source
    const framed = async (scenario: string) => {
      const frame = `sample-${scenario}`
      await putFrame(dev.origin, frame, {
        scenarios: { listSources: scenario },
      })
      return (await (
        await rpcCall(dev.origin, 'listSources', {}, frame)
      ).json()) as any
    }
    assert.strictEqual(await sourceOf(), 'generated')
    const before = await framed('many')
    assert.ok(
      before.items.length >= 1 &&
        !before.items.every((item: any) => item.source === 'local'),
      'no real answer yet: generated data'
    )

    const real = (await (
      await rpcCall(dev.origin, 'listSources', {})
    ).json()) as any
    assert.strictEqual(real.items[0].source, 'local')
    assert.strictEqual(await sourceOf(), 'sample')

    assert.deepStrictEqual(await framed('healthy'), real)
    const many = await framed('many')
    assert.strictEqual(many.items.length, 50)
    assert.strictEqual(new Set(many.items.map((i: any) => i.id)).size, 50)
    assert.ok(many.items.every((i: any) => i.source === 'local'))
    assert.ok(many.items.every((i: any) => typeof i.pinned === 'boolean'))
    assert.ok(
      many.items.every(
        (i: any) =>
          Object.keys(i).sort().join() ===
          Object.keys(real.items[0]).sort().join()
      )
    )
    assert.deepStrictEqual((await framed('empty')).items, [])
    assert.strictEqual((await framed('empty')).total, real.total)
    const direct = (await (
      await fetch(`${dev.origin}/mock/listSources?scenario=many`)
    ).json()) as any
    assert.strictEqual(direct.items.length, 50)
  } finally {
    dev.stop()
  }
})
