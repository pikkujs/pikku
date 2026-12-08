import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  realpathSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The engine-agnostic half of finding a native inspector binary. This package
 * never decides which engine runs: the caller (the CLI) loads one engine
 * package (`@pikku/inspector-go` or `@pikku/inspector-rs`), asks it where its
 * binary is, and hands the path to `setInspectorBinary`.
 */

export class InspectorBinaryNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InspectorBinaryNotFoundError'
  }
}

let configuredBinary: string | (() => string) | undefined

/**
 * Chooses the binary the inspection, helpers and sessions run: a path, or a
 * function that finds one, called each time a binary is needed. A command that
 * never runs the binary then never looks for it.
 */
export const setInspectorBinary = (
  binary: string | (() => string) | undefined
): void => {
  configuredBinary = binary
}

/** Whether `setInspectorBinary` has been called. */
export const hasInspectorBinary = (): boolean => configuredBinary !== undefined

/** The binary chosen by `setInspectorBinary`. */
export const getInspectorBinary = (): string => {
  if (configuredBinary === undefined) {
    throw new InspectorBinaryNotFoundError(
      'No native inspector binary is configured. Load an engine package ' +
        '(@pikku/inspector-go or @pikku/inspector-rs) and pass its ' +
        'binaryPath() to setInspectorBinary().'
    )
  }
  return typeof configuredBinary === 'function'
    ? configuredBinary()
    : configuredBinary
}

/**
 * This package's root, built at runtime. A literal `new URL('…', import.meta.url)`
 * is read by webpack as an asset to bundle, and the console addon is bundled
 * into Next.js apps. It is a function because a Cloudflare Workers bundle has
 * no `import.meta.url`: evaluating it when the module loads would crash the
 * worker at startup, though no worker ever runs the binary.
 */
export const sharedPackageDir = (): string =>
  join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * Package managers do not all keep a tarball's executable bit, so a prebuilt
 * binary that lost it gets it back on first use.
 */
const ensureExecutable = (path: string, platform: string): void => {
  if (platform === 'win32' || process.platform === 'win32') return
  try {
    accessSync(path, constants.X_OK)
  } catch {
    try {
      chmodSync(path, 0o755)
    } catch {
      // read-only install; running it reports the problem
    }
  }
}

/** What an engine package says about its own binary. */
export interface EngineBinarySpec {
  /** The npm package, for messages. */
  packageName: string
  /** The package's root: holds `prebuilt/` and `bin/`. */
  packageDir: string
  /** The executable name without `.exe`. */
  executable: string
  /** The environment variable that points at this engine's binary. */
  binEnv: string
  /** The `process.platform-process.arch` pairs it ships a prebuilt binary for. */
  platforms: readonly string[]
  /** How to build one by hand, for the not-found message. */
  buildHint: string
}

export interface LocateBinaryOptions {
  platform?: string
  arch?: string
  /** Holds `<platform>-<arch>/<executable>`; the package's `prebuilt/` by default. */
  prebuiltDir?: string
  /**
   * The running executable. A compiled `pikku` (Homebrew) has no prebuilt/,
   * so it looks for the binary beside itself; `process.execPath` by default.
   */
  execPath?: string
  /** The binary a local build writes; the package's `bin/` by default. */
  localBinary?: string
  exists?: (path: string) => boolean
}

export const executableFileName = (
  executable: string,
  platform: string = process.platform
): string => (platform === 'win32' ? `${executable}.exe` : executable)

const notFoundMessage = (
  spec: EngineBinarySpec,
  platform: string,
  arch: string
): string => {
  const target = `${platform}-${arch}`
  const hint = spec.platforms.includes(target)
    ? `${spec.packageName} is missing prebuilt/${target}; reinstall it.`
    : `There is no prebuilt binary for ${target} (prebuilt: ` +
      `${spec.platforms.join(', ')}). Build one with ${spec.buildHint} and ` +
      `point ${spec.binEnv} at it.`
  return (
    `No ${spec.executable} binary found for ${target}. ${hint} ` +
    `Alternatively set ${spec.binEnv} to a ${spec.executable} binary.`
  )
}

/**
 * Finds an engine's binary: its environment override first, then the prebuilt
 * one for this platform, then a binary built in the package, then one beside
 * the running executable (the compiled CLI).
 */
export const locateBinary = (
  spec: EngineBinarySpec,
  env: NodeJS.ProcessEnv = process.env,
  options: LocateBinaryOptions = {}
): string => {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const exists = options.exists ?? existsSync
  const executable = executableFileName(spec.executable, platform)

  const override = env[spec.binEnv]
  if (override) {
    if (!exists(override)) {
      throw new InspectorBinaryNotFoundError(
        `${spec.binEnv} is set to ${override}, which does not exist.`
      )
    }
    return override
  }

  const prebuilt = join(
    options.prebuiltDir ?? join(spec.packageDir, 'prebuilt'),
    `${platform}-${arch}`,
    executable
  )
  if (exists(prebuilt)) {
    ensureExecutable(prebuilt, platform)
    return prebuilt
  }

  const local = options.localBinary ?? join(spec.packageDir, 'bin', executable)
  if (exists(local)) return local

  const execPath = options.execPath ?? process.execPath
  const besides = [dirname(execPath)]
  try {
    besides.push(dirname(realpathSync(execPath)))
  } catch {
    // execPath is not on disk (a test); its own directory is enough
  }
  for (const dir of besides) {
    const beside = join(dir, executable)
    if (exists(beside)) return beside
  }

  throw new InspectorBinaryNotFoundError(notFoundMessage(spec, platform, arch))
}
