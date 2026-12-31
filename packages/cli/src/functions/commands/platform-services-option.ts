import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { PikkuError } from '@pikku/core/errors'
import type {
  CatchMessage,
  PlatformServicesModule,
} from '@pikku/core/lifecycle'
import {
  composePlatformServices,
  composeServerLifecycles,
} from '@pikku/core/internal/platform-services'
import type { ServerLifecycle } from '@pikku/core/types'
import { resolveEsmOnlyEntry } from '../../utils/resolve-esm-entry.js'
import { loadUserModule } from './load-user-project.js'

/**
 * A `--platformServices` module that cannot be used. A PikkuError, so the
 * runner prints the message without a stack trace.
 */
export class PikkuPlatformServicesOptionError extends PikkuError {}

/** A platform services option names a path (relative or absolute), not a package. */
export const isPathSpecifier = (specifier: string): boolean =>
  specifier.startsWith('.') || isAbsolute(specifier)

/** A compiled pikku binary resolves its own packages inside its embedded filesystem. */
const isEmbedded = (path: string): boolean =>
  path.includes('$bunfs') || path.includes('~BUN')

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

const realFile = (file: string): string => {
  try {
    return realpathSync(file)
  } catch {
    return file
  }
}

/** The `@pikku/core` package directory a file's imports resolve to, if any. */
const coreSeenFrom = (
  file: string
): { dir: string; version: string } | undefined => {
  const manifest = resolveFrom(createRequire(file), '@pikku/core/package.json')
  if (!manifest) return undefined
  try {
    const { version } = JSON.parse(readFileSync(manifest, 'utf-8'))
    return { dir: realFile(dirname(manifest)), version }
  } catch {
    return undefined
  }
}

/**
 * Whether a bundle of `file` takes code from `dir`. A module that imports
 * `@pikku/core` for its types alone (Studio's inbox module) can sit where a
 * different copy resolves and still bundle none of it: what counts is what the
 * bundler pulls in, not what could be resolved. A module that does not bundle
 * is taken to (the refusal stands).
 */
// knowledge: decisions/a-host-module-is-refused-for-the-core-it-bundles-not-the-core-it-could-resolve.md
const bundlesFrom = (file: string, dir: string): boolean => {
  try {
    const absWorkingDir = dirname(file)
    const { metafile } = buildSync({
      entryPoints: [file],
      absWorkingDir,
      bundle: true,
      write: false,
      metafile: true,
      platform: 'node',
      format: 'esm',
      logLevel: 'silent',
    })
    return Object.keys(metafile!.inputs).some((input) => {
      const path = realFile(resolve(absWorkingDir, input))
      return path === dir || path.startsWith(`${dir}/`)
    })
  } catch {
    return true
  }
}

/**
 * Refuses what would build a broken bundle: a project whose `@pikku/core`
 * predates the runtime the generated entry imports, and a module whose own
 * imports reach a second copy of `@pikku/core` (registries survive on
 * `globalThis`, class identity and `instanceof` do not).
 */
const assertOneUsableCore = (
  modules: ReadonlyArray<{ specifier: string; path: string }>,
  rootDir: string
) => {
  if (modules.length === 0) return
  const projectFile = join(rootDir, 'package.json')
  const projectCore = coreSeenFrom(projectFile)
  if (!projectCore) return
  if (
    !resolveFrom(
      createRequire(projectFile),
      '@pikku/core/internal/platform-services'
    )
  ) {
    throw new PikkuPlatformServicesOptionError(
      `--platformServices needs a newer @pikku/core: this project has @pikku/core ${projectCore.version}, which has no @pikku/core/internal/platform-services for the build to run host modules with. Upgrade @pikku/core to the version this CLI ships with.`
    )
  }
  for (const { specifier, path } of modules) {
    const moduleCore = coreSeenFrom(path)
    if (
      moduleCore &&
      moduleCore.dir !== projectCore.dir &&
      bundlesFrom(path, moduleCore.dir)
    ) {
      throw new PikkuPlatformServicesOptionError(
        `--platformServices '${specifier}' would bundle a second copy of @pikku/core (${moduleCore.version} at ${moduleCore.dir}) beside the project's (${projectCore.version} at ${projectCore.dir}). Add the package to the project's own dependencies so it resolves the project's copy.`
      )
    }
  }
}

/**
 * Resolves each module to a file and refuses one named twice (by the same path
 * twice, or by its package and its file): it would run, and connect, twice.
 * A package is resolved from the project first, so it uses the project's own
 * `@pikku/core`, then, when `cliFallback` is set, from this CLI's own install,
 * for a package the CLI depends on that the project's install did not hoist.
 * A compiled pikku binary has no install to fall back on.
 */
