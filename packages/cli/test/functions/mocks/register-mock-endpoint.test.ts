import assert from 'node:assert'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { addHTTPMiddleware, fetch, httpRouter } from '@pikku/core/http'
import { addFunction } from '@pikku/core/function'
import { pikkuState, resetPikkuState } from '@pikku/core/state'
import { addSchema } from '@pikku/core/schema'
import {
  clearSamples,
  projectFromDisk,
  registerMockEndpoint,
} from '../../../src/functions/mocks/register-mock-endpoint.js'
import type { MockProject } from '../../../src/functions/mocks/mock-endpoint.js'
import { exposedAddonFunction } from '../../../src/functions/mocks/addon-functions.js'

const project: MockProject = {
  functionMeta: (name) =>
    name === 'getProject'
      ? {
          outputSchemaName: 'Out',
          throws: [
            {
              name: 'ProjectNotFound',
              status: 404,
              message: 'No such project',
            },
          ],
        }
      : undefined,
  schema: () => ({
    type: 'object',
    required: ['key'],
    properties: { key: { type: 'string' } },
  }),
  mocks: async () => [],
}

describe('registerMockEndpoint', () => {
  beforeEach(() => {
    clearSamples()
    resetPikkuState()
    httpRouter.reset()
    pikkuState(null, 'package', 'singletonServices', {
      logger: { info() {}, warn() {}, error() {} },
    } as any)
    pikkuState(null, 'package', 'factories', {
      createWireServices: async () => ({}),
    } as any)
  })

  test('serves a generated answer and an error scenario over HTTP', async () => {
    registerMockEndpoint(project)
    const healthy = await fetch(new Request('http://localhost/mock/getProject'))
    assert.strictEqual(healthy.status, 200)
    assert.ok(typeof ((await healthy.json()) as any).key === 'string')

    const missing = await fetch(
      new Request(
        'http://localhost/mock/getProject?scenario=ProjectNotFound&delay=1'
      )
    )
    assert.strictEqual(missing.status, 404)
    assert.strictEqual(((await missing.json()) as any).name, 'ProjectNotFound')
  })

  test("the project's global HTTP middleware wraps a mock answer", async () => {
    addHTTPMiddleware('*', [
      async (_services: any, wire: any, next: any) => {
        wire.http?.response?.header('access-control-allow-origin', '*')
        await next()
      },
    ] as any)
    registerMockEndpoint(project)
    const response = await fetch(
      new Request('http://localhost/mock/getProject', { method: 'POST' })
    )
    assert.strictEqual(response.headers.get('access-control-allow-origin'), '*')
  })

  test('mounts nothing in a production process', async () => {
    const env = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      registerMockEndpoint(project)
      assert.strictEqual(
        pikkuState(null, 'http', 'routes').get('get')?.size ?? 0,
        0
      )
    } finally {
      process.env.NODE_ENV = env
    }
  })

  test('an addon function takes its meta from the addon package state and its errors from the verbose meta beside it', () => {
    const root = mkdtempSync(join(tmpdir(), 'mock-addon-'))
    const verbose = join(
      root,
      'node_modules/@x/addon-studio/.pikku/addon/function'
    )
    mkdirSync(verbose, { recursive: true })
    writeFileSync(
      join(root, 'node_modules/@x/addon-studio/package.json'),
      '{"name":"@x/addon-studio"}'
    )
    writeFileSync(
      join(verbose, 'pikku-functions-meta-verbose.gen.json'),
      JSON.stringify({
        account: {
          throws: [{ name: 'NoAccount', status: 404 }],
          title: 'Account',
        },
      })
    )
    pikkuState(null, 'addons', 'packages').set('studio', {
      package: '@x/addon-studio',
      expose: true,
    } as any)
    pikkuState('@x/addon-studio', 'function', 'meta').account = {
      pikkuFuncId: 'account',
      expose: true,
      outputSchemaName: 'AccountOut',
    } as any
    addSchema('AccountOut', { type: 'object' }, '@x/addon-studio')
    const disk = projectFromDisk(root, join(root, '.pikku'))
    const meta = disk.functionMeta('studio:account') as any
    assert.strictEqual(meta.outputSchemaName, 'AccountOut')
    assert.deepStrictEqual(meta.throws, [{ name: 'NoAccount', status: 404 }])
    assert.strictEqual(meta.title, 'Account')
    assert.deepStrictEqual(disk.schema('AccountOut', 'studio:account'), {
      type: 'object',
    })
    assert.strictEqual(disk.functionMeta('studio:missing'), undefined)
  })

  describe('a remote addon contract on disk', () => {
    const contract = {
      listWorkspaces: {
        remote: true,
        outputSchemaName: 'ListOut',
        outputSchema: { type: 'object', properties: { n: { type: 'number' } } },
      },
    }
    const writeSdk = (dir: string, name = '@x/cloud-api') => {
      mkdirSync(join(dir, 'function'), { recursive: true })
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ name }))
      writeFileSync(
        join(dir, 'function/pikku-functions-meta.gen.json'),
        JSON.stringify(contract)
      )
    }
    const versioned = (integrity: string) => {
      const root = mkdtempSync(join(tmpdir(), 'mock-remote-'))
      writeFileSync(
        join(root, 'pikku-addons.lock'),
        JSON.stringify({
          lockfileVersion: 1,
          sdks: {
            '@x/cloud-api': {
              range: '^1.0.0',
              version: '1.2.0',
              integrity: 'sha512-abc',
            },
          },
        })
      )
      const sdk = join(root, '.pikku/remote/@x/cloud-api@1.2.0')
      writeSdk(sdk)
      writeFileSync(join(sdk, '.integrity'), integrity)
      return root
    }
    beforeEach(() =>
      pikkuState(null, 'addons', 'packages').set('cloud', {
        package: '@x/cloud-api',
        remote: true,
        expose: true,
      } as any)
    )

    test('a versioned wiring reads the SDK the lock pins, meta and output schema', () => {
      const root = versioned('sha512-abc\n')
      const disk = projectFromDisk(root, join(root, '.pikku'))
      const meta = disk.functionMeta('cloud:listWorkspaces') as any
      assert.strictEqual(meta.outputSchemaName, 'ListOut')
      assert.deepStrictEqual(
        disk.schema('ListOut', 'cloud:listWorkspaces'),
        contract.listWorkspaces.outputSchema
      )
      assert.strictEqual(
        disk.schema('Other', 'cloud:listWorkspaces'),
        undefined
      )
      assert.strictEqual(disk.functionMeta('cloud:missing'), undefined)
    })

    test('an SDK that does not carry the integrity the lock pins is not read', () => {
      const root = versioned('sha512-other')
      const disk = projectFromDisk(root, join(root, '.pikku'))
      assert.strictEqual(disk.functionMeta('cloud:listWorkspaces'), undefined)
    })

    test('a bare wiring reads the SDK the installed package packed, and only under its own name', () => {
      const root = mkdtempSync(join(tmpdir(), 'mock-remote-'))
      const pkg = join(root, 'node_modules/@x/cloud-api')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(join(pkg, 'package.json'), '{"name":"@x/cloud-api"}')
      writeSdk(join(pkg, '.pikku/sdk'), '@x/someone-else')
      const disk = projectFromDisk(root, join(root, '.pikku'))
      assert.strictEqual(disk.functionMeta('cloud:listWorkspaces'), undefined)
      writeSdk(join(pkg, 'dist/.pikku/sdk'))
      assert.strictEqual(
        (disk.functionMeta('cloud:listWorkspaces') as any).outputSchemaName,
        'ListOut'
      )
    })
  })

  describe('frames', () => {
    // The frame middleware is kept across tests with the project of the first, so addon names go to the disk project.
    const disk = projectFromDisk('/nonexistent', '/nonexistent/.pikku')
    // A remote addon's contract, as the SDK on disk would give it.
    const cloudContract: Record<string, any> = {
      listWorkspaces: {
        remote: true,
        sessionless: false,
        outputSchemaName: 'ListWorkspacesOutput',
        outputSchema: {
          type: 'object',
          required: ['workspaces'],
          properties: {
            workspaces: {
              type: 'array',
              items: {
                type: 'object',
                required: ['workspaceId'],
                properties: { workspaceId: { type: 'string' } },
              },
            },
          },
        },
      },
      deleteWorkspace: {
        remote: true,
        outputSchemaName: 'DeleteOutput',
        outputSchema: { type: 'object' },
      },
      hostOnly: { remote: false, expose: true, outputSchemaName: 'X' },
    }
    const remoteContract = (pkg: string) =>
      pkg === '@x/cloud-api' ? cloudContract : undefined
    const frameProject: MockProject = {
      ...project,
      remoteContract,
      schema: (name, owner) => {
        const remote = owner && exposedAddonFunction(owner, remoteContract)
        if (remote && remote.remote) return remote.meta.outputSchema
        return owner?.includes(':')
          ? disk.schema(name, owner)
          : project.schema(name)
      },
      functionMeta: (name) =>
        name.includes(':')
          ? ((exposedAddonFunction(name, remoteContract)?.remote
              ? exposedAddonFunction(name, remoteContract)!.meta
              : undefined) ?? disk.functionMeta(name))
          : name === 'getProject'
            ? project.functionMeta(name)
            : name === 'flagged'
              ? ({ outputSchemaName: 'Out', mock: true } as any)
              : name === 'real'
                ? {}
                : undefined,
    }
    const expose = (names: Record<string, boolean>) => {
      for (const [name, exposed] of Object.entries(names)) {
        pikkuState(null, 'rpc', 'meta')[name] = name
        pikkuState(null, 'function', 'meta')[name] = {
          pikkuFuncId: name,
          inputSchemaName: null,
          outputSchemaName: null,
          sessionless: true,
          expose: exposed,
        } as any
      }
    }
    beforeEach(() => expose({ getProject: true, flagged: true, real: true }))
    const realRoute = () => {
      let ran = 0
      const func = async () => {
        ran++
        return { real: true }
      }
      addFunction('real', { func, auth: false } as any)
      pikkuState(null, 'http', 'meta').post!['/rpc/:rpcName'] = {
        pikkuFuncId: 'real',
        route: '/rpc/:rpcName',
        method: 'post',
        auth: false,
        middleware: [{ type: 'http', route: '*' }],
        params: ['rpcName'],
      } as any
      pikkuState(null, 'http', 'routes')
        .get('post')!
        .set('/rpc/:rpcName', {
          method: 'post',
          route: '/rpc/:rpcName',
          func: { func },
          auth: false,
        } as any)
      httpRouter.reset()
      return () => ran
    }
    const rpc = (name: string, frame?: string) =>
      fetch(
        new Request(`http://localhost/rpc/${name}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(frame ? { 'x-pikku-frame': frame } : {}),
          },
          body: JSON.stringify({ data: {} }),
        })
      )
    const put = (frame: string, body: unknown) =>
      fetch(
        new Request(`http://localhost/mock/frames/${frame}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      )

    test('a frame situation answers its rpc calls, other calls run the real function', async () => {
      registerMockEndpoint(frameProject)
      const ran = realRoute()
      assert.strictEqual(
        (await put('v1', { scenarios: { getProject: 'ProjectNotFound' } }))
          .status,
        204
      )
      const missing = await rpc('getProject', 'v1')
      assert.strictEqual(missing.status, 404)
      assert.strictEqual(
        ((await missing.json()) as any).name,
        'ProjectNotFound'
      )
      assert.strictEqual(ran(), 0)
      assert.deepStrictEqual(await (await rpc('real', 'v1')).json(), {
        real: true,
      })
      assert.deepStrictEqual(await (await rpc('getProject')).json(), {
        real: true,
      })
      assert.deepStrictEqual(await (await rpc('getProject', 'v2')).json(), {
        real: true,
      })
      assert.strictEqual(ran(), 3)
    })

    test('a mock: true function is answered healthy with no situation entry', async () => {
      registerMockEndpoint(frameProject)
      const ran = realRoute()
      const answer = await rpc('flagged', 'v1')
      assert.strictEqual(answer.status, 200)
      assert.ok(typeof ((await answer.json()) as any).key === 'string')
      assert.strictEqual(ran(), 0)
    })

    test('GET reads and DELETE removes a situation; a bad body is a 400', async () => {
      registerMockEndpoint(frameProject)
      await put('g1', {
        scenarios: { getProject: 'empty' },
        delays: { getProject: 3 },
      })
      const read = await fetch(new Request('http://localhost/mock/frames/g1'))
      assert.deepStrictEqual(await read.json(), {
        scenarios: { getProject: 'empty' },
        delays: { getProject: 3 },
        seen: [],
      })
      assert.strictEqual(
        (
          await fetch(
            new Request('http://localhost/mock/frames/g1', { method: 'DELETE' })
          )
        ).status,
        204
      )
      const gone = await fetch(new Request('http://localhost/mock/frames/g1'))
      assert.strictEqual(gone.status, 200)
      assert.deepStrictEqual(await gone.json(), {
        scenarios: {},
        delays: {},
        seen: [],
      })
      assert.strictEqual((await put('g1', { scenarios: { a: 1 } })).status, 400)
      assert.strictEqual(
        (await put('bad%20name', { scenarios: {} })).status,
        400
      )
    })

    test('GET /mock lists the catalog', async () => {
      registerMockEndpoint(frameProject)
      expose({ hidden: false })
      const body = (await (
        await fetch(new Request('http://localhost/mock'))
      ).json()) as any
      assert.deepStrictEqual(
        body.functions.map((f: any) => f.name),
        ['flagged', 'getProject'],
        'an unexposed function is not listed'
      )
    })

    test('records the rpc names a frame calls, mocked or real, and keeps them on PUT', async () => {
      registerMockEndpoint(frameProject)
      realRoute()
      const seen = async () =>
        (await (
          await fetch(new Request('http://localhost/mock/frames/s1'))
        ).json()) as any
      assert.deepStrictEqual(await seen(), {
        scenarios: {},
        delays: {},
        seen: [],
      })
      await rpc('getProject', 's1')
      await rpc('getProject', 's1')
      await rpc('getProject', 's1')
      await rpc('real', 's1')
      assert.deepStrictEqual(await seen(), {
        scenarios: {},
        delays: {},
        seen: ['getProject', 'real'],
      })
      await put('s1', { scenarios: { getProject: 'empty' } })
      assert.deepStrictEqual(((await seen()) as any).seen, [
        'getProject',
        'real',
      ])
      await fetch(
        new Request('http://localhost/mock/frames/s1', { method: 'DELETE' })
      )
      assert.deepStrictEqual((await seen()).seen, [])
    })

    test('prototype names, unexposed and addon functions fall through to the real route and are not recorded', async () => {
      registerMockEndpoint(frameProject)
      const ran = realRoute()
      expose({ hidden: false })
      for (const name of [
        'constructor',
        '__proto__',
        'toString',
        'hidden',
        'ns:fn',
      ])
        await rpc(name, 'p1')
      assert.strictEqual(ran(), 5)
      const read = await fetch(new Request('http://localhost/mock/frames/p1'))
      assert.deepStrictEqual(((await read.json()) as any).seen, [])
      assert.strictEqual(
        (await fetch(new Request('http://localhost/mock/constructor'))).status,
        404
      )
      assert.strictEqual(
        (await fetch(new Request('http://localhost/mock/ns:fn'))).status,
        404
      )
    })

    test('PUT refuses unknown functions and scenarios, listing the problems', async () => {
      registerMockEndpoint(frameProject)
      expose({ hidden: false })
      const answer = await put('v9', {
        scenarios: { getProject: 'nope', hidden: 'healthy', constructor: 'x' },
        delays: { missing: 5 },
      })
      assert.strictEqual(answer.status, 400)
      const { message } = (await answer.json()) as any
      assert.match(
        message,
        /getProject has no scenario "nope" \(available: .*ProjectNotFound/
      )
      assert.match(message, /hidden is not an exposed function/)
      assert.match(message, /constructor is not an exposed function/)
      assert.match(message, /missing is not an exposed function/)
      const read = await fetch(new Request('http://localhost/mock/frames/v9'))
      assert.deepStrictEqual(((await read.json()) as any).scenarios, {})
    })

    test('a framed call to a function that gets exposed or hidden by a reload follows the new meta', async () => {
      registerMockEndpoint(frameProject)
      realRoute()
      await put('h1', { scenarios: { getProject: 'empty' } })
      assert.ok(
        'key' in ((await (await rpc('getProject', 'h1')).json()) as any)
      )
      pikkuState(null, 'function', 'meta').getProject!.expose = false
      assert.deepStrictEqual(await (await rpc('getProject', 'h1')).json(), {
        real: true,
      })
    })

    describe('addon functions', () => {
      const wire = (
        expose: boolean | string[] | undefined,
        fns: Record<string, any> = {
          account: { expose: true, outputSchemaName: 'AccountOut' },
          secret: { expose: false, outputSchemaName: 'AccountOut' },
          pending: { expose: true, outputSchemaName: 'AccountOut', mock: true },
        },
        remote = false
      ) => {
        pikkuState(null, 'addons', 'packages').set('studio', {
          package: '@x/addon-studio',
          expose,
          remote,
        } as any)
        const meta = pikkuState('@x/addon-studio', 'function', 'meta')
        for (const [name, fn] of Object.entries(fns))
          meta[name] = { pikkuFuncId: name, sessionless: true, ...fn } as any
        addSchema(
          'AccountOut',
          {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' } },
          },
          '@x/addon-studio'
        )
      }
      const addonProject = () => frameProject

      test('a framed call is answered, an unframed one runs, seen records ns:fn', async () => {
        wire(true)
        registerMockEndpoint(addonProject())
        const ran = realRoute()
        await put('a1', { scenarios: { 'studio:account': 'empty' } })
        const framed = await rpc('studio:account', 'a1')
        assert.strictEqual(framed.status, 200)
        assert.ok(!('real' in ((await framed.json()) as any)))
        assert.deepStrictEqual(await (await rpc('studio:account')).json(), {
          real: true,
        })
        assert.strictEqual(ran(), 1)
        const read = await fetch(new Request('http://localhost/mock/frames/a1'))
        assert.deepStrictEqual(((await read.json()) as any).seen, [
          'studio:account',
        ])
      })

      test('mock: true is answered with no situation entry, error scenarios are 500', async () => {
        wire(true)
        registerMockEndpoint(addonProject())
        const ran = realRoute()
        assert.strictEqual((await rpc('studio:pending', 'a2')).status, 200)
        await put('a2', { scenarios: { 'studio:account': 'error' } })
        assert.strictEqual((await rpc('studio:account', 'a2')).status, 500)
        assert.strictEqual(ran(), 0)
      })

      test('is listed as ns:fn and /mock/ns:fn answers', async () => {
        wire(true)
        registerMockEndpoint(addonProject())
        const catalog = (await (
          await fetch(new Request('http://localhost/mock'))
        ).json()) as any
        const names = catalog.functions.map((f: any) => f.name)
        assert.ok(names.includes('studio:account'))
        assert.ok(names.includes('studio:pending'))
        assert.ok(!names.includes('studio:secret'))
        const entry = catalog.functions.find(
          (f: any) => f.name === 'studio:account'
        )
        assert.deepStrictEqual(
          entry.scenarios.map((x: any) => x.name),
          ['healthy', 'empty', 'many', 'error']
        )
        const direct = await fetch(
          new Request('http://localhost/mock/studio:account')
        )
        assert.strictEqual(direct.status, 200)
        assert.strictEqual(
          (await fetch(new Request('http://localhost/mock/studio:secret')))
            .status,
          404
        )
      })

      test('PUT validates ns:fn names and scenarios', async () => {
        wire(true)
        registerMockEndpoint(addonProject())
        const bad = await put('a3', {
          scenarios: { 'studio:account': 'nope', 'studio:secret': 'healthy' },
        })
        assert.strictEqual(bad.status, 400)
        const { message } = (await bad.json()) as any
        assert.match(message, /studio:account has no scenario "nope"/)
        assert.match(message, /studio:secret is not an exposed function/)
        assert.strictEqual(
          (await put('a3', { scenarios: { 'studio:account': 'many' } })).status,
          204
        )
      })

      test('the wiring expose list and a remote addon decide, not the addon alone', async () => {
        wire(['pending'])
        registerMockEndpoint(addonProject())
        const ran = realRoute()
        await rpc('studio:account', 'a4')
        assert.strictEqual(ran(), 1)
        assert.strictEqual((await rpc('studio:pending', 'a4')).status, 200)
        wire(true, undefined, true)
        assert.deepStrictEqual(
          (
            (await (
              await fetch(new Request('http://localhost/mock'))
            ).json()) as any
          ).functions?.filter((f: any) => f.name.startsWith('studio:')) ?? [],
          [],
          'a remote addon with no contract on disk is listed'
        )
      })
    })

    describe('remote addon functions (wireRemoteAddon)', () => {
      const wireRemote = (expose: boolean | string[] | undefined) =>
        pikkuState(null, 'addons', 'packages').set('cloud', {
          package: '@x/cloud-api',
          remote: true,
          expose,
        } as any)

      test('are listed from the contract, with the 401 of a function that needs a session', async () => {
        wireRemote(true)
        registerMockEndpoint(frameProject)
        const catalog = (await (
          await fetch(new Request('http://localhost/mock'))
        ).json()) as any
        const remote = catalog.functions.filter((f: any) =>
          f.name.startsWith('cloud:')
        )
        assert.deepStrictEqual(
          remote.map((f: any) => f.name),
          ['cloud:deleteWorkspace', 'cloud:listWorkspaces']
        )
        assert.deepStrictEqual(
          remote[1].scenarios.map((s: any) => s.name),
          ['healthy', 'empty', 'many', 'UnauthorizedError', 'error']
        )
      })

      test('a framed call is answered from the output schema and never forwarded; unframed it is', async () => {
        wireRemote(true)
        registerMockEndpoint(frameProject)
        const ran = realRoute()
        assert.strictEqual(
          (
            await put('cloud-1', {
              scenarios: { 'cloud:listWorkspaces': 'many' },
            })
          ).status,
          204
        )
        const framed = await rpc('cloud:listWorkspaces', 'cloud-1')
        assert.strictEqual(framed.status, 200)
        const body = (await framed.json()) as any
        assert.strictEqual(body.workspaces.length, 50)
        assert.strictEqual(typeof body.workspaces[0].workspaceId, 'string')
        assert.strictEqual(ran(), 0)
        await rpc('cloud:listWorkspaces')
        await rpc('cloud:deleteWorkspace', 'cloud-1')
        assert.strictEqual(ran(), 2)
        const read = await fetch(
          new Request('http://localhost/mock/frames/cloud-1')
        )
        assert.deepStrictEqual(((await read.json()) as any).seen, [
          'cloud:listWorkspaces',
          'cloud:deleteWorkspace',
        ])
      })

      test('the path a browser encodes (cloud%3AlistWorkspaces) is answered too', async () => {
        wireRemote(true)
        registerMockEndpoint(frameProject)
        const ran = realRoute()
        await put('cloud-2', { scenarios: { 'cloud:listWorkspaces': 'empty' } })
        const framed = await rpc('cloud%3AlistWorkspaces', 'cloud-2')
        assert.deepStrictEqual(((await framed.json()) as any).workspaces, [])
        assert.strictEqual(ran(), 0)
      })

      test('PUT refuses a contract function the wiring does not expose, one not marked remote, and one not in the contract', async () => {
        wireRemote(['listWorkspaces'])
        registerMockEndpoint(frameProject)
        realRoute()
        const bad = await put('cloud-3', {
          scenarios: {
            'cloud:deleteWorkspace': 'healthy',
            'cloud:hostOnly': 'healthy',
            'cloud:nope': 'healthy',
          },
        })
        assert.strictEqual(bad.status, 400)
        const { message } = (await bad.json()) as any
        for (const fn of ['deleteWorkspace', 'hostOnly', 'nope'])
          assert.match(
            message,
            new RegExp(`cloud:${fn} is not an exposed function`)
          )
        assert.strictEqual(
          (
            await put('cloud-3', {
              scenarios: { 'cloud:listWorkspaces': 'UnauthorizedError' },
            })
          ).status,
          204
        )
        assert.strictEqual(
          (await rpc('cloud:listWorkspaces', 'cloud-3')).status,
          401
        )
      })

      test('a wiring with no expose mocks none of the contract', async () => {
        wireRemote(undefined)
        registerMockEndpoint(frameProject)
        const bad = await put('cloud-4', {
          scenarios: { 'cloud:listWorkspaces': 'healthy' },
        })
        assert.strictEqual(bad.status, 400)
      })
    })

    describe('through the HTTP route of a function', () => {
      let ran: string[]
      const route = (
        method: 'get' | 'post' | 'put' | 'patch' | 'delete',
        path: string,
        funcId: string,
        extra: { meta?: object; route?: object } = {}
      ) => {
        // Functions are registered by id, so the last route of an id wins: record the request, not the route.
        const func = async (_services: unknown, _data: unknown, wire: any) => {
          ran.push(`${wire.http.request.method()} ${wire.http.request.path()}`)
          return { real: true }
        }
        addFunction(
          funcId,
          { func, auth: false } as any,
          (extra.meta as any)?.packageName ?? null
        )
        const http = pikkuState(null, 'http', 'meta') as any
        http[method] ??= {}
        http[method][path] = {
          pikkuFuncId: funcId,
          route: path,
          method,
          auth: false,
          middleware: [{ type: 'http', route: '*' }],
          ...extra.meta,
        }
        const routes = pikkuState(null, 'http', 'routes')
        if (!routes.has(method)) routes.set(method, new Map())
        routes.get(method)!.set(path, {
          method,
          route: path,
          func: { func },
          auth: false,
          ...extra.route,
        } as any)
      }
      const call = (
        method: string,
        path: string,
        frame?: string,
        body?: unknown,
        headers: Record<string, string> = {}
      ) =>
        fetch(
          new Request(`http://localhost${path}`, {
            method,
            headers: {
              'content-type': 'application/json',
              ...(frame ? { 'x-pikku-frame': frame } : {}),
              ...headers,
            },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
        )
      beforeEach(() => {
        ran = []
        expose({ hidden: false })
        addHTTPMiddleware('*', [
          async (_s: any, wire: any, next: any) => {
            wire.http?.response?.header('access-control-allow-origin', '*')
            await next()
          },
        ] as any)
        registerMockEndpoint(frameProject)
        route('get', '/projects/:key', 'getProject')
        route('post', '/projects/get', 'getProject')
        route('put', '/projects/:key', 'getProject')
        route('patch', '/projects/:key', 'getProject')
        route('delete', '/projects/:key', 'getProject')
        route('get', '/hidden', 'hidden')
        route('get', '/feed', 'getProject', {
          meta: { sse: true },
          route: { sse: true },
        })
        route('get', '/file', 'getProject', { route: { returnsJSON: false } })
        route('get', '/plain', 'real')
        httpRouter.reset()
      })

      test('a framed route call is answered from the situation, an unframed one runs', async () => {
        await put('r1', { scenarios: { getProject: 'ProjectNotFound' } })
        const missing = await call('GET', '/projects/acme', 'r1')
        assert.deepStrictEqual(
          [missing.status, await missing.json()],
          [404, { name: 'ProjectNotFound', message: 'No such project' }]
        )
        assert.deepStrictEqual(ran, [])
        assert.deepStrictEqual(
          await (await call('GET', '/projects/acme')).json(),
          { real: true }
        )
        assert.deepStrictEqual(ran, ['get /projects/acme'])
        // A function the situation does not name runs for real.
        assert.deepStrictEqual(
          await (await call('GET', '/plain', 'r1')).json(),
          { real: true }
        )
        assert.strictEqual(ran.length, 2)
      })

      test('path params and the body are the input, every method is answered', async () => {
        await put('r2', { scenarios: { getProject: 'healthy' } })
        const fromPath = (await (
          await call('GET', '/projects/from-path', 'r2')
        ).json()) as any
        assert.strictEqual(fromPath.key, 'from-path')
        const fromBody = (await (
          await call('POST', '/projects/get', 'r2', { key: 'from-body' })
        ).json()) as any
        assert.strictEqual(fromBody.key, 'from-body')
        for (const method of ['PUT', 'PATCH', 'DELETE'])
          assert.strictEqual(
            (
              (await (
                await call(
                  method,
                  '/projects/m',
                  'r2',
                  method === 'DELETE' ? undefined : {}
                )
              ).json()) as any
            ).key,
            'm'
          )
        assert.deepStrictEqual(ran, [])
      })

      test('seen records the rpc name of a route that is called for real', async () => {
        await call('GET', '/projects/x', 'r3')
        assert.deepStrictEqual(ran, ['get /projects/x'])
        const read = await fetch(new Request('http://localhost/mock/frames/r3'))
        assert.deepStrictEqual(((await read.json()) as any).seen, [
          'getProject',
        ])
      })

      test('a delay of the situation applies', async () => {
        await put('r4', {
          scenarios: { getProject: 'healthy' },
          delays: { getProject: 300 },
        })
        const started = Date.now()
        await call('GET', '/projects/x', 'r4')
        assert.ok(Date.now() - started >= 250)
      })

      test('an unexposed function, a download and an event-stream request run for real', async () => {
        await put('r5', { scenarios: { getProject: 'healthy' } })
        assert.deepStrictEqual(
          await (await call('GET', '/hidden', 'r5')).json(),
          {
            real: true,
          }
        )
        // Not JSON: the real route answers, whatever it sends.
        await call('GET', '/file', 'r5')
        assert.deepStrictEqual(
          await (
            await call('GET', '/projects/x', 'r5', undefined, {
              accept: 'text/event-stream',
            })
          ).json(),
          { real: true }
        )
        assert.strictEqual(ran.length, 3)
        const read = await fetch(new Request('http://localhost/mock/frames/r5'))
        assert.deepStrictEqual(((await read.json()) as any).seen, [])
      })

      test('the project CORS middleware still wraps a mocked route answer', async () => {
        await put('r6', { scenarios: { getProject: 'healthy' } })
        const answer = await call('GET', '/projects/x', 'r6')
        assert.strictEqual(
          answer.headers.get('access-control-allow-origin'),
          '*'
        )
        assert.deepStrictEqual(ran, [])
      })

      test('an addon-wired route is answered under ns:fn', async () => {
        pikkuState(null, 'addons', 'packages').set('studio', {
          package: '@x/addon-studio',
          expose: true,
        } as any)
        pikkuState('@x/addon-studio', 'function', 'meta').account = {
          pikkuFuncId: 'account',
          sessionless: true,
          expose: true,
          outputSchemaName: 'AccountOut',
        } as any
        addSchema(
          'AccountOut',
          {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' } },
          },
          '@x/addon-studio'
        )
        route('get', '/studio/account', 'account', {
          meta: { packageName: '@x/addon-studio' },
        })
        registerMockEndpoint(frameProject)
        httpRouter.reset()
        await put('r7', { scenarios: { 'studio:account': 'empty' } })
        const framed = await call('GET', '/studio/account', 'r7')
        const got = (await framed.json()) as any
        assert.ok(typeof got.id === 'string')
        // The addon's route runs the addon's own `*` group; the project's CORS still wraps the answer.
        assert.strictEqual(
          framed.headers.get('access-control-allow-origin'),
          '*'
        )
        assert.deepStrictEqual(ran, [])
        await call('GET', '/studio/account')
        assert.strictEqual(ran.length, 1)
        const read = await fetch(new Request('http://localhost/mock/frames/r7'))
        assert.deepStrictEqual(((await read.json()) as any).seen, [
          'studio:account',
        ])
      })
    })

    describe('real answers become samples', () => {
      const catalog = async () =>
        (
          (await (
            await fetch(new Request('http://localhost/mock'))
          ).json()) as any
        ).functions as { name: string; source: string }[]
      test('an unframed and a framed real call are remembered, a mocked one is not', async () => {
        registerMockEndpoint(frameProject)
        const ran = realRoute()
        assert.strictEqual(
          (await catalog()).find((f) => f.name === 'getProject')?.source,
          'generated'
        )
        await rpc('getProject')
        assert.strictEqual(ran(), 1)
        assert.strictEqual(
          (await catalog()).find((f) => f.name === 'getProject')?.source,
          'sample'
        )
        assert.deepStrictEqual(
          await (
            await fetch(new Request('http://localhost/mock/getProject'))
          ).json(),
          { real: true }
        )
        // A mocked answer never replaces the sample.
        const putRes = await put('sm1', { scenarios: { getProject: 'many' } })
        assert.strictEqual(
          putRes.status,
          204,
          JSON.stringify(await putRes.json().catch(() => 0))
        )
        const mocked = await rpc('getProject', 'sm1')
        assert.strictEqual(mocked.status, 200)
        assert.strictEqual(ran(), 1)
        assert.deepStrictEqual(await mocked.json(), { real: true })
        // A framed call that is not mocked is a real one.
        await rpc('getProject', 'sm2')
        assert.strictEqual(ran(), 2)
      })

      test('a frame that wants no samples gets the answer made up from the schema', async () => {
        registerMockEndpoint(frameProject)
        realRoute()
        const scenarios = { getProject: 'healthy' }
        await put('sm4', { scenarios, samples: false })
        const before = await (await rpc('getProject', 'sm4')).json()
        await rpc('getProject')
        assert.deepStrictEqual(
          await (await rpc('getProject', 'sm4')).json(),
          before
        )
        assert.notDeepStrictEqual(before, { real: true })
        await put('sm5', { scenarios })
        assert.deepStrictEqual(await (await rpc('getProject', 'sm5')).json(), {
          real: true,
        })
      })

      test('a mock: true answer is never remembered', async () => {
        registerMockEndpoint(frameProject)
        realRoute()
        await rpc('flagged', 'sm3')
        assert.ok(
          !(await catalog()).some(
            (f) => f.name === 'flagged' && f.source === 'sample'
          )
        )
      })
    })

    test('registering again does not add the middleware twice', () => {
      registerMockEndpoint(frameProject)
      registerMockEndpoint(frameProject)
      assert.strictEqual(
        (pikkuState(null, 'middleware', 'httpGroup')['*'] as unknown[]).length,
        1
      )
    })
  })
})
