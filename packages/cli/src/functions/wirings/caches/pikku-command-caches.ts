import { pikkuSessionlessFunc } from '#pikku/function'
import { rm } from 'fs/promises'
import type { InspectorState } from '@pikku/inspector'
import { writeFileInDir } from '../../../utils/file-writer.js'
import { logCommandInfoAndTime } from '../../../middleware/log-command-info-and-time.js'
import { serializeCachesTypes } from './serialize-caches-types.js'
import { validateAndBuildCacheDefinitionsMeta } from '@pikku/core/cache'

type CachesConfig = {
  addon?: unknown
  cachesFile?: string
  cachesMetaJsonFile?: string
  packageMappings: Record<string, string>
}

/**
 * An addon gets a typed cache only when it uses one: it declares a cache, or a
 * function destructures `cache` (what the deploy analyzer reads as a `kv`
 * requirement). Otherwise it has no caches leaf and the host scopes nothing.
 */
export const usesCache = (state: InspectorState): boolean =>
  state.caches.definitions.length > 0 ||
  state.serviceAggregation.requiredServices.has('cache')

/** Writes the caches file and its meta, or removes them for an addon that uses no cache. */
export const writeCaches = async (
  logger: Parameters<typeof writeFileInDir>[0],
  config: CachesConfig,
  state: InspectorState
): Promise<void> => {
  const { cachesFile, cachesMetaJsonFile, packageMappings } = config
  if (!cachesFile) return

  if (config.addon && !usesCache(state)) {
    await rm(cachesFile, { force: true })
    if (cachesMetaJsonFile) await rm(cachesMetaJsonFile, { force: true })
    return
  }

  await writeFileInDir(
    logger,
    cachesFile,
    serializeCachesTypes({
      definitions: state.caches.definitions,
      schemaLookup: state.schemaLookup,
      cachesFile,
      packageMappings,
    })
  )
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
}

export const pikkuCaches = pikkuSessionlessFunc<{ bootstrap?: boolean }, void>({
  func: async ({ logger, config, getInspectorState }, data) => {
    // On a cold .pikku an application's bootstrap pass writes an empty
    // CachesMap from the zero state, so its types can import TypedCacheService
    // before a full inspect has run. An addon waits for the full inspect to
    // know whether it uses a cache at all.
    const bootstrap = data?.bootstrap ?? false
    if (bootstrap && config.addon) return
    const state = await getInspectorState(false, bootstrap, bootstrap)
    await writeCaches(logger, config, state)
  },
  middleware: [
    logCommandInfoAndTime({
      commandStart: 'Creating PikkuCaches types',
      commandEnd: 'Created PikkuCaches types',
    }),
  ],
})
