import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serializeTypedRPCMap } from '../../../../src/functions/wirings/rpc/serialize-typed-rpc-map.js'

describe('serializeTypedRPCMap', () => {
  const logger = {
    warn: () => {},
    info: () => {},
    debug: () => {},
    error: () => {},
    diagnostic: () => {},
    critical: () => {},
    hasCriticalErrors: () => false,
  } as any

  const emptyTypesMap = {
    customTypes: new Map(),
    getTypeMeta: () => {
      throw new Error('type not found')
    },
  } as any

  test('uses strict voidish detection for RPCInvoke and RPCMesh', () => {
    const result = serializeTypedRPCMap(
      logger,
      '/tmp/pikku-rpc-map.gen.d.ts',
      {},
      emptyTypesMap,
      { health: 'health', list: 'list' },
      {
        health: { inputType: 'void', outputType: 'string' },
        list: { inputType: 'any', outputType: 'string' },
      },
      '/tmp/pikku-custom-types.gen.d.ts'
    )

    assert.match(result, /type IsAny<T> = 0 extends \(1 & T\) \? true : false/)
    assert.match(result, /type IsVoidishInput<T> = IsAny<T> extends true/)
    assert.match(
      result,
      /\.\.\.args: IsVoidishInput<FlattenedRPCMap\[Name\]\['input'\]> extends true/
    )
  })

  describe('the exposed map narrows each addon to the functions the host exposes', () => {
    const declarations = new Map([
      ['tools', { package: '@x/tools' }],
      ['hidden', { package: '@x/hidden' }],
      ['all', { package: '@x/all' }],
    ]) as any
    const serialize = (addonExposed?: Record<string, string[]>) =>
      serializeTypedRPCMap(
        logger,
        '/tmp/pikku-rpc-map.gen.d.ts',
        {},
        emptyTypesMap,
        {},
        {},
        '/tmp/pikku-custom-types.gen.d.ts',
        declarations,
        undefined,
        undefined,
        undefined,
        addonExposed
      )

    test('a namespace with exposed functions is a Pick of exactly those', () => {
      const result = serialize({
        tools: ['greet', 'wave'],
        hidden: [],
        all: [],
      })
      assert.match(
        result,
        /PrefixKeys<Pick<ToolsRPCMap, Extract<keyof ToolsRPCMap, 'greet' \| 'wave'>>, 'tools'>/
      )
    })

    test('a namespace with none exposed brings no keys', () => {
      const result = serialize({ tools: ['greet'], hidden: [], all: [] })
      assert.match(result, /PrefixKeys<\{\}, 'hidden'>/)
    })

    test('without a narrowing a namespace brings its whole map', () => {
      const result = serialize()
      assert.match(result, /PrefixKeys<ToolsRPCMap, 'tools'>/)
      assert.match(result, /PrefixKeys<HiddenRPCMap, 'hidden'>/)
    })

    test('a namespace the narrowing does not name brings its whole map', () => {
      assert.match(
        serialize({ tools: ['greet'] }),
        /PrefixKeys<AllRPCMap, 'all'>/
      )
    })
  })

  test('agent run and approve resolve to a result carrying status and pendingApprovals', () => {
    const result = serializeTypedRPCMap(
      logger,
      '/tmp/pikku-rpc-map.gen.d.ts',
      {},
      emptyTypesMap,
      {},
      {},
      '/tmp/pikku-custom-types.gen.d.ts'
    )

    assert.match(
      result,
      /\| \{ status\?: undefined; pendingApprovals\?: undefined \}\n  \| \{ status: 'suspended'; pendingApprovals: AgentPendingApproval\[\] \}/
    )
    assert.match(
      result,
      /export type TypedAgentRun = <Name extends AgentName>\([\s\S]*?\) => Promise<AgentRunResult<AgentOutputOf<Name>>>/
    )
    assert.match(
      result,
      /export type TypedAgentApprove = <Name extends AgentName>\(\n  name: Name,\n  input: AgentApproveInput\n\) => Promise<AgentRunResult<AgentOutputOf<Name>>>/
    )
  })

  test('a wireRemoteAddon namespace imports the addon .remote.gen map, not .internal.gen', () => {
    const result = serializeTypedRPCMap(
      logger,
      '/tmp/pikku-rpc-map.gen.d.ts',
      {},
      emptyTypesMap,
      {},
      {},
      '/tmp/pikku-custom-types.gen.d.ts',
      new Map([
        ['registry', { package: '@pikkustudio/addon-registry', remote: true }],
      ])
    )

    assert.match(
      result,
      /import type \{ RPCMap as RegistryRPCMap \} from '@pikkustudio\/addon-registry\/\.pikku\/rpc\/pikku-rpc-wirings-map\.remote\.gen\.js'/
    )
    assert.doesNotMatch(result, /internal\.gen\.js'/)
    assert.match(result, /PrefixKeys<RegistryRPCMap, 'registry'>/)
  })

  test('a local wireAddon namespace still imports the .internal.gen map', () => {
    const result = serializeTypedRPCMap(
      logger,
      '/tmp/pikku-rpc-map.gen.d.ts',
      {},
      emptyTypesMap,
      {},
      {},
      '/tmp/pikku-custom-types.gen.d.ts',
      new Map([['slack', { package: '@pikku/addon-slack' }]])
    )

    assert.match(
      result,
      /import type \{ RPCMap as SlackRPCMap \} from '@pikku\/addon-slack\/\.pikku\/rpc\/pikku-rpc-wirings-map\.internal\.gen\.js'/
    )
  })

  test('the agent input comes from core rather than a local copy of it', () => {
    const result = serializeTypedRPCMap(
      logger,
      '/tmp/pikku-rpc-map.gen.d.ts',
      {},
      emptyTypesMap,
      {},
      {},
      '/tmp/pikku-custom-types.gen.d.ts'
    )

    assert.match(
      result,
      /import type \{ AgentInput \} from '@pikku\/core\/agent'/
    )
    // A second declaration drops every optional field the runner honours —
    // model, temperature, attachments, context — from the call site.
    assert.doesNotMatch(result, /interface AgentInput/)
  })

  test('a versioned remote addon imports its maps from the synced SDK', () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'pikku-rpc-map-sdk-'))
    const name = '@pikkustudio/addon-registry'
    try {
      const integrity = 'sha512-AAAA'
      writeFileSync(
        join(rootDir, 'pikku-addons.lock'),
        JSON.stringify({
          lockfileVersion: 1,
          sdks: { [name]: { range: '^1.4.0', version: '1.4.2', integrity } },
        })
      )
      const sdk = join(rootDir, '.pikku', 'remote', `${name}@1.4.2`)
      mkdirSync(sdk, { recursive: true })
      writeFileSync(
        join(sdk, 'manifest.json'),
        JSON.stringify({ name, version: '1.4.2' })
      )
      writeFileSync(join(sdk, '.integrity'), integrity)

      const result = serializeTypedRPCMap(
        logger,
        join(rootDir, '.pikku', 'rpc', 'pikku-rpc-wirings-map.gen.d.ts'),
        {},
        emptyTypesMap,
        {},
        {},
        join(rootDir, '.pikku', 'pikku-custom-types.gen.d.ts'),
        new Map([
          ['registry', { package: name, range: '^1.4.0', remote: true }],
        ]),
        undefined,
        undefined,
        rootDir
      )

      assert.ok(
        result.includes(
          `import type { RPCMap as RegistryRPCMap } from '../remote/${name}@1.4.2/rpc/pikku-rpc-wirings-map.remote.gen.js'`
        )
      )
      assert.ok(
        result.includes(
          `import type { AgentMap as RegistryAgentMap } from '../remote/${name}@1.4.2/agent/pikku-agent-map.gen.d.js'`
        )
      )
    } finally {
      rmSync(rootDir, { recursive: true, force: true })
    }
  })
})
