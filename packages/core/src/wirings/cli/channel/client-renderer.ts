import type { Logger } from '../../../services/logger.js'

/** The CLI generator accepts exactly these services in a channel renderer. */
export type ClientCLIRenderServices = { logger: Logger }

/** A renderer running on a client receives its local logger and the reply. */
export type CorePikkuCLIClientRender<Data> = (
  services: ClientCLIRenderServices,
  data: Data,
  session?: undefined
) => void | Promise<void>

// The renderer's output is the command's output. Preserve the console
// arguments verbatim and never filter user-requested output by log level.
function createClientServices(): ClientCLIRenderServices {
  return {
    logger: {
      info: (...args: unknown[]) => console.info(...args),
      warn: (...args: unknown[]) => console.warn(...args),
      error: (...args: unknown[]) => console.error(...args),
      debug: (...args: unknown[]) => console.debug(...args),
      trace: (...args: unknown[]) => console.trace(...args),
      setLevel: () => {},
    },
  }
}

// knowledge: decisions/internals/cli-stdout-is-reserved-for-machine-readable-output.md
const renderJSON: CorePikkuCLIClientRender<unknown> = (_, data) => {
  console.log(JSON.stringify(data))
}

export function createClientRenderer(
  renderers: Record<string, CorePikkuCLIClientRender<any>>,
  fallback: CorePikkuCLIClientRender<any> = renderJSON
) {
  const services = createClientServices()
  return async (commandId: string | undefined, data: unknown) => {
    const renderer =
      commandId && Object.hasOwn(renderers, commandId)
        ? renderers[commandId]
        : undefined
    await (renderer ?? fallback)(services, data, undefined)
  }
}
