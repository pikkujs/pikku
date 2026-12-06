import { pikkuState } from '../pikku-state.js'

/**
 * How many entries a cache keeps, and whether that is final: the
 * `PIKKU_CACHE_MAX_ENTRIES` variable if it is a positive number, else
 * `config.cache.maxEntries`, else 10,000. It is only final once the singleton
 * services are registered; before that the default is a stand-in a caller must
 * not keep.
 */
export const resolveCacheMaxEntries = async (): Promise<{
  max: number
  final: boolean
}> => {
  const services = pikkuState(null, 'package', 'singletonServices')
  if (!services) return { max: 10_000, final: false }
  const fromVariable = Number(
    await services.variables?.get('PIKKU_CACHE_MAX_ENTRIES')
  )
  return {
    max:
      fromVariable > 0
        ? fromVariable
        : (services.config?.cache?.maxEntries ?? 10_000),
    final: true,
  }
}

/**
 * How many entries a cache keeps (see {@link resolveCacheMaxEntries}). Read when
 * needed, not in a constructor, because the singleton services are not
 * registered until `createSingletonServices` returns.
 */
export const cacheMaxEntries = async (): Promise<number> =>
  (await resolveCacheMaxEntries()).max
