import type {
  CoverageService,
  CoverageFunctionMeta,
  FunctionCoverageReport,
} from '@pikku/core/services'
import { IstanbulCoverageService } from '@pikku/core/services/istanbul-coverage'
import { registerBunCoverageLoader } from './bun-coverage-loader.js'
import {
  mapPreciseCoverage,
  mapLineHitsToReport,
} from '../../utils/precise-coverage-map.js'

interface CoverageLogger {
  info(message: string): void
  warn(message: string): void
}

// The source-map-aware span mapping (and its @jridgewell/trace-mapping
// dependency) lives in the CLI, not @pikku/core — the scaffolded
// pikkuScenarioTakeLiveCoverage function reaches it through the optional
// CoverageService.takeReport, which only the CLI-booted service provides.
const withTakeReport = (service: CoverageService): CoverageService => {
  service.takeReport = async (
    functionsMeta: Record<string, CoverageFunctionMeta>
  ): Promise<FunctionCoverageReport> => {
    const snapshot = await service.takeCoverage()
    if (snapshot.kind === 'line-hits') {
      return mapLineHitsToReport(snapshot.lineHits, functionsMeta)
    }
    return mapPreciseCoverage(
      snapshot.scripts,
      snapshot.getScriptSource,
      functionsMeta
    )
  }
  return service
}

/**
 * Starts istanbul load-time instrumentation for `pikku dev --coverage`. Must run
 * before the user bootstrap is imported so the loader plugin sees every module.
 */
export async function startCoverageService(
  logger: CoverageLogger,
  rootDir: string
): Promise<CoverageService> {
  await registerBunCoverageLoader({ rootDir })
  logger.info(
    'Coverage enabled: snapshot via pikkuScenarioTakeLiveCoverage, reset via pikkuScenarioResetLiveCoverage'
  )
  return withTakeReport(new IstanbulCoverageService())
}
