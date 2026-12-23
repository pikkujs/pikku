import { describe, test } from 'node:test'
import assert from 'node:assert'
import ts from 'typescript'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serializeReactQueryHooks } from '../../../../src/functions/wirings/rpc/serialize-react-query-hooks.js'

const RPC_MAP = './pikku-rpc-map.gen.js'

describe('serializeReactQueryHooks', () => {
  test('usePikkuQuery does not retry a 4xx, and options can override it', () => {
    const output = serializeReactQueryHooks(RPC_MAP)
    const source = output.match(
      /const retryUnlessClientError = [\s\S]*?\n\}/
    )![0]
    const retry = new Function(
      `${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return retryUnlessClientError`
    )()
    const withStatus = (status?: number) =>
      Object.assign(new Error('x'), { status })
    assert.strictEqual(retry(0, withStatus(404)), false)
    assert.strictEqual(retry(0, withStatus(403)), false)
    assert.strictEqual(retry(0, withStatus(500)), true)
    assert.strictEqual(retry(0, withStatus()), true)
    assert.strictEqual(retry(3, withStatus(500)), false)
    assert.match(
      output,
      /retry: retryUnlessClientError,\n    \.\.\.remoteNetworkMode\(name as string\),\n    \.\.\.options,/
    )
  })

  test("a remote addon's reads wait while offline; its mutations and everything else keep the client's own mode", () => {
    const output = serializeReactQueryHooks(
      RPC_MAP,
      undefined,
      false,
      [],
      ['cloud', 'billing']
    )
    const source = output.match(
      /const remoteAddons = [^\n]*\n|const remoteNetworkMode = [\s\S]*?: undefined\n/g
    )!
    assert.strictEqual(source.length, 2)
    const modeOf = new Function(
      `${ts.transpileModule(source.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}; return remoteNetworkMode`
    )()
    assert.deepStrictEqual(modeOf('cloud:listStages'), {
      networkMode: 'online',
    })
    assert.match(
      serializeReactQueryHooks(RPC_MAP),
      /const remoteAddons = new Set<string>\(\[\]\)/
    )
    assert.strictEqual(modeOf('studio:listProjects'), undefined)
    assert.strictEqual(modeOf('listProjects'), undefined)
    assert.strictEqual(modeOf('cloud'), undefined)
    const hook = (name: string) =>
      output.slice(output.indexOf(`export const ${name} =`)).split('\n}\n')[0]!
    for (const name of ['usePikkuQuery', 'usePikkuInfiniteQuery'])
      assert.match(
        hook(name),
        /\.\.\.remoteNetworkMode\(name as string\),\n    \.\.\.options,/
      )
    assert.doesNotMatch(hook('usePikkuMutation'), /remoteNetworkMode/)
  })

  test('registers the app agents with usePikkuAgent from @pikku/react', () => {
    const output = serializeReactQueryHooks(RPC_MAP)
    assert.ok(
      output.includes(
        "import type { FlattenedRPCMap, AgentName, AgentOutputOf } from './pikku-rpc-map.gen.js'"
      )
    )
    assert.match(
      output,
      /declare module '@pikku\/react' \{\n  interface PikkuAgentRegistry \{\n    agents: \{ \[Name in AgentName\]: AgentOutputOf<Name> \}\n  \}\n\}/
    )
  })

  test('an app with no auth gets no useSession, and no import for it', () => {
    const output = serializeReactQueryHooks(RPC_MAP)
    assert.ok(!output.includes('useSession'))
    assert.ok(
      output.includes("import { usePikkuRPC } from '@pikku/react'"),
      'usePikkuFetch must not be imported when nothing uses it'
    )
  })

  describe('auth → useSession', () => {
    const withAuth = serializeReactQueryHooks(RPC_MAP, undefined, true)

    test('emits the hook and imports the fetch client it reaches for', () => {
      assert.ok(withAuth.includes('export const useSession'))
      assert.ok(
        withAuth.includes(
          "import { usePikkuRPC, usePikkuFetch } from '@pikku/react'"
        )
      )
    })

    /* The whole point: the cookie is re-minted because something re-reads the
       session on a timer, not because a second mechanism pushes at it. */
    test('refetches on an interval and on focus, which is what keeps the cookie alive', () => {
      assert.match(withAuth, /refetchInterval: SESSION_REFETCH_MS/)
      assert.match(withAuth, /refetchOnWindowFocus: true/)
      assert.match(withAuth, /const SESSION_REFETCH_MS = 10 \* 60 \* 1000/)
    })

    /* Forcing it would make every refetch a database read to re-mint a cookie
       that has most of its life left. better-auth's cache branch bails on an
       expired payload and falls through to the database by itself, so the read
       happens once, when it is actually needed. */
    test('does not force a database read on every refetch', () => {
      assert.ok(!withAuth.includes('disableCookieCache'))
      assert.ok(withAuth.includes("fetch.fetch('/auth/get-session', 'GET'"))
    })

    test('options are spread last, so a caller can override the cadence', () => {
      assert.match(withAuth, /staleTime: SESSION_STALE_MS,\n\s*\.\.\.options,/)
    })

    test('sits alongside the workflow hooks rather than displacing them', () => {
      const both = serializeReactQueryHooks(
        RPC_MAP,
        './workflow-map.gen.js',
        true
      )
      assert.ok(both.includes('export const useSession'))
      assert.ok(both.includes('export const useRunWorkflow'))
      assert.ok(both.includes('export const usePikkuQuery'))
    })
  })

  describe('stub hooks', () => {
    const stubs = [
      {
        name: 'reminders:list',
        outputType: 'Array<{ "id": number; "note"?: string }>',
      },
    ]
    const output = serializeReactQueryHooks(RPC_MAP, undefined, false, stubs)
    const segment = output.slice(
      output.indexOf('type MockGlob'),
      output.indexOf('type PaginatedKeys')
    )

    const load = (env: { DEV?: boolean; VITE_MOCK?: string }) => {
      const code = ts.transpileModule(
        segment
          .replace(/import\.meta/g, '__meta')
          .replace(/export (const|type)/g, '$1'),
        { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
      ).outputText
      const calls: unknown[][] = []
      const api = new Function(
        'useQuery',
        'useMutation',
        'usePikkuRPC',
        'retryUnlessClientError',
        '__meta',
        `${code}; return { registerMocks, defaultMock, usePikkuQuery, usePikkuMutation, usePikkuQueryStub, usePikkuMutationStub }`
      )(
        (o: unknown) => ({ via: 'useQuery', o }),
        (o: unknown) => ({ via: 'useMutation', o }),
        () => ({ invoke: async (...a: unknown[]) => (calls.push(a), 'real') }),
        () => true,
        { env }
      )
      return { api, calls }
    }
    const files = {
      '/.mocks/reminders.list/healthy.json': {
        default: true,
        data: [{ id: 1 }],
      },
      '/.mocks/reminders.list/empty.json': { default: false, data: [] },
    }

    test('in dev the stub query answers with the default mock and never calls the backend', async () => {
      const { api, calls } = load({ DEV: true })
      api.registerMocks(files)
      const result = api.usePikkuQueryStub('reminders:list', {
        featureFlag: 'reminders',
      })
      assert.strictEqual(result.via, 'useQuery')
      assert.deepStrictEqual(await result.o.queryFn(), [{ id: 1 }])
      assert.strictEqual(calls.length, 0)
    })

    test('VITE_MOCK enables the stub mutation outside dev', async () => {
      const { api } = load({ VITE_MOCK: '1' })
      api.registerMocks(files)
      const result = api.usePikkuMutationStub('reminders:list', {
        featureFlag: 'reminders',
      })
      assert.strictEqual(result.via, 'useMutation')
      assert.deepStrictEqual(await result.o.mutationFn({}), [{ id: 1 }])
    })

    test('in production the stub is a plain backend call with its input', async () => {
      const { api, calls } = load({})
      api.registerMocks(files)
      const q = api.usePikkuQueryStub('reminders:list', {
        featureFlag: 'reminders',
        input: { a: 1 },
      })
      assert.strictEqual(await q.o.queryFn(), 'real')
      assert.deepStrictEqual(calls[0], ['reminders:list', { a: 1 }])
      const m = api.usePikkuMutationStub('reminders:list', {
        featureFlag: 'reminders',
      })
      assert.strictEqual(await m.o.mutationFn({ b: 2 }), 'real')
      assert.deepStrictEqual(calls[1], ['reminders:list', { b: 2 }])
    })

    test('the plain hook uses a mock only in mock mode and only when one exists', async () => {
      const dev = load({ DEV: true })
      dev.api.registerMocks(files)
      const devQuery = dev.api.usePikkuQuery('reminders:list', {})
      assert.strictEqual(await devQuery.o.queryFn(), 'real')

      const mocked = load({ VITE_MOCK: '1' })
      mocked.api.registerMocks(files)
      assert.deepStrictEqual(
        await mocked.api.usePikkuQuery('reminders:list', {}).o.queryFn(),
        [{ id: 1 }]
      )
      assert.strictEqual(
        await mocked.api.usePikkuQuery('other:rpc', {}).o.queryFn(),
        'real'
      )
    })

    test('reads the env as literal import.meta.env.* so a bundler folds the mock path away in production', () => {
      assert.match(
        segment,
        /import\.meta\.env\.DEV \|\| import\.meta\.env\.VITE_MOCK/
      )
      assert.match(segment, /import\.meta\.env\.VITE_MOCK && hasMock/)
      assert.doesNotMatch(segment, /const \w+ = \(?import\.meta/)
    })

    test('finds the default among several mocks whether a file is a plain object or wrapped as { default: file } by the bundler', async () => {
      const wrapped = Object.fromEntries(
        Object.entries(files).map(([key, file]) => [key, { default: file }])
      )
      for (const f of [files, wrapped]) {
        const { api } = load({ DEV: true })
        api.registerMocks(f)
        assert.deepStrictEqual(await api.defaultMock('reminders:list'), [
          { id: 1 },
        ])
      }
    })

    test('an addon ships mocks under the namespace the app wires, and the app overrides them', async () => {
      const addon = {
        namespace: 'studio',
        files: {
          '/addon/.mocks/listSetups/gym.json': {
            default: true,
            data: ['addon gym'],
          },
          '/addon/.mocks/listSetups/none.json': { default: false, data: [] },
          '/addon/.mocks/projectHome/home.json': {
            default: true,
            data: 'addon home',
          },
        },
      }
      const { api } = load({ DEV: true })
      api.registerMocks([addon])
      assert.deepStrictEqual(await api.defaultMock('studio:listSetups'), [
        'addon gym',
      ])
      assert.strictEqual(
        await api.defaultMock('studio:projectHome'),
        'addon home'
      )
      await assert.rejects(
        () => api.defaultMock('listSetups'),
        /No default mock/
      )

      const app = {
        files: {
          '/.mocks/studio.listSetups/gym.json': {
            default: true,
            data: ['app gym'],
          },
          '/.mocks/studio.listSetups/spa.json': {
            default: false,
            data: ['app spa'],
          },
        },
      }
      const overridden = load({ DEV: true })
      overridden.api.registerMocks([app, addon])
      assert.deepStrictEqual(
        await overridden.api.defaultMock('studio:listSetups'),
        ['app gym']
      )

      const appDefault = load({ DEV: true })
      appDefault.api.registerMocks([
        addon,
        {
          files: {
            '/.mocks/studio.listSetups/spa.json': {
              default: true,
              data: ['app spa'],
            },
          },
        },
      ])
      assert.deepStrictEqual(
        await appDefault.api.defaultMock('studio:listSetups'),
        ['app spa']
      )
    })

    test('a stub with no default mock fails loudly', async () => {
      const { api } = load({ DEV: true })
      api.registerMocks(files)
      await assert.rejects(
        () => api.defaultMock('missing:rpc'),
        /No default mock for missing:rpc/
      )
    })

    describe('types', () => {
      const dir = mkdtempSync(join(tmpdir(), 'stub-hooks-'))
      const write = (name: string, body: string) =>
        writeFileSync(join(dir, name), body)
      write(
        'pikku-rpc-map.gen.d.ts',
        `export type FlattenedRPCMap = { 'bookings:list': { input: { page: number }; output: { id: number }[] }; 'reminders:list': { input: {}; output: { id: string }[] } }
export type AgentName = string
export type AgentOutputOf<Name> = unknown`
      )
      write(
        'shims.d.ts',
        `
declare module '@tanstack/react-query' {
  export type UseQueryOptions<T, E> = { [k: string]: unknown }
  export type UseInfiniteQueryOptions<A, B, C, D, E> = { [k: string]: unknown }
  export type UseMutationOptions<T, E, V> = { [k: string]: unknown }
  export type InfiniteData<A, B> = unknown
  export const useQuery: <T, E>(o: { queryKey: unknown[]; queryFn: () => Promise<T> | T; [k: string]: unknown }) => { data?: T }
  export const useInfiniteQuery: (o: any) => any
  export const useMutation: <T, E, V>(o: { mutationFn: (v: V) => Promise<T> | T; [k: string]: unknown }) => { data?: T }
}
declare module '@pikku/react' { export const usePikkuRPC: <T>() => T; export type PikkuInstance = { rpc: any; fetch: any; [k: string]: unknown } }
interface ImportMeta { env: Record<string, any> }
`
      )
      write('api.ts', output)
      write(
        'use.ts',
        `
import { usePikkuQuery, usePikkuQueryStub, usePikkuMutationStub } from './api'
const ok = usePikkuQueryStub('reminders:list', { featureFlag: 'x', input: { a: 1 } })
const first: number | undefined = ok.data?.[0]?.id
const note: string | undefined = ok.data?.[0]?.note
usePikkuMutationStub('reminders:list', { featureFlag: 'x' })
usePikkuQueryStub('reminders:list')
usePikkuMutationStub('reminders:list')
usePikkuQuery('bookings:list', { page: 1 })
// @ts-expect-error the plain hook does not accept a name with no function
usePikkuQuery('stub:only', {})
const real = usePikkuQuery('reminders:list', {})
const realId: string | undefined = real.data?.[0]?.id
const stubId: number | undefined = ok.data?.[0]?.id
// @ts-expect-error the stub output is the mock shape, not the function's
const mixed: string | undefined = ok.data?.[0]?.id
// @ts-expect-error a stub name that has no mock
usePikkuQueryStub('nothing:here', { featureFlag: 'x' })
// @ts-expect-error the output is the mock shape
const wrong: string = ok.data?.[0]?.id
export { first, note, wrong, realId, stubId, mixed }
`
      )
      test('stub names are any RPC with a mock and the output is the inferred mock shape, not the function output', () => {
        const program = ts.createProgram(
          ['pikku-rpc-map.gen.d.ts', 'shims.d.ts', 'api.ts', 'use.ts'].map(
            (f) => join(dir, f)
          ),
          {
            noEmit: true,
            strict: true,
            skipLibCheck: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            target: ts.ScriptTarget.ES2022,
          }
        )
        const diagnostics = ts
          .getPreEmitDiagnostics(program)
          .map(
            (d) =>
              `${d.file?.fileName.split('/').pop()}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`
          )
        rmSync(dir, { recursive: true, force: true })
        assert.deepStrictEqual(diagnostics, [])
      })
    })
  })
})
