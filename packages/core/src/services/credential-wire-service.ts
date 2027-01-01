import { isSecretValue } from '../classification/secret-value.js'
import type { CredentialService } from './credential-service.js'
import { defaultPikkuUserIdResolver } from './pikku-user-id.js'
import type { PikkuRawWire } from '../types/core.types.js'

/**
 * Where one credential's value is read from. Decided by what the credential IS
 * — its declared type, as the wiring may have overridden it — and never by
 * whether a per-user lookup came back empty. An absence-driven fallback would
 * let a user who has not connected read the deployment's own token.
 */
export type CredentialResolution = { mode: 'wire' } | { mode: 'singleton' }

export type CredentialResolutionConfig = {
  /** Keyed by the resolved (post-alias) credential name. */
  resolutions: Record<string, CredentialResolution>
}

/**
 * Holds the credentials one invocation can see, behind `wire.getCredential`.
 * Per-user values are loaded lazily from the `CredentialService` for the
 * resolved pikku user; credentials the wiring marks `singleton` are always read
 * from the deployment and never from the user's own store, so a user cannot
 * override a deployment-owned token.
 *
 * @internal
 */
export class PikkuCredentialWireService {
  private credentials: Record<string, unknown> = {}
  private loaded = false
  private loadPromise: Promise<void> | undefined

  constructor(
    private credentialService?: CredentialService,
    private wire?: PikkuRawWire,
    private aliases?: Record<string, string>,
    private resolution?: CredentialResolutionConfig,
    /** What `set` wrote. Shared by the services of one call. */
    private assigned: Record<string, unknown> = {}
  ) {}

  /** The same user's credentials under other names and rules, with what was set during the call. */
  as(
    aliases: Record<string, string>,
    resolution: CredentialResolutionConfig
  ): PikkuCredentialWireService {
    return new PikkuCredentialWireService(
      this.credentialService,
      this.wire,
      aliases,
      resolution,
      this.assigned
    )
  }

  private resolveName(name: string): string {
    return this.aliases?.[name] ?? name
  }

  /**
   * A credential is one of the few places vault material is meant to end up, so
   * a `SecretValue` is unwrapped here rather than rejected — `get` promises the
   * raw material, and storing the wrapper would make that a lie.
   */
  set(name: string, value: unknown): void {
    this.assigned[this.resolveName(name)] = isSecretValue(value)
      ? value.reveal()
      : value
  }

  get<T = unknown>(name: string): T | null | Promise<T | null> {
    const key = this.resolveName(name)
    const read = () => (this.current()[key] as T) ?? null
    return this.loaded ? read() : this.lazyLoad().then(read)
  }

  getAll(): Record<string, unknown> | Promise<Record<string, unknown>> {
    if (this.loaded) return this.current()
    return this.lazyLoad().then(() => this.current())
  }

  /** What `set` wrote goes before what was loaded, also when it came later. */
  private current(): Record<string, unknown> {
    return Object.assign(this.credentials, this.assigned)
  }

  getScoped(
    allowedNames: string[]
  ): Record<string, unknown> | Promise<Record<string, unknown>> {
    const buildScoped = () => {
      const scoped: Record<string, unknown> = {}
      this.current()
      for (const name of allowedNames) {
        if (name in this.credentials) {
          scoped[name] = this.credentials[name]
        }
      }
      return scoped
    }
    if (this.loaded) return buildScoped()
    return this.lazyLoad().then(buildScoped)
  }

  private lazyLoad(): Promise<void> {
    if (this.loadPromise) return this.loadPromise
    this.loadPromise = this.doLoad().catch((error: unknown) => {
      // Current readers share this rejection. A later read can try again.
      this.loadPromise = undefined
      throw error
    })
    return this.loadPromise
  }

  /**
   * Once loaded, get, getAll and getScoped answer synchronously. Publish
   * only a complete snapshot, including the empty one when there is no
   * provider. Manual assignments can arrive during any provider await.
   */
  private async doLoad(): Promise<void> {
    if (this.credentialService) {
      const fetched = new Map<string, unknown>()
      const userId = this.wire
        ? defaultPikkuUserIdResolver(this.wire)
        : undefined
      if (this.wire && userId) {
        this.wire.pikkuUserId = userId
        const allCreds = await this.credentialService.getAll(userId)
        for (const [name, value] of Object.entries(allCreds)) {
          if (!this.isSingleton(name)) fetched.set(name, value)
        }
      }
      await this.loadDeploymentCredentials(fetched)
      for (const [name, value] of fetched) this.credentials[name] = value
    }
    this.loaded = true
  }

  /**
   * The other half of resolving by type. A user's own store can hold a value
   * under a name the wiring made `singleton` — from an earlier wiring, or a
   * connect flow that has since been rewired — and importing it would put the
   * user in charge of a slot the deployment owns. What `set` wrote is left
   * alone: that is the deployment's own path, not the user's.
   */
  private isSingleton(name: string): boolean {
    return this.resolution?.resolutions[name]?.mode === 'singleton'
  }

  /**
   * The `singleton` half of the dispatch. `wire` is absent here on purpose:
   * those values arrive with `getAll(userId)` above, so a wire credential can
   * never pick up a platform value that happens to exist.
   */
  private async loadDeploymentCredentials(
    fetched: Map<string, unknown>
  ): Promise<void> {
    const resolutions = this.resolution?.resolutions
    if (!resolutions) return
    if (!this.credentialService) return

    for (const [name, resolution] of Object.entries(resolutions)) {
      if (resolution.mode === 'wire' || name in this.assigned) continue

      const value = await this.credentialService.get(name)
      if (value !== null) {
        fetched.set(name, value)
      }
    }
  }
}

export function createMiddlewareCredentialWireProps(
  credentialWire: PikkuCredentialWireService
) {
  return {
    setCredential: (name: string, value: unknown) =>
      credentialWire.set(name, value),
  }
}

export function createWireServicesCredentialWireProps(
  credentialWire: PikkuCredentialWireService,
  allowedNames?: string[]
) {
  return {
    setCredential: (name: string, value: unknown) =>
      credentialWire.set(name, value),
    getCredential: <T = unknown>(name: string) => credentialWire.get<T>(name),
    getCredentials: () =>
      allowedNames
        ? credentialWire.getScoped(allowedNames)
        : credentialWire.getAll(),
  }
}

/** Registered, so every copy of core finds it. */
const SERVICE = Symbol.for('pikku.credentialWireService')

/** The service behind a `getCredential` that core made. The app or a host may put its own on the wire. */
export const credentialServiceOf = (wire: {
  getCredential?: PikkuRawWire['getCredential'] & {
    [SERVICE]?: () => PikkuCredentialWireService
  }
}): PikkuCredentialWireService | undefined => wire.getCredential?.[SERVICE]?.()

/** {@link createWireServicesCredentialWireProps} over a service built the first time one of its accessors is used. */
export function createLazyCredentialWireProps(
  create: () => PikkuCredentialWireService
) {
  let service: PikkuCredentialWireService | undefined
  const resolve = () => (service ??= create())
  const getCredential: <T = unknown>(
    name: string
  ) => T | null | Promise<T | null> = Object.assign(
    <T = unknown>(name: string) => resolve().get<T>(name),
    { [SERVICE]: resolve }
  )
  return {
    setCredential: (name: string, value: unknown) => resolve().set(name, value),
    getCredential,
    getCredentials: () => resolve().getAll(),
  }
}
