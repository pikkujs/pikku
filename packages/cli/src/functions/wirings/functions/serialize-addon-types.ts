import { join } from 'node:path'

export const ADDONS_META_FILE = join('addon', 'pikku-addons-meta.gen.json')

export type AddonsMeta = Record<
  string,
  {
    package: string
    remote?: true
    /** Known hosted contract names. These are never local handlers. */
    remoteFunctions?: string[]
    functions?: Record<string, { expose?: true }>
  }
>

export const serializeAddonsMeta = (
  declarations: Iterable<
    [string, { package: string; remote?: boolean; expose?: boolean | string[] }]
  >,
  addonFunctions: Record<string, Record<string, { expose?: boolean }>>,
  remoteAddonFunctions: Record<string, Record<string, unknown>> = {}
): string => {
  const meta: AddonsMeta = {}
  for (const [namespace, decl] of declarations) {
    if (decl.remote) {
      // A linked contract may only supply types. The explicit allowlist
      // still identifies the functions that this consumer forwards.
      const names = remoteAddonFunctions[namespace]
        ? Object.keys(remoteAddonFunctions[namespace])
        : Array.isArray(decl.expose)
          ? decl.expose
          : []
      meta[namespace] = {
        package: decl.package,
        remote: true,
        ...(names.length && { remoteFunctions: [...new Set(names)].sort() }),
      }
      continue
    }
    meta[namespace] = {
      package: decl.package,
      functions: Object.fromEntries(
        Object.entries(addonFunctions[namespace] ?? {}).map(([name, fn]) => [
          name,
          fn?.expose ? { expose: true } : {},
        ])
      ),
    }
  }
  return JSON.stringify(meta, null, 2)
}

/**
 * The install side of `#pikku/addon`, written for an application rather than an
 * addon. Installing an addon and authoring one are the same concept approached
 * from opposite ends, and a project is only ever one of the two — but they
 * cannot share a tree, because a runtime template maps `#pikku/*` onto a
 * sibling package through tsconfig `paths`, and `paths` are global to a tsx
 * process rather than scoped to the package that declared them. A linked
 * addon's leaves would otherwise resolve against the host application's, so an
 * addon generates its whole tree one level down and authors against
 * `#pikku/addon/<leaf>` — a depth at which an application has nothing to match,
 * leaving the resolver to fall back to Node's per-package `imports`.
 */
export const serializeAddonInstallTypes = (
  addonFunctionNames: Record<string, string[]> = {},
  registrations: Record<string, Record<string, string[]>> = {}
) => {
  const packages = Object.entries(addonFunctionNames).filter(
    ([, names]) => names.length > 0
  )

  // Nothing installed yet — the bootstrap run writes this before any addon's
  // metadata has been read, and a project with no addons never gets more.
  const targets = Object.entries(registrations)
  if (packages.length === 0 && !targets.length) {
    return `/**
 * Installing an addon into this application
 */

export { wireAddon, wireRemoteAddon } from '@pikku/core/addon'
`
  }

  const providers = targets
    .map(([owner, factories]) => {
      const fields = Object.entries(factories).map(([factory, names]) => {
        const allowed =
          names.map((name) => JSON.stringify(name)).join(' | ') || 'never'
        return `    ${JSON.stringify(factory)}?: readonly (${allowed})[]`
      })
      return `  ${JSON.stringify(owner)}: {\n${fields.join('\n')}\n  }`
    })
    .join('\n')

  const entries = packages
    .map(
      ([pkg, names]) =>
        `  ${JSON.stringify(pkg)}: ${names.map((name) => JSON.stringify(name)).join(' | ')}`
    )
    .join('\n')

  return `/**
 * Installing an addon into this application
 */

import { wireAddon as wireAddonCore } from '@pikku/core/addon'
import type { WireAddonConfig } from '@pikku/core/addon'

export { wireRemoteAddon } from '@pikku/core/addon'

/**
 * The functions each installed addon publishes. \`mcp\` and \`expose\` name them.
 */
type AddonFunctions = {
${entries}
}

type AddonRegistrations = {
${providers}
}

type AddonFunctionName<Package extends string> =
  Package extends keyof AddonFunctions ? AddonFunctions[Package] : string

/**
 * Installs an addon into this project: its functions, wirings and scopes become
 * part of the app, under the namespace and options given here.
 *
 * \`mcp: true\` offers every function the addon itself declared as a tool; a list
 * names the functions to offer, checked against the ones the addon publishes.
 * \`expose\` works the same way for \`rpc.exposed\`, and \`false\` exposes none.
 *
 * @example snippet: addonWiring
 */
export const wireAddon = <Package extends string>(
  config: Omit<WireAddonConfig, 'package' | 'mcp' | 'expose' | 'registrations'> & {
    package: Package
    registrations?: Package extends keyof AddonRegistrations ? AddonRegistrations[Package] : never
    mcp?: boolean | AddonFunctionName<Package>[]
    expose?: boolean | AddonFunctionName<Package>[]
  }
): void => wireAddonCore(config)
`
}

