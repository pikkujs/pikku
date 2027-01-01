import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import semver from 'semver'
import { PikkuError } from '@pikku/core/errors'
import type { PlatformServicesModule } from '@pikku/core/lifecycle'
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

/** The package a file belongs to: its folder and manifest. */
const packageOf = (file: string) => {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json')
    if (existsSync(manifest)) {
      const { name, peerDependencies } = JSON.parse(
        readFileSync(manifest, 'utf-8')
      )
      // A folder may carry a package.json that only says `type`.
      if (name) return { dir, name, needs: peerDependencies?.['@pikku/core'] }
    }
    if (dir === dirname(dir)) return undefined
  }
}

/**
 * A host's module as the project can run it. One whose imports reach another
 * copy of `@pikku/core` than the project's, or none, is bundled into the
 * project's `node_modules/.cache` without core, so that it finds the project's:
 * registries survive a second copy on `globalThis`, class identity and
 * `instanceof` do not. One that imports core for its types alone (Studio's
 * inbox module) runs from where it is.
 */
// knowledge: decisions/a-host-module-runs-on-the-projects-core.md
const onProjectCore = (
  { specifier, path }: { specifier: string; path: string },
  projectCore: { dir: string; version: string },
  rootDir: string
): string => {
  // Node loads a linked module from its real folder, so look for core from there.
  const real = realFile(path)
  if (coreSeenFrom(real)?.dir === projectCore.dir) return path
  let code: string
  try {
    const { outputFiles, metafile } = buildSync({
      entryPoints: [path],
      absWorkingDir: dirname(path),
      bundle: true,
      write: false,
      metafile: true,
      platform: 'node',
      format: 'esm',
      outfile: 'module.mjs',
      external: ['@pikku/core', 'bun', 'bun:*'],
      // What a CommonJS dependency expects. Not under Node's names: the build
      // bundles this file again, into one that declares those itself.
      define: { __dirname: '__hostDirname', __filename: '__hostFilename' },
      banner: {
        js: `import { createRequire as __hostRequire } from 'node:module'
import { dirname as __hostDirnameOf } from 'node:path'
import { fileURLToPath as __hostPathOf } from 'node:url'
const require = __hostRequire(import.meta.url)
const __hostFilename = __hostPathOf(import.meta.url)
const __hostDirname = __hostDirnameOf(__hostFilename)`,
      },
      logLevel: 'silent',
    })
    const [output] = Object.values(metafile.outputs)
    if (!output!.imports.some(({ path }) => /^@pikku\/core(\/|$)/.test(path))) {
      return path
    }
    code = outputFiles[0]!.text
  } catch (error) {
    throw new PikkuPlatformServicesOptionError(
      `--platformServices '${specifier}' could not be bundled to run on this project's @pikku/core: ${error instanceof Error ? error.message : error}`
    )
  }
  const owner = packageOf(path)
  // A linked package's range may be `workspace:*`, which says nothing here.
  if (
    semver.validRange(owner?.needs) &&
    !semver.satisfies(projectCore.version, owner!.needs, {
      includePrerelease: true,
    })
  ) {
    const fix = semver.gtr(projectCore.version, owner!.needs, {
      includePrerelease: true,
    })
      ? `Update '${owner!.name}' to a version made for this core.`
      : "Upgrade the project's @pikku/core."
    throw new PikkuPlatformServicesOptionError(
      `--platformServices '${specifier}' needs @pikku/core ${owner!.needs}, and this project has ${projectCore.version}. ${fix}`
    )
  }
  const file = join(
    rootDir,
    'node_modules/.cache/pikku/host-modules',
    owner?.name ?? 'module',
    // Two installations of one package must not share a file.
    createHash('sha256').update(real).digest('hex').slice(0, 8),
    relative(owner?.dir ?? parse(path).root, path).replace(/\.[^.]+$/, '.mjs')
  )
  mkdirSync(dirname(file), { recursive: true })
  // Renamed into place: another process of the project may be reading it.
  const written = `${file}.${process.pid}`
  writeFileSync(written, code)
  renameSync(written, file)
  return file
}

/**
 * Every module on the project's own `@pikku/core`. Refuses a project whose core
 * predates the runtime the generated entry imports.
 */
const onOneCore = (
  modules: ReadonlyArray<{ specifier: string; path: string }>,
  rootDir: string
): string[] => {
  const paths = modules.map(({ path }) => path)
  if (modules.length === 0) return paths
  const projectFile = join(rootDir, 'package.json')
  const projectCore = coreSeenFrom(projectFile)
  if (!projectCore) return paths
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
  return modules.map((module) => onProjectCore(module, projectCore, rootDir))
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
  return onOneCore(modules, rootDir)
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
})

const loadHostModule = async (
  path: string,
  name: string
): Promise<PlatformServicesModule> => {
  const module = exportsOf(await loadUserModule(path))
  if (!module.createPlatformServices && !module.serverLifecycle) {
    throw new PikkuPlatformServicesOptionError(
      `Platform services module '${name}' exports neither createPlatformServices nor serverLifecycle.`
    )
  }
  return module
}

/**
 * Loads each resolved build module once, before bundling, so one with neither
 * export fails the build rather than the deployed process. Loading runs the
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
  const lifecycles = modules.map(({ module }) => module.serverLifecycle)
  return {
    services: composed,
    paths,
    serverLifecycle: lifecycles.some(Boolean)
      ? composeServerLifecycles(lifecycles)
      : undefined,
  }
}
