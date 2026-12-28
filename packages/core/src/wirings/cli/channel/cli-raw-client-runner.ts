import {
  createClientRenderer,
  type CorePikkuCLIClientRender,
} from './client-renderer.js'
import { runChannelClient } from './channel-client.js'
import type { RawCLIFrame } from './cli-raw-channel-runner.js'
import {
  createChannelRPCResponder,
  isChannelRPCRequest,
} from '../../channel/channel-rpc.js'
import type {
  ApprovalRequester,
  ChannelRPCRequest,
  Capabilities,
} from '../../channel/channel-rpc.js'
import { approverForMode, takeApprovalFlags } from './cli-approval.js'

/**
 * Runs a CLI command entirely on the server. Unlike `executeCLIViaChannel`,
 * argv is forwarded untouched and never parsed here, so the client carries no
 * command metadata and its version may drift from the server's.
 *
 * `capabilities` are the functions this client agrees to run on the server's
 * behalf: the map says what *can* run, and approval whether a call *should*.
 * `approve` overrides the mode otherwise read from argv and from whether there
 * is a terminal to ask at.
 */
export async function executeRawCLIViaChannel({
  pikkuWS,
  args = process.argv.slice(2),
  renderers = {},
  defaultRenderer,
  capabilities = {},
  approve,
}: {
  pikkuWS: any // CorePikkuWebsocket instance
  args?: string[]
  renderers?: Record<string, CorePikkuCLIClientRender<any>>
  defaultRenderer?: CorePikkuCLIClientRender<any>
  capabilities?: Capabilities
  approve?: ApprovalRequester
}): Promise<number> {
  // Stripped before argv goes to the server: a flag the server can see is one
  // the server could act on.
  const { mode, args: commandArgs } = takeApprovalFlags(args)
  // Aborted when the run ends, so a prompt still on stdin stops holding the
  // event loop open.
  const runEnded = new AbortController()
  const approver = approve ?? approverForMode(mode, { signal: runEnded.signal })

  const render = createClientRenderer(renderers, defaultRenderer)

  const commandRoute = pikkuWS.getRoute('command')
  // Capability replies bypass the render queue. A slow capability cannot
  // delay output, and a late reply cannot write to a finished socket.
  const respond = createChannelRPCResponder({
    capabilities,
    approve: approver,
    send: (data) => {
      if (!runEnded.signal.aborted && pikkuWS.ws.readyState === 1) {
        pikkuWS.ws.send(JSON.stringify(data))
      }
    },
  })

  return runChannelClient<RawCLIFrame | ChannelRPCRequest, number>({
    socket: pikkuWS.ws,
    subscribe: (handler) => pikkuWS.subscribe(handler),
    unsubscribe: (handler) => pikkuWS.unsubscribe(handler),
    send: () => commandRoute.send('__raw', { args: commandArgs }),
    stop: () => runEnded.abort(),
    // Only a completion frame carries the command's exit code.
    closed: 1,
    receive: (message, write, complete) => {
      if (isChannelRPCRequest(message)) {
        void respond(message)
        return
      }
      // Ignore routing echoes and frames outside the CLI protocol.
      switch (message?.action) {
        case 'cli-output':
        case 'cli-result': {
          const value =
            message.action === 'cli-output' ? message.data : message.result
          write(async () => {
            try {
              await render(message.commandId, value)
            } catch (error) {
              console.error(error)
            }
          })
          break
        }
        case 'cli-help':
          write(() => console.log(message.help))
          break
        case 'cli-error':
          write(() => console.error(message.error))
          break
        case 'cli-control':
          if (message.event === 'complete') complete(message.exitCode ?? 0)
          break
      }
    },
  }).catch((error) => {
    console.error(error?.message ?? String(error))
    return 1
  })
}
