/**
 * Wire @pikku/addon-flow so `pikkuFlow` nodes can reference its native
 * transform functions (e.g. `flow:editFields`).
 */
export const serializeFlowWirings = (leaf: (name: string) => string) => {
  return `/**
 * @pikku/addon-flow wiring
 * Do not edit manually - regenerate with 'npx pikku'
 */
import { wireAddon } from '${leaf('addon')}'

wireAddon({ name: 'flow', package: '@pikku/addon-flow' })
`
}
