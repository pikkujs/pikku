import type { CredentialService } from '../services/credential-service.js'
import type { PikkuRawWire, PikkuWire } from '../types/core.types.js'
import {
  createLazyCredentialWireProps,
  credentialOriginOf,
  PikkuCredentialWireService,
  setAddonAccessors,
  setCredentialOrigin,
  withAppCredentials,
  type CredentialWireProps,
} from '../services/credential-wire-service.js'
import {
  buildCredentialResolutions,
  credentialOverrideAliases,
} from '../wirings/credential/credential-overrides.js'
import {
  addonInstanceForNamespace,
  allowedCredentials,
  findAddonNamespaceForPackage,
  type AddonInstance,
} from '../wirings/addon/addon-runner.js'
import {
  type WireWorkflows,
  WORKFLOW_FIELDS,
  workflowForAddon,
  workflowForApp,
} from '../wirings/addon/addon-workflow.js'
import { defaultPikkuUserIdResolver } from '../services/pikku-user-id.js'
import { pikkuState } from '../pikku-state.js'

type CredentialAccessors = Pick<
  CredentialWireProps,
  'getCredential' | 'getCredentials'
> &
  Partial<Pick<CredentialWireProps, 'setCredential'>>

/** What every view of one call's credentials reads from. */
type CredentialSource = {
  credentials: CredentialService | undefined
  /** Accessors the host put on the wire itself. The app sees exactly these. */
  host?: CredentialAccessors
  /** Set during the call, by the name the app holds them under. */
  assigned: Record<string, unknown>
  /** The wire whose user the call is for. */
  wire: PikkuRawWire
}

/**
 * How each credential is read. A name the app lent is read as the app declares
 * it, also when the addon declares it: whether a value is the user's or the
 * deployment's is up to who owns it. Only the wiring's own `mode` goes before.
 */
const resolutionsFor = (
  packageName: string | null,
  addonInstance: AddonInstance | undefined
) => {
  const overrides = addonInstance?.credentialOverrides
  const resolutions = buildCredentialResolutions(
    pikkuState(packageName, 'package', 'credentialsMeta'),
    overrides
  )
  if (packageName === null) return resolutions
  const appMeta = pikkuState(null, 'package', 'credentialsMeta') ?? {}
  const aliases = credentialOverrideAliases(overrides)
  const lent = [
    ...(addonInstance?.credentialGrants ?? []),
    ...(addonInstance?.globalCredentials ? Object.keys(appMeta) : []),
  ]
  for (const name of lent) {
    const override = overrides?.[name]
    if (typeof override === 'object' && override.mode) continue
    const held = aliases[name] ?? name
    const type = appMeta[held]?.type
    if (type) {
      resolutions[held] = { mode: type === 'singleton' ? 'singleton' : 'wire' }
    }
  }
  return resolutions
}

/** The accessors, limited to the names in `allowed`. Any other reads as not connected. */
const limitedTo = (
  allowed: Set<string>,
  props: CredentialAccessors
): CredentialWireProps => {
  // Kept for the addon that set it: the app's own code must not find it.
  const own = new Map<string, unknown>()
  const getCredential = ((name: string) =>
    allowed.has(name)
      ? props.getCredential(name)
      : (own.get(name) ?? null)) as CredentialWireProps['getCredential']
  return {
    getCredential,
    getCredentials: async () => {
      const visible: Record<string, unknown> = Object.fromEntries(own)
      for (const name of allowed) {
        const value = await props.getCredential(name)
        if (value !== null && value !== undefined) visible[name] = value
      }
      return visible
    },
    setCredential: (name, value) => {
      if (allowed.has(name)) props.setCredential?.(name, value)
      else own.set(name, value)
    },
  }
}

/**
 * The source for `wire`: another one when it is for another user, as a workflow
 * step can be. Nothing set for one user is found by the next.
 */