const resolvePlatformServices = (
  specifiers: readonly string[] | undefined,
  rootDir: string,
  flag: string
): string[] => {
  const seen = new Map<string, string>()
  const modules = (specifiers ?? []).map((specifier) => {
    let path = resolveModule(specifier, rootDir)
    if (!path && !isPathSpecifier(specifier)) {
      const fromCli = resolveFrom(createRequire(import.meta.url), specifier)
      if (fromCli && !isEmbedded(fromCli)) path = fromCli
    }
    if (!path) {
      throw new PikkuPlatformServicesOptionError(
        isPathSpecifier(specifier)
          ? `${flag} '${specifier}' was not found from ${rootDir}.`
          : `${flag} '${specifier}' was not found from ${rootDir}, nor from this CLI's own install. Add it to the project's dependencies; a compiled pikku binary has no install of its own to find it in.`
      )
    }
    const identity = realFile(path)
    const earlier = seen.get(identity)
    if (earlier !== undefined) {
      throw new PikkuPlatformServicesOptionError(
        `${flag} names ${identity} twice ('${earlier}' and '${specifier}'): it would run twice. Pass it once.`
      )
    }
    seen.set(identity, specifier)
    return { specifier, path }
  })
  assertOneUsableCore(modules, rootDir)
  return modules.map(({ path }) => path)
}

/** Each `--platformServices` module of a build, resolved to a file. */
export const resolveBuildPlatformServices = (
  specifiers: readonly string[] | undefined,
  rootDir: string
): string[] =>
  resolvePlatformServices(specifiers, rootDir, '--platformServices')

const exportsOf = (
  module: Record<string, unknown>
): PlatformServicesModule => ({
  createPlatformServices:
    typeof module.createPlatformServices === 'function'
      ? (module.createPlatformServices as PlatformServicesModule['createPlatformServices'])
      : undefined,
  serverLifecycle: module.serverLifecycle as ServerLifecycle<any> | undefined,
  createMessageCatcher:
    typeof module.createMessageCatcher === 'function'
      ? (module.createMessageCatcher as PlatformServicesModule['createMessageCatcher'])
      : undefined,
})

const loadHostModule = async (
  path: string,
  name: string
): Promise<PlatformServicesModule> => {
  const module = exportsOf(await loadUserModule(path))
  if (
    !module.createPlatformServices &&
    !module.serverLifecycle &&
    !module.createMessageCatcher
  ) {
    throw new PikkuPlatformServicesOptionError(
      `Platform services module '${name}' exports neither createPlatformServices nor serverLifecycle.`
    )
  }
  return module
}

/**
 * Loads each resolved build module once, before bundling, so one with no
 * host export fails the build rather than the deployed process. Loading runs the
 * module's top-level code; a host module keeps its work inside its exports.
 */
export const assertPlatformServicesExports = async (
  paths: readonly string[]
): Promise<void> => {
  for (const path of paths) await loadHostModule(path, path)
}

/**
 * Runs the platform services modules the host named with
 * `--platform-services` (repeatable, in order) over the local services, before
 * the app's `createSingletonServices` sees them as `existingServices`, and
 * returns their server lifecycles composed in order, for `pikku dev` and
 * `pikku serve` to run around the app's own.
 */
export const loadPlatformServicesOption = async <T extends Record<string, any>>(
  specifiers: string | readonly string[] | undefined,
  services: T,
  options: {
    rootDir: string
    env: Record<string, string | undefined>
    requiredServices: readonly string[]
  }
): Promise<{
  services: T
  serverLifecycle?: ServerLifecycle<any>
  /** The last module's that has one: a message is caught once. */
  catchMessage?: CatchMessage
  /** The files the modules resolved to, to keep out of the app's lifecycle. */
  paths: string[]
}> => {
  const named =
    typeof specifiers === 'string' ? [specifiers] : (specifiers ?? [])
  if (named.length === 0) return { services, paths: [] }
  const paths = resolvePlatformServices(
    named,
    options.rootDir,
    '--platform-services'
  )
  const modules = await Promise.all(
    paths.map(async (path, index) => ({
      name: named[index]!,
      module: await loadHostModule(path, named[index]!),
    }))
  )
  const composed = (await composePlatformServices(
    modules,
    options.env,
    services,
    { requiredServices: options.requiredServices }
  )) as T
  const catchMessage = modules
    .map(({ module }) => module.createMessageCatcher?.(options.env))
    .findLast(Boolean)
  const lifecycles = modules.map(({ module }) => module.serverLifecycle)
  return {
    services: composed,
    paths,
    catchMessage,
    serverLifecycle: lifecycles.some(Boolean)
      ? composeServerLifecycles(lifecycles)
      : undefined,
  }
}
