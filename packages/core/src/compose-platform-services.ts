/**
 * How a generated entry and the CLI run a host's platform services modules.
 * Internal: a host module's author writes `createPlatformServices` with
 * `pikkuPlatformServices` and `serverLifecycle` with `pikkuServerLifecycle`
 * from `@pikku/core/lifecycle`; only the runtime composes them.
 */
import type { Logger } from './services/logger.js'
import { ConsoleLogger } from './services/logger-console.js'
import { LocalVariablesService } from './services/local-variables.js'
import { LocalSecretService } from './services/local-secrets.js'
import type { SchemaService } from './services/schema-service.js'
import type {
  CoreSingletonServices,
  ServerLifecycle,
} from './types/core.types.js'
import type {
  PlatformServicesContext,
  PlatformServicesModule,
} from './lifecycle.js'

export { deliverMessagesThrough } from './deliver-messages-through.js'

/**
 * The core services every runtime hands an app's `pikkuServices` factory,
 * filled in by the generated wrapper when the host passed none. `schema` is
 * there only when the project has a schema package the wrapper can build one
 * from.
 */
export type CoreServiceDefaults = Pick<
  CoreSingletonServices,
  'logger' | 'variables' | 'secrets' | 'schema'
>

/**
 * Fills in the core services a host did not pass: a console logger, the
 * variables of `process.env`, secrets read from those variables and, given
 * `createSchema`, a schema service. A service the host passed is kept as is.
 */
export function withCoreServiceDefaults<
  Existing extends Partial<CoreSingletonServices>,
>(
  existing: Existing,
  createSchema: (logger: Logger) => SchemaService
): Omit<Existing, keyof CoreServiceDefaults> & Required<CoreServiceDefaults>
export function withCoreServiceDefaults<
  Existing extends Partial<CoreSingletonServices>,
>(
  existing: Existing,
  createSchema?: (logger: Logger) => SchemaService
): Omit<Existing, keyof CoreServiceDefaults> & CoreServiceDefaults
export function withCoreServiceDefaults(
  existing: Partial<CoreSingletonServices>,
  createSchema?: (logger: Logger) => SchemaService
): CoreServiceDefaults {
  const logger = existing.logger ?? new ConsoleLogger()
  const variables = existing.variables ?? new LocalVariablesService()
  const secrets = existing.secrets ?? new LocalSecretService(variables)
  const schema = existing.schema ?? createSchema?.(logger)
  return {
    ...existing,
    logger,
    variables,
    secrets,
    ...(schema ? { schema } : {}),
  }
}

/** A platform services module and the name a warning or an error calls it by. */
export interface NamedPlatformServicesModule {
  name: string
  module: PlatformServicesModule
}

/**
 * Runs a host's platform services modules in order over the services the
 * runtime built. Each module's `createPlatformServices` receives what the
 * runtime and the modules before it returned, and always `secrets`: the app's
 * own, unless one of them has others. A module's service replaces the
 * runtime's silently; one that replaces an earlier module's is kept, with a
 * warning naming both modules.
 */
export const composePlatformServices = async (
  modules: readonly NamedPlatformServicesModule[],
  env: Record<string, string | undefined>,
  runtime: Record<string, any>,
  context: PlatformServicesContext,
  logger: Pick<Logger, 'warn'> = runtime.logger ?? console
): Promise<Record<string, any>> => {
  const services: Record<string, any> = { ...runtime }
  const returnedBy = new Map<string, string>()
  for (const { name, module } of modules) {
    const create = module.createPlatformServices
    if (typeof create !== 'function' && !module.serverLifecycle) {
      throw new Error(
        `Platform services module '${name}' exports neither createPlatformServices nor serverLifecycle.`
      )
    }
    if (typeof create !== 'function') continue
    const hosted = {
      ...(await create(
        env,
        {
          ...services,
          // Only handed over: the app makes its own from the variables it ends up with.
          secrets:
            services.secrets ??
            new LocalSecretService(
              services.variables ?? new LocalVariablesService(env)
            ),
        },
        {
          requiredServices: [...context.requiredServices],
        }
      )),
    }
    for (const key of Object.keys(hosted)) {
      const earlier = returnedBy.get(key)
      if (earlier !== undefined) {
        logger.warn(
          `Platform services module '${name}' replaces the ${key} that '${earlier}' returned.`
        )
      }
      returnedBy.set(key, name)
    }
    Object.assign(services, hosted)
  }
  return services
}

