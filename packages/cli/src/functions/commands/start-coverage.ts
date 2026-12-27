import type {
  CoverageService,
  CoverageFunctionMeta,
  FunctionCoverageReport,
} from '@pikku/core/services'
import { IstanbulCoverageService } from '@pikku/core/services/istanbul-coverage'
import { registerBunCoverageLoader } from './bun-coverage-loader.js'
import { mapLineHitsToReport } from '../../utils/coverage-report.js'

interface CoverageLogger {
  info(message: string): void
}

// The scaffolded pikkuScenarioTakeLiveCoverage function reaches the report
// through the optional CoverageService.takeReport, which only the CLI-booted
// service provides.
const withTakeReport = (service: IstanbulCoverageService): CoverageService =>
  Object.assign(service, {
    takeReport: async (
      functionsMeta: Record<string, CoverageFunctionMeta>
    ): Promise<FunctionCoverageReport> => {
      const { lineHits } = await service.takeCoverage()
      return mapLineHitsToReport(lineHits, functionsMeta)
    },
  })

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
