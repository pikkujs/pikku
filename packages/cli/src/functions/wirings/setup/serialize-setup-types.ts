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
    addonVariableGrants = [],
  }: {
    addon?: boolean
    schemaService?: DefaultSchemaService
    /** `addonVariableGrants` from pikku.config.json: registered on the app's state, never an addon's. */
    addonVariableGrants?: string[]
  } = {}
) => {
  const addonVariableGrantsLine =
    !addon && addonVariableGrants.length > 0
      ? `\n// addonVariableGrants in pikku.config.json: variables every addon instance may read\n__pikkuState(null, 'package', 'addonVariableGrants', ${JSON.stringify(addonVariableGrants)})\n`
      : ''
  return `/**
 * Config and service factory definitions, declared once per application
 */

import { pikkuState as __pikkuState } from '@pikku/core/state'
import { withCoreServiceDefaults as __withCoreServiceDefaults } from '@pikku/core/internal/platform-services'
import type { CoreServiceDefaults } from '@pikku/core/internal/platform-services'
${schemaService ? `import { ${schemaService.name} as __DefaultSchemaService } from '${schemaService.from}'\n` : ''}import { CreateWireServices${addon ? '' : ', ServerLifecycle'} } from '@pikku/core/types'
import type { SingletonServices } from '${functionTypesImportPath}'
${configTypeImport}
${requiredServicesTypeImport}${addonVariableGrantsLine}
/**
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

/** Whether \`created\` holds \`host\` as one of its own fields: a wrapper of the host's service rather than a replacement. */
const __wraps = (created: unknown, host: unknown): boolean =>
  typeof created === 'object' && created !== null && Object.values(created).includes(host)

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
    const resolved = services as RequiredSingletonServices
    __pikkuState(null, 'package', 'singletonServices', resolved as any)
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
/**
 * Declares the work to run around the server's life: \`beforeStart\`,
 * \`afterStart\`, \`beforeStop\` and \`afterStop\`. Each is optional and receives
 * the singleton services, already created and already set, so startup work that
 * needs a service — migrations, seeding, starting a queue consumer — belongs
 * here rather than in the services factory.
 *
 * Export exactly one, from anywhere in \`sourceDirs\`. Only \`pikku dev\` and
 * \`pikku serve\` run these hooks; a runtime that owns its own entrypoint does
 * not.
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
