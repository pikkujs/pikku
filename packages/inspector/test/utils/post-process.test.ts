import type { CredentialOverrideMeta } from '../../src/types.js'
import { strict as assert } from 'assert'
import { describe, test } from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  aggregateRequiredServices,
  validateSecretOverrides,
  validateCredentialOverrides,
  validateAddonUses,
  validateAddonContentGrants,
  validateVariableOverrides,
  validateRemoteAddonDependencies,
  validateRemoteAddonAuth,
  validateAgentToolReferences,
  validateAgentModels,
  validateSchemaReferences,
  proseOpensWithVirtualUser,
} from '../../src/utils/post-process.js'
import { ErrorCode } from '../../src/error-codes.js'
import type { InspectorState, InspectorLogger } from '../../src/types.js'
import { TypesMap } from '../../src/types-map.js'

const makeCriticalLogger = () => {
  const criticals: { code: string; message: string }[] = []
  const logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    critical: (code: any, message: string) =>
      criticals.push({ code: String(code), message }),
    diagnostic: () => {},
  } as unknown as InspectorLogger
  return { logger, criticals }
}

const makeOverrideState = (
  kind: 'secrets' | 'credentials' | 'variables',
  declaredNames: string[],
  overrides: Record<string, string>,
  overrideKey: 'secretOverrides' | 'credentialOverrides' | 'variableOverrides'
): InspectorState =>
  ({
    rpc: {
      wireAddonDeclarations: new Map([
        [
          'slack-marketing',
          { package: '@addon/slack', [overrideKey]: overrides },
        ],
      ]),
    },
    secrets: {
      definitions:
        kind === 'secrets' ? declaredNames.map((name) => ({ name })) : [],
    },
    credentials: {
      definitions:
        kind === 'credentials' ? declaredNames.map((name) => ({ name })) : [],
    },
    variables: {
      definitions:
        kind === 'variables' ? declaredNames.map((name) => ({ name })) : [],
    },
  }) as unknown as InspectorState

const makeGrantState = (
  kind: 'secrets' | 'credentials',
  declaredNames: string[],
  decl: {
    secretGrants?: string[]
    credentialGrants?: string[]
    secretOverrides?: Record<string, string>
    credentialOverrides?: Record<string, CredentialOverrideMeta>
  }
): InspectorState =>
  ({
    rpc: {
      wireAddonDeclarations: new Map([
        ['slack-marketing', { package: '@addon/slack', ...decl }],
      ]),
    },
    secrets: {
      definitions:
        kind === 'secrets' ? declaredNames.map((name) => ({ name })) : [],
    },
    credentials: {
      definitions:
        kind === 'credentials' ? declaredNames.map((name) => ({ name })) : [],
    },
    variables: { definitions: [] },
  }) as unknown as InspectorState

function makeState(
  overrides: {
    usedFunctions?: string[]
    functionsMeta?: Record<string, any>
    addonFunctions?: Record<string, Record<string, any>>
    addonRequiredParentServices?: string[]
    authServices?: string[]
    graphMeta?: Record<string, any>
    scopeDefinitions?: any[]
    flagDefinitions?: any[]
    analytics?: any[]
    credentialDefinitions?: any[]
    webhookSourceMeta?: Record<string, any>
  } = {}
): InspectorState {
  return {
    serviceAggregation: {
      requiredServices: new Set<string>(),
      usedFunctions: new Set(overrides.usedFunctions ?? []),
      usedMiddleware: new Set<string>(),
      usedPermissions: new Set<string>(),
      allSingletonServices: [],
      allWireServices: [],
    },
    functions: { meta: overrides.functionsMeta ?? {} },
    middleware: { definitions: {}, tagMiddleware: new Map() },
    permissions: { definitions: {} },
    http: {
      meta: {
        get: {},
        post: {},
        put: {},
        patch: {},
        delete: {},
        head: {},
        options: {},
      },
      routeMiddleware: new Map(),
    },
    channels: { meta: {} },
    queueWorkers: { meta: {} },
    scheduledTasks: { meta: {} },
    mcpEndpoints: { toolsMeta: {}, promptsMeta: {}, resourcesMeta: {} },
    agents: { agentsMeta: {} },
    workflows: { meta: {}, graphMeta: overrides.graphMeta ?? {} },
    triggers: { webhookSourceMeta: overrides.webhookSourceMeta ?? {} },
    wireServicesMeta: new Map(),
    rpc: { internalMeta: {}, exposedMeta: {} },
    scopes: { definitions: overrides.scopeDefinitions ?? [] },
    featureFlags: { definitions: overrides.flagDefinitions ?? [] },
    ...(overrides.analytics ? { analytics: overrides.analytics } : {}),
    ...(overrides.credentialDefinitions
      ? { credentials: { definitions: overrides.credentialDefinitions } }
      : {}),
    addonFunctions: overrides.addonFunctions ?? {},
    addonRequiredParentServices: overrides.addonRequiredParentServices ?? [],
    auth: overrides.authServices
      ? {
          definition: {
            services: { optimized: true, services: overrides.authServices },
          },
        }
      : {},
  } as unknown as InspectorState
}

const CONSOLE_PARENT_SERVICES = [
  'metaService',
  'agentRunner',
  'deploymentService',
  'credentialService',
]

describe('aggregateRequiredServices — synthetic workflow queue workers', () => {
  const graphMeta = {
    orderWorkflow: {
      name: 'orderWorkflow',
      source: 'dsl',
      nodes: { 'step-1': { rpcName: 'chargeCard' } },
    },
    loginScenario: {
      name: 'loginScenario',
      source: 'scenario',
      nodes: { 'step-1': { rpcName: 'opensPage' } },
    },
  }

  // A scenario IS a workflow, so it used to be handed an orchestrator queue
  // worker in the app's queue meta — which the app bootstrap registers and every
  // deployed bundle therefore carries, leaving a provider to create a production
  // queue named after a test. Nothing dispatches a scenario through a queue:
  // `pikku scenario run` executes its steps in-process.
  test('a scenario gets no orchestrator queue worker', () => {
    const state = makeState({ graphMeta })
    aggregateRequiredServices(state)
    assert.deepEqual(Object.keys(state.queueWorkers.meta), [
      'wf-orchestrator-order-workflow',
    ])
  })
})

