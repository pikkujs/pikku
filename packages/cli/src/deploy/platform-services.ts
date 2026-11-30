import { realpathSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import type { InspectorState } from '@pikku/inspector'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { PikkuError } from '@pikku/core/errors'
import type {
  EntryGenerationContext,
  EntryPlatformServices,
  ProviderAdapter,
} from '@pikku/deploy'

export const PLATFORM_SERVICES_FILE = 'platform-services.gen.ts'

/**
 * The services a unit's own generated `pikku-services.gen.ts` marks as
 * required: what the functions, middleware and permissions it bundles
 * destructure. Empty when the file is missing.
 */
export const readUnitRequiredServices = async (
  pikkuDir: string
): Promise<Set<string>> => {
  const required = new Set<string>()
  try {
    const content = await readFile(
      join(pikkuDir, 'pikku-services.gen.ts'),
      'utf-8'
    )
    const block = content.match(
      /export const requiredSingletonServices = \{([^}]+)\}/
    )
    for (const line of block?.[1]!.split('\n') ?? []) {
      const kv = line.match(/'([^']+)':\s*true/)
      if (kv) required.add(kv[1]!)
    }
  } catch {
    // No services map: the unit reaches nothing.
  }
  return required
}

/**
 * The file a unit's entry imports to run the host's platform services modules.
 * It exports `createPlatformServices(env, runtime)`, which returns what the
 * entry already holds with what the modules return over it, in the order they
 * were given (`composePlatformServices` from `@pikku/core/internal/platform-services`), and
 * `serverLifecycle`, the modules' own lifecycles in that order.
 *
 * Each module is imported as a namespace, so one that exports only
 * `createPlatformServices` or only `serverLifecycle` still bundles.
 *
 * With a `coercionMap`, a `kysely` the host creates is wrapped with
 * `createCoercionPlugin`, so a deployed query returns the Date, boolean and
 * parsed JSON values `pikku dev` returns. The entry's own `kysely` is left as
 * it is.
 */
export const serializePlatformServices = (options: {
  /** The import specifiers of the host's modules, in the order they run. */
  hostModules: readonly string[]
  /** What warnings call each module, in the same order. Default: its specifier. */
  names?: readonly string[]
  /** The services the unit reaches, handed to the host modules. */
  requiredServices: readonly string[]
  coercionMap?: Record<string, Record<string, string>>
}): string => {
  const { hostModules, requiredServices, coercionMap } = options
  const names = options.names ?? hostModules
  const coerce =
    coercionMap !== undefined && Object.keys(coercionMap).length > 0

  return [
    ...(coerce ? [`import { createCoercionPlugin } from '@pikku/kysely'`] : []),
    `import { composePlatformServices, composeServerLifecycles } from '@pikku/core/internal/platform-services'`,
    `import type { PlatformServicesModule } from '@pikku/core/lifecycle'`,
    ...hostModules.map(
      (hostModule, i) =>
        `import * as __pikkuHost${i} from ${JSON.stringify(hostModule)}`
    ),
    ``,
    `const hostModules = [`,
    ...names.map(
      (name, i) =>
        `  { name: ${JSON.stringify(name)}, module: __pikkuHost${i} as unknown as PlatformServicesModule },`
    ),
    `]`,
    ``,
    ...(coerce
      ? [
          `const coercionMap = ${JSON.stringify(coercionMap)}`,
          ``,
          `const coercedKysely = (kysely: any): any => {`,
          `  const coerced = kysely.withPlugin(createCoercionPlugin({ map: coercionMap as any }))`,
          `  return Object.assign(coerced, { stop: () => (kysely.stop ? kysely.stop() : coerced.destroy()) })`,
          `}`,
          ``,
        ]
      : []),
    `export const createPlatformServices = async (`,
    `  env: Record<string, string | undefined>,`,
    `  runtime: Record<string, unknown> = {}`,
    `): Promise<Record<string, unknown>> => {`,
    `  const hosted: Record<string, any> = await composePlatformServices(hostModules, env, runtime, { requiredServices: ${JSON.stringify(requiredServices)} })`,
    ...(coerce
      ? [
          `  if (hosted.kysely && hosted.kysely !== runtime.kysely) hosted.kysely = coercedKysely(hosted.kysely)`,
        ]
      : []),
    `  return hosted`,
    `}`,
    ``,
    `export const serverLifecycle = composeServerLifecycles(hostModules.map(({ module }) => module.serverLifecycle))`,
    ``,
  ].join('\n')
}

/**
 * What a module is called in the bundle's warnings: its path inside
 * `node_modules`, else its path from the unit, so the build machine's absolute
 * paths stay out of the deployed artifact's logs.
 */
