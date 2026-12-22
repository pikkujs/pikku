import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { WiringService } from '../../src/services/wiring-service.js'

const makeMetaService = (
  overrides: Record<string, () => Promise<unknown>> = {}
) => ({
  readFile: async (_path: string) => null,
  getFunctionsMeta: async () => ({}),
  getHttpMeta: async () => ({}),
  getCliMeta: async () => ({ programs: {} }),
  getChannelsMeta: async () => ({}),
  getQueueMeta: async () => ({}),
  getSchedulerMeta: async () => ({}),
  getRpcMeta: async () => ({}),
  getMcpMeta: async () => ({}),
  getMessagingMeta: async () => ({}),
  getWorkflowMeta: async () => ({}),
  getVirtualUsersMeta: async () => ({}),
  getSystemRolesMeta: async () => ({}),
  getScopesMeta: async () => ({}),
  getFeatureFlagsMeta: async () => ({}),
  getAnalyticsMeta: async () => ({}),
  getScenarioVirtualUsersMeta: async () => ({}),
  getFeaturesMeta: async () => ({}),
  getTriggerMeta: async () => ({}),
  getTriggerSourceMeta: async () => ({}),
  getWebhookSourcesMeta: async () => ({}),
  getMiddlewareGroupsMeta: async () => ({}),
  getPermissionsGroupsMeta: async () => ({}),
  getAgentsMeta: async () => ({}),
  getSecretsMeta: async () => ({}),
  getCredentialsMeta: async () => ({}),
  getVariablesMeta: async () => ({}),
  getOutgoingWebhooksMeta: async () => ({
    'order.paid': { event: 'order.paid', title: 'Order paid' },
  }),
  getServicesMeta: async () => ({}),
  ...overrides,
})

describe('WiringService.readAllMeta', () => {
  test('serves each scope tree with where it came from', async () => {
    const scopes = {
      reports: { name: 'reports', origin: { kind: 'app' } },
      admin: {
        name: 'admin',
        origin: { kind: 'addon', package: '@pikku/addon-admin' },
      },
    }
    const metaService = makeMetaService({ getScopesMeta: async () => scopes })
    const service = new WiringService(metaService as never)
    const result = await service.readAllMeta()

    assert.deepEqual(result.scopes, scopes)
  })

  test('returns declared webhooks and counts them', async () => {
    const service = new WiringService(makeMetaService() as never)
    const result = await service.readAllMeta()

    assert.equal(result.outgoingWebhooksMeta['order.paid']?.title, 'Order paid')
    assert.equal(result.counts.outgoingWebhooks, 1)
  })

  test('returns declared webhook sources', async () => {
    const metaService = makeMetaService({
      getWebhookSourcesMeta: async () => ({
        shop: {
          name: 'shop',
          method: 'post',
          route: '/webhooks/shop',
          events: ['order.paid'],
        },
      }),
    })
    const service = new WiringService(metaService as never)
    const result = await service.readAllMeta()

    assert.equal(result.webhookSourceMeta.shop?.route, '/webhooks/shop')
    assert.deepEqual(result.webhookSourceMeta.shop?.events, ['order.paid'])
  })

  test("counts only the app's own functions, but returns every one", async () => {
    const metaService = makeMetaService({
      getFunctionsMeta: async () => ({
        getConcept: { pikkuFuncId: 'getConcept' },
        analyticsIngest: {
          pikkuFuncId: 'analyticsIngest',
          tags: ['pikku', 'analytics'],
        },
        conceptMapScenario: {
          pikkuFuncId: 'conceptMapScenario',
          scenario: true,
        },
        opensTheMap: { pikkuFuncId: 'opensTheMap', scenarioStep: true },
      }),
    })
    const service = new WiringService(metaService as never)
    const result = await service.readAllMeta()

    assert.equal(result.counts.functions, 1)
    assert.equal(result.functions.length, 4)
  })

  test('counts only real workflows, but returns every one', async () => {
    const metaService = makeMetaService({
      getWorkflowMeta: async () => ({
        orderWorkflow: { name: 'orderWorkflow', steps: [] },
        orderScenario: { name: 'orderScenario', steps: [], scenario: true },
      }),
    })
    const service = new WiringService(metaService as never)
    const result = await service.readAllMeta()

    assert.equal(result.counts.workflows, 1)
    assert.equal(Object.keys(result.workflows).length, 2)
  })
})
