import {
  hasInspectorBinary,
  InspectorBinaryNotFoundError,
  setInspectorBinary,
} from '@pikku/inspector/native'

/** The inspectors that speak the protocol: `go` is `pikku-inspect`, `rs` is `pikku-inspect-rs`. */
export type InspectorEngine = 'go' | 'rs'

export const INSPECTOR_ENGINES: readonly InspectorEngine[] = ['go', 'rs']

export const isInspectorEngine = (value: unknown): value is InspectorEngine =>
  typeof value === 'string' &&
  (INSPECTOR_ENGINES as readonly string[]).includes(value)

/** The npm package that ships each engine. */
export const ENGINE_PACKAGES: Record<InspectorEngine, string> = {
  go: '@pikku/inspector-go',
  rs: '@pikku/inspector-rs',
}

/** The engine used when neither `--inspector`, `PIKKU_INSPECTOR` nor the config key names one. */
export const DEFAULT_ENGINE: InspectorEngine = 'rs'

export type InspectorEngineSelection = {
  /** `--inspector`, which beats `PIKKU_INSPECTOR`. */
  flag?: unknown
  /** The `inspector` key of pikku.config.json, which `PIKKU_INSPECTOR` beats. */
  config?: unknown
  env?: NodeJS.ProcessEnv
}

const named = (value: unknown): value is string =>
  value !== undefined && value !== ''

const parse = (source: string, value: unknown): InspectorEngine => {
  if (!isInspectorEngine(value)) {
    throw new Error(
      `${source} is ${JSON.stringify(value)}; expected one of ${INSPECTOR_ENGINES.join(', ')}.`
    )
  }
  return value
}

/**
 * Picks the inspector engine: `--inspector`, then `PIKKU_INSPECTOR`, then the
 * `inspector` key of pikku.config.json, then DEFAULT_ENGINE.
 */
export const resolveInspectorEngine = ({
  flag,
  config,
  // eslint-disable-next-line node/no-process-env -- the process environment is handed on as-is (child process or injectable env default)
  env = process.env,
}: InspectorEngineSelection = {}): InspectorEngine => {
  if (named(flag)) return parse('--inspector', flag)
  if (named(env.PIKKU_INSPECTOR)) {
    return parse('PIKKU_INSPECTOR', env.PIKKU_INSPECTOR)
  }
  if (named(config)) return parse('"inspector" in pikku.config.json', config)
  return DEFAULT_ENGINE
}

export type EnginePackage = { binaryPath: () => string }

// One literal specifier per engine, so a bundler sees both packages while only
// the chosen one is ever imported.
const IMPORTERS: Record<InspectorEngine, () => Promise<EnginePackage>> = {
  go: () => import('@pikku/inspector-go'),
  rs: () => import('@pikku/inspector-rs'),
}

const isMissingPackage = (error: unknown, name: string): boolean => {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  return (
    (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') &&
    typeof message === 'string' &&
    message.includes(name)
  )
}

/**
 * Loads only the chosen engine's package and returns its `binaryPath`, which
 * looks for the binary when called. Report a missing installation separately
 * from a missing target binary.
 */
export const loadInspectorPackage = async (
  engine: InspectorEngine,
  importers: Record<InspectorEngine, () => Promise<EnginePackage>> = IMPORTERS
): Promise<() => string> => {
  const name = ENGINE_PACKAGES[engine]
  let loaded: EnginePackage
  try {
    loaded = await importers[engine]()
  } catch (error) {
    if (isMissingPackage(error, name)) {
      throw new Error(
        `The "${engine}" inspector needs ${name}, which is not installed. ` +
          `Install it (for example \`npm install --save-dev ${name}\`), or pick another inspector with --inspector, PIKKU_INSPECTOR or "inspector" in pikku.config.json.`
      )
    }
    throw error
  }
  return loaded.binaryPath
}

/**
 * Resolves the engine, loads its package and tells `@pikku/inspector` which
 * binary to run.
 */
export const selectInspectorEngine = async (
  selection: InspectorEngineSelection,
  importers = IMPORTERS
): Promise<InspectorEngine> => {
  const engine = resolveInspectorEngine(selection)
  // Exported so codegen child processes resolve the same engine.
  // eslint-disable-next-line node/no-process-env -- sets the process-wide env that child processes and later code read
  if (named(selection.flag)) process.env.PIKKU_INSPECTOR = engine
  const binaryPath = await loadInspectorPackage(engine, importers)
  // eslint-disable-next-line node/no-process-env -- same environment as resolveInspectorEngine
  const env = selection.env ?? process.env
  if (
    engine === 'rs' &&
    !named(selection.flag) &&
    !named(env.PIKKU_INSPECTOR) &&
    !named(selection.config) &&
    !env.PIKKU_INSPECTOR_RS_BIN
  ) {
    // Only probe the implicit default. An error running an inspector must
    // never select another engine or repeat an inspection.
    try {
      setInspectorBinary(binaryPath())
    } catch (error) {
      if (!(error instanceof InspectorBinaryNotFoundError)) throw error
      setInspectorBinary(await loadInspectorPackage('go', importers))
      return 'go'
    }
    return 'rs'
  }
  setInspectorBinary(binaryPath)
  return engine
}

/**
 * Selects an engine for a caller that reaches CLI code without running a
 * `pikku` command, and so never had one selected.
 */
export const ensureInspectorEngine = async (): Promise<void> => {
  if (!hasInspectorBinary()) await selectInspectorEngine({})
}
