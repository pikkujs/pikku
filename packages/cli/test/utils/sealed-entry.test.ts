import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { after, afterEach, describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { resetPikkuState } from '@pikku/core/state'
import { BunBundler } from '../../src/deploy/bundler/bun-bundler.js'
import {
  SEALED_KEY,
  type SealedPlan,
  serializeSealedEntry,
} from '../../src/utils/sealed-connector.js'

const { resolve } = createRequire(import.meta.url)
const ai = {
  runner: resolve('@pikku/ai-vercel'),
  provider: resolve('@ai-sdk/openai-compatible'),
}

// Inside the package, so that the addon finds `@pikku/core` as an installed one does.
const root = await mkdtemp(
  join(fileURLToPath(new URL('..', import.meta.url)), '.sealed-entry-')
)
const real = globalThis.fetch
after(() => rm(root, { recursive: true, force: true }))
afterEach(() => {
  globalThis.fetch = real
})

type Asked = { method: string; url: string; headers: Headers; body: string }
let built = 0

/** An addon as `pikku all` leaves it: functions by name, and what its bootstrap registers besides them. */
const sealed = async (addon: {
  functions: Record<string, { config: string; meta?: object }>
  more?: string
  plan?: Partial<Omit<SealedPlan, 'manifest'>>
  services?: string[]
  hasAgents?: boolean
  env?: Record<string, string>
}) => {
  const packageName = `@acme/addon-${++built}`
  const name = (file: string) => join(root, `${built}-${file}`)
  const functions = Object.entries(addon.functions)
  await writeFile(
    name('bootstrap.ts'),
    `import { addFunction } from '@pikku/core/function'
import { pikkuState } from '@pikku/core/state'
import { z } from 'zod'
import { ConflictError, ForbiddenError, NotFoundError } from '@pikku/core/errors'
const pkg = ${JSON.stringify(packageName)}
pikkuState(pkg, 'function', 'meta', ${JSON.stringify(
      Object.fromEntries(
        functions.map(([id, { meta }]) => [
          id,
          { pikkuFuncId: id, name: id, sessionless: true, ...meta },
        ])
      )
    )} as never)
${functions.map(([id, { config }]) => `addFunction(${JSON.stringify(id)}, ${config} as never, pkg)`).join('\n')}
${addon.more ?? ''}
`
  )
  await writeFile(
    name('entry.ts'),
    serializeSealedEntry(
      {
        manifest: {
          addresses: [],
          settings: [],
          takesKey: false,
          services: addon.services ?? [],
          models: [],
          actions: [],
        },
        actions: Object.fromEntries(functions.map(([id]) => [id, { id }])),
        defaults: {},
        ...addon.plan,
      },
      {
        packageName,
        bootstrap: `./${built}-bootstrap.js`,
        ai: addon.hasAgents ? ai : undefined,
      }
    )
  )
  await new BunBundler().compile({
    unitName: 'sealed',
    entryPath: name('entry.ts'),
    bundlePath: name('program.js'),
    projectDir: root,
    platform: 'node',
    format: 'esm',
    externals: [],
    sourcemap: false,
    emitMetafile: false,
    deadPatterns: [],
    mangleIdentifiers: true,
    splitting: false,
    conditions: ['worker'],
  })

  // Each program has a process of its own when a host runs it.
  resetPikkuState()
  const before = { ...process.env }
  Object.assign(process.env, addon.env)
  const program = (await import(pathToFileURL(name('program.js')).href)) as {
    default: { fetch(request: Request): Promise<Response> }
  }
  for (const key of Object.keys(addon.env ?? {})) {
    if (before[key] === undefined) delete process.env[key]
    else process.env[key] = before[key]
  }
  const raw = (path: string, body: string | null) =>
    program.default.fetch(
      new Request(`http://program/rpc/${path}`, {
        method: body === null ? 'GET' : 'POST',
        body,
      })
    )
  const call = async (
    action: string,
    data?: unknown,
    answer: (asked: Asked) => Response = () => new Response(null)
  ) => {
    const asked: Asked[] = []
    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      const request = new Request(input, init)
      const { method, url, headers } = request
      asked.push({ method, url, headers, body: await request.text() })
      return answer(asked.at(-1)!)
    }) as typeof fetch
    const response = await program.default.fetch(
      new Request(`http://program/rpc/${action}`, {
        method: 'POST',
        body: JSON.stringify({ data }),
      })
    )
    const text = await response.text()
    return {
      status: response.status,
      output: text ? JSON.parse(text) : undefined,
      asked,
    }
  }
  return Object.assign(call, { raw })
}