describe('aggregateRequiredServices — per-function addon services', () => {
  test('a used addon function adds only its own parent services', () => {
    const state = makeState({
      usedFunctions: ['console:getSchema'],
      addonFunctions: {
        console: {
          getSchema: {
            services: { optimized: true, services: ['metaService'] },
          },
          runAgent: {
            services: {
              optimized: true,
              services: ['agentRunner', 'deploymentService'],
            },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('metaService'))
    assert.ok(!required.has('agentRunner'))
    assert.ok(!required.has('deploymentService'))
    assert.ok(!required.has('credentialService'))
  })

  test('an addon-created service falls back to the full parent blanket', () => {
    const state = makeState({
      usedFunctions: ['console:editCode'],
      addonFunctions: {
        console: {
          editCode: {
            services: {
              optimized: true,
              services: ['codeEditService', 'metaService'],
            },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    for (const service of CONSOLE_PARENT_SERVICES) {
      assert.ok(required.has(service), `expected blanket to add ${service}`)
    }
  })

  test('missing services meta (old addon build) falls back to the blanket', () => {
    const state = makeState({
      usedFunctions: ['console:getSchema'],
      addonFunctions: { console: { getSchema: {} } },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    for (const service of CONSOLE_PARENT_SERVICES) {
      assert.ok(required.has(service), `expected blanket to add ${service}`)
    }
  })

  test('a bare project function colliding with an addon function name adds nothing', () => {
    const state = makeState({
      usedFunctions: ['getAgentThreads'],
      functionsMeta: {
        getAgentThreads: {
          services: { optimized: true, services: ['kysely'] },
        },
      },
      addonFunctions: {
        console: {
          getAgentThreads: {
            services: { optimized: true, services: ['metaService'] },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('kysely'))
    assert.ok(!required.has('metaService'))
    assert.ok(!required.has('agentRunner'))
  })

  test('no used addon functions adds no parent services', () => {
    const state = makeState({
      usedFunctions: ['listTasks'],
      functionsMeta: {
        listTasks: { services: { optimized: true, services: ['kysely'] } },
      },
      addonFunctions: {
        console: {
          getSchema: {
            services: { optimized: true, services: ['metaService'] },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(!required.has('metaService'))
    assert.ok(!required.has('agentRunner'))
  })

  test('internal services in addon function meta never force the blanket', () => {
    const state = makeState({
      usedFunctions: ['console:getSchema'],
      addonFunctions: {
        console: {
          getSchema: {
            services: {
              optimized: true,
              services: ['metaService', 'rpc', 'channel'],
            },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('metaService'))
    assert.ok(!required.has('agentRunner'))
    assert.ok(!required.has('rpc'))
  })

  test('default framework services in addon function meta never force the blanket', () => {
    const state = makeState({
      usedFunctions: ['ext:goodbye'],
      addonFunctions: {
        ext: {
          goodbye: {
            services: { optimized: true, services: ['logger', 'config'] },
          },
        },
      },
      addonRequiredParentServices: ['greetingStore', 'auditSink'],
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(!required.has('greetingStore'))
    assert.ok(!required.has('auditSink'))
  })

  test('a ref()-wired route (inline id + namespaced target) aggregates the target services', () => {
    const state = makeState({
      usedFunctions: [
        'http:get:/workflow-run/stream',
        'console:streamWorkflowRun',
      ],
      functionsMeta: {
        'http:get:/workflow-run/stream': {
          services: { optimized: false, services: [] },
        },
      },
      addonFunctions: {
        console: {
          streamWorkflowRun: {
            services: { optimized: true, services: ['metaService'] },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('metaService'))
    assert.ok(!required.has('agentRunner'))
  })

  test('multiple used addon functions union their parent services', () => {
    const state = makeState({
      usedFunctions: ['console:getSchema', 'console:runAgent'],
      addonFunctions: {
        console: {
          getSchema: {
            services: { optimized: true, services: ['metaService'] },
          },
          runAgent: {
            services: { optimized: true, services: ['agentRunner'] },
          },
        },
      },
      addonRequiredParentServices: CONSOLE_PARENT_SERVICES,
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('metaService'))
    assert.ok(required.has('agentRunner'))
    assert.ok(!required.has('deploymentService'))
    assert.ok(!required.has('credentialService'))
  })
})

describe('aggregateRequiredServices — incomingWebhookService an addon forwards', () => {
  const adminAddon = (extra: Record<string, any> = {}) => ({
    usedFunctions: [
      'admin:listIncomingWebhookReceipts',
      'admin:listScopes',
      ...Object.keys(extra).map((id) => `admin:${id}`),
    ],
    addonFunctions: {
      admin: {
        listIncomingWebhookReceipts: {
          services: { optimized: true, services: ['incomingWebhookService'] },
        },
        listScopes: {
          services: { optimized: true, services: ['scopeService'] },
        },
        ...extra,
      },
    },
    addonRequiredParentServices: ['scopeService', 'incomingWebhookService'],
  })

  test('is not required when the app wires no incoming webhook', () => {
    const state = makeState(adminAddon())
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(!required.has('incomingWebhookService'))
    assert.ok(required.has('scopeService'))
  })

  test('is not required through the parent blanket either', () => {
    const state = makeState(
      adminAddon({
        ownStore: { services: { optimized: true, services: ['addonStore'] } },
      })
    )
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(!required.has('incomingWebhookService'))
    assert.ok(required.has('scopeService'))
  })

  test('is required when the app wires a webhook source', () => {
    const state = makeState({
      ...adminAddon(),
      functionsMeta: { 'http:post:/webhooks/stripe': {} },
      webhookSourceMeta: {
        stripe: { method: 'post', route: '/webhooks/stripe' },
      },
    })
    aggregateRequiredServices(state)
    assert.ok(
      state.serviceAggregation.requiredServices.has('incomingWebhookService')
    )
  })

  test('is required when a webhook source accepts several methods', () => {
    const state = makeState({
      ...adminAddon(),
      functionsMeta: { 'http:post:/webhooks/meta': {} },
      webhookSourceMeta: {
        meta: { method: ['get', 'post'], route: '/webhooks/meta' },
      },
    })
    aggregateRequiredServices(state)
    assert.ok(
      state.serviceAggregation.requiredServices.has('incomingWebhookService')
    )
  })
})

describe('aggregateRequiredServices — the auth factory’s own services', () => {
  test('an auth definition contributes its services before its handler exists', () => {
    // The state a clean checkout produces: the project declares
    // `pikkuBetterAuth`, so the definition is inspected, but the handler the CLI
    // generates from it has not been written yet — so nothing in functions.meta
    // mentions the services `authorize` reads.
    const state = makeState({ authServices: ['kysely', 'jwt'] })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('kysely'))
    assert.ok(required.has('jwt'))
  })

  test('a project without auth is unaffected', () => {
    const state = makeState()
    aggregateRequiredServices(state)
    assert.equal(state.serviceAggregation.requiredServices.size, 0)
  })
})

describe('aggregateRequiredServices — scopes imply the service that resolves them', () => {
  // Nothing in a project destructures `scopeService` — the generated auth layer
  // reaches it — so the declaration is the only signal there is. Without this,
  // `pikku db generate` would leave a project that declares scopes with no
  // tables to grant them in.
  test('a declared scope requires scopeService', () => {
    const state = makeState({ scopeDefinitions: [{ id: 'admin' }] })
    aggregateRequiredServices(state)
    assert.ok(state.serviceAggregation.requiredServices.has('scopeService'))
  })

  test('a project that declares none does not', () => {
    const state = makeState()
    aggregateRequiredServices(state)
    assert.ok(!state.serviceAggregation.requiredServices.has('scopeService'))
  })
})

describe('override validation resolves the override target (value), not the logical key', () => {
  test('validateSecretOverrides accepts an override whose value is a declared secret', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'secrets',
      ['slack_marketing_secret'],
      { slack: 'slack_marketing_secret' },
      'secretOverrides'
    )
    validateSecretOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateSecretOverrides flags an override whose value is not declared', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'secrets',
      ['slack_marketing_secret'],
      { slack: 'ghost_secret' },
      'secretOverrides'
    )
    validateSecretOverrides(logger, state)
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /ghost_secret/)
  })

  test('validateCredentialOverrides accepts an override whose value is a declared credential', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'credentials',
      ['marketing_cred'],
      { slack: 'marketing_cred' },
      'credentialOverrides'
    )
    validateCredentialOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateAddonUses accepts a wired addon from the declared package', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'credentials',
      [],
      {},
      'credentialOverrides'
    )
    state.rpc.wireAddonDeclarations.set('mail', {
      package: '@a/mail',
      uses: { '@a/stripe': 'stripe' },
    } as never)
    state.rpc.wireAddonDeclarations.set('stripe', {
      package: '@a/stripe',
    } as never)
    validateAddonUses(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateAddonUses flags an addon that is not wired or wired from another package', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'credentials',
      [],
      {},
      'credentialOverrides'
    )
    state.rpc.wireAddonDeclarations.set('mail', {
      package: '@a/mail',
      uses: { '@a/stripe': 'stripe', '@a/crm': 'other' },
    } as never)
    state.rpc.wireAddonDeclarations.set('other', {
      package: '@a/other',
    } as never)
    validateAddonUses(logger, state)
    assert.equal(criticals.length, 2)
  })

  const aliasState = (uses: Record<string, string>, stripePackage: string) => {
    const state = makeOverrideState(
      'credentials',
      [],
      {},
      'credentialOverrides'
    )
    state.rpc.wireAddonDeclarations.set('mail', {
      package: '@a/mail',
      uses,
      declaredUses: ['stripe'],
      dependencies: [
        { alias: 'stripe', package: '@a/addon-stripe', range: '^0.12.0' },
      ],
    } as never)
    state.rpc.wireAddonDeclarations.set('payments', {
      package: stripePackage,
    } as never)
    return state
  }

  test('validateAddonUses accepts an alias mapped to an instance of its declared package', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAddonUses(
      logger,
      aliasState({ stripe: 'payments' }, '@a/addon-stripe')
    )
    assert.deepEqual(criticals, [])
  })

  test('validateAddonUses flags an alias mapped to an instance of another package (PKU347)', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAddonUses(
      logger,
      aliasState({ stripe: 'payments' }, '@a/addon-paypal')
    )
    assert.deepEqual(
      criticals.map((c) => c.code),
      ['PKU347']
    )
    assert.match(criticals[0]!.message, /@a\/addon-stripe as 'stripe'/)
  })

  test('validateAddonUses refuses a mapping the addon never declared (PKU355)', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAddonUses(
      logger,
      aliasState({ stripe: 'payments', crm: 'payments' }, '@a/addon-stripe')
    )
    assert.deepEqual(
      criticals.map((c) => c.code),
      ['PKU355']
    )
    assert.match(criticals[0]!.message, /'crm'/)
  })

  test('validateAddonContentGrants accepts a grant under a wired addon bucket, by name or contentBucket', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'credentials',
      [],
      {},
      'credentialOverrides'
    )
    state.rpc.wireAddonDeclarations.set('reports', {
      package: '@a/reports',
      contentGrants: { spindle: 'read', 'media/library': 'write' },
    } as never)
    state.rpc.wireAddonDeclarations.set('spindle', {
      package: '@a/spindle',
    } as never)
    state.rpc.wireAddonDeclarations.set('other', {
      package: '@a/other',
      contentBucket: 'media',
    } as never)
    validateAddonContentGrants(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateAddonContentGrants flags a bucket nobody wired, a bad mode and an empty prefix', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'credentials',
      [],
      {},
      'credentialOverrides'
    )
    state.rpc.wireAddonDeclarations.set('reports', {
      package: '@a/reports',
      contentGrants: { ghost: 'read', reports: 'admin', '/': 'read' },
    } as never)
    validateAddonContentGrants(logger, state)
    assert.equal(criticals.length, 3)
    assert.ok(
      criticals.every((c) => c.code === ErrorCode.ADDON_CONTENT_GRANT_INVALID)
    )
  })

  test('validateVariableOverrides accepts an override whose value is a declared variable', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeOverrideState(
      'variables',
      ['marketing_region'],
      { region: 'marketing_region' },
      'variableOverrides'
    )
    validateVariableOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateSecretOverrides accepts a grant naming a declared secret', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', ['STRIPE_KEY'], {
      secretGrants: ['STRIPE_KEY'],
    })
    validateSecretOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateSecretOverrides flags a grant naming no declared secret', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', ['STRIPE_KEY'], {
      secretGrants: ['STIRPE_KEY'],
    })
    validateSecretOverrides(logger, state)
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /STIRPE_KEY/)
    assert.match(criticals[0]!.message, /STRIPE_KEY/)
  })

  test('validateSecretOverrides accepts a BETTER_AUTH_SECRET grant when the project has auth, before auth-secrets.gen.ts exists', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', [], {
      secretGrants: ['BETTER_AUTH_SECRET'],
    })
    ;(state as any).auth = { definition: {} }
    validateSecretOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateSecretOverrides accepts an override onto BETTER_AUTH_SECRET when the project has auth', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', [], {
      secretGrants: ['AUTH_SECRET'],
      secretOverrides: { AUTH_SECRET: 'BETTER_AUTH_SECRET' },
    })
    ;(state as any).auth = { definition: {} }
    validateSecretOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateSecretOverrides still flags a BETTER_AUTH_SECRET grant when the project has no auth', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', [], {
      secretGrants: ['BETTER_AUTH_SECRET'],
    })
    validateSecretOverrides(logger, state)
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.INVALID_VALUE)
    assert.match(criticals[0]!.message, /Available secrets: none/)
  })

  test('validateSecretOverrides resolves a grant through its override before looking it up', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('secrets', ['PROD_EMAIL_KEY'], {
      secretGrants: ['MAILGUN_KEY'],
      secretOverrides: { MAILGUN_KEY: 'PROD_EMAIL_KEY' },
    })
    validateSecretOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateCredentialOverrides flags a grant naming no declared credential', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('credentials', ['marketing_cred'], {
      credentialGrants: ['ghost_cred'],
    })
    validateCredentialOverrides(logger, state)
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /ghost_cred/)
  })

  test('validateCredentialOverrides accepts a mode-only override on a declared credential', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('credentials', ['marketing_cred'], {
      credentialOverrides: { marketing_cred: { mode: 'wire' } },
    })
    validateCredentialOverrides(logger, state)
    assert.deepEqual(criticals, [])
  })

  test('validateCredentialOverrides flags a mode-only override on an undeclared credential', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeGrantState('credentials', ['marketing_cred'], {
      credentialOverrides: { ghost_cred: { mode: 'wire' } },
    })
    validateCredentialOverrides(logger, state)
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /ghost_cred/)
  })
})

describe('validateCredentialOverrides — one credential holds one mode', () => {
  const makeTwoAddonState = (
    first: Record<string, CredentialOverrideMeta>,
    second: Record<string, CredentialOverrideMeta>
  ): InspectorState =>
    ({
      rpc: {
        wireAddonDeclarations: new Map([
          ['gmail', { package: '@addon/gmail', credentialOverrides: first }],
          ['drive', { package: '@addon/drive', credentialOverrides: second }],
        ]),
      },
      secrets: { definitions: [] },
      credentials: { definitions: [{ name: 'SHARED' }] },
      variables: { definitions: [] },
    }) as unknown as InspectorState

  test('flags two addons that wire one name to opposite modes', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateCredentialOverrides(
      logger,
      makeTwoAddonState(
        { gmailOAuth: { name: 'SHARED', mode: 'singleton' } },
        { driveOAuth: { name: 'SHARED', mode: 'wire' } }
      )
    )
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /SHARED/)
    assert.match(criticals[0]!.message, /singleton/)
    assert.match(criticals[0]!.message, /wire/)
  })

  test('flags the collision whichever addon declares it first', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateCredentialOverrides(
      logger,
      makeTwoAddonState(
        { gmailOAuth: { name: 'SHARED', mode: 'wire' } },
        { driveOAuth: { name: 'SHARED', mode: 'singleton' } }
      )
    )
    assert.equal(criticals.length, 1)
    assert.match(criticals[0]!.message, /SHARED/)
  })

  test('accepts two addons that agree on the mode', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateCredentialOverrides(
      logger,
      makeTwoAddonState(
        { gmailOAuth: { name: 'SHARED', mode: 'wire' } },
        { driveOAuth: { name: 'SHARED', mode: 'wire' } }
      )
    )
    assert.deepEqual(criticals, [])
  })
})