export const serializeAddonTypes = (
  singletonServicesTypeImport: string,
  singletonServicesTypeName: string,
  configTypeImport: string,
  requiredServicesTypeImport: string,
  typedSecretServiceImport: string,
  typedVariablesServiceImport: string,
  typedCredentialServiceImport: string | null = null
) => {
  return `/**
 * Addon package types for pikkuAddonConfig and pikkuAddonServices
 */

import type { CreateConfig } from '@pikku/core/types'
import type { PikkuWire } from '@pikku/core/types'
${singletonServicesTypeImport}
${configTypeImport}
${requiredServicesTypeImport}
${typedSecretServiceImport}
${typedVariablesServiceImport}
${typedCredentialServiceImport ? typedCredentialServiceImport : ''}

${singletonServicesTypeName !== 'SingletonServices' ? `type SingletonServices = ${singletonServicesTypeName}` : ''}
${configTypeImport.includes('Config type not found') ? 'type Config = any' : ''}

/**
 * Base services provided to addon package service factories.
 * These are always available from the parent application.
 */
export type AddonBaseServices = {
  logger: SingletonServices['logger']
  variables: TypedVariablesService
  secrets: TypedSecretService${typedCredentialServiceImport ? `\n  credentials: TypedCredentialService` : ''}
}

type AddonParentServices = Omit<Partial<SingletonServices>, 'variables' | 'secrets' | 'clusterRelay'> & AddonBaseServices

/**
 * Creates a Pikku config factory for addon packages.
 * Unlike pikkuConfig, this receives AddonBaseServices (logger, variables, secrets)
 * from the parent application, so addon packages can read variables/secrets during config creation.
 *
 * @example snippet: pikkuAddonConfig
 */
export const pikkuAddonConfig = <ExistingServices extends AddonParentServices>(
  func: (services: ExistingServices) => Promise<Config>
): CreateConfig<Config> => {
  return (async (_variables: any, existingServices?: Partial<SingletonServices>): Promise<Config> => {
    const { secrets, variables, ...rest } = (existingServices ?? {}) as unknown as SingletonServices
    return func({ ...rest, secrets: new TypedSecretService(secrets), variables: new TypedVariablesService(variables) } as ExistingServices)
  }) as unknown as CreateConfig<Config>
}

/**
 * Creates a Pikku singleton services factory for addon packages.
 * Unlike pikkuServices, this expects the parent application to provide
 * logger, variables, and secrets - no fallbacks needed.
 *
 * @param func - Addon services factory function that receives config and base services
 * @returns The singleton services factory function
 *
 * @example
 * \`\`\`typescript
 * export const createSingletonServices = pikkuAddonServices(async (
 *   config,
 *   { secrets }
 * ) => {
 *   const creds = await secrets.getSecret<GithubCredentials>('GITHUB_CREDENTIALS')
 *   const github = new GithubService(creds.reveal())
 *   return { github }
 * })
 * \`\`\`
 */
export const pikkuAddonServices = <T extends Record<string, any>, ExistingServices extends AddonParentServices>(
  func: (config: Config, services: ExistingServices) => Promise<T>
) => {
  return async (config: Config, existingServices?: Partial<SingletonServices>): Promise<RequiredSingletonServices> => {
    const { logger, variables, secrets, schema, tracer } = (existingServices ?? {}) as unknown as SingletonServices
    const typedVariables = new TypedVariablesService(variables)
    const typedSecrets = new TypedSecretService(secrets)
    const result = await func(config, { ...existingServices, logger, variables: typedVariables, secrets: typedSecrets } as ExistingServices)
    return {
      config,
      logger,
      schema,
      variables: typedVariables,
      secrets: typedSecrets,
      ...result,
      ...(tracer ? { tracer } : {}),
    } as unknown as RequiredSingletonServices
  }
}

/**
 * Creates a Pikku wire services factory for addon packages.
 * Wire services are created per-request and have access to the HTTP request context.
 *
 * @param func - Wire services factory function that receives singleton services and the wire context
 * @returns The wire services factory function
 *
 * @example
 * \`\`\`typescript
 * export const createWireServices = pikkuAddonWireServices(async (services, wire) => {
 *   const authHeader = wire.http?.request?.header('authorization')
 *   return { myService: new MyService(authHeader) }
 * })
 * \`\`\`
 */
export const pikkuAddonWireServices = <ExistingServices extends AddonParentServices>(
  func: (services: ExistingServices, wire: PikkuWire) => Promise<Record<string, any>>
) => {
  return ((services: any, wire: PikkuWire) => {
    const typedVariables = new TypedVariablesService(services.variables)
    const typedSecrets = new TypedSecretService(services.secrets)
    return func({ ...services, variables: typedVariables, secrets: typedSecrets } as ExistingServices, wire)
  }) as any
}
`
}
