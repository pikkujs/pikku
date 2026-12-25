import { pikkuSessionlessFunc } from '#pikku/function'
import { getFileImportRelativePath } from '../../../utils/file-import-path.js'
import { getLeafImportPath } from '../../../utils/leaf-import-path.js'
import { pikkuCompiler } from '@pikku/core/compiler'
import type {
  Config,
  SingletonServices,
} from '../../../../types/application-types.js'
import {
  wiredAddons,
  type AddonDeclaration,
} from '../../db/addon-declarations.js'
import { verifyCollectionHandlers } from './collection-addon.js'
import { collectionFiles, loadCollectionsModel } from './collection-project.js'
import { serializeCollectionFunctions } from './serialize-collection-functions.js'
import { serializeCollectionRuntime } from './serialize-collection-runtime.js'
import { serializeCollectionSchemas } from './serialize-collection-schemas.js'
import { serializeCollectionScopes } from './serialize-collection-scopes.js'
import { verifyCollectionChecks } from './verify-collection-checks.js'

/**
 * Write what `db/collections.ts` declares. It runs before the first inspection and
 * reads nothing an inspection produces: a collection that was removed must not
 * leave functions behind that require its scopes.
 */
export const collectionCompiler = (
  config: Config,
  getInspectorState: SingletonServices['getInspectorState']
) =>
  pikkuCompiler({
    title: 'Generate collections',
    phase: 'beforeInspection',
    func: async (_, __, { emit, importPath }) => {
      const files = collectionFiles(config)
      // A setup-only inspection reads the `wireAddon` calls and checks nothing
      // against scopes, which may still name a collection that has just gone.
      const model = await loadCollectionsModel(config, async () =>
        wiredAddons(await getInspectorState(false, true))
      )
      if (!model) return

      const leaf = (from: string, name: string) =>
        getLeafImportPath(from, name, config)
      const sibling = (file: string) =>
        getFileImportRelativePath(files.functions, file, config.packageMappings)
      const schemas = serializeCollectionSchemas(model)

      emit(
        'scopes',
        serializeCollectionScopes(model, leaf(files.scopes, 'scopes'))
      )
      emit('schemas', schemas)
      emit(
        'runtime',
        serializeCollectionRuntime({ errorLeaf: leaf(files.runtime, 'error') })
      )
      emit(
        'functions',
        serializeCollectionFunctions(
          model,
          {
            functionLeaf: leaf(files.functions, 'function'),
            authLeaf: leaf(files.functions, 'auth'),
            errorLeaf: leaf(files.functions, 'error'),
            schemas: sibling(files.schemas),
            runtime: sibling(files.runtime),
            checkModule: importPath,
          },
          [...schemas.matchAll(/^export const (\w+)/gm)].map((m) => m[1]!)
        )
      )
    },
  })

/** Load the app's own checks, which needs the generated `#pikku` leaves. */
export const pikkuCollectionChecks = pikkuSessionlessFunc<void, void>({
  func: async ({ config, getInspectorState }) => {
    let addons: AddonDeclaration[] = []
    const model = await loadCollectionsModel(config, async () => {
      addons = wiredAddons(await getInspectorState())
      return addons
    })
    if (!model) return
    await verifyCollectionHandlers(config.rootDir, model, addons)
    await verifyCollectionChecks(config.rootDir, model)
  },
})