const sourceFor = (
  source: CredentialSource,
  wire: PikkuRawWire
): CredentialSource => {
  const user = defaultPikkuUserIdResolver(wire)
  const before = defaultPikkuUserIdResolver(source.wire)
  if (!user || user === before) return source
  // Accessors of a host that named no user may well be this user's.
  if (!before) return { ...source, wire, assigned: { ...source.assigned } }
  return { credentials: source.credentials, wire, assigned: {} }
}

/**
 * The accessors somebody else put on `wire`, still called on the wire as it was:
 * one may call the other through `this`.
 */
const hostAccessors = (wire: PikkuRawWire): CredentialAccessors | undefined => {
  const { getCredential, getCredentials, setCredential } = wire
  if (!getCredentials) return undefined
  const host: PikkuRawWire = Object.create(wire, {
    getCredential: { value: getCredential },
    getCredentials: { value: getCredentials },
    setCredential: { value: setCredential },
  })
  return {
    getCredentials: getCredentials.bind(host),
    getCredential: (getCredential?.bind(host) ??
      (async (name: string) =>
        (await getCredentials.call(host))[name] ??
        null)) as CredentialWireProps['getCredential'],
    ...(setCredential && { setCredential: setCredential.bind(host) }),
  }
}

/** Puts a view on `wire`, and remembers an addon's in case it replaces it. */
const putOn = (
  wire: PikkuRawWire,
  packageName: string | null,
  view: Partial<CredentialWireProps>
): void => {
  Object.assign(wire, view)
  setAddonAccessors(wire, packageName === null ? undefined : view)
}

const viewOf = (
  source: CredentialSource,
  wire: PikkuRawWire,
  packageName: string | null,
  addonInstance?: AddonInstance
): CredentialAccessors => {
  const overrides = addonInstance?.credentialOverrides
  const props: CredentialAccessors =
    source.host && !overrides
      ? { ...source.host }
      : createLazyCredentialWireProps(
          () =>
            new PikkuCredentialWireService(
              source.credentials,
              wire,
              credentialOverrideAliases(overrides),
              { resolutions: resolutionsFor(packageName, addonInstance) },
              source.assigned
            )
        )
  const view =
    packageName === null || addonInstance?.globalCredentials
      ? props
      : limitedTo(allowedCredentials(packageName, addonInstance), props)
  const viewer = addonInstance?.namespace ?? packageName
  // Its own function, so that the origin of a host's accessors is this view's.
  const { getCredentials } = view
  view.getCredentials = () => getCredentials()
  setCredentialOrigin(view.getCredentials, {
    viewer,
    credentials: source.credentials,
    getCredential: view.getCredential,
    // An addon with overrides reads the store at every call, so that a token
    // it has just refreshed is the one the next call uses.
    isFor: (otherWire, otherViewer) =>
      otherViewer === viewer &&
      !overrides &&
      sourceFor(source, otherWire) === source,
    isForAnotherUser: (otherWire) => {
      const user = defaultPikkuUserIdResolver(otherWire)
      const before = defaultPikkuUserIdResolver(source.wire)
      return !!user && !!before && user !== before
    },
    viewFor: (otherWire, otherPackage, otherInstance) =>
      viewOf(
        sourceFor(source, otherWire),
        otherWire,
        otherPackage,
        otherInstance
      ),
  })
  return view
}

/**
 * `getCredential` and friends for the user `wire` belongs to, as the app sees
 * them. Nothing is loaded until one is used.
 */
export const createUserCredentialWireProps = (
  credentials: CredentialService | undefined,
  wire: PikkuRawWire
): CredentialAccessors =>
  viewOf({ credentials, assigned: {}, wire }, wire, null)

/**
 * Puts the credentials on `wire` that a function of `packageName` may read:
 * all of them for the app's own, and for an addon what it declares, is granted
 * or has overridden.
 * knowledge: decisions/internals/an-addon-finds-only-its-own-credentials-on-the-wire.md
 */
