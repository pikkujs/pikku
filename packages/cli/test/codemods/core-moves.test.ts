import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { codemods } from '../../src/codemods/index.js'

const run = (source: string) =>
  codemods.reduce((text, codemod) => codemod.transform(text, 'a.ts'), source)

describe('codemods in order, over what addons ship', () => {
  test('splits the in-memory services out of the services import', () => {
    assert.equal(
      run(
        `import { InMemoryQueueService, LocalGatewayService, SecretService } from '@pikku/core/services'\n`
      ),
      `import { SecretService } from '@pikku/core/services'
import { InMemoryQueueService } from '@pikku/core/services/in-memory-queue'
import { LocalMessagingService } from '@pikku/core/services/local-messaging'
`
    )
  })

  test('drops no statement when everything in it moved, and keeps type imports type', () => {
    assert.equal(
      run(
        `import type { InMemoryWorkflowService } from '@pikku/core/services';`
      ),
      `import type { InMemoryWorkflowService } from '@pikku/core/services/in-memory-workflow';`
    )
  })

  test('renames the virtual user client and its uses', () => {
    assert.equal(
      run(`import type { ScenarioVirtualUser } from '@pikku/core/services'
export const f = (u: ScenarioVirtualUser) => u
`),
      `import type { VirtualUserClient } from '@pikku/core/services'
export const f = (u: VirtualUserClient) => u
`
    )
  })

  test('an alias keeps the local name', () => {
    assert.equal(
      run(
        `import { readScenarioHttpResponse as read } from '@pikku/core/virtual-user'\nread()\n`
      ),
      `import { readVirtualUserHttpResponse as read } from '@pikku/core/virtual-user'\nread()\n`
    )
  })

  test('the old scenario import splits: the cookie jar stays in core, the rest goes to test', () => {
    assert.equal(
      run(
        `import { createCookieJar, PikkuScenarioWire } from '@pikku/core/scenario'\n`
      ),
      `import { PikkuScenarioWire } from '@pikku/test/scenario'
import { createCookieJar } from '@pikku/core/virtual-user'
`
    )
  })

  test('ScenarioHttpResponse from the old scenario module is the virtual user response', () => {
    assert.equal(
      run(
        `import type { ScenarioHttpResponse } from '@pikku/core/scenario'\nlet r: ScenarioHttpResponse\n`
      ),
      `import type { VirtualUserHttpResponse } from '@pikku/core/virtual-user'\nlet r: VirtualUserHttpResponse\n`
    )
  })

  test('the json helpers and the analytics sink follow their exports, in export-from too', () => {
    assert.equal(
      run(`export { postScenarioJson, readScenarioHttpResponse } from '@pikku/core/virtual-user'
export type { AnalyticsSink } from '@pikku/core/analytics'
`),
      `export { readVirtualUserHttpResponse } from '@pikku/core/virtual-user'
export { postScenarioJson } from '@pikku/test/scenario'
export type { AnalyticsEventSink } from '@pikku/core/analytics'
`
    )
  })

  test('renames messaging gateway imports and calls on both public paths', () => {
    for (const path of ['#pikku/gateway', '@pikku/core/gateway']) {
      const source = `import { wireGateway, type GatewayAdapter } from '${path}'
wireGateway({ name: 'wireGateway' })
other.wireGateway()
`
      const expected = `import { wireMessaging, type MessagingAdapter } from '${path.replace('gateway', 'messaging')}'
wireMessaging({ name: 'wireGateway' })
other.wireGateway()
`
      assert.equal(run(source), expected)
      assert.equal(run(expected), expected)
    }
  })

  test('keeps gateway aliases, re-exports and unrelated imports intact', () => {
    assert.equal(
      run(`import { wireGateway as register } from '#pikku/gateway'
export { wireGateway as wire } from '@pikku/core/gateway'
import { wireGateway } from 'other'
register()
wireGateway()
`),
      `import { wireMessaging as register } from '#pikku/messaging'
export { wireMessaging as wire } from '@pikku/core/messaging'
import { wireGateway } from 'other'
register()
wireGateway()
`
    )
  })

  test('migrates handler replies while leaving unrelated objects alone', () => {
    const source = `import { pikkuFunc } from '#pikku/function'
import { wireMessagingGateway } from '#pikku/gateway'
const wire = { gateway: other }
wire.gateway.send('outside')
const handler = pikkuFunc({ func: (services, data, context) => context.gateway.send(data) })
wireMessagingGateway({ name: 'chat', func: handler })
`
    const expected = source
      .replaceAll('wireMessagingGateway', 'wireMessaging')
      .replace('#pikku/gateway', '#pikku/messaging')
      .replace('context.gateway.send', 'context.messaging.reply')
    assert.equal(run(source), expected)
    assert.equal(run(expected), expected)
  })

  test('migrates the WhatsApp webhook and linked-device adapters', () => {
    const source = `import { WhatsAppGatewayAdapter } from '@pikku/addon-whatsapp'
import { BaileysGatewayAdapter } from '@pikku/addon-whatsapp-baileys'
import type { StudioGatewayMeta } from '@pikku/inspector'
export const adapters = [WhatsAppGatewayAdapter, BaileysGatewayAdapter]
`
    const expected = source.replaceAll('Gateway', 'Messaging')
    assert.equal(run(source), expected)
    assert.equal(run(expected), expected)
  })

  test('migrates listener services, Slack and only the top-level plugin setup key', () => {
    const source = `import { LocalGatewayService } from '@pikku/core/services/local-gateway'
import type { GatewayItemMeta } from '@pikku/core/services/wiring-service'
import { SlackGatewayAdapter } from '@pikku/gateway-slack'
import { definePlugin as plugin } from '#pikku/screens'
const unrelated = { gateways: {} }
export default plugin({ gateways: { slack: { gateways: [] } } })
new LocalGatewayService()
new SlackGatewayAdapter()
`
    const expected = source
      .replaceAll('LocalGatewayService', 'LocalMessagingService')
      .replace('local-gateway', 'local-messaging')
      .replaceAll('GatewayItemMeta', 'MessagingItemMeta')
      .replaceAll('SlackGatewayAdapter', 'SlackMessagingAdapter')
      .replace('gateway-slack', 'addon-slack/messaging')
      .replace('plugin({ gateways:', 'plugin({ messaging:')
    assert.equal(run(source), expected)
    assert.equal(run(expected), expected)
  })

  test('leaves current code alone, and a second run changes nothing', () => {
    const current = `import { SecretService } from '@pikku/core/services'
import type { VirtualUserClient } from '@pikku/core/services'
`
    assert.equal(run(current), current)
    const once = run(
      `import { postScenarioJson } from '@pikku/core/virtual-user'\n`
    )
    assert.equal(run(once), once)
  })
})