const makeRemoteState = (
  rootDir: string,
  decl: {
    package: string
    remote?: boolean
    authCredentialId?: string
    authSecretId?: string
    file?: string
  },
  declared: { credentials?: string[]; secrets?: string[] } = {}
): InspectorState =>
  ({
    rootDir,
    rpc: {
      wireAddonDeclarations: new Map([['registry', decl]]),
    },
    credentials: {
      definitions: (declared.credentials ?? []).map((name) => ({ name })),
    },
    secrets: {
      definitions: (declared.secrets ?? []).map((name) => ({ name })),
    },
  }) as unknown as InspectorState

describe('validateRemoteAddonDependencies (wireRemoteAddon must be a devDependency)', () => {
  const writePkg = (
    deps: Record<string, string>,
    devDeps: Record<string, string>
  ): string => {
    const dir = mkdtempSync(join(tmpdir(), 'pikku-remote-dep-'))
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ dependencies: deps, devDependencies: devDeps })
    )
    return dir
  }

  test('passes when the remote addon is in devDependencies', () => {
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({}, { '@pikkustudio/addon-registry': '1.0.0' })
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, {
          package: '@pikkustudio/addon-registry',
          remote: true,
        })
      )
      assert.deepEqual(criticals, [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('errors when the remote addon is a production dependency', () => {
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({ '@pikkustudio/addon-registry': '1.0.0' }, {})
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, {
          package: '@pikkustudio/addon-registry',
          remote: true,
        })
      )
      assert.equal(criticals.length, 1)
      assert.equal(
        criticals[0]!.code,
        ErrorCode.REMOTE_ADDON_NOT_DEV_DEPENDENCY
      )
      assert.match(criticals[0]!.message, /devDependencies/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('errors when the remote addon is missing from both', () => {
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({}, {})
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, {
          package: '@pikkustudio/addon-registry',
          remote: true,
        })
      )
      assert.equal(criticals.length, 1)
      assert.equal(
        criticals[0]!.code,
        ErrorCode.REMOTE_ADDON_NOT_DEV_DEPENDENCY
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a non-remote (wireAddon) declaration is judged on resolvability, not package.json', () => {
    // Being listed as a dependency is not what makes an addon usable — it is
    // discovered because it is wired, and it can arrive by workspace link or a
    // local addons/ directory without ever appearing here. So a declared but
    // absent package is still an error.
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({ '@addon/local': '1.0.0' }, {})
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, { package: '@addon/local' })
      )
      assert.equal(criticals.length, 1)
      assert.equal(criticals[0]!.code, ErrorCode.ADDON_NOT_INSTALLED)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a non-remote addon present only in node_modules passes', () => {
    // The inverse, and the case that matters: installed by link, absent from
    // package.json. Reported as missing, this would fail every project whose
    // addon lives in a local addons/ directory.
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({}, {})
    try {
      const pkgDir = join(dir, 'node_modules', '@addon', 'local')
      mkdirSync(pkgDir, { recursive: true })
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({ name: '@addon/local', version: '1.0.0' })
      )
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, { package: '@addon/local' })
      )
      assert.deepEqual(criticals, [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('an exports map that refuses package.json is not read as missing', () => {
    // `require.resolve('<pkg>/package.json')` throws ERR_PACKAGE_PATH_NOT_EXPORTED
    // on a package with a restrictive exports map. Reaching the exports map
    // means the package was found, so that must not count as absent.
    const { logger, criticals } = makeCriticalLogger()
    const dir = writePkg({}, {})
    try {
      const pkgDir = join(dir, 'node_modules', '@addon', 'local')
      mkdirSync(pkgDir, { recursive: true })
      writeFileSync(
        join(pkgDir, 'package.json'),
        JSON.stringify({
          name: '@addon/local',
          version: '1.0.0',
          main: 'index.js',
          exports: { '.': './index.js' },
        })
      )
      writeFileSync(join(pkgDir, 'index.js'), 'module.exports = {}\n')
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(dir, { package: '@addon/local' })
      )
      assert.deepEqual(criticals, [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('validateRemoteAddonDependencies — a workspace package that wires the addon', () => {
  // Bun links a workspace dependency only into the package that declares it,
  // so the repo root's node_modules and package.json know nothing about it.
  const makeWorkspace = (member: {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }) => {
    const root = mkdtempSync(join(tmpdir(), 'pikku-addon-ws-'))
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'root', workspaces: ['packages/*'] })
    )
    const memberDir = join(root, 'packages', 'functions')
    mkdirSync(join(memberDir, 'src'), { recursive: true })
    writeFileSync(
      join(memberDir, 'package.json'),
      JSON.stringify({ name: 'functions', ...member })
    )
    return {
      root,
      memberDir,
      file: join(memberDir, 'src', 'addons.wiring.ts'),
    }
  }

  const installInto = (dir: string, name: string) => {
    const pkgDir = join(dir, 'node_modules', ...name.split('/'))
    mkdirSync(pkgDir, { recursive: true })
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name, version: '1.0.0' })
    )
  }

  test('an addon installed only in the declaring package resolves', () => {
    const { logger, criticals } = makeCriticalLogger()
    const ws = makeWorkspace({
      dependencies: { '@addon/local': 'workspace:*' },
    })
    try {
      installInto(ws.memberDir, '@addon/local')
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(ws.root, { package: '@addon/local', file: ws.file })
      )
      assert.deepEqual(criticals, [])
    } finally {
      rmSync(ws.root, { recursive: true, force: true })
    }
  })

  test('an addon installed nowhere names the declaring package to add it to', () => {
    const { logger, criticals } = makeCriticalLogger()
    const ws = makeWorkspace({})
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(ws.root, { package: '@addon/local', file: ws.file })
      )
      assert.equal(criticals.length, 1)
      assert.equal(criticals[0]!.code, ErrorCode.ADDON_NOT_INSTALLED)
      assert.match(criticals[0]!.message, /packages\/functions\/package\.json/)
    } finally {
      rmSync(ws.root, { recursive: true, force: true })
    }
  })

  test('a remote addon is judged against the declaring package’s devDependencies', () => {
    const { logger, criticals } = makeCriticalLogger()
    const ws = makeWorkspace({
      devDependencies: { '@pikkustudio/addon-registry': '1.0.0' },
    })
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(ws.root, {
          package: '@pikkustudio/addon-registry',
          remote: true,
          file: ws.file,
        })
      )
      assert.deepEqual(criticals, [])
    } finally {
      rmSync(ws.root, { recursive: true, force: true })
    }
  })

  test('a remote addon in the declaring package’s dependencies is flagged there', () => {
    const { logger, criticals } = makeCriticalLogger()
    const ws = makeWorkspace({
      dependencies: { '@pikkustudio/addon-registry': '1.0.0' },
    })
    try {
      validateRemoteAddonDependencies(
        logger,
        makeRemoteState(ws.root, {
          package: '@pikkustudio/addon-registry',
          remote: true,
          file: ws.file,
        })
      )
      assert.equal(criticals.length, 1)
      assert.equal(
        criticals[0]!.code,
        ErrorCode.REMOTE_ADDON_NOT_DEV_DEPENDENCY
      )
      assert.match(
        criticals[0]!.message,
        /production dependency in .*packages\/functions\/package\.json/
      )
    } finally {
      rmSync(ws.root, { recursive: true, force: true })
    }
  })
})

