import type { CacheService } from '../cache/cache-service.js'
import { TypedCacheService } from './typed-cache-service.js'

/**
 * The backend an addon that uses a cache is handed: every key it writes is
 * `<namespace>:<key>`, the namespace being the one the addon is wired under,
 * so the addon's own `TypedCacheService` cannot reach the host's caches or
 * another addon's, even under the same prefix.
 */
export class ScopedCacheService implements CacheService {
  private backend: CacheService

  constructor(
    backend: CacheService | TypedCacheService<any>,
    private namespace: string
  ) {
    this.backend = TypedCacheService.backendOf(backend)
  }

  get(key: string): Promise<unknown> {
    return this.backend.get(`${this.namespace}:${key}`)
  }

  set(key: string, value: unknown, options: { ttl: number }): Promise<void> {
    return this.backend.set(`${this.namespace}:${key}`, value, options)
  }

  del(key: string): Promise<void> {
    return this.backend.del(`${this.namespace}:${key}`)
  }
}
