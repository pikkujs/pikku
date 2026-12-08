import { setInspectorBinary } from '@pikku/inspector/native'
import {
  loadInspectorPackage,
  type InspectorEngine,
} from '../src/inspector-engine.js'

/**
 * Points `@pikku/inspector` at an engine's binary, the way the CLI does at
 * startup. Go unless `PIKKU_TEST_INSPECTOR` names the other.
 */
export const useNativeInspector = async (
  engine: InspectorEngine = (process.env
    .PIKKU_TEST_INSPECTOR as InspectorEngine) || 'go'
): Promise<void> => {
  setInspectorBinary(await loadInspectorPackage(engine))
}
