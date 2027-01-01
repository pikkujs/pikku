import { PikkuError, addError } from '../../errors/error-handler.js'
import { pikkuState } from '../../pikku-state.js'
import { parseVersionedId } from '../../version.js'
import type { PikkuRawWire } from '../../types/core.types.js'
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

/** What an addon may call on a workflow. A run extension's methods run what they are told to, so they are left out. */
const METHODS = new Set<string>([
  'getRun',
  'do',
  'sleep',
  'suspend',
  'milestone',
  'approval',
  'waitFor',
])

/** The workflow each limited one was made from, so that limits do not add up. */
const unlimited = new WeakMap<object, PikkuWorkflowWire>()

/** The workflow as the app's own code sees it. */
export const workflowForApp = (
  workflow: PikkuWorkflowWire
): PikkuWorkflowWire => unlimited.get(workflow) ?? workflow

const declares = (packageName: string, name: string): boolean => {
  const { baseName } = parseVersionedId(name)
  return [
    pikkuState(packageName, 'function', 'meta'),
    pikkuState(packageName, 'workflows', 'meta'),
  ].some((meta) => !!meta && (name in meta || baseName in meta))
}

/**
 * The name a step runs, for a name an addon's function gave. A step runs as the
 * workflow does, which is as the app, so the name is settled here.
 */
const stepNameFor = (
  name: string,
  packageName: string,
  namespace: string | undefined
): string => {
  const addon = namespace
    ? pikkuState(null, 'addons', 'packages').get(namespace)
    : undefined
  // The app named what it lends, so that wins over a function of the addon's own.
  const grants = addon?.functionGrants ?? []
  if (grants.includes(name) || grants.includes(parseVersionedId(name).baseName))
    return name
  const colon = name.indexOf(':')
  if (colon === -1 && namespace && declares(packageName, name))
    return `${namespace}:${name}`
  const prefix = name.slice(0, Math.max(colon, 0))
  if (prefix && (prefix === namespace || addon?.uses?.[prefix]))
    return mapAddonCall(namespace, name)
  throw new AddonStepNotGrantedError(namespace ?? packageName, name)
}

/**
 * The workflow an addon's function finds on its wire when a step of it, or a
 * function of it, called the addon.
 * knowledge: decisions/security/an-addon-runs-only-its-own-and-lent-functions-in-a-workflow.md
 */
export const workflowForAddon = (
  workflow: PikkuWorkflowWire,
  packageName: string,
  namespace: string | undefined
): PikkuWorkflowWire => {
  const original = workflowForApp(workflow)
  const nameFor = (name: string) => stepNameFor(name, packageName, namespace)
  const limited = Object.fromEntries(
    Object.entries(original).filter(
      ([key, value]) => typeof value !== 'function' || METHODS.has(key)
    )
  ) as unknown as PikkuWorkflowWire
  limited.do = (async (step: string, name: string, ...rest: [any, any]) =>
    await original.do(
      step,
      typeof name === 'string' ? nameFor(name) : name,
      ...rest
    )) as PikkuWorkflowWire['do']
  limited.waitFor = (async (name, options) =>
    await original.waitFor(name, {
      ...options,
      check: nameFor(options.check),
    })) as PikkuWorkflowWire['waitFor']
  unlimited.set(limited, original)
  return limited
}

/** The fields of a wire that hold a workflow: a scenario's is on it twice. */
export const WORKFLOW_FIELDS = ['workflow', 'scenario'] as const

export type WireWorkflows = {
  [Field in (typeof WORKFLOW_FIELDS)[number]]?: PikkuWorkflowWire
}

export const limitWorkflowOnWire = (
  wire: PikkuRawWire,
  packageName: string,
  namespace: string | undefined
): void => {
  const fields: WireWorkflows = wire
  for (const field of WORKFLOW_FIELDS) {
    const workflow = fields[field]
    if (workflow)
      fields[field] = workflowForAddon(workflow, packageName, namespace)
  }
}
