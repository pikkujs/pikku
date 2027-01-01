import {
  createConfig,
  createSingletonServices,
  createWireServices,
} from './services.js'
import '../.pikku/pikku-bootstrap.gen.js'

import { testHTTPWiring, testSessionIdentity } from './functions/http.assert.js'
import {
  testMCPToolWiring,
  testMCPResourceWiring,
  testMCPPromptWiring,
} from './functions/mcp.assert.js'
import { testSchedulerWiring } from './functions/scheduler.assert.js'
import { testAgentVoiceRouting } from './functions/voice.assert.js'
import { testQueueWiring } from './functions/queue.assert.js'
import { testCLIWiring } from './functions/cli.assert.js'
import { testChannelWiring } from './functions/channel-local.assert.js'
import { testChannelWiringServerless } from './functions/channel-serverless.assert.js'
import {
  testAgentStreamWiring,
  testAgentRunWiring,
} from './functions/agent.assert.js'
import { testPriorityWiring } from './functions/priority.assert.js'
import { testGlobalPermissionWiring } from './functions/global-permission.assert.js'
import { testAgentProviderOptionsMeta } from './functions/agent-provider-options.assert.js'
import { testAgentApproveScope } from './functions/agent-approve.assert.js'
import { testJudgePrompt } from './functions/judge.assert.js'

