import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  locateBinary,
  type EngineBinarySpec,
  type LocateBinaryOptions,
} from '@pikku/inspector/native'

/**
 * The `process.platform-process.arch` pairs with a prebuilt `pikku-inspect`,
 * each under `prebuilt/<platform>-<arch>/` in this package. Mirrors
 * scripts/platforms.mjs.
 */
export const SUPPORTED_PLATFORMS = [
  'darwin-arm64',
  'linux-x64',
  'linux-arm64',
  'win32-x64',
] as const

/** The environment variable that points at a `pikku-inspect` binary. */
export const BIN_ENV = 'PIKKU_INSPECTOR_GO_BIN'

/**
 * This package's root, built at runtime. A literal `new URL('…', import.meta.url)`
 * is read by webpack as an asset to bundle, and a Cloudflare Workers bundle has
 * no `import.meta.url`, so it is read inside a function, never at module load.
 */
export const packageDir = (): string =>
  join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * Where this package's `pikku-inspect` is: `PIKKU_INSPECTOR_GO_BIN`, then the
 * prebuilt one for this platform, then one built in this package, then one
 * beside the running executable (the compiled CLI). Hand the result to
 * `setInspectorBinary` from `@pikku/inspector/native`.
 */
export const binaryPath = (
  env: NodeJS.ProcessEnv = process.env,
  options: LocateBinaryOptions = {}
): string =>
  locateBinary(
    {
      packageName: '@pikku/inspector-go',
      packageDir: packageDir(),
      executable: 'pikku-inspect',
      binEnv: BIN_ENV,
      platforms: SUPPORTED_PLATFORMS,
      buildHint: '`go build ./cmd/pikku-inspect` in @pikku/inspector-go',
    } satisfies EngineBinarySpec,
    env,
    options
  )
