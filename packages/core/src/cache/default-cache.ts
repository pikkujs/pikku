import type { CacheService } from './cache-service.js'
import { InMemoryCacheService } from './in-memory-cache-service.js'

let processDefault: CacheService | undefined

/** `cache`, or the process-wide in-memory default, created on first use. */
export const cacheOf = (cache: CacheService | undefined): CacheService =>
  cache ?? (processDefault ??= new InMemoryCacheService())
