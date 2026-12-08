import type { Codemod } from './types.js'
import { scenarioRuntimeMovedToTest } from './scenario-runtime-moved-to-test.js'

/** Every codemod, oldest first. A breaking change adds its own here. */
export const codemods: Codemod[] = [scenarioRuntimeMovedToTest]
