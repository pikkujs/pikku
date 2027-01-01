import { PikkuError, addError } from '../../errors/error-handler.js'
import { pikkuState } from '../../pikku-state.js'
import { parseVersionedId } from '../../version.js'
import type { PikkuWorkflowWire } from '../workflow/dsl/workflow-dsl.types.js'
import { mapAddonCall } from './addon-reach.js'

export class AddonStepNotGrantedError extends PikkuError {
  constructor(addon: string, target: string) {
    super(
      `Addon '${addon}' tried to run '${target}' as a step of the workflow that called it. Lend it the function in its wireAddon: functionGrants: ['${target}'].`
    )
  }
}
addError(AddonStepNotGrantedError, {
  status: 403,
  message: 'Addon ran a workflow step it was not granted.',
})

/** A step runs as the app, so the name an addon gives is resolved here, as its `rpc` would. */
const stepNameFor = (
  name: string,
  packageName: string,
  namespace: string | undefined
): string => {
  const { baseName } = parseVersionedId(name)
  const addon = pikkuState(null, 'addons', 'packages').get(namespace ?? '')
  if (addon?.functionGrants?.some((lent) => lent === name || lent === baseName))
    return name
  const prefix = name.includes(':') ? name.split(':')[0]! : undefined
  if (prefix && (prefix === namespace || addon?.uses?.[prefix]))
    return mapAddonCall(namespace, name)
  const own = pikkuState(packageName, 'function', 'meta')
  if (namespace && (name in own || baseName in own))
    return `${namespace}:${name}`
  throw new AddonStepNotGrantedError(namespace ?? packageName, name)
}

/**
 * The workflow an addon's function was called from. Its steps may be the addon's
 * own functions, those of the addons in its `uses` and those the app lends it.
 * knowledge: decisions/security/an-addon-runs-only-its-own-and-lent-functions-in-a-workflow.md
 */
export const workflowForAddon = (
  workflow: PikkuWorkflowWire,
  packageName: string,
  namespace: string | undefined
): PikkuWorkflowWire => {
  const resolve = (name: string) => stepNameFor(name, packageName, namespace)
  return {
    ...workflow,
    do: (async (step: string, name: string, ...rest: [any, any]) =>
      workflow.do(step, resolve(name), ...rest)) as PikkuWorkflowWire['do'],
    waitFor: (async (name, options) =>
      workflow.waitFor(name, {
        ...options,
        check: resolve(options.check),
      })) as PikkuWorkflowWire['waitFor'],
  }
}
