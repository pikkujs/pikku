import { setInspectorBinary } from '@pikku/inspector/native'
import { binaryPath } from '@pikku/inspector-go'

// The suites run the native inspector; the host (here, the test run) is what
// hands @pikku/inspector a binary. Go, as the engine suites in each file
// switch between engines through test-engines.ts.
setInspectorBinary(() => binaryPath())
