import { moveModules } from './move-modules.js'

export const scenarioRuntimeMovedToTest = moveModules(
  'scenario-runtime-moved-to-test',
  'The scenario runtime moved from @pikku/core to @pikku/test (add @pikku/test as a dev dependency)',
  {
    '@pikku/core/scenario': '@pikku/test/scenario',
    '@pikku/core/scenario/coverage': '@pikku/test/scenario/coverage',
    '@pikku/core/services/file-scenario-run-store':
      '@pikku/test/scenario/run-store',
  }
)