describe('validateRemoteAddonAuth (bound credential/secret must exist)', () => {
  test('passes when the bound credential is wired', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateRemoteAddonAuth(
      logger,
      makeRemoteState(
        '/tmp',
        {
          package: '@pikkustudio/addon-registry',
          remote: true,
          authCredentialId: 'cloudRegistryToken',
        },
        { credentials: ['cloudRegistryToken'] }
      )
    )
    assert.deepEqual(criticals, [])
  })

  test('errors when the bound credential is not wired', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateRemoteAddonAuth(
      logger,
      makeRemoteState(
        '/tmp',
        {
          package: '@pikkustudio/addon-registry',
          remote: true,
          authCredentialId: 'ghostToken',
        },
        { credentials: [] }
      )
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.REMOTE_ADDON_AUTH_UNRESOLVED)
    assert.match(criticals[0]!.message, /ghostToken/)
  })

  test('errors when the bound secret is not wired', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateRemoteAddonAuth(
      logger,
      makeRemoteState(
        '/tmp',
        {
          package: '@pikkustudio/addon-registry',
          remote: true,
          authSecretId: 'ghostSecret',
        },
        { secrets: [] }
      )
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.REMOTE_ADDON_AUTH_UNRESOLVED)
  })
})

const makeAgentState = (
  tools: string[],
  {
    functions = {},
    addonFunctions = {},
    addons = [],
    internalMeta = {},
  }: {
    functions?: Record<string, any>
    addonFunctions?: Record<string, Record<string, any>>
    addons?: string[]
    internalMeta?: Record<string, string>
  } = {}
): InspectorState =>
  ({
    agents: {
      agentsMeta: {
        triage: { tools, sourceFile: 'src/triage.agent.ts' },
      },
    },
    rpc: {
      internalMeta,
      wireAddonDeclarations: new Map(
        addons.map((name) => [name, { package: `@addon/${name}` }])
      ),
    },
    functions: { meta: functions },
    addonFunctions,
  }) as unknown as InspectorState

