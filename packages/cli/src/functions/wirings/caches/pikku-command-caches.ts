import { pikkuSessionlessFunc } from '#pikku/function'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeCachesTypes } from './serialize-caches-types.js'
import { validateAndBuildCacheDefinitionsMeta } from '@pikku/core/cache'

export const pikkuCaches = pikkuSessionlessFunc<{ bootstrap?: boolean }, void>({
  func: async ({ logger, config, getInspectorState }, data) => {
    const { cachesFile, cachesMetaJsonFile, packageMappings } = config

    if (!cachesFile) {
      return
    }

    // On a cold .pikku the bootstrap pass writes an empty CachesMap from the
    // zero state, so application types can import TypedCacheService before a
    // full inspect has run.
    const bootstrap = data?.bootstrap ?? false
    const state = await getInspectorState(false, bootstrap, bootstrap)

    const content = serializeCachesTypes({
      definitions: state.caches.definitions,
      schemaLookup: state.schemaLookup,
      cachesFile,
      packageMappings,
    })
    await writeFileInDir(logger, cachesFile, content)

    if (cachesMetaJsonFile) {
      const meta = validateAndBuildCacheDefinitionsMeta(
        state.caches.definitions,
        state.schemaLookup
      )
      await writeFileInDir(
        logger,
        cachesMetaJsonFile,
        JSON.stringify(meta, null, 2)
      )
    }
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating PikkuCaches types',
      commandEnd: 'Created PikkuCaches types',
    }),
  ],
})
