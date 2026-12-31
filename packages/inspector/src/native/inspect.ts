import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { deserializeInspectorState } from '../utils/serialize-inspector-state.js'
import type {
  InspectorLogger,
  InspectorOptions,
  InspectorState,
} from '../types.js'
import { getInspectorBinary } from './binary.js'
import { runInspectorBinary } from './run-binary.js'
import { replayDiagnostics } from './diagnostics.js'
import { toAnalysisOptions, type InspectorGoInput } from './protocol.js'
import { withOpenAPIErrors } from './openapi-errors.js'

/**
 * Inspects `routeFiles` with the `pikku-inspect` binary, which runs analysis
 * and finalize, and replays its diagnostics on `logger`. The state it returns
 * is plain data: there are no compiler objects to hand back.
 */
export const inspect = async (
  logger: InspectorLogger,
  routeFiles: string[],
  options: InspectorOptions = {}
): Promise<InspectorState> => {
  const start = performance.now()
  const input: InspectorGoInput = {
    routeFiles: routeFiles.map((file) => resolve(file)),
    options: withOpenAPIErrors(toAnalysisOptions(options)),
  }
  const output = await runInspectorBinary(getInspectorBinary(), input)
  replayDiagnostics(logger, output.diagnostics, output.validationPass)
  if (output.error !== undefined || !output.state) {
    throw new Error(output.error ?? 'pikku-inspect returned no state')
  }

  const state: InspectorState = deserializeInspectorState(output.state)

  if (!options.setupOnly) {
    const { inspectPrimitives } = await import('../primitive/inspect.js')
    const metadata = inspectPrimitives(
      options.rootDir ?? state.rootDir,
      input.routeFiles
    )
    if (metadata) state.primitives = metadata
  }

  state.stats = {
    files: output.stats.files,
    projectFiles: output.stats.projectFiles,
    filesReused: 0,
    types: output.stats.types,
    instantiations: output.stats.instantiations ?? 0,
    symbols: output.stats.symbols,
    cpuMs: output.stats.cpuMs ?? 0,
    wallMs: Math.round(performance.now() - start),
    heapUsedMb: output.stats.heapUsedMb,
  }
  return state
}