describe('validateAgentToolReferences (ref() resolved at build time)', () => {
  test('a local tool that does not exist is an error', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['doesNotExist'], {
        functions: { realTool: { description: 'A real one' } },
      })
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.AGENT_TOOL_NOT_FOUND)
  })

  test('an addon namespace that is not wired is an error, and lists the ones that are', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['nope:thing'], { addons: ['todos'] })
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.AGENT_TOOL_UNKNOWN_NAMESPACE)
    assert.match(criticals[0]!.message, /Wired namespaces: todos/)
  })

  test('a wired addon that does not export the function is an error', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['todos:noSuchFn'], {
        addons: ['todos'],
        addonFunctions: { todos: { addTodo: { description: 'Adds a todo' } } },
      })
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.AGENT_TOOL_NOT_FOUND)
  })

  test('an addon that has not been built yet is not treated as a missing function', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['todos:addTodo'], { addons: ['todos'] })
    )
    assert.deepEqual(criticals, [])
  })

  test('a workflow reference is resolved elsewhere and left alone', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['workflow:onboarding']),
      { strictMeta: true }
    )
    assert.deepEqual(criticals, [])
  })

  test('a missing description is only an error under strictMeta', () => {
    const state = makeAgentState(['bareTool'], {
      functions: { bareTool: {} },
    })

    const lenient = makeCriticalLogger()
    validateAgentToolReferences(lenient.logger, state)
    assert.deepEqual(lenient.criticals, [])

    const strict = makeCriticalLogger()
    validateAgentToolReferences(strict.logger, state, { strictMeta: true })
    assert.equal(strict.criticals.length, 1)
    assert.equal(
      strict.criticals[0]!.code,
      ErrorCode.AGENT_TOOL_MISSING_DESCRIPTION
    )
  })

  test('a title does not satisfy strictMeta, and the message says so', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['titledTool'], {
        functions: { titledTool: { title: 'Titled Tool' } },
      }),
      { strictMeta: true }
    )
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.AGENT_TOOL_MISSING_DESCRIPTION)
    assert.match(criticals[0]!.message, /a 'title' does not count/)
  })

  test('an addon function is checked against the addon’s own meta', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentToolReferences(
      logger,
      makeAgentState(['todos:addTodo'], {
        addons: ['todos'],
        addonFunctions: { todos: { addTodo: { description: 'Adds a todo' } } },
      }),
      { strictMeta: true }
    )
    assert.deepEqual(criticals, [])
  })
})

