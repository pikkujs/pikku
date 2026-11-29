import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'
import { composePlatformServices } from '@pikku/core/lifecycle'
import { resolveEsmOnlyEntry } from '../../utils/resolve-esm-entry.js'
import { loadUserModule } from './load-user-project.js'

/** A platform services option names a path (relative or absolute), not a package. */
export const isPathSpecifier = (specifier: string): boolean =>
  specifier.startsWith('.') || isAbsolute(specifier)

const resolveFrom = (
  require: NodeJS.Require,
  specifier: string
): string | undefined => {
  try {
    return require.resolve(specifier)
  } catch {
    const entry = resolveEsmOnlyEntry(require, specifier)
    return entry && existsSync(entry) ? entry : undefined
  }
}

/**
 * The file a platform services specifier names: a path is read from `rootDir`,
 * a package is resolved from the project.
 */
export const resolveModule = (specifier: string, rootDir: string) => {
  if (isPathSpecifier(specifier)) {
    const path = resolve(rootDir, specifier)
    return existsSync(path) ? path : undefined
  }
  return resolveFrom(createRequire(join(rootDir, 'package.json')), specifier)
}

/**
 * Resolves each `--platformServices` module of a build to a file: from the
 * project first, so the bundle uses the project's own `@pikku/core`, then from
 * this CLI's own install, for a package the CLI depends on that the project's
 * install did not hoist.
 */
export const resolveBuildPlatformServices = (
  specifiers: readonly string[] | undefined,
  rootDir: string
): string[] =>
  (specifiers ?? []).map((specifier) => {
    const path =
      resolveModule(specifier, rootDir) ??
      (isPathSpecifier(specifier)
        ? undefined
        : resolveFrom(createRequire(import.meta.url), specifier))
    if (!path) {
      throw new Error(
        `--platformServices '${specifier}' was not found from ${rootDir} or from @pikku/cli.`
      )
    }
    return path
  })

/**
 * Runs the platform services module the host named with `--platform-services`
 * over the local services, before the app's `createSingletonServices` sees them
 * as `existingServices`. What its `createPlatformServices` returns replaces
 * them.
 */
export const loadPlatformServicesOption = async <T extends Record<string, any>>(
  specifier: string | undefined,
  services: T,
  options: {
    rootDir: string
    env: Record<string, string | undefined>
    requiredServices: readonly string[]
  }
): Promise<T> => {
  if (!specifier) return services
  const path = resolveModule(specifier, options.rootDir)
  if (!path) {
    throw new Error(
      `--platform-services '${specifier}' was not found from ${options.rootDir}.`
    )
  }
  const { createPlatformServices } = await loadUserModule(path)
  if (typeof createPlatformServices !== 'function') {
    throw new Error(
      `--platform-services '${specifier}' does not export createPlatformServices.`
    )
  }
  return (await composePlatformServices(
    [{ name: specifier, module: { createPlatformServices } }],
    options.env,
    services,
    { requiredServices: options.requiredServices }
  )) as T
}