const moduleName = (module: string, unitDir: string): string => {
  const normalised = module.replace(/\\/g, '/')
  const inPackages = normalised.lastIndexOf('/node_modules/')
  if (inPackages !== -1)
    return normalised.slice(inPackages + '/node_modules/'.length)
  return isAbsolute(module)
    ? relative(unitDir, module).replace(/\\/g, '/')
    : module
}

/**
 * The provider's platform services modules as a list, in the order they run.
 * Without a unit's context (the check before any unit builds), a provider that
 * cannot answer names none of the host's.
 */
const providerModules = (
  provider: ProviderAdapter,
  ctx: EntryGenerationContext | undefined
): readonly string[] => {
  let named: string | readonly string[] | undefined
  try {
    named = provider.platformServicesModule?.(ctx)
  } catch (error) {
    if (ctx) throw error
    return []
  }
  if (!named) return []
  return typeof named === 'string' ? [named] : named
}

/**
 * Refuses the modules the host passed with `--platformServices` when the
 * provider does not return every one of them: it would build without them.
 * Called once per provider before anything builds or deploys, and again for
 * each unit.
 */
export const assertProviderTakesPlatformServices = (
  provider: ProviderAdapter,
  requested: readonly string[] | undefined,
  ctx?: EntryGenerationContext
): readonly string[] => {
  const hostModules = providerModules(provider, ctx)
  const ignored = (requested ?? []).filter(
    (module) => !hostModules.includes(module)
  )
  if (ignored.length > 0) {
    throw new PikkuPlatformServicesIgnoredError(
      `Deploy provider '${provider.name}' does not take --platformServices: it names its own platform services modules (${hostModules.length > 0 ? hostModules.join(', ') : 'none'}), so ${ignored.join(', ')} would not be in the build. Drop the flag, or build with a provider that takes it (standalone).`
    )
  }
  return hostModules
}

/**
 * Which backends of a deploy run get the host's `--platformServices`: each one
 * whose provider takes them. A backend whose provider does not is built
 * without them, with a warning; when no backend's provider takes them the run
 * is refused, before anything builds.
 */
export const platformServicesPerBackend = (
  backends: ReadonlyArray<{ name: string; provider: ProviderAdapter }>,
  requested: readonly string[],
  logger: { warn(message: string): void }
): Map<string, readonly string[]> => {
  const chosen = new Map<string, readonly string[]>()
  if (requested.length === 0) {
    for (const { name } of backends) chosen.set(name, [])
    return chosen
  }
  let refusal: unknown
  for (const { name, provider } of backends) {
    try {
      assertProviderTakesPlatformServices(provider, requested)
      chosen.set(name, requested)
    } catch (error) {
      if (!(error instanceof PikkuPlatformServicesIgnoredError)) throw error
      refusal ??= error
      chosen.set(name, [])
    }
  }
  if ([...chosen.values()].every((modules) => modules.length === 0)) {
    throw (
      refusal ??
      new PikkuPlatformServicesIgnoredError(
        `No backend in this run takes --platformServices (${requested.join(', ')}). Drop the flag, or deploy a backend whose provider takes it.`
      )
    )
  }
  for (const { name, provider } of backends) {
    if (chosen.get(name)!.length === 0) {
      logger.warn(
        `Backend '${name}' (${provider.name}) does not take --platformServices, so it is built without ${requested.join(', ')}.`
      )
    }
  }
  return chosen
}

/**
 * A unit's host modules: every module its provider names for it, whether by
 * itself or because the host passed it with `--platformServices` (refused when
 * the provider leaves a requested one out), in the order they run. The one list
 * both the generated file and the app's lifecycle discovery use.
 */
export const unitHostModules = (
  provider: ProviderAdapter,
  ctx: EntryGenerationContext,
  requested: readonly string[] | undefined
): readonly string[] =>
  assertProviderTakesPlatformServices(provider, requested, ctx)

/**
 * The app's server lifecycle, for entries that can call it.
 *
 * The hooks are resolved to an import rather than read at build time because
 * they are the app's own code and have to run in the app's own process, with
 * the services that process built.
 */
export function resolveLifecycle(
  unitDir: string,
  state: Pick<InspectorState, 'filesAndMethods' | 'serverLifecycleFactories'>,
  hostModules: readonly string[] = []
): { importPath: string; variable: string } | undefined {
  const factory = appLifecycleFactory(state, hostModules, unitDir)
  if (!factory) return undefined

  let rel = relative(unitDir, factory.file).replace(/\\/g, '/')
  if (!rel.startsWith('.')) rel = `./${rel}`

  return {
    importPath: rel.replace(/\.tsx?$/, '.js'),
    variable: factory.variable,
  }
}

