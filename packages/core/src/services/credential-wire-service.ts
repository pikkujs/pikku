import { isSecretValue } from '../classification/secret-value.js'
import type { CredentialService } from './credential-service.js'
import { defaultPikkuUserIdResolver } from './pikku-user-id.js'
import type { PikkuRawWire } from '../types/core.types.js'
import type { AddonInstance } from '../wirings/addon/addon-runner.js'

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
    private credentialService?: Pick<CredentialService, 'get' | 'getAll'>,
    private wire?: PikkuRawWire,
    private aliases?: Record<string, string>,
    private resolution?: CredentialResolutionConfig,
    /** What `set` wrote. Shared by the services of one call. */
    private assigned: Record<string, unknown> = {}
  ) {}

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

/** {@link createWireServicesCredentialWireProps} over a service built the first time one of its accessors is used. */
export function createLazyCredentialWireProps(
  create: () => PikkuCredentialWireService
) {
  let service: PikkuCredentialWireService | undefined
  const resolve = () => (service ??= create())
  return {
    setCredential: (name: string, value: unknown) => resolve().set(name, value),
    getCredential: <T = unknown>(name: string) => resolve().get<T>(name),
    getCredentials: () => resolve().getAll(),
  }
}

export type CredentialWireProps = Required<
  Pick<PikkuRawWire, 'getCredential' | 'getCredentials' | 'setCredential'>
>

type CredentialOrigin = {
  /** The addon instance the accessors were made for, or null for the app. */
  viewer: string | null
  /** The application's store the call reads from. */
  credentials: CredentialService | undefined
  /** The accessor made together with these, to tell when it was replaced. */
  getCredential: CredentialWireProps['getCredential']
  /** Whether the accessors serve `viewer` for the user of `wire` as they are. */
  isFor: (wire: PikkuRawWire, viewer: string | null) => boolean
  /** Whether `wire` names a user, and another one than this call's. */
  isForAnotherUser: (wire: PikkuRawWire) => boolean
  /** The same call's credentials, as another package sees them. */
  viewFor: (
    wire: PikkuRawWire,
    packageName: string | null,
    addonInstance?: AddonInstance
  ) => Partial<CredentialWireProps>
}

/**
 * Where the accessors on a wire came from. Kept beside them and not on the
 * wire, so an addon that holds its own view cannot get to the app's.
 */
const origins = new WeakMap<object, CredentialOrigin>()

export const setCredentialOrigin = (
  getCredentials: CredentialWireProps['getCredentials'],
  origin: CredentialOrigin
): void => {
  origins.set(getCredentials, origin)
}

/** What core gave the addon whose function runs on a wire. */
const addonAccessors = new WeakMap<object, Partial<CredentialWireProps>>()

export const setAddonAccessors = (
  wire: PikkuRawWire,
  accessors: Partial<CredentialWireProps> | undefined
): void => {
  if (accessors) addonAccessors.set(wire, accessors)
  else addonAccessors.delete(wire)
}

/**
 * What a call made on `wire` takes its credentials from. An addon can replace
 * the accessors on its own wire. Passed on, they would be read by, and be given
 * what is set by, the app and other addons, so a call takes those core made.
 */
export const passedOnCredentials = (
  wire: PikkuRawWire
): Partial<CredentialWireProps> | undefined => addonAccessors.get(wire)

export const credentialOriginOf = (
  wire: PikkuRawWire
): CredentialOrigin | undefined => {
  const { getCredentials } = addonAccessors.get(wire) ?? wire
  return getCredentials ? origins.get(getCredentials) : undefined
}

/**
 * The same wire with the credentials the app sees, for what the app configured
 * itself: the token of a remote addon, and the key an agent runs on.
 */
export const withAppCredentials = (wire: PikkuRawWire): PikkuRawWire => {
  const origin = credentialOriginOf(wire)
  return !origin || origin.viewer === null
    ? wire
    : { ...wire, ...origin.viewFor(wire, null) }
}
