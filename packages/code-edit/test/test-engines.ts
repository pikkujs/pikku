import { setInspectorBinary } from '@pikku/inspector/native'
import { binaryPath as goBinary } from '@pikku/inspector-go'
import { binaryPath as rsBinary } from '@pikku/inspector-rs'

export type InspectorEngine = 'go' | 'rs'

const BINARIES: Record<InspectorEngine, () => string> = {
  go: goBinary,
  rs: rsBinary,
}

/**
 * The inspector engines whose binary can be found here. A missing one is
 * skipped: CI builds both, a developer machine may have built only one.
 */
export const availableEngines = (): InspectorEngine[] =>
  (Object.keys(BINARIES) as InspectorEngine[]).filter((engine) => {
    try {
      BINARIES[engine]()
      return true
    } catch {
      return false
    }
  })

/** `before`/`after` bodies that configure `engine`'s binary for the inspector package. */
export const engineEnv = (engine: InspectorEngine) => ({
  select: () => setInspectorBinary(() => BINARIES[engine]()),
  restore: () => setInspectorBinary(() => goBinary()),
})
