import { pikkuState } from '../pikku-state.js'

/**
 * How many entries a cache keeps: the `PIKKU_CACHE_MAX_ENTRIES` variable if it
 * is a positive number, else `config.cache.maxEntries`, else 10,000. Read when
 * needed, not in a constructor, because the singleton services are not
 * registered until `createSingletonServices` returns.
 */
export const cacheMaxEntries = async (): Promise<number> => {
  const services = pikkuState(null, 'package', 'singletonServices')
  const fromVariable = Number(
    await services?.variables?.get('PIKKU_CACHE_MAX_ENTRIES')
  )
  return fromVariable > 0
    ? fromVariable
    : (services?.config?.cache?.maxEntries ?? 10_000)
}
