import { createConfig, createSingletonServices } from './services.js'
import '../.pikku/pikku-bootstrap.gen.js'

import { createMessaging, wireMessaging } from '#pikku/messaging'
import { fetch } from '@pikku/core/http'
import { LocalGatewayService } from '@pikku/core/services/local-gateway'
import { runLocalChannel } from '@pikku/core/channel/local'
import { PikkuFetchHTTPRequest, PikkuFetchHTTPResponse } from '@pikku/core/http'
import { MockGatewayAdapter } from './mock-adapter.js'

// ---------------------------------------------------------------------------
// Assertion helpers
// ---------------------------------------------------------------------------

function assertEqual(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) {
    throw new Error(
      `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    )
  }
}

function assert(condition: boolean, label: string) {
  if (!condition) {
    throw new Error(`Assertion failed: ${label}`)
  }
}

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

interface TestResult {
  name: string
  passed: boolean
  error?: string
}

const results: TestResult[] = []

async function runTest(
  name: string,
  fn: () => Promise<void>
): Promise<boolean> {
  try {
    await fn()
    results.push({ name, passed: true })
    console.log(`  ✓ ${name}`)
    return true
  } catch (e: any) {
    results.push({ name, passed: false, error: e.message })
    console.log(`  ✗ ${name}`)
    console.log(`    ${e.message}`)
    return false
  }
}

// Create separate adapters per gateway for clean assertion isolation
const webhookAdapter = new MockGatewayAdapter()
const wsAdapter = new MockGatewayAdapter()
const listenerAdapter = new MockGatewayAdapter()

// Shared handler function — logs gateway info and echoes text
const createHandler = () => ({
  func: async (services: any, data: any, wire: any) => {
    services.logger.info({
      type: 'gateway-handler',
      gatewayName: wire.messaging.name,
      senderId: data.senderId,
      platform: wire.messaging.platform,
      text: data.text,
    })
    return { text: `echo: ${data.text}` }
  },
})

// Wire all three gateway types
wireMessaging({
  name: 'test-webhook',
  type: 'webhook',
  route: '/webhooks/test',
  adapter: webhookAdapter,
  func: createHandler(),
})

wireMessaging({
  name: 'test-ws',
  type: 'websocket',
  route: '/gateway/ws',
  adapter: wsAdapter,
  func: createHandler(),
})

wireMessaging({
  name: 'test-listener',
  type: 'listener',
  adapter: listenerAdapter,
  func: createHandler(),
})

// A separate gateway whose handler sends proactively
const proactiveAdapter = new MockGatewayAdapter()
wireMessaging({
  name: 'test-proactive',
  type: 'webhook',
  route: '/webhooks/proactive',
  adapter: proactiveAdapter,
  func: {
    func: async (_services: any, _data: any, wire: any) => {
      await wire.messaging.reply({ text: 'proactive message' })
      // Return nothing — no auto-send
    },
  },
})

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const config = await createConfig()
  const singletonServices = await createSingletonServices(config)

  await runTest(
    'outbound-only registration reaches the messaging registry',
    async () => {
      const messaging = createMessaging()
      const alerts = messaging.catalog().providers.get('alerts')
      if (!alerts) throw new Error('Missing outbound provider')
      const { alerts: direct } = await import('./outbound.js')
      if (false) {
        // @ts-expect-error a numeric address cannot be passed to this connector
        await direct.send({ to: 42, text: 'ready' })
      }
      const receipt = await direct.send({ to: 'ops', text: 'direct' })
      assertEqual(receipt.reference, 'ops:direct', 'direct receipt')
      assertEqual(direct, alerts, 'same provider for routing and direct sends')
      const result = await alerts.deliver(
        'ops',
        { text: 'ready' },
        {
          scope: 'test',
          deliveryId: '1',
          connectionId: 'test',
          credentialId: 'default',
        }
      )
      assertEqual(result.reference, 'ops:ready', 'outbound receipt')
    }
  )

  console.log('\nGateway Verifier')
  console.log('================')
  console.log('\nTests all three gateway transport types with a mock adapter:')
  console.log('  - webhook: HTTP POST/GET routes')
  console.log('  - websocket: channel-based message handling')
  console.log('  - listener: standalone event loop')

  // =========================================================================
  // Webhook tests
  // =========================================================================

  console.log('\n── Webhook Gateway ──')

  await runTest('POST processes message and auto-sends response', async () => {
    webhookAdapter.clear()

    const request = new Request('http://localhost/webhooks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'user-1', text: 'hello' }),
    })

    const response = await fetch(request)
    assertEqual(response.status, 200, 'HTTP status')

    // Adapter should have auto-sent the response
    assertEqual(webhookAdapter.sentMessages.length, 1, 'sent messages count')
    assertEqual(webhookAdapter.sentMessages[0]!.senderId, 'user-1', 'senderId')
    assertEqual(
      webhookAdapter.sentMessages[0]!.message.text,
      'echo: hello',
      'response text'
    )
  })

  await runTest('POST returns 200 OK for ignored events', async () => {
    webhookAdapter.clear()

    const request = new Request('http://localhost/webhooks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'delivery_receipt' }),
    })

    const response = await fetch(request)
    assertEqual(response.status, 200, 'HTTP status')
    assertEqual(webhookAdapter.sentMessages.length, 0, 'no messages sent')
  })

  await runTest('GET handles webhook verification challenge', async () => {
    const request = new Request(
      'http://localhost/webhooks/test?hub.mode=subscribe&hub.verify_token=test-token&hub.challenge=my-challenge',
      { method: 'GET' }
    )

    const response = await fetch(request)
    assertEqual(response.status, 200, 'HTTP status')

    const body = await response.text()
    assertEqual(body, 'my-challenge', 'challenge response')
  })

  await runTest('GET rejects invalid verification token', async () => {
    const request = new Request(
      'http://localhost/webhooks/test?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=challenge',
      { method: 'GET' }
    )

    const response = await fetch(request)
    assertEqual(response.status, 401, 'HTTP status')
  })

  await runTest('POST populates wire.messaging for middleware', async () => {
    webhookAdapter.clear()
    const logger = singletonServices.logger as any
    logger.clear()

    const request = new Request('http://localhost/webhooks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'mw-user', text: 'middleware test' }),
    })

    await fetch(request)

    // Verify handler received correct gateway context
    const logs = logger.getLogs()
    const handlerLog = logs.find(
      (l: any) =>
        l.type === 'gateway-handler' && l.gatewayName === 'test-webhook'
    )
    assert(!!handlerLog, 'handler log exists')
    assertEqual(handlerLog.senderId, 'mw-user', 'senderId in handler')
    assertEqual(handlerLog.platform, 'mock', 'platform in handler')
  })

  await runTest('wire.messaging.reply() sends proactive messages', async () => {
    const request = new Request('http://localhost/webhooks/proactive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderId: 'pro-user', text: 'trigger' }),
    })

    await fetch(request)

    assertEqual(
      proactiveAdapter.sentMessages.length,
      1,
      'proactive message sent'
    )
    assertEqual(
      proactiveAdapter.sentMessages[0]!.message.text,
      'proactive message',
      'proactive text'
    )
    assertEqual(
      proactiveAdapter.sentMessages[0]!.senderId,
      'pro-user',
      'proactive senderId'
    )
  })

  // =========================================================================
  // Listener tests
  // =========================================================================

  console.log('\n── Listener Gateway ──')

  const gatewayService = new LocalGatewayService()

  await runTest('processes messages via adapter.init callback', async () => {
    listenerAdapter.clear()

    await gatewayService.start()

    await listenerAdapter.simulateMessage({
      senderId: 'listener-user',
      text: 'hello from listener',
    })

    assertEqual(listenerAdapter.sentMessages.length, 1, 'sent messages count')
    assertEqual(
      listenerAdapter.sentMessages[0]!.senderId,
      'listener-user',
      'senderId'
    )
    assertEqual(
      listenerAdapter.sentMessages[0]!.message.text,
      'echo: hello from listener',
      'response text'
    )
  })

  await runTest('ignores events when adapter returns null', async () => {
    listenerAdapter.clear()

    await listenerAdapter.simulateMessage({ type: 'delivery_receipt' })

    assertEqual(listenerAdapter.sentMessages.length, 0, 'no messages sent')
  })

  await runTest('populates wire.messaging in handler', async () => {
    listenerAdapter.clear()
    const logger = singletonServices.logger as any
    logger.clear()

    await listenerAdapter.simulateMessage({
      senderId: 'ctx-user',
      text: 'context test',
    })

    const logs = logger.getLogs()
    const handlerLog = logs.find(
      (l: any) =>
        l.type === 'gateway-handler' && l.gatewayName === 'test-listener'
    )
    assert(!!handlerLog, 'handler log exists')
    assertEqual(handlerLog.senderId, 'ctx-user', 'senderId')
    assertEqual(handlerLog.platform, 'mock', 'platform')
  })

  // =========================================================================
  // WebSocket tests
  // =========================================================================

  console.log('\n── WebSocket Gateway ──')

  await runTest('processes messages via channel handler', async () => {
    wsAdapter.clear()

    const request = new PikkuFetchHTTPRequest(
      new Request('http://localhost/gateway/ws', { method: 'GET' })
    )
    const response = new PikkuFetchHTTPResponse()

    const channelHandler = await runLocalChannel({
      channelId: crypto.randomUUID(),
      request,
      response,
      route: '/gateway/ws',
    })

    assert(!!channelHandler, 'channel handler created')

    const sentToClient: any[] = []
    channelHandler!.registerOnSend((message) => {
      sentToClient.push(message)
    })

    await channelHandler!.open()

    await channelHandler!.message(
      JSON.stringify({ senderId: 'ws-user', text: 'hello via ws' })
    )

    await channelHandler!.close()

    // The gateway handler returns { text: 'echo: hello via ws' }
    // which gets sent via channel.send() by the websocket gateway handler
    assert(sentToClient.length > 0, 'messages sent to client')
  })

  await runTest(
    'ignores events when adapter returns null via channel',
    async () => {
      wsAdapter.clear()

      const request = new PikkuFetchHTTPRequest(
        new Request('http://localhost/gateway/ws', { method: 'GET' })
      )
      const response = new PikkuFetchHTTPResponse()

      const channelHandler = await runLocalChannel({
        channelId: crypto.randomUUID(),
        request,
        response,
        route: '/gateway/ws',
      })

      assert(!!channelHandler, 'channel handler created')

      const sentToClient: any[] = []
      channelHandler!.registerOnSend((message) => {
        sentToClient.push(message)
      })

      await channelHandler!.open()

      // Send data without 'text' — adapter.parse() returns null
      await channelHandler!.message(
        JSON.stringify({ type: 'typing_indicator' })
      )

      await channelHandler!.close()

      // No auto-response should be sent for ignored events
      // (the channel may still send an empty result, but adapter.send should not be called)
      assertEqual(wsAdapter.sentMessages.length, 0, 'no adapter.send calls')
    }
  )

  // =========================================================================
  // Summary
  // =========================================================================

  const passed = results.filter((r) => r.passed).length
  const failed = results.filter((r) => !r.passed).length

  console.log(`\n${'─'.repeat(40)}`)
  console.log(
    `Results: ${passed} passed, ${failed} failed, ${results.length} total`
  )

  if (failed > 0) {
    console.log('\nFailed tests:')
    for (const r of results.filter((r) => !r.passed)) {
      console.log(`  ✗ ${r.name}: ${r.error}`)
    }
    console.log('\n✗ Some gateway tests failed!')
    process.exit(1)
  } else {
    console.log('\n✓ All gateway tests passed!')
  }
}

main().catch((e) => {
  console.error('\n✗ Fatal error:', e.message)
  console.error(e.stack)
  process.exit(1)
})
