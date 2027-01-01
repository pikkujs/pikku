# Project compilers

Use a compiler when several declarations should produce ordinary Pikku functions. The inspector then generates their schemas, types, permissions metadata and selected transports just as it does for handwritten functions.

Export a compiler from a project source file such as `src/catalogue.compiler.ts`. Running `pikku all` discovers it without a config entry.

```ts
import { pikkuCompiler } from '@pikku/core/compiler'
import { collections } from '../db/collections.js'

export const catalogue = pikkuCompiler({
  title: 'List the collection names',
  phase: 'beforeInspection',
  func: (_, __, { emit }) => {
    const names = JSON.stringify(Object.keys(collections))
    emit(
      'functions.gen.ts',
      `import { pikkuFunc } from '#pikku/function'

export const collectionNames = pikkuFunc<void, { names: string[] }>({
  auth: true,
  readonly: true,
  func: async () => ({ names: ${names} }),
})
`
    )
  },
})

export const catalogueClient = pikkuCompiler({
  title: 'Index the public catalogue operations',
  phase: 'afterInspection',
  func: ({ meta }, _, { emit }) => {
    const available = !!meta.functions.collectionNames
    emit('index.gen.ts', `export const hasCatalogue = ${available}\n`)
  },
})
```

The first file lands in `src/scaffold/compilers/catalogue.functions.gen.ts` by default. It follows the project's scaffold directory. Choose auth, scopes, permissions, exposure and MCP settings on the emitted functions. The second file lands under the generated directory, normally `.pikku/compilers/catalogueClient.index.gen.ts`. This phase reads the same frozen project metadata as [checks](checks.md). It runs after bootstrap so its outputs cannot introduce more functions in the same build.

## Writing a reusable compiler

- Export a factory returning `pikkuCompiler(...)` from your package. Instantiate it in the owning app or add-on's `*.compiler.ts`. Build the add-on before wiring it into the host. Discovery skips dependencies and nested projects.
- The CLI imports these modules as trusted build code before generated aliases exist. Keep imports independent of `#pikku` and put runtime imports in the emitted source. Application services and user sessions are available to generated functions at runtime.
- The first argument supplies `files` and `logger`. Only the second phase also receives `meta`. The data argument contains the project-relative `source` filename. Use the wire's `importPath('src/model.ts')` to reference a project module from generated code.
- Use unique named exports and emit simple filenames ending in `.gen.ts`. The CLI prefixes each file with the export name. Duplicate names, directory components and attempts to overwrite unrelated files fail generation.
- Name the other files a compiler reads in `reads`, relative to the project: `reads: ['artifacts.lock.json']`. While `pikku dev` or `pikku watch` runs, a change to one of them generates again, and functions that import the new output are loaded again.
- Each phase stages its outputs until the generators finish. Unchanged files keep their timestamps. Removing a compiler or an output removes its unmodified generated files on the next build. If a generated file was edited, move the edit into the declaration and remove that file before regenerating.
- Use `defineCollections` for `db/collections.ts` and `pikkuCheck` in a `*.check.ts` for validation. Both are available from `@pikku/core/compiler`. Checks report findings during validation. Atomic functions still run in the application.

Run the authenticated example in `verifiers/scenario-mutate` after building the CLI with `pikku all && pikku db migrate && pikku scenario run local --spawn --features compilerFeature`.

## Let addons contribute named values to a service

Use a registration primitive when one service needs implementations from other addons. A document addon, for instance, can accept several text detectors and run them inside a single scrub step.

The receiving addon exports a factory from its public `./detectors` entry. It also returns a fresh `detectors` service with a `register(value)` method from its singleton service factory.

```ts
import { definePrimitive } from '@pikku/core/primitive'
import { z } from 'zod'

const DetectorConfig = z.strictObject({
  name: z.string().min(1),
  detect: z.custom<(text: string) => boolean>((fn) => typeof fn === 'function'),
})

export const defineDetector = definePrimitive({
  kind: 'detector',
  schema: DetectorConfig,
  subpath: './detectors',
  register: { service: 'detectors' },
})
```

A provider addon imports the factory by name and exports its declaration. Use a literal name and a named reference to the handler. Keep secrets out of the config because inspection records it in the addon manifest.

```ts
import { defineDetector } from '@example/documents/detectors'

const scan = (text: string) => text.includes('BANK-')
export const reference = defineDetector({ name: 'bank-reference', detect: scan })
```

Build the receiving addon first, then the provider with `pikku all`, `tsc` and `pikku dist`. Both packages must expose `./.pikku/*` from `./dist/.pikku/addon/*`. The host chooses the provider namespaces per receiving instance.

```ts
import { wireAddon } from '#pikku/addon'

wireAddon({ name: 'finance', package: '@example/finance' })
wireAddon({
  name: 'documents',
  package: '@example/documents',
  registrations: { defineDetector: ['finance'] },
})
```

Regenerate the host with `pikku all` for typed provider choices. The key is the exported factory name. Each selected namespace supplies every declaration matching that package, subpath and export. Use only trusted local providers because handlers run in the host process. Duplicate names for one service stop initialization. Omitting `registrations` keeps the instance free of contributions.