const makeModelState = (models: Record<string, string>): InspectorState =>
  ({
    agents: {
      agentsMeta: Object.fromEntries(
        Object.entries(models).map(([name, model]) => [
          name,
          { name, model, sourceFile: `src/${name}.agent.ts` },
        ])
      ),
    },
  }) as unknown as InspectorState

describe('validateAgentModels (aliases resolve against pikku.config.json)', () => {
  test('declared models require explicit capabilities even with a config alias', () => {
    const { logger, criticals } = makeCriticalLogger()
    const state = makeModelState({ triage: 'fast' })
    state.agents.models = { fast: { name: 'Fast', description: 'Chat' } }
    const agent = state.agents.agentsMeta.triage!
    agent.outputSchema = 'Answer'
    agent.workflows = ['checkout']
    validateAgentModels(logger, state, { fast: 'test/other' })
    assert.equal(criticals.length, 2)
    assert.match(criticals[0]!.message, /declare 'tools'/)
    assert.match(criticals[1]!.message, /declare 'json_schema'/)
  })

  test('a provider-qualified model needs no alias', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentModels(logger, makeModelState({ triage: 'openai/gpt-5-mini' }))
    assert.deepEqual(criticals, [])
  })

  test('a missing model is still reported', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentModels(logger, makeModelState({ triage: '' }))
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.MISSING_MODEL)
  })

  test('a bare name that the models table defines is accepted', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentModels(logger, makeModelState({ triage: 'cheap' }), {
      cheap: 'openai/gpt-5-mini',
    })
    assert.deepEqual(criticals, [])
  })

  test('a bare name with no alias is an error naming the ones that exist', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentModels(logger, makeModelState({ triage: 'exspensive' }), {
      cheap: 'openai/gpt-5-mini',
      expensive: 'openai/gpt-5',
    })
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.INVALID_MODEL)
    assert.match(criticals[0]!.message, /cheap, expensive/)
  })

  test('with no models table a bare name still fails, as it always has', () => {
    const { logger, criticals } = makeCriticalLogger()
    validateAgentModels(logger, makeModelState({ triage: 'gpt-5-mini' }))
    assert.equal(criticals.length, 1)
    assert.equal(criticals[0]!.code, ErrorCode.INVALID_MODEL)
  })

  for (const inherited of ['toString', 'constructor', '__proto__']) {
    test(`a bare '${inherited}' is not an alias just because Object has one`, () => {
      const { logger, criticals } = makeCriticalLogger()
      validateAgentModels(logger, makeModelState({ triage: inherited }), {
        cheap: 'openai/gpt-5-mini',
      })
      assert.equal(
        criticals.length,
        1,
        'an inherited property name must not read as a configured alias'
      )
      assert.equal(criticals[0]!.code, ErrorCode.INVALID_MODEL)
    })
  }
})

