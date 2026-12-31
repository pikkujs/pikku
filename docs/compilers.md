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