/**
 * Sets a unit's app lifecycle and writes its platform services file from one
 * list of host modules, so a module the provider names is never also taken
 * for the app's lifecycle and run twice.
 */
export async function prepareUnitPlatformServices(options: {
  provider: ProviderAdapter
  ctx: EntryGenerationContext
  state: Pick<InspectorState, 'filesAndMethods' | 'serverLifecycleFactories'>
  requiredServices: ReadonlySet<string>
  projectServicesRead?: readonly string[]
  requested?: readonly string[]
}): Promise<void> {
  const { provider, ctx } = options
  const hostModules = unitHostModules(provider, ctx, options.requested)
  ctx.lifecycle = resolveLifecycle(ctx.unitDir, options.state, hostModules)
  ctx.platformServices = await writeUnitPlatformServices({
    provider,
    ctx,
    requiredServices: options.requiredServices,
    projectServicesRead: options.projectServicesRead,
    hostModules,
  })
}

/**
 * Writes the platform services file for a unit whose provider names host
 * modules, or removes a stale one and returns undefined when it names none.
 *
 * `requested` is what the host passed with `--platformServices`; see
 * {@link assertProviderTakesPlatformServices}.
 */
export async function writeUnitPlatformServices(options: {
  provider: ProviderAdapter
  ctx: EntryGenerationContext
  /** The services the unit's functions, middleware and permissions destructure. */
  requiredServices: ReadonlySet<string>
  /** The services the project's own service factory reads. */
  projectServicesRead?: readonly string[]
  /** The modules the host named with `--platformServices`. */
  requested?: readonly string[]
  /** The unit's modules, already checked by {@link unitHostModules}. */
  hostModules?: readonly string[]
}): Promise<EntryPlatformServices | undefined> {
  const { provider, ctx } = options
  const file = join(ctx.unitDir, PLATFORM_SERVICES_FILE)
  const hostModules =
    options.hostModules ?? unitHostModules(provider, ctx, options.requested)
  if (hostModules.length === 0) {
    await rm(file, { force: true })
    return undefined
  }

  await writeFile(
    file,
    serializePlatformServices({
      hostModules,
      names: hostModules.map((module) => moduleName(module, ctx.unitDir)),
      coercionMap: ctx.coercionMap,
      requiredServices: [
        ...new Set([
          ...options.requiredServices,
          ...(options.projectServicesRead ?? []),
        ]),
      ].sort(),
    }),
    'utf-8'
  )
  return { importPath: `./${PLATFORM_SERVICES_FILE.replace(/\.ts$/, '.js')}` }
}

/**
 * The host named platform services modules the provider would leave out. A
 * PikkuError, so the runner prints the message without a stack trace.
 */
export class PikkuPlatformServicesIgnoredError extends PikkuError {}

const realFile = (file: string): string => {
  try {
    return realpathSync(file)
  } catch {
    return file
  }
}

/**
 * The file a host module specifier names, for comparing with the files the
 * inspector saw: a relative one is resolved against `baseDir`, the directory
 * the import that uses it is written in (the unit's, for a generated entry);
 * an absolute one is kept; a package specifier is kept as it is, since a
 * package is never inspected source.
 */
export const hostModuleFile = (module: string, baseDir: string): string =>
  module.startsWith('.') ? resolve(baseDir, module) : module

/**
 * The app's own lifecycle export. A host module the build was given with
 * `--platformServices` runs through the host composition, so when it sits in
 * the inspected source its `pikkuServerLifecycle` is not the app's: it is left
 * out, and the one that remains is the app's.
 */
export const appLifecycleFactory = (
  state: Pick<InspectorState, 'filesAndMethods' | 'serverLifecycleFactories'>,
  hostModules: readonly string[],
  baseDir: string
): { file: string; variable: string } | undefined => {
  const chosen = state.filesAndMethods.serverLifecycleFactory
  if (hostModules.length === 0) return chosen
  const hosts = new Set(
    hostModules.map((module) => realFile(hostModuleFile(module, baseDir)))
  )
  const candidates = [...(state.serverLifecycleFactories ?? new Map())]
    .filter(([file]) => !hosts.has(realFile(file)))
    .flatMap(([file, exports]) =>
      exports.map(({ variable }) => ({ file, variable }))
    )
  if (chosen && !hosts.has(realFile(chosen.file))) return chosen
  return candidates.length === 1 ? candidates[0] : undefined
}