const makeDiagnosticLogger = () => {
  const diagnostics: { code: string; severity: string; message: string }[] = []
  const logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    critical: () => {},
    diagnostic: (d: any) =>
      diagnostics.push({
        code: String(d.code),
        severity: d.severity,
        message: d.message,
      }),
  } as unknown as InspectorLogger
  return { logger, diagnostics }
}

const makeSchemaRefState = (
  meta: Record<string, { inputs?: string[]; outputs?: string[] }>,
  schemas: string[],
  types: Record<string, string> = {}
): InspectorState => {
  const typesMap = new TypesMap()
  for (const [name, path] of Object.entries(types)) {
    typesMap.addType(name, path)
  }
  return {
    functions: { meta, typesMap },
    schemas: Object.fromEntries(schemas.map((name) => [name, {}])),
  } as unknown as InspectorState
}

describe('validateSchemaReferences', () => {
  test('an output type that was never exported is reported, not silent', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    validateSchemaReferences(
      logger,
      makeSchemaRefState(
        { getStructure: { outputs: ['StructureSummary'] } },
        []
      )
    )
    assert.equal(diagnostics.length, 1)
    assert.equal(diagnostics[0]!.code, ErrorCode.SCHEMA_REFERENCE_UNRESOLVED)
    assert.equal(diagnostics[0]!.severity, 'critical')
    assert.match(
      diagnostics[0]!.message,
      /getStructure\.output → 'StructureSummary'/
    )
    assert.match(diagnostics[0]!.message, /declared but not exported/)
  })

  test('an unresolved input is reported the same way', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    validateSchemaReferences(
      logger,
      makeSchemaRefState({ getStructure: { inputs: ['StructureQuery'] } }, [])
    )
    assert.equal(diagnostics.length, 1)
    assert.match(
      diagnostics[0]!.message,
      /getStructure\.input → 'StructureQuery'/
    )
  })

  test('a generated schema resolves and says nothing', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    validateSchemaReferences(
      logger,
      makeSchemaRefState({ getStructure: { outputs: ['StructureSummary'] } }, [
        'StructureSummary',
      ])
    )
    assert.deepEqual(diagnostics, [])
  })

  test('primitive contracts are never schema references', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    validateSchemaReferences(
      logger,
      makeSchemaRefState(
        { getStructure: { inputs: ['string'], outputs: ['void'] } },
        []
      )
    )
    assert.deepEqual(diagnostics, [])
  })

  test('a name shared by two files is reported under the disambiguated name', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    const typesMap = new TypesMap()
    const mine = typesMap.addUniqueType('StructureSummary', '/structure.ts')
    typesMap.addUniqueType('StructureSummary', '/other-structure.ts')
    const state = {
      functions: { meta: { getStructure: { outputs: [mine] } }, typesMap },
      schemas: {},
    } as unknown as InspectorState
    validateSchemaReferences(logger, state)
    assert.equal(diagnostics.length, 1)
    assert.match(diagnostics[0]!.message, new RegExp(`→ '${mine}'`))
  })

  test('every unresolved contract is named in one diagnostic, not one each', () => {
    const { logger, diagnostics } = makeDiagnosticLogger()
    validateSchemaReferences(
      logger,
      makeSchemaRefState(
        {
          getStructure: { outputs: ['StructureSummary'] },
          listStructures: { outputs: ['StructureSummary'] },
        },
        []
      )
    )
    assert.equal(diagnostics.length, 1)
    assert.match(diagnostics[0]!.message, /2 function contracts name a schema/)
  })
})

