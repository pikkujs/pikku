import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  locateBinary,
  setInspectorBinary,
  type EngineBinarySpec,
} from '../../src/native/binary.js'

export type TestEngine = 'go' | 'rs'

const packages = join(dirname(fileURLToPath(import.meta.url)), '../../..')

// The suites here run the real binaries, but this package depends on neither
// engine package: the binaries are found at their repo locations, or through
// PIKKU_INSPECTOR_GO_BIN / PIKKU_INSPECTOR_RS_BIN.
const SPECS: Record<TestEngine, EngineBinarySpec> = {
  go: {
    packageName: '@pikku/inspector-go',
    packageDir: join(packages, 'inspector-go'),
    executable: 'pikku-inspect',
    binEnv: 'PIKKU_INSPECTOR_GO_BIN',
    platforms: [],
    buildHint: '`bun run build:go` in packages/inspector-go',
  },
  rs: {
    packageName: '@pikku/inspector-rs',
    packageDir: join(packages, 'inspector-rust'),
    executable: 'pikku-inspect-rs',
    binEnv: 'PIKKU_INSPECTOR_RS_BIN',
    platforms: [],
    buildHint: '`cargo build --release` in packages/inspector-rust',
  },
}

export const TEST_ENGINES: readonly TestEngine[] = ['go', 'rs']

/** The path of an engine's binary; throws when there is none here. */
export const engineBinary = (engine: TestEngine): string =>
  locateBinary(SPECS[engine])

/**
 * The engines whose binary can be found here, for suites that run the real
 * thing. A missing one is skipped rather than failed: CI builds both, a
 * developer machine may have built only one.
 */
export const availableEngines = (): TestEngine[] =>
  TEST_ENGINES.filter((engine) => {
    try {
      engineBinary(engine)
      return true
    } catch {
      return false
    }
  })

/** Runs `body` with `engine`'s binary configured, then clears it. */
export const withEngine = async <T>(
  engine: TestEngine,
  body: () => Promise<T> | T
): Promise<T> => {
  setInspectorBinary(engineBinary(engine))
  try {
    return await body()
  } finally {
    setInspectorBinary(undefined)
  }
}

/** The binary of the first available engine, for suites that need any one. */
export const anyEngineBinary = (): string => {
  const [engine] = availableEngines()
  if (!engine) throw new Error('No native inspector binary is available')
  return engineBinary(engine)
}
