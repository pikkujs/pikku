import { pikkuSessionlessFunc } from '#pikku/function'
import { COLLECTIONS_FILE } from '../collections/load-collection-declaration.js'
import { collectionFiles } from '../collections/collection-project.js'
import { collectionCompiler } from '../collections/pikku-command-collections.js'
import { runProjectCompilers } from './runner.js'

export const pikkuCompilers = pikkuSessionlessFunc<
  { phase: 'beforeInspection' | 'afterInspection' },
  void
>({
  func: async ({ config, logger, getInspectorState }, { phase }) => {
    const builtins =
      config.addon || phase !== 'beforeInspection'
        ? []
        : [
            {
              source: COLLECTIONS_FILE,
              name: 'collections',
              compiler: collectionCompiler(config, getInspectorState),
              targets: collectionFiles(config),
            },
          ]
    await runProjectCompilers(config, logger, phase, builtins)
  },
})
