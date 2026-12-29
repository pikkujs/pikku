import {
  getInspectorBinary,
  setInspectorBinary,
  InspectorHelperError,
} from '@pikku/inspector/native'
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runCoreImportChecks } from '../../../src/functions/validate/core-import-checks.js'
import { serializeAgentTypes } from '../../../src/functions/wirings/agent/serialize-agent-types.js'
import { serializeMCPTypes } from '../../../src/functions/wirings/mcp/serialize-mcp-types.js'
import { serializeUtilsTypes } from '../../../src/functions/wirings/package/serialize-package-types.js'
import { serializeSetupTypes } from '../../../src/functions/wirings/setup/serialize-setup-types.js'
import {
  serializeScenarioStubTypes,
  serializeScenarioTypes,
} from '../../../src/functions/wirings/workflow/serialize-scenario-types.js'

const write = async (root: string, rel: string, content: string) => {
  const file = join(root, rel)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, content)
}

const project = async (pikkuConfig = '{}\n') => {
  const root = await mkdtemp(join(tmpdir(), 'pikku-core-import-'))
  await write(root, 'pikku.config.json', pikkuConfig)
  return root
}

describe('core import checks', () => {
  test('reports an incompatible inspector without aborting validation', async () => {
    const root = await project()
    await write(
      root,
      'src/a.ts',
      "import { stopSingletonServices } from '@pikku/core/lifecycle'"
    )
    const binary = getInspectorBinary()
    try {
      setInspectorBinary(() => {
        throw new InspectorHelperError('unknown method readModuleBindingsBatch')
      })
      const [finding] = await runCoreImportChecks(root)
      assert.match(finding!.message, /readModuleBindingsBatch/)
      assert.match(finding!.fixHint, /inspector/)
      assert.doesNotMatch(finding!.fixHint, /#pikku/)
    } finally {
      setInspectorBinary(binary)
    }
  })

  test('flags a wiring name taken from core and names the leaf', async () => {
    const root = await project()
    await write(
      root,
      'src/todo.function.ts',
      `import { pikkuFunc } from '@pikku/core/function'\n`
    )

    const findings = await runCoreImportChecks(root)
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.id, 'core-import')
    assert.equal(findings[0]!.severity, 'error')
    assert.match(findings[0]!.message, /@pikku\/core\/function/)
    assert.equal(
      findings[0]!.fixHint,
      "Import the same names from '#pikku/function'"
    )
  })

  test('flags the core root', async () => {
    const root = await project()
    await write(root, 'src/a.ts', `import { something } from '@pikku/core'\n`)

    const findings = await runCoreImportChecks(root)
    assert.equal(findings.length, 1)
  })

  test('maps the subpaths whose leaf is named differently', async () => {
    const root = await project()
    await write(
      root,
      'src/a.ts',
      `import { NotFoundError } from '@pikku/core/errors'\n` +
        `import { defineSecret } from '@pikku/core/secret'\n` +
        `import { defineSystemRole } from '@pikku/core/role'\n` +
        `import { pikkuAgentScorer } from '@pikku/core/agent-scorer'\n` +
        `import { defineFeatureFlags } from '@pikku/core/flag'\n` +
        `import { defineAnalyticsEvents } from '@pikku/core/analytics'\n`
    )

    const hints = (await runCoreImportChecks(root)).map((f) => f.fixHint)
    assert.deepEqual(hints, [
      "Import the same names from '#pikku/error'",
      "Import the same names from '#pikku/secrets'",
      "Import the same names from '#pikku/scopes'",
      "Import the same names from '#pikku/agent'",
      "Import the same names from '#pikku/scopes'",
      "Import the same names from '#pikku/analytics'",
    ])
  })

  test('points the scenario surface at the entry this project maps', async () => {
    const root = await project()
    await write(
      root,
      'package.json',
      JSON.stringify({ imports: { '#pikku/scenario': './.pikku/x.ts' } })
    )
    await write(
      root,
      'tests/a.ts',
      `import { requireVirtualUser } from '@pikku/test/scenario'\n`
    )

    const findings = await runCoreImportChecks(root)
    assert.equal(
      findings[0]!.fixHint,
      "Import the same names from '#pikku/scenario'"
    )
  })

  test('falls back to the generated scenarios leaf', async () => {
    const root = await project()
    await write(root, 'package.json', '{}')
    await write(
      root,
      'tests/a.ts',
      `import { VIRTUAL_USERS } from '@pikku/core/virtual-user'\n`
    )

    const findings = await runCoreImportChecks(root)
    assert.equal(
      findings[0]!.fixHint,
      "Import the same names from '#pikku/scenarios'"
    )
  })

  test('reports a subpath with no leaf as a generator gap', async () => {
    const root = await project()
    await write(
      root,
      'src/a.ts',
      `import { parseDurationString } from '@pikku/core/utils'\n`
    )

    const findings = await runCoreImportChecks(root)
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.fixHint, /gap in what the CLI emits/)
  })

  test('accepts the service implementations bootstrap picks', async () => {
    const root = await project()
    await write(
      root,
      'src/services.ts',
      `import { LocalSecretService, ConsoleLogger } from '@pikku/core/services'\n` +
        `import { defineGraph } from '@pikku/core/graph'\n` +
        `import { defineTimeSeries } from '@pikku/core/time-series'\n` +
        `import { LocalMeta } from '@pikku/core/services/local-meta'\n`
    )

    assert.deepEqual(await runCoreImportChecks(root), [])
  })

  test('only addons may bind incident and telemetry service contracts directly', async () => {
    for (const addon of [false, true]) {
      const root = await project(
        addon ? '{"addon":{"extension":"embedded"}}' : '{}'
      )
      await write(
        root,
        'src/stage.ts',
        `import { readIncidentFailures } from '@pikku/core/incidents'
import type { TelemetryStore } from '@pikku/core/telemetry-store'
import { readRoots } from '@pikku/core/incidents/telemetry'
`
      )
      const findings = await runCoreImportChecks(root)
      assert.equal(findings.length, addon ? 1 : 3)
      assert.ok(
        findings.some((f) =>
          f.message.includes('@pikku/core/incidents/telemetry')
        )
      )
    }
  })

  test('accepts the primitive entry point in apps and addons, keeping internal bindings private', async () => {
    for (const config of ['{}', '{"addon":true}']) {
      const root = await project(config)
      await write(
        root,
        'src/primitive.ts',
        `import { definePrimitive, defineSystem, defineComponent } from '@pikku/core/primitive'\n` +
          `import { projectSystem } from '@pikku/core/internal/primitive'\n`
      )
      const findings = await runCoreImportChecks(root)
      assert.equal(findings.length, 1)
      assert.match(findings[0]!.message, /@pikku\/core\/internal\/primitive/)
    }
  })

  test('accepts the collection declaration, which the CLI loads before any leaf', async () => {
    const root = await project()
    await write(
      root,
      'db/collections.ts',
      `import { defineCollections } from '@pikku/core/collections'\n`
    )
    await write(root, 'db/other.ts', `import x from '@pikku/core/scope'\n`)

    const findings = await runCoreImportChecks(root)
    assert.equal(findings.length, 1)
    assert.match(findings[0]!.message, /@pikku\/core\/scope/)
  })

  test('accepts outgoing webhook declarations with no generated leaf', async () => {
    const root = await project()
    await write(
      root,
      'src/outgoing.ts',
      "import { defineOutgoingWebhook } from '@pikku/core/webhook'\n"
    )
    assert.deepEqual(await runCoreImportChecks(root), [])
  })

  test('accepts the alias', async () => {
    const root = await project()
    await write(
      root,
      'src/a.ts',
      `import { pikkuFunc } from '#pikku/function'\n` +
        `import { Kysely } from '@pikku/kysely'\n`
    )

    assert.deepEqual(await runCoreImportChecks(root), [])
  })

  test('ignores generated output, declarations and dependencies', async () => {
    const root = await project()
    await write(
      root,
      'src/a.gen.ts',
      `import { pikkuFunc } from '@pikku/core/function'\n`
    )
    await write(
      root,
      'src/application-types.d.ts',
      `import type { CoreConfig } from '@pikku/core/types'\n`
    )
    await write(
      root,
      '.pikku/a.ts',
      `import { pikkuFunc } from '@pikku/core/function'\n`
    )
    await write(
      root,
      'node_modules/dep/index.ts',
      `import { pikkuFunc } from '@pikku/core/function'\n`
    )

    assert.deepEqual(await runCoreImportChecks(root), [])
  })

  test('honours the lint severity, including off', async () => {
    const source = `import { wireHTTP } from '@pikku/core/http'\n`

    const warned = await project('{ "lint": { "coreImport": "warn" } }\n')
    await write(warned, 'src/a.ts', source)
    const findings = await runCoreImportChecks(warned)
    assert.equal(findings[0]!.severity, 'warn')

    const off = await project('{ "lint": { "coreImport": "off" } }\n')
    await write(off, 'src/a.ts', source)
    assert.deepEqual(await runCoreImportChecks(off), [])
  })

  test('reads re-exports as well as imports', async () => {
    const root = await project()
    await write(root, 'src/a.ts', `export * from '@pikku/core/workflow'\n`)

    assert.equal((await runCoreImportChecks(root)).length, 1)
  })

  test('leaves a nested Pikku project to its own run', async () => {
    const root = await project()
    await write(root, 'packages/addon-x/pikku.config.json', '{}\n')
    await write(
      root,
      'packages/addon-x/src/a.ts',
      `import { NotFoundError } from '@pikku/core/errors'\n`
    )

    assert.deepEqual(await runCoreImportChecks(root), [])
    assert.equal(
      (await runCoreImportChecks(join(root, 'packages/addon-x'))).length,
      1
    )
  })

  test('points an addon at its own leaves under #pikku/addon', async () => {
    const root = await project('{ "addon": { "displayName": "X" } }\n')
    await write(
      root,
      'src/a.ts',
      `import { NotFoundError } from '@pikku/core/errors'\n`
    )

    const hints = (await runCoreImportChecks(root)).map((f) => f.fixHint)
    assert.deepEqual(hints, ["Import the same names from '#pikku/addon/error'"])
  })

  test('points @pikku/core/db at the db leaf, and an addon at its own', async () => {
    const app = await project()
    await write(
      app,
      'db/tables.ts',
      `import { defineTables } from '@pikku/core/db'\n` +
        `import type { ColumnAnnotation } from '@pikku/core/db'\n`
    )
    const hints = (await runCoreImportChecks(app)).map((f) => f.fixHint)
    assert.deepEqual(hints, [
      "Import the same names from '#pikku/db'",
      "Import the same names from '#pikku/db'",
    ])

    const addon = await project('{ "addon": { "displayName": "X" } }\n')
    await write(
      addon,
      'db/tables.ts',
      `import { defineTables } from '@pikku/core/db'\n`
    )
    assert.deepEqual(
      (await runCoreImportChecks(addon)).map((f) => f.fixHint),
      ["Import the same names from '#pikku/addon/db'"]
    )
  })

  test('accepts defineTables imported from the db leaf', async () => {
    const root = await project()
    await write(
      root,
      'db/tables.ts',
      `import { defineTables } from '#pikku/db'\n`
    )
    assert.deepEqual(await runCoreImportChecks(root), [])
  })

  test('reads the lint severity from the root when the package is the main one', async () => {
    const source = `import { wireHTTP } from '@pikku/core/http'\n`
    const main = 'packages/functions'

    const off = await project('{ "lint": { "coreImport": "off" } }\n')
    await write(off, `${main}/pikku.config.json`, '{ "main": true }\n')
    await write(off, `${main}/src/a.ts`, source)
    assert.deepEqual(await runCoreImportChecks(join(off, main)), [])

    const warned = await project('{ "lint": { "coreImport": "warn" } }\n')
    await write(warned, `${main}/pikku.config.json`, '{ "main": true }\n')
    await write(warned, `${main}/src/a.ts`, source)
    const findings = await runCoreImportChecks(join(warned, main))
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.severity, 'warn')
  })

  test('names the root config in the hint when the package is the main one', async () => {
    const root = await project('{}\n')
    const main = 'packages/functions'
    await write(root, `${main}/pikku.config.json`, '{ "main": true }\n')
    await write(
      root,
      `${main}/src/a.ts`,
      `import { parseDurationString } from '@pikku/core/utils'\n`
    )

    const [finding] = await runCoreImportChecks(join(root, main))
    assert.match(
      finding!.fixHint,
      /set "lint": \{ "coreImport": "off" \} in \.\.\/\.\.\/pikku\.config\.json$/
    )
  })

  test("keeps an addon on its own lint settings, not the root's", async () => {
    const root = await project('{ "lint": { "coreImport": "off" } }\n')
    const addon = 'packages/addon-x'
    await write(
      root,
      `${addon}/pikku.config.json`,
      '{ "addon": { "displayName": "X" }, "lint": { "coreImport": "warn" } }\n'
    )
    await write(
      root,
      `${addon}/src/a.ts`,
      `import { NotFoundError } from '@pikku/core/errors'\n`
    )

    const findings = await runCoreImportChecks(join(root, addon))
    assert.equal(findings.length, 1)
    assert.equal(findings[0]!.severity, 'warn')
  })

  describe('hints a leaf that exports the names', () => {
    for (const [statement, expected] of [
      ["import { hmacSha256Hex } from '@pikku/core/hmac'", 'gap'],
      [
        "import { timingSafeStringEqual as equal } from '@pikku/core/hmac'",
        '#pikku/utils',
      ],
      [
        "import { hmacSha256Hex as timingSafeStringEqual } from '@pikku/core/hmac'",
        'gap',
      ],
      [
        "import { onShutdownSignals, stopSingletonServices } from '@pikku/core/lifecycle'",
        'gap',
      ],
      [
        "import type { PlatformServicesContext } from '@pikku/core/lifecycle'",
        '#pikku/setup',
      ],
      ["import * as lifecycle from '@pikku/core/lifecycle'", 'gap'],
      [
        "import lifecycle, { pikkuPlatformServices } from '@pikku/core/lifecycle'",
        'gap',
      ],
    ] as const) {
      test(statement, async () => {
        const root = await project()
        await write(root, 'src/a.ts', statement)
        const [finding] = await runCoreImportChecks(root)
        assert.ok(finding!.fixHint.includes(expected), finding!.fixHint)
      })
    }

    test('matches each import and re-export against its own original names', async () => {
      const root = await project()
      await write(
        root,
        'src/a.ts',
        `
        import { stopSingletonServices } from '@pikku/core/lifecycle'
        export { onShutdownSignals as pikkuPlatformServices } from '@pikku/core/lifecycle'
        export { pikkuPlatformServices as platform } from '@pikku/core/lifecycle'
        export * from '@pikku/core/lifecycle'
        import { onShutdownSignals } from '@pikku/core/lifecycle'
      `
      )
      const findings = await runCoreImportChecks(root)
      assert.deepEqual(
        findings.map(({ fixHint }) => fixHint.includes('#pikku/setup')),
        [true, false, true, false, false]
      )
    })

    test('an addon cannot import the host lifecycle controls', async () => {
      const root = await project('{ "addon": { "displayName": "X" } }')
      await write(
        root,
        'src/a.ts',
        "import { stopSingletonServices } from '@pikku/core/lifecycle'"
      )
      const [finding] = await runCoreImportChecks(root)
      assert.match(finding!.fixHint, /gap in what the CLI emits/)
    })

    const leafSources: Record<string, string[]> = {
      '#pikku/setup': [serializeSetupTypes('a', 'b', 'c', 'd')],
      '#pikku/agent': [serializeAgentTypes('a', 'b', 'c', 'd', 'e', 'f')],
      '#pikku/mcp': [serializeMCPTypes('a', 'b', 'c')],
      '#pikku/addon/mcp': [serializeMCPTypes('a', 'b', 'c', { addon: true })],
      '#pikku/scenarios': [
        serializeScenarioTypes('a', 'b', 'c', 'd', 'e'),
        serializeScenarioStubTypes('e'),
      ],
      '#pikku/utils': [serializeUtilsTypes()],
    }

    const exportsName = (source: string, name: string) =>
      [...source.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)].some((match) =>
        match[1]!
          .split(',')
          .map((entry) => entry.trim().replace(/^type\s+/, ''))
          .includes(name)
      )

    const cases: [string, string[], string?][] = [
      ['@pikku/core/agent', ['resolveModelAlias', 'runAgent']],
      [
        '@pikku/core/virtual-user/conversation',
        ['runConversation', 'TargetAgentDriver', 'VirtualUserLLM'],
      ],
      ['@pikku/core/mcp', ['getMCPToolsMeta', 'runMCPTool', 'MCPError']],
      [
        '@pikku/core/mcp',
        ['getMCPToolsMeta', 'runMCPTool', 'MCPError'],
        '{ "addon": { "displayName": "X" } }\n',
      ],
      ['@pikku/core/schema', ['getSchema']],
      ['@pikku/core/hmac', ['timingSafeStringEqual']],
      [
        '@pikku/core/lifecycle',
        [
          'pikkuPlatformServices',
          'stopSingletonServices',
          'PlatformServicesContext',
        ],
      ],
    ]

    for (const [subpath, names, config] of cases) {
      test(`${names.join(', ')} from ${subpath}${config ? ' in an addon' : ''}`, async () => {
        const root = await project(config)
        await write(root, 'package.json', '{}')
        await write(
          root,
          'src/a.ts',
          `import { ${names.join(', ')} } from '${subpath}'\n`
        )

        const [finding] = await runCoreImportChecks(root)
        const alias = /from '([^']+)'$/.exec(finding!.fixHint)?.[1]
        assert.ok(alias, `no leaf hinted for ${subpath}: ${finding!.fixHint}`)
        const sources = leafSources[alias]
        assert.ok(sources, `no serializer known for ${alias}`)
        for (const source of sources) {
          for (const name of names) {
            assert.ok(
              exportsName(source, name),
              `${alias} does not export ${name}`
            )
          }
        }
      })
    }
  })
})