describe('the entry of a sealed addon', () => {
  test('answers an action as the function does, and only its actions', async () => {
    const call = await sealed({
      functions: {
        add: {
          config: `{ input: z.object({ n: z.number().default(3) }), func: async (_, { n }) => n + 1 }`,
        },
        'add@v2': { config: `{ func: async () => 'newer' }` },
        nothing: { config: `{ func: async () => {} }` },
        hidden: { config: `{ func: async () => 'no' }` },
        nested: {
          config: `{ func: (_, __, { rpc }) => rpc.invoke('hidden') }`,
        },
      },
      plan: {
        actions: {
          add: { id: 'add' },
          latest: { id: 'add@v2' },
          nothing: { id: 'nothing' },
          nested: { id: 'nested' },
        },
      },
    })
    assert.deepEqual(await call('add', {}), {
      status: 200,
      output: 4,
      asked: [],
    })
    assert.equal((await call('latest')).output, 'newer')
    assert.equal((await call('nothing')).output, null)
    assert.equal((await call('nested')).output, 'no')
    assert.equal((await call('add', { n: 'x' })).status, 422)
    for (const name of ['hidden', 'toString', 'sealed:add', ''])
      assert.equal((await call(name)).status, 404, name)
  })

  test('a request that makes no sense is refused as one', async () => {
    const call = await sealed({
      functions: { add: { config: `{ func: async () => 1 }` } },
    })
    for (const [path, body, status] of [
      ['%', '{}', 404],
      ['add', '', 422],
      ['add', '{', 422],
      ['add', 'null', 422],
      ['add', '{}', 200],
    ] as const)
      assert.equal((await call.raw(path, body)).status, status, path + body)
    assert.equal((await call.raw('%', null)).status, 404)
  })

  test('says what kind of error it was, and never its words', async () => {
    const call = await sealed({
      functions: Object.fromEntries(
        ['NotFoundError', 'ConflictError', 'ForbiddenError', 'TypeError'].map(
          (error) => [
            error,
            {
              config: `{ func: async () => { throw new ${error}('its own words') } }`,
            },
          ]
        )
      ),
    })
    for (const [name, status] of [
      ['NotFoundError', 404],
      ['ConflictError', 409],
      ['ForbiddenError', 403],
      ['TypeError', 500],
    ] as const)
      assert.deepEqual(await call(name), {
        status,
        output: undefined,
        asked: [],
      })
  })

  test('its host decides who may call, so sessions and scopes are there', async () => {
    const call = await sealed({
      functions: {
        guarded: {
          config: `{ scopes: ['invoices:read'], func: async () => 'ok' }`,
          meta: { sessionless: false },
        },
      },
    })
    assert.equal((await call('guarded')).output, 'ok')
  })

  const factory = (body: string, key: 'Singleton' | 'Wire') =>
    `pikkuState(pkg, 'package', 'factories', { create${key}Services: ${body} } as never)`

  test('a secret and its settings come from the environment', async () => {
    const call = await sealed({
      functions: { show: { config: `{ func: async ({ api }) => api }` } },
      plan: {
        key: { name: 'API_KEY' },
        defaults: { BASE: 'https://a.example', REGION: 'eu' },
      },
      more: `
pikkuState(pkg, 'package', 'declaredSecrets', ['API_KEY'])
pikkuState(pkg, 'package', 'declaredVariables', ['BASE', 'REGION'])
${factory(
  `async (_, { secrets, variables, logger }) => ({ logger, api: [
  (await secrets.getSecret('API_KEY')).reveal(), await variables.get('BASE'), await variables.get('REGION'),
] })`,
  'Singleton'
)}`,
      env: { [SEALED_KEY]: 'stand', REGION: 'us' },
    })
    assert.deepEqual((await call('show')).output, [
      'stand',
      'https://a.example',
      'us',
    ])
  })

  test('a credential does too, for a person or for everyone', async () => {
    for (const type of ['wire', 'singleton']) {
      const call = await sealed({
        functions: { show: { config: `{ func: async ({ api }) => api }` } },
        plan: { key: { name: 'api', field: 'apiKey', isCredential: true } },
        more: `
pikkuState(pkg, 'package', 'credentialsMeta', { api: { name: 'api', type: '${type}' } } as never)
${factory(`async (_, { getCredential }) => ({ api: await getCredential('api') })`, 'Wire')}`,
        env: { [SEALED_KEY]: 'stand' },
      })
      assert.deepEqual((await call('show')).output, { apiKey: 'stand' }, type)
    }
  })

  test('its files are requests only its host can answer', async () => {
    const call = await sealed({
      services: ['content'],
      functions: {
        save: {
          config: `{ func: async ({ content }) => {
            await content.writeFile({ bucket: 'qr', key: 'a.txt', stream: new Blob(['hello']).stream() })
            return (await content.readFileAsBuffer({ bucket: 'qr', key: 'a.txt' })).toString()
          } }`,
        },
        list: {
          config: `{ func: ({ content }) => content.listFilesByPrefix('qr', 'a') }`,
        },
        copy: { config: `{ func: ({ content }) => content.copyFile({}) }` },
      },
      more: factory(
        `async (_, { content, logger }) => ({ content, logger })`,
        'Singleton'
      ),
    })
    const { output, asked } = await call('save', undefined, ({ method }) =>
      method === 'POST' ? Response.json(true) : new Response('hello')
    )
    assert.equal(output, 'hello')
    const file = `?args=${encodeURIComponent('{"bucket":"qr","key":"a.txt"}')}`
    assert.deepEqual(
      asked.map(({ method, url, body }) => [
        method,
        url.replaceAll('+', '%20'),
        body,
      ]),
      [
        ['POST', `https://content.invalid/writeFile${file}`, 'hello'],
        ['GET', `https://content.invalid/readFile${file}`, ''],
      ]
    )
    const listed = await call('list', undefined, () => Response.json(['a.txt']))
    assert.deepEqual(listed.output, ['a.txt'])
    const refused = await call(
      'save',
      undefined,
      () => new Response(null, { status: 403 })
    )
    assert.equal(refused.status, 500)
    assert.deepEqual(await call('copy'), {
      status: 500,
      output: undefined,
      asked: [],
    })
  })

  const asksWriter = {
    hasAgents: true,
    functions: {
      title: {
        config: `{ func: async (_, { text }, { rpc }) =>
          (await rpc.agent.run('writer', { message: text, threadId: 't', resourceId: 'r' })).result }`,
      },
    },
    more: `
import { addAgent } from '@pikku/core/agent'
const Title = z.object({ title: z.string() })
pikkuState(pkg, 'agent', 'agentsMeta', { writer: { name: 'writer', model: 'quick', inputSchema: null, outputSchema: 'Title', workingMemorySchema: null } } as never)
pikkuState(pkg, 'agent', 'modelDefinitions', { quick: { name: 'Quick', description: '', capabilities: ['json_schema'] } })
pikkuState(pkg, 'misc', 'schemas').set('Title', { type: 'object', properties: { title: { type: 'string' } }, required: ['title'], additionalProperties: false } as never)
addAgent('writer', { name: 'writer', role: 'An editor', goal: 'One title', model: 'quick', output: Title } as never, pkg)`,
  }

  test('its agents ask a model at the address its host gives', async () => {
    const call = await sealed({
      ...asksWriter,
      env: {
        OPENAI_BASE_URL: 'https://ai.example/v1',
        OPENAI_API_KEY: 'stand',
      },
    })
    const { output, asked } = await call('title', { text: 'A fox ran.' }, () =>
      Response.json({
        id: '1',
        object: 'chat.completion',
        created: 1,
        model: 'm',
        choices: [
          {
            index: 0,
            finish_reason: 'stop',
            message: { role: 'assistant', content: '{"title":"The Fox"}' },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      })
    )
    assert.deepEqual(output, { title: 'The Fox' })
    const [request] = asked
    assert.equal(asked.length, 1)
    assert.equal(request!.url, 'https://ai.example/v1/chat/completions')
    assert.equal(request!.headers.get('authorization'), 'Bearer stand')
    const body = JSON.parse(request!.body)
    assert.equal(body.model, 'quick')
    assert.equal(body.response_format.type, 'json_schema')
    assert.deepEqual(body.messages.at(-1), {
      role: 'user',
      content: 'A fox ran.',
    })
  })

  test('without an address there is no model to ask', async () => {
    const call = await sealed({
      ...asksWriter,
      env: { OPENAI_BASE_URL: '', OPENAI_API_KEY: '' },
    })
    const { status, asked } = await call('title', { text: 'A fox ran.' })
    assert.deepEqual([status, asked], [503, []])
  })
})

/** An addon's own build compiles the entry too, and nothing says it has the types of Node. */
test('it compiles in an addon without the types of Node', async () => {
  const bootstrap = join(root, 'typed-bootstrap.ts')
  await writeFile(bootstrap, 'export {}\n')
  const entries = await Promise.all(
    [
      { services: [] },
      {
        services: ['content', 'agentRunner'],
        ai,
        key: { name: 'acme', field: 'token', isCredential: true },
      },
      { services: [], key: { name: 'ACME_KEY', isCredential: false } },
    ].map(async ({ services, ai, key }, i) => {
      const path = join(root, `typed-${i}.ts`)
      await writeFile(
        path,
        serializeSealedEntry(
          {
            manifest: {
              addresses: [],
              settings: [],
              takesKey: !!key,
              services,
              models: [],
              actions: [],
            },
            actions: { list: { id: 'list' } },
            defaults: { region: 'eu' },
            key: key as SealedPlan['key'],
          },
          {
            packageName: '@acme/addon-typed',
            bootstrap: './typed-bootstrap.js',
            ai,
          }
        )
      )
      return path
    })
  )
  const program = ts.createProgram(entries, {
    target: ts.ScriptTarget.ES2021,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  })
  const problems = entries.flatMap((path) =>
    ts
      .getPreEmitDiagnostics(program, program.getSourceFile(path))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'))
  )
  assert.deepEqual(problems, [])
})