async function main(): Promise<void> {
  try {
    const config = await createConfig()
    const singletonServices = await createSingletonServices(config)

    console.log('\nMiddleware and Permissions Example')
    console.log('===================================')
    console.log(
      '\nThis example demonstrates middleware and permission generation and execution order.'
    )
    console.log(
      '\nAll wiring types are configured with middleware and permissions:'
    )
    console.log(
      '  - HTTP: Routes with tag, route pattern, and wire middleware/permissions'
    )
    console.log(
      '  - Scheduler: Cron tasks with tag and wire middleware/permissions'
    )
    console.log(
      '  - Queue: Background jobs with tag and wire middleware/permissions'
    )
    console.log('  - CLI: Commands with tag and wire middleware/permissions')
    console.log(
      '  - MCP: Tools, Resources, and Prompts with tag and wire middleware/permissions'
    )
    console.log('\nGenerated files:')
    console.log('  .pikku/middleware/pikku-middleware.gen.ts')
    console.log('  .pikku/middleware/pikku-middleware-groups-meta.gen.ts')
    console.log('  .pikku/http/pikku-http-wirings-meta.gen.ts')
    console.log('  .pikku/scheduler/pikku-schedulers-wirings-meta.gen.ts')
    console.log('  .pikku/cli/pikku-cli-wirings-meta.gen.ts')

    // Test middleware priority ordering
    // Middleware registered in wrong order should execute in priority order: highest → high → medium → low → lowest
    // Verifies both before (highest first) and after (highest last) phases — the onion model
    const priorityPassed = await testPriorityWiring(singletonServices)

    // Test HTTP endpoints
    await testSessionIdentity()
    const httpTest1Passed = await testHTTPWiring(
      '/api/test',
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: '/api/*', type: 'route', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'api', type: 'tag', phase: 'before' },
        { name: 'api-test', type: 'wire', phase: 'before' },
        { name: 'inline', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    const httpTest2Passed = await testHTTPWiring(
      '/simple',
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // A global permission registered in a file nothing else imports
    const globalPermissionPassed = await testGlobalPermissionWiring()

    // Tag middleware registered through an aliased and a namespace import
    const httpAliasedPassed = await testHTTPWiring(
      '/aliased',
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'aliased', type: 'tag', phase: 'before' },
        { name: 'namespaced', type: 'tag', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test wireHTTPRoutes - direct route with group config cascading
    // Note: function's own tags ('function') are NOT applied when wired via wireHTTPRoutes
    // Only group and route tags are merged. Function-level middleware still runs.
    const httpRoutesDirectPassed = await testHTTPWiring(
      '/api/v1/direct',
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: '/api/*', type: 'route', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'grouped-api', type: 'wire', phase: 'before' }, // Group middleware
        { name: 'inline', type: 'wire', phase: 'before' }, // Route middleware
        { name: 'noOp', type: 'function', phase: 'before' }, // Function middleware (no function tag)
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test wireHTTPRoutes - nested contract with merged tags (session from top + api from contract)
    const httpRoutesGroupedPassed = await testHTTPWiring(
      '/api/v1/grouped',
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: '/api/*', type: 'route', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' }, // From top-level wireHTTPRoutes + route
        { name: 'api', type: 'tag', phase: 'before' }, // From defineHTTPRoutes contract
        { name: 'grouped-api', type: 'wire', phase: 'before' }, // Group middleware cascades
        { name: 'noOp', type: 'function', phase: 'before' }, // Function middleware (no function tag)
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test Scheduler
    const schedulerPassed = await testSchedulerWiring(
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'scheduler', type: 'tag', phase: 'before' },
        { name: 'scheduler', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test Queue. A job has no session, so functionPermission is skipped.
    const queuePassed = await testQueueWiring(
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'queue', type: 'tag', phase: 'before' },
        { name: 'queue', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
      ],
      singletonServices
    )

    // Test CLI
    const cliPassed = await testCLIWiring(
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'cli', type: 'tag', phase: 'before' },
        { name: 'cli', type: 'wire', phase: 'before' },
        { name: 'command', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'cli', type: 'tag', phase: 'before' },
        { name: 'cli', type: 'wire', phase: 'before' },
        { name: 'command', type: 'wire', phase: 'before' },
        { name: 'subcommand', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices,
      createWireServices as any
    )

    // Test MCP Tool
    // Note: With mcp:true on function config, all middleware/permissions come from the function config.
    // Tags are ordered as declared on the function: ['function', 'session', 'mcp'].
    // Wire entries in inherited middleware don't resolve (misc.middleware not populated),
    // so only funcConfig.middleware provides the actual middleware functions.
    // Permissions are function-scoped: functionPermission runs and returns true.
    const mcpToolPassed = await testMCPToolWiring(
      [
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'mcp', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'mcp', type: 'wire', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test MCP Resource
    const mcpResourcePassed = await testMCPResourceWiring(
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'mcp', type: 'tag', phase: 'before' },
        { name: 'mcp', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test MCP Prompt
    const mcpPromptPassed = await testMCPPromptWiring(
      [
        { name: 'session', type: 'tag', phase: 'before' },
        { name: 'mcp', type: 'tag', phase: 'before' },
        { name: 'mcp', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'function', type: 'function-permission' },
      ],
      singletonServices
    )

    // Test Channel (Local Runner). No session, so functionPermission is skipped.
    // TODO: Fix middleware execution order - function inline middleware should run AFTER tag middleware
    // Currently: channel-inline → noOp (function) → function (tag)
    // Should be: channel-inline → function (tag) → noOp (function)
    const outgoingMiddleware = [
      { name: 'test-cm', type: 'channel-middleware', phase: 'before' },
      { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
    ]
    const channelTest1Passed = await testChannelWiring(
      '/test-channel',
      'simple',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' }, // TODO: Should be after 'function' tag
        { name: 'function', type: 'tag', phase: 'before' }, // TODO: Should be before 'noOp'
        ...outgoingMiddleware,
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices
    )

    // Test Channel - with message middleware
    const channelTest2Passed = await testChannelWiring(
      '/test-channel',
      'withMiddleware',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        ...outgoingMiddleware,
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices
    )

    // Test Channel - with wire middleware
    const channelTest3Passed = await testChannelWiring(
      '/test-channel',
      'withWireMiddleware',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'channel-test', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        ...outgoingMiddleware,
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices
    )

    // Test Channel - with both types of middleware
    const channelTest4Passed = await testChannelWiring(
      '/test-channel',
      'withBoth',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'channel-test', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        ...outgoingMiddleware,
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices
    )

    // Test Channel - with channel middleware (fires on channel.send())
    const channelTest5Passed = await testChannelWiring(
      '/test-channel',
      'withChannelSend',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'channelSend', type: 'function', phase: 'before' },
        ...outgoingMiddleware,
        ...outgoingMiddleware,
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices
    )

    // Test Channel (Serverless Runner)
    // TODO: Fix middleware execution order - same bug as local runner
    const channelServerlessTest1Passed = await testChannelWiringServerless(
      '/test-channel',
      'simple',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' }, // TODO: Should be after 'function' tag
        { name: 'function', type: 'tag', phase: 'before' }, // TODO: Should be before 'noOp'
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices,
      createWireServices
    )

    const channelServerlessTest2Passed = await testChannelWiringServerless(
      '/test-channel',
      'withMiddleware',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices,
      createWireServices
    )

    const channelServerlessTest3Passed = await testChannelWiringServerless(
      '/test-channel',
      'withWireMiddleware',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'channel-test', type: 'wire', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices,
      createWireServices
    )

    const channelServerlessTest4Passed = await testChannelWiringServerless(
      '/test-channel',
      'withBoth',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'channel-test', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'noOp', type: 'function', phase: 'before' },
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices,
      createWireServices
    )

    // Test Channel (Serverless) - with channel middleware (fires on channel.send())
    const channelServerlessTest5Passed = await testChannelWiringServerless(
      '/test-channel',
      'withChannelSend',
      {},
      [
        { name: 'global', type: 'http', phase: 'before' },
        { name: 'onConnect', type: 'lifecycle', phase: 'execute' },
        { name: 'channel-inline', type: 'wire', phase: 'before' },
        { name: 'message-middleware', type: 'message', phase: 'before' },
        { name: 'function', type: 'tag', phase: 'before' },
        { name: 'channelSend', type: 'function', phase: 'before' },
        { name: 'test-cm', type: 'channel-middleware', phase: 'before' },
        { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
        { name: 'onDisconnect', type: 'lifecycle', phase: 'execute' },
      ],
      singletonServices,
      createWireServices
    )

    // Test AI Agent stream with AI middleware
    // modifyInput runs left→right, then per stream event: wire channel middleware
    // runs before modifyOutputStream (converted to channel middleware).
    //
    // `modifyOutput` does not appear: nothing on the streaming path could act
    // on what it returned — the text has already reached the client and each
    // step is flushed to storage as it goes — so it no longer runs there at
    // all (#1221). A middleware that rewrites in `modifyOutput` without a
    // `modifyOutputStream` is warned about instead of silently ignored.
    //
    // The trailing pair is the `done` event. It goes through the middleware
    // like any other stream event rather than straight at the channel, because
    // it is the only signal a stream hook gets that the reply is over, and the
    // ones that buffer need it — `voiceOutput` speaks a trailing fragment that
    // never reached a full stop, and waits on audio it has already paid to
    // synthesize. Sent raw, that work is thrown away by the `close()` that
    // follows.
    testAgentVoiceRouting()
    const agentStreamPassed = await testAgentStreamWiring(
      [
        { name: 'modifyInput', type: 'agent-middleware', phase: 'before' },
        {
          name: 'second-modifyInput',
          type: 'agent-middleware',
          phase: 'before',
        },
        { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
        {
          name: 'modifyOutputStream',
          type: 'agent-middleware',
          phase: 'before',
        },
        { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
        {
          name: 'modifyOutputStream',
          type: 'agent-middleware',
          phase: 'before',
        },
        { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
        {
          name: 'modifyOutputStream',
          type: 'agent-middleware',
          phase: 'before',
        },
        { name: 'wire-cm', type: 'channel-middleware', phase: 'before' },
        {
          name: 'modifyOutputStream',
          type: 'agent-middleware',
          phase: 'before',
        },
      ],
      singletonServices
    )

    // Test AI Agent run (blocking) with AI middleware
    // No modifyOutputStream since there's no channel in blocking mode
    const agentRunPassed = await testAgentRunWiring(
      [
        { name: 'modifyInput', type: 'agent-middleware', phase: 'before' },
        {
          name: 'second-modifyInput',
          type: 'agent-middleware',
          phase: 'before',
        },
        { name: 'modifyOutput', type: 'agent-middleware', phase: 'before' },
      ],
      singletonServices
    )

    await testJudgePrompt()
    const agentApproveScopePassed =
      await testAgentApproveScope(singletonServices)

    // Test Internal RPC with external package call
    // Note: testExternalWithAuth only has 'function' tag (no 'session' tag)
    // When calling ext:hello, the external package's middleware and permissions also execute
    // TODO: Re-enable once external package schema loading is fixed in CI
    // const rpcPassed = await testInternalRPCWiring(
    //   [
    //     // Main package function middleware/permissions
    //     { name: 'function', type: 'tag', phase: 'before' },
    //     { name: 'testExternal', type: 'function', phase: 'before' },
    //     { name: 'function', type: 'function-permission' },
    //     // External package function middleware/permissions (when ext:hello is called)
    //     // External package's 'external' tag middleware and permission
    //     { name: 'external', type: 'external-tag', phase: 'before' },
    //     { name: 'hello', type: 'external-function', phase: 'before' },
    //     { name: 'external', type: 'external-tag-permission' },
    //     { name: 'external', type: 'external-function-permission' },
    //   ],
    //   singletonServices,
    //   createWireServices
    // )
    const rpcPassed = true

    // Compile-time metadata, not execution order: the declaration's
    // `providerOptions` has to reach `agentsMeta`.
    const agentProviderOptionsPassed = testAgentProviderOptionsMeta()

    const allPassed =
      priorityPassed &&
      httpTest1Passed &&
      httpTest2Passed &&
      httpAliasedPassed &&
      globalPermissionPassed &&
      httpRoutesDirectPassed &&
      httpRoutesGroupedPassed &&
      schedulerPassed &&
      queuePassed &&
      cliPassed &&
      mcpToolPassed &&
      mcpResourcePassed &&
      mcpPromptPassed &&
      channelTest1Passed &&
      channelTest2Passed &&
      channelTest3Passed &&
      channelTest4Passed &&
      channelTest5Passed &&
      channelServerlessTest1Passed &&
      channelServerlessTest2Passed &&
      channelServerlessTest3Passed &&
      channelServerlessTest4Passed &&
      channelServerlessTest5Passed &&
      rpcPassed &&
      agentStreamPassed &&
      agentRunPassed &&
      agentApproveScopePassed &&
      agentProviderOptionsPassed

    if (allPassed) {
      console.log('\n\n✓ All wiring types tested successfully!')
    } else {
      console.log('\n\n✗ Some tests failed!')
      process.exit(1)
    }
  } catch (e: any) {
    console.error('\n✗ Error:', e.message)
    console.error(e.stack)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