const COMPOSED_PARTS = Symbol.for('pikku.composedServerLifecycles')
type Composed<SS extends CoreSingletonServices> = ServerLifecycle<SS> & {
  [COMPOSED_PARTS]?: ServerLifecycle<SS>[]
}

/**
 * One server lifecycle running several in turn: `beforeStart` and `afterStart`
 * in the order given, `beforeStop` and `afterStop` in reverse. A generated
 * entry passes the host modules' lifecycles first and the app's last, so the
 * host's start work runs before the app's and its stop work after.
 *
 * A stop hook that rejects does not skip the others: every one runs, the first
 * error is rethrown for the caller to log, and any later ones are logged here.
 * A start hook that rejects stops what already started (its `beforeStop` and
 * `afterStop`, in reverse) before the error is rethrown, so a host's workers
 * are drained rather than cut off when the app fails to start. A composed
 * lifecycle passed in again is flattened into its parts, so nesting (hosts
 * composed, then composed with the app) rolls back once, in the flat order.
 */
export const composeServerLifecycles = <
  SS extends CoreSingletonServices = CoreSingletonServices,
>(
  lifecycles: ReadonlyArray<ServerLifecycle<SS> | undefined>
): ServerLifecycle<SS> => {
  const present = lifecycles.flatMap((lifecycle): ServerLifecycle<SS>[] =>
    !lifecycle
      ? []
      : ((lifecycle as Composed<SS>)[COMPOSED_PARTS] ?? [lifecycle])
  )
  const runAll = async (
    hook: 'beforeStop' | 'afterStop',
    order: ServerLifecycle<SS>[],
    services: SS
  ): Promise<unknown[]> => {
    const errors: unknown[] = []
    for (const lifecycle of order) {
      try {
        await lifecycle[hook]?.(services)
      } catch (error) {
        errors.push(error)
      }
    }
    return errors
  }
  const logEach = (services: SS, hook: string, errors: unknown[]) => {
    for (const error of errors) {
      services?.logger?.error(`Error in server lifecycle ${hook}:`, error)
    }
  }
  const rollBack = async (started: ServerLifecycle<SS>[], services: SS) => {
    const order = [...started].reverse()
    logEach(services, 'beforeStop', await runAll('beforeStop', order, services))
    logEach(services, 'afterStop', await runAll('afterStop', order, services))
  }
  const start =
    (hook: 'beforeStart' | 'afterStart') => async (services: SS) => {
      for (const [index, lifecycle] of present.entries()) {
        try {
          await lifecycle[hook]?.(services)
        } catch (error) {
          await rollBack(
            hook === 'beforeStart' ? present.slice(0, index) : present,
            services
          )
          throw error
        }
      }
    }
  const reversed = [...present].reverse()
  const stop = (hook: 'beforeStop' | 'afterStop') => async (services: SS) => {
    const errors = await runAll(hook, reversed, services)
    logEach(services, hook, errors.slice(1))
    if (errors.length > 0) throw errors[0]
  }
  const composed: ServerLifecycle<SS> = {
    beforeStart: start('beforeStart'),
    afterStart: start('afterStart'),
    beforeStop: stop('beforeStop'),
    afterStop: stop('afterStop'),
  }
  Object.defineProperty(composed, COMPOSED_PARTS, { value: present })
  return composed
}
