# @pikku/inspector

The state Pikku's inspection produces: its types (`InspectorState` and the
meta types), the `ErrorCode` registry, the serializers, and the data helpers the
CLI generates code from. The inspection itself runs in a native
binary, `pikku-inspect` from `@pikku/inspector-go` or `pikku-inspect-rs` from
`@pikku/inspector-rs`; this package depends on no TypeScript compiler. It holds
the engine-agnostic wrapper around that binary (`@pikku/inspector/native`) and
never decides which engine runs: the caller hands it a binary path.

Most users get this transitively via `@pikku/cli`; install it directly only if
you are building your own tooling on top of Pikku's introspection.

## Install

```bash
npm install @pikku/inspector
```

## Usage

```typescript
import { deserializeInspectorState, ErrorCode } from '@pikku/inspector'
import { inspect, setInspectorBinary } from '@pikku/inspector/native'
import { binaryPath } from '@pikku/inspector-go'

setInspectorBinary(binaryPath())
const state = await inspect(logger, routeFiles, { rootDir })
```

Diagnostics come back as `CodedDiagnostic` values with a stable `ErrorCode`.

## Slide declarations

Call `readSlides(fileName, source)` from `@pikku/inspector/native` after
configuring the engine. It returns a deck title, optional theme and an ordered
list of slide ids, component names, import paths and source lines. It preserves
literal notes, hidden flags and transitions. It refuses computed configuration
with the file and line. The inspector reads the declaration without executing
components or adding the deck to the application build.

## Docs

https://pikku.dev/docs