export const setCredentialWireProps = (
  wire: PikkuRawWire,
  credentials: CredentialService | undefined,
  packageName: string | null,
  addonInstance?: AddonInstance
): void => {
  const instance =
    packageName === null
      ? undefined
      : (addonInstance ??
        addonInstanceForNamespace(
          findAddonNamespaceForPackage(packageName) ?? undefined,
          packageName
        ))
  const origin = credentialOriginOf(wire)
  // The app may put its own `getCredential` on its wire. It is for the user the
  // app made it for.
  const replaced =
    origin?.viewer === null &&
    origin.getCredential !== wire.getCredential &&
    !origin.isForAnotherUser(wire)
  if (origin && !replaced) {
    const { getCredential, getCredentials, setCredential } = wire
    const view = origin.isFor(wire, instance?.namespace ?? packageName)
      ? { getCredential, getCredentials, setCredential }
      : origin.viewFor(wire, packageName, instance)
    putOn(wire, packageName, view)
    return
  }
  putOn(
    wire,
    packageName,
    viewOf(
      { credentials, host: hostAccessors(wire), assigned: {}, wire },
      wire,
      packageName,
      instance
    )
  )
}

/**
 * `wire` as the app's own code sees it while an addon's function runs: with the
 * app's credentials, the `rpc` the call came with and the whole workflow, and every other field read
 * from and written to `wire`.
 * Accessors the app replaces are the app's too, so the addon gets its own names
 * from them and no more.
 */
export const appViewOfWire = <Wire extends PikkuRawWire>(
  wire: Wire,
  packageName: string | null,
  addonInstance?: AddonInstance
): Wire => {
  const app = withAppCredentials(wire)
  if (app === wire) return wire
  const credentials = credentialOriginOf(app)?.credentials
  const accessors: PikkuRawWire = Object.create(wire, {
    getCredential: { value: app.getCredential, writable: true },
    getCredentials: { value: app.getCredentials, writable: true },
    setCredential: { value: app.setCredential, writable: true },
  })
  const { rpc } = wire as PikkuRawWire & Partial<Pick<PikkuWire, 'rpc'>>
  Object.defineProperty(accessors, 'rpc', { value: rpc, writable: true })
  const workflows: WireWorkflows = wire
  for (const field of WORKFLOW_FIELDS) {
    const workflow = workflows[field]
    if (!workflow) continue
    Object.defineProperty(accessors, field, {
      value: workflowForApp(workflow),
      writable: true,
      configurable: true,
    })
  }
  const own = (
    key: PropertyKey
  ): key is
    keyof CredentialWireProps | 'rpc' | (typeof WORKFLOW_FIELDS)[number] =>
    Object.hasOwn(accessors, key)
  return new Proxy(wire, {
    get: (target, key) =>
      own(key) ? accessors[key] : Reflect.get(target, key),
    getOwnPropertyDescriptor: (target, key) => {
      const found = Reflect.getOwnPropertyDescriptor(target, key)
      if (!found || !own(key)) return found
      return {
        value: accessors[key],
        writable: true,
        enumerable: found.enumerable,
        configurable: true,
      }
    },
    set: (target, key, value) => {
      if (WORKFLOW_FIELDS.some((field) => field === key)) {
        Object.defineProperty(accessors, key, {
          value,
          writable: true,
          configurable: true,
        })
        return Reflect.set(
          target,
          key,
          value && packageName
            ? workflowForAddon(
                value,
                packageName,
                addonInstance?.namespace ?? wire.addonNamespace
              )
            : value
        )
      }
      if (!own(key)) return Reflect.set(target, key, value)
      Reflect.set(accessors, key, value)
      if (key === 'rpc') return true
      putOn(
        target,
        packageName,
        viewOf(
          { credentials, host: hostAccessors(accessors), assigned: {}, wire },
          target,
          packageName,
          addonInstance
        )
      )
      return true
    },
  })
}
