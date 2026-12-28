import {
  createClientRenderer,
  type CorePikkuCLIClientRender,
} from './client-renderer.js'
import { runChannelClient } from './channel-client.js'
import { shouldShowCLIHelp } from '../help.js'
import { pikkuState } from '../../../pikku-state.js'
import type { CLIMeta } from '../cli.types.js'
import { generateCommandHelp, parseCLIArguments } from '../command-parser.js'

/**
 * Runs a CLI program whose commands execute on a server, sending each parsed command over a pikku WebSocket and rendering the result locally.
 *
 * Parsing and help happen on the client. Exits the process with status 1 when
 * the program does not exist or the arguments do not parse; resolves when the
 * server reports the command complete or the socket closes, and rejects on a
 * socket or renderer error.
 */
export async function executeCLIViaChannel({
  programName,
  pikkuWS,
  args = process.argv.slice(2),
  renderers = {},
  defaultRenderer,
}: {
  programName: string
  pikkuWS: any // a CorePikkuWebsocket
  args?: string[]
  renderers?: Record<string, CorePikkuCLIClientRender<any>>
  defaultRenderer?: CorePikkuCLIClientRender<any>
}): Promise<void> {
  const cliMeta = pikkuState(null, 'cli', 'meta')
  if (!cliMeta || !('programs' in cliMeta)) {
    throw new Error(
      '[PKU342] CLI metadata not found. No CLI wirings were registered. See https://pikku.dev/docs/pikku-cli/errors/pku342 for more information.'
    )
  }
  const allCLIMeta = cliMeta as CLIMeta
  const programMeta = allCLIMeta.programs[programName]

  if (!programMeta) {
    console.error(`Error: CLI program "${programName}" not found`)
    process.exit(1)
  }

  const parsed = parseCLIArguments(args, programName, allCLIMeta)

  // Parsed first so that `<command> --help` resolves to that command's help.
  if (shouldShowCLIHelp(args, parsed.commandPath)) {
    const helpText = generateCommandHelp(
      programName,
      allCLIMeta,
      parsed.commandPath
    )
    console.log(helpText)
    return
  }

  if (parsed.errors.length > 0) {
    // knowledge: decisions/internals/cli-parse-errors-are-routed-by-message-prefix.md
    const hasUnknownCommand = parsed.errors.some(
      (error) =>
        error.startsWith('Unknown command:') ||
        error.startsWith('Command not found:') ||
        error.startsWith('Missing subcommand:')
    )

    if (hasUnknownCommand) {
      const helpText = generateCommandHelp(
        programName,
        allCLIMeta,
        parsed.commandPath
      )
      console.log(helpText)
      process.exit(1)
    } else {
      console.error('Errors:')
      parsed.errors.forEach((error) => console.error(`  ${error}`))
      process.exit(1)
    }
  }

  const data = { ...parsed.positionals, ...parsed.options }

  const commandId = parsed.commandPath.join('.')
  const render = createClientRenderer(renderers, defaultRenderer)

  if (Object.hasOwn(data, 'command')) {
    throw new Error(
      'The "command" argument is reserved for routing. Use raw CLI mode to pass it as data.'
    )
  }

  const commandRoute = pikkuWS.getRoute('command')
  return runChannelClient<unknown, void>({
    socket: pikkuWS.ws,
    subscribe: (handler) => commandRoute.subscribe(commandId, handler),
    unsubscribe: (handler) => commandRoute.unsubscribe(commandId, handler),
    send: () => commandRoute.send(commandId, data),
    closed: undefined,
    receive: (response, write, complete) => {
      if (
        response &&
        typeof response === 'object' &&
        'action' in response &&
        response.action === 'cli-control' &&
        'event' in response &&
        response.event === 'complete'
      ) {
        complete()
        return
      }
      write(() => render(commandId, response))
    },
  })
}
