import { moveExports } from './move-exports.js'

const CORE = '@pikku/core'

export const inMemoryServicesOwnSubpaths = moveExports(
  'in-memory-services-own-subpaths',
  '@pikku/core/services no longer exports the in-memory queue, workflow, trigger and local gateway services; each has its own subpath',
  [
    ['InMemoryQueueService', 'in-memory-queue'],
    ['InMemoryWorkflowService', 'in-memory-workflow'],
    ['InMemoryTriggerService', 'in-memory-trigger'],
    ['LocalGatewayService', 'local-gateway'],
  ].map(([name, subpath]) => ({
    module: `${CORE}/services`,
    name: name!,
    to: { module: `${CORE}/services/${subpath}` },
  }))
)

export const virtualUserClientNames = moveExports(
  'virtual-user-client-names',
  'The virtual user client lost its Scenario prefix: ScenarioVirtualUser is VirtualUserClient, readScenarioHttpResponse is readVirtualUserHttpResponse, and so on',
  [
    ...[
      ['ScenarioVirtualUser', 'VirtualUserClient'],
      ['ScenarioVirtualUsers', 'VirtualUserClients'],
      ['ScenarioVirtualUserOf', 'VirtualUserClientOf'],
      ['ScenarioHttpResponse', 'VirtualUserHttpResponse'],
      ['ScenarioInvokeOptions', 'VirtualUserInvokeOptions'],
      ['ScenarioRpcMap', 'VirtualUserRpcMap'],
    ].map(([name, to]) => ({
      module: `${CORE}/services`,
      name: name!,
      to: { name: to! },
    })),
    ...[
      ['readScenarioHttpResponse', 'readVirtualUserHttpResponse'],
      ['ScenarioHttpResponse', 'VirtualUserHttpResponse'],
      ['ScenarioCookieJar', 'VirtualUserCookieJar'],
    ].map(([name, to]) => ({
      module: `${CORE}/virtual-user`,
      name: name!,
      to: { name: to! },
    })),
    // Once the scenario runtime moved, ScenarioHttpResponse was imported from
    // @pikku/test/scenario; it is the virtual user's now.
    {
      module: '@pikku/test/scenario',
      name: 'ScenarioHttpResponse',
      to: { module: `${CORE}/virtual-user`, name: 'VirtualUserHttpResponse' },
    },
  ]
)

export const scenarioJsonHelpersMovedToTest = moveExports(
  'scenario-json-helpers-moved-to-test',
  'postScenarioJson and ScenarioJsonRequest moved from @pikku/core/virtual-user to @pikku/test/scenario',
  ['postScenarioJson', 'ScenarioJsonRequest'].map((name) => ({
    module: `${CORE}/virtual-user`,
    name,
    to: { module: '@pikku/test/scenario' },
  }))
)

export const analyticsSinkRenamed = moveExports(
  'analytics-sink-renamed',
  'AnalyticsSink in @pikku/core/analytics is AnalyticsEventSink',
  [
    {
      module: `${CORE}/analytics`,
      name: 'AnalyticsSink',
      to: { name: 'AnalyticsEventSink' },
    },
  ]
)

/** Runs before the scenario runtime moves out: this one stayed in core. */
export const cookieJarLeftScenario = moveExports(
  'cookie-jar-left-scenario',
  'createCookieJar is exported from @pikku/core/virtual-user, not @pikku/core/scenario',
  [
    {
      module: `${CORE}/scenario`,
      name: 'createCookieJar',
      to: { module: `${CORE}/virtual-user` },
    },
  ]
)
