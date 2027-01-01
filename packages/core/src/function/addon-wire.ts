import type { PikkuRawWire } from '../types/core.types.js'
import { pikkuState } from '../pikku-state.js'
import {
  credentialServiceOf,
  type PikkuCredentialWireService,
} from '../services/credential-wire-service.js'
import { APP_WIRE } from '../wirings/addon/addon-reach.js'
import {
  allowedCredentials,
  type AddonInstance,
} from '../wirings/addon/addon-runner.js'
import { workflowForAddon } from '../wirings/addon/addon-workflow.js'
import {
  buildCredentialResolutions,
  credentialOverrideAliases,
} from '../wirings/credential/credential-overrides.js'

/** `getCredential` and friends for the names an addon may use. Any other is refused, as by its `credentialService`. */
const addonCredentials = (
  appWire: PikkuRawWire,
  packageName: string,
  instance: AddonInstance | undefined
) => {
  const overrides = instance?.credentialOverrides
  const aliases = credentialOverrideAliases(overrides)
  const declared = pikkuState(packageName, 'package', 'credentialsMeta') ?? {}
  const appDeclared = pikkuState(null, 'package', 'credentialsMeta') ?? {}
  const names = allowedCredentials(packageName, instance)
  if (instance?.globalCredentials) {
    const renamed = Object.values(aliases)
    for (const name of Object.keys(appDeclared))
      if (!renamed.includes(name)) names.add(name)
  }

  const heldAs = (name: string) => {
    if (!names.has(name) && !instance?.globalCredentials)
      throw new Error(`Access denied to credential: ${name}`)
    return aliases[name] ?? name
  }
  // Whether a value is the user's or the deployment's is up to who owns it.
  const resolutions = () =>
    buildCredentialResolutions(
      Object.fromEntries(
        [...names].map((name) => [
          name,
          appDeclared[aliases[name] ?? name] ?? declared[name] ?? {},
        ])
      ),
      overrides
    )
  let own: PikkuCredentialWireService | undefined
  // Asked for at every use: the app's middleware may still replace its accessor.
  const service = () => {
    const app = credentialServiceOf(appWire)
    return app && (own ??= app.as(aliases, { resolutions: resolutions() }))
  }

  const getCredential = async (name: string) => {
    const held = heldAs(name)
    const own = service()
    return own ? own.get(name) : ((await appWire.getCredential?.(held)) ?? null)
  }
  return {
    getCredential,
    getCredentials: async () => {
      if (instance?.globalCredentials)
        return service()?.getAll() ?? appWire.getCredentials!()
      const found: Record<string, unknown> = {}
      for (const name of names) {
        const value = await getCredential(name)
        if (value !== null && value !== undefined) found[name] = value
      }
      return found
    },
    setCredential: (name: string, value: unknown) => {
      const held = heldAs(name)
      const own = service()
      if (own) own.set(name, value)
      else appWire.setCredential?.(held, value)
    },
  }
}

/**
 * The wire an addon's code gets: the app's, with the addon's own credentials and
 * namespace, and a workflow that runs what the addon may run. The app's own code
 * around the call keeps `appWire`.
 * knowledge: decisions/internals/an-addon-gets-a-wire-of-its-own.md
 */
export const createAddonWire = <Wire extends PikkuRawWire>(
  appWire: Wire,
  packageName: string,
  instance: AddonInstance | undefined
): Wire => {
  const wire: Wire = Object.assign(
    Object.create(appWire),
    addonCredentials(appWire, packageName, instance),
    { addonNamespace: instance?.namespace }
  )
  Object.defineProperty(wire, 'workflow', {
    get: () =>
      appWire.workflow &&
      workflowForAddon(appWire.workflow, packageName, instance?.namespace),
    enumerable: true,
  })
  return Object.defineProperty(wire, APP_WIRE, { value: appWire })
}
