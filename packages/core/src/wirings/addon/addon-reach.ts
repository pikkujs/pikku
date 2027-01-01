import { ForbiddenError } from '../../errors/errors.js'
import { PikkuError, addError } from '../../errors/error-handler.js'
import { ADDON_HEADER } from '../../middleware/addon-scope-cap.js'
import { pikkuState } from '../../pikku-state.js'
import type { PikkuRawWire } from '../../types/core.types.js'

export const addonMayReach = (caller: string, funcName: string): boolean => {
  const target = funcName.slice(0, Math.max(funcName.indexOf(':'), 0))
  if (!target) return false
  if (target === caller) return true
  const uses = pikkuState(null, 'addons', 'packages').get(caller)?.uses
  return !!uses && Object.values(uses).includes(target)
}

export const addonCallerOf = (wire: PikkuRawWire): string | undefined => {
  const name = wire.http?.request?.header(ADDON_HEADER)
  if (!name) return undefined
  if (!pikkuState(null, 'addons', 'packages').has(name)) {
    throw new ForbiddenError(`Unknown addon '${name}'`)
  }
  return name
}

/** The wires the workflow engine runs steps with. Only it marks them: an addon can pass a wire of its own. */
const stepWires = new WeakSet<object>()

export const markStepWire = <Wire extends object>(wire: Wire): Wire => {
  stepWires.add(wire)
  return wire
}

/**
 * The name a step runs. The engine may hold a name already resolved through
 * the addon's `uses`, which must not go through it twice.
 */
export const mapStepCall = (
  caller: string | undefined,
  funcName: string,
  wire: object
): string =>
  caller && stepWires.has(wire) && addonMayReach(caller, funcName)
    ? funcName
    : mapAddonCall(caller, funcName)

export class AddonNotUsedError extends PikkuError {
  constructor(caller: string, target: string) {
    super(
      `Addon '${caller}' called '${target}' but does not list it in its wireAddon 'uses'.`
    )
  }
}
addError(AddonNotUsedError, {
  status: 403,
  message: 'Addon called another addon it does not use.',
})

export class AddonUsesShadowedError extends PikkuError {
  constructor(name: string, target: string) {
    super(
      `Addon '${name}' maps its own name in 'uses' to '${target}', but a call to '${name}:<function>' always reaches the addon itself, so the mapping can never be used. Mount the addon under another name.`
    )
  }
}
addError(AddonUsesShadowedError, {
  status: 500,
  message: 'Addon uses maps its own name.',
})

/**
 * The name an addon's call resolves to on this host, through its `uses`.
 *
 * knowledge: decisions/security/an-addon-may-reach-only-itself-and-the-addons-it-uses.md
 */
export const mapAddonCall = (
  caller: string | undefined,
  funcName: string
): string => {
  if (!caller) return funcName
  const colon = funcName.indexOf(':')
  if (colon === -1) return funcName
  const prefix = funcName.slice(0, colon)
  if (prefix === caller) return funcName
  const mapped = pikkuState(null, 'addons', 'packages').get(caller)?.uses?.[
    prefix
  ]
  if (mapped) return `${mapped}${funcName.slice(colon)}`
  throw new AddonNotUsedError(caller, funcName)
}
