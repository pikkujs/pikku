import { useSqliteLibrary } from '../src/functions/db/sqlite/sqlite-library.js'
import { useNativeInspector } from './native-inspector.js'

await useSqliteLibrary()

// Every suite that runs the native inspector gets the Go binary, as the CLI
// would configure at startup (PIKKU_TEST_INSPECTOR=rs for the Rust one).
await useNativeInspector()