describe('proseOpensWithVirtualUser', () => {
  test('a quoted virtual user opening the prose doubles the subject', () => {
    assert.equal(
      proseOpensWithVirtualUser(
        `'sam' creates the browser-journey client`,
        'sam'
      ),
      true
    )
  })

  test('quotes and case are decoration, not the point', () => {
    assert.equal(
      proseOpensWithVirtualUser('Sam creates the client', 'sam'),
      true
    )
    assert.equal(
      proseOpensWithVirtualUser('sam creates the client', 'sam'),
      true
    )
    assert.equal(
      proseOpensWithVirtualUser(`"sam" creates the client`, 'sam'),
      true
    )
  })

  test("a virtual user's own possessive is still the doubled subject", () => {
    assert.equal(
      proseOpensWithVirtualUser("sam's client is created", 'sam'),
      true
    )
  })

  test('naming someone mid-sentence is ordinary prose', () => {
    assert.equal(proseOpensWithVirtualUser('sends sam an invite', 'sam'), false)
  })

  // A virtual user keyed after a role noun must keep the word as a word: refusing
  // "creates the admin client" for a virtual user called `admin` would make the
  // check the reason to rename the virtual user.
  test('a virtual user key that is also a common noun is only refused as the subject', () => {
    assert.equal(
      proseOpensWithVirtualUser('creates the admin client', 'admin'),
      false
    )
    assert.equal(
      proseOpensWithVirtualUser('admin creates the client', 'admin'),
      true
    )
  })

  test('a longer name starting with the virtual user key is a different person', () => {
    assert.equal(
      proseOpensWithVirtualUser('samantha creates the client', 'sam'),
      false
    )
  })
})

describe('aggregateRequiredServices — flags and analytics imply their services', () => {
  // Neither is ever destructured: `assertFeatureAvailable` reaches the flag
  // source out of the singleton services, and a function is handed the
  // request-scoped `analytics` buffer rather than the service it flushes into.
  // So for both, the declaration is the only signal — and without it
  // `pikku db generate` leaves a project that declares flags with no tables to
  // store them in, and every gate resolves open.
  test('a declared flag requires featureFlags', () => {
    const state = makeState({ flagDefinitions: [{ name: 'quarterlyReports' }] })
    aggregateRequiredServices(state)
    assert.ok(state.serviceAggregation.requiredServices.has('featureFlags'))
  })

  test('declared events require analyticsSinks', () => {
    const state = makeState({
      analytics: [
        { file: 'events.ts', variable: 'events', events: ['signup'] },
      ],
    })
    aggregateRequiredServices(state)
    assert.ok(state.serviceAggregation.requiredServices.has('analyticsSinks'))
  })

  test('a project that declares neither gets neither', () => {
    const state = makeState()
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(!required.has('featureFlags'))
    assert.ok(!required.has('analyticsSinks'))
    assert.ok(!required.has('credentialService'))
  })

  test('a declared credential requires credentialService', () => {
    const state = makeState({
      credentialDefinitions: [{ name: 'dolibarr', type: 'wire' }],
    })
    aggregateRequiredServices(state)
    assert.ok(
      state.serviceAggregation.requiredServices.has('credentialService')
    )
  })
})

describe('aggregateRequiredServices — webhook sources', () => {
  const webhookSourceMeta = {
    shop: { name: 'shop', method: 'post', route: '/webhooks/shop' },
  }

  test('a wired source route requires the services it accepts through', () => {
    const state = makeState({
      webhookSourceMeta,
      functionsMeta: { 'http:post:/webhooks/shop': { services: {} } },
    })
    aggregateRequiredServices(state)
    const required = state.serviceAggregation.requiredServices
    assert.ok(required.has('incomingWebhookService'))
    assert.ok(required.has('queueService'))
  })

  test('a unit with only the worker still records attempts', () => {
    const state = makeState({
      functionsMeta: { 'queue:pikku-incoming-webhooks': { services: {} } },
    })
    aggregateRequiredServices(state)
    assert.ok(
      state.serviceAggregation.requiredServices.has('incomingWebhookService')
    )
  })

  test('a source filtered out of the unit requires nothing', () => {
    const state = makeState({ webhookSourceMeta })
    aggregateRequiredServices(state)
    assert.ok(
      !state.serviceAggregation.requiredServices.has('incomingWebhookService')
    )
  })
})

describe('aggregateRequiredServices — audited functions', () => {
  test('an audited function is not marked singletonServicesOnly', () => {
    const services = { optimized: true, services: ['kysely'] }
    const meta: Record<string, any> = {
      audited: { services, audit: { durability: 'best-effort' } },
      plain: { services },
    }
    const state = makeState({ functionsMeta: meta })
    state.serviceTypes = {
      singletonServices: ['kysely'],
      services: ['kysely'],
    }

    aggregateRequiredServices(state)

    assert.equal(meta.audited.singletonServicesOnly, undefined)
    assert.equal(meta.plain.singletonServicesOnly, true)
  })
})
