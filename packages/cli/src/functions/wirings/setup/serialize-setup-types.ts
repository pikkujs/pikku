/** The schema package the project can resolve, which the generated `pikkuServices` builds a default `schema` from. */
export interface DefaultSchemaService {
  name: string
  from: string
}

/**
 * Generates the setup surface — the factories a project declares exactly once,
 * at the point the application is brought up: config, singleton services,
 * per-wire services and, for an application, the server lifecycle. Grouping them apart from
 * the function types keeps `#pikku/function` to what a feature imports every
 * day and `#pikku/setup` to what bootstrap imports and never touches again.
 */
export const serializeSetupTypes = (
  functionTypesImportPath: string,
  configTypeImport: string,
  configTypeName: string | undefined,
  requiredServicesTypeImport: string,
  allowShadowedServices: string[] = [],
  {
    addon = false,
    schemaService,
    namedServicesPath,
  }: {
    addon?: boolean
    schemaService?: DefaultSchemaService
    namedServicesPath?: string
  } = {}
) => {
  return `/**
 * Config and service factory definitions, declared once per application
 */

import { pikkuState as __pikkuState } from '@pikku/core/state'
import { withCoreServiceDefaults as __withCoreServiceDefaults${addon ? '' : ', deliverMessagesThrough as __deliverMessagesThrough'} } from '@pikku/core/internal/platform-services'
import type { CoreServiceDefaults } from '@pikku/core/internal/platform-services'
${schemaService ? `import { ${schemaService.name} as __DefaultSchemaService } from '${schemaService.from}'\n` : ''}import { CreateWireServices${addon ? '' : ', ServerLifecycle'} } from '@pikku/core/types'
import type { SingletonServices } from '${functionTypesImportPath}'
${configTypeImport}
${requiredServicesTypeImport}
${namedServicesPath ? `import { wireNamedServices } from '${namedServicesPath}'\n` : ''}/**
 * This project's own config — whatever \`createConfig\` returns. Every singleton
 * service is built from it.
 */
${!configTypeName ? 'export type Config = any' : configTypeName === 'Config' ? 'export type { Config }' : `export type { ${configTypeName} as Config }`}

/**
 * Creates a Pikku config factory.
 * Use this to define your application's configuration factory.
 *
 * @param func - Config factory function that returns your application's config
 * @returns The config factory function
 *
 * @example snippet: pikkuConfig
 */
export const pikkuConfig = (
  func: (variables?: any, ...args: any[]) => Promise<Config>
) => func

/** Whether \`created\` keeps the host's service rather than replacing it: it holds \`host\` as a field, or is a copy of a plain \`host\` with more added. */
const __wraps = (created: any, host: any): boolean => {
  if (typeof created !== 'object' || created === null) return false
  if (Object.values(created).includes(host)) return true
  if (Object.getPrototypeOf(host) !== Object.prototype) return false
  const members = Object.keys(host)
  return members.length > 0 && members.every((name) => created[name] === host[name])
}

/**
 * Creates a Pikku singleton services factory.
 * Use this to define services that are created once and shared across all requests.
 *
 * The runtime passes the logger, variables, secrets and (with a schema package
 * installed) schema in \`existingServices\`, building defaults for any the host
 * did not pass; the factory hands them on and adds the app's own services.
 *
 * @param func - Singleton services factory function
 * @returns The singleton services factory function
 *
 * @example
 * \`\`\`typescript
 * export const createSingletonServices = pikkuServices(async (config, existingServices) => {
 *   return {
 *     config,
 *     db: await createDatabaseConnection(config.dbUrl, existingServices.logger)
 *   }
 * })
 * \`\`\`
 */
export const pikkuServices = (
  func: (config: Config, existingServices: Omit<Partial<SingletonServices>, keyof CoreServiceDefaults> & CoreServiceDefaults${schemaService ? " & Required<Pick<CoreServiceDefaults, 'schema'>>" : ''}) => Promise<Partial<Omit<RequiredSingletonServices, 'auth'>>>
) => {
  return async (config: Config, hostServices: Partial<SingletonServices> = {}) => {
    const existingServices = __withCoreServiceDefaults(hostServices${schemaService ? ', (logger) => new __DefaultSchemaService(logger)' : ''})
    const createdServices = await func(config, existingServices)
    const services = { ...existingServices, ...createdServices }
    const allowedToShadow = new Set<string>(${JSON.stringify(allowShadowedServices)})
    const shadowed = Object.keys(createdServices).filter(
      (name) =>
        !allowedToShadow.has(name) &&
        (hostServices as any)[name] !== undefined &&
        (hostServices as any)[name] !== (createdServices as any)[name] &&
        !__wraps((createdServices as any)[name], (hostServices as any)[name])
    )
    if (shadowed.length > 0) {
      ;(services as any).logger?.warn?.(
        \`createSingletonServices returned its own \${shadowed.join(', ')}, discarding what the host passed in. A host only passes a service it has already configured — a \\\`secrets\\\` holding this deployment's values, a \\\`kysely\\\` bound to its database — so the replacement starts empty and fails later somewhere unrelated. Write \\\`existingServices.<name> ?? new Own...\\\` to take the host's when there is one and still work standalone, or list the name under \\\`allowShadowedServices\\\` in pikku.config.json if replacing it is deliberate.\`
      )
    }
    const authFactory = __pikkuState(null, 'package', 'authFactory')
    if (authFactory) {
      let authInstance: Promise<unknown> | undefined
      ;(services as any).auth = () => {
        authInstance ??= Promise.resolve()
          .then(() => authFactory(services as any))
          .catch((error) => {
            authInstance = undefined
            throw error
          })
        return authInstance
      }
    }
    const resolved = ${namedServicesPath ? 'await wireNamedServices(services as RequiredSingletonServices)' : 'services as RequiredSingletonServices'}
${
  addon
    ? ''
    : `    ;(resolved as any).messaging = __deliverMessagesThrough((resolved as any).messageDeliveryService, (resolved as any).messaging)
`
}    __pikkuState(null, 'package', 'singletonServices', resolved as any)
    return resolved
  }
}

/**
 * Creates a Pikku wire services factory.
 * Use this to define services that are created per-request/session.
 *
 * @param func - Wire services factory function
 * @returns The wire services factory function
 *
 * @example snippet: shopWireServices
 */
export const pikkuWireServices = (
  func: (
    services: SingletonServices,
    wire: any
  ) => Promise<RequiredWireServices>
): CreateWireServices => {
  const factories = __pikkuState(null, 'package', 'factories')
  __pikkuState(null, 'package', 'factories', { ...factories, createWireServices: func as any })
  return func as unknown as CreateWireServices
}
${
  addon
    ? ''
    : `
export { pikkuPlatformServices, stopSingletonServices, type PlatformServicesContext } from '@pikku/core/lifecycle'

/**
 * Declares the work to run around the server's life: \`beforeStart\`,
 * \`afterStart\`, \`beforeStop\` and \`afterStop\`. Each is optional and receives
 * the singleton services, already created and already set, so startup work that
 * needs a service — migrations, seeding, starting a queue consumer — belongs
 * here rather than in the services factory.
 *
 * Export one declaration from the inspected source when hooks are needed.
 * The CLI runs them in \`pikku dev\` and \`pikku serve\`. The standalone provider
 * also includes these hooks in the generated executable.
 *
 * Order is beforeStart, the server starts, afterStart; on shutdown beforeStop,
 * services stop, the server stops, afterStop. \`afterStop\` runs once the
 * services are already stopped, so anything that needs a live service goes in
 * \`beforeStop\`.
 *
 * @example snippet: serverLifecycle
 */
export const pikkuServerLifecycle = (
  lifecycle: ServerLifecycle<RequiredSingletonServices>
): ServerLifecycle<RequiredSingletonServices> => lifecycle
`
}`
}
