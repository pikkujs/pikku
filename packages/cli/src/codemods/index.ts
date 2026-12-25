import { declarativeFlow } from './declarative-flow.js'
import { messagingRenamed } from './messaging.js'
import type { Codemod } from './types.js'
import { scenarioRuntimeMovedToTest } from './scenario-runtime-moved-to-test.js'
import {
  analyticsSinkRenamed,
  cookieJarLeftScenario,
  inMemoryServicesOwnSubpaths,
  scenarioJsonHelpersMovedToTest,
  virtualUserClientNames,
} from './core-moves.js'

/** Every codemod, oldest first. A breaking change adds its own here. */
export const codemods: Codemod[] = [
  cookieJarLeftScenario,
  scenarioRuntimeMovedToTest,
  inMemoryServicesOwnSubpaths,
  scenarioJsonHelpersMovedToTest,
  virtualUserClientNames,
  analyticsSinkRenamed,
  messagingRenamed,
  declarativeFlow,
]
