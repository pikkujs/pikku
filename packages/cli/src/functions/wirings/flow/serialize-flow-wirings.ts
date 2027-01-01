import type { PikkuFlowScaffoldOptions } from '../../../../types/config.js'
import { PikkuCLIConfigError } from '../../../utils/pikku-cli-config-error.js'

/** The functions `scaffold.flow` lends the addon. */
export const flowFunctionGrants = (
  flow: boolean | PikkuFlowScaffoldOptions
): string[] => {
  if (typeof flow === 'boolean') return []
  const { functionGrants = [], ...rest } = flow
  if (
    Object.keys(rest).length > 0 ||
    !Array.isArray(functionGrants) ||
    functionGrants.some((name) => typeof name !== 'string')
  ) {
    throw new PikkuCLIConfigError(
      `pikku.config.json: scaffold.flow must be true, false, or an object like { "functionGrants": ["chargeCustomer"] } — received ${JSON.stringify(flow)}.`
    )
  }
  return functionGrants
}

/**
 * Wire @pikku/addon-flow so `pikkuFlow` nodes can reference its native
 * transform functions (e.g. `flow:editFields`).
 */
export const serializeFlowWirings = (
  leaf: (name: string) => string,
  functionGrants: string[] = []
) => {
  const grants = functionGrants.length
    ? `, functionGrants: ${JSON.stringify(functionGrants)}`
    : ''
  return `/**
 * @pikku/addon-flow wiring
 * Do not edit manually - regenerate with 'npx pikku'
 */
import { wireAddon } from '${leaf('addon')}'

wireAddon({ name: 'flow', package: '@pikku/addon-flow'${grants} })
`
}
